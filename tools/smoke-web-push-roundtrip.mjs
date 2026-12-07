import { createServer } from 'node:http';
import { once } from 'node:events';
import { chromium } from '@playwright/test';
import * as webPush from 'web-push';
import { createWebPushTransport } from '../packages/platform/notifications/web-push.mjs';

const vapid = webPush.generateVAPIDKeys();
const environment = {
  FAMILY_OS_WEB_PUSH_VAPID_PUBLIC_KEY: vapid.publicKey,
  FAMILY_OS_WEB_PUSH_VAPID_PRIVATE_KEY: vapid.privateKey,
  FAMILY_OS_WEB_PUSH_VAPID_SUBJECT: 'mailto:family-os-smoke@example.invalid',
};
const transport = createWebPushTransport(webPush, environment);
if (!transport) throw new Error('synthetic VAPID configuration was rejected');

const pageHtml = `<!doctype html><meta charset="utf-8"><title>Push smoke</title><body>waiting
<script>
window.pushReceived = null;
navigator.serviceWorker.addEventListener('message', event => { window.pushReceived = event.data; });
window.pushSubscriptionReady = (async () => {
  window.pushDiagnostics = { secureContext: isSecureContext, notificationPermission: Notification.permission };
  const registration = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  window.pushDiagnostics.serviceWorkerActive = Boolean(registration.active);
  window.pushDiagnostics.pushManagerAvailable = Boolean(registration.pushManager);
  const key = Uint8Array.from(atob(${JSON.stringify(vapid.publicKey.replace(/-/g, '+').replace(/_/g, '/'))}), c => c.charCodeAt(0));
  const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  document.body.textContent = 'ready';
  return subscription.toJSON();
})();
</script>`;

const worker = `self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('push', event => {
  const payload = event.data ? event.data.json() : {};
  event.waitUntil((async () => {
    await self.registration.showNotification(payload.title || 'Family OS', { body: payload.body || 'Test', tag: payload.data?.id });
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) client.postMessage({ kind: 'push-received', id: payload.data?.id });
  })());
});`;

const server = createServer((request, response) => {
  if (request.url === '/sw.js') {
    response.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', 'service-worker-allowed': '/' });
    response.end(worker);
    return;
  }
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  response.end(pageHtml);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address();
if (!address || typeof address === 'string') throw new Error('local smoke server did not bind TCP');
const origin = `http://127.0.0.1:${address.port}`;

let browser;
let page;
let subscription;
let delivered = false;
let phase = 'browser-launch';
try {
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  await context.grantPermissions(['notifications'], { origin });
  page = await context.newPage();
  phase = 'subscription';
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  subscription = await page.evaluate(() => window.pushSubscriptionReady);
  const notificationId = `familyos-smoke-${Date.now()}`;
  phase = 'provider-delivery';
  await transport(subscription, {
    title: 'Family OS synthetic delivery check',
    body: 'A generic test notification was delivered to this temporary browser subscription.',
    data: { id: notificationId },
  }, notificationId);
  await page.waitForFunction((id) => window.pushReceived?.kind === 'push-received' && window.pushReceived?.id === id,
    notificationId, { timeout: 25_000 });
  delivered = true;
  phase = 'subscription-cleanup';
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration('/');
    const current = await registration?.pushManager.getSubscription();
    if (current) await current.unsubscribe();
  });
  console.log('synthetic_web_push=delivered');
  console.log('browser=chromium');
  console.log('vapid=generated_test_pair');
  console.log('payload=generic_non_sensitive');
  console.log('subscription=revoked');
} catch (error) {
  const code = typeof error?.code === 'string' ? error.code.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) : 'unclassified';
  const statusCode = Number.isInteger(error?.statusCode) ? error.statusCode : null;
  const name = typeof error?.name === 'string' ? error.name.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) : 'unknown';
  const message = typeof error?.message === 'string' ? error.message : '';
  const reason = phase === 'subscription' && /push service/i.test(message) ? 'browser_push_service_unavailable' :
    /permission/i.test(message) ? 'browser_permission_unavailable' : 'unclassified';
  const diagnostics = phase === 'subscription' && page ? await page.evaluate(() => window.pushDiagnostics || {}).catch(() => ({})) : {};
  console.log(`synthetic_web_push=failed phase=${phase} reason=${reason} name=${name} code=${code} status=${statusCode ?? 'none'} delivered=${delivered} secure=${diagnostics.secureContext ?? 'unknown'} permission=${diagnostics.notificationPermission ?? 'unknown'} worker=${diagnostics.serviceWorkerActive ?? 'unknown'} push_manager=${diagnostics.pushManagerAvailable ?? 'unknown'}`);
  process.exitCode = 1;
} finally {
  if (page && subscription) {
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration('/');
      const current = await registration?.pushManager.getSubscription();
      if (current) await current.unsubscribe();
    }).catch(() => {});
  }
  if (browser) await browser.close().catch(() => {});
  server.close();
  await once(server, 'close').catch(() => {});
}
