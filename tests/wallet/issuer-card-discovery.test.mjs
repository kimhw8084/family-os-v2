import test from 'node:test';
import assert from 'node:assert/strict';
import { discoverIssuerCardAccounts } from '../../packages/modules/wallet/issuer-card-discovery.mjs';
import { matchCardCatalogAccountName } from '../../packages/modules/wallet/card-catalog.mjs';

const ACCOUNT_A = 'a'.repeat(64);
const ACCOUNT_B = 'b'.repeat(64);
const ACCOUNT_C = 'c'.repeat(64);
const ACCOUNT_REVOKED = 'd'.repeat(64);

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
    observation({ ref: 'seven', account: 'e'.repeat(64), name: 'Synthetic Checking', observedAt: '2026-12-07T00:00:00.000Z', type: 'depository' }),
  ];
  const result = discoverIssuerCardAccounts(rows, { matchName: matchCardCatalogAccountName });

  assert.equal(result.totalAccountCount, 3);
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
});
