import test from "node:test";
import assert from "node:assert/strict";
import { bonusProgress, validateBonusActivityData, validateBonusContractData } from "../../packages/modules/wallet/src/bonus-workflow.ts";

const NOW = "2026-11-27T12:00:00.000Z";
const CONTRACT_REF = "11111111-1111-4111-8111-111111111111";
const PURCHASE_REF = "22222222-2222-4222-8222-222222222222";
const REFUND_REF = "33333333-3333-4333-8333-333333333333";
const SOURCE = "https://issuer.example/offers/synthetic";

function contractInput(overrides = {}) {
  return {
    title: "Synthetic travel welcome offer",
    offerType: "welcome",
    rewardKind: "cash",
    rewardValue: "750.00",
    currency: "USD",
    minimumSpend: "1000.00",
    startsOn: "2026-01-01",
    endsOn: "2026-12-31",
    accountRef: null,
    sourceLabel: "Synthetic issuer offer source",
    sourceEvidenceRef: SOURCE,
    sourceAsOf: "2026-01-01",
    ownerConfirmedTerms: true,
    ...overrides,
  };
}

function activityInput(overrides = {}) {
  return {
    contractRef: CONTRACT_REF,
    kind: "purchase",
    amount: "600.00",
    currency: "USD",
    date: "2026-11-02",
    posting: "posted",
    eligibility: "confirmed_eligible",
    sourceLabel: "Synthetic statement entry",
    sourceEvidenceRef: "https://issuer.example/statements/synthetic",
    ownerConfirmedEligibility: true,
    originalActivityRef: null,
    ...overrides,
  };
}

test("W-T-R067/R068: owner-reviewed offer terms persist an exact threshold and typed reward with provenance", () => {
  const contract = validateBonusContractData(CONTRACT_REF, contractInput(), NOW);
  assert.equal(contract.thresholdMinor, 100_000);
  assert.deepEqual(contract.reward, { kind: "cash", value: "75000", currency: "USD" });
  assert.equal(contract.status, "confirmed");
  assert.equal(contract.provenance.evidenceRef, SOURCE);
  assert.equal(contract.provenance.verifiedAt, NOW);
  assert.equal(contract.provenance.asOf, "2026-01-01");
});

test("W-T-R067: estimated terms preserve a citation without inventing a source date or progress", () => {
  const contract = validateBonusContractData(CONTRACT_REF, contractInput({ ownerConfirmedTerms: false, sourceAsOf: null }), NOW);
  assert.equal(contract.status, "estimated");
  assert.equal(contract.provenance, null);
  assert.equal(contract.sourceEvidenceRef, SOURCE);
  assert.equal(contract.sourceAsOf, null);
  const progress = bonusProgress(contract, []);
  assert.equal(progress.status, "unknown");
  assert.equal(progress.confirmedSpend, null);
  assert.equal(progress.threshold, null);
});

test("W-T-R067/R068: source-confirmed terms with no stated minimum retain an unknown threshold", () => {
  const contract = validateBonusContractData(CONTRACT_REF, contractInput({ minimumSpend: "" }), NOW);
  assert.equal(contract.status, "confirmed");
  assert.equal(contract.thresholdMinor, null);
  const progress = bonusProgress(contract, []);
  assert.equal(progress.status, "unknown");
  assert.equal(progress.threshold, null);
  assert.equal(progress.confirmedSpend, null);
});

test("W-T-R067/R068: reject unknown currency precision, non-exact money and reversed dates", () => {
  assert.throws(() => validateBonusContractData(CONTRACT_REF, contractInput({ currency: "JPY", minimumSpend: "1000" }), NOW), /USD terms only/);
  assert.throws(() => validateBonusContractData(CONTRACT_REF, contractInput({ minimumSpend: "1,000.00" }), NOW), /plain decimal/);
  assert.throws(() => validateBonusContractData(CONTRACT_REF, contractInput({ startsOn: "2026-12-31", endsOn: "2026-01-01" }), NOW), /precedes/);
  assert.throws(() => validateBonusContractData(CONTRACT_REF, contractInput({ ownerConfirmedTerms: true, sourceEvidenceRef: null }), NOW), /require a source label/);
});

test("W-T-R070/R071/R075: progress separates eligible, pending and unresolved activity and excludes fees", () => {
  const contract = validateBonusContractData(CONTRACT_REF, contractInput(), NOW);
  const posted = validateBonusActivityData(PURCHASE_REF, activityInput());
  const pending = validateBonusActivityData("44444444-4444-4444-8444-444444444444", activityInput({ amount: "200.00", posting: "pending" }));
  const unresolved = validateBonusActivityData("55555555-5555-4555-8555-555555555555", activityInput({ amount: "75.00", eligibility: "unknown", sourceLabel: null, sourceEvidenceRef: null, ownerConfirmedEligibility: false }));
  const fee = validateBonusActivityData("66666666-6666-4666-8666-666666666666", activityInput({ kind: "fee", amount: "25.00" }));
  const progress = bonusProgress(contract, [posted, pending, unresolved, fee]);
  assert.equal(progress.status, "active");
  assert.equal(progress.threshold.minor, 100_000);
  assert.equal(progress.confirmedSpend.minor, 60_000);
  assert.equal(progress.pendingSpend.minor, 20_000);
  assert.equal(progress.unresolvedActivityMinor, 7_500);
  assert.equal(progress.remainingConfirmed.minor, 40_000);
});

test("W-T-R070: an owner cannot mark eligibility confirmed without a dated source citation", () => {
  assert.throws(() => validateBonusActivityData(PURCHASE_REF, activityInput({ sourceEvidenceRef: null })), /requires an owner assertion/);
  assert.throws(() => validateBonusActivityData(PURCHASE_REF, activityInput({ eligibility: "unknown", ownerConfirmedEligibility: true })), /Unknown eligibility/);
  const undated = validateBonusActivityData(PURCHASE_REF, activityInput({ date: null, eligibility: "unknown", sourceLabel: null, sourceEvidenceRef: null, ownerConfirmedEligibility: false }));
  const progress = bonusProgress(validateBonusContractData(CONTRACT_REF, contractInput(), NOW), [undated]);
  assert.equal(progress.confirmedSpend.minor, 0);
  assert.equal(progress.unresolvedActivityMinor, 60_000);
});

test("W-T-R071/R075: refunds require negative values and fees cannot turn unknown eligibility into spend", () => {
  assert.throws(() => validateBonusActivityData(REFUND_REF, activityInput({ kind: "refund", amount: "25.00", originalActivityRef: PURCHASE_REF })), /negative amount/);
  assert.throws(() => validateBonusActivityData(REFUND_REF, activityInput({ kind: "refund", amount: "-25.00", originalActivityRef: null })), /require an original purchase/);
  const contract = validateBonusContractData(CONTRACT_REF, contractInput(), NOW);
  const purchase = validateBonusActivityData(PURCHASE_REF, activityInput());
  const fee = validateBonusActivityData("77777777-7777-4777-8777-777777777777", activityInput({ kind: "fee", amount: "125.00", eligibility: "unknown", sourceLabel: null, sourceEvidenceRef: null, ownerConfirmedEligibility: false }));
  assert.equal(bonusProgress(contract, [purchase, fee]).confirmedSpend.minor, 60_000);
});

test("a linked return after the offer window stays unresolved until both purchase and refund terms are owner-confirmed", () => {
  const contract = validateBonusContractData(CONTRACT_REF, contractInput(), NOW);
  const purchase = validateBonusActivityData(PURCHASE_REF, activityInput());
  const lateRefund = validateBonusActivityData(REFUND_REF, activityInput({
    kind: "refund", amount: "-25.00", date: "2027-01-05", originalActivityRef: PURCHASE_REF,
    eligibility: "unknown", ownerConfirmedEligibility: false,
  }));
  const unresolved = bonusProgress(contract, [purchase, lateRefund]);
  assert.equal(unresolved.confirmedSpend.minor, 60_000);
  assert.equal(unresolved.unresolvedActivityMinor, 2_500,
    "a refund after the spend deadline remains visible when it links to an in-window purchase");

  const confirmedPurchase = validateBonusActivityData(PURCHASE_REF, activityInput());
  const confirmedRefund = validateBonusActivityData(REFUND_REF, activityInput({
    kind: "refund", amount: "-25.00", date: "2027-01-05", originalActivityRef: PURCHASE_REF,
    eligibility: "confirmed_eligible", ownerConfirmedEligibility: true,
  }));
  const net = bonusProgress(contract, [confirmedPurchase, confirmedRefund]);
  assert.equal(net.confirmedSpend.minor, 57_500,
    "owner-confirmed post-window returns reduce spend against the linked in-window purchase");

  const unknownPurchase = validateBonusActivityData(PURCHASE_REF, activityInput({
    eligibility: "unknown", ownerConfirmedEligibility: false,
  }));
  assert.equal(bonusProgress(contract, [unknownPurchase, confirmedRefund]).confirmedSpend.minor, 0,
    "a confirmed refund cannot subtract from unrelated spend while the linked purchase remains unresolved");
});

test("W-T-R070: same internal source identity is idempotent and conflicting records fail closed", () => {
  const contract = validateBonusContractData(CONTRACT_REF, contractInput(), NOW);
  const purchase = validateBonusActivityData(PURCHASE_REF, activityInput());
  assert.equal(bonusProgress(contract, [purchase, { ...purchase }]).confirmedSpend.minor, 60_000);
  assert.throws(() => bonusProgress(contract, [purchase, { ...purchase, amountMinor: 70_000 }]), /Conflicting duplicate/);
});
