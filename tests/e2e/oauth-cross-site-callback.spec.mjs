import { expect, test } from '@playwright/test';
import http from 'node:http';

const origin = process.env.FAMILY_OS_ORIGIN || 'http://127.0.0.1:3100';
const callbackPath = '/api/connectors/google-gmail/callback';

test('PL038, PL093: provider cross-site GET returns the authenticated session and consumes owner-bound OAuth state', async ({ page, context }) => {
  const provider = http.createServer((request, response) => {
    const incoming = new URL(request.url || '/', 'http://localhost');
    if (incoming.pathname !== '/authorize') { response.writeHead(404); response.end(); return; }
    const state = incoming.searchParams.get('state');
    const redirectUri = incoming.searchParams.get('redirect_uri');
    let callback;
    try { callback = new URL(redirectUri); } catch { response.writeHead(400); response.end(); return; }
    if (typeof state !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(state) ||
        callback.origin !== origin || callback.pathname !== callbackPath) {
      response.writeHead(400, { 'cache-control': 'no-store' }); response.end(); return;
    }
    callback.searchParams.set('state', state);
    callback.searchParams.set('error', 'access_denied');
    response.writeHead(302, { location: callback.toString(), 'cache-control': 'no-store' });
    response.end();
  });
  await new Promise((resolve, reject) => {
    provider.once('error', reject);
    provider.listen(0, '::1', resolve);
  });
  const address = provider.address();
  if (!address || typeof address === 'string') throw new Error('Synthetic OAuth provider did not bind a local socket');
  const providerOrigin = `http://localhost:${address.port}`;

  try {
    await page.goto('/integrations');
    const start = await page.evaluate(async () => {
      const response = await fetch('/api/v1/connectors/google-gmail', {
        method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmed: true, disclosureVersion: 'gmail-readonly-data-use-v5', query: 'from:amazon.com' }),
      });
      return { status: response.status, body: await response.json() };
    });
    expect(start.status).toBe(200);
    expect(start.body.authorizationUrl).toBeTruthy();
    const authorization = new URL(start.body.authorizationUrl);
    const state = authorization.searchParams.get('state');
    expect(state).toMatch(/^[A-Za-z0-9_-]{32,128}$/);
    const stateCookie = (await context.cookies()).find((cookie) => cookie.name === 'family-os-gmail-oauth-state');
    expect(stateCookie?.sameSite).toBe('Lax');
    expect(stateCookie?.httpOnly).toBe(true);
    expect(stateCookie?.path).toBe(callbackPath);

    await page.route('https://accounts.google.com/**', async (route) => {
      const providerUrl = new URL('/authorize', providerOrigin);
      const google = new URL(route.request().url());
      providerUrl.searchParams.set('state', google.searchParams.get('state') || '');
      providerUrl.searchParams.set('redirect_uri', google.searchParams.get('redirect_uri') || '');
      const html = `<!doctype html><meta charset="utf-8"><script>location.replace(${JSON.stringify(providerUrl.toString())})</script>`;
      await route.fulfill({ status: 200, contentType: 'text/html', body: html });
    });
    await page.goto(authorization.toString(), { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(new RegExp(`/integrations\\?gmail=not-connected$`));
    expect((await context.cookies(origin)).find((cookie) => cookie.name === 'family-os.session_token')?.sameSite).toBe('Lax');
    const authenticatedAfterReturn = await page.evaluate(async () => {
      const response = await fetch('/api/v1/session');
      return { status: response.status, body: await response.json() };
    });
    expect(authenticatedAfterReturn.status).toBe(200);
    expect(authenticatedAfterReturn.body.selectedHousehold.role).toBe('owner');

    await page.goto(`${origin}${callbackPath}?state=${encodeURIComponent(state)}&error=access_denied`);
    await expect(page).toHaveURL(new RegExp(`/integrations\\?gmail=unavailable$`));
  } finally {
    await new Promise((resolve) => provider.close(resolve));
  }
});
