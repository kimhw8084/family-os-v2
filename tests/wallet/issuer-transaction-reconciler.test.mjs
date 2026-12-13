import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createWalletRepository } from "../../packages/modules/wallet/persistence.mjs";
import { createPayloadCryptor } from "../../packages/platform/crypto/index.mjs";
import { calculateBenefitBalance, validateBenefitUse } from "../../packages/modules/wallet/src/benefit-workflow.ts";
import { bonusProgress } from "../../packages/modules/wallet/src/bonus-workflow.ts";
import { issuerBenefitPurchaseUseRecordRef, issuerBenefitUseRecordRef } from "../../packages/modules/wallet/src/issuer-benefit-candidates.ts";
import { issuerBonusActivityRecordRef } from "../../packages/modules/wallet/src/issuer-bonus-candidates.ts";
import { createIssuerTransactionReconciler } from "../../packages/modules/wallet/issuer-transaction-reconciler.mjs";
import { createIssuerBenefitIntelligenceWorker } from "../../packages/modules/wallet/issuer-benefit-worker.mjs";
import { getCardCatalogMetadata, getCardCatalogProductById } from "../../packages/modules/wallet/card-catalog.mjs";
import { issuerBenefitSourceCandidates } from "../../packages/modules/wallet/issuer-benefit-intelligence.mjs";
import { listActionInbox } from "../../packages/platform/action-center/index.mjs";
import { fixture } from "../platform/helpers.mjs";

const NOW = "2026-12-07T12:00:00.000Z";
const DATE = "2026-12-01";

function makeObservation({ amountMinor, name, merchantName = name, accountName = null, accountMask = "•••• 1234",
  sourceLabel = "Mock linked bank", observedAt = NOW, accountRef, date = DATE, pending = false, authorized = true, observationRef = randomUUID() }) {
  return {
    observationRef, issuerAccountRef: accountRef, accountType: "credit", amountMinor,
    minorUnitExponent: 2, currency: "USD", transactionDate: date, pending, state: "active",
    sourceAuthorized: authorized, sourceLabel, merchantName, name, accountName, accountMask,
    observedAt,
  };
}

function makeRule({ id, cardRef, label, descriptor, evidenceRef }) {
  const provenance = {
    sourceId: "owner-confirmed-fixture", evidenceRef, capturedAt: NOW, asOf: DATE, policyVersion: "test-v1",
  };
  return {
    id, label, accountId: cardRef, currency: "USD", capMinor: 5_000, cadence: "monthly",
    timezone: "America/Chicago", anniversaryAnchor: null, effectiveFrom: "2026-01-01", effectiveTo: null,
    scope: "account", enrollmentRequired: false, status: "confirmed", provenance,
    enrollment: { status: "confirmed", value: false, provenance }, enrollmentRequirement: "not_required",
    sourceEvidenceRef: evidenceRef, sourceLabel: "Issuer evidence reviewed by owner", ownerConfirmedTerms: true,
    ownerConfirmedEnrollment: true,
    issuerCreditMatch: {
      version: 1, descriptor, sourceEvidenceRef: evidenceRef, sourceAsOf: DATE,
      observedCount: 2, distinctMonthCount: 2, ownerConfirmed: true,
    },
    issuerPurchaseMatch: null,
  };
}

function seedRecord(walletRepository, owner, { recordRef, recordType, data }) {
  walletRepository.createWalletRecord(owner, {
    recordRef, recordType, schemaVersion: 1, status: "active", data,
    clientActionId: randomUUID(), now: NOW,
  });
}

test("authorized transaction card discovery automatically cascades into private benefit preparation and replay-safe source acquisition", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-card-benefit-cascade-test", resolveKey: () => Buffer.alloc(32, 0x6a) });
  const walletRepository = createWalletRepository(db, cryptor);
  const product = getCardCatalogProductById("us-chase-sapphire-preferred");
  const existingCardRef = randomUUID();
  seedRecord(walletRepository, owner, { recordRef: existingCardRef, recordType: "card_account", data: {
    id: existingCardRef, lifecycle: "active", product: { status: "owner_asserted", value: "Existing household card" },
  } });
  const accountRef = createHash("sha256").update("synthetic-card-benefit-cascade").digest("hex");
  const observation = makeObservation({ amountMinor: 2_500, name: "GROCERY STORE", accountName: product.name,
    accountRef, observedAt: NOW, observationRef: randomUUID() });
  const reconciler = createIssuerTransactionReconciler(db, {
    walletRepository,
    plaidTransactionsService: { listTransactions: () => ({ items: [observation], nextCursor: null }) },
  });
  const discovered = await reconciler.runOneTick({ now: NOW });
  assert.equal(discovered.cardDiscovery.created, 1);
  const card = walletRepository.listWalletRecords(owner, { recordType: "card_account", limit: 20 })
    .find((record) => record.data.lifecycle === "discovered" && record.data.catalogProductId === product.id);
  assert.ok(card, "the authorized transaction evidence creates one owner-private, unconfirmed exact-product record");
  assert.equal(card.data.annualFee.status, "unknown");
  assert.equal(card.data.eligibility.status, "unknown");

  const sourceUrl = issuerBenefitSourceCandidates(product)[0];
  const sourceCalls = [];
  const fetchImpl = async (url, options) => {
    sourceCalls.push({ url, credentials: options.credentials, redirect: options.redirect });
    return new Response(`<html><body><h1>${product.name}</h1><h2>${product.benefits[0].title}</h2><p>Test-only source fixture. Account terms remain unknown.</p></body></html>`, {
      status: 200, headers: { "content-type": "text/html; charset=utf-8" },
    });
  };
  const benefitWorker = createIssuerBenefitIntelligenceWorker(db, { walletRepository, fetchImpl });
  try {
    const prepared = await benefitWorker.runOneTick({ now: "2026-12-07T12:01:00.000Z" });
    assert.equal(prepared.kind, "catalog_benefit_preparation");
    assert.equal(prepared.cardRef, card.recordRef);
    assert.equal(prepared.createdCount, product.benefits.length);
    assert.equal(prepared.bonusDraftCreatedCount, 1,
      "catalog welcome-offer intelligence creates a review draft without claiming the account accepted it");

    const automaticDrafts = walletRepository.listWalletRecords(owner, { recordType: "benefit", limit: 100 })
      .filter((record) => record.data.accountId === card.recordRef);
    assert.equal(automaticDrafts.length, product.benefits.length);
    assert.ok(automaticDrafts.every((record) => record.data.catalogHint?.productId === product.id));

    const acquired = await benefitWorker.runOneTick({ now: "2026-12-07T12:02:00.000Z" });
    assert.equal(acquired.attempted, true);
    assert.equal(acquired.success, true);
    assert.ok(acquired.matchedBenefits >= 1);
    assert.deepEqual(sourceCalls[0], { url: sourceUrl, credentials: "omit", redirect: "manual" });
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots").get().count, 1);

    const projected = walletRepository.listWalletRecords(owner, { recordType: "benefit", limit: 100 })
      .filter((record) => record.data.accountId === card.recordRef);
    const sourced = projected.find((record) => record.data.catalogHint?.benefitId === product.benefits[0].id);
    assert.ok(sourced?.data.catalogHint?.issuerTerms?.sources?.some((source) => source.url === sourceUrl),
      "the source worker automatically links the persisted snapshot back to the matching private benefit draft");
    assert.equal(sourced.data.catalogHint.issuerTerms.applicability.state, "unknown");
    assert.equal(walletRepository.readWalletRecord(owner, card.recordRef).data.lifecycle, "discovered",
      "source acquisition does not silently promote the candidate into a confirmed held card");
    assert.equal(walletRepository.readWalletRecord(owner, card.recordRef).data.product.status, "observed_unconfirmed");
    const bonusDraft = walletRepository.listWalletRecords(owner, { recordType: "bonus_contract", limit: 20 })
      .find((record) => record.data.accountRef === card.recordRef);
    assert.equal(bonusDraft?.data.catalogHint?.kind, "community_signup_bonus_reference");
    assert.equal(bonusDraft?.data.ownerConfirmedTerms, false);
    assert.equal(bonusDraft?.data.startsOn, null);
    assert.equal(bonusDraft?.data.endsOn, null,
      "a public bonus hint does not invent the household's accepted offer window");

    const sourceId = db.prepare("SELECT source_id AS sourceId FROM issuer_benefit_source_state WHERE product_id = ?")
      .get(product.id).sourceId;
    db.prepare("UPDATE issuer_benefit_source_state SET next_attempt_at = ? WHERE source_id = ?")
      .run("2026-12-07T12:03:59.999Z", sourceId);
    const replay = await benefitWorker.runOneTick({ now: "2026-12-07T12:04:00.000Z" });
    assert.equal(replay.success, true);
    assert.equal(replay.changed, false);
    assert.equal(sourceCalls.length, 2);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots").get().count, 1,
      "unchanged replay does not duplicate the persisted source snapshot");
    assert.equal(walletRepository.listWalletRecords(owner, { recordType: "benefit", limit: 100 })
      .filter((record) => record.data.accountId === card.recordRef).length, product.benefits.length,
    "worker replay does not duplicate automatic benefit records");
  } finally {
    close();
  }
});

test("A1-CARD-DISCOVERY-HIGH-VOLUME-02: 137 supported historical accounts persist in bounded worker ticks beyond the old cap", () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-card-volume-test", resolveKey: () => Buffer.alloc(32, 0x5f) });
  const walletRepository = createWalletRepository(db, cryptor);
  const existingCardRef = randomUUID();
  seedRecord(walletRepository, owner, { recordRef: existingCardRef, recordType: "card_account", data: {
    id: existingCardRef, lifecycle: "active", product: { status: "owner_asserted", value: "Existing household card" },
  } });
  const observations = Array.from({ length: 137 }, (_, index) => makeObservation({
    amountMinor: 100 + index, name: "PURCHASE", accountName: "Chase Sapphire Preferred",
    accountRef: (index + 1).toString(16).padStart(64, "0"), accountMask: String(index).padStart(4, "0"),
    observationRef: randomUUID(), observedAt: `2026-12-${String((index % 28) + 1).padStart(2, "0")}T${String(Math.floor(index / 28)).padStart(2, "0")}:00:00.000Z`,
  }));
  const service = { listTransactions: () => ({ items: observations, nextCursor: null }) };
  const reconciler = createIssuerTransactionReconciler(db, { walletRepository, plaidTransactionsService: service });
  try {
    const first = reconciler.runOneTick({ now: "2026-12-07T12:00:00.000Z" });
    assert.equal(first.cardDiscovery.created, 100, "one persistent tick is bounded to 100 new card records");
    assert.equal(first.cardDiscovery.deferredCandidates, 37, "remaining exact products stay queued for the next automatic pass");
    assert.equal(first.cardDiscovery.totalCandidates, 137);
    assert.equal(first.cardDiscovery.accountGroupsTruncated, false);
    assert.equal(first.cardDiscovery.historyTruncated, false);
    const drafts = walletRepository.listWalletRecords(owner, { recordType: "card_account", limit: 200 })
      .filter((record) => record.data.lifecycle === "discovered");
    assert.equal(drafts.length, 100);
    assert.ok(drafts.every((record) => record.data.product.status === "observed_unconfirmed"));
    assert.equal(walletRepository.listWalletRecords(principal("user_member_001"), { recordType: "card_account", limit: 200 })
      .filter((record) => record.data.lifecycle === "discovered").length, 0, "automatically discovered account records remain private to their source owner");

    const second = reconciler.runOneTick({ now: "2026-12-07T12:02:00.000Z" });
    assert.equal(second.cardDiscovery.created, 37, "the next scheduled pass continues beyond the prior account groups");
    assert.equal(second.cardDiscovery.alreadyPresent, 100);
    assert.equal(second.cardDiscovery.deferredCandidates, 0);
    assert.equal(walletRepository.listWalletRecords(owner, { recordType: "card_account", limit: 200 })
      .filter((record) => record.data.lifecycle === "discovered").length, 137);

    const replay = reconciler.runOneTick({ now: "2026-12-07T12:04:00.000Z" });
    assert.equal(replay.cardDiscovery.created, 0);
    assert.equal(replay.cardDiscovery.alreadyPresent, 137);
    assert.equal(walletRepository.listWalletRecords(owner, { recordType: "card_account", limit: 200 })
      .filter((record) => record.data.lifecycle === "discovered").length, 137);
  } finally { close(); }
});

test("new same-product issuer evidence refreshes only the unconfirmed private card draft", () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-card-refresh-test", resolveKey: () => Buffer.alloc(32, 0x5d) });
  const walletRepository = createWalletRepository(db, cryptor);
  const cardRef = randomUUID();
  const accountRef = createHash("sha256").update("synthetic-discovered-card-refresh").digest("hex");
  const product = getCardCatalogProductById("us-chase-sapphire-preferred");
  const previousObservation = makeObservation({ amountMinor: 1_000, name: "COFFEE SHOP", accountName: "Chase Sapphire Preferred",
    accountRef, observationRef: randomUUID(), observedAt: "2026-11-20T12:00:00.000Z" });
  const latestObservation = makeObservation({ amountMinor: 2_000, name: "GROCERY STORE", accountName: "Chase Sapphire Preferred",
    accountRef, observationRef: randomUUID(), observedAt: "2026-12-06T12:00:00.000Z" });
  seedRecord(walletRepository, owner, { recordRef: cardRef, recordType: "card_account", data: {
    id: cardRef, sourceNamespace: "plaid-issuer-card-discovery-v1", lifecycle: "discovered",
    issuerAccountRef: accountRef, issuerDiscoveryObservationRef: previousObservation.observationRef,
    issuerDiscoveryObservedAt: previousObservation.observedAt, catalogProductId: product.id,
    catalogSnapshotVersion: getCardCatalogMetadata().version, issuer: { status: "observed_unconfirmed", value: product.issuer },
    product: { status: "observed_unconfirmed", value: product.name }, annualFee: { status: "unknown", value: null, reason: "Owner terms unknown" },
  } });
  const initialCard = walletRepository.readWalletRecord(owner, cardRef);
  const service = { listTransactions: () => ({ items: [previousObservation, latestObservation], nextCursor: null }) };
  const reconciler = createIssuerTransactionReconciler(db, { walletRepository, plaidTransactionsService: service });
  try {
    const result = reconciler.runOneTick({ now: NOW });
    assert.equal(result.cardDiscovery.created, 0);
    assert.equal(result.cardDiscovery.alreadyPresent, 1);
    const refreshed = walletRepository.readWalletRecord(owner, cardRef);
    assert.equal(refreshed.version, initialCard.version + 1);
    assert.equal(refreshed.data.issuerDiscoveryObservationRef, latestObservation.observationRef);
    assert.equal(refreshed.data.issuerDiscoveryObservedAt, latestObservation.observedAt);
    assert.equal(refreshed.data.issuer.provenance.evidenceRef, latestObservation.observationRef);
    assert.equal(refreshed.data.product.provenance.evidenceRef, latestObservation.observationRef);
    assert.deepEqual(refreshed.data.annualFee, { status: "unknown", value: null, reason: "Owner terms unknown" },
      "refreshing public discovery provenance never fills or overwrites personalized account terms");
    assert.equal(refreshed.data.lifecycle, "discovered");
  } finally { close(); }
});

test("a later ambiguous account name raises one review obligation without replacing the private card match", () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-card-conflict-test", resolveKey: () => Buffer.alloc(32, 0x5e) });
  const walletRepository = createWalletRepository(db, cryptor);
  const cardRef = randomUUID();
  const accountRef = createHash("sha256").update("synthetic-discovered-card-conflict").digest("hex");
  const preferred = getCardCatalogProductById("us-chase-sapphire-preferred");
  const reserve = getCardCatalogProductById("us-chase-sapphire-reserve");
  seedRecord(walletRepository, owner, { recordRef: cardRef, recordType: "card_account", data: {
    id: cardRef, sourceNamespace: "plaid-issuer-card-discovery-v1", lifecycle: "discovered", issuerAccountRef: accountRef,
    catalogProductId: preferred.id, issuerDiscoveryObservationRef: randomUUID(),
    product: { status: "observed_unconfirmed", value: preferred.name },
  } });
  const observations = [
    makeObservation({ amountMinor: 1_000, name: "PAYMENT", accountName: "Chase Sapphire Preferred", accountRef }),
    makeObservation({ amountMinor: 2_000, name: "PAYMENT", accountName: "Chase Sapphire Reserve", accountRef,
      observedAt: "2026-12-06T12:00:00.000Z" }),
  ];
  const service = { listTransactions: () => ({ items: observations, nextCursor: null }) };
  const reconciler = createIssuerTransactionReconciler(db, { walletRepository, plaidTransactionsService: service });
  try {
    const result = reconciler.runOneTick({ now: NOW });
    assert.equal(result.cardDiscovery.created, 0);
    assert.equal(result.cardDiscovery.ambiguousOrUnsupported, 1);
    assert.equal(result.cardDiscovery.conflicts, 1);
    assert.equal(result.cardDiscovery.reviewActionsCreated, 1);
    assert.equal(walletRepository.readWalletRecord(owner, cardRef).data.catalogProductId, preferred.id);
    const actionCount = () => db.prepare("SELECT COUNT(*) AS count FROM actions WHERE kind = 'wallet.issuer_card_discovery_review' AND subject_ref = ?").get(cardRef).count;
    assert.equal(actionCount(), 1);
    const inbox = listActionInbox(db, owner);
    const review = inbox.actions.find((item) => item.title === "Review changed card match");
    assert.equal(review?.workflowHref, "/wallet");
    assert.equal(review?.workflowLabel, "Review card match");
    assert.equal(listActionInbox(db, principal("user_member_001")).actions.some((item) => item.workflowHref === "/wallet"), false,
      "the changed account match review remains private to its source owner");
    const replay = reconciler.runOneTick({ now: "2026-12-07T12:01:01.000Z" });
    assert.equal(replay.cardDiscovery.reviewActionsCreated, 0);
    assert.equal(actionCount(), 1, "replaying the same conflict does not duplicate the owner review obligation");
    assert.equal(walletRepository.readWalletRecord(owner, cardRef).data.catalogProductId, preferred.id,
      "a later ambiguous name cannot silently replace an earlier product candidate");
    assert.ok(reserve.id !== preferred.id);
  } finally { close(); }
});

test("authorized posted credits and offer-window purchases are automatically persisted once, with ambiguous attribution held", () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-reconcile-test", resolveKey: () => Buffer.alloc(32, 0x52) });
  const walletRepository = createWalletRepository(db, cryptor);
  const cardRef = randomUUID();
  const accountRef = createHash("sha256").update("synthetic-issuer-account").digest("hex");
  const sourceEvidence = `familyos://issuer-observation/${randomUUID()}`;
  const credit = makeObservation({ amountMinor: -1_500, name: "STREAMING CREDIT", accountRef });
  const travelCredit = makeObservation({ amountMinor: -2_000, name: "TRAVEL CREDIT", accountRef });
  const purchase = makeObservation({ amountMinor: 12_345, name: "GROCERY MARKET", accountRef });
  const ambiguous = makeObservation({ amountMinor: -2_500, name: "SHARED CREDIT", accountRef });
  const unauthorized = makeObservation({ amountMinor: -900, name: "STREAMING CREDIT", accountRef, authorized: false });
  const cappedFirst = makeObservation({ amountMinor: -4_000, name: "CAP CREDIT", accountRef,
    observationRef: "55555555-5555-4555-8555-555555555551" });
  const cappedSecond = makeObservation({ amountMinor: -3_000, name: "CAP CREDIT", accountRef,
    observationRef: "55555555-5555-4555-8555-555555555552" });
  const observations = [credit, travelCredit, purchase, ambiguous, unauthorized, cappedFirst, cappedSecond];
  const card = {
    id: cardRef, lifecycle: "active", issuerAccountRef: accountRef,
    product: { status: "confirmed", value: "Synthetic issuer card", provenance: null },
  };
  seedRecord(walletRepository, owner, { recordRef: cardRef, recordType: "card_account", data: card });

  const streamingRule = makeRule({ id: randomUUID(), cardRef, label: "Streaming credit", descriptor: "STREAMING CREDIT", evidenceRef: sourceEvidence });
  const travelRule = makeRule({ id: randomUUID(), cardRef, label: "Travel credit A", descriptor: "TRAVEL CREDIT", evidenceRef: sourceEvidence });
  const duplicateTravelRule = makeRule({ id: randomUUID(), cardRef, label: "Travel credit B", descriptor: "TRAVEL CREDIT", evidenceRef: sourceEvidence });
  const ambiguousRuleA = makeRule({ id: randomUUID(), cardRef, label: "Shared credit A", descriptor: "SHARED CREDIT", evidenceRef: sourceEvidence });
  const ambiguousRuleB = makeRule({ id: randomUUID(), cardRef, label: "Shared credit B", descriptor: "SHARED CREDIT", evidenceRef: sourceEvidence });
  const cappedRule = { ...makeRule({ id: randomUUID(), cardRef, label: "Capped credit", descriptor: "CAP CREDIT", evidenceRef: sourceEvidence }), capMinor: 5_000 };
  const purchaseRule = { ...makeRule({ id: randomUUID(), cardRef, label: "Grocery monthly benefit", descriptor: "UNUSED CREDIT", evidenceRef: sourceEvidence }),
    issuerPurchaseMatch: { version: 1, descriptor: "GROCERY MARKET", sourceEvidenceRef: sourceEvidence, sourceAsOf: DATE,
      observedCount: 2, distinctMonthCount: 2, ownerConfirmed: true } };
  for (const rule of [streamingRule, travelRule, duplicateTravelRule, ambiguousRuleA, ambiguousRuleB, cappedRule, purchaseRule]) {
    seedRecord(walletRepository, owner, { recordRef: rule.id, recordType: "benefit", data: rule });
  }

  const offerRef = randomUUID();
  const bonusSource = `familyos://issuer-observation/${randomUUID()}`;
  const contract = {
    recordRef: offerRef, id: offerRef, title: "Owner confirmed welcome offer", offerType: "welcome",
    reward: { kind: "points", value: "50000", currency: null }, currency: "USD", thresholdMinor: 300_000,
    startsOn: "2026-11-01", endsOn: "2027-01-31", status: "confirmed",
    provenance: { sourceId: "owner", evidenceRef: bonusSource, capturedAt: NOW, asOf: DATE, policyVersion: "owner-v1" },
    accountRef: cardRef, sourceLabel: "Owner reviewed offer terms", sourceEvidenceRef: bonusSource,
    sourceAsOf: DATE, ownerConfirmedTerms: true,
  };
  seedRecord(walletRepository, owner, { recordRef: offerRef, recordType: "bonus_contract", data: contract });

  let listCalls = 0;
  const service = {
    listTransactions(requestPrincipal, { cursor = null } = {}) {
      assert.equal(requestPrincipal.householdId, owner.householdId);
      assert.equal(requestPrincipal.userId, owner.userId);
      listCalls += 1;
      if (cursor !== null) throw new Error("unexpected cursor");
      return { items: observations, nextCursor: null };
    },
  };
  const reconciler = createIssuerTransactionReconciler(db, { walletRepository, plaidTransactionsService: service });

  try {
    const first = reconciler.runOneTick({ now: NOW });
    assert.deepEqual(first, {
      attempted: true, success: true, scanned: observations.length,
      benefitCreated: 2, benefitUpdated: 0, benefitArchived: 0, bonusCreated: 1, bonusUpdated: 0,
      bonusArchived: 0, bonusRefundCreated: 0, sourceConflicts: 0, reviewActionsCreated: 0, purchaseReviewActionsCreated: 1, ambiguousCredits: 2, truncated: false,
      cardDiscovery: { created: 0, alreadyPresent: 0, deferredCandidates: 0, ambiguousOrUnsupported: 0, conflicts: 0,
        reviewActionsCreated: 0, totalCandidates: 1, accountGroupsTruncated: false, historyTruncated: false },
    });
    assert.equal(listCalls, 1);

    const benefitUseRef = issuerBenefitUseRecordRef(streamingRule.id, credit.observationRef);
    const benefitUse = walletRepository.readWalletRecord(owner, benefitUseRef);
    assert.equal(benefitUse.recordType, "benefit_use");
    assert.equal(benefitUse.data.sourceEvidenceRef, `familyos://issuer-observation/${credit.observationRef}`);
    assert.equal(benefitUse.data.amountMinor, 1_500);
    assert.equal(benefitUse.data.evidence, "confirmed");
    assert.equal(benefitUse.data.posting, "posted");
    assert.equal(benefitUse.data.sourceLabel, "Automatically reconciled · STREAMING CREDIT");
    const balance = calculateBenefitBalance(streamingRule, [benefitUse.data], NOW);
    assert.equal(balance.confirmedUsed.minor, 1_500);
    assert.equal(balance.confirmedRemaining.minor, 3_500);
    assert.throws(() => walletRepository.readWalletRecord(owner, issuerBenefitUseRecordRef(travelRule.id, travelCredit.observationRef)),
      (error) => error?.code === "not_found", "a transaction matching two confirmed benefit rules is not automatically attributed");
    assert.throws(() => walletRepository.readWalletRecord(owner, issuerBenefitUseRecordRef(streamingRule.id, unauthorized.observationRef)),
      (error) => error?.code === "not_found", "a source observation without current authorization is never persisted");
    const cappedUseRef = issuerBenefitUseRecordRef(cappedRule.id, cappedFirst.observationRef);
    const cappedUse = walletRepository.readWalletRecord(owner, cappedUseRef);
    assert.equal(cappedUse.data.amountMinor, 4_000);
    assert.throws(() => walletRepository.readWalletRecord(owner, issuerBenefitUseRecordRef(cappedRule.id, cappedSecond.observationRef)),
      (error) => error?.code === "not_found", "a later credit that exceeds the remaining period cap stays unassigned");

    const bonusActivityRow = db.prepare(`SELECT record_ref AS recordRef FROM wallet_records
      WHERE household_id = ? AND owner_id = ? AND record_type = 'bonus_posting'`).get(owner.householdId, owner.userId);
    assert.ok(bonusActivityRow);
    const bonusActivity = walletRepository.readWalletRecord(owner, bonusActivityRow.recordRef);
    assert.equal(bonusActivity.data.contractRef, offerRef);
    assert.equal(bonusActivity.data.amountMinor, purchase.amountMinor);
    assert.equal(bonusActivity.data.eligibility, "unknown");
    assert.equal(bonusActivity.data.ownerConfirmedEligibility, false);
    assert.equal(bonusActivity.data.sourceEvidenceRef, `familyos://issuer-observation/${purchase.observationRef}`);
    const progress = bonusProgress(contract, [bonusActivity.data]);
    assert.equal(progress.confirmedSpend.minor, 0);
    assert.equal(progress.unresolvedActivityMinor, purchase.amountMinor,
      "automatic spend tracking does not claim issuer eligibility or count toward the welcome bonus");

    const purchaseReview = listActionInbox(db, owner).actions.find((action) => action.title === "Review possible benefit use");
    assert.ok(purchaseReview, "a newly observed exact purchase match creates an inbox task without guessing applied amount or eligibility");
    assert.equal(purchaseReview.workflowHref, `/wallet/benefits?benefitRef=${encodeURIComponent(purchaseRule.id)}`);
    assert.equal(purchaseReview.sourceRef, null, "the inbox does not expose a raw bank observation reference");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM actions WHERE kind = 'wallet.issuer_purchase_use_review' AND subject_ref = ?")
      .get(purchaseRule.id).count, 1);
    assert.equal(listActionInbox(db, principal("user_member_001")).actions.some((action) => action.title === "Review possible benefit use"), false,
      "owner-private purchase review tasks are not visible to another household member");

    const beforeUse = benefitUse.version;
    const beforeBonus = bonusActivity.version;
    const replay = reconciler.runOneTick({ now: "2026-12-07T12:01:01.000Z" });
    assert.equal(replay.benefitCreated, 0);
    assert.equal(replay.bonusCreated, 0);
    assert.equal(walletRepository.readWalletRecord(owner, benefitUseRef).version, beforeUse);
    assert.equal(walletRepository.readWalletRecord(owner, bonusActivityRow.recordRef).version, beforeBonus);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM wallet_records WHERE household_id = ? AND owner_id = ? AND record_type = 'benefit_use'")
      .get(owner.householdId, owner.userId).count, 2, "replay creates no duplicate private use records");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM wallet_records WHERE household_id = ? AND owner_id = ? AND record_type = 'bonus_posting'")
      .get(owner.householdId, owner.userId).count, 1, "replay creates no duplicate bonus activities");

    purchase.amountMinor = 12_500;
    const correctedPurchase = reconciler.runOneTick({ now: "2026-12-07T12:02:02.000Z" });
    assert.equal(correctedPurchase.purchaseReviewActionsCreated, 1, "a corrected source fact produces a new review obligation");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM actions WHERE kind = 'wallet.issuer_purchase_use_review' AND subject_ref = ? AND state = 'dismissed'")
      .get(purchaseRule.id).count, 1, "the old source-version task is withdrawn when its evidence changes");
    assert.equal(listActionInbox(db, owner).actions.filter((action) => action.title === "Review possible benefit use").length, 1,
      "only the current source-version review remains actionable");

    const purchaseUseRef = issuerBenefitPurchaseUseRecordRef(purchaseRule.id, purchase.observationRef);
    const purchaseUseData = validateBenefitUse(purchaseUseRef, {
      benefitRef: purchaseRule.id, amount: "4.00", date: purchase.transactionDate, subjectMemberId: null,
      subjectEligibilityState: "not_applicable", posting: "posted", evidenceState: "unknown",
      sourceEvidenceRef: `familyos://issuer-observation/${purchase.observationRef}`, sourceLabel: "Owner confirmed synthetic applied amount",
      sourceAsOf: DATE, ownerConfirmedUse: true,
    }, purchaseRule, { now: NOW, evidenceAvailable: true, existingUses: [] });
    seedRecord(walletRepository, owner, { recordRef: purchaseUseRef, recordType: "benefit_use", data: purchaseUseData });
    const purchaseUseReviewed = reconciler.runOneTick({ now: "2026-12-07T12:03:03.000Z" });
    assert.equal(purchaseUseReviewed.purchaseReviewActionsCreated, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM actions WHERE kind = 'wallet.issuer_purchase_use_review' AND subject_ref = ? AND state = 'dismissed'")
      .get(purchaseRule.id).count, 2, "the review task closes once the owner records the exact applied amount");

    credit.amountMinor = -1_700;
    const correctedCredit = reconciler.runOneTick({ now: "2026-12-07T12:04:04.000Z" });
    assert.equal(correctedCredit.benefitUpdated, 1);
    const correctedUse = walletRepository.readWalletRecord(owner, benefitUseRef);
    assert.equal(correctedUse.data.amountMinor, 1_700);
    assert.equal(correctedUse.version, beforeUse + 1);
    assert.equal(calculateBenefitBalance(streamingRule, [correctedUse.data], NOW).confirmedUsed.minor, 1_700);

    credit.sourceAuthorized = false;
    const revokedSource = reconciler.runOneTick({ now: "2026-12-07T12:05:05.000Z" });
    assert.equal(revokedSource.benefitArchived, 1);
    assert.equal(walletRepository.readWalletRecord(owner, benefitUseRef).status, "archived");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM actions WHERE kind = 'wallet.issuer_transaction_review' AND subject_ref = ?")
      .get(benefitUseRef).count, 1, "loss of current source authorization withdraws the projection and is surfaced once");
  } finally {
    close();
  }
});

test("a truncated high-volume issuer history keeps one live benefit-purchase review task as candidates change", () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-purchase-truncated-test", resolveKey: () => Buffer.alloc(32, 0x5a) });
  const walletRepository = createWalletRepository(db, cryptor);
  const cardRef = randomUUID();
  const accountRef = createHash("sha256").update("synthetic-truncated-issuer-account").digest("hex");
  const sourceEvidence = `familyos://issuer-observation/${randomUUID()}`;
  seedRecord(walletRepository, owner, { recordRef: cardRef, recordType: "card_account", data: {
    id: cardRef, lifecycle: "active", issuerAccountRef: accountRef,
    product: { status: "confirmed", value: "Synthetic issuer card", provenance: null },
  } });
  const rule = { ...makeRule({ id: randomUUID(), cardRef, label: "Travel merchant benefit", descriptor: "UNUSED CREDIT", evidenceRef: sourceEvidence }),
    issuerPurchaseMatch: { version: 1, descriptor: "SYNTHETIC TRAVEL MERCHANT", sourceEvidenceRef: sourceEvidence, sourceAsOf: DATE,
      observedCount: 2, distinctMonthCount: 2, ownerConfirmed: true } };
  seedRecord(walletRepository, owner, { recordRef: rule.id, recordType: "benefit", data: rule });

  const filler = Array.from({ length: 24_997 }, (_, index) => makeObservation({ amountMinor: 125, name: `UNMATCHED PURCHASE ${index}`,
    accountRef, observationRef: createHash("sha256").update(`synthetic-unmatched-${index}`).digest("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-4$3-8$4-$5") }));
  let purchases = [
    makeObservation({ amountMinor: 2_400, name: "SYNTHETIC TRAVEL MERCHANT", accountRef, date: "2026-09-18" }),
    makeObservation({ amountMinor: 1_800, name: "SYNTHETIC TRAVEL MERCHANT", accountRef, date: "2026-10-18" }),
    makeObservation({ amountMinor: 3_100, name: "SYNTHETIC TRAVEL MERCHANT", accountRef, date: "2026-11-18" }),
    makeObservation({ amountMinor: 2_700, name: "SYNTHETIC TRAVEL MERCHANT", accountRef, date: "2026-12-01" }),
  ];
  const service = {
    listTransactions(_principal, { cursor = null, limit }) {
      const offset = cursor ? Number(cursor) : 0;
      const observations = [...purchases, ...filler];
      const items = observations.slice(offset, offset + limit);
      return { items, nextCursor: offset + items.length < observations.length ? String(offset + items.length) : null };
    },
  };
  const reconciler = createIssuerTransactionReconciler(db, { walletRepository, plaidTransactionsService: service });
  const actionCount = () => db.prepare(`SELECT COUNT(*) AS count FROM actions a JOIN entity_registry e ON e.entity_ref = a.action_id
    WHERE a.kind = 'wallet.issuer_purchase_use_review' AND a.subject_ref = ? AND e.household_id = ? AND e.owner_id = ? AND e.deleted_at IS NULL
      AND a.state IN ('proposed', 'open', 'acknowledged', 'deferred', 'ready_for_owner', 'human_asserted', 'blocked')`)
    .get(rule.id, owner.householdId, owner.userId).count;
  try {
    const first = reconciler.runOneTick({ now: NOW });
    assert.equal(first.truncated, true, "the fixture reaches the reconciler's 25,000-observation bound");
    assert.equal(first.purchaseReviewActionsCreated, 1);
    assert.equal(actionCount(), 1);

    purchases = [...purchases, makeObservation({ amountMinor: 2_900, name: "SYNTHETIC TRAVEL MERCHANT", accountRef, date: "2026-12-02" })];
    const changed = reconciler.runOneTick({ now: "2026-12-07T12:01:00.000Z" });
    assert.equal(changed.truncated, true);
    assert.equal(changed.purchaseReviewActionsCreated, 0, "a changed set uses the existing live route when prior history cannot be fully checked");
    assert.equal(actionCount(), 1, "a high-volume replay cannot multiply open review tasks for one benefit");
    assert.equal(listActionInbox(db, owner).actions.filter((action) => action.title === "Review possible benefit use").length, 1);

    const replay = reconciler.runOneTick({ now: "2026-12-07T12:02:00.000Z" });
    assert.equal(replay.purchaseReviewActionsCreated, 0);
    assert.equal(actionCount(), 1, "unchanged truncated replay retains one grouped task");
  } finally { close(); }
});

test("an explicitly labeled exact posted issuer refund auto-links to one persisted offer purchase and replays safely", () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-refund-reconcile-test", resolveKey: () => Buffer.alloc(32, 0x6b) });
  const walletRepository = createWalletRepository(db, cryptor);
  const cardRef = randomUUID();
  const accountRef = createHash("sha256").update("synthetic-issuer-refund-account").digest("hex");
  const purchase = makeObservation({ amountMinor: 12_345, name: "AMAZON.COM PURCHASE", merchantName: "Amazon.com",
    date: "2026-11-20", accountRef });
  const refund = makeObservation({ amountMinor: -12_345, name: "AMAZON.COM REFUND", merchantName: " amazon.com ",
    date: "2027-02-02", accountRef });
  const card = {
    id: cardRef, lifecycle: "active", issuerAccountRef: accountRef,
    product: { status: "confirmed", value: "Synthetic issuer card", provenance: null },
  };
  seedRecord(walletRepository, owner, { recordRef: cardRef, recordType: "card_account", data: card });
  const contractRef = randomUUID();
  const contract = {
    recordRef: contractRef, id: contractRef, title: "Confirmed synthetic offer", offerType: "welcome",
    reward: { kind: "points", value: "50000", currency: null }, currency: "USD", thresholdMinor: 300_000,
    startsOn: "2026-11-01", endsOn: "2026-11-30", status: "confirmed",
    provenance: { sourceId: "owner", evidenceRef: "synthetic-offer-evidence", capturedAt: NOW, asOf: DATE, policyVersion: "test-v1" },
    accountRef: cardRef, sourceLabel: "Owner reviewed synthetic offer", sourceEvidenceRef: "synthetic-offer-evidence",
    sourceAsOf: DATE, ownerConfirmedTerms: true,
  };
  seedRecord(walletRepository, owner, { recordRef: contractRef, recordType: "bonus_contract", data: contract });
  const observations = [refund, purchase];
  const service = { listTransactions(requestPrincipal) {
    assert.equal(requestPrincipal.userId, owner.userId);
    return { items: observations, nextCursor: null };
  } };
  const reconciler = createIssuerTransactionReconciler(db, { walletRepository, plaidTransactionsService: service });
  try {
    const first = reconciler.runOneTick({ now: NOW });
    assert.deepEqual(first, {
      attempted: true, success: true, scanned: 2, benefitCreated: 0,
      benefitUpdated: 0, benefitArchived: 0, bonusCreated: 2, bonusUpdated: 0, bonusArchived: 0,
      bonusRefundCreated: 1, sourceConflicts: 0, reviewActionsCreated: 0, purchaseReviewActionsCreated: 0, ambiguousCredits: 0, truncated: false,
      cardDiscovery: { created: 0, alreadyPresent: 0, deferredCandidates: 0, ambiguousOrUnsupported: 0, conflicts: 0,
        reviewActionsCreated: 0, totalCandidates: 1, accountGroupsTruncated: false, historyTruncated: false },
    });
    const rows = walletRepository.listWalletRecords(owner, { recordType: "bonus_posting", limit: 10 });
    const purchaseRecord = rows.find((record) => record.data.kind === "purchase");
    const refundRecord = rows.find((record) => record.data.kind === "refund");
    assert.ok(purchaseRecord && refundRecord);
    assert.equal(refundRecord.data.amountMinor, -12_345);
    assert.equal(refundRecord.data.originalPurchaseIdentity, purchaseRecord.recordRef);
    assert.equal(refundRecord.data.sourceEvidenceRef, `familyos://issuer-observation/${refund.observationRef}`);
    assert.equal(refundRecord.data.eligibility, "unknown");
    assert.equal(refundRecord.data.ownerConfirmedEligibility, false);
    const progress = bonusProgress(contract, rows.map((record) => record.data));
    assert.equal(progress.confirmedSpend.minor, 0);
    assert.equal(progress.unresolvedActivityMinor, 24_690,
      "source-matched buy and refund remain unresolved until issuer eligibility is reviewed");

    const beforeVersions = new Map(rows.map((record) => [record.recordRef, record.version]));
    const replay = reconciler.runOneTick({ now: "2026-12-07T12:01:01.000Z" });
    assert.equal(replay.bonusCreated, 0);
    assert.equal(replay.bonusRefundCreated, 0);
    const after = walletRepository.listWalletRecords(owner, { recordType: "bonus_posting", limit: 10 });
    assert.equal(after.length, 2);
    for (const record of after) assert.equal(record.version, beforeVersions.get(record.recordRef));

    purchase.pending = true;
    const pendingUpdate = reconciler.runOneTick({ now: "2026-12-07T12:02:02.000Z" });
    assert.equal(pendingUpdate.bonusUpdated, 1);
    assert.equal(pendingUpdate.bonusArchived, 1, "a pending purchase stops supporting its prior refund match");
    let revisedPurchase = walletRepository.readWalletRecord(owner, purchaseRecord.recordRef);
    assert.equal(revisedPurchase.data.posting, "pending", "a pending correction no longer presents as posted spend");
    assert.equal(walletRepository.readWalletRecord(owner, refundRecord.recordRef).status, "archived");

    purchase.pending = false;
    purchase.amountMinor = 15_000;
    const correctedPurchase = reconciler.runOneTick({ now: "2026-12-07T12:03:03.000Z" });
    assert.equal(correctedPurchase.bonusUpdated, 1);
    assert.equal(correctedPurchase.bonusArchived, 0);
    revisedPurchase = walletRepository.readWalletRecord(owner, purchaseRecord.recordRef);
    let revisedRefund = walletRepository.readWalletRecord(owner, refundRecord.recordRef);
    assert.equal(revisedPurchase.data.amountMinor, 15_000);
    assert.equal(revisedRefund.status, "archived", "the prior refund remains withdrawn after the corrected purchase amount no longer matches");

    purchase.amountMinor = 16_000;
    assert.equal(reconciler.runOneTick({ now: "2026-12-07T12:04:04.000Z" }).bonusUpdated, 1);
    purchase.amountMinor = 15_000;
    const revertedPurchase = reconciler.runOneTick({ now: "2026-12-07T12:05:05.000Z" });
    assert.equal(revertedPurchase.bonusUpdated, 1, "a source correction can safely return to a previously observed value");
    revisedPurchase = walletRepository.readWalletRecord(owner, purchaseRecord.recordRef);
    assert.equal(revisedPurchase.data.amountMinor, 15_000, "old command receipts cannot suppress a valid source reversion");

    // Simulate a worker stop after its wallet command committed but before it
    // saved the projection fingerprint. The next tick recognizes and repairs
    // that exact derived value rather than mislabeling it an owner edit.
    purchase.amountMinor = 16_000;
    revisedPurchase = walletRepository.readWalletRecord(owner, purchaseRecord.recordRef);
    walletRepository.updateWalletRecord(owner, revisedPurchase.recordRef, {
      expectedVersion: revisedPurchase.version, clientActionId: randomUUID(),
      data: { ...revisedPurchase.data, amountMinor: 16_000 }, status: revisedPurchase.status,
      now: "2026-12-07T12:05:30.000Z",
    });
    const recoveredCheckpoint = reconciler.runOneTick({ now: "2026-12-07T12:06:06.000Z" });
    assert.equal(recoveredCheckpoint.bonusUpdated, 0);
    assert.equal(recoveredCheckpoint.sourceConflicts, 0, "an interrupted worker checkpoint is replay-safe");
    revisedPurchase = walletRepository.readWalletRecord(owner, purchaseRecord.recordRef);
    assert.equal(revisedPurchase.data.amountMinor, 16_000);

    walletRepository.updateWalletRecord(owner, revisedPurchase.recordRef, {
      expectedVersion: revisedPurchase.version, clientActionId: randomUUID(),
      data: { ...revisedPurchase.data, amountMinor: 14_000 }, status: revisedPurchase.status,
      now: "2026-12-07T12:06:30.000Z",
    });
    purchase.amountMinor = 17_000;
    const ownerChanged = reconciler.runOneTick({ now: "2026-12-07T12:07:07.000Z" });
    revisedPurchase = walletRepository.readWalletRecord(owner, purchaseRecord.recordRef);
    assert.equal(revisedPurchase.data.amountMinor, 14_000, "owner-modified projections are never overwritten by the worker");
    assert.equal(ownerChanged.sourceConflicts, 1);
    assert.equal(ownerChanged.reviewActionsCreated, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM actions WHERE kind = 'wallet.issuer_transaction_review' AND subject_ref = ?")
      .get(purchaseRecord.recordRef).count, 1);

    const additionalPurchase = makeObservation({ amountMinor: 20_000, name: "MARKET PURCHASE", merchantName: "Market",
      date: "2026-11-22", accountRef, observationRef: randomUUID() });
    observations.push(additionalPurchase);
    assert.equal(reconciler.runOneTick({ now: "2026-12-07T12:08:08.000Z" }).bonusCreated, 1);
    additionalPurchase.state = "removed";
    const withdrawn = reconciler.runOneTick({ now: "2026-12-07T12:09:09.000Z" });
    const additionalRecordRef = issuerBonusActivityRecordRef(contractRef, additionalPurchase.observationRef);
    assert.equal(withdrawn.bonusArchived, 1);
    assert.equal(walletRepository.readWalletRecord(owner, additionalRecordRef).status, "archived");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM actions WHERE kind = 'wallet.issuer_transaction_review' AND subject_ref = ?")
      .get(additionalRecordRef).count, 1, "a provider-removed bonus purchase receives one owner review action");
  } finally {
    close();
  }
});
