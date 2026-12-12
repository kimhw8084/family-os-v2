import test from 'node:test';
import assert from 'node:assert/strict';
import { discoverIssuerCardAccounts } from '../../packages/modules/wallet/issuer-card-discovery.mjs';
import { CARD_CATALOG_SNAPSHOT, matchCardCatalogAccountName } from '../../packages/modules/wallet/card-catalog.mjs';

const ACCOUNT_A = 'a'.repeat(64);
const ACCOUNT_B = 'b'.repeat(64);
const ACCOUNT_C = 'c'.repeat(64);
const ACCOUNT_REVOKED = 'd'.repeat(64);
const ACCOUNT_D = 'e'.repeat(64);

function observation({ ref, account, name, observedAt, type = 'credit', authorized = true, state = 'active' }) {
  return {
    observationRef: ref, issuerAccountRef: account, accountName: name, accountMask: '1234',
    accountType: type, sourceAuthorized: authorized, state, observedAt, sourceLabel: 'Synthetic source',
  };
}

test('W1-CARD-DISCOVERY-HISTORY-01: product proposals require agreement across all saved account-name observations', () => {
  const rows = [
    observation({ ref: 'one', account: ACCOUNT_A, name: 'Chase Sapphire Preferred', observedAt: '2026-12-01T00:00:00.000Z' }),
    observation({ ref: 'two', account: ACCOUNT_A, name: 'Chase Sapphire Preferred', observedAt: '2026-12-02T00:00:00.000Z' }),
    observation({ ref: 'three', account: ACCOUNT_B, name: 'Business Platinum Card', observedAt: '2026-12-03T00:00:00.000Z' }),
    observation({ ref: 'four', account: ACCOUNT_B, name: 'Platinum Card', observedAt: '2026-12-04T00:00:00.000Z' }),
    observation({ ref: 'five', account: ACCOUNT_C, name: 'Chase Credit Card', observedAt: '2026-12-05T00:00:00.000Z' }),
    observation({ ref: 'six', account: ACCOUNT_REVOKED, name: 'Chase Sapphire Reserve', observedAt: '2026-12-06T00:00:00.000Z', authorized: false }),
    observation({ ref: 'seven', account: 'f'.repeat(64), name: 'Synthetic Checking', observedAt: '2026-12-07T00:00:00.000Z', type: 'depository' }),
    observation({ ref: 'eight', account: ACCOUNT_D, name: 'Chase Sapphire Preferred', observedAt: '2026-12-06T00:00:00.000Z' }),
    observation({ ref: 'nine', account: ACCOUNT_D, name: 'Chase Credit Card', observedAt: '2026-12-07T00:00:00.000Z' }),
  ];
  const result = discoverIssuerCardAccounts(rows, { matchName: matchCardCatalogAccountName });

  assert.equal(result.totalAccountCount, 4);
  assert.equal(result.moreAccounts, false);
  const exact = result.accounts.find((account) => account.issuerAccountRef === ACCOUNT_A);
  assert.equal(exact.status, 'candidate');
  assert.equal(exact.product.id, 'us-chase-sapphire-preferred');
  assert.equal(exact.observationRef, 'two');
  assert.equal(exact.observationCount, 2);
  const conflict = result.accounts.find((account) => account.issuerAccountRef === ACCOUNT_B);
  assert.equal(conflict.status, 'ambiguous');
  assert.equal(conflict.product, null);
  const issuerOnly = result.accounts.find((account) => account.issuerAccountRef === ACCOUNT_C);
  assert.equal(issuerOnly.status, 'issuer_only');
  const corroborated = result.accounts.find((account) => account.issuerAccountRef === ACCOUNT_D);
  assert.equal(corroborated.status, 'candidate', 'issuer-only history from the same issuer does not conflict with one exact product label');
  assert.equal(corroborated.product.id, 'us-chase-sapphire-preferred');
  assert.equal(corroborated.observationRef, 'eight', 'the product proposal cites the precise product-name observation, not the later issuer-only label');
  assert.equal(corroborated.accountName, 'Chase Sapphire Preferred');
  assert.equal(corroborated.observationCount, 2);
  assert.deepEqual(corroborated.observedNames, ['Chase Sapphire Preferred', 'Chase Credit Card']);
  assert.equal(result.accounts.some((account) => account.issuerAccountRef === ACCOUNT_REVOKED), false);
});

test('W1-CARD-DISCOVERY-HISTORY-02: more account groups remain visible as explicit pagination state', () => {
  const rows = Array.from({ length: 3 }, (_, index) => observation({
    ref: `row-${index}`, account: `${index + 1}`.repeat(64), name: 'Chase Sapphire Preferred',
    observedAt: `2026-12-0${index + 1}T00:00:00.000Z`,
  }));
  const result = discoverIssuerCardAccounts(rows, { limit: 2, matchName: matchCardCatalogAccountName });
  assert.equal(result.totalAccountCount, 3);
  assert.equal(result.accounts.length, 2);
  assert.equal(result.moreAccounts, true);
  assert.equal(result.offset, 0);
  assert.equal(result.nextOffset, 2);
  const lastPage = discoverIssuerCardAccounts(rows, { limit: 2, offset: result.nextOffset, matchName: matchCardCatalogAccountName });
  assert.equal(lastPage.accounts.length, 1);
  assert.equal(lastPage.offset, 2);
  assert.equal(lastPage.nextOffset, null);
  assert.equal(lastPage.moreAccounts, false);
});

test('A1-CARD-DISCOVERY-HIGH-VOLUME-01: the worker can inspect every authorized historical account group beyond the old 100-account cap', () => {
  const rows = Array.from({ length: 137 }, (_, index) => observation({
    ref: `high-volume-${index}`, account: (index + 1).toString(16).padStart(64, '0'),
    name: 'Chase Sapphire Preferred', observedAt: `2026-12-${String((index % 28) + 1).padStart(2, '0')}T00:00:00.000Z`,
  }));
  const result = discoverIssuerCardAccounts(rows, { limit: 25_000, matchName: matchCardCatalogAccountName });
  assert.equal(result.accounts.length, 137);
  assert.equal(result.totalAccountCount, 137);
  assert.equal(result.moreAccounts, false);
  assert.equal(result.nextOffset, null);
});

test('W1-CARD-DISCOVERY-IDENTITY-01: exact catalog labels never lose issuer identity or resolve to another product', () => {
  const wrong = [];
  for (const product of CARD_CATALOG_SNAPSHOT.products) {
    const result = matchCardCatalogAccountName(product.name);
    if (result.status === 'candidate' && result.product.id !== product.id) {
      wrong.push({ input: product.name, expected: product.id, matched: result.product.id });
    }
  }
  assert.deepEqual(wrong, [], 'a card-network name in the account label must not be stripped as a different issuer');

  const macysAmex = matchCardCatalogAccountName("Macy's American Express Card");
  assert.equal(macysAmex.status, 'candidate');
  assert.equal(macysAmex.product.id, 'us-citi-macys-american-express');
  const macysStoreCard = matchCardCatalogAccountName("Macy's Credit Card");
  assert.equal(macysStoreCard.status, 'candidate');
  assert.equal(macysStoreCard.product.id, 'us-citi-macys-credit-card');

  const numberedProduct = matchCardCatalogAccountName('Shop Your Way 5321 Visa Credit Card');
  assert.equal(numberedProduct.status, 'candidate', 'a four-digit product identifier in the middle of the label is not a card mask');
  assert.equal(numberedProduct.product.id, 'us-shop-your-way-5321-visa');
  const maskedProduct = matchCardCatalogAccountName('Chase Sapphire Preferred 1234');
  assert.equal(maskedProduct.status, 'candidate');
  assert.equal(maskedProduct.product.id, 'us-chase-sapphire-preferred');
  const shortExactProduct = matchCardCatalogAccountName('Bilt Card');
  assert.equal(shortExactProduct.status, 'candidate', 'an exact unique catalog product label is sufficient even when its non-issuer core is short');
  assert.equal(shortExactProduct.product.id, 'us-wells-fargo-bilt');
  assert.equal(matchCardCatalogAccountName('American Express Business Platinum Card').product?.id, 'us-amex-business-platinum');
  assert.equal(matchCardCatalogAccountName('Wells Fargo Business Platinum Credit Card').product?.id, 'us-wells-fargo-business-platinum');
});
