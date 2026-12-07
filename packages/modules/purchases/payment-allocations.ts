const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_CURRENCY = /^[A-Z]{3}$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export interface WalletPurchasePayment {
  ledgerEntryRef: string;
  kind: string;
  amountMinor: number;
  currency: string;
  posting: string;
  accountRef: string | null;
  accountActive: boolean;
  memberId: string;
  memberActive: boolean;
  cardholderRole: string | null;
  cardholderEvidenceRef: string | null;
  cardholderEvidenceCurrent: boolean;
  date: string | null;
  ownerConfirmed: boolean;
  evidenceState: string;
  sourceEvidenceRef: string | null;
  sourceEvidenceCurrent: boolean;
  merchantName?: string | null;
}

export interface PurchasePaymentAllocation {
  id: string;
  orderRef: string;
  ledgerEntryRef: string;
  accountRef: string;
  memberId: string;
  cardholderRole: string;
  cardholderEvidenceRef: string;
  amountMinor: number;
  currency: string;
  sourceEvidenceRef: string;
  sourceEvidenceCurrent?: boolean;
  status: "owner_asserted";
}

export interface OrderPaymentReconciliation {
  status: "unknown" | "partial" | "owner_asserted_match";
  orderTotalMinor: number | null;
  allocatedMinor: number | null;
  remainingMinor: number | null;
  currency: string | null;
  allocationCount: number;
  sourceCoverage: "owner_entered_only";
  duplicateLedgerTotals: false;
}

function validDate(value: string | null): boolean {
  if (value === null) return true;
  if (!DATE_ONLY.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

export function validateWalletPurchasePayment(payment: WalletPurchasePayment): WalletPurchasePayment {
  if (!payment || !UUID.test(payment.ledgerEntryRef) || payment.kind !== "purchase_principal" ||
      !Number.isSafeInteger(payment.amountMinor) || payment.amountMinor >= 0 ||
      !ISO_CURRENCY.test(payment.currency) || payment.posting !== "posted" ||
      !UUID.test(payment.accountRef ?? "") || payment.accountActive !== true ||
      !UUID.test(payment.memberId) || payment.memberActive !== true ||
      !["primary", "joint_owner", "authorized_user", "employee"].includes(payment.cardholderRole ?? "") ||
      !UUID.test(payment.cardholderEvidenceRef ?? "") || payment.cardholderEvidenceCurrent !== true ||
      !validDate(payment.date) || !payment.date || payment.ownerConfirmed !== true ||
      payment.evidenceState !== "confirmed" || !UUID.test(payment.sourceEvidenceRef ?? "") ||
      payment.sourceEvidenceCurrent !== true) {
    throw new TypeError("wallet_purchase_payment_unqualified");
  }
  if (payment.merchantName !== undefined && payment.merchantName !== null &&
      (typeof payment.merchantName !== "string" || !payment.merchantName.trim() || payment.merchantName.length > 160)) {
    throw new TypeError("wallet_purchase_payment_unqualified");
  }
  return payment;
}

export function validatePurchasePaymentAllocation(input: {
  orderRef: string;
  orderTotalMinor: number | null;
  orderCurrency: string | null;
  payment: WalletPurchasePayment;
  amountMinor: number;
}): Omit<PurchasePaymentAllocation, "id"> {
  const payment = validateWalletPurchasePayment(input.payment);
  if (!UUID.test(input.orderRef) || !Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0) {
    throw new TypeError("purchase_payment_allocation_invalid");
  }
  if (!Number.isSafeInteger(input.orderTotalMinor) || (input.orderTotalMinor ?? 0) <= 0 ||
      !input.orderCurrency || !ISO_CURRENCY.test(input.orderCurrency)) {
    throw new TypeError("purchase_order_total_unknown");
  }
  if (input.orderCurrency !== payment.currency) throw new TypeError("purchase_payment_currency_mismatch");
  if (input.amountMinor > -payment.amountMinor) throw new RangeError("purchase_payment_amount_exceeds_posted_entry");
  if (input.amountMinor > input.orderTotalMinor!) throw new RangeError("purchase_payment_amount_exceeds_order_total");
  return {
    orderRef: input.orderRef,
    ledgerEntryRef: payment.ledgerEntryRef,
    accountRef: payment.accountRef!,
    memberId: payment.memberId,
    cardholderRole: payment.cardholderRole!,
    cardholderEvidenceRef: payment.cardholderEvidenceRef!,
    amountMinor: input.amountMinor,
    currency: payment.currency,
    sourceEvidenceRef: payment.sourceEvidenceRef!,
    status: "owner_asserted",
  };
}

export function summarizeOrderPaymentReconciliation(input: {
  orderTotalMinor: number | null;
  orderCurrency: string | null;
  allocations: Array<Pick<PurchasePaymentAllocation, "amountMinor" | "currency" | "ledgerEntryRef"> & { sourceEvidenceCurrent?: boolean }>;
}): OrderPaymentReconciliation {
  if (!Number.isSafeInteger(input.orderTotalMinor) || (input.orderTotalMinor ?? 0) <= 0 ||
      !input.orderCurrency || !ISO_CURRENCY.test(input.orderCurrency) ||
      input.allocations.length > 10_000 ||
      input.allocations.some((item) => !Number.isSafeInteger(item.amountMinor) || item.amountMinor <= 0 || item.currency !== input.orderCurrency || !UUID.test(item.ledgerEntryRef) || item.sourceEvidenceCurrent === false) ||
      new Set(input.allocations.map((item) => item.ledgerEntryRef)).size !== input.allocations.length) {
    return {
      status: "unknown", orderTotalMinor: null, allocatedMinor: null, remainingMinor: null,
      currency: null, allocationCount: input.allocations.length,
      sourceCoverage: "owner_entered_only", duplicateLedgerTotals: false,
    };
  }
  let allocatedMinor = 0;
  for (const allocation of input.allocations) {
    allocatedMinor += allocation.amountMinor;
    if (!Number.isSafeInteger(allocatedMinor)) {
      return { status: "unknown", orderTotalMinor: null, allocatedMinor: null, remainingMinor: null, currency: null, allocationCount: input.allocations.length, sourceCoverage: "owner_entered_only", duplicateLedgerTotals: false };
    }
  }
  if (allocatedMinor > input.orderTotalMinor!) {
    return { status: "unknown", orderTotalMinor: input.orderTotalMinor, allocatedMinor, remainingMinor: null, currency: input.orderCurrency, allocationCount: input.allocations.length, sourceCoverage: "owner_entered_only", duplicateLedgerTotals: false };
  }
  return {
    status: allocatedMinor === input.orderTotalMinor ? "owner_asserted_match" : "partial",
    orderTotalMinor: input.orderTotalMinor,
    allocatedMinor,
    remainingMinor: input.orderTotalMinor! - allocatedMinor,
    currency: input.orderCurrency,
    allocationCount: input.allocations.length,
    sourceCoverage: "owner_entered_only",
    duplicateLedgerTotals: false,
  };
}
