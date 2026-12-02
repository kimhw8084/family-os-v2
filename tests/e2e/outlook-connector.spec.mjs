import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const origin = process.env.FAMILY_OS_ORIGIN || 'http://127.0.0.1:3100';
const disclosureVersion = 'microsoft-graph-mail-read-v2';
const renderingMode = process.env.FAMILY_OS_E2E_USE_PRODUCTION === '1' ? 'production' : 'development';

test('T-PL093-OUTLOOK-E2E-01: Outlook consent is clear, private and disabled until the owner configures OAuth', async ({ page, request, playwright }, testInfo) => {
  const statusResponse = await request.get('/api/v1/connectors/microsoft-graph');
  expect(statusResponse.status()).toBe(200);
  const status = await statusResponse.json();
  expect(status).toMatchObject({
    configured: false,
    disclosureVersion: 'microsoft-graph-mail-read-v2',
    requestedScope: 'Mail.Read',
    coverage: 'unknown',
  });
  expect(status.connectors.every((source) => source.status === 'revoked' && source.amazonAccountMapping?.state !== 'active'))
    .toBe(true, 'the owner may retain revoked source history, but no source can remain connected or mapped');

  const anonymous = await playwright.request.newContext({ baseURL: origin, storageState: { cookies: [], origins: [] } });
  try {
    expect((await anonymous.get('/api/v1/connectors/microsoft-graph')).status()).toBe(401);
    expect((await anonymous.post('/api/v1/connectors/microsoft-graph', {
      headers: { origin, 'content-type': 'application/json' },
      data: { confirmed: true, disclosureVersion, senderRules: ['amazon.com'], automaticPurchaseReviews: true },
    })).status()).toBe(401);
  } finally { await anonymous.dispose(); }

  expect((await request.post('/api/v1/connectors/microsoft-graph', {
    headers: { origin: 'https://attacker.example', 'content-type': 'application/json' },
    data: { confirmed: true, disclosureVersion, senderRules: ['amazon.com'], automaticPurchaseReviews: true },
  })).status()).toBe(403);
  const notConfigured = await request.post('/api/v1/connectors/microsoft-graph', {
    headers: { origin, 'content-type': 'application/json' },
    data: { confirmed: true, disclosureVersion, senderRules: ['amazon.com'], automaticPurchaseReviews: true },
  });
  expect(notConfigured.status()).toBe(503);
  expect(await notConfigured.json()).toEqual({ error: 'microsoft_oauth_not_configured' });

  const externalRequests = [];
  page.on('request', (entry) => {
    if (entry.url().startsWith('https://login.microsoftonline.com/') || entry.url().startsWith('https://graph.microsoft.com/')) externalRequests.push(entry.url());
  });
  // The Gmail intake panel sits above Outlook on the shared Integrations
  // route. Wait for both owner-private queries before scrolling to consent;
  // otherwise late Gmail content changes the Outlook section's page position.
  const gmailStatusLoaded = page.waitForResponse((response) =>
    response.url().includes('/api/v1/connectors/google-gmail') && !response.url().includes('/imports') && response.status() === 200);
  const gmailImportsLoaded = page.waitForResponse((response) =>
    response.url().includes('/api/v1/connectors/google-gmail/imports') && response.status() === 200);
  await page.goto('/integrations');
  await Promise.all([gmailStatusLoaded, gmailImportsLoaded]);
  const connector = page.getByTestId('outlook-connector');
  const setup = connector.getByTestId('outlook-setup');
  await expect(connector.getByRole('heading', { name: 'Outlook Inbox' })).toBeVisible();
  await expect(connector.getByText('Mail.Read', { exact: true })).toBeVisible();
  await expect(connector.getByText(/Microsoft grants read access to the mailbox/)).toBeVisible();
  await expect(connector.getByText(/inspects sender and time metadata across Inbox to filter/)).toBeVisible();
  await expect(connector.getByText(/Inbox-only polling can miss archived, deleted, or older orders/)).toBeVisible();
  await expect(connector.getByText('OAuth is not configured on this installation.')).toBeVisible();
  await mkdir('evidence/screens', { recursive: true });
  const isMobile = testInfo.project.name.endsWith('mobile');
  const defaultCapture = path.resolve('evidence/screens', `outlook-connector-default-${testInfo.project.name}.png`);
  const captureDesktopSetup = async (name) => {
    await setup.evaluate((element) => {
      const top = Math.round(element.getBoundingClientRect().top + window.scrollY - 96);
      window.scrollTo({ top: Math.max(0, top), behavior: 'instant' });
    });
    const bounds = await setup.boundingBox();
    expect(bounds).not.toBeNull();
    const x = Math.max(0, Math.floor(bounds.x));
    const width = Math.min(page.viewportSize().width - x, Math.ceil(bounds.x + bounds.width) - x);
    await expect(page).toHaveScreenshot(name, {
      animations: 'disabled', caret: 'hide', scale: 'css', maxDiffPixels: 3700,
      clip: { x, y: 96, width, height: 480 },
    });
  };
  if (isMobile) {
    const heading = connector.getByRole('heading', { name: 'Outlook Inbox' });
    await heading.evaluate((element) => element.scrollIntoView({ block: 'start', behavior: 'instant' }));
    const topbar = await page.locator('.topbar').boundingBox();
    const headingBox = await heading.boundingBox();
    expect(headingBox?.y).toBeGreaterThanOrEqual((topbar?.y ?? 0) + (topbar?.height ?? 0));
    await expect(setup).toHaveScreenshot(`outlook-connector-default-${renderingMode}.png`, { animations: 'disabled', caret: 'hide', scale: 'css', maxDiffPixels: 3700 });
    await page.screenshot({ path: defaultCapture, fullPage: false, animations: 'disabled' });
  } else {
    await captureDesktopSetup(`outlook-connector-default-${renderingMode}.png`);
    await connector.screenshot({ path: defaultCapture, animations: 'disabled' });
  }
  const senderRule = connector.getByLabel('Allowed sender domains or email addresses');
  await expect(senderRule).toHaveValue('');
  const rules = connector.getByRole('list', { name: 'Allowed sender rules' });
  await expect(rules.locator('li')).toHaveCount(0);
  await expect(connector.getByText('Add a verified sender rule before connecting.')).toBeVisible();
  await senderRule.fill('amazon.de');
  await connector.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(rules.locator('li')).toHaveCount(1);
  await expect(rules.getByText('amazon.de', { exact: true })).toBeVisible();
  await connector.getByRole('button', { name: 'Remove amazon.de' }).click();
  await expect(rules.locator('li')).toHaveCount(0);
  await senderRule.fill('amazon.com');
  await connector.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(rules.locator('li')).toHaveCount(1);
  const automatic = connector.getByRole('checkbox', { name: /Create purchase reviews automatically/ });
  await expect(automatic).not.toBeChecked();
  const events = connector.getByRole('checkbox', { name: /Retain lifecycle email evidence automatically/ });
  await expect(events).not.toBeChecked();
  await events.check();
  await expect(events).toBeChecked();
  await events.uncheck();
  await expect(events).not.toBeChecked();
  const connect = connector.getByRole('button', { name: 'Connect Outlook' });
  await expect(connect).toBeDisabled();
  expect(externalRequests).toEqual([]);

  const width = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, viewport: window.innerWidth }));
  expect(width.page).toBeLessThanOrEqual(width.viewport + 1);
  const connectorFooter = connector.locator('footer');
  await expect(connectorFooter).toContainText(/Disconnect clears local tokens/);
  const footerWidth = await connectorFooter.evaluate((element) => ({ content: element.clientWidth, scroll: element.scrollWidth }));
  expect(footerWidth.scroll).toBeLessThanOrEqual(footerWidth.content + 1);
  if (testInfo.project.name.endsWith('mobile')) {
    const consentLabel = automatic.locator('xpath=..');
    expect(await consentLabel.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    expect(await events.locator('xpath=..').evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    expect(await events.locator('xpath=..').evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    expect(await connector.getByRole('button', { name: 'Add', exact: true }).evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  }
  const capture = path.resolve('evidence/screens', `outlook-connector-edited-${testInfo.project.name}.png`);
  if (isMobile) {
    const consentLabel = automatic.locator('xpath=..');
    await consentLabel.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const consentBox = await consentLabel.boundingBox();
    const topbar = await page.locator('.topbar').boundingBox();
    const mobileNav = await page.locator('.mobile-nav').boundingBox();
    expect(consentBox?.y).toBeGreaterThanOrEqual((topbar?.y ?? 0) + (topbar?.height ?? 0));
    expect((consentBox?.y ?? 0) + (consentBox?.height ?? 0)).toBeLessThanOrEqual(mobileNav?.y ?? Number.POSITIVE_INFINITY);
    await captureDesktopSetup(`outlook-connector-edited-${renderingMode}.png`);
    await page.screenshot({ path: capture, fullPage: false, animations: 'disabled' });
  } else {
    await expect(setup).toHaveScreenshot(`outlook-connector-edited-${renderingMode}.png`, { animations: 'disabled', caret: 'hide', scale: 'css', maxDiffPixels: 3700 });
    await connector.screenshot({ path: capture, animations: 'disabled' });
  }
});
