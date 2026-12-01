import assert from 'node:assert/strict';
import test from 'node:test';
import { allNavGroups, navGroups, navItemForPath, pathTitle } from '../../apps/web/components/navigation.ts';
import { screenForPath } from '../../apps/web/components/screen-registry.ts';

const visiblePaths = new Set(navGroups.flatMap((group) => group.items.map((item) => item.href)));
const fullPaths = new Set(allNavGroups.flatMap((group) => group.items.map((item) => item.href)));

test('R1 family navigation contains daily paths while deferred routes remain in the full screen registry', () => {
  for (const path of [
    '/', '/actions', '/calendar', '/inbox', '/wallet', '/wallet/bonuses', '/wallet/benefits',
    '/wallet/eligibility', '/wallet/renewals', '/wallet/rewards', '/wallet/payments',
    '/wallet/transactions', '/wallet/roadmap', '/wallet/expirations', '/wallet/closure',
    '/orders', '/decisions', '/returns', '/returns/trips', '/refunds', '/exceptions', '/integrations', '/household', '/settings',
  ]) assert.ok(visiblePaths.has(path), `${path} should be reachable in R1 navigation`);
  assert.ok(fullPaths.has('/search'));
  assert.ok(fullPaths.has('/wallet/concierge'));
  assert.ok(fullPaths.has('/purchases/analytics'));
  assert.ok(screenForPath('/wallet/concierge'));
  assert.ok(screenForPath('/purchases/analytics'));
});

test('R2/R3-only entry points and the unqualified global search affordance are hidden from R1 navigation', () => {
  for (const path of [
    '/search', '/purchases/history', '/purchases/analytics', '/wallet/offers', '/wallet/gift-wallet',
    '/wallet/subscriptions', '/wallet/claims', '/wallet/bank-bonuses', '/wallet/offer-history', '/wallet/concierge',
  ]) assert.ok(!visiblePaths.has(path), `${path} must stay out of R1 navigation`);
});

test('deferred routes retain accurate screen titles for the original route contracts', () => {
  assert.equal(navItemForPath('/wallet/concierge')?.label, 'Concierge');
  assert.equal(pathTitle('/wallet/concierge'), 'Concierge');
  assert.equal(navItemForPath('/search')?.label, 'Search');
  assert.equal(pathTitle('/search'), 'Search');
});
