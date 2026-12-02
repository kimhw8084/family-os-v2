import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { join } from "node:path";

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
