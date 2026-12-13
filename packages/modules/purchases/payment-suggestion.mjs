const LAST_FOUR = /^(\S.*?)\s+(?:•{4}|\*{4})\s*(\d{4})$/u;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isDateOnly(value) {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false;
  const timestamp = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

/** Return candidate rows that satisfy every explicit order and Wallet fact without choosing between them. */
export function exactPurchasePaymentMatches(order, candidates) {
  const matchKey = exactPurchasePaymentMatchKey(order);
  if (!matchKey || !Array.isArray(candidates)) return [];
  const alreadyAllocated = new Set(Array.isArray(order.allocations)
    ? order.allocations.map((allocation) => allocation?.ledgerEntryRef).filter((ref) => typeof ref === 'string')
    : []);
  return candidates.filter((candidate) => exactCandidateMatchKey(candidate) === matchKey &&
    typeof candidate.ledgerEntryRef === 'string' && candidate.ledgerEntryRef.length > 0 && !alreadyAllocated.has(candidate.ledgerEntryRef));
}

export function exactPurchasePaymentMatchKey(order) {
  if (order?.allocations !== undefined && (!Array.isArray(order.allocations) || order.allocations.length > 0)) return null;
  const reference = order?.paymentReference;
  const parsed = reference?.status === 'unverified' || reference?.status === 'confirmed'
    ? LAST_FOUR.exec(typeof reference.value === 'string' ? reference.value.trim() : '') : null;
  const date = order?.orderDate?.status === 'unverified' || order?.orderDate?.status === 'confirmed' ? order.orderDate.value : null;
  const merchant = order?.merchant?.status === 'unverified' || order?.merchant?.status === 'confirmed' ? exactMerchantKey(order.merchant.value) : null;
  if (!parsed || !isDateOnly(date) || !Number.isSafeInteger(order?.orderTotalMinor) || order.orderTotalMinor <= 0 ||
      typeof order?.orderCurrency !== 'string' || !/^[A-Z]{3}$/.test(order.orderCurrency) || !merchant) return null;
  return JSON.stringify([merchant, parsed[2], order.orderTotalMinor, order.orderCurrency, date]);
}

export function exactCandidateMatchKey(candidate) {
  const merchant = exactMerchantKey(candidate?.merchantName);
  if (!merchant || !/^\d{4}$/.test(candidate?.lastFour ?? '') || !Number.isSafeInteger(candidate?.amountMinor) || candidate.amountMinor <= 0 ||
      typeof candidate?.currency !== 'string' || !/^[A-Z]{3}$/.test(candidate.currency) || !isDateOnly(candidate?.date)) return null;
  return JSON.stringify([merchant, candidate.lastFour, candidate.amountMinor, candidate.currency, candidate.date]);
}

/** Suggest one owner-visible payment link only from exact source fields and a unique qualified posted Wallet purchase. */
export function suggestExactPurchasePayment(order, candidates) {
  if (order?.allocations !== undefined && (!Array.isArray(order.allocations) || order.allocations.length > 0)) {
    return { state: 'unavailable', reason: 'existing_allocations_require_manual_reconciliation' };
  }
  const reference = order?.paymentReference;
  const parsed = reference?.status === 'unverified' || reference?.status === 'confirmed'
    ? LAST_FOUR.exec(typeof reference.value === 'string' ? reference.value.trim() : '')
    : null;
  const date = order?.orderDate?.status === 'unverified' || order?.orderDate?.status === 'confirmed'
    ? order.orderDate.value
    : null;
  const merchant = order?.merchant?.status === 'unverified' || order?.merchant?.status === 'confirmed'
    ? exactMerchantKey(order.merchant.value)
    : null;
  const amountMinor = order?.orderTotalMinor;
  const currency = order?.orderCurrency;
  if (!parsed || !isDateOnly(date) || !Number.isSafeInteger(amountMinor) || amountMinor <= 0 ||
      typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency) || !merchant || !Array.isArray(candidates)) {
    return { state: 'unavailable', reason: !merchant ? 'exact_merchant_identity_required' : 'exact_masked_payment_reference_amount_currency_and_order_date_required' };
  }

  const matches = exactPurchasePaymentMatches(order, candidates);
  if (matches.length !== 1) return matches.length > 1
    ? { state: 'ambiguous', candidateCount: matches.length }
    : { state: 'none', reason: 'no_unique_exact_owner_confirmed_posted_purchase' };

  const match = matches[0];
  return {
    state: 'unique_exact_match',
    ledgerEntryRef: match.ledgerEntryRef,
    amountMinor,
    currency,
    date,
    matchBasis: 'exact_merchant_card_suffix_amount_currency_and_order_date',
  };
}

function exactMerchantKey(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('en-US');
  return normalized.length > 0 && normalized.length <= 160 ? normalized : null;
}
