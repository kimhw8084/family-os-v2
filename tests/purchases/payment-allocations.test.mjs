import test from "node:test";
import assert from "node:assert/strict";
import {
  summarizeOrderPaymentReconciliation,
  validatePurchasePaymentAllocation,
  validateWalletPurchasePayment,
} from "../../packages/modules/purchases/payment-allocations.ts";

const ORDER = "a0000000-0000-4000-8000-000000000001";
const PAYMENT_A = "a0000000-0000-4000-8000-000000000002";
const PAYMENT_B = "a0000000-0000-4000-8000-000000000003";
const ACCOUNT = "a0000000-0000-4000-8000-000000000004";
const MEMBER = "a0000000-0000-4000-8000-000000000005";
const EVIDENCE = "a0000000-0000-4000-8000-000000000006";

function walletPayment(overrides = {}) {
  return {
    ledgerEntryRef: PAYMENT_A,
    kind: "purchase_principal",
    amountMinor: -12_500,
    currency: "USD",
    posting: "posted",
    accountRef: ACCOUNT,
    accountActive: true,
    memberId: MEMBER,
    memberActive: true,
    cardholderRole: "authorized_user",
    cardholderEvidenceRef: EVIDENCE,
    cardholderEvidenceCurrent: true,
    date: "2026-11-20",
    ownerConfirmed: true,
    evidenceState: "confirmed",
    sourceEvidenceRef: EVIDENCE,
    sourceEvidenceCurrent: true,
    ...overrides,
  };
}

test("T-CX001: split posted wallet payments reconcile exactly to a confirmed order without adding a second ledger amount", () => {
  const left = validatePurchasePaymentAllocation({ orderRef: ORDER, orderTotalMinor: 40_000, orderCurrency: "USD", payment: walletPayment(), amountMinor: 12_500 });
  const right = validatePurchasePaymentAllocation({ orderRef: ORDER, orderTotalMinor: 40_000, orderCurrency: "USD", payment: walletPayment({ ledgerEntryRef: PAYMENT_B, amountMinor: -27_500 }), amountMinor: 27_500 });
  assert.equal(left.status, "owner_asserted");
  assert.equal(right.status, "owner_asserted");
  assert.deepEqual(summarizeOrderPaymentReconciliation({ orderTotalMinor: 40_000, orderCurrency: "USD", allocations: [left, right] }), {
    status: "owner_asserted_match", orderTotalMinor: 40_000, allocatedMinor: 40_000, remainingMinor: 0,
    currency: "USD", allocationCount: 2, sourceCoverage: "owner_entered_only", duplicateLedgerTotals: false,
  });
});

test("T-CX001: partial and unknown order totals remain distinguishable", () => {
  assert.deepEqual(summarizeOrderPaymentReconciliation({ orderTotalMinor: 40_000, orderCurrency: "USD", allocations: [{ ledgerEntryRef: PAYMENT_A, amountMinor: 12_500, currency: "USD" }] }), {
    status: "partial", orderTotalMinor: 40_000, allocatedMinor: 12_500, remainingMinor: 27_500,
    currency: "USD", allocationCount: 1, sourceCoverage: "owner_entered_only", duplicateLedgerTotals: false,
  });
  assert.equal(summarizeOrderPaymentReconciliation({ orderTotalMinor: null, orderCurrency: "USD", allocations: [] }).status, "unknown");
});

test("T-CX001: missing amounts, currency conflicts, over-allocation, and duplicate transaction links fail closed", () => {
  assert.throws(() => validatePurchasePaymentAllocation({ orderRef: ORDER, orderTotalMinor: null, orderCurrency: "USD", payment: walletPayment(), amountMinor: 100 }), /purchase_order_total_unknown/);
  assert.throws(() => validatePurchasePaymentAllocation({ orderRef: ORDER, orderTotalMinor: 40_000, orderCurrency: "EUR", payment: walletPayment(), amountMinor: 100 }), /purchase_payment_currency_mismatch/);
  assert.throws(() => validatePurchasePaymentAllocation({ orderRef: ORDER, orderTotalMinor: 40_000, orderCurrency: "USD", payment: walletPayment(), amountMinor: 12_501 }), /purchase_payment_amount_exceeds_posted_entry/);
  const duplicate = summarizeOrderPaymentReconciliation({ orderTotalMinor: 40_000, orderCurrency: "USD", allocations: [
    { ledgerEntryRef: PAYMENT_A, amountMinor: 12_500, currency: "USD" },
    { ledgerEntryRef: PAYMENT_A, amountMinor: 12_500, currency: "USD" },
  ] });
  assert.equal(duplicate.status, "unknown");
  assert.equal(duplicate.duplicateLedgerTotals, false);
});

test("T-CX002: only active, posted purchase principal with owner-confirmed clean evidence and account/member links qualifies", () => {
  assert.equal(validateWalletPurchasePayment(walletPayment()).ledgerEntryRef, PAYMENT_A);
  const invalid = [
    { posting: "pending" }, { kind: "cash_bonus" }, { amountMinor: 12_500 },
    { accountRef: null }, { accountActive: false }, { memberActive: false },
    { cardholderRole: "unknown" }, { cardholderEvidenceRef: null }, { cardholderEvidenceCurrent: false },
    { ownerConfirmed: false }, { evidenceState: "stale" }, { sourceEvidenceCurrent: false },
    { sourceEvidenceRef: null }, { date: null },
  ];
  for (const fields of invalid) assert.throws(() => validateWalletPurchasePayment(walletPayment(fields)), /wallet_purchase_payment_unqualified/);
});
