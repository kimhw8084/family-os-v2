import test from "node:test";
import assert from "node:assert/strict";
import { assessClosureReadiness, confirmedClosedAccount } from "../../packages/modules/wallet/src/closure.ts";
import { summarizeLedger, validateLedger } from "../../packages/modules/wallet/src/ledger.ts";
import { partitionRewardBalances, realizedCentsPerPoint, validateTransfer } from "../../packages/modules/wallet/src/rewards.ts";

const proof = {
  sourceId: "fixture:account-statement",
  evidenceRef: "fixture://wallet/account-proof",
  capturedAt: "2026-11-26T12:00:00Z",
  asOf: "2026-11-26",
  effectiveFrom: "2026-01-01",
  effectiveTo: null,
  verifiedAt: "2026-11-26",
  policyVersion: "fixture-1",
};

test("W-T-R217: unresolved bonus conditions prevent closure readiness", () => {
  const result = assessClosureReadiness({
    obligations: [{ id: "bonus-1", kind: "bonus", status: "open", evidenceStatus: "confirmed", summary: "Bonus payout not posted", dueOn: "2026-12-01" }],
    accountSpecificTerms: "confirmed", provenance: proof,
  });
  assert.equal(result.status, "blocked");
  assert.equal(result.blockers[0].id, "bonus-1");
  assert.equal(result.externalActionRequired, true);
});

test("W-T-R226 and W-T-R233: unresolved refund appears as a closure checklist blocker", () => {
  const result = assessClosureReadiness({
    obligations: [{ id: "refund-1", kind: "refund", status: "open", evidenceStatus: "confirmed", summary: "$80 refund still expected", dueOn: "2026-12-10" }],
    accountSpecificTerms: "confirmed", provenance: proof,
  });
  assert.equal(result.status, "blocked");
  assert.match(result.blockers[0].summary, /refund still expected/);
});

test("W-T-R234: readiness only creates an owner-review state and never submits a closure", () => {
  const result = assessClosureReadiness({ obligations: [], accountSpecificTerms: "confirmed", provenance: proof });
  assert.equal(result.status, "ready_for_owner_review");
  assert.equal(result.externalActionRequired, true);
  assert.throws(() => confirmedClosedAccount("active", { externalConfirmationId: "external-case-1", observedAt: "2026-11-26T12:00:00Z", provenance: proof }), /closure review/);
});

test("W-T-R235: account becomes closed only with external confirmation evidence", () => {
  assert.equal(confirmedClosedAccount("closure_review", null), "closure_review");
  assert.equal(confirmedClosedAccount("closure_review", { externalConfirmationId: "issuer-confirmation-1", observedAt: "2026-11-26T12:00:00Z", provenance: proof }), "closed");
});

test("W-T-R241: points, miles, cashback, and certificates remain separate reward units", () => {
  const balance = (programId, unit, available) => ({ programId, memberId: "member-a", unit, available, pending: "0", scale: 0, asOf: "2026-11-26", status: "confirmed", provenance: proof });
  const result = partitionRewardBalances([
    balance("bank-points", "points", "10000"),
    balance("airline", "miles", "5000"),
    balance("cashback", "cashback", "2500"),
    balance("hotel-night", "certificate", "1"),
  ]);
  assert.equal(result.points.length, 1);
  assert.equal(result.miles.length, 1);
  assert.equal(result.cashback.length, 1);
  assert.equal(result.certificate.length, 1);
  assert.equal(result.points[0].available, "10000");
});

test("W-T-R248: transfer references exact distinct programs and fees without executing a transfer", () => {
  const transfer = { id: "transfer-1", fromProgramId: "bank-points", toProgramId: "airline", amount: "12000", scale: 0, feeMinor: 0, status: "prepared", sourceIdentity: "owner-plan-1" };
  assert.deepEqual(validateTransfer(transfer), { valid: true, reason: null });
  assert.equal(validateTransfer({ ...transfer, toProgramId: "bank-points" }).valid, false);
  assert.equal(validateTransfer({ ...transfer, amount: "1.234", scale: 2 }).valid, false);
  assert.equal(transfer.status, "prepared");
});

test("W-T-R255: transfer inventory movements do not count as additional realized profit", () => {
  const result = summarizeLedger([{ id: "transfer", economicKey: "transfer:1", sourceIdentity: "transfer:1", accountId: null, memberId: "member-a", kind: "transfer_inventory", amountMinor: 12000, currency: "USD", status: "posted", reversalOf: null, date: "2026-11-26" }], "USD");
  assert.equal(result.realizedNetGainMinor, 0);
  assert.equal(result.cashFlowMinor, 0);
});

test("W-T-R261: realized cents per point uses net cash avoided after incremental fees", () => {
  const value = realizedCentsPerPoint({ cashAvoidedCents: 20000n, incrementalFeesCents: 500n, pointsRedeemed: 16000n, provenance: proof, evidenceStatus: "confirmed" });
  assert.equal(value.status, "known");
  assert.equal(value.netCents, 19500n);
  assert.equal(value.centsPerPoint, "1.218750");
});

test("W-T-R262: stale redemption evidence cannot be presented as realized value", () => {
  const value = realizedCentsPerPoint({ cashAvoidedCents: 20000n, incrementalFeesCents: 500n, pointsRedeemed: 16000n, provenance: proof, evidenceStatus: "stale" });
  assert.deepEqual(value, { status: "unknown", reason: "Redemption price evidence is not confirmed" });
});

function entry(id, kind, amountMinor, overrides = {}) {
  return { id, economicKey: `economy:${id}`, sourceIdentity: `source:${id}`, accountId: "account-a", memberId: "member-a", kind, amountMinor, currency: "USD", status: "posted", reversalOf: null, date: "2026-11-26", ...overrides };
}

test("W-T-R390: independent financial oracle separates principal, inventory, and incremental net", () => {
  const result = summarizeLedger([
    entry("bonus", "cash_bonus", 10000),
    entry("credit", "actual_statement_credit", 5000),
    entry("fee", "annual_fee", -2500),
    entry("interest", "interest", -500),
    entry("baseline", "incremental_cost", -1000),
    entry("purchase", "purchase_principal", -30000),
    entry("refund", "refund_principal", 20000),
    entry("noncash", "noncash_credit", 8000),
    entry("estimate", "unredeemed_reward_estimate", 9000, { status: "estimated" }),
    entry("avoidance", "avoided_loss_estimate", 3000, { status: "estimated" }),
  ], "USD");
  assert.equal(result.realizedNetGainMinor, 11000);
  assert.equal(result.refundPrincipalMinor, 20000);
  assert.equal(result.noncashCreditMinor, 8000);
  assert.equal(result.unredeemedEstimateMinor, 9000);
  assert.equal(result.avoidedLossEstimateMinor, 3000);
  assert.throws(() => summarizeLedger([entry("large-a", "cash_bonus", Number.MAX_SAFE_INTEGER), entry("large-b", "cash_bonus", 1)], "USD"), /safe integer/);
});

test("W-T-R393 and W-T-R394: cash bonus and actual posted credit are realized components", () => {
  const result = summarizeLedger([entry("bonus", "cash_bonus", 3000), entry("credit", "actual_statement_credit", 4500)], "USD");
  assert.equal(result.realizedNetGainMinor, 7500);
});

test("W-T-R395 and W-T-R396: posted redemptions count once while unredeemed estimates stay separate", () => {
  const result = summarizeLedger([entry("redeemed", "realized_redemption", 4000), entry("inventory", "unredeemed_reward_estimate", 9000, { status: "estimated" })], "USD");
  assert.equal(result.realizedNetGainMinor, 4000);
  assert.equal(result.unredeemedEstimateMinor, 9000);
});

test("W-T-R400 and W-T-R401: fees reduce net; avoided-loss estimates are not cash profit", () => {
  const result = summarizeLedger([entry("bonus", "cash_bonus", 5000), entry("interest", "interest", -400), entry("loss-estimate", "avoided_loss_estimate", 2000, { status: "estimated" })], "USD");
  assert.equal(result.realizedNetGainMinor, 4600);
  assert.equal(result.avoidedLossEstimateMinor, 2000);
});

test("W-T-R405: one overlapping realized economic component cannot be booked twice", () => {
  const one = entry("credit-a", "actual_statement_credit", 5000, { economicKey: "issuer-credit:123" });
  const duplicate = entry("credit-b", "actual_statement_credit", 5000, { economicKey: "issuer-credit:123" });
  assert.throws(() => validateLedger([one, duplicate]), /Duplicate posted economic component/);
});

test("W-T-R406: linked reversal appends a compensating event and reopens realized net", () => {
  const original = entry("bonus", "cash_bonus", 10000, { economicKey: "bonus:payout-1" });
  const reversal = entry("clawback", "cash_bonus", -3000, { economicKey: "bonus:clawback-1", sourceIdentity: "issuer-reversal-1", reversalOf: "bonus" });
  const result = summarizeLedger([original, reversal], "USD");
  assert.equal(result.realizedNetGainMinor, 7000);
  assert.equal(original.amountMinor, 10000);
  assert.throws(() => summarizeLedger([original, { ...reversal, amountMinor: -11000 }], "USD"), /exceeds original/);
});

