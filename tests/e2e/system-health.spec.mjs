import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const origin = process.env.FAMILY_OS_ORIGIN || 'http://127.0.0.1:3100';

test('T-PL100: owner sees the live worker, owner-scoped queue and local capacity, then refreshes status', async ({ page, request, playwright }, testInfo) => {
  await expect.poll(async () => {
    const response = await request.get('/api/v1/admin/system-health');
    if (!response.ok()) return 'unavailable';
    const body = await response.json();
    return body.worker.state;
  }, { timeout: 15_000 }).toBe('healthy');

  await page.goto('/integrations');
  const health = page.getByTestId('system-health');
  await expect(health.getByRole('heading', { name: 'Household automation' })).toBeVisible();
  await expect(health.getByTestId('system-worker-status')).toContainText('Running');
  const sources = health.locator('.system-health-source');
  if (await sources.count()) {
    await expect(sources.first().getByText('Coverage unknown')).toBeVisible();
    await expect(sources.first().locator('dt', { hasText: 'Last success' })).toBeVisible();
  } else {
    await expect(health.getByText('No source is connected.')).toBeVisible();
    await expect(health.getByRole('link', { name: 'Set up automatic Gmail intake' })).toHaveAttribute('href', '/integrations#gmail-connector');
  }
  await expect(health.getByRole('heading', { name: 'Private storage' })).toBeVisible();
  await expect(health.locator('dt', { hasText: 'Host space available' })).toBeVisible();

  await page.getByRole('button', { name: 'Refresh status' }).click();
  await expect(page.getByRole('button', { name: 'Refresh status' })).toBeEnabled();
  await expect(health.getByTestId('system-worker-status')).toContainText('Running');

  if (testInfo.project.name.endsWith('mobile')) {
    await page.setViewportSize({ width: 320, height: 740 });
    const dimensions = await page.evaluate(() => ({ content: document.documentElement.scrollWidth, viewport: innerWidth }));
    expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport + 1);
    const refresh = health.getByRole('button', { name: 'Refresh status' });
    const bounds = await refresh.boundingBox();
    expect(bounds?.height ?? 0).toBeGreaterThanOrEqual(44);
    const heartbeat = health.locator('.system-health-worker-facts dd').first();
    const heartbeatHeight = await heartbeat.evaluate((element) => ({
      height: element.getBoundingClientRect().height,
      lineHeight: Number.parseFloat(getComputedStyle(element).lineHeight),
    }));
    expect(heartbeatHeight.height).toBeLessThanOrEqual(heartbeatHeight.lineHeight * 1.4);
    const capacity = health.locator('dt', { hasText: 'Host space available' });
    await capacity.scrollIntoViewIfNeeded();
    const capacityBounds = await capacity.boundingBox();
    const mobileNavBounds = await page.locator('.mobile-nav').boundingBox();
    expect(capacityBounds?.y ?? -1).toBeGreaterThanOrEqual(0);
    expect((capacityBounds?.y ?? Number.POSITIVE_INFINITY) + (capacityBounds?.height ?? 0)).toBeLessThan(mobileNavBounds?.y ?? 0);
  }

  const capture = path.resolve('evidence/implementation/platform/system-health', `system-health-${testInfo.project.name}.png`);
  await mkdir(path.dirname(capture), { recursive: true });
  await health.screenshot({ path: capture, animations: 'disabled' });

  const anonymousClient = await playwright.request.newContext({ baseURL: origin, storageState: { cookies: [], origins: [] } });
  try {
    const anonymousResponse = await anonymousClient.get('/api/v1/admin/system-health');
    expect(anonymousResponse.status()).toBe(401);
  } finally { await anonymousClient.dispose(); }

  const memberClient = await playwright.request.newContext({ baseURL: origin });
  try {
    const email = `share-${testInfo.project.name}@familyos.test`;
    const signIn = await memberClient.post('/api/auth/sign-in/email', {
      headers: { origin, 'content-type': 'application/json' },
      data: { email, password: 'Synthetic-Share-Target-Password-001!' },
    });
    expect(signIn.status()).toBe(200);
    const privateHealth = await memberClient.get('/api/v1/admin/system-health');
    expect(privateHealth.status()).toBe(404);
    expect(await privateHealth.json()).toEqual({ error: 'not_found' });
  } finally { await memberClient.dispose(); }
});
