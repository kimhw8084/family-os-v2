import { expect, test, type Page } from "@playwright/test";
import { activateControl } from "../helpers/activate-control.ts";
import AxeBuilder from "@axe-core/playwright";
import { mkdir } from "node:fs/promises";
import path from "node:path";

const routes = [
  "/", "/actions", "/calendar", "/inbox", "/orders", "/orders/synthetic-order",
  "/decisions", "/returns", "/returns/synthetic-return", "/returns/trips",
  "/returns/trips/synthetic-trip/mode", "/refunds", "/exceptions", "/purchases/history",
  "/purchases/analytics", "/integrations", "/household", "/search",
  "/wallet/today", "/wallet", "/wallet/bonuses", "/wallet/calendar", "/wallet/roadmap",
  "/wallet/analytics", "/wallet/offers", "/wallet/rewards", "/wallet/members/synthetic-member",
  "/wallet/synthetic-card", "/wallet/benefits", "/wallet/expirations", "/wallet/renewals",
  "/wallet/closure", "/wallet/eligibility", "/wallet/gift-wallet", "/wallet/subscriptions",
  "/wallet/claims", "/wallet/payments", "/wallet/bank-bonuses", "/wallet/transactions",
  "/wallet/offer-history", "/wallet/losses", "/wallet/actions", "/wallet/sources",
  "/wallet/concierge", "/wallet/settings",
];

async function expectCoverageState(page: Page) {
  const text = await page.locator("#main-content").innerText();
  expect(text).toMatch(/(?:source|import) coverage/i);
  expect(text).toMatch(/unknown|not connected|owner[- ]visible|owner[- ]entered|owner[- ]attested|owner reports only|no [a-z ]*connection|no mailbox|not configured/i);
}

async function expectActionSurface(page: Page) {
  const text = await page.locator("#main-content").innerText();
  expect(text).toMatch(/private until a task is shared/i);
  expect(text).toMatch(/no merchant or bank action is submitted/i);
}

async function expectSurfaceState(page: Page, route: string) {
  const emptySurface = page.locator("#main-content .empty-panel");
  if (await emptySurface.count()) {
    await expect(emptySurface.first().locator("h2")).toBeVisible();
    await expect(emptySurface.first().locator(".empty-copy")).not.toBeEmpty();
  } else if (route === "/actions") {
    await expectActionSurface(page);
  } else {
    await expectCoverageState(page);
  }
}

test.describe("Family OS screen contracts", () => {
  for (const route of routes) {
    test(`renders ${route}`, async ({ page }, testInfo) => {
      const browserErrors: string[] = [];
      page.on("pageerror", (error) => browserErrors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") browserErrors.push(message.text());
      });
      // The authenticated shell hydrates after the document is usable. WebKit
      // can keep `load` pending on optional install metadata, so use the app's
      // explicit hydration contract below instead of an unrelated browser event.
      const response = await page.goto(route, { waitUntil: "domcontentloaded" });
      expect(response?.status()).toBe(200);
      await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
      await expect(page.locator("#main-content h1")).toBeVisible();
      await expect(page.getByText(/^Loading\b.*…$/)).toHaveCount(0);
      await expectSurfaceState(page, route);
      if (route === "/inbox") {
        await expect(page.locator(".page-heading p")).toHaveCount(0);
        await expect(page.getByRole("heading", { name: "Automate order and return email" })).toBeVisible();
        await expect(page.getByText(/Connect a Gmail or Outlook account/)).toBeVisible();
        await expect(page.getByRole("link", { name: "Connect an inbox" })).toHaveAttribute("href", "/integrations");
        await expect(page.getByText("One-time archive backfill", { exact: true })).toBeVisible();
        await expect(page.locator("#order-file")).toBeHidden();
        const capture = path.resolve("evidence/implementation/purchase-return-reminders", `import-inbox-after-${testInfo.project.name}.png`);
        await mkdir(path.dirname(capture), { recursive: true });
        await page.screenshot({ path: capture, fullPage: true });
        const importResponse = await page.request.get("/api/v1/imports");
        expect(importResponse.ok()).toBeTruthy();
        const importRows = (await importResponse.json()).imports as Array<{ importBatchId: string }>;
        expect(new Set(importRows.map((item) => item.importBatchId)).size, "archive history returns each import batch once").toBe(importRows.length);
        const emptyHistory = page.getByTestId("empty-import-history");
        if (await emptyHistory.count()) {
          const box = await emptyHistory.boundingBox();
          expect(box?.height ?? Infinity, "empty import history should fit its content").toBeLessThan(60);
          await expect(page.locator(".archive-history")).not.toHaveClass(/\bcard\b/);
          await expect(page.locator(".archive-history")).toHaveCSS("border-radius", "0px");
        }
      }
      await expect(page.locator("body")).not.toContainText("Synthetic design data");
      const width = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, viewport: window.innerWidth }));
      expect(width.page).toBeLessThanOrEqual(width.viewport + 1);
      if (testInfo.project.name.endsWith("mobile")) {
        const controls = page.locator('button:not(.menu-backdrop), .button, .icon-button, .nav-link, .member-chip');
        for (let index = 0; index < await controls.count(); index += 1) {
          const control = controls.nth(index);
          if (!(await control.isVisible())) continue;
          const accessibleName = await control.getAttribute("aria-label") ?? "";
          if (["Open issues overlay", "Collapse issues badge"].includes(accessibleName)) continue;
          const target = await control.boundingBox();
          expect(target?.width ?? 0, `${route} control ${index} width`).toBeGreaterThanOrEqual(44);
          expect(target?.height ?? 0, `${route} control ${index} height`).toBeGreaterThanOrEqual(44);
        }
      }
      expect(browserErrors, `${route} browser console`).toEqual([]);
    });
  }

  test("overview uses persisted household records and keeps unknown coverage explicit", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Household overview" })).toBeVisible();
    await expect(page.locator('dl[aria-label="Your household workspace"] > div')).toHaveCount(3);
    await expect(page.getByText("$9,640")).toHaveCount(0);
    await expect(page.getByText("$84.99")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Next actions" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Card inventory" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Source health" })).toBeVisible();
    await expect(page.getByText("Not connected", { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/Coverage stays unknown until each source is reconciled\./)).toBeVisible();
    await expect(page.getByRole("button", { name: "Refresh overview" })).toBeVisible();
    await expect(page.getByText("Return lifecycle", { exact: true })).toHaveCount(0);
  });

  test("generic empty states use a divider-led reading column", async ({ page }) => {
    await page.goto("/decisions", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
    await expect(page.getByText(/^Loading\b.*…$/)).toHaveCount(0);
    const main = await page.locator("#main-content").boundingBox();
    const panel = await page.locator("#main-content .page-content-grid > .empty-panel").boundingBox();
    expect(main).not.toBeNull();
    expect(panel).not.toBeNull();
    const viewportWidth = await page.evaluate(() => window.innerWidth);
    if (viewportWidth >= 768) expect(panel!.width).toBeLessThanOrEqual(820);
    else expect(panel!.width).toBeGreaterThan((main!.width - 32) * 0.8);
    const emptyState = page.locator("#main-content .page-content-grid > .empty-panel");
    await expect(emptyState).not.toHaveClass(/\bcard\b/);
    await expect(emptyState).toHaveCSS("border-radius", "0px");
    await expect(emptyState.getByText(/Source coverage:/)).toHaveCount(0);
  });

  test("mobile wallet primary action scrolls fully above fixed navigation", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/wallet");
    const saveCard = page.getByRole("button", { name: "Save private card" });
    await saveCard.scrollIntoViewIfNeeded();
    await expect(saveCard).toBeInViewport();
    const actionBottom = await saveCard.evaluate((element) => element.getBoundingClientRect().bottom);
    const navigationTop = await page.locator(".mobile-nav").evaluate((element) => element.getBoundingClientRect().top);
    expect(actionBottom).toBeLessThanOrEqual(navigationTop);
  });

  test("mobile More opens the route list and closes after navigation", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const more = page.getByRole("button", { name: "More" });
    if (testInfo.project.name.startsWith("webkit")) await more.press("Enter"); else await more.click();
    await expect(page.getByRole("dialog", { name: "More navigation" })).toBeVisible();
    const returns = page.getByRole("dialog").getByRole("link", { name: "Returns", exact: true });
    if (testInfo.project.name.startsWith("webkit")) await returns.press("Enter"); else await returns.click();
    await expect(page).toHaveURL(/\/returns$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("mobile More is a keyboard-contained dialog and restores focus when dismissed", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const more = page.getByRole("button", { name: "More" });
    await more.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "More navigation" });
    await expect(dialog).toBeVisible();
    const links = dialog.getByRole("link");
    await expect(dialog.getByRole("group", { name: "Household controls" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Switch to dark theme" })).toBeVisible();
    const signOut = dialog.getByRole("button", { name: "Sign out" });
    await expect(signOut).toBeVisible();
    await expect(links.first()).toBeFocused();
    await expect(page.locator(".main-column")).toHaveAttribute("inert", "");
    await expect(page.locator(".mobile-nav")).toHaveAttribute("inert", "");
    await page.keyboard.press("Shift+Tab");
    await expect(signOut).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(links.first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(more).toBeFocused();
    await expect(page.locator(".main-column")).not.toHaveAttribute("inert", "");
  });

  test("mobile header keeps household identity without an orphan breadcrumb separator", async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/", { waitUntil: "commit" });
    await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true", { timeout: 20_000 });
    const household = page.locator(".member-chip span:not(.member-dot)");
    await expect(household).toBeVisible();
    await expect(household).not.toHaveText("");
    await expect(page.locator(".crumb > span").nth(1)).toHaveCSS("display", "none");
    await expect(page.locator(".mobile-brand")).toHaveText("Family OS");
    await expect(page.locator(".mobile-brand")).toHaveAttribute("href", "/");
    await expect(page.locator(".mobile-brand")).toBeVisible();
    await expect(page.locator(".mobile-brand")).toHaveCSS("min-height", "44px");
    await expect(page.locator(".crumb > strong")).toBeHidden();
    if (testInfo.project.name === "chromium-mobile") {
      await expect(page.locator(".topbar")).toHaveScreenshot("mobile-household-header.png", { animations: "disabled", caret: "hide", timeout: 15_000 });
    }
    if (testInfo.project.name === "chromium-desktop") {
      await page.keyboard.press("Tab");
      await expect(page.locator(".mobile-brand")).toBeFocused();
      await expect(page.locator(".mobile-brand")).toHaveCSS("outline-style", "solid");
    }
  });

  test("phone wallet review actions and eligibility fields use a readable touch layout", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/wallet/eligibility");
    await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
    await expect(page.locator("#main-content h1")).toHaveText("Eligibility review");
    const renewalLink = page.getByRole("link", { name: "Renewal review" });
    await expect(renewalLink).toHaveCSS("white-space", "nowrap");
    const renewalBox = await renewalLink.boundingBox();
    expect(renewalBox).not.toBeNull();
    expect(renewalBox!.height).toBeLessThanOrEqual(44);
    expect(renewalBox!.x + renewalBox!.width).toBeLessThanOrEqual(391);
    const evaluationForm = page.locator("form.wallet-eligibility-form").first();
    await expect(evaluationForm).toHaveCSS("grid-template-columns", /\d+px/);
    const columns = await evaluationForm.evaluate((form) => getComputedStyle(form).gridTemplateColumns.split(" ").length);
    expect(columns).toBe(1);
    if (testInfo.project.name.endsWith("mobile")) {
      // Anchor the native date control so the screenshot does not vary with the runner's local day.
      await page.locator('input[name="asOf"]').fill("2026-11-28");
      await expect(page).toHaveScreenshot("phone-wallet-eligibility.png", { animations: "disabled", caret: "hide" });
    }
    await page.goto("/wallet/renewals");
    const eligibilityLink = page.getByRole("link", { name: "Eligibility review" });
    await expect(eligibilityLink).toHaveCSS("white-space", "nowrap");
    const eligibilityBox = await eligibilityLink.boundingBox();
    expect(eligibilityBox).not.toBeNull();
    expect(eligibilityBox!.height).toBeLessThanOrEqual(44);
    expect(eligibilityBox!.x + eligibilityBox!.width).toBeLessThanOrEqual(391);
  });

  test("renewal and closure forms wait for a private card-account prerequisite", async ({ page }) => {
    // A previously installed PWA worker can own fetches before Playwright's network routes see them.
    await page.addInitScript(() => {
      const originalFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const requestUrl = input instanceof Request ? input.url : String(input);
        const pathname = new URL(requestUrl, window.location.href).pathname;
        if (pathname === "/api/v1/wallet/renewals") return Promise.resolve(new Response(JSON.stringify({ cards: [], reviews: [] }), { status: 200, headers: { "content-type": "application/json" } }));
        if (pathname === "/api/v1/wallet/closure") return Promise.resolve(new Response(JSON.stringify({ cards: [], reviews: [], unmatchedRefunds: [] }), { status: 200, headers: { "content-type": "application/json" } }));
        return originalFetch(input, init);
      };
    });
    await page.goto("/wallet/renewals");
    await expect(page.getByRole("heading", { name: "Add a card account first" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Open cards" })).toHaveAttribute("href", "/wallet");
    await expect(page.locator("form.wallet-form")).toHaveCount(0);
    await page.goto("/wallet/closure");
    await expect(page.getByRole("heading", { name: "Add a card account first" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Open cards" })).toHaveAttribute("href", "/wallet");
    await expect(page.locator("form.wallet-form")).toHaveCount(0);
  });

  test("renewal and closure keep dependent forms hidden when private account data fails to load", async ({ page }, testInfo) => {
    const failPrivateRequest = async (path: string) => page.addInitScript((targetPath) => {
      type TestWindow = Window & { __familyOsFailurePath?: string; __familyOsFetchPatched?: boolean };
      const testWindow = window as TestWindow;
      testWindow.__familyOsFailurePath = targetPath;
      if (testWindow.__familyOsFetchPatched) return;
      testWindow.__familyOsFetchPatched = true;
      const originalFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const requestUrl = input instanceof Request ? input.url : String(input);
        const pathname = new URL(requestUrl, window.location.href).pathname;
        if (testWindow.__familyOsFailurePath && pathname === testWindow.__familyOsFailurePath) {
          return Promise.resolve(new Response(JSON.stringify({ error: "synthetic_source_unavailable" }), { status: 503, headers: { "content-type": "application/json" } }));
        }
        if (pathname === "/api/v1/wallet/renewals") return Promise.resolve(new Response(JSON.stringify({ cards: [], reviews: [] }), { status: 200, headers: { "content-type": "application/json" } }));
        if (pathname === "/api/v1/wallet/closure") return Promise.resolve(new Response(JSON.stringify({ cards: [], reviews: [], unmatchedRefunds: [] }), { status: 200, headers: { "content-type": "application/json" } }));
        return originalFetch(input, init);
      };
    }, path);

    await failPrivateRequest("/api/v1/wallet/renewals");
    await page.goto("/wallet/renewals");
    await expect(page.locator('.wallet-prerequisite[role="alert"]')).toContainText("Card accounts could not be loaded");
    await expect(page.locator("form.wallet-form")).toHaveCount(0);
    await page.evaluate(() => { (window as Window & { __familyOsFailurePath?: string }).__familyOsFailurePath = undefined; });
    await activateControl(page, page.getByRole("button", { name: "Try again" }), testInfo.project.name);
    await expect(page.getByRole("link", { name: "Open cards" })).toBeVisible();

    await failPrivateRequest("/api/v1/wallet/closure");
    await page.goto("/wallet/closure");
    await expect(page.locator('.wallet-prerequisite[role="alert"]')).toContainText("Card accounts could not be loaded");
    await expect(page.locator("form.wallet-form")).toHaveCount(0);
  });

  test("eligibility rules use readable application status and role names", async ({ page }) => {
    await page.goto("/wallet/eligibility");
    await expect(page.getByText("Approved", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Withdrawn", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Primary applicant", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Joint owner", { exact: true }).first()).toBeVisible();
  });

  test("mobile More owns the active state for destinations outside the primary tabs", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/wallet/benefits");
    const mobile = page.getByRole("navigation", { name: "Mobile navigation" });
    await expect(mobile.getByRole("link", { name: "Cards" })).not.toHaveAttribute("aria-current", "page");
    await expect(mobile.getByRole("button", { name: "More" })).toHaveAttribute("aria-current", "page");
  });

  test("Return Mode is a focused single-main handoff with an explicit way back", async ({ page }, testInfo) => {
    await page.goto("/returns/trips/synthetic-trip/mode");
    await expect(page.getByRole("heading", { name: "Return Mode" })).toBeVisible();
    await expect(page.getByRole("main")).toHaveCount(1);
    await expect(page.getByRole("navigation", { name: "Main navigation" })).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Mobile navigation" })).toHaveCount(0);
    await expect(page.getByText("Source coverage:")).toContainText("unknown");
    await activateControl(page, page.getByRole("link", { name: "Back to trip" }), testInfo.project.name);
    await expect(page).toHaveURL(/\/returns\/trips$/);
  });

  test("PWA manifest and service worker expose only public shell assets", async ({ page, request }) => {
    await page.goto("/");
    const manifestResponse = await request.get("/manifest.webmanifest");
    expect(manifestResponse.status()).toBe(200);
    const manifest = await manifestResponse.json();
    expect(manifest.name).toBe("Family OS");
    expect(manifest.display).toBe("standalone");
    expect(manifest.icons).toEqual(expect.arrayContaining([
      expect.objectContaining({ sizes: "192x192", type: "image/png", purpose: "any" }),
      expect.objectContaining({ sizes: "512x512", type: "image/png", purpose: "maskable" }),
    ]));
    const appleIcon = await request.get("/apple-icon.png");
    expect(appleIcon.status()).toBe(200);
    const serviceWorkerResponse = await request.get("/sw.js");
    expect(serviceWorkerResponse.status()).toBe(200);
    const serviceWorker = await serviceWorkerResponse.text();
    expect(serviceWorker).toContain("family-os-icon-512-327f7582f97a.png");
    expect(serviceWorker).toContain("family-os-offline-shell-9e84ed809b4094.html");
    expect(serviceWorker).toContain("url.pathname.startsWith(\"/api/\")");
    expect(serviceWorker).not.toContain("caches.put(request");
    const publicCacheNames = await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      return await caches.keys();
    });
    expect(publicCacheNames).toContain("family-os-public-shell-v2");
    expect(publicCacheNames.some((name) => /api|private|evidence/i.test(name))).toBe(false);
    const publicCachePaths = await page.evaluate(async () => {
      const cache = await caches.open("family-os-public-shell-v2");
      return (await cache.keys()).map((entry) => new URL(entry.url).pathname);
    });
    expect(publicCachePaths).toContain("/family-os-offline-shell-9e84ed809b4094.html");
    expect(publicCachePaths.some((pathname) => pathname.startsWith("/api/"))).toBe(false);
  });

  test("offline navigation shows a generic private-data-unavailable page", async ({ page }) => {
    await page.goto("/");
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload();
      await page.waitForFunction(() => navigator.serviceWorker.controller?.state === "activated");
    await page.context().setOffline(true);
    try {
      const response = await page.goto("/returns");
      expect(response?.status()).toBe(200);
      await expect(page.getByRole("heading", { name: "Household data is unavailable offline" })).toBeVisible();
      await expect(page.locator("body")).not.toContainText("Family OS v2");
    } finally {
      await page.context().setOffline(false);
    }
  });

  test("overview and sensitive-action pages have no serious or critical axe violations", async ({ page }) => {
    for (const route of ["/", "/orders", "/integrations", "/returns/trips/synthetic-trip/mode"]) {
      await page.goto(route, { waitUntil: "domcontentloaded" });
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      expect(results.violations.filter((item) => item.impact === "serious" || item.impact === "critical"), route).toEqual([]);
    }
  });

  test("captures all required screen shells for this browser and viewport", async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const root = path.resolve("evidence/screenshots");
    await mkdir(root, { recursive: true });
    for (const route of routes) {
      await page.goto(route, { waitUntil: "domcontentloaded" });
      await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
      await page.evaluate(async () => { await document.fonts.ready; });
      await expect(page.getByText(/^Loading\b.*…$/)).toHaveCount(0);
      await expect(page.locator("#main-content h1")).toBeVisible();
      await expectSurfaceState(page, route);
      const slug = route === "/" ? "overview" : route.slice(1).replaceAll("/", "--");
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await page.screenshot({ path: path.join(root, `${slug}-${testInfo.project.name}.png`) });
    }
  });
});
