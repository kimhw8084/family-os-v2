import test from "node:test";
import assert from "node:assert/strict";
import {
  issuerBenefitCreditCandidates, issuerBenefitCreditMatches, issuerBenefitPurchaseCandidates, issuerBenefitPurchaseMatches,
  issuerBenefitPurchaseUseRecordRef, issuerBenefitUseRecordRef, issuerCreditPatternMatches, issuerPurchasePatternMatches,
  recurringIssuerCreditPatterns, recurringIssuerPurchasePatterns,
} from "../../packages/modules/wallet/src/issuer-benefit-candidates.ts";
import { validateBenefitDefinition } from "../../packages/modules/wallet/src/benefit-workflow.ts";

const NOW = "2026-12-05T12:00:00.000Z";
const BENEFIT_REF = "11111111-1111-4111-8111-111111111111";
const CARD_REF = "22222222-2222-4222-8222-222222222222";
const EVIDENCE_REF = "33333333-3333-4333-8333-333333333333";
const ACCOUNT_REF = "a".repeat(64);
const SOURCE_OBSERVATION = "44444444-4444-4444-8444-444444444444";

function observation(overrides = {}) {
  return {
    observationRef: "55555555-5555-4555-8555-555555555555",
    issuerAccountRef: ACCOUNT_REF,
    accountType: "credit",
    amountMinor: -1_000,
    minorUnitExponent: 2,
    currency: "USD",
    transactionDate: "2026-11-15",
    pending: false,
    state: "active",
    sourceAuthorized: true,
    sourceLabel: "Synthetic issuer activity",
    merchantName: "Example Credit",
    name: "EXAMPLE BENEFIT CREDIT",
    observedAt: NOW,
    ...overrides,
  };
}

function card(overrides = {}) {
  return { recordRef: CARD_REF, status: "active", data: { issuerAccountRef: ACCOUNT_REF, ...overrides } };
}

function rule(overrides = {}) {
  return validateBenefitDefinition(BENEFIT_REF, {
    label: "Synthetic monthly credit",
    accountRef: CARD_REF,
    currency: "USD",
    cap: "10.00",
    cadence: "monthly",
    timezone: "America/Chicago",
    anniversaryAnchor: null,
    effectiveFrom: "2026-01-01",
    effectiveTo: null,
    scope: "account",
    enrollmentRequirement: "not_required",
    enrollmentState: "unknown",
    termsState: "unknown",
    sourceEvidenceRef: EVIDENCE_REF,
    sourceLabel: "Synthetic private benefit terms",
    sourceAsOf: "2026-01-01",
    ownerConfirmedTerms: true,
    ownerConfirmedEnrollment: false,
    issuerCreditMatch: {
      version: 1,
      descriptor: "EXAMPLE BENEFIT CREDIT",
      sourceEvidenceRef: `familyos://issuer-observation/${SOURCE_OBSERVATION}`,
      sourceAsOf: "2026-10-15",
      observedCount: 2,
      distinctMonthCount: 2,
      ownerConfirmed: true,
    },
    ...overrides,
  }, { now: NOW, evidenceAvailable: true, issuerEvidenceAvailable: true, issuerPurchaseEvidenceAvailable: true });
}

function purchaseRule(overrides = {}) {
  return rule({
    issuerCreditMatch: null,
    issuerPurchaseMatch: {
      version: 1,
      descriptor: "COFFEE SHOP",
      sourceEvidenceRef: "familyos://issuer-observation/77777777-7777-4777-8777-777777777777",
      sourceAsOf: "2026-10-15",
      observedCount: 2,
      distinctMonthCount: 2,
      ownerConfirmed: true,
    },
    ...overrides,
  });
}

test("W1 detects only repeated posted exact-description issuer credits across distinct months", () => {
  const first = observation({ observationRef: "66666666-6666-4666-8666-666666666666", transactionDate: "2026-09-15", amountMinor: -700 });
  const second = observation({ observationRef: "77777777-7777-4777-8777-777777777777", transactionDate: "2026-10-15", amountMinor: -1_000 });
  const invalid = [
    observation({ observationRef: "88888888-8888-4888-8888-888888888888", sourceAuthorized: false }),
    observation({ observationRef: "99999999-9999-4999-8999-999999999999", state: "removed" }),
    observation({ observationRef: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", pending: true }),
    observation({ observationRef: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", amountMinor: 1_000 }),
    observation({ observationRef: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", accountType: "depository" }),
    observation({ observationRef: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", transactionDate: "2026-10-20", currency: "CAD" }),
    observation({ observationRef: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", name: "DIFFERENT CREDIT" }),
    observation({ observationRef: "ffffffff-ffff-4fff-8fff-ffffffffffff", transactionDate: null }),
  ];
  const patterns = recurringIssuerCreditPatterns([first, first, second, ...invalid]);
  assert.equal(patterns.length, 1);
  assert.equal(patterns[0].observedCount, 2, "duplicate observations are counted once");
  assert.equal(patterns[0].distinctMonthCount, 2);
  assert.equal(patterns[0].latestAmountMinor, 1_000);
  assert.equal(patterns[0].basis, "same_exact_credit_description_across_months");
});

test("W1 benefit matches require active linked card, current source, exact confirmed descriptor, and current known benefit terms", () => {
  const source = observation();
  const [candidate] = issuerBenefitCreditCandidates({ rule: rule(), card: card(), observations: [source] });
  assert.equal(candidate.amountMinor, 1_000);
  assert.equal(candidate.date, "2026-11-15");
  assert.equal(candidate.posting, "posted");
  assert.equal(candidate.eligibility, "unknown");
  assert.equal(candidate.sourceEvidenceRef, `familyos://issuer-observation/${source.observationRef}`);
  assert.equal(issuerBenefitCreditCandidates({ rule: rule(), card: { ...card(), status: "closed" }, observations: [source] }).length, 0);
  assert.equal(issuerBenefitCreditCandidates({ rule: rule(), card: card({ issuerAccountRef: "b".repeat(64) }), observations: [source] }).length, 0);
  assert.equal(issuerBenefitCreditCandidates({ rule: rule(), card: card(), observations: [observation({ sourceAuthorized: false })] }).length, 0);
  assert.equal(issuerBenefitCreditCandidates({ rule: rule(), card: card(), observations: [observation({ amountMinor: 1_000 })] }).length, 0);
  assert.equal(issuerBenefitCreditCandidates({ rule: rule(), card: card(), observations: [observation({ currency: "CAD" })] }).length, 0);
  assert.equal(issuerBenefitCreditCandidates({ rule: rule(), card: card(), observations: [observation({ name: "Different credit" })] }).length, 0);
  assert.equal(issuerBenefitCreditCandidates({ rule: rule({ ownerConfirmedTerms: false, issuerCreditMatch: null }), card: card(), observations: [source] }).length, 0);
  assert.equal(issuerBenefitCreditCandidates({ rule: rule({ enrollmentRequirement: "required" }), card: card(), observations: [source] }).length, 0);
  assert.equal(issuerBenefitCreditCandidates({ rule: rule({ scope: "eligible_party" }), card: card(), observations: [source] }).length, 0);
  assert.equal(issuerBenefitCreditCandidates({ rule: rule({ cadence: null }), card: card(), observations: [source] }).length, 0);
  assert.equal(issuerBenefitCreditCandidates({ rule: rule(), card: card(), observations: [source], seenEvidenceRefs: new Set([candidate.sourceEvidenceRef]) }).length, 0);
});

test("W1 accepts only exact owner-reviewed issuer observation facts and creates stable use identity", () => {
  const source = observation({ pending: true });
  const benefit = rule();
  const candidate = issuerBenefitCreditCandidates({ rule: benefit, card: card(), observations: [source] })[0];
  const use = {
    amountMinor: candidate.amountMinor,
    currency: candidate.currency,
    date: candidate.date,
    posting: candidate.posting,
    evidence: "confirmed",
    sourceEvidenceRef: candidate.sourceEvidenceRef,
    ownerConfirmedUse: true,
  };
  assert.equal(issuerBenefitCreditMatches({ rule: benefit, card: card(), observation: source, use }), true);
  assert.equal(issuerBenefitCreditMatches({ rule: benefit, card: card(), observation: { ...source, sourceAuthorized: false }, use }), false);
  assert.equal(issuerBenefitCreditMatches({ rule: benefit, card: card(), observation: source, use: { ...use, amountMinor: use.amountMinor + 1 } }), false);
  assert.equal(issuerBenefitCreditMatches({ rule: benefit, card: card(), observation: source, use: { ...use, ownerConfirmedUse: false } }), false);
  assert.equal(issuerBenefitUseRecordRef(BENEFIT_REF, source.observationRef), issuerBenefitUseRecordRef(BENEFIT_REF, source.observationRef));
  assert.match(issuerBenefitUseRecordRef(BENEFIT_REF, source.observationRef), /^[0-9a-f-]{36}$/);
});

test("W1 detects only repeated posted exact purchase descriptions and never infers eligibility", () => {
  const first = observation({ observationRef: "66666666-6666-4666-8666-666666666666", transactionDate: "2026-09-15", amountMinor: 700, merchantName: "Coffee Shop", name: "COFFEE SHOP" });
  const second = observation({ observationRef: "77777777-7777-4777-8777-777777777777", transactionDate: "2026-10-15", amountMinor: 1_000, merchantName: "Coffee Shop", name: "COFFEE SHOP" });
  const patterns = recurringIssuerPurchasePatterns([first, first, second, observation({ amountMinor: -500 })]);
  assert.equal(patterns.length, 1);
  assert.equal(patterns[0].observedCount, 2, "duplicate observations are counted once");
  assert.equal(patterns[0].distinctMonthCount, 2);
  assert.equal(patterns[0].latestAmountMinor, 1_000);
  assert.equal(patterns[0].basis, "same_exact_purchase_description_across_months");
  assert.equal(issuerPurchasePatternMatches(patterns[0], purchaseRule().issuerPurchaseMatch), true);
});

test("W1 purchase candidates require exact owner-linked descriptor, linked active card and authorized current source", () => {
  const purchase = observation({ amountMinor: 1_200, merchantName: "Coffee Shop", name: "COFFEE SHOP" });
  const benefit = purchaseRule();
  const [candidate] = issuerBenefitPurchaseCandidates({ rule: benefit, card: card(), observations: [purchase] });
  assert.equal(candidate.amountMinor, 1_200, "candidate preserves the purchase amount without choosing a benefit amount");
  assert.equal(candidate.date, "2026-11-15");
  assert.equal(candidate.eligibility, "unknown");
  assert.equal(candidate.sourceEvidenceRef, `familyos://issuer-observation/${purchase.observationRef}`);
  const pendingPurchase = issuerBenefitPurchaseCandidates({ rule: benefit, card: card(), observations: [observation({
    ...purchase, pending: true, amountMinor: 800,
  })] })[0];
  assert.equal(pendingPurchase.posting, "pending", "pending issuer purchases remain pending after matching");
  assert.equal(issuerBenefitPurchaseCandidates({ rule: benefit, card: { ...card(), status: "closed" }, observations: [purchase] }).length, 0);
  assert.equal(issuerBenefitPurchaseCandidates({ rule: benefit, card: card({ issuerAccountRef: "b".repeat(64) }), observations: [purchase] }).length, 0);
  assert.equal(issuerBenefitPurchaseCandidates({ rule: benefit, card: card(), observations: [observation({ ...purchase, sourceAuthorized: false })] }).length, 0);
  assert.equal(issuerBenefitPurchaseCandidates({ rule: benefit, card: card(), observations: [observation({ ...purchase, amountMinor: -1_200 })] }).length, 0);
  assert.equal(issuerBenefitPurchaseCandidates({ rule: benefit, card: card(), observations: [observation({ ...purchase, name: "DIFFERENT MERCHANT" })] }).length, 0);
  assert.equal(issuerBenefitPurchaseCandidates({ rule: rule({ issuerPurchaseMatch: null }), card: card(), observations: [purchase] }).length, 0);
  assert.equal(issuerBenefitPurchaseCandidates({ rule: purchaseRule({ ownerConfirmedTerms: false, issuerPurchaseMatch: null }), card: card(), observations: [purchase] }).length, 0);
  assert.equal(issuerBenefitPurchaseCandidates({ rule: purchaseRule({ scope: "eligible_party" }), card: card(), observations: [purchase] }).length, 0);
  assert.equal(issuerBenefitPurchaseCandidates({ rule: purchaseRule({ enrollmentRequirement: "required" }), card: card(), observations: [purchase] }).length, 0);
  assert.equal(issuerBenefitPurchaseCandidates({ rule: benefit, card: card(), observations: [purchase], seenEvidenceRefs: new Set([candidate.sourceEvidenceRef]) }).length, 0);
});

test("W1 purchase use requires explicit bounded owner amount and stable transaction identity", () => {
  const purchase = observation({ amountMinor: 1_200, merchantName: "Coffee Shop", name: "COFFEE SHOP" });
  const benefit = purchaseRule();
  const candidate = issuerBenefitPurchaseCandidates({ rule: benefit, card: card(), observations: [purchase] })[0];
  const use = {
    amountMinor: 700,
    currency: "USD",
    date: candidate.date,
    posting: candidate.posting,
    evidence: "confirmed",
    sourceEvidenceRef: candidate.sourceEvidenceRef,
    ownerConfirmedUse: true,
  };
  assert.equal(issuerBenefitPurchaseMatches({ rule: benefit, card: card(), observation: purchase, use }), true);
  assert.equal(issuerBenefitPurchaseMatches({ rule: benefit, card: card(), observation: purchase, use: { ...use, amountMinor: 1_201 } }), false);
  assert.equal(issuerBenefitPurchaseMatches({ rule: benefit, card: card(), observation: purchase, use: { ...use, ownerConfirmedUse: false } }), false);
  assert.equal(issuerBenefitPurchaseMatches({ rule: benefit, card: card(), observation: { ...purchase, sourceAuthorized: false }, use }), false);
  assert.equal(issuerBenefitPurchaseUseRecordRef(BENEFIT_REF, purchase.observationRef), issuerBenefitPurchaseUseRecordRef(BENEFIT_REF, purchase.observationRef));
  assert.notEqual(issuerBenefitPurchaseUseRecordRef(BENEFIT_REF, purchase.observationRef), issuerBenefitUseRecordRef(BENEFIT_REF, purchase.observationRef));
});
