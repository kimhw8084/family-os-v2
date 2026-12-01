import { activateControl } from "../helpers/activate-control.ts";
import { test, expect } from "@playwright/test";


test("PL066, S009: push settings keep previews generic and preserve the in-app fallback", async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    const registration = { pushManager: { getSubscription: async () => null } };
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: {
      register: async () => registration,
      ready: Promise.resolve(registration),
    } });
  });
  await page.route("**/api/v1/notifications/push", async (route) => {
    await route.fulfill({ json: { configured: false, subscriptionCount: 0, publicKey: null, consentVersion: "family-os-web-push-v1" } });
  });
  await page.goto("/settings", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Private push notifications" })).toBeVisible();
  await expect(page.getByText(/Push is not configured for this private installation|does not expose the Web Push APIs/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Enable push for this device" })).toHaveCount(0);
  await expect(page.getByText(/fixed, generic preview/i)).toBeVisible();
  await page.screenshot({ path: `evidence/implementation/notifications/push-settings-fallback-${testInfo.project.name}.png`, fullPage: false, timeout: 10_000 });
});

test("PL066, S009: browser permission is requested only after explicit consent and only generic subscription metadata is posted", async ({ page }, testInfo) => {
  let subscriptionCount = 0;
  let posted: Record<string, unknown> | null = null;
  await page.addInitScript(() => {
    const state = { permissionCalls: 0, unsubscribeCalls: 0 };
    Object.defineProperty(window, "__pushSettingsTest", { configurable: true, value: state });
    const fakeSubscription = {
      endpoint: "https://fcm.googleapis.com/fcm/send/synthetic-browser-subscription",
      toJSON: () => ({ endpoint: "https://fcm.googleapis.com/fcm/send/synthetic-browser-subscription", keys: { p256dh: "A".repeat(87), auth: "B".repeat(22) } }),
      unsubscribe: async () => { state.unsubscribeCalls += 1; return true; },
    };
    const registration = { pushManager: { getSubscription: async () => null, subscribe: async () => fakeSubscription } };
    Object.defineProperty(window, "PushManager", { configurable: true, value: class PushManager {} });
    Object.defineProperty(window, "Notification", { configurable: true, value: class Notification {
      static permission = "default";
      static async requestPermission() { state.permissionCalls += 1; this.permission = "granted"; return "granted"; }
    } });
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: {
      register: async () => registration,
      ready: Promise.resolve(registration),
    } });
  });
  await page.route("**/api/v1/notifications/push", async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      await route.fulfill({ json: { configured: true, subscriptionCount, publicKey: "A".repeat(87), consentVersion: "family-os-web-push-v1" } });
      return;
    }
    if (request.method() === "POST") {
      posted = request.postDataJSON() as Record<string, unknown>;
      subscriptionCount = 1;
      await route.fulfill({ status: 201, json: { state: "active", subscriptionCount } });
      return;
    }
    if (request.method() === "DELETE") {
      subscriptionCount = 0;
      await route.fulfill({ status: 200, json: { state: "revoked", revoked: 1, subscriptionCount } });
      return;
    }
    await route.fulfill({ status: 405, json: { error: "method_not_allowed" } });
  });

  await page.goto("/settings", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("button", { name: "Enable push for this device" })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __pushSettingsTest: { permissionCalls: number } }).__pushSettingsTest.permissionCalls)).toBe(0);
  await activateControl(page, page.getByRole("button", { name: "Enable push for this device" }), testInfo.project.name);
  await expect(page.getByRole("status")).toContainText("Push is enabled for this browser");
  expect(await page.evaluate(() => (window as unknown as { __pushSettingsTest: { permissionCalls: number } }).__pushSettingsTest.permissionCalls)).toBe(1);
  expect(posted).toMatchObject({
    consent: true,
    subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/synthetic-browser-subscription" },
  });
  expect(Object.keys((posted?.subscription as Record<string, unknown>) ?? {}).sort()).toEqual(["endpoint", "keys"]);
  await expect(page.getByText("1 browser subscription is active for your account.")).toBeVisible();
  await page.screenshot({ path: `evidence/implementation/notifications/push-settings-consent-${testInfo.project.name}.png`, fullPage: !testInfo.project.name.endsWith("mobile") });
  await activateControl(page, page.getByRole("button", { name: "Disable push on this device" }), testInfo.project.name);
  await expect(page.getByRole("status")).toContainText("Push subscription revoked");
  expect(await page.evaluate(() => (window as unknown as { __pushSettingsTest: { unsubscribeCalls: number } }).__pushSettingsTest.unsubscribeCalls)).toBe(1);
});

test("PL066: denied browser permission is detected and keeps the in-app fallback visible", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "PushManager", { configurable: true, value: class PushManager {} });
    Object.defineProperty(window, "Notification", { configurable: true, value: class Notification {
      static permission = "denied";
      static async requestPermission() { throw new Error("A denied permission should not be prompted again."); }
    } });
    const registration = { pushManager: { getSubscription: async () => null } };
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: {
      register: async () => registration,
      ready: Promise.resolve(registration),
    } });
  });
  await page.route("**/api/v1/notifications/push", async (route) => {
    await route.fulfill({ json: { configured: true, subscriptionCount: 0, publicKey: "A".repeat(87), consentVersion: "family-os-web-push-v1" } });
  });
  await page.goto("/settings", { waitUntil: "domcontentloaded" });
  await expect(page.getByText(/Browser notifications are blocked/i)).toBeVisible();
  await expect(page.getByText(/Action inbox and calendar remain available/i)).toBeVisible();
  await expect(page.getByRole("button", { name: "Enable push for this device" })).toHaveCount(0);
});

test("PL066, PL069: a delivery failure is shown as one generic in-app recovery action", async ({ page }) => {
  await page.addInitScript(() => {
    const registration = { pushManager: { getSubscription: async () => null } };
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: {
      register: async () => registration,
      ready: Promise.resolve(registration),
    } });
  });
  await page.route("**/api/v1/notifications/push", async (route) => {
    await route.fulfill({ json: {
      configured: true, subscriptionCount: 0, deliveryNeedsAttention: true,
      publicKey: "A".repeat(87), consentVersion: "family-os-web-push-v1",
    } });
  });
  await page.goto("/settings", { waitUntil: "domcontentloaded" });
  await expect(page.getByText(/Push delivery needs attention/i)).toBeVisible();
  await expect(page.getByText(/Use the in-app Action inbox and calendar while reconnecting/i)).toBeVisible();
  await expect(page.getByRole("link", { name: "Open Action inbox" })).toHaveAttribute("href", "/actions");
  await expect(page.getByText(/push_endpoint_gone|push_service_unavailable/i)).toHaveCount(0);
});
