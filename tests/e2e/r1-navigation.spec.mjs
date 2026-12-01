import { expect, test } from '@playwright/test';
import { activateControl } from '../helpers/activate-control.ts';

const r1Paths = [
  '/', '/actions', '/calendar', '/inbox', '/wallet', '/wallet/bonuses', '/wallet/benefits',
  '/wallet/eligibility', '/wallet/renewals', '/wallet/rewards', '/wallet/payments',
  '/wallet/transactions', '/wallet/roadmap', '/wallet/analytics', '/wallet/today',
  '/wallet/expirations', '/wallet/closure', '/wallet/losses', '/orders', '/decisions',
  '/returns', '/returns/trips', '/refunds', '/exceptions', '/integrations', '/household', '/settings',
];

const deferredPaths = [
  '/search', '/purchases/history', '/purchases/analytics', '/wallet/offers', '/wallet/gift-wallet',
  '/wallet/subscriptions', '/wallet/claims', '/wallet/bank-bonuses', '/wallet/offer-history', '/wallet/concierge',
];

test('T-R1-NAV-01: family navigation hides deferred release surfaces while retaining daily workflows', async ({ page }, testInfo) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#main-content')).toHaveAttribute('data-app-hydrated', 'true');

  let navigation;
  if (testInfo.project.name.endsWith('mobile')) {
    const more = page.getByRole('button', { name: 'More' });
    await activateControl(page, more, testInfo.project.name);
    navigation = page.getByRole('dialog', { name: 'More navigation' });
    await expect(navigation).toBeVisible();
  } else {
    navigation = page.getByRole('complementary', { name: 'Main navigation' });
    await expect(navigation).toBeVisible();
  }

  for (const href of r1Paths) {
    if (href === '/') continue; // The Home brand is the visible root route on desktop.
    await expect(navigation.locator(`a[href="${href}"]`), `${href} remains available in the R1 navigation`).toHaveCount(1);
  }
  for (const href of deferredPaths) {
    await expect(navigation.locator(`a[href="${href}"]`), `${href} is not exposed before its release`).toHaveCount(0);
  }
  await expect(page.getByRole('searchbox', { name: 'Search Family OS' })).toHaveCount(0);
  await page.screenshot({ path: `evidence/screens/r1-navigation-${testInfo.project.name}.png` });
});
