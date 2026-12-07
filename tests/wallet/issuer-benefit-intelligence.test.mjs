import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createWalletRepository } from "../../packages/modules/wallet/persistence.mjs";
import { createPayloadCryptor } from "../../packages/platform/crypto/index.mjs";
import { getCardCatalogMetadata, getCardCatalogProductById } from "../../packages/modules/wallet/card-catalog.mjs";
import { createIssuerBenefitIntelligenceWorker } from "../../packages/modules/wallet/issuer-benefit-worker.mjs";
import {
  extractIssuerBenefitIntelligence,
  htmlToIssuerText,
  issuerBenefitSourceCandidates,
  resolveIssuerBenefitField,
} from "../../packages/modules/wallet/issuer-benefit-intelligence.mjs";
import { fixture } from "../platform/helpers.mjs";

const NOW = "2026-12-07T12:00:00.000Z";
const HOST = "https://creditcards.chase.com/rewards-credit-cards/sapphire/reserve";

function textFixture(amount, effectiveFrom = "2026-01-01", effectiveTo = "2026-12-31") {
  return [
    "Streaming Credits",
    "Receive up to $" + amount + " in statement credits each month for eligible streaming subscriptions. Enrollment required. Only primary cardmembers are eligible. Purchases through third-party app stores are excluded. Effective as of " + effectiveFrom + " and expires on " + effectiveTo + ".",
  ].join("\n");
}

test("official benefit extraction preserves field evidence, explicit effective dates, and personalized uncertainty", () => {
  const text = textFixture("7.00");
  const result = extractIssuerBenefitIntelligence({
    sourceText: text,
    sourceUrl: HOST,
    issuerId: "chase",
    productId: "product-fixture",
    benefits: [{ id: "streaming-credit", title: "Streaming Credits", description: "Streaming subscription statement credit" }],
    capturedAt: NOW,
    contentSha256: createHash("sha256").update(text).digest("hex"),
  });
  const candidate = result.candidates[0];
  assert.equal(candidate.state, "source_match_unconfirmed");
  assert.equal(candidate.terms.amountMinor.value, "700");
  assert.equal(candidate.terms.amountSchedule.state, "observed_unconfirmed");
  assert.deepEqual(candidate.terms.amountSchedule.value, [{ amountMinor: "700", currency: "USD", kind: "statement_credit", cadence: "monthly" }]);
  assert.equal(candidate.terms.cadence.value, "monthly");
  assert.equal(candidate.terms.enrollmentRequirement.value, "required");
  assert.equal(candidate.terms.effectiveFrom.value, "2026-01-01");
  assert.equal(candidate.terms.effectiveTo.value, "2026-12-31");
  assert.equal(candidate.terms.applicability.state, "unknown");
  assert.equal(result.source.sourceAsOf, null, "page capture is not promoted to issuer publication or effective date");
  assert.ok(candidate.terms.exclusions.evidence[0].quote.includes("third-party app stores"));
});

test("issuer benefit fixture keeps merchant, eligibility, enrollment, renewal and expiry terms separately sourced", () => {
  const sourceText = [
    "Premium Streaming Credit",
    "Primary cardmembers may receive up to $12 in statement credits per calendar month when they enroll. The credit applies only to purchases made through StreamCo directly. Purchases through third-party app stores are not eligible. Enrollment required.",
    "The benefit renews each cardmember year. Unused credits expire on account anniversary. Effective on 2026-01-01 and valid through 2026-12-31.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: HOST, issuerId: "chase", productId: "field-coverage-fixture",
    benefits: [{ id: "streaming", title: "Premium Streaming Credit", description: "Synthetic test passage only" }],
    capturedAt: NOW,
  });
  const terms = result.candidates[0].terms;
  assert.equal(terms.amountMinor.value, "1200");
  assert.equal(terms.cadence.value, "monthly", JSON.stringify(terms.cadence));
  assert.equal(terms.enrollmentRequirement.value, "required");
  assert.ok(terms.merchantConstraints.value.some((text) => text.includes("made through StreamCo")), JSON.stringify(terms.merchantConstraints));
  assert.ok(terms.eligibility.value.some((text) => text.includes("Primary cardmembers")), JSON.stringify(terms.eligibility));
  assert.ok(terms.exclusions.value.some((text) => text.includes("third-party app stores")));
  assert.ok(terms.renewal.value.some((text) => text.includes("renews each cardmember year")));
  assert.ok(terms.expiration.value.some((text) => text.includes("expire on account anniversary")));
  assert.equal(terms.effectiveFrom.value, "2026-01-01");
  assert.equal(terms.effectiveTo.value, "2026-12-31");
  assert.equal(terms.applicability.state, "unknown");
  for (const field of ["amountMinor", "cadence", "enrollmentRequirement", "merchantConstraints", "eligibility", "exclusions", "renewal", "expiration", "effectiveFrom", "effectiveTo"]) {
    assert.ok(terms[field].evidence.length > 0, `${field} retains passage-level evidence`);
  }
});

test("a single issuer cadence in a benefit section binds a separately stated credit amount without guessing across schedules", () => {
  const sourceText = [
    "Direct Streaming Credit",
    "Receive up to $9.50 in statement credits for StreamCo subscriptions paid directly to StreamCo.",
    "The credit is available each calendar month while the account is open.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: HOST, issuerId: "chase", productId: "separate-cadence-fixture",
    benefits: [{ id: "direct-streaming", title: "Direct Streaming Credit" }], capturedAt: NOW,
  });
  assert.deepEqual(result.candidates[0].terms.amountSchedule.value, [
    { amountMinor: "950", currency: "USD", kind: "statement_credit", cadence: "monthly" },
  ]);

  const conflictingText = [
    "Direct Streaming Credit",
    "Receive up to $9.50 in statement credits for direct subscriptions, with a separate annual cap of $80.",
    "The monthly credit is available each calendar month; the annual cap resets every calendar year.",
  ].join("\n");
  const conflicting = extractIssuerBenefitIntelligence({
    sourceText: conflictingText, sourceUrl: HOST, issuerId: "chase", productId: "multi-cadence-fixture",
    benefits: [{ id: "direct-streaming", title: "Direct Streaming Credit" }], capturedAt: NOW,
  });
  assert.ok(conflicting.candidates[0].terms.amountSchedule.value.every((item) => item.cadence === null),
    "two section cadences are not assigned to individual amounts without a local binding");
});

test("monetary schedules separate statement credits from estimated values and insurance limits", () => {
  const sourceText = [
    "Airport Lounge Access",
    "Enjoy over $850 in annual value through airport lounges and partner access.",
    "Travel Insurance",
    "Trip cancellation coverage pays up to $10,000 per covered trip under the insurance policy.",
    "Uber Cash",
    "Add your card to receive $15 in Uber Cash each month, plus a bonus $20 in December when you select this card for payment.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: "https://www.americanexpress.com/us/credit-cards/card/platinum/", issuerId: "amex", productId: "schedule-fixture",
    benefits: [
      { id: "lounge", title: "Airport Lounge Access" },
      { id: "insurance", title: "Travel Insurance" },
      { id: "uber", title: "Uber Cash" },
    ], capturedAt: NOW,
  });
  assert.equal(result.candidates[0].terms.amountMinor.state, "unknown", "estimated access value is not a wallet credit amount");
  assert.equal(result.candidates[0].terms.amountKind.value, "estimated_value");
  assert.equal(result.candidates[1].terms.amountMinor.state, "unknown", "insurance coverage limit is not a recurring card credit");
  assert.equal(result.candidates[1].terms.amountKind.value, "insurance_limit");
  assert.deepEqual(result.candidates[1].terms.coverageLimits.value, [
    { amountMinor: "1000000", currency: "USD", scope: "per covered trip" },
  ]);
  assert.deepEqual(result.candidates[2].terms.amountSchedule.value, [
    { amountMinor: "1500", currency: "USD", kind: "closed_loop_cash", cadence: "monthly" },
    { amountMinor: "2000", currency: "USD", kind: "closed_loop_cash", cadence: "calendar_month_12" },
  ]);
  assert.equal(result.candidates[2].terms.amountMinor.state, "disputed", "a compound schedule is not reduced to one misleading allowance amount");
});

test("HTML heading boundaries prevent adjacent benefit amounts leaking into another benefit", () => {
  const sourceText = htmlToIssuerText("<h2>Streaming Credit</h2><p>Up to $7 each month for streaming subscriptions.</p><h2>Hotel Credit</h2><p>Up to $600 per calendar year for qualifying hotel bookings.</p>");
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: HOST, issuerId: "chase", productId: "product-fixture",
    benefits: [{ id: "streaming", title: "Streaming Credit", description: "Streaming subscription statement credit" }],
    capturedAt: NOW,
  });
  assert.equal(result.candidates[0].terms.amountMinor.value, "700");
  assert.equal(result.candidates[0].terms.cadence.value, "monthly");
  assert.ok(result.candidates[0].terms.amountMinor.evidence.every((item) => !item.quote?.includes("$600")));
});

test("conflicting exact term candidates are disputed and malformed evidence is not accepted", () => {
  const sourceText = htmlToIssuerText("<h2>Streaming Credits</h2><p>Receive up to $7.00 in statement credits each month for eligible streaming subscriptions.</p>") + "\n" +
    htmlToIssuerText("<h2>Streaming Credits</h2><p>Receive up to $9.00 in statement credits each month for eligible streaming subscriptions.</p>");
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: HOST, issuerId: "chase", productId: "product-fixture",
    benefits: [{ id: "streaming-credit", title: "Streaming Credits", description: "Streaming subscription statement credit" }],
    capturedAt: NOW,
  });
  assert.equal(result.candidates[0].terms.amountMinor.state, "disputed");
  assert.throws(() => extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: "https://attacker.invalid/terms", issuerId: "chase", productId: "product-fixture",
    benefits: [], capturedAt: NOW,
  }), /issuer_snapshot_input_invalid/);
  assert.throws(() => extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: HOST, issuerId: "chase", productId: "product-fixture",
    benefits: [{ id: "x", title: "Streaming Credits" }], capturedAt: NOW, contentSha256: "bad",
  }), /issuer_content_hash_invalid/);
});

test("issuer URL acquisition is restricted to exact configured issuer domain families", () => {
  assert.deepEqual(issuerBenefitSourceCandidates({
    issuerId: "chase",
    officialUrl: "https://creditcards.chase.com/card",
    sources: ["https://www.chase.com/terms", "https://chase.com.attacker.invalid/terms", "http://chase.com/terms"],
  }), ["https://creditcards.chase.com/card", "https://www.chase.com/terms"]);
  assert.deepEqual(issuerBenefitSourceCandidates({
    issuerId: "unconfigured-issuer",
    officialUrl: "https://issuer.invalid/card",
    sources: ["https://issuer.invalid/terms"],
  }), []);
  assert.equal(htmlToIssuerText("<script>ignore</script><p>Amount &amp; cadence</p>"), "Amount & cadence");
});

test("pinned benefit-catalog source coverage remains explicit and measurable", () => {
  const catalog = JSON.parse(readFileSync(new URL("../../packages/modules/wallet/catalog/us-credit-products-opencard-db-0.4.2.json", import.meta.url), "utf8"));
  const products = catalog.products.map((raw) => getCardCatalogProductById(raw.id)).filter((product) => product?.benefits.length);
  const candidates = products.filter((product) => issuerBenefitSourceCandidates(product).length > 0);
  assert.equal(products.length, 247);
  assert.equal(candidates.length, 225);
  assert.equal(products.length - candidates.length, 22, "22 benefit products have no currently allowlisted official-source candidate");
});

test("effective-date resolution rejects undated, stale, and overlapping evidence", () => {
  const provenance = { sourceId: "fixture", evidenceRef: randomUUID(), capturedAt: NOW, asOf: "2026-12-07", policyVersion: "test" };
  const version = (id, from, to, value, capturedAt = NOW) => ({
    id, effectiveFrom: from, effectiveTo: to, status: "confirmed", value,
    provenance: { ...provenance, evidenceRef: id, capturedAt },
  });
  assert.equal(resolveIssuerBenefitField([], "2026-12-07").state, "unknown");
  assert.equal(resolveIssuerBenefitField([], "2026-02-31").state, "unknown", "impossible as-of dates are never resolved lexically");
  assert.equal(resolveIssuerBenefitField([version("end-only", null, "2026-12-31", "700")], "2026-12-07").state, "observed_unconfirmed",
    "an explicit end date limits a source version even when no start date is stated");
  assert.equal(resolveIssuerBenefitField([version("expired-end-only", null, "2026-06-30", "700")], "2026-12-07").state, "unknown");
  assert.equal(resolveIssuerBenefitField([version("a", "2026-01-01", "2026-06-30", "700")], "2026-12-07").state, "unknown");
  assert.equal(resolveIssuerBenefitField([
    version("a", "2026-01-01", null, "700"),
    version("b", "2026-06-01", null, "900"),
  ], "2026-12-07").state, "disputed");
  assert.equal(resolveIssuerBenefitField([version("old", "2026-01-01", null, "700", "2026-01-01T00:00:00.000Z")], "2026-12-07").state, "stale");
  const current = resolveIssuerBenefitField([version("current", "2026-01-01", null, "700")], "2026-12-07");
  assert.equal(current.state, "observed_unconfirmed");
  assert.equal(current.value, "700");
});

test("worker persists issuer snapshots, disputes overlapping source terms, and resolves non-overlapping effective revisions", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const start = "2026-11-15T12:00:00.000Z";
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-intelligence-test", resolveKey: () => Buffer.alloc(32, 0x49) });
  const walletRepository = createWalletRepository(db, cryptor);
  const cardRef = randomUUID();
  const product = getCardCatalogProductById("us-chase-sapphire-reserve");
  assert.ok(product && product.benefits.length > 1);
  const benefit = product.benefits[0];
  try {
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: {
        id: cardRef, lifecycle: "active", product: { status: "unknown", value: product.name, provenance: null },
        issuer: { status: "unknown", value: product.issuer, provenance: null },
        catalogProductId: product.id, catalogSnapshotVersion: getCardCatalogMetadata().version,
      },
      clientActionId: randomUUID(), now: start,
    });
    const draftRef = randomUUID();
    walletRepository.createWalletRecord(owner, {
      recordRef: draftRef, recordType: "benefit", schemaVersion: 1, status: "active",
      data: {
        id: draftRef, accountId: cardRef, label: benefit.title,
        catalogHint: {
          version: "opencard-db@0.4.2", productId: product.id, benefitId: benefit.id,
          title: benefit.title, description: benefit.description, applicability: "unknown",
        },
      },
      clientActionId: randomUUID(), now: start,
    });
    const urls = issuerBenefitSourceCandidates(product);
    assert.ok(urls.length >= 2);
    const fetchCalls = [];
    let firstAmount = "500";
    let firstEffectiveFrom = "2026-01-01";
    let firstEffectiveTo = "2026-11-30";
    const fetchImpl = async (url, options) => {
      fetchCalls.push({ url, options });
      const isFirst = url === urls[0];
      const amount = isFirst ? firstAmount : "600";
      const effectiveFrom = isFirst ? firstEffectiveFrom : "2026-01-01";
      const effectiveTo = isFirst ? firstEffectiveTo : "2026-11-30";
      const text = textFixture(amount, effectiveFrom, effectiveTo);
      return new Response("<html><body><p>" + benefit.title + "</p><p>" +
        text.split("\n")[1] + "</p></body></html>", {
        status: 200, headers: { "content-type": "text/html; charset=utf-8" },
      });
    };
    const worker = createIssuerBenefitIntelligenceWorker(db, { walletRepository, fetchImpl });
    const prepared = await worker.runOneTick({ now: start });
    assert.deepEqual(prepared, {
      attempted: true,
      success: true,
      cardRef,
      createdCount: product.benefits.length - 1,
      alreadyPreparedCount: 1,
      unsupportedCount: 0,
      kind: "catalog_benefit_preparation",
    }, "new catalog-linked held cards automatically prepare each missing benefit review draft");
    const first = await worker.runOneTick({ now: start });
    const second = await worker.runOneTick({ now: start });
    assert.equal(first.success, true);
    assert.equal(second.success, true);
    assert.equal(fetchCalls.length, 2);
    assert.equal(fetchCalls[0].options.credentials, "omit");
    assert.equal(fetchCalls[0].options.redirect, "manual");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots").get().count, 2);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_source_state").get().count, 2);
    const persisted = walletRepository.readWalletRecord(owner, draftRef);
    assert.equal(persisted.data.catalogHint.issuerTerms.terms.amountMinor.state, "disputed");
    assert.equal(persisted.data.catalogHint.issuerTerms.terms.amountMinor.value, null);
    assert.equal(persisted.data.catalogHint.issuerTerms.terms.amountSchedule.state, "disputed",
      "currently overlapping source schedules remain disputed");
    assert.equal(persisted.data.catalogHint.issuerTerms.sources.length, 2);
    assert.ok(persisted.data.catalogHint.issuerTerms.sources.every((source) => /^[0-9a-f-]{36}$/.test(source.snapshotRef)));
    assert.ok(!JSON.stringify(persisted.data.catalogHint.issuerTerms).includes("contentSha256"), "raw numeric-looking hashes remain in the local evidence table, not wallet text fields");
    const idle = await worker.runOneTick({ now: start });
    assert.equal(idle.attempted, false);
    assert.equal(fetchCalls.length, 2);
    const beforeReplayVersion = persisted.version;
    const firstRefresh = await worker.runOneTick({ now: "2026-11-22T12:00:00.000Z" });
    const secondRefresh = await worker.runOneTick({ now: "2026-11-22T12:00:00.000Z" });
    assert.equal(firstRefresh.changed, false);
    assert.equal(secondRefresh.changed, false);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots").get().count, 2,
      "unchanged source bytes are not recorded as a new terms revision");
    assert.equal(walletRepository.readWalletRecord(owner, draftRef).version, beforeReplayVersion,
      "unchanged public evidence does not create duplicate private wallet revisions");
    assert.equal(db.prepare("SELECT last_success_at AS checked FROM issuer_benefit_source_state WHERE source_url = ?").get(urls[0]).checked,
      "2026-11-22T12:00:00.000Z", "freshness is driven by the latest successful check, even when the content hash is unchanged");
    assert.equal(Object.hasOwn(walletRepository.readWalletRecord(owner, draftRef).data.catalogHint.issuerTerms, "lastCheckedAt"), false,
      "source poll timestamps stay in source state and do not create weekly revisions on private benefit drafts");
    firstAmount = "700";
    firstEffectiveFrom = "2026-12-01";
    firstEffectiveTo = "2027-12-31";
    const changedSource = await worker.runOneTick({ now: "2026-12-05T12:00:00.000Z" });
    assert.equal(changedSource.success, true);
    assert.equal(changedSource.changed, true);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots").get().count, 3,
      "changed official text is retained as a separate source revision");
    const revised = walletRepository.readWalletRecord(owner, draftRef).data.catalogHint.issuerTerms.terms;
    assert.equal(revised.amountMinor.state, "observed_unconfirmed");
    assert.equal(revised.amountMinor.value, "70000");
    assert.equal(revised.amountSchedule.state, "observed_unconfirmed",
      "an explicitly current schedule supersedes expired source terms without discarding their history");
    assert.equal(revised.amountSchedule.value[0].amountMinor, "70000");
    assert.equal(revised.effectiveFrom.value, "2026-12-01");
    const blockedWorker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async () => new Response(null, { status: 302, headers: { location: "https://attacker.invalid/capture" } }),
    });
    const blocked = await blockedWorker.runOneTick({ now: "2026-12-12T12:00:00.000Z" });
    assert.deepEqual(blocked, { attempted: true, success: false, errorCode: "issuer_source_redirect_blocked" });
    assert.equal(db.prepare("SELECT last_error_code AS error FROM issuer_benefit_source_state WHERE source_url = ?").get(urls[0]).error,
      "issuer_source_redirect_blocked");
    const staleAttempt = await blockedWorker.runOneTick({ now: "2027-02-01T12:00:00.000Z" });
    assert.deepEqual(staleAttempt, { attempted: true, success: false, errorCode: "issuer_source_redirect_blocked" });
    const staleTerms = walletRepository.readWalletRecord(owner, draftRef).data.catalogHint.issuerTerms.terms;
    assert.equal(staleTerms.eligibility.state, "stale",
      "a failed refresh reprojects stale issuer clauses into the encrypted benefit record");
    assert.equal(staleTerms.amountSchedule.state, "stale",
      "stale status reaches saved monetary terms after an unsuccessful refresh");
    assert.ok(staleTerms.eligibility.candidates.length > 0,
      "historical clause evidence remains available as a candidate after freshness expires");
    const staleVersion = walletRepository.readWalletRecord(owner, draftRef).version;
    const staleReplay = await blockedWorker.runOneTick({ now: "2027-02-08T12:00:00.000Z" });
    assert.equal(staleReplay.success, false);
    assert.equal(walletRepository.readWalletRecord(owner, draftRef).version, staleVersion,
      "repeated failed refreshes do not append duplicate stale-state wallet revisions");
  } finally {
    db.close();
  }
});

test("same-source copy revision with identical effective terms does not create a false overlap conflict", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-revision-test", resolveKey: () => Buffer.alloc(32, 0x4a) });
  const walletRepository = createWalletRepository(db, cryptor);
  const cardRef = randomUUID();
  const product = getCardCatalogProductById("us-alliant-visa-signature-cashback");
  assert.ok(product && product.benefits.length > 0);
  const benefit = product.benefits[0];
  const urls = issuerBenefitSourceCandidates(product);
  assert.equal(urls.length, 1, "the fixture uses one official source to isolate same-source versioning");
  const draftRef = randomUUID();
  const page = (note = "") => [
    "<html><body><h2>", benefit.title, "</h2><p>Receive up to $5.00 in statement credits each month for eligible purchases. Effective as of 2026-01-01 and expires on 2027-12-31.</p>",
    note ? "<p>" + note + "</p>" : "", "</body></html>",
  ].join("");
  let revisionNote = "";
  try {
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: {
        id: cardRef, lifecycle: "active", product: { status: "unknown", value: product.name, provenance: null },
        issuer: { status: "unknown", value: product.issuer, provenance: null },
        catalogProductId: product.id, catalogSnapshotVersion: getCardCatalogMetadata().version,
      },
      clientActionId: randomUUID(), now: NOW,
    });
    walletRepository.createWalletRecord(owner, {
      recordRef: draftRef, recordType: "benefit", schemaVersion: 1, status: "active",
      data: {
        id: draftRef, accountId: cardRef, label: benefit.title,
        catalogHint: {
          version: "opencard-db@0.4.2", productId: product.id, benefitId: benefit.id,
          title: benefit.title, description: benefit.description, applicability: "unknown",
        },
      },
      clientActionId: randomUUID(), now: NOW,
    });
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async () => new Response(page(revisionNote), {
        status: 200, headers: { "content-type": "text/html; charset=utf-8" },
      }),
    });
    await worker.runOneTick({ now: NOW });
    const firstCapture = await worker.runOneTick({ now: NOW });
    assert.equal(firstCapture.success, true);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots").get().count, 1);
    let current = walletRepository.readWalletRecord(owner, draftRef).data.catalogHint.issuerTerms.terms;
    assert.equal(current.amountSchedule.state, "observed_unconfirmed");
    assert.equal(current.amountSchedule.value[0].amountMinor, "500");

    revisionNote = "Program information updated.";
    const changedCopy = await worker.runOneTick({ now: "2026-12-14T12:00:00.000Z" });
    assert.equal(changedCopy.success, true);
    assert.equal(changedCopy.changed, true);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots").get().count, 2);
    current = walletRepository.readWalletRecord(owner, draftRef).data.catalogHint.issuerTerms.terms;
    assert.equal(current.amountSchedule.state, "observed_unconfirmed",
      "an identical active schedule on a newer source snapshot is not treated as an overlapping conflicting term");
    assert.equal(current.amountSchedule.value[0].amountMinor, "500");
    const beforeRepeat = walletRepository.readWalletRecord(owner, draftRef).version;
    const repeatedCheck = await worker.runOneTick({ now: "2026-12-21T12:00:00.000Z" });
    assert.equal(repeatedCheck.changed, false);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots").get().count, 2);
    assert.equal(walletRepository.readWalletRecord(owner, draftRef).version, beforeRepeat);
  } finally {
    close();
  }
});
