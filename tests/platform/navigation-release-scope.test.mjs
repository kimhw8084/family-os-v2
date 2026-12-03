import assert from 'node:assert/strict';
import test from 'node:test';
import { allNavGroups, navGroups, navGroupsForRelease, navItemForPath, pathTitle } from '../../apps/web/components/navigation.ts';
import { screenForPath } from '../../apps/web/components/screen-registry.ts';

const visiblePaths = new Set(navGroups.flatMap((group) => group.items.map((item) => item.href)));
const fullPaths = new Set(allNavGroups.flatMap((group) => group.items.map((item) => item.href)));

test('R0 family navigation exposes only the household workflows qualified for controlled use', () => {
  for (const path of [
    '/', '/actions', '/calendar', '/inbox', '/wallet', '/wallet/bonuses', '/wallet/benefits',
    '/wallet/renewals', '/wallet/payments', '/wallet/transactions', '/wallet/expirations', '/wallet/closure',
    '/orders', '/decisions', '/returns', '/returns/trips', '/refunds', '/exceptions', '/integrations', '/household', '/settings',
  ]) assert.ok(visiblePaths.has(path), `${path} should be reachable in R0 navigation`);
  for (const path of ['/wallet/eligibility', '/wallet/rewards', '/wallet/roadmap', '/wallet/analytics', '/purchases/analytics', '/search']) {
    assert.ok(!visiblePaths.has(path), `${path} must stay hidden until its release is qualified`);
  }
});

test('R1 navigation scope remains available for later release qualification', () => {
  const r1Paths = new Set(navGroupsForRelease('R1').flatMap((group) => group.items.map((item) => item.href)));
  for (const path of ['/wallet/eligibility', '/wallet/rewards', '/wallet/roadmap', '/wallet/analytics']) {
    assert.ok(r1Paths.has(path), `${path} remains in the deferred R1 scope`);
  }
  assert.ok(fullPaths.has('/search'));
  assert.ok(fullPaths.has('/wallet/concierge'));
  assert.ok(fullPaths.has('/purchases/analytics'));
  assert.ok(screenForPath('/wallet/concierge'));
  assert.ok(screenForPath('/purchases/analytics'));
});

test('R2/R3-only entry points and unqualified affordances stay hidden from R0 navigation', () => {
  for (const path of [
    '/search', '/purchases/history', '/purchases/analytics', '/wallet/offers', '/wallet/gift-wallet',
    '/wallet/subscriptions', '/wallet/claims', '/wallet/bank-bonuses', '/wallet/offer-history', '/wallet/concierge',
  ]) assert.ok(!visiblePaths.has(path), `${path} must stay out of R0 navigation`);
});

test('deferred routes retain accurate screen titles for the original route contracts', () => {
  assert.equal(navItemForPath('/wallet/concierge')?.label, 'Concierge');
  assert.equal(pathTitle('/wallet/concierge'), 'Concierge');
  assert.equal(navItemForPath('/search')?.label, 'Search');
  assert.equal(pathTitle('/search'), 'Search');
});
