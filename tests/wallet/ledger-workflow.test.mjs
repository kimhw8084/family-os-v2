import test from "node:test";
import assert from "node:assert/strict";
import { summarizeLedger } from "../../packages/modules/wallet/src/ledger.ts";
import { validateWalletLedgerRecord } from "../../packages/modules/wallet/src/ledger-workflow.ts";

const NOW = "2026-11-27T12:00:00.000Z";
const MEMBER = "22222222-2222-4222-8222-222222222222";
const ACCOUNT = "33333333-3333-4333-8333-333333333333";
const EVIDENCE = "44444444-4444-4444-8444-444444444444";

function entry(id, overrides = {}, context = {}) {
  return validateWalletLedgerRecord(id, {
    accountRef: ACCOUNT, memberId: MEMBER, kind: "purchase_principal", amount: "100.00", currency: "USD",
    posting: "posted", date: "2026-11-20", reversalOf: null, sourceEvidenceRef: EVIDENCE,
    sourceLabel: "Synthetic private statement event", sourceAsOf: "2026-11-21", evidenceState: "confirmed", ownerConfirmed: true,
    ...overrides,
  }, {
    now: NOW, evidenceAvailable: true, existingEntries: [], economicKey: "oracle-key-" + id,
    sourceIdentity: "oracle-source-" + id, ...context,
  });
}

test("CX004: persisted ledger types separate purchase and refund principal from reward gains and estimates", () => {
  const purchase = entry("88888888-8888-4888-8888-888888888881");
  const refund = entry("88888888-8888-4888-8888-888888888882", { kind: "refund_principal", amount: "40.00" });
  const cashback = entry("88888888-8888-4888-8888-888888888883", {
    kind: "cashback_inventory", amount: "7.25", posting: "pending", date: null, sourceEvidenceRef: null,
    sourceLabel: null, sourceAsOf: null, evidenceState: "unknown", ownerConfirmed: false,
  });
  const redemption = entry("88888888-8888-4888-8888-888888888884", { kind: "realized_redemption", amount: "18.50" });
  const statementCredit = entry("88888888-8888-4888-8888-888888888885", { kind: "actual_statement_credit", amount: "5.00" });
  const annualFee = entry("88888888-8888-4888-8888-888888888886", { kind: "annual_fee", amount: "10.00" });
  const avoidedLoss = entry("88888888-8888-4888-8888-888888888887", {
    kind: "avoided_loss_estimate", amount: "22.00", posting: "estimated", date: null, sourceEvidenceRef: null,
    sourceLabel: null, sourceAsOf: null, evidenceState: "estimated", ownerConfirmed: false,
  });
  const entries = [purchase, refund, cashback, redemption, statementCredit, annualFee, avoidedLoss];

  // Independent oracle, hand-summed in USD cents:
  // realized gain = $18.50 redemption + $5 statement credit - $10 fee = $13.50.
  // cash flow = -$100 purchase + $40 principal refund + $18.50 redemption + $5 credit - $10 fee = -$46.50.
  const expected = {
    realizedNetGainMinor: 1_350,
    cashFlowMinor: -4_650,
    refundPrincipalMinor: 4_000,
    noncashCreditMinor: 0,
    unredeemedEstimateMinor: 725,
    avoidedLossEstimateMinor: 2_200,
    currency: "USD",
  };
  assert.equal(purchase.amountMinor, -10_000);
  assert.equal(refund.amountMinor, 4_000);
  assert.equal(cashback.status, "pending");
  assert.equal(redemption.kind, "realized_redemption");
  assert.equal(avoidedLoss.status, "estimated");
  assert.deepEqual(summarizeLedger(entries, "USD"), expected);
});

test("owner-confirmed posted activity requires exact clean private evidence and date", () => {
  assert.throws(() => entry("88888888-8888-4888-8888-888888888891", {
    sourceEvidenceRef: null, sourceAsOf: null,
  }, { evidenceAvailable: false }), /confirmation_evidence_required/);
  assert.throws(() => entry("88888888-8888-4888-8888-888888888892", {
    sourceEvidenceRef: "55555555-5555-4555-8555-555555555555",
  }, { evidenceAvailable: false }), /source_evidence_unavailable/);
  assert.throws(() => entry("88888888-8888-4888-8888-888888888893", { date: null }), /confirmation_evidence_required/);
  assert.throws(() => entry("88888888-8888-4888-8888-888888888894", {
    evidenceState: "stale",
  }), /evidence_state_requires_review/);
  assert.throws(() => entry("88888888-8888-4888-8888-888888888895", {
    ownerConfirmed: false, posting: "posted",
  }), /posted_requires_owner_evidence/);
  assert.throws(() => entry("88888888-8888-4888-8888-888888888896", {
    sourceLabel: "statement login password: synthetic-only",
  }), /source_label_invalid/);
});

test("source merchant identity persists only as a bounded, secret-free ledger field", () => {
  const purchase = entry("88888888-8888-4888-8888-888888888897", { merchantName: "  Amazon.com  " });
  assert.equal(purchase.merchantName, "Amazon.com");
  assert.throws(() => entry("88888888-8888-4888-8888-888888888898", { merchantName: "account password: synthetic" }), /merchant_name_invalid/);
  assert.equal(entry("88888888-8888-4888-8888-888888888899").merchantName, undefined);
});

test("ledger reversals append an opposite signed amount and cannot reverse past the original", () => {
  const original = entry("88888888-8888-4888-8888-888888888901");
  const reversal = entry("88888888-8888-4888-8888-888888888902", {
    kind: "purchase_principal", amount: "25.00", reversalOf: original.id,
  }, { existingEntries: [original] });
  assert.equal(original.amountMinor, -10_000);
  assert.equal(reversal.amountMinor, 2_500);
  assert.equal(reversal.reversalOf, original.id);
  assert.throws(() => entry("88888888-8888-4888-8888-888888888903", {
    kind: "purchase_principal", amount: "75.01", reversalOf: original.id,
  }, { existingEntries: [original, reversal] }), /reversal_amount_exceeds_remaining/);
  assert.throws(() => entry("88888888-8888-4888-8888-888888888904", {
    kind: "refund_principal", amount: "10.00", reversalOf: original.id,
  }, { existingEntries: [original] }), /reversal_original_invalid/);
  assert.throws(() => entry("88888888-8888-4888-8888-888888888905", {
    kind: "purchase_principal", amount: "10.00", memberId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", reversalOf: original.id,
  }, { existingEntries: [original] }), /reversal_original_invalid/);
  assert.throws(() => entry("88888888-8888-4888-8888-888888888906", {
    kind: "purchase_principal", amount: "10.00", accountRef: null, reversalOf: original.id,
  }, { existingEntries: [original] }), /reversal_original_invalid/);
});

