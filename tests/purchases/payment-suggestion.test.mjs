import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { exactPurchasePaymentMatches, suggestExactPurchasePayment } from '../../packages/modules/purchases/payment-suggestion.mjs';

const order = {
  paymentReference: { value: 'Visa •••• 1234', status: 'unverified' },
  orderDate: { value: '2026-11-20', status: 'unverified' },
  merchant: { value: 'Amazon.com', status: 'unverified' },
  orderTotalMinor: 3000,
  orderCurrency: 'USD',
};
const candidate = (overrides = {}) => ({
  ledgerEntryRef: 'posted-purchase-1', lastFour: '1234', amountMinor: 3000,
  currency: 'USD', date: '2026-11-20', merchantName: 'AMAZON.COM', ...overrides,
});

test('T-PR-PAYMENT-SUGGESTION-01: exact masked suffix, posted amount, currency and order date prefill one candidate', () => {
  assert.deepEqual(suggestExactPurchasePayment(order, [candidate()]), {
    state: 'unique_exact_match', ledgerEntryRef: 'posted-purchase-1', amountMinor: 3000,
    currency: 'USD', date: '2026-11-20',
    matchBasis: 'exact_merchant_card_suffix_amount_currency_and_order_date',
  });
});

test('T-PR-PAYMENT-SUGGESTION-02: ties and any missing or conflicting source fact never select a candidate', () => {
  assert.deepEqual(suggestExactPurchasePayment(order, [candidate(), candidate({ ledgerEntryRef: 'posted-purchase-2' })]), {
    state: 'ambiguous', candidateCount: 2,
  });
  for (const mismatch of [
    { merchantName: 'OTHER MERCHANT' }, { lastFour: '9999' }, { amountMinor: 3001 }, { currency: 'CAD' }, { date: '2026-11-21' }, { date: '2026-02-31' },
  ]) assert.equal(suggestExactPurchasePayment(order, [candidate(mismatch)]).state, 'none');
  for (const incomplete of [
    { paymentReference: { value: null, status: 'unknown' } },
    { paymentReference: { value: 'Visa 1111', status: 'unverified' } },
    { merchant: { value: null, status: 'unknown' } },
    { orderDate: { value: null, status: 'unknown' } },
    { orderDate: { value: '2026-02-31', status: 'unverified' } },
    { orderTotalMinor: null },
  ]) assert.equal(suggestExactPurchasePayment({ ...order, ...incomplete }, [candidate()]).state, 'unavailable');
});

test('T-PR-PAYMENT-SUGGESTION-03: an existing allocation requires manual reconciliation', () => {
  const linkedOrder = { ...order, allocations: [{ ledgerEntryRef: 'posted-purchase-1' }] };
  assert.deepEqual(suggestExactPurchasePayment(linkedOrder, [candidate()]), {
    state: 'unavailable', reason: 'existing_allocations_require_manual_reconciliation',
  });
});

test('T-PR-PAYMENT-SUGGESTION-04: independent payment fixtures have exact unique-match coverage without false suggestions', async () => {
  const fixtures = JSON.parse(await readFile(new URL('../fixtures/amazon-payment-match-evaluation-v1.json', import.meta.url), 'utf8'));
  assert.equal(fixtures.dataClass, 'synthetic');
  assert.equal(fixtures.cases.length, 12);
  const counts = { expectedUnique: 0, actualUnique: 0, exactUnique: 0, falseSuggestions: 0, ambiguous: 0, none: 0, unavailable: 0 };
  for (const fixture of fixtures.cases) {
    const actual = suggestExactPurchasePayment(fixture.order, fixture.candidates);
    assert.equal(actual.state, fixture.expected.state, fixture.id);
    if (fixture.expected.state === 'unique_exact_match') {
      counts.expectedUnique += 1;
      counts.actualUnique += 1;
      if (actual.ledgerEntryRef === fixture.expected.ledgerEntryRef) counts.exactUnique += 1;
      else counts.falseSuggestions += 1;
    } else {
      counts[fixture.expected.state] += 1;
      if (actual.state === 'unique_exact_match') counts.falseSuggestions += 1;
    }
    if (actual.state === 'unique_exact_match' && fixture.expected.state !== 'unique_exact_match') counts.falseSuggestions += 1;
  }
  assert.deepEqual(counts, { expectedUnique: 2, actualUnique: 2, exactUnique: 2, falseSuggestions: 0, ambiguous: 1, none: 5, unavailable: 4 });
});

test('T-PR-PAYMENT-SUGGESTION-05: merchant identity is checked in the matcher and missing transaction merchant data cannot match', () => {
  assert.equal(suggestExactPurchasePayment(order, [candidate({ merchantName: 'Amazon Marketplace' })]).state, 'none');
  assert.equal(suggestExactPurchasePayment(order, [candidate({ merchantName: null })]).state, 'none');
  assert.deepEqual(exactPurchasePaymentMatches(order, [candidate({ merchantName: 'Amazon Marketplace' })]), [],
    'the exported exact-candidate matcher includes normalized merchant identity in its own match key');
  assert.deepEqual(exactPurchasePaymentMatches({ ...order, merchant: { value: null, status: 'unknown' } }, [candidate()]), [],
    'a transaction merchant cannot be inferred from a matching amount, card suffix, and date');
  assert.equal(suggestExactPurchasePayment({ ...order, merchant: { value: ' Amazon.com ', status: 'confirmed' } }, [candidate()]).state, 'unique_exact_match');
});

test('T-PR-PAYMENT-SUGGESTION-06: a partial existing allocation blocks a full-order exact match', () => {
  const partiallyAllocatedOrder = {
    ...order,
    allocations: [{ ledgerEntryRef: 'posted-purchase-partial', amountMinor: 1200, currency: 'USD' }],
  };
  assert.deepEqual(exactPurchasePaymentMatches(partiallyAllocatedOrder, [candidate()]), [],
    'the exact matcher must not suggest allocating a second full-order amount');
  assert.deepEqual(suggestExactPurchasePayment(partiallyAllocatedOrder, [candidate()]), {
    state: 'unavailable', reason: 'existing_allocations_require_manual_reconciliation',
  });
});
