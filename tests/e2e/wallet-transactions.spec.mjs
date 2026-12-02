import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { activateControl } from "../helpers/activate-control.ts";

const origin = process.env.FAMILY_OS_ORIGIN || "http://127.0.0.1:3100";

test("transaction activity stays honest about source coverage and supports direct review filters", async ({ page, request, playwright }, testInfo) => {
  const initial = await request.get("/api/v1/wallet/ledger?limit=100");
  expect(initial.status()).toBe(200);
  const workspace = await initial.json();
  expect(workspace.entries).toHaveLength(0);
  const ownerId = workspace.viewerUserId;
  const secondaryMember = workspace.members.find((member) => member.userId !== ownerId);
  const memberId = secondaryMember?.userId ?? ownerId;
  const memberLabel = secondaryMember?.name ?? workspace.members.find((member) => member.userId === ownerId)?.name ?? "Owner";
  const anonymous = await playwright.request.newContext({ baseURL: origin, storageState: { cookies: [], origins: [] } });
  try { expect((await anonymous.get("/api/v1/connectors/plaid")).status()).toBe(401); }
  finally { await anonymous.dispose(); }
  const noOrigin = await request.post("/api/v1/connectors/plaid", { data: { confirmed: true } });
  expect(noOrigin.status()).toBe(403);
  const crossOrigin = await request.post("/api/v1/connectors/plaid", { headers: { origin: "https://attacker.invalid" }, data: { confirmed: true } });
  expect(crossOrigin.status()).toBe(403);
  const invalid = await request.post("/api/v1/connectors/plaid", { headers: { origin }, data: { confirmed: true } });
  expect(invalid.status()).toBe(400);
  const notConfigured = await request.post("/api/v1/connectors/plaid", { headers: { origin }, data: {
    confirmed: true, disclosureVersion: "plaid-transactions-trial-v1", trialStatusOwnerVerified: true, noUpgradeOwnerConfirmed: true,
  } });
  expect(notConfigured.status()).toBe(503);
  expect(await notConfigured.json()).toEqual({ error: "plaid_not_configured" });
  expect(notConfigured.headers()["cache-control"]).toContain("no-store");
  await page.goto("/wallet/transactions", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  await expect(page.getByRole("heading", { name: "Transactions", level: 1 })).toBeVisible();
  await expect(page.locator(".wallet-transactions-heading p")).toHaveCount(0);
  await expect(page.getByText("Issuer sync not configured")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Automatic issuer sync", level: 2 })).toBeVisible();
  await expect(page.getByText("Read-only issuer connection is not configured on this private installation.")).toBeVisible();
  await expect(page.getByText("Connect an issuer account")).toHaveCount(0);
  await expect(page.getByText(/source coverage owner-entered only/i)).toBeVisible();
  await expect(page.getByText("No issuer transactions available")).toBeVisible();
  await expect(page.getByText(/Automatic bank and issuer transaction intake is not configured/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Review available source paths" })).toHaveAttribute("href", "/integrations");
  const screenshotDirectory = join("evidence/screens");
  await mkdir(screenshotDirectory, { recursive: true });
  await page.screenshot({ path: join(screenshotDirectory, `wallet-transactions-empty-${testInfo.project.name}.png`) });
  const refresh = page.getByRole("button", { name: "Refresh transaction activity" });
  const refreshBounds = await refresh.boundingBox();
  expect(refreshBounds?.height ?? 0).toBeGreaterThanOrEqual(testInfo.project.name.endsWith("mobile") ? 44 : 36);
  const horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(horizontalOverflow, "transaction workspace must fit its viewport").toBe(false);
  const records = [
    { sourceReference: "synthetic-transaction-purchase-" + testInfo.project.name, data: { kind: "purchase_principal", amount: "42.85", posting: "pending", date: "2026-11-20", memberId: ownerId, sourceLabel: "Synthetic private statement fixture", evidenceState: "unknown" } },
    { sourceReference: "synthetic-transaction-refund-" + testInfo.project.name, data: { kind: "refund_principal", amount: "42.85", posting: "pending", date: "2026-11-23", memberId, sourceLabel: "Synthetic return refund fixture", evidenceState: "unknown" } },
    { sourceReference: "synthetic-transaction-fee-" + testInfo.project.name, data: { kind: "annual_fee", amount: "95.00", posting: "estimated", date: null, memberId: ownerId, sourceLabel: null, evidenceState: "estimated" } },
  ];
  for (const record of records) {
    const saved = await request.post("/api/v1/wallet/ledger", {
      headers: { origin, "content-type": "application/json" },
      data: { clientActionId: randomUUID(), sourceReference: record.sourceReference, data: {
        accountRef: null, currency: "USD", reversalOf: null, sourceEvidenceRef: null, sourceAsOf: null,
        ownerConfirmed: false, ...record.data,
      } },
    });
    expect(saved.status(), await saved.text()).toBe(201);
  }
  const persisted = await request.get("/api/v1/wallet/ledger?limit=100");
  expect(persisted.status()).toBe(200);
  expect((await persisted.json()).entries).toHaveLength(3);
  await activateControl(page, refresh, testInfo.project.name);
  await expect(page.getByText("Synthetic private statement fixture")).toBeVisible();
  await expect(page.getByText("Date unknown", { exact: true })).toBeVisible();
  await expect(page.getByText("USD 42.85", { exact: true })).toBeVisible();
  await expect(page.locator(".transaction-provenance").filter({ hasText: "Synthetic private statement fixture" })).toContainText("no evidence reference");
  await expect(page.locator(".transaction-provenance").filter({ hasText: "No source label" })).toContainText("no evidence reference");
  const posting = page.getByLabel("Posting status");
  await posting.selectOption("pending");
  await expect(page.locator(".transaction-row")).toHaveCount(2);
  await expect(page.getByText("Purchase", { exact: true })).toBeVisible();

  await posting.selectOption("all");
  const search = page.getByRole("searchbox", { name: "Search loaded activity" });
  await search.fill("refund");
  await expect(page.locator(".transaction-row")).toHaveCount(1);
  await expect(page.getByText("Refund", { exact: true })).toBeVisible();
  await search.fill("no matching source");
  await expect(page.getByText("No matching activity")).toBeVisible();
  const clear = page.getByRole("button", { name: "Clear filters" });
  await expect(clear).toBeVisible();
  await clear.click();
  await expect(page.locator(".transaction-row")).toHaveCount(3);

  const member = page.getByLabel("Household member");
  await member.selectOption(memberId);
  await expect(page.locator(".transaction-row")).toHaveCount(1);
  await expect(page.locator(".transaction-row .transaction-meta")).toContainText(memberLabel);

  const violations = await new AxeBuilder({ page }).analyze();
  expect(violations.violations, JSON.stringify(violations.violations)).toEqual([]);
  await member.selectOption("all");
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.screenshot({ path: join(screenshotDirectory, `wallet-transactions-${testInfo.project.name}.png`) });
  await page.locator(".transaction-row").first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(screenshotDirectory, `wallet-transactions-activity-${testInfo.project.name}.png`) });
});

test("issuer status failures are visible and never presented as an unconfigured or disconnected account", async ({ page }) => {
  await page.route("**/api/v1/connectors/plaid", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "plaid_connector_unavailable" }) }));
  await page.goto("/wallet/transactions", { waitUntil: "domcontentloaded" });
  await expect(page.getByText("Issuer sync status unavailable")).toBeVisible();
  await expect(page.locator(".issuer-sync .transaction-error")).toContainText("Issuer source status is unavailable");
  await expect(page.getByText("Issuer sync not configured")).toHaveCount(0);
  await expect(page.getByText("Read-only issuer connection is not configured on this private installation.")).toHaveCount(0);
  await expect(page.getByText("Connect an issuer account")).toHaveCount(0);
});
