const LAST_FOUR = /^(\S.*?)\s+(?:•{4}|\*{4})\s*(\d{4})$/u;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isDateOnly(value) {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false;
  const timestamp = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

/** Suggest one owner-visible payment link only from exact source fields and a unique qualified posted Wallet purchase. */
export function suggestExactPurchasePayment(order, candidates) {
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

  const lastFour = parsed[2];
  const alreadyAllocated = new Set(Array.isArray(order.allocations)
    ? order.allocations.map((allocation) => allocation?.ledgerEntryRef).filter((ref) => typeof ref === 'string')
    : []);
  const matches = candidates.filter((candidate) => candidate &&
    exactMerchantKey(candidate.merchantName) === merchant &&
    candidate.lastFour === lastFour && candidate.amountMinor === amountMinor && candidate.currency === currency &&
    isDateOnly(candidate.date) && candidate.date === date && typeof candidate.ledgerEntryRef === 'string' && candidate.ledgerEntryRef.length > 0 &&
    !alreadyAllocated.has(candidate.ledgerEntryRef));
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
