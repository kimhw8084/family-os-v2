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

test("issuer observations stay separate from the confirmed ledger and Trial disclosure is keyboard-operable", async ({ page, request }, testInfo) => {
  const ledgerBeforeResponse = await request.get("/api/v1/wallet/ledger?limit=100");
  expect(ledgerBeforeResponse.status()).toBe(200);
  const ledgerRecordRefsBefore = (await ledgerBeforeResponse.json()).entries.map((entry) => entry.recordRef).sort();
  const syntheticStatus = {
    configured: true,
    disclosureVersion: "plaid-transactions-trial-v1",
    itemLimit: 10,
    usedOrReservedSlots: 1,
    remainingSlots: 9,
    coverage: "unknown",
    links: [],
    connectors: [{ connectorId: "synthetic-issuer-connection-01", sourceAccountId: "synthetic-source-account-01",
      sourceLabel: "Plaid · Synthetic Bank", status: "connected", coverage: "unknown", lastAttemptAt: "2026-11-29T10:00:00.000Z",
      lastSuccessfulReadAt: null, lastErrorCode: null, trialSlotNo: 1 }],
    disclosureText: [
      "Synthetic trial disclosure for read-only testing.",
      "Do not upgrade to a paid plan.",
      "Transaction source coverage stays unknown.",
    ],
  };
  const syntheticObservations = {
    coverage: "unknown", sourceTrust: "unverified", nextCursor: null,
    items: [{ observationRef: "synthetic-observation-0001", sourceTransactionId: "synthetic-tx-0001",
      accountName: "Synthetic Checking", accountMask: "9001", accountType: "depository", accountSubtype: "checking",
      amountMinor: -12899, amountSourceDecimal: "-128.99", minorUnitExponent: 2, currency: "USD",
      name: "SYNTHETIC MARKET", merchantName: "Synthetic Market", transactionDate: "2026-11-28", authorizedDate: "2026-11-27",
      pending: false, pendingTransactionId: null, state: "active", observedAt: "2026-11-29T10:00:00.000Z",
      sourceLabel: "Plaid · Synthetic Bank", sourceTrust: "provider_observation_unverified", coverage: "unknown", canonicalLedgerEffect: false },
    { observationRef: "85555555-5555-4555-8555-555555555555", sourceTransactionId: "synthetic-tx-fee-0001",
      accountName: "Synthetic Rewards Card", accountMask: "1234", accountType: "credit", accountSubtype: "credit card",
      amountMinor: 9_500, amountSourceDecimal: "95.00", minorUnitExponent: 2, currency: "USD",
      name: "ANNUAL MEMBERSHIP FEE", merchantName: null, transactionDate: "2026-11-12", authorizedDate: null,
      pending: false, pendingTransactionId: null, state: "active", observedAt: "2026-11-29T10:00:00.000Z",
      sourceLabel: "Plaid · Synthetic Bank", sourceTrust: "provider_observation_unverified", coverage: "unknown", canonicalLedgerEffect: false,
      reviewSignal: { kind: "possible_annual_fee", matchBasis: "explicit_annual_fee_transaction_description", status: "unverified", reviewRequired: true, canonicalLedgerEffect: false } }],
  };
  await page.route("**/api/v1/connectors/plaid", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(syntheticStatus) });
  });
  await page.context().route("**/api/v1/wallet/issuer-transactions*", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify(syntheticObservations),
  }));
  let savedRenewalRequest = null;
  const syntheticCardRef = "86666666-6666-4666-8666-666666666666";
  await page.context().route("**/api/v1/wallet/renewals**", async (route) => {
    if (route.request().method() === "POST") {
      savedRenewalRequest = await route.request().postDataJSON();
      return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ review: { reviewState: "incomplete" }, externalAction: "none" }) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      cards: [{ recordRef: syntheticCardRef, status: "active", data: { issuerId: "Synthetic Bank", productId: "Synthetic Rewards Card" } }],
      reviews: [], sourceCoverage: "owner_entered_only", liveIssuerSource: "not_connected", externalAction: "none",
    }) });
  });
  await page.route("**/sw.js", (route) => route.fulfill({ status: 404, contentType: "text/plain", body: "Service worker disabled for deterministic intercepted API coverage." }));
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/wallet/transactions", { waitUntil: "domcontentloaded" });
  await expect(page.getByText("Read-only issuer sync connected")).toBeVisible();
  await expect(page.getByText(/Last attempt/)).toBeVisible();
  await expect(page.getByText("No successful read recorded")).toBeVisible();
  await expect(page.getByText("Imported observations")).toBeVisible();
  await expect(page.locator(".issuer-observation-row")).toHaveCount(2);
  const issuerRows = page.locator(".issuer-observation-row");
  await expect(issuerRows.nth(0)).toContainText("Synthetic Market");
  await expect(issuerRows.nth(0)).toContainText("−USD 128.99");
  await expect(issuerRows.nth(0)).toContainText("no confirmed-ledger effect");
  await expect(issuerRows.nth(1)).toContainText("no confirmed-ledger effect");
  const feeObservationRef = "85555555-5555-4555-8555-555555555555";
  const feeSignal = page.getByTestId(`issuer-annual-fee-${feeObservationRef}`);
  await expect(feeSignal).toContainText("Possible annual fee · explicit issuer description · review required");
  const reviewRenewal = feeSignal.getByRole("link", { name: "Review renewal" });
  await expect(reviewRenewal).toHaveAttribute("href", `/wallet/renewals?issuerObservation=${feeObservationRef}`);
  const feeReviewBounds = await reviewRenewal.boundingBox();
  expect(feeReviewBounds?.height ?? 0).toBeGreaterThanOrEqual(testInfo.project.name.endsWith("mobile") ? 44 : 36);
  await expect(feeSignal.locator("..") ).toContainText("no confirmed-ledger effect");
  const ledgerAfterResponse = await request.get("/api/v1/wallet/ledger?limit=100");
  expect(ledgerAfterResponse.status()).toBe(200);
  const ledgerRecordRefsAfter = (await ledgerAfterResponse.json()).entries.map((entry) => entry.recordRef).sort();
  expect(ledgerRecordRefsAfter).toEqual(ledgerRecordRefsBefore);
  await expect(page.locator(".transaction-row")).toHaveCount(ledgerRecordRefsBefore.length);

  const disclosure = page.getByText("Connect an issuer account", { exact: true });
  await disclosure.focus();
  await page.keyboard.press("Enter");
  const trialCheck = page.getByLabel("I verified in my Plaid account that this installation is on the free Trial plan.");
  const upgradeCheck = page.getByLabel("I will not upgrade this connection to a paid plan.");
  const continueButton = page.getByRole("button", { name: "Continue to Plaid" });
  await expect(continueButton).toBeDisabled();
  await page.screenshot({ path: join("evidence/screens", `wallet-issuer-terms-${testInfo.project.name}.png`) });
  await trialCheck.focus();
  await page.keyboard.press("Space");
  await expect(trialCheck).toBeChecked();
  await expect(continueButton).toBeDisabled();
  await upgradeCheck.focus();
  await page.keyboard.press("Space");
  await expect(upgradeCheck).toBeChecked();
  await expect(continueButton).toBeEnabled();
  for (const control of [disclosure, page.locator(".issuer-confirmation").nth(0), page.locator(".issuer-confirmation").nth(1), continueButton]) {
    const bounds = await control.boundingBox();
    expect(bounds?.height ?? 0).toBeGreaterThanOrEqual(testInfo.project.name.endsWith("mobile") ? 44 : 36);
  }
  const violations = await new AxeBuilder({ page }).analyze();
  expect(violations.violations, JSON.stringify(violations.violations)).toEqual([]);
  await feeSignal.scrollIntoViewIfNeeded();
  await expect(feeSignal).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await reviewRenewal.evaluate((element) => {
    const nav = document.querySelector(".mobile-nav");
    return !nav || getComputedStyle(nav).display === "none" || element.getBoundingClientRect().bottom <= nav.getBoundingClientRect().top;
  })).toBe(true);
  await page.screenshot({ path: join("evidence/screens", `wallet-issuer-annual-fee-candidate-${testInfo.project.name}.png`) });
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.screenshot({ path: join("evidence/screens", `wallet-issuer-observations-${testInfo.project.name}.png`) });
  await reviewRenewal.click();
  await expect(page).toHaveURL(new RegExp(`/wallet/renewals\\?issuerObservation=${feeObservationRef}$`));
  await expect(page.getByText("Possible annual fee", { exact: true })).toBeVisible();
  await expect(page.locator(".issuer-renewal-candidate")).toContainText("not mapped to a household card");
  await page.screenshot({ path: join("evidence/screens", `wallet-issuer-renewal-candidate-${testInfo.project.name}.png`) });
  const useCandidate = page.getByRole("button", { name: "Use amount for review" });
  await expect(useCandidate).toBeEnabled();
  await useCandidate.scrollIntoViewIfNeeded();
  const candidateActionBounds = await useCandidate.boundingBox();
  expect(candidateActionBounds?.height ?? 0).toBeGreaterThanOrEqual(testInfo.project.name.endsWith("mobile") ? 44 : 36);
  expect(await useCandidate.evaluate((element) => {
    const nav = document.querySelector(".mobile-nav");
    return !nav || getComputedStyle(nav).display === "none" || element.getBoundingClientRect().bottom <= nav.getBoundingClientRect().top;
  })).toBe(true);
  await page.screenshot({ path: join("evidence/screens", `wallet-issuer-renewal-candidate-action-${testInfo.project.name}.png`) });
  await useCandidate.click();
  await expect(page.locator('[name="annualFee"]')).toHaveValue("95.00");
  await expect(page.locator('[name="feeStatus"]')).toHaveValue("estimated");
  await expect(page.locator('[name="feeOwnerConfirmed"]')).not.toBeChecked();
  await page.locator('[name="accountRef"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: join("evidence/screens", `wallet-issuer-renewal-prefill-${testInfo.project.name}.png`) });
  await page.locator('[name="accountRef"]').selectOption(syntheticCardRef);
  await page.locator('[name="reviewAsOf"]').fill("2026-11-29");
  await page.locator('[name="feeStatus"]').selectOption("confirmed");
  await page.getByLabel("I matched this posted issuer observation to the selected card and confirmed its exact annual fee").check();
  await page.getByRole("button", { name: "Save renewal review" }).click();
  await expect(page.getByText(/Renewal review saved privately/)).toBeVisible();
  expect(savedRenewalRequest.accountRef).toBe(syntheticCardRef);
  expect(savedRenewalRequest.annualFee).toEqual({
    status: "confirmed", minor: 9500, currency: "USD", sourceLabel: "Plaid observation · Plaid · Synthetic Bank",
    sourceEvidenceRef: `familyos://issuer-observation/${feeObservationRef}`, asOf: "2026-11-29", ownerConfirmed: true,
  });
  expect(savedRenewalRequest.externalAction).toBeUndefined();
  const renewalViolations = await new AxeBuilder({ page }).analyze();
  expect(renewalViolations.violations, JSON.stringify(renewalViolations.violations)).toEqual([]);
  expect(errors).toEqual([]);
});
