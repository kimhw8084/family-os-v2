import { expect, test } from '@playwright/test';
import { activateControl } from '../helpers/activate-control.ts';

const r0Paths = [
  '/', '/actions', '/calendar', '/inbox', '/wallet', '/wallet/bonuses', '/wallet/benefits',
  '/wallet/payments', '/wallet/transactions', '/wallet/renewals', '/wallet/expirations', '/wallet/closure', '/orders', '/decisions',
  '/returns', '/returns/trips', '/refunds', '/exceptions', '/integrations', '/household', '/settings',
];

const deferredPaths = [
  '/search', '/purchases/history', '/purchases/analytics', '/wallet/eligibility', '/wallet/rewards',
  '/wallet/roadmap', '/wallet/analytics', '/wallet/offers', '/wallet/gift-wallet', '/wallet/subscriptions',
  '/wallet/claims', '/wallet/bank-bonuses', '/wallet/offer-history', '/wallet/concierge',
];

test('T-R0-NAV-01: family navigation exposes core household workflows and hides deferred surfaces', async ({ page }, testInfo) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#main-content')).toHaveAttribute('data-app-hydrated', 'true');

  let navigation;
  if (testInfo.project.name.endsWith('mobile')) {
    const more = page.getByRole('button', { name: 'More' });
    await activateControl(page, more, testInfo.project.name);
    navigation = page.getByRole('dialog', { name: 'More navigation' });
    await expect(navigation).toBeVisible();
    await page.screenshot({ path: `evidence/screens/r0-navigation-menu-${testInfo.project.name}.png` });
  } else {
    navigation = page.getByRole('complementary', { name: 'Main navigation' });
    await expect(navigation).toBeVisible();
  }

  for (const href of r0Paths) {
    if (href === '/') continue; // The Home brand is the visible root route on desktop.
    await expect(navigation.locator(`a[href="${href}"]`), `${href} remains available in R0 navigation`).toHaveCount(1);
  }
  for (const href of deferredPaths) {
    await expect(navigation.locator(`a[href="${href}"]`), `${href} is not exposed before its release`).toHaveCount(0);
  }
  await expect(page.getByRole('searchbox', { name: 'Search Family OS' })).toHaveCount(0);
  if (testInfo.project.name.endsWith('mobile')) {
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'More navigation' })).toHaveCount(0);
  }
  const inventory = page.getByRole('region', { name: 'Card inventory' });
  await expect(inventory.getByText('No card accounts are visible yet.')).toBeVisible();
  await expect(inventory.getByText('Loading visible accounts…')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Refresh overview' })).toBeEnabled();
  await page.screenshot({ path: `evidence/screens/r0-navigation-${testInfo.project.name}.png` });
});
