import test from "node:test";
import assert from "node:assert/strict";
import {
  rewardUnitsFromInteger,
  rewardUnitsToInteger,
  validateRewardBalanceData,
  validateRewardEarningData,
  validateRewardProgramData,
  validateRewardRedemptionData,
  validateRewardTransferData,
  projectRewardRefundAdjustment,
} from "../../packages/modules/wallet/src/reward-workflow.ts";

const NOW = "2026-11-27T12:00:00.000Z";
const MEMBER = "11111111-1111-4111-8111-111111111111";
const PROGRAM = "22222222-2222-4222-8222-222222222222";
const PROGRAM_TWO = "33333333-3333-4333-8333-333333333333";
const BALANCE = "44444444-4444-4444-8444-444444444444";
const REDEMPTION = "55555555-5555-4555-8555-555555555555";
const TRANSFER = "66666666-6666-4666-8666-666666666666";
const EVIDENCE = "77777777-7777-4777-8777-777777777777";
const PURCHASE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EARNING = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const rewardProgramInput = (overrides = {}) => ({
  programName: "Synthetic bank points",
  category: "bank",
  unit: "points",
  scale: 0,
  currency: null,
  membershipId: "SyntheticMember-0042",
  sourceState: "unknown",
  sourceEvidenceRef: null,
  sourceLabel: null,
  sourceAsOf: null,
  ownerConfirmedSource: false,
  ...overrides,
});

function confirmedProgram(id = PROGRAM, overrides = {}) {
  return validateRewardProgramData(id, MEMBER, rewardProgramInput({
    sourceState: "confirmed", sourceEvidenceRef: EVIDENCE, sourceLabel: "Synthetic private account record",
    sourceAsOf: "2026-11-20", ownerConfirmedSource: true, ...overrides,
  }), { now: NOW, evidenceAvailable: true });
}

function balanceInput(program, overrides = {}) {
  return {
    programRef: program.id, available: "10000", pending: "2500", asOf: "2026-11-26", expiresOn: null,
    status: "confirmed", sourceEvidenceRef: EVIDENCE, sourceLabel: "Synthetic statement", sourceAsOf: "2026-11-26",
    ownerConfirmedBalance: true, ...overrides,
  };
}

function redemptionInput(program, overrides = {}) {
  return {
    programRef: program.id, unitsRedeemed: "16000", cashAvoided: "200.00", incrementalFees: "5.00",
    redemptionDate: "2026-11-24", status: "confirmed", sourceEvidenceRef: EVIDENCE,
    sourceLabel: "Synthetic receipt and redemption record", sourceAsOf: "2026-11-24",
    ownerConfirmedRedemption: true, ...overrides,
  };
}

test("W-T-R240/R241: bank, airline, hotel and merchant programs retain distinct exact reward units", () => {
  const bankPoints = validateRewardProgramData(PROGRAM, MEMBER, rewardProgramInput(), { now: NOW, evidenceAvailable: false });
  const airlineMiles = validateRewardProgramData(PROGRAM_TWO, MEMBER, rewardProgramInput({
    programName: "Synthetic airline miles", category: "airline", unit: "miles", scale: 1,
  }), { now: NOW, evidenceAvailable: false });
  const cashback = validateRewardProgramData("88888888-8888-4888-8888-888888888888", MEMBER, rewardProgramInput({
    programName: "Synthetic merchant cashback", category: "merchant", unit: "cashback", scale: 2, currency: "USD",
  }), { now: NOW, evidenceAvailable: false });
  const certificate = validateRewardProgramData("99999999-9999-4999-8999-999999999999", MEMBER, rewardProgramInput({
    programName: "Synthetic hotel certificate", category: "hotel", unit: "certificate", scale: 0,
  }), { now: NOW, evidenceAvailable: false });

  assert.deepEqual([bankPoints.unit, airlineMiles.unit, cashback.unit, certificate.unit], ["points", "miles", "cashback", "certificate"]);
  assert.deepEqual([bankPoints.category, airlineMiles.category, cashback.category, certificate.category], ["bank", "airline", "merchant", "hotel"]);
  assert.equal(bankPoints.status, "unknown");
  assert.equal(rewardUnitsToInteger("102.5", 1), 1025n);
  assert.equal(rewardUnitsFromInteger(1025n, 1), "102.5");
  assert.throws(() => rewardUnitsToInteger("10.25", 1), /reward_amount_invalid/);
  assert.throws(() => validateRewardProgramData(PROGRAM, MEMBER, rewardProgramInput({ unit: "cashback", currency: "EUR", scale: 2 }), { now: NOW, evidenceAvailable: false }), /reward_currency_unsupported/);
  assert.throws(() => validateRewardProgramData(PROGRAM, MEMBER, rewardProgramInput({ unit: "certificate", scale: 1 }), { now: NOW, evidenceAvailable: false }), /certificate_scale_must_be_zero/);
});

test("W-T-R243: available and pending balance snapshots preserve confirmation, stale and unknown states", () => {
  const program = confirmedProgram();
  const confirmed = validateRewardBalanceData(BALANCE, program, balanceInput(program), { now: NOW, evidenceAvailable: true });
  assert.equal(confirmed.available, "10000");
  assert.equal(confirmed.pending, "2500");
  assert.equal(confirmed.status, "confirmed");
  assert.equal(confirmed.provenance?.asOf, "2026-11-26");

  const stale = validateRewardBalanceData("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", program, balanceInput(program, {
    available: "9800", pending: null, asOf: "2026-08-01", status: "stale", sourceEvidenceRef: null, ownerConfirmedBalance: false,
  }), { now: NOW, evidenceAvailable: false });
  const unknown = validateRewardBalanceData("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", program, balanceInput(program, {
    available: null, pending: null, asOf: null, status: "unknown", sourceEvidenceRef: null,
    sourceLabel: null, sourceAsOf: null, ownerConfirmedBalance: false,
  }), { now: NOW, evidenceAvailable: false });
  assert.equal(stale.status, "stale");
  assert.equal(stale.available, "9800");
  assert.equal(stale.provenance, null);
  assert.equal(unknown.status, "unknown");
  assert.equal(unknown.available, null);
  assert.equal(unknown.provenance, null);
  assert.throws(() => validateRewardBalanceData("cccccccc-cccc-4ccc-8ccc-cccccccccccc", program, balanceInput(program, {
    status: "unknown", ownerConfirmedBalance: false,
  }), { now: NOW, evidenceAvailable: false }), /uncertain_balance_must_not_be_numeric/);
  assert.throws(() => validateRewardBalanceData("dddddddd-dddd-4ddd-8ddd-dddddddddddd", program, balanceInput(program, {
    sourceEvidenceRef: EVIDENCE, sourceAsOf: "2026-11-26", ownerConfirmedBalance: true,
  }), { now: NOW, evidenceAvailable: false }), /source_evidence_unavailable/);
  assert.throws(() => validateRewardBalanceData("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", program, balanceInput(program, {
    status: "stale", sourceEvidenceRef: EVIDENCE, ownerConfirmedBalance: false,
  }), { now: NOW, evidenceAvailable: false }), /source_evidence_unavailable/);
});

function oracleCentsPerPoint(netCents, points, decimals = 6) {
  const factor = 10n ** BigInt(decimals);
  const rounded = (netCents * factor * 2n + points) / (2n * points);
  const whole = rounded / factor;
  const fraction = (rounded % factor).toString().padStart(decimals, "0");
  return `${whole}.${fraction}`;
}

test("W-T-R261: actual cents per point uses an independent exact net-value oracle", () => {
  const program = confirmedProgram();
  const redemption = validateRewardRedemptionData(REDEMPTION, program, redemptionInput(program), { now: NOW, evidenceAvailable: true });
  const independentlyComputed = oracleCentsPerPoint(19_500n, 16_000n);
  assert.equal(redemption.cashAvoidedCents, "20000");
  assert.equal(redemption.incrementalFeesCents, "500");
  assert.equal(redemption.netCents, "19500");
  assert.deepEqual(redemption.valuation, { status: "known", centsPerPoint: independentlyComputed });
  assert.equal(redemption.valuation.centsPerPoint, "1.218750");
  assert.equal(redemption.status, "confirmed");
});

test("W-T-R262: stale, estimated, unknown and uneconomic redemption values cannot become realized value", () => {
  const program = confirmedProgram();
  const stale = validateRewardRedemptionData(REDEMPTION, program, redemptionInput(program, {
    status: "stale", sourceEvidenceRef: null, ownerConfirmedRedemption: false,
  }), { now: NOW, evidenceAvailable: false });
  const estimated = validateRewardRedemptionData("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab", program, redemptionInput(program, {
    status: "estimated", ownerConfirmedRedemption: false, sourceEvidenceRef: null, sourceAsOf: null,
  }), { now: NOW, evidenceAvailable: false });
  const unknown = validateRewardRedemptionData("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbc", program, redemptionInput(program, {
    unitsRedeemed: null, cashAvoided: null, incrementalFees: null, status: "unknown", ownerConfirmedRedemption: false,
    sourceEvidenceRef: null, sourceLabel: null, sourceAsOf: null,
  }), { now: NOW, evidenceAvailable: false });
  const lossMaking = validateRewardRedemptionData("cccccccc-cccc-4ccc-8ccc-cccccccccccd", program, redemptionInput(program, {
    cashAvoided: "20.00", incrementalFees: "30.00",
  }), { now: NOW, evidenceAvailable: true });
  assert.equal(stale.valuation.status, "unknown");
  assert.equal(estimated.valuation.status, "unknown");
  assert.equal(unknown.valuation.status, "unknown");
  assert.equal(unknown.netCents, null);
  assert.equal(lossMaking.netCents, "-1000");
  assert.equal(lossMaking.valuation.status, "unknown");
  assert.throws(() => validateRewardRedemptionData("dddddddd-dddd-4ddd-8ddd-dddddddddddd", program, redemptionInput(program, {
    sourceEvidenceRef: null,
  }), { now: NOW, evidenceAvailable: false }), /source_evidence_unavailable/);
});

test("CX009: exact reward refund adjustment recomputes net spend with integer subunits", () => {
  const program = confirmedProgram();
  const purchase = { recordRef: PURCHASE, amountMinor: 615_000, currency: "USD" };
  const earning = validateRewardEarningData(EARNING, program, purchase, {
    eventKind: "purchase_earning", programRef: program.id, originalPurchaseActivityRef: PURCHASE,
    unitsEarned: "12300", rateNumeratorSubunits: "2", rateDenominatorMinor: 100,
    roundingMode: "floor", sourceEvidenceRef: EVIDENCE, sourceLabel: "Synthetic exact earning statement",
    sourceAsOf: "2026-11-26", ownerConfirmedTerms: true,
  }, { now: NOW, evidenceAvailable: true });
  assert.equal(earning.unitsEarned, "12300");
  const refund = projectRewardRefundAdjustment(earning, { postedRefundMinor: 35_000, currency: "USD", evidenceAvailable: true });
  assert.deepEqual(refund, { status: "confirmed", adjustmentUnits: "700", unit: "points", reason: null });
  const fullReversal = projectRewardRefundAdjustment(earning, { postedRefundMinor: 0, currency: "USD", evidenceAvailable: true });
  assert.equal(fullReversal.adjustmentUnits, "0");

  const roundingProgram = confirmedProgram(PROGRAM_TWO);
  const roundingEarning = validateRewardEarningData("cccccccc-cccc-4ccc-8ccc-cccccccccccc", roundingProgram,
    { recordRef: PURCHASE, amountMinor: 2, currency: "USD" }, {
      eventKind: "purchase_earning", programRef: roundingProgram.id, originalPurchaseActivityRef: PURCHASE,
      unitsEarned: "1", rateNumeratorSubunits: "1", rateDenominatorMinor: 3,
      roundingMode: "half_up", sourceEvidenceRef: EVIDENCE, sourceLabel: "Synthetic rounding terms",
      sourceAsOf: "2026-11-26", ownerConfirmedTerms: true,
    }, { now: NOW, evidenceAvailable: true });
  assert.deepEqual(projectRewardRefundAdjustment(roundingEarning, {
    postedRefundMinor: 1, currency: "USD", evidenceAvailable: true,
  }), { status: "confirmed", adjustmentUnits: "1", unit: "points", reason: null },
  "recompute net spend rather than independently rounding a refund amount");
});

test("CX009: reward refund projections stay unknown when owner terms, currency, or amounts cannot be reconciled", () => {
  const program = confirmedProgram();
  const earning = validateRewardEarningData(EARNING, program,
    { recordRef: PURCHASE, amountMinor: 10_000, currency: "USD" }, {
      eventKind: "purchase_earning", programRef: program.id, originalPurchaseActivityRef: PURCHASE,
      unitsEarned: "200", rateNumeratorSubunits: "2", rateDenominatorMinor: 100,
      roundingMode: "floor", sourceEvidenceRef: EVIDENCE, sourceLabel: "Synthetic exact earning statement",
      sourceAsOf: "2026-11-26", ownerConfirmedTerms: true,
    }, { now: NOW, evidenceAvailable: true });
  for (const input of [
    { postedRefundMinor: 100, currency: "USD", evidenceAvailable: false },
    { postedRefundMinor: 100, currency: "CAD", evidenceAvailable: true },
    { postedRefundMinor: null, currency: "USD", evidenceAvailable: true },
    { postedRefundMinor: 10_001, currency: "USD", evidenceAvailable: true },
  ]) {
    assert.equal(projectRewardRefundAdjustment(earning, input).status, "unknown");
    assert.equal(projectRewardRefundAdjustment(earning, input).adjustmentUnits, null);
  }
  assert.throws(() => validateRewardEarningData(EARNING, program,
    { recordRef: PURCHASE, amountMinor: 10_000, currency: "USD" }, {
      eventKind: "purchase_earning", programRef: program.id, originalPurchaseActivityRef: PURCHASE,
      unitsEarned: "201", rateNumeratorSubunits: "2", rateDenominatorMinor: 100,
      roundingMode: "floor", sourceEvidenceRef: EVIDENCE, sourceLabel: "Mismatch",
      sourceAsOf: "2026-11-26", ownerConfirmedTerms: true,
    }, { now: NOW, evidenceAvailable: true }), /reward_earning_terms_mismatch/);
});

test("W-T-R255: a prepared transfer is inventory-only, exact and cannot credit a second program yet", () => {
  const fromProgram = confirmedProgram(PROGRAM, { programName: "Synthetic bank points" });
  const toProgram = confirmedProgram(PROGRAM_TWO, { programName: "Synthetic airline miles" });
  const transfer = validateRewardTransferData(TRANSFER, fromProgram, toProgram, {
    fromProgramRef: PROGRAM, toProgramRef: PROGRAM_TWO, amount: "12000", fee: "", planNote: "Synthetic comparison only",
  });
  assert.equal(transfer.status, "prepared");
  assert.equal(transfer.amount, "12000");
  assert.equal(transfer.feeMinor, null);
  assert.equal(transfer.feeState, "unknown");
  assert.equal(transfer.sourceIdentity, TRANSFER);
  assert.throws(() => validateRewardTransferData(TRANSFER, fromProgram, fromProgram, {
    fromProgramRef: PROGRAM, toProgramRef: PROGRAM, amount: "12000", fee: "0", planNote: null,
  }), /transfer_programs_invalid/);
  assert.throws(() => validateRewardTransferData(TRANSFER, fromProgram, { ...toProgram, memberId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" }, {
    fromProgramRef: PROGRAM, toProgramRef: PROGRAM_TWO, amount: "12000", fee: "0", planNote: null,
  }), /transfer_programs_invalid/);
});

test("W-T-R246: reward program membership identifiers require explicit, owner-private provenance before confirmation", () => {
  const unverified = validateRewardProgramData(PROGRAM, MEMBER, rewardProgramInput(), { now: NOW, evidenceAvailable: false });
  assert.equal(unverified.memberId, MEMBER);
  assert.equal(unverified.membershipId, "SyntheticMember-0042");
  assert.equal(unverified.provenance, null);
  assert.throws(() => validateRewardProgramData(PROGRAM, MEMBER, rewardProgramInput({
    sourceState: "confirmed", ownerConfirmedSource: true,
  }), { now: NOW, evidenceAvailable: false }), /source_evidence_unavailable/);
  assert.throws(() => validateRewardProgramData(PROGRAM, MEMBER, rewardProgramInput({ membershipId: "member/42" }), { now: NOW, evidenceAvailable: false }), /membership_id_invalid/);
});
