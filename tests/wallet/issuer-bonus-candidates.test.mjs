import test from "node:test";
import assert from "node:assert/strict";
import { bonusProgress, validateBonusActivityData, validateBonusContractData } from "../../packages/modules/wallet/src/bonus-workflow.ts";
import {
  issuerBonusActivityCandidates, issuerBonusActivityMatches, issuerBonusActivityRecordRef,
  issuerBonusRefundCandidates, issuerBonusRefundMatches,
} from "../../packages/modules/wallet/src/issuer-bonus-candidates.ts";

const NOW = "2026-12-05T12:00:00.000Z";
const CONTRACT_REF = "11111111-1111-4111-8111-111111111111";
const CARD_REF = "22222222-2222-4222-8222-222222222222";
const ACCOUNT_REF = "a".repeat(64);
const SOURCE = "https://issuer.example/synthetic-offer";

function contract(overrides = {}) {
  return validateBonusContractData(CONTRACT_REF, {
    title: "Synthetic welcome offer", offerType: "welcome", rewardKind: "cash", rewardValue: "750.00", currency: "USD",
    minimumSpend: "1000.00", startsOn: "2026-01-01", endsOn: "2026-12-31", accountRef: CARD_REF,
    sourceLabel: "Synthetic issuer offer", sourceEvidenceRef: SOURCE, sourceAsOf: "2026-01-01", ownerConfirmedTerms: true,
    ...overrides,
  }, NOW);
}

function card(overrides = {}) {
  return { recordRef: CARD_REF, status: "active", data: { issuerAccountRef: ACCOUNT_REF, ...overrides } };
}

function observation(overrides = {}) {
  return {
    observationRef: "33333333-3333-4333-8333-333333333333", issuerAccountRef: ACCOUNT_REF,
    accountType: "credit", amountMinor: 60_000, minorUnitExponent: 2, currency: "USD",
    transactionDate: "2026-11-02", pending: false, state: "active", sourceAuthorized: true,
    sourceLabel: "Synthetic bank fixture", merchantName: "Synthetic Market", name: "SYNTHETIC MARKET",
    observedAt: NOW, ...overrides,
  };
}

test("W1 bonus candidate requires exact active linked card, current consent, exact USD facts, and confirmed offer dates", () => {
  const offer = contract();
  const rejected = [
    observation({ observationRef: "44444444-4444-4444-8444-444444444444", sourceAuthorized: false }),
    observation({ observationRef: "55555555-5555-4555-8555-555555555555", state: "removed" }),
    observation({ observationRef: "66666666-6666-4666-8666-666666666666", issuerAccountRef: "b".repeat(64) }),
    observation({ observationRef: "77777777-7777-4777-8777-777777777777", amountMinor: -2_500 }),
    observation({ observationRef: "88888888-8888-4888-8888-888888888888", currency: "CAD" }),
    observation({ observationRef: "99999999-9999-4999-8999-999999999999", minorUnitExponent: 0 }),
    observation({ observationRef: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", transactionDate: "2025-12-31" }),
    observation({ observationRef: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", transactionDate: null }),
    observation({ observationRef: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", pending: null }),
  ];
  const matches = issuerBonusActivityCandidates({ contract: offer, card: card(), observations: [observation(), ...rejected] });
  assert.equal(matches.length, 1);
  assert.equal(matches[0].observationRef, observation().observationRef);
  assert.equal(matches[0].sourceEvidenceRef, `familyos://issuer-observation/${observation().observationRef}`);
  assert.equal(matches[0].eligibility, "unknown");
  assert.equal(matches[0].basis, "exact_linked_card_and_confirmed_offer_window");
  assert.equal(matches[0].amountMinor, 60_000);
  assert.equal(matches[0].date, "2026-11-02");
  assert.equal(matches[0].posting, "posted");
});

test("W1 bonus suggestions disappear on mismatched card, unconfirmed offer, invalid interval, or prior reconciliation", () => {
  const tx = observation();
  const accepted = issuerBonusActivityCandidates({ contract: contract(), card: card(), observations: [tx] });
  assert.equal(accepted.length, 1);
  assert.equal(issuerBonusActivityCandidates({ contract: contract(), card: { ...card(), recordRef: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" }, observations: [tx] }).length, 0);
  assert.equal(issuerBonusActivityCandidates({ contract: contract({ ownerConfirmedTerms: false }), card: card(), observations: [tx] }).length, 0);
  assert.equal(issuerBonusActivityCandidates({ contract: { ...contract(), startsOn: "2026-12-31", endsOn: "2026-01-01" }, card: card(), observations: [tx] }).length, 0);
  assert.equal(issuerBonusActivityCandidates({ contract: contract(), card: card(), observations: [tx], seenEvidenceRefs: new Set([accepted[0].sourceEvidenceRef]) }).length, 0);
});

test("W1 source review assertion is explicit and exact minor-unit progress remains deterministic", () => {
  const offer = contract();
  const [candidate] = issuerBonusActivityCandidates({ contract: offer, card: card(), observations: [observation({ pending: true })] });
  const pending = validateBonusActivityData("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", {
    contractRef: CONTRACT_REF, kind: "purchase", amount: "600.00", currency: "USD", date: candidate.date,
    posting: candidate.posting, eligibility: "unknown", sourceLabel: candidate.sourceLabel,
    sourceEvidenceRef: candidate.sourceEvidenceRef, ownerConfirmedEligibility: false, originalActivityRef: null,
  });
  const progress = bonusProgress(offer, [pending]);
  assert.equal(progress.confirmedSpend.minor, 0);
  assert.equal(progress.pendingSpend.minor, 0);
  assert.equal(progress.unresolvedActivityMinor, 60_000);

  const reviewed = validateBonusActivityData("ffffffff-ffff-4fff-8fff-ffffffffffff", {
    contractRef: CONTRACT_REF, kind: "purchase", amount: "600.00", currency: "USD", date: candidate.date,
    posting: "pending", eligibility: "confirmed_eligible", sourceLabel: candidate.sourceLabel,
    sourceEvidenceRef: candidate.sourceEvidenceRef, ownerConfirmedEligibility: true, originalActivityRef: null,
  });
  const reviewedProgress = bonusProgress(offer, [reviewed]);
  assert.equal(reviewedProgress.confirmedSpend.minor, 0);
  assert.equal(reviewedProgress.pendingSpend.minor, 60_000);
  assert.equal(reviewedProgress.unresolvedActivityMinor, 0);
});

test("W1 issuer posting rejects changed values, wrong card, stale authorization, and unknown eligibility", () => {
  const offer = contract();
  const tx = observation();
  const [candidate] = issuerBonusActivityCandidates({ contract: offer, card: card(), observations: [tx] });
  const activity = {
    kind: "purchase", amountMinor: candidate.amountMinor, currency: candidate.currency, date: candidate.date,
    posting: candidate.posting, eligibility: "confirmed_eligible", ownerConfirmedEligibility: true,
    sourceEvidenceRef: candidate.sourceEvidenceRef, sourceLabel: candidate.sourceLabel,
  };
  assert.equal(issuerBonusActivityMatches({ contract: offer, card: card(), observation: tx, activity }), true);
  assert.equal(issuerBonusActivityMatches({ contract: offer, card: card(), observation: tx, activity: { ...activity, amountMinor: activity.amountMinor + 1 } }), false);
  assert.equal(issuerBonusActivityMatches({ contract: offer, card: card({ issuerAccountRef: "b".repeat(64) }), observation: tx, activity }), false);
  assert.equal(issuerBonusActivityMatches({ contract: offer, card: card(), observation: { ...tx, sourceAuthorized: false }, activity }), false);
  assert.equal(issuerBonusActivityMatches({ contract: offer, card: card(), observation: tx, activity: { ...activity, eligibility: "unknown", ownerConfirmedEligibility: false } }), false);
});

test("W1 exact posted refunds auto-link only with explicit refund wording and one same-merchant full purchase", () => {
  const offer = contract();
  const purchaseObservation = observation({
    observationRef: "12121212-1212-4212-8212-121212121212", transactionDate: "2026-11-15",
    amountMinor: 7_500, merchantName: "Synthetic Market", name: "SYNTHETIC MARKET PURCHASE",
  });
  const purchase = issuerBonusActivityCandidates({ contract: offer, card: card(), observations: [purchaseObservation] })[0];
  const refundObservation = observation({
    observationRef: "13131313-1313-4313-8313-131313131313", transactionDate: "2026-12-02",
    amountMinor: -7_500, merchantName: " synthetic market ", name: "SYNTHETIC MARKET REFUND",
  });
  const candidate = issuerBonusRefundCandidates({
    contract: offer, card: card(), observations: [refundObservation], purchases: [purchase],
  })[0];
  assert.ok(candidate);
  assert.equal(candidate.amountMinor, -7_500);
  assert.equal(candidate.posting, "posted");
  assert.equal(candidate.originalActivityRef, issuerBonusActivityRecordRef(CONTRACT_REF, purchaseObservation.observationRef));
  assert.equal(candidate.basis, "explicit_refund_marker_exact_unique_purchase");

  const refundRef = issuerBonusActivityRecordRef(CONTRACT_REF, refundObservation.observationRef);
  const refund = validateBonusActivityData(refundRef, {
    contractRef: CONTRACT_REF, kind: "refund", amount: "-75.00", currency: "USD", date: "2026-12-02",
    posting: "posted", eligibility: "unknown", sourceLabel: "Automatically matched refund · Synthetic Market",
    sourceEvidenceRef: candidate.sourceEvidenceRef, ownerConfirmedEligibility: false,
    originalActivityRef: candidate.originalActivityRef,
  });
  const ownerReviewedPurchase = validateBonusActivityData(candidate.originalActivityRef, {
    contractRef: CONTRACT_REF, kind: "purchase", amount: "75.00", currency: "USD", date: "2026-11-15",
    posting: "posted", eligibility: "confirmed_eligible", sourceLabel: purchase.sourceLabel,
    sourceEvidenceRef: purchase.sourceEvidenceRef, ownerConfirmedEligibility: true, originalActivityRef: null,
  });
  const unresolved = bonusProgress(offer, [ownerReviewedPurchase, refund]);
  assert.equal(unresolved.confirmedSpend.minor, 7_500, "unreviewed refund cannot change confirmed bonus spend");
  assert.equal(unresolved.unresolvedActivityMinor, 7_500, "the exact refund is surfaced as unresolved owner work");
  const reviewedRefund = validateBonusActivityData(refundRef, {
    contractRef: CONTRACT_REF, kind: "refund", amount: "-75.00", currency: "USD", date: "2026-12-02",
    posting: "posted", eligibility: "confirmed_eligible", sourceLabel: refund.sourceLabel,
    sourceEvidenceRef: refund.sourceEvidenceRef, ownerConfirmedEligibility: true,
    originalActivityRef: candidate.originalActivityRef,
  });
  const reconciled = bonusProgress(offer, [ownerReviewedPurchase, reviewedRefund]);
  assert.equal(reconciled.confirmedSpend.minor, 0, "owner-reviewed issuer treatment nets the matched refund against the original purchase");

  const matches = issuerBonusRefundMatches({
    contract: offer, card: card(), observations: [refundObservation], purchases: [purchase], recordRef: refundRef, refund,
  });
  assert.equal(matches, true);
  assert.equal(issuerBonusRefundMatches({
    contract: offer, card: card(), observations: [{ ...refundObservation, sourceAuthorized: false }],
    purchases: [purchase], recordRef: refundRef, refund,
  }), false, "revoked source authorization prevents later owner treatment of the imported candidate");
  assert.equal(issuerBonusRefundMatches({
    contract: offer, card: card(), observations: [refundObservation], purchases: [purchase],
    alreadyRefundedActivityRefs: new Set([candidate.originalActivityRef]), recordRef: refundRef, refund,
  }), false, "a concurrent full-refund match to the same purchase invalidates stale owner review");
  assert.equal(issuerBonusRefundCandidates({
    contract: offer, card: card(), observations: [
      refundObservation,
      { ...refundObservation, observationRef: "14141414-1414-4414-8414-141414141414", amountMinor: -2_500 },
      { ...refundObservation, observationRef: "15151515-1515-4515-8515-151515151515", name: "SYNTHETIC MARKET CREDIT" },
      { ...refundObservation, observationRef: "16161616-1616-4616-8616-161616161616", pending: true },
      { ...refundObservation, observationRef: "17171717-1717-4717-8717-171717171717", sourceAuthorized: false },
    ], purchases: [purchase],
  }).length, 1, "partial, generic-credit, pending, and unauthorized credits do not become refund links");

  const lateRefund = { ...refundObservation, observationRef: "18181818-1818-4818-8818-181818181818", transactionDate: "2027-01-01" };
  const lateCandidate = issuerBonusRefundCandidates({ contract: offer, card: card(), observations: [lateRefund], purchases: [purchase] })[0];
  assert.equal(lateCandidate?.originalActivityRef, candidate.originalActivityRef,
    "a later refund remains linked to the exact in-window offer purchase");
  assert.equal(issuerBonusRefundCandidates({
    contract: offer, card: card(), observations: [refundObservation, lateRefund], purchases: [purchase],
  }).length, 0, "two full refunds competing for one purchase remain an explicit conflict");
  assert.equal(issuerBonusRefundCandidates({
    contract: offer, card: card(), observations: [lateRefund], purchases: [purchase],
    alreadyRefundedActivityRefs: new Set([candidate.originalActivityRef]),
  }).length, 0, "a previously linked full refund blocks a second refund for the purchase");

  const repeatedPurchase = issuerBonusActivityCandidates({
    contract: offer, card: card(), observations: [
      purchaseObservation,
      { ...purchaseObservation, observationRef: "19191919-1919-4919-8919-191919191919", transactionDate: "2026-11-20" },
    ],
  });
  assert.equal(issuerBonusRefundCandidates({
    contract: offer, card: card(), observations: [refundObservation], purchases: repeatedPurchase,
  }).length, 0, "a repeated identical merchant and amount is ambiguous and remains owner-assisted");
});
