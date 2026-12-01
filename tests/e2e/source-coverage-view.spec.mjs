import { expect, test } from "@playwright/test";

const connectedProviders = [
  {
    provider: "google-gmail", label: "Gmail", configured: true, status: "attention",
    scope: "Account-holder-selected Gmail search", setupHref: "/integrations#gmail-connector", coverage: "unknown",
    sources: [{
      sourceAccountId: "synthetic-gmail-source-01", label: "Gmail source 1", status: "stale",
      lastAttemptAt: "2026-12-01T11:55:00.000Z", lastSuccessfulReadAt: "2026-11-29T08:30:00.000Z",
      purchaseReviews: "on", automaticEventObservations: "off", coverage: "unknown",
      importInventory: { messageCount: 18, failedCount: 2, latestImportedAt: "2026-11-29T08:31:00.000Z" },
    }],
  },
  {
    provider: "microsoft-graph-outlook", label: "Outlook", configured: true, status: "attention",
    scope: "Inbox only; sender rules filter fetched messages", setupHref: "/integrations#outlook-connector", coverage: "unknown",
    sources: [{
      sourceAccountId: "synthetic-outlook-source-01", label: "Outlook source 1", status: "revoked",
      lastAttemptAt: "2026-11-29T08:30:00.000Z", lastSuccessfulReadAt: "2026-11-29T08:29:00.000Z",
      purchaseReviews: "off", automaticEventObservations: "on", coverage: "unknown",
      importInventory: { messageCount: 7, failedCount: 0, latestImportedAt: "2026-11-29T08:29:00.000Z" },
    }],
  },
];

function workspace(providers, providerAccess = "account_holder_only") {
  return { providers, providerAccess, sourceCoverage: "unknown", sources: [], archives: [], reports: [] };
}

test("T-PL054-COVERAGE-VIEW-UI-01: both mailbox providers show freshness, indexed imports and explicit unknown limits", async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { register: () => Promise.resolve(undefined) },
    });
  });
  let coverageState = workspace(connectedProviders);
  const providerRequests = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (["gmail.googleapis.com", "graph.microsoft.com", "login.microsoftonline.com"].includes(url.hostname)) providerRequests.push(url.href);
  });
  await page.route("**/api/v1/purchases/coverage", async (route) => {
    if (route.request().method() === "GET") await route.fulfill({ json: coverageState });
    else await route.fulfill({ status: 405, json: { error: "method_not_allowed" } });
  });
  await page.route("**/api/v1/connectors/google-gmail", async (route) => {
    await route.fulfill({ json: { configured: false, connectors: [] } });
  });
  await page.route("**/api/v1/connectors/microsoft-graph", async (route) => {
    await route.fulfill({ json: { configured: false, connectors: [] } });
  });
  await page.route("**/api/v1/connectors/google-gmail/imports**", async (route) => {
    await route.fulfill({ json: { imports: [], coverage: "unknown", nextCursor: null } });
  });

  await page.goto("/integrations");
  const sourceRegister = page.locator('[aria-labelledby="mailbox-coverage-title"]');
  await expect(sourceRegister).toBeVisible();
  for (const value of ["Gmail", "Outlook", "Stale · 24h+", "Revoked"]) await expect(sourceRegister).toContainText(value);
  await expect(sourceRegister).toContainText("18 indexed · 2 failed");
  await expect(sourceRegister).toContainText("7 indexed · 0 failed");
  await expect(sourceRegister).toContainText("Lifecycle event evidence");
  await expect(sourceRegister).toContainText("Coverage unknown");
  await expect(sourceRegister).toContainText("No complete US buyer feed is qualified here");
  await expect(sourceRegister).toContainText("No issuer feed is implemented or qualified");
  await expect(sourceRegister).toContainText("There is no authoritative live feed");
  await expect(sourceRegister).toContainText("Inbox only; sender rules filter fetched messages");
  expect(providerRequests).toEqual([]);
  await sourceRegister.evaluate((element) => {
    const top = element.getBoundingClientRect().top + window.scrollY - 72;
    window.scrollTo(0, Math.max(0, top));
  });
  await page.screenshot({ path: `evidence/screens/source-coverage-providers-${testInfo.project.name}.png` });

  coverageState = workspace([
    { provider: "google-gmail", label: "Gmail", configured: false, status: "oauth_unconfigured", scope: "Account-holder-selected Gmail search", setupHref: "/integrations#gmail-connector", sources: [], coverage: "unknown" },
    { provider: "microsoft-graph-outlook", label: "Outlook", configured: false, status: "oauth_unconfigured", scope: "Inbox only; sender rules filter fetched messages", setupHref: "/integrations#outlook-connector", sources: [], coverage: "unknown" },
  ]);
  await page.reload();
  await expect(sourceRegister).toContainText("Gmail OAuth is not configured on this installation.");
  await expect(sourceRegister.getByRole("link", { name: "Review Gmail setup" })).toHaveAttribute("href", "/integrations#gmail-connector");
  await expect(sourceRegister).toContainText("Outlook OAuth is not configured on this installation.");
  await expect(sourceRegister.getByRole("link", { name: "Review Outlook setup" })).toHaveAttribute("href", "/integrations#outlook-connector");
  await expect(sourceRegister).toContainText("Coverage unknown");
  await sourceRegister.evaluate((element) => {
    const top = element.getBoundingClientRect().top + window.scrollY - 72;
    window.scrollTo(0, Math.max(0, top));
  });
  await page.screenshot({ path: `evidence/screens/source-coverage-unconfigured-${testInfo.project.name}.png` });

  coverageState = workspace([], "account_holder_only");
  await page.reload();
  await expect(sourceRegister).toContainText("Mailbox connection details are private to each account holder");
  await expect(sourceRegister).not.toContainText("Gmail source 1");
  await expect(sourceRegister).not.toContainText("Outlook source 1");
  expect(providerRequests).toEqual([]);
});
