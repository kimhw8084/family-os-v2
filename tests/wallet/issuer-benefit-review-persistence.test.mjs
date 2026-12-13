import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createWalletRepository } from "../../packages/modules/wallet/persistence.mjs";
import { transitionAction } from "../../packages/platform/actions/index.mjs";
import { createIssuerBenefitIntelligenceWorker } from "../../packages/modules/wallet/issuer-benefit-worker.mjs";
import { createPayloadCryptor } from "../../packages/platform/crypto/index.mjs";
import { listActionInbox } from "../../packages/platform/action-center/index.mjs";
import { getCardCatalogMetadata, getCardCatalogProductById } from "../../packages/modules/wallet/card-catalog.mjs";
import { issuerBenefitSourceCandidates } from "../../packages/modules/wallet/issuer-benefit-intelligence.mjs";
import { catalogBenefitDraftCommands } from "../../packages/modules/wallet/src/catalog-benefit-drafts.ts";
import { validateBenefitDefinition } from "../../packages/modules/wallet/src/benefit-workflow.ts";
import { fixture } from "../platform/helpers.mjs";

const NOW = "2026-12-07T12:00:00.000Z";

function issuerText(amount, effectiveFrom, effectiveTo, conflictingAmount = null, activationDeadline = null) {
  const dollars = amount.replace(/\.00$/, "");
  const enrollment = activationDeadline === null ? "" : ` Activate your benefit by ${activationDeadline}.`;
  const conflict = conflictingAmount === null ? "" : `<p>Receive a $${conflictingAmount} statement credit each calendar year for the same Uber One membership. Effective as of ${effectiveFrom} and expires on ${effectiveTo}.</p>`;
  return `<html><body><h3>Up to $${dollars} Uber One Credit</h3><p>Receive a $${dollars} statement credit each calendar year for each account after purchase of an auto-renewing Uber One membership. Enrollment required.${enrollment} Only primary cardmembers are eligible. Purchases made directly from Uber are eligible. Memberships purchased through third-party app stores do not qualify. The benefit renews each calendar year. Unused credits expire on account anniversary. We may reverse the credit if the membership purchase is refunded or canceled. Effective as of ${effectiveFrom} and expires on ${effectiveTo}.</p>${conflict}</body></html>`;
}

test("issuer source changes persist one owner-private review action; unchanged replay and stale refresh are idempotent", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-benefit-review-test", resolveKey: () => Buffer.alloc(32, 0x5a) });
  const walletRepository = createWalletRepository(db, cryptor);
  const product = getCardCatalogProductById("us-amex-platinum");
  const benefit = product.benefits.find((item) => item.id === "uber-one");
  const sourceUrl = issuerBenefitSourceCandidates(product)[0];
  const cardRef = randomUUID();
  const draft = catalogBenefitDraftCommands({ accountRef: cardRef, productId: product.id, now: NOW }).drafts
    .find((item) => item.data.catalogHint.benefitId === benefit.id);
  const priorRule = validateBenefitDefinition(draft.recordRef, {
    label: benefit.title, accountRef: cardRef, currency: "USD", cap: "120.00", cadence: "calendar_annual",
    timezone: "America/Chicago", anniversaryAnchor: null, effectiveFrom: "2026-01-01", effectiveTo: "2026-12-14",
    scope: "account", enrollmentRequirement: "required", enrollmentState: "unknown", termsState: "unknown",
    sourceEvidenceRef: randomUUID(), sourceLabel: "Synthetic owner evidence", sourceAsOf: "2026-01-01",
    ownerConfirmedTerms: true, ownerConfirmedEnrollment: false,
  }, { now: NOW, evidenceAvailable: true });
  try {
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: { id: cardRef, lifecycle: "active", catalogProductId: product.id,
        catalogSnapshotVersion: getCardCatalogMetadata().version }, clientActionId: randomUUID(), now: NOW,
    });
    walletRepository.createWalletRecord(owner, {
      recordRef: draft.recordRef, recordType: "benefit", schemaVersion: 1, status: "active",
      data: { ...priorRule, catalogHint: draft.data.catalogHint }, clientActionId: randomUUID(), now: NOW,
    });
    let amount = "120.00";
    let effectiveFrom = "2026-01-01";
    let effectiveTo = "2026-12-14";
    let conflictingAmount = null;
    let activationDeadline = null;
    let failFetch = false;
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async (url) => {
        assert.equal(String(url), sourceUrl);
        if (failFetch) return new Response("unavailable", { status: 503, headers: { "content-type": "text/plain" } });
        return new Response(issuerText(amount, effectiveFrom, effectiveTo, conflictingAmount, activationDeadline), { status: 200, headers: { "content-type": "text/html" } });
      },
    });

    assert.equal((await worker.runOneTick({ now: NOW })).kind, "catalog_benefit_preparation");
    const acquired = await worker.runOneTick({ now: NOW });
    assert.equal(acquired.success, true);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots WHERE source_url = ?").get(sourceUrl).count, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM actions WHERE kind = 'wallet.issuer_terms_review' AND subject_ref = ?").get(draft.recordRef).count, 1);
    assert.equal(priorRule.capMinor, 12_000);
    assert.equal(priorRule.cadence, "calendar_annual");
    assert.equal(priorRule.enrollmentRequirement, "required");
    assert.equal(priorRule.effectiveFrom, "2026-01-01");
    assert.equal(priorRule.effectiveTo, "2026-12-14");
    // No amount, cadence, enrollment, or date mismatch exists. The first action is
    // created because the source also contains structured clauses absent from the
    // confirmed rule, including merchant constraints and benefit exclusions.
    const projected = walletRepository.readWalletRecord(owner, draft.recordRef);
    assert.equal(projected.data.catalogHint.issuerTerms.applicability.state, "unknown");
    const initialTerms = projected.data.catalogHint.issuerTerms.terms;
    assert.deepEqual(initialTerms.amountSchedule.value, [{ amountMinor: "12000", currency: "USD", kind: "statement_credit", cadence: "calendar_annual", scope: "each account" }]);
    for (const field of ["enrollmentRequirement", "eligibility", "merchantConstraints", "exclusions", "renewal", "expiration", "reversalConditions", "effectiveFrom", "effectiveTo"]) {
      assert.equal(initialTerms[field].state, "observed_unconfirmed", `${field} is automatically persisted as an unconfirmed candidate`);
      assert.ok(initialTerms[field].evidence.length > 0, `${field} keeps exact official-source evidence`);
    }
    const inbox = listActionInbox(db, owner);
    const reviewAction = inbox.actions.find((item) => item.title === "Review issuer benefit terms");
    assert.ok(reviewAction);
    assert.equal(reviewAction.workflowLabel, "Review benefit terms");
    assert.equal(reviewAction.workflowHref, `/wallet/benefits?benefitRef=${draft.recordRef}`);
    const member = listActionInbox(db, principal("user_member_001"));
    assert.equal(member.actions.some((item) => item.workflowHref?.includes(draft.recordRef)), false,
      "owner-private benefit review links are not disclosed to another household member");

    const idle = await worker.runOneTick({ now: NOW });
    assert.equal(idle.attempted, false, "the same source bytes are not fetched or turned into another task on replay");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM actions WHERE kind = 'wallet.issuer_terms_review' AND subject_ref = ?").get(draft.recordRef).count, 1);

    const firstAction = db.prepare(`SELECT a.action_id AS actionId, e.version FROM actions a
      JOIN entity_registry e ON e.entity_ref = a.entity_ref
      WHERE a.kind = 'wallet.issuer_terms_review' AND a.subject_ref = ?`).get(draft.recordRef);
    const completed = transitionAction(db, owner, firstAction.actionId, {
      expectedVersion: firstAction.version, clientActionId: randomUUID(), command: "complete", now: NOW,
    });
    assert.equal(completed.state, "human_asserted");

    activationDeadline = "2026-12-14";
    const deadlineRefresh = await worker.runOneTick({ now: "2026-12-14T12:00:00.000Z" });
    assert.equal(deadlineRefresh.success, true, JSON.stringify(deadlineRefresh));
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM actions WHERE kind = 'wallet.issuer_terms_review' AND subject_ref = ?").get(draft.recordRef).count, 2,
      "a source revision that changes only its activation deadline creates an owner review");
    const afterDeadline = walletRepository.readWalletRecord(owner, draft.recordRef);
    assert.equal(afterDeadline.data.catalogHint.issuerTerms.terms.enrollmentDeadline.value, activationDeadline);
    assert.equal(afterDeadline.data.catalogHint.issuerTerms.terms.enrollmentDeadline.state, "observed_unconfirmed");
    const deadlineAction = db.prepare(`SELECT a.action_id AS actionId, e.version FROM actions a
      JOIN entity_registry e ON e.entity_ref = a.entity_ref
      WHERE a.kind = 'wallet.issuer_terms_review' AND a.subject_ref = ? AND a.state IN ('proposed', 'open', 'acknowledged', 'deferred', 'ready_for_owner')
      ORDER BY a.created_at DESC LIMIT 1`).get(draft.recordRef);
    assert.ok(deadlineAction, "the changed deadline is available in the owner action inbox");
    assert.equal(transitionAction(db, owner, deadlineAction.actionId, {
      expectedVersion: deadlineAction.version, clientActionId: randomUUID(), command: "complete", now: "2026-12-14T12:00:30.000Z",
    }).state, "human_asserted");

    amount = "130.00";
    effectiveFrom = "2026-12-15";
    effectiveTo = "2027-12-31";
    const changed = await worker.runOneTick({ now: "2026-12-21T12:00:00.000Z" });
    assert.equal(changed.success, true);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots WHERE source_url = ?").get(sourceUrl).count, 3);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM actions WHERE kind = 'wallet.issuer_terms_review' AND subject_ref = ?").get(draft.recordRef).count, 3,
      "a new source revision creates a new owner review after the previous review was explicitly completed");
    const afterChange = walletRepository.readWalletRecord(owner, draft.recordRef);
    const changedSchedule = afterChange.data.catalogHint.issuerTerms.terms.amountSchedule;
    assert.equal(changedSchedule.state, "observed_unconfirmed", JSON.stringify(changedSchedule));
    assert.equal(changedSchedule.value[0]?.amountMinor, "13000");
    const changedScheduleCandidate = changedSchedule.candidates.find((item) => item.amountMinor === "13000" &&
      item.snapshotRef === afterChange.data.catalogHint.issuerTerms.sources[0].snapshotRef);
    assert.deepEqual({ effectiveFrom: changedScheduleCandidate?.effectiveFrom, effectiveTo: changedScheduleCandidate?.effectiveTo },
      { effectiveFrom, effectiveTo }, "an unambiguous source-level effective range follows the schedule candidate from its persisted snapshot");
    const changedEnrollment = afterChange.data.catalogHint.issuerTerms.terms.enrollmentRequirement;
    assert.equal(changedEnrollment.value, "required");
    const currentSnapshotRef = afterChange.data.catalogHint.issuerTerms.sources[0].snapshotRef;
    for (const field of ["amountSchedule", "enrollmentRequirement", "eligibility", "merchantConstraints", "exclusions", "renewal", "expiration", "reversalConditions", "effectiveFrom", "effectiveTo"]) {
      assert.ok(afterChange.data.catalogHint.issuerTerms.terms[field].evidence.some((item) => item.snapshotRef === currentSnapshotRef),
        `${field} retains current snapshot provenance when a source revision repeats its wording`);
    }

    const secondAction = db.prepare(`SELECT a.action_id AS actionId, e.version FROM actions a
      JOIN entity_registry e ON e.entity_ref = a.entity_ref
      WHERE a.kind = 'wallet.issuer_terms_review' AND a.subject_ref = ? AND a.state IN ('proposed', 'open', 'acknowledged', 'deferred', 'ready_for_owner')
      ORDER BY a.created_at DESC LIMIT 1`).get(draft.recordRef);
    assert.ok(secondAction);
    assert.equal(transitionAction(db, owner, secondAction.actionId, {
      expectedVersion: secondAction.version, clientActionId: randomUUID(), command: "complete", now: "2026-12-21T12:00:30.000Z",
    }).state, "human_asserted");

    conflictingAmount = "140.00";
    const conflict = await worker.runOneTick({ now: "2026-12-28T12:00:00.000Z" });
    assert.equal(conflict.success, true, JSON.stringify(conflict));
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots WHERE source_url = ?").get(sourceUrl).count, 4);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM actions WHERE kind = 'wallet.issuer_terms_review' AND subject_ref = ?").get(draft.recordRef).count, 4,
      "a new source-level conflict raises one fresh owner task after prior reviews are completed");
    const afterConflict = walletRepository.readWalletRecord(owner, draft.recordRef).data.catalogHint.issuerTerms;
    assert.equal(afterConflict.terms.amountSchedule.state, "disputed");
    const currentConflictCandidates = afterConflict.terms.amountSchedule.candidates
      .filter((item) => item.snapshotRef === afterConflict.sources[0].snapshotRef);
    assert.deepEqual(currentConflictCandidates.map((item) => item.amountMinor).sort(), ["13000", "14000"]);
    assert.ok(currentConflictCandidates.every((item) => item.effectiveFrom === effectiveFrom && item.effectiveTo === effectiveTo),
      "each competing schedule retains the explicit current range from its source snapshot");
    const currentConflictEvidence = afterConflict.terms.amountSchedule.evidence
      .filter((item) => item.snapshotRef === afterConflict.sources[0].snapshotRef);
    assert.deepEqual(currentConflictEvidence.map((item) => item.value.amountMinor).sort(), ["13000", "14000"],
      "both competing schedules retain exact evidence under the same current source snapshot identity");

    failFetch = true;
    const stale = await worker.runOneTick({ now: "2027-02-12T12:00:00.000Z" });
    assert.equal(stale.success, false);
    const afterFailure = walletRepository.readWalletRecord(owner, draft.recordRef).data.catalogHint.issuerTerms;
    assert.equal(afterFailure.sources[0].freshness, "stale", "a failed refresh ages the complete current source snapshot out of freshness");
    assert.equal(afterFailure.terms.amountSchedule.state, "stale", "a prior conflict cannot make an overdue source appear current");
    assert.equal(afterFailure.terms.amountSchedule.value, null);
    assert.deepEqual(afterFailure.terms.amountSchedule.candidates.filter((item) => item.snapshotRef === afterFailure.sources[0].snapshotRef)
      .map((item) => item.amountMinor).sort(), ["13000", "14000"], "the historical conflicting candidates remain available with their evidence");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM actions WHERE kind = 'wallet.issuer_terms_review' AND subject_ref = ?").get(draft.recordRef).count, 4,
      "the existing owner exception remains sufficient when refresh freshness expires");
  } finally {
    close();
  }
});

test("issuer-curated card evidence automatically propagates into encrypted benefit drafts", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "curated-benefit-source-test", resolveKey: () => Buffer.alloc(32, 0x5b) });
  const walletRepository = createWalletRepository(db, cryptor);
  const product = getCardCatalogProductById("us-synchrony-mylowes-pro-rewards-amex");
  const sourceUrl = "https://businessapply.syf.com/cs/groups/public/documents/eb_tcdoc/CML/eb061339.html";
  const sourceText = [
    "MYLOWE’S PRO REWARDS AMERICAN EXPRESS CARD REWARDS PROGRAM TERMS.",
    "New Card accounts will be automatically enrolled into the MyLowe's PRO Rewards Program.",
    "To earn Points, your organization must be eligible and your Card must be saved to your MyLowe's PRO Rewards Account.",
    "Make Purchases with the Card and Earn MyLowe's Rewards Points",
    "The Primary Accountholder or Authorized Buyer can earn Points on eligible net purchases (purchases minus credits, returns and adjustments).",
    "Special Retailer Purchases. From time to time, the Card account may be eligible to earn 2 Points for every 1 U.S. dollar spent on Eligible Purchases at selected U.S. retailers. Such Eligible Purchases are determined by the merchant category code (MCC).",
    "All Other Purchases. All other Eligible Purchases will earn one point for every 1 U.S. dollar spent.",
    "Eligible Purchases do not include balance transfers, cash advances, disputed transactions, unauthorized or fraudulent transactions, interest, finance charges and fees associated with your Card account.",
    "Points earned from an Eligible Purchase post only if the Card account is open and in good standing at the end of the Statement Period.",
    "If your Card account is closed before Points are calculated or credited, you may forfeit all uncredited Points.",
    "BRC MLPRA MLPRC COMBO MPOS (REV 10/2026)",
  ].join("\n");
  const cardRef = randomUUID();
  try {
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: { id: cardRef, lifecycle: "active", catalogProductId: product.id,
        catalogSnapshotVersion: getCardCatalogMetadata().version }, clientActionId: randomUUID(), now: NOW,
    });
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async (url) => {
        assert.equal(String(url), sourceUrl, "the worker requests only the pinned issuer source selected for this test");
        return new Response(`<html><body>${sourceText}</body></html>`, { status: 200, headers: { "content-type": "text/html" } });
      },
    });

    const prepared = await worker.runOneTick({ now: NOW });
    assert.equal(prepared.kind, "catalog_benefit_preparation");
    assert.equal(prepared.createdCount, 4);
    const sourceRows = db.prepare("SELECT source_url AS sourceUrl FROM issuer_benefit_source_state WHERE product_id = ?")
      .all(product.id);
    for (const row of sourceRows) {
      if (row.sourceUrl !== sourceUrl) db.prepare("UPDATE issuer_benefit_source_state SET next_attempt_at = ? WHERE product_id = ? AND source_url = ?")
        .run("2027-01-01T00:00:00.000Z", product.id, row.sourceUrl);
    }

    const acquisition = await worker.runOneTick({ now: NOW });
    assert.equal(acquisition.success, true);
    const benefit = catalogBenefitDraftCommands({ accountRef: cardRef, productId: product.id, now: NOW }).drafts
      .find((draft) => draft.data.catalogHint.benefitId === "pro-rewards-points");
    const persisted = walletRepository.readWalletRecord(owner, benefit.recordRef);
    const hint = persisted.data.catalogHint;
    assert.equal(hint.version, product.catalogSourceId,
      "the benefit record retains issuer-curated identity instead of being relabeled as community catalog data");
    assert.equal(hint.issuerTerms.state, "source_candidates_unconfirmed");
    assert.equal(hint.issuerTerms.applicability.state, "unknown");
    assert.equal(hint.issuerTerms.sources.length, 1);
    assert.equal(hint.issuerTerms.sources[0].url, sourceUrl);
    assert.equal(hint.issuerTerms.sources[0].matchedBenefit, true);
    assert.equal(hint.issuerTerms.coverage.matchedSourceCount, 1);
    assert.equal(hint.issuerTerms.terms.effectiveFrom.state, "unknown",
      "an October 2026 source edition is not represented as a reward effective date");
    const source = JSON.parse(db.prepare("SELECT structured_terms_json AS termsJson FROM issuer_benefit_term_snapshots WHERE product_id = ? AND source_url = ?")
      .get(product.id, sourceUrl).termsJson);
    assert.equal(source.cardRewardProgram.terms.enrollmentRequirement.value, "program_account_and_card_link_required",
      "program enrollment and card-link terms remain on the distinct issuer reward program, not the benefit outline");
    assert.ok(source.cardRewardProgram.terms.rewardRate.value.some((rate) => rate.rewardUnits === "2" && rate.spendMinor === "100"));
    assert.equal(source.cardRewardProgram.applicability.state, "unknown");
    assert.equal(persisted.data.ownerConfirmedTerms, false);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots WHERE product_id = ? AND source_url = ?")
      .get(product.id, sourceUrl).count, 1);
  } finally {
    close();
  }
});
