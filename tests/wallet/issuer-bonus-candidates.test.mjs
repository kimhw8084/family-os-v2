import test from "node:test";
import assert from "node:assert/strict";
import { bonusProgress, validateBonusActivityData, validateBonusContractData } from "../../packages/modules/wallet/src/bonus-workflow.ts";
import { issuerBonusActivityCandidates, issuerBonusActivityMatches } from "../../packages/modules/wallet/src/issuer-bonus-candidates.ts";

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
