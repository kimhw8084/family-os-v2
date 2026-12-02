import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { activateControl } from '../helpers/activate-control.ts';

test('T-PR002-ORDERS-EMPTY: lead an empty order workspace with automatic intake and keep archive backfill available', async ({ page }, testInfo) => {
  await page.goto('/orders');
  await expect(page.locator('#main-content')).toHaveAttribute('data-app-hydrated', 'true');
  const empty = page.getByTestId('purchase-orders-empty');
  await expect(empty.getByRole('heading', { name: 'No imported orders to review' })).toBeVisible();
  await expect(empty).toContainText('Connect Gmail or Outlook to automatically capture supported Amazon and retailer order, delivery, return and refund messages.');
  await expect(empty.getByRole('link', { name: 'Connect an inbox' })).toHaveAttribute('href', '/integrations');
  await expect(empty.getByRole('link', { name: 'One-time backfill' })).toHaveAttribute('href', '/inbox#archive-backfill');
  await expect(empty).toContainText('Source coverage stays unknown until each inbox period is reconciled; return eligibility needs item-level evidence.');

  if (testInfo.project.name.endsWith('mobile')) {
    await page.setViewportSize({ width: 320, height: 740 });
    const width = await page.evaluate(() => ({ content: document.documentElement.scrollWidth, viewport: window.innerWidth }));
    expect(width.content).toBeLessThanOrEqual(width.viewport + 1);
    for (const action of [empty.getByRole('link', { name: 'Connect an inbox' }), empty.getByRole('link', { name: 'One-time backfill' })]) {
      const bounds = await action.boundingBox();
      expect(bounds?.width ?? 0).toBeGreaterThanOrEqual(44);
      expect(bounds?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  }

  const capture = path.resolve('evidence/implementation/design-refinement', `orders-empty-${testInfo.project.name}.png`);
  await mkdir(path.dirname(capture), { recursive: true });
  await page.screenshot({ path: capture, fullPage: true });

  await activateControl(page, empty.getByRole('link', { name: 'One-time backfill' }), testInfo.project.name);
  await expect(page).toHaveURL(/\/inbox#archive-backfill$/);
  const backfill = page.locator('#archive-backfill');
  await expect(backfill).toBeVisible();
  await activateControl(page, backfill.locator('summary'), testInfo.project.name);
  await expect(page.locator('#order-file')).toBeVisible();

  await page.goto('/orders');
  await activateControl(page, page.getByTestId('purchase-orders-empty').getByRole('link', { name: 'Connect an inbox' }), testInfo.project.name);
  await expect(page).toHaveURL(/\/integrations$/);
  await expect(page.getByRole('heading', { name: 'Sources and coverage' })).toBeVisible();
});

test('T-PR002-ORDERS-ERROR: an unavailable order store is an error state until retry succeeds', async ({ page }, testInfo) => {
  let allowRetry = false;
  await page.route('**/api/v1/purchases/reviews**', async (route) => {
    const url = new URL(route.request().url());
    if (!allowRetry && url.pathname === '/api/v1/purchases/reviews') {
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'synthetic_store_unavailable' }) });
      return;
    }
    await route.continue();
  });

  await page.goto('/orders');
  const loadError = page.locator('#main-content .purchase-orders-load-error');
  await expect(loadError).toContainText('Couldn’t load orders');
  await expect(page.getByTestId('purchase-orders-empty')).toHaveCount(0);
  const capture = path.resolve('evidence/implementation/design-refinement', `orders-error-${testInfo.project.name}.png`);
  await mkdir(path.dirname(capture), { recursive: true });
  await page.screenshot({ path: capture, fullPage: true });

  allowRetry = true;
  await activateControl(page, page.getByRole('button', { name: 'Try again' }), testInfo.project.name);
  await expect(loadError).toHaveCount(0);
  await expect(page.getByTestId('purchase-orders-empty')).toBeVisible();
  await expect(page.getByText('Could not load purchase reviews.', { exact: true })).toHaveCount(0);
});
