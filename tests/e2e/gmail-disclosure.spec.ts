import { activateControl } from "../helpers/activate-control.ts";
import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";


const origin = process.env.FAMILY_OS_ORIGIN || "http://127.0.0.1:3100";

test("T-PL038-GMAIL-DISCLOSURE-01 PL038, PL043-PL046, PL050: Gmail stays disabled without owner configuration and displays data use before consent", async ({ page, request, playwright }, testInfo) => {
  const statusResponse = await request.get("/api/v1/connectors/google-gmail");
  expect(statusResponse.status()).toBe(200);
  const status = await statusResponse.json();
  expect(status).toMatchObject({
    configured: false,
    disclosureVersion: "gmail-readonly-data-use-v6",
    requestedScope: "https://www.googleapis.com/auth/gmail.readonly",
    coverage: "unknown",
  });
  expect(Array.isArray(status.connectors)).toBe(true);
  const importsResponse = await request.get("/api/v1/connectors/google-gmail/imports?limit=25");
  expect(importsResponse.status()).toBe(200);
  const imports = await importsResponse.json();
  expect(imports.coverage).toBe("unknown");
  expect(Array.isArray(imports.imports)).toBe(true);
  expect(imports.nextCursor === null || typeof imports.nextCursor === "string").toBe(true);
  expect((await request.get("/api/v1/connectors/google-gmail/imports?limit=1000")).status()).toBe(400);
  expect((await request.get("/api/v1/connectors/google-gmail/imports?cursor=not-a-cursor")).status()).toBe(400);
  expect((await request.get("/api/v1/connectors/google-gmail/imports/not-an-import")).status()).toBe(404);

  const anonymous = await playwright.request.newContext({ baseURL: origin, storageState: { cookies: [], origins: [] } });
  try {
    expect((await anonymous.get("/api/v1/connectors/google-gmail")).status()).toBe(401);
    expect((await anonymous.get("/api/v1/connectors/google-gmail/imports")).status()).toBe(401);
    expect((await anonymous.get("/api/v1/connectors/google-gmail/imports/not-an-import")).status()).toBe(401);
    expect((await anonymous.post("/api/v1/connectors/google-gmail", {
      headers: { origin, "content-type": "application/json" },
      data: { confirmed: true, query: "from:amazon.com" },
    })).status()).toBe(401);
    expect((await anonymous.post("/api/v1/connectors/google-gmail/account-mapping", {
      headers: { origin, "content-type": "application/json" },
      data: { connectorId: "00000000-0000-4000-8000-000000000001", confirmed: true, accountLabel: "Household" },
    })).status()).toBe(401);
    expect((await anonymous.delete("/api/v1/connectors/google-gmail/account-mapping", {
      headers: { origin, "content-type": "application/json" },
      data: { connectorId: "00000000-0000-4000-8000-000000000001", confirmed: true },
    })).status()).toBe(401);
  } finally { await anonymous.dispose(); }

  expect((await request.post("/api/v1/connectors/google-gmail/account-mapping", {
    headers: { origin: "https://attacker.example", "content-type": "application/json" },
    data: { connectorId: "00000000-0000-4000-8000-000000000001", confirmed: true, accountLabel: "Household" },
  })).status()).toBe(403);
  expect((await request.post("/api/v1/connectors/google-gmail/account-mapping", {
    headers: { origin, "content-type": "application/json" },
    data: { connectorId: "bad-id", confirmed: true, accountLabel: "Household" },
  })).status()).toBe(400);

  const invalidStart = await request.post("/api/v1/connectors/google-gmail", {
    headers: { origin, "content-type": "application/json" },
    data: { confirmed: true, query: "from:amazon.com" },
  });
  expect(invalidStart.status()).toBe(400);
  const invalidAutomationPreference = await request.post("/api/v1/connectors/google-gmail", {
    headers: { origin, "content-type": "application/json" },
    data: { confirmed: true, disclosureVersion: "gmail-readonly-data-use-v6", query: "from:amazon.com", automaticEventObservations: "yes" },
  });
  expect(invalidAutomationPreference.status()).toBe(400);
  const invalidQrPreference = await request.post("/api/v1/connectors/google-gmail", {
    headers: { origin, "content-type": "application/json" },
    data: { confirmed: true, disclosureVersion: "gmail-readonly-data-use-v6", query: "from:amazon.com", automaticReturnQrImages: "yes" },
  });
  expect(invalidQrPreference.status()).toBe(400);
  const invalidJpegPreference = await request.post("/api/v1/connectors/google-gmail", {
    headers: { origin, "content-type": "application/json" },
    data: { confirmed: true, disclosureVersion: "gmail-readonly-data-use-v6", query: "from:amazon.com", automaticReturnQrJpegs: "yes" },
  });
  expect(invalidJpegPreference.status()).toBe(400);

  const externalRequests: string[] = [];
  page.on("request", (entry) => { if (entry.url().startsWith("https://accounts.google.com/")) externalRequests.push(entry.url()); });
  const pageStatusResponse = page.waitForResponse((response) => response.request().method() === "GET" && new URL(response.url()).pathname === "/api/v1/connectors/google-gmail");
  const pageImportsResponse = page.waitForResponse((response) => response.request().method() === "GET" && new URL(response.url()).pathname === "/api/v1/connectors/google-gmail/imports");
  await page.goto("/integrations");
  const [visibleStatusResponse, visibleImportsResponse] = await Promise.all([pageStatusResponse, pageImportsResponse]);
  await expect(page.getByTestId("system-worker-status")).toBeVisible();
  expect(visibleStatusResponse.status()).toBe(200);
  expect(visibleImportsResponse.status()).toBe(200);
  const visibleStatus = await visibleStatusResponse.json();
  const visibleImports = await visibleImportsResponse.json();
  await expect(page.getByRole("heading", { name: "Sources and coverage" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Gmail read-only import" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Imported messages" })).toBeVisible();
  if (visibleImports.imports.length === 0) await expect(page.getByRole("heading", { name: "No matching messages imported" })).toBeVisible();
  else await expect(page.locator(".import-card")).toHaveCount(visibleImports.imports.length);
  await expect(page.getByText(/Read-only inbox access/)).toBeVisible();
  await expect(page.getByText(/profile address is encrypted to prevent duplicate mailbox connections/)).toBeVisible();
  const disclosure = page.locator(".gmail-disclosure-details");
  const disclosureToggle = disclosure.locator("summary");
  await expect(disclosureToggle).toBeVisible();
  await expect(disclosureToggle).toHaveText("Review access, retention and action limits");
  await expect(disclosureToggle).toHaveCSS("min-height", "44px");
  const collapsedCue = await disclosureToggle.evaluate((summary) => {
    const cue = getComputedStyle(summary, "::after");
    return { content: cue.content, transform: cue.transform };
  });
  expect(collapsedCue.content).not.toBe("none");
  expect(collapsedCue.content).not.toBe("normal");
  await expect(page.locator(".gmail-disclosure")).toHaveScreenshot("gmail-disclosure-collapsed.png", { animations: "disabled" });
  const disclosureConsent = page.getByLabel(/I have read this disclosure/);
  await expect(disclosureConsent).toBeDisabled();
  await mkdir("evidence/screens", { recursive: true });
  await disclosure.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `evidence/screens/gmail-disclosure-initial-${testInfo.project.name}.png`, fullPage: !testInfo.project.name.endsWith("mobile") });
  await activateControl(page, disclosureToggle, testInfo.project.name);
  await expect(disclosure).toHaveAttribute("open", "");
  await expect.poll(() => disclosureToggle.evaluate((summary) => getComputedStyle(summary, "::after").transform)).not.toBe(collapsedCue.transform);
  await expect(page.locator(".gmail-disclosure")).toHaveScreenshot("gmail-disclosure-expanded.png", { animations: "disabled" });
  await expect(page.getByText("Google grants mailbox-wide read-only scope")).toBeVisible();
  await expect(page.getByText(/Raw mail is discarded by default/)).toBeVisible();
  await expect(disclosureConsent).toBeEnabled();
  await expect(page.getByText(/QR text is discarded/)).toBeVisible();
  await expect(page.getByText(/Visible text outside the QR is not screened/)).toBeVisible();
  await disclosure.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `evidence/screens/gmail-disclosure-expanded-${testInfo.project.name}.png`, fullPage: !testInfo.project.name.endsWith("mobile") });
  const automaticConsent = page.getByLabel(/Automatically capture supported Amazon confirmations/);
  await expect(automaticConsent).not.toBeChecked();
  await expect(page.getByText("Complete, consistent messages are saved as private, unverified orders. Incomplete or conflicting facts stay in review; you choose keep or return for each item.")).toBeVisible();
  if (testInfo.project.name.endsWith("mobile")) {
    const touchLabel = automaticConsent.locator("xpath=..");
    expect(await touchLabel.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  }
  await activateControl(page, automaticConsent, testInfo.project.name, "check");
  await expect(automaticConsent).toBeChecked();
  const eventConsent = page.getByLabel(/Retain order and return evidence automatically/);
  await expect(eventConsent).not.toBeChecked();
  await expect(page.getByText(/return-label PDFs with readable text/)).toBeVisible();
  await activateControl(page, eventConsent, testInfo.project.name, "check");
  await expect(eventConsent).toBeChecked();
  const qrConsent = page.getByLabel(/Also retain Amazon return QR PNGs/);
  const jpegConsent = page.getByLabel(/Also retain Amazon return QR JPEGs/);
  await expect(qrConsent).not.toBeChecked();
  await expect(qrConsent).toBeEnabled();
  await expect(jpegConsent).not.toBeChecked();
  await expect(jpegConsent).toBeEnabled();
  await expect(qrConsent.locator("xpath=..")).toContainText("Original stays encrypted and private; QR text is never saved.");
  await expect(jpegConsent.locator("xpath=..")).toContainText("Separate opt-in. One exact-order JPG/JPEG");
  await activateControl(page, qrConsent, testInfo.project.name, "check");
  await expect(qrConsent).toBeChecked();
  await activateControl(page, jpegConsent, testInfo.project.name, "check");
  await expect(jpegConsent).toBeChecked();
  await eventConsent.uncheck();
  await expect(qrConsent).not.toBeChecked();
  await expect(qrConsent).toBeDisabled();
  await expect(jpegConsent).not.toBeChecked();
  await expect(jpegConsent).toBeDisabled();
  await activateControl(page, eventConsent, testInfo.project.name, "check");
  await activateControl(page, qrConsent, testInfo.project.name, "check");
  await activateControl(page, jpegConsent, testInfo.project.name, "check");
  await expect(qrConsent).toBeChecked();
  await expect(jpegConsent).toBeChecked();
  const jpegLabel = jpegConsent.locator("xpath=..");
  await jpegLabel.scrollIntoViewIfNeeded();
  await expect(jpegConsent.locator("xpath=..")).toContainText("Visible text is not screened.");
  await expect(jpegLabel).toBeInViewport();
  if (testInfo.project.name.endsWith("mobile")) {
    expect(await qrConsent.locator("xpath=..").evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    expect(await jpegConsent.locator("xpath=..").evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    const fitAboveMobileNavigation = await jpegLabel.evaluate((element) => {
      const label = element.getBoundingClientRect();
      const navigation = document.querySelector(".mobile-nav")?.getBoundingClientRect();
      return label.top >= 0 && label.bottom <= (navigation?.top ?? window.innerHeight);
    });
    expect(fitAboveMobileNavigation).toBe(true, "the complete JPEG consent and disclosure must clear the fixed bottom navigation after scrolling");
  }
  await page.screenshot({ path: `evidence/screens/gmail-order-auto-consent-${testInfo.project.name}.png`, animations: "disabled" });
  if (visibleStatus.connectors.length === 0) await expect(page.getByRole("heading", { name: "No Gmail connection" })).toBeVisible();
  else await expect(page.locator(".gmail-status")).toHaveCount(visibleStatus.connectors.length);
  await expect(page.getByRole("link", { name: "Open private file import inbox" })).toHaveAttribute("href", "/inbox");
  const query = page.getByLabel("Gmail search query to review");
  await expect(query).toHaveValue("category:purchases OR from:amazon.com OR from:ups.com OR from:fedex.com OR from:usps.com OR from:dhl.com");
  await query.fill("from:amazon.com OR from:ups.com");
  await activateControl(page, disclosureConsent, testInfo.project.name, "check");
  const continueButton = page.getByRole("button", { name: "Continue to Google authorization" });
  await expect(continueButton).toBeDisabled();
  expect(externalRequests).toEqual([]);
  const width = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, viewport: window.innerWidth }));
  expect(width.page).toBeLessThanOrEqual(width.viewport + 1);
  await page.screenshot({ path: `evidence/screens/gmail-consent-selected-${testInfo.project.name}.png` });
  await activateControl(page, disclosureToggle, testInfo.project.name);
  await expect(disclosure).not.toHaveAttribute("open", "");
  await expect(page.getByText(/Read-only inbox access/)).toBeVisible();
  await disclosure.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `evidence/screens/gmail-disclosure-collapsed-after-consent-${testInfo.project.name}.png` });
});

test("T-PL093-GMAIL-MULTI-ACCOUNT-02: multiple mailbox status stays private and the Integrations desktop layout uses two purposeful columns", async ({ page }, testInfo) => {
  const summary = {
    configured: true,
    disclosureVersion: "gmail-readonly-data-use-v6",
    requestedScope: "https://www.googleapis.com/auth/gmail.readonly",
    coverage: "unknown",
    connectors: [
      {
        connectorId: "11111111-1111-4111-8111-111111111111", sourceAccountId: "a1111111-1111-4111-8111-111111111111",
        sourceOwnerRole: "owner", provider: "google-gmail", authorizationKind: "owner_oauth",
        capabilities: ["email.order", "email.refund", "email.return", "email.source_message"],
        permittedUseRef: "gmail_readonly_import", recordedCostMinor: 0, recordedCostCurrency: "USD",
        sourceConsentActive: true, status: "connected", lastPollAt: null, lastAttemptAt: null, lastSuccessfulReadAt: null,
        coverage: "unknown", providerRevocationStatus: "not_requested", disclosureVersion: "gmail-readonly-data-use-v6",
        automaticPurchaseReviews: true, automaticEventObservations: true, amazonAccountMapping: null,
        automaticReturnQrImages: false, automaticReturnQrJpegs: false,
      },
      {
        connectorId: "22222222-2222-4222-8222-222222222222", sourceAccountId: "b2222222-2222-4222-8222-222222222222",
        sourceOwnerRole: "owner", provider: "google-gmail", authorizationKind: "owner_oauth",
        capabilities: ["email.order", "email.refund", "email.return", "email.source_message"],
        permittedUseRef: "gmail_readonly_import", recordedCostMinor: 0, recordedCostCurrency: "USD",
        sourceConsentActive: true, status: "connected", lastPollAt: null, lastAttemptAt: null, lastSuccessfulReadAt: null,
        coverage: "unknown", providerRevocationStatus: "not_requested", disclosureVersion: "gmail-readonly-data-use-v6",
        automaticPurchaseReviews: true, automaticEventObservations: true,
        automaticReturnQrImages: true, automaticReturnQrJpegs: true,
        amazonAccountMapping: { mappingRef: "synthetic-mapping-0002", amazonAccountLabel: "Household Amazon", state: "active", createdAt: "2026-12-01T12:00:00.000Z", revokedAt: null },
      },
    ],
  };
  await page.route("**/api/v1/connectors/google-gmail", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(summary) }));
  await page.route("**/api/v1/connectors/google-gmail/imports?limit=25", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ imports: [], nextCursor: null, coverage: "unknown" }) }));
  await page.goto("/integrations");
  await expect(page.getByRole("heading", { name: "Sources and coverage" })).toBeVisible();
  await expect(page.getByText("Gmail source a11111", { exact: true })).toBeVisible();
  await expect(page.locator(".gmail-status strong").filter({ hasText: "Household Amazon" })).toBeVisible();
  await expect(page.locator(".gmail-status")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Add another Gmail mailbox" })).toBeVisible();
  await expect(page.getByText(/@example\.test/)).toHaveCount(0, "provider mailbox addresses are never rendered into the source register");
  await mkdir("evidence/screens", { recursive: true });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `evidence/screens/gmail-multi-account-ui-${testInfo.project.name}.png`, animations: "disabled" });

  const disclosure = page.locator(".gmail-disclosure-details");
  await disclosure.locator("summary").click();
  const authorizationConsent = page.getByLabel(/I have read this disclosure/);
  await expect(authorizationConsent).toBeEnabled();
  await authorizationConsent.check();
  await expect(page.getByRole("button", { name: "Add another Gmail mailbox" })).toBeEnabled();
  const sourceRegister = page.locator("[data-testid='gmail-source-register']").first();
  const sourceSummary = sourceRegister.locator("summary");
  const isMobile = testInfo.project.name.endsWith("mobile");
  expect(await sourceSummary.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  if (isMobile) await sourceSummary.click();
  else {
    await sourceSummary.focus();
    await expect(sourceSummary).toBeFocused();
    await sourceSummary.press("Enter");
  }
  await expect(sourceRegister).toHaveAttribute("open", "");
  await expect(sourceRegister.locator("dl")).toBeVisible();

  const trackCount = await page.locator(".gmail-workspace").evaluate((element) => getComputedStyle(element).gridTemplateColumns.trim().split(/\s+/).length);
  expect(trackCount).toBe(isMobile ? 1 : 2);
  await page.locator(".gmail-status-section").scrollIntoViewIfNeeded();
  await page.screenshot({ path: `evidence/screens/gmail-multi-account-sources-${testInfo.project.name}.png`, animations: "disabled" });
});

test("T-PL093-GMAIL-MEMBER-01 PL093: an invited member sees the own-mailbox privacy boundary and an empty private source register", async ({ browser, request }, testInfo) => {
  const email = `gmail-member-${randomUUID()}@familyos.test`;
  const invitationResponse = await request.post("/api/v1/household/invites", {
    headers: { origin, "content-type": "application/json" },
    data: { email, role: "member" },
  });
  expect(invitationResponse.status()).toBe(201);
  const invitation = await invitationResponse.json();

  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    const signup = await context.request.post(`${origin}/api/auth/sign-up/email`, {
      headers: { origin, "content-type": "application/json" },
      data: {
        inviteToken: invitation.invitation.token,
        name: "Synthetic Gmail Member",
        email,
        password: "Synthetic-Gmail-Member-Password-001!",
      },
    });
    expect(signup.status()).toBe(200);
    expect(await (await context.request.get(`${origin}/api/v1/session`)).json()).toMatchObject({
      selectedHousehold: { displayName: "Synthetic Home", role: "member" },
    });

    const statusResponse = await context.request.get(`${origin}/api/v1/connectors/google-gmail`);
    expect(statusResponse.status()).toBe(200);
    expect(await statusResponse.json()).toMatchObject({ configured: false, coverage: "unknown", connectors: [] });

    const page = await context.newPage();
    const householdHealthRequests: string[] = [];
    page.on("request", (entry) => {
      if (new URL(entry.url()).pathname === "/api/v1/admin/system-health") householdHealthRequests.push(entry.url());
    });
    await page.goto(`${origin}/integrations`);
    await expect(page.locator("[data-testid='system-health']")).toHaveCount(0);
    await expect(page.getByRole("note")).toHaveText("Worker and household-wide source health are visible to the household owner.");
    expect(householdHealthRequests).toEqual([], "members must not request owner-only health data");
    await expect(page.getByRole("heading", { name: "Gmail read-only import" })).toBeVisible();
    await expect(page.getByText("Owners and members can connect only their own mailbox. Imports stay private until explicitly shared.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "No Gmail connection" })).toBeVisible();
    await expect(page.getByText(/No mailbox access has been granted/)).toBeVisible();
    const width = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, viewport: window.innerWidth }));
    expect(width.page).toBeLessThanOrEqual(width.viewport + 1);
    await mkdir("evidence/screens", { recursive: true });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: `evidence/screens/gmail-member-private-source-${testInfo.project.name}.png`, fullPage: !testInfo.project.name.endsWith("mobile") });
  } finally { await context.close(); }
});
