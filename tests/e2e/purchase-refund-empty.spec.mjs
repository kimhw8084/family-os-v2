import { expect, test } from '@playwright/test';
import { activateControl } from '../helpers/activate-control.ts';

test('PR126: empty refund workflow shows the exact next step instead of a blocked form', async ({ page }, testInfo) => {
  await page.goto('/refunds');
  const expected = page.locator('#record-expected-refund');
  await expect(expected.getByText('No return case yet.')).toBeVisible();
  await expect(page.getByText('Source coverage: Owner reports only. Refund and return feeds are not connected; imported evidence stays owner-scoped.')).toBeVisible();
  await expect(expected.getByRole('link', { name: 'Review orders' })).toHaveAttribute('href', '/orders');
  await expect(expected).toContainText('Choose an exact order item and confirm its return before recording a refund.');
  await expect(expected.locator('form')).toHaveCount(0);
  await expect(page.locator('#report-refund-event')).toHaveCount(0);
  await expect(page.locator('#confirm-refund-allocation')).toHaveCount(0);

  const dimensions = await page.evaluate(() => ({ document: document.documentElement.scrollWidth, viewport: window.innerWidth }));
  expect(dimensions.document).toBeLessThanOrEqual(dimensions.viewport + 1);
  if (testInfo.project.name.endsWith('mobile')) {
    const mobileNav = page.getByRole('navigation', { name: 'Mobile navigation' });
    await expect(mobileNav).toBeVisible();
    const overlap = await page.evaluate(() => {
      const action = document.querySelector('#record-expected-refund a[href="/orders"]')?.getBoundingClientRect();
      const navigation = document.querySelector('.mobile-nav')?.getBoundingClientRect();
      return action && navigation ? action.bottom > navigation.top : true;
    });
    expect(overlap).toBe(false);
  }
  await page.screenshot({ path: `evidence/screens/refund-prerequisite-${testInfo.project.name}.png` });
  await expect(page).toHaveScreenshot('refund-prerequisite-empty.png', { animations: 'disabled', caret: 'hide' });
  await activateControl(page, expected.getByRole('link', { name: 'Review orders' }), testInfo.project.name);
  await expect(page).toHaveURL(/\/orders$/);
  await expect(page.getByRole('heading', { name: 'Orders', exact: true })).toBeVisible();
});
