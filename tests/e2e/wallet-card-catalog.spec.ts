import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { activateControl } from "../helpers/activate-control.ts";

const origin = process.env.FAMILY_OS_ORIGIN || "http://127.0.0.1:3100";

test("W1-CATALOG-05: owner finds a card, reviews its public outline, and persists only an estimate", async ({ page, request, playwright }, testInfo) => {
  test.setTimeout(120_000);
  const catalogResponse = await request.get("/api/v1/wallet/card-catalog?q=Sapphire%20Preferred&limit=8");
  expect(catalogResponse.status()).toBe(200);
  const catalog = await catalogResponse.json();
  expect(catalog.metadata.productCount).toBe(428);
  expect(catalog.metadata.coverage).toBe("community_snapshot_not_complete");
  expect(catalog.products.some((product: { id: string }) => product.id === "us-chase-sapphire-preferred")).toBe(true);

  const anonymous = await playwright.request.newContext({ baseURL: origin, storageState: { cookies: [], origins: [] } });
  try {
    const denied = await anonymous.get("/api/v1/wallet/card-catalog?q=Sapphire%20Preferred");
    expect(denied.status()).toBe(401);
  } finally {
    await anonymous.dispose();
  }

  await page.goto("/wallet", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  await page.getByRole("searchbox", { name: "Find a card product" }).fill("Sapphire Preferred");
  const productChoice = page.getByRole("button", { name: /Chase Sapphire Preferred.*Chase.*personal.*active listing/ }).first();
  await expect(productChoice).toBeVisible({ timeout: 10_000 });
  await activateControl(page, productChoice, testInfo.project.name);
  await expect(page.getByRole("textbox", { name: "Issuer" })).toHaveValue("Chase");
  await expect(page.getByRole("textbox", { name: "Product" })).toHaveValue("Chase Sapphire Preferred® Card");
  await expect(page.getByText(/not proof of your account terms/)).toBeVisible();
  await page.getByText("Public outline · 4 benefit descriptions").click();
  await expect(page.getByText(/verify exact account terms and eligibility with the issuer/)).toBeVisible();
  await expect(page.getByText("Issuer source").first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Open issuer product page" })).toHaveAttribute("href", "https://creditcards.chase.com/rewards-credit-cards/sapphire/preferred");

  const lastFour = String(1000 + Math.floor(Math.random() * 9000));
  const lastFourInput = page.getByLabel("Last four digits (optional)");
  await lastFourInput.scrollIntoViewIfNeeded();
  const cardFormColumns = await page.locator(".wallet-cards-workspace .wallet-form").evaluate((element) => getComputedStyle(element).gridTemplateColumns.trim().split(/\s+/).length);
  expect(cardFormColumns).toBe(testInfo.project.name.includes("mobile") ? 1 : 3);
  if (testInfo.project.name.includes("mobile")) await expect(page.locator(".wallet-cards-workspace .wallet-form input").first()).toHaveCSS("font-size", "16px");
  await page.screenshot({ path: `evidence/screens/wallet-card-entry-form-${testInfo.project.name}.png` });
  await lastFourInput.fill(lastFour);
  await activateControl(page, page.getByRole("button", { name: "Save held card" }), testInfo.project.name);
  await expect(page.getByRole("status")).toContainText("Card saved from the pinned product catalog. 4 benefit review drafts prepared; terms and applicability remain unknown.");
  const recordsResponse = await request.get("/api/v1/wallet/records?recordType=card_account&limit=200");
  expect(recordsResponse.status()).toBe(200);
  const records = (await recordsResponse.json()).records as Array<{ recordRef: string; data: Record<string, unknown> }>;
  const saved = records.find((record) => record.data.lastFour === lastFour);
  expect(saved?.data.catalogProductId).toBe("us-chase-sapphire-preferred");
  expect(saved?.data.catalogSnapshotVersion).toBe("opencard-db@0.4.2");
  expect(saved?.data.annualFee).toMatchObject({ status: "estimated", value: { minor: 9500, currency: "USD" } });
  expect((saved?.data.catalogBenefitOutlines as unknown[]).length).toBe(4);
  const benefitWorkspace = await (await request.get("/api/v1/wallet/benefits?limit=100")).json();
  const preparedDrafts = benefitWorkspace.benefits.filter((item: { rule: { accountId: string; catalogHint?: { productId: string; applicability: string }; status: string; ownerConfirmedTerms: boolean } }) => item.rule.accountId === saved?.recordRef);
  expect(preparedDrafts).toHaveLength(4);
  expect(preparedDrafts.every((item: { rule: { catalogHint?: { productId: string; applicability: string }; status: string; ownerConfirmedTerms: boolean } }) =>
    item.rule.catalogHint?.productId === "us-chase-sapphire-preferred" && item.rule.catalogHint.applicability === "unknown" && item.rule.status === "unknown" && item.rule.ownerConfirmedTerms === false)).toBe(true);
  const savedCard = page.locator(".wallet-card-row").filter({ hasText: lastFour });
  await savedCard.locator(".wallet-card-catalog-outline > summary").click();
  await expect(savedCard.getByText("insurance · Issuer source").first()).toBeVisible();
  const references = savedCard.locator(".wallet-card-catalog-outline details a[target='_blank']");
  await expect(savedCard.getByText("Other cited sources")).toBeVisible();
  expect(await references.count()).toBeGreaterThan(0);
  for (const reference of await references.all()) await expect(reference).toHaveAttribute("href", /^https:\/\//);
  await savedCard.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `evidence/screens/wallet-card-catalog-${testInfo.project.name}.png` });
});

test("W1-CATALOG-07: a pinned public issuer URL with a long path identifier remains scoped and card saving works", async ({ page, request }, testInfo) => {
  const productResponse = await request.get("/api/v1/wallet/card-catalog?q=AARP%20Essential%20Rewards&limit=8");
  expect(productResponse.status()).toBe(200);
  const product = (await productResponse.json()).products.find((item: { id: string }) => item.id === "us-barclays-aarp-essential-rewards");
  const officialUrl = "https://cards.barclaycardus.com/banking/credit-card/aarp/mastercard-world/co-brand-partner-site/f4556161-509f-4c39-9c6c-757c24490e9d/";
  const citedUrl = "https://www.aarp.org/membership/benefits/finance/aarp-essential-rewards-mastercard-from-barclays/";
  expect(product).toMatchObject({ status: "active", officialUrl, officialUrlWithheld: false, sourceCount: 2, sourceOmissionCount: 0 });
  expect(product.sources).toEqual([citedUrl, officialUrl]);

  await page.goto("/wallet", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  await page.getByRole("searchbox", { name: "Find a card product" }).fill("AARP Essential Rewards");
  const productChoice = page.getByRole("button", { name: /AARP® Essential Rewards Mastercard® from Barclays.*Barclays.*active listing/ }).first();
  await expect(productChoice).toBeVisible({ timeout: 10_000 });
  await activateControl(page, productChoice, testInfo.project.name);
  await page.getByText("Public outline · 6 benefit descriptions").click();
  await expect(page.getByRole("note")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open issuer product page" })).toHaveAttribute("href", officialUrl);
  const accessibility = await new AxeBuilder({ page }).include("[aria-labelledby='card-catalog-title']").analyze();
  expect(accessibility.violations, JSON.stringify(accessibility.violations)).toEqual([]);
  await page.screenshot({ path: `evidence/screens/wallet-card-catalog-pinned-issuer-url-${testInfo.project.name}.png`, animations: "disabled", caret: "hide" });

  const lastFour = String(1000 + Math.floor(Math.random() * 9000));
  await page.getByLabel("Last four digits (optional)").fill(lastFour);
  await activateControl(page, page.getByRole("button", { name: "Save held card" }), testInfo.project.name);
  await expect(page.getByRole("status")).toContainText("Card saved from the pinned product catalog.");
  const recordsResponse = await request.get("/api/v1/wallet/records?recordType=card_account&limit=200");
  expect(recordsResponse.status()).toBe(200);
  const saved = (await recordsResponse.json()).records.find((item: { data: Record<string, unknown> }) => item.data.lastFour === lastFour);
  expect(saved?.data).toMatchObject({
    catalogProductId: "us-barclays-aarp-essential-rewards",
    catalogOfficialUrl: officialUrl,
    catalogOfficialUrlWithheld: false,
    catalogSourceCount: 2,
    catalogSourceOmissionCount: 0,
    catalogSources: product.sources,
  });
  expect(saved?.data.catalogOfficialUrl).toBe(officialUrl);
  await page.screenshot({ path: `evidence/screens/wallet-card-catalog-pinned-issuer-url-saved-${testInfo.project.name}.png`, animations: "disabled" });
});

test("W1-DISCOVERY-01: exact issuer account names prefill one held card while ambiguous matches remain exceptions", async ({ page, request, playwright }, testInfo) => {
  const exactAccountRef = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const ambiguousAccountRef = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  const issuerOnlyAccountRef = "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";
  const corroboratedAccountRef = "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
  const summaryResponse = await request.get("/api/v1/wallet/issuer-transactions?summary=card_accounts&limit=20");
  expect(summaryResponse.status()).toBe(200);
  const emptySummary = await summaryResponse.json();
  expect(emptySummary).toMatchObject({ totalAccountCount: 0, scannedObservationCount: 0, historyTruncated: false, sourceCoverage: "unknown" });
  expect(Object.keys(emptySummary).sort()).toEqual([
    "accounts", "authorizedObservationCount", "catalogVersion", "historyTruncated", "moreAccounts",
    "scannedObservationCount", "sourceCoverage", "totalAccountCount",
  ]);
  expect((await request.get("/api/v1/wallet/issuer-transactions?limit=101")).status()).toBe(400);
  expect((await request.get("/api/v1/wallet/issuer-transactions?summary=card_accounts&limit=20&cursor=ignored")).status()).toBe(400);
  const anonymous = await playwright.request.newContext({ baseURL: origin, storageState: { cookies: [], origins: [] } });
  try {
    const denied = await anonymous.get("/api/v1/wallet/issuer-transactions?summary=card_accounts&limit=20");
    expect(denied.status()).toBe(401);
  } finally {
    await anonymous.dispose();
  }
  await page.route("**/api/v1/connectors/plaid", (route) => route.request().method() === "GET"
    ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      configured: true,
      connectors: [{ connectorId: "synthetic-plaid-connection", status: "connected", sourceLabel: "Plaid · Synthetic Bank", lastSuccessfulReadAt: "2026-12-01T10:00:00.000Z" }],
    }) })
    : route.continue());
  const product = (await (await request.get("/api/v1/wallet/card-catalog?q=Sapphire%20Preferred")).json()).products
    .find((item: { id: string }) => item.id === "us-chase-sapphire-preferred");
  await page.route("**/api/v1/wallet/issuer-transactions?summary=card_accounts&limit=20", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({
      coverage: "unknown", totalAccountCount: 4, moreAccounts: false, scannedObservationCount: 2_501,
      authorizedObservationCount: 2_500, historyTruncated: false, sourceCoverage: "unknown", catalogVersion: "opencard-db@0.4.2",
      accounts: [
        { observationRef: "86666666-6666-4666-8666-666666666602", issuerAccountRef: exactAccountRef, accountName: "Chase Sapphire Preferred", accountMask: "1234", status: "candidate", product, reason: "Exact product-name match; issuer account ownership and account terms remain unverified.", observedAt: "2026-12-03T10:00:00.000Z", sourceLabel: "Plaid · Synthetic Bank", observationCount: 2, observedNames: ["Chase Sapphire Preferred"] },
        { observationRef: "86666666-6666-4666-8666-666666666603", issuerAccountRef: ambiguousAccountRef, accountName: "Business Platinum Card", accountMask: "2211", status: "ambiguous", product: null, reason: "Observed account names do not resolve to one exact product.", observedAt: "2026-12-03T09:00:00.000Z", sourceLabel: "Plaid · Synthetic Bank", observationCount: 2, observedNames: ["Business Platinum Card", "Platinum Card"] },
        { observationRef: "86666666-6666-4666-8666-666666666604", issuerAccountRef: issuerOnlyAccountRef, accountName: "Chase Credit Card", accountMask: "9922", status: "issuer_only", product: null, reason: "Issuer is identifiable, but the product variant is not", observedAt: "2026-12-03T08:00:00.000Z", sourceLabel: "Plaid · Synthetic Bank", observationCount: 1, observedNames: ["Chase Credit Card"] },
        { observationRef: "86666666-6666-4666-8666-666666666605", issuerAccountRef: corroboratedAccountRef, accountName: "Chase Sapphire Preferred", accountMask: "7744", status: "candidate", match: "normalized_product_name_with_issuer_history", product, reason: "One exact product name is supported by other observed names for the same issuer; ownership and account terms remain unverified.", observedAt: "2026-12-02T10:00:00.000Z", sourceLabel: "Plaid · Synthetic Bank", observationCount: 2, observedNames: ["Chase Sapphire Preferred", "Chase Credit Card"] },
      ],
    }),
  }));

  await page.goto("/wallet", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  const discovery = page.getByRole("region", { name: "Matches from issuer activity" });
  await expect(discovery).toBeVisible();
  await expect(discovery.getByText("4 credit accounts across 2,501 saved transactions · source coverage unknown")).toBeVisible();
  await expect(discovery.getByRole("button", { name: "Confirm held card" })).toHaveCount(2);
  await expect(discovery).toContainText("Business Platinum Card");
  await expect(discovery).toContainText("Ambiguous match");
  await expect(discovery).toContainText(/Issuer only · Issuer is identifiable, but the product variant is not/);
  await expect(discovery).toContainText("One exact product name; other observed names identify the same issuer.");
  const violations = await new AxeBuilder({ page }).include("[aria-labelledby='card-issuer-discovery-title']").analyze();
  expect(violations.violations, JSON.stringify(violations.violations)).toEqual([]);
  await page.screenshot({ path: `evidence/screens/wallet-card-source-discovery-${testInfo.project.name}.png` });

  const exactRow = discovery.locator("li").filter({ hasText: "••1234" });
  const confirm = exactRow.getByRole("button", { name: "Confirm held card" });
  if (testInfo.project.name.endsWith("mobile")) {
    await confirm.focus();
    await confirm.press("Enter");
  } else await activateControl(page, confirm, testInfo.project.name);
  await expect(page.getByRole("status")).toContainText("Held card confirmed from an exact issuer-name match.");
  const recordsResponse = await request.get("/api/v1/wallet/records?recordType=card_account&limit=200");
  expect(recordsResponse.status()).toBe(200);
  const records = (await recordsResponse.json()).records as Array<{ data: Record<string, unknown> }>;
  const saved = records.find((record) => record.data.issuerAccountRef === exactAccountRef);
  expect(saved?.data.catalogProductId).toBe("us-chase-sapphire-preferred");
  expect(saved?.data.lastFour).toBe("1234");
  expect(saved?.data.issuer).toMatchObject({ status: "owner_confirmed", value: "Chase" });
  expect(saved?.data.product).toMatchObject({ status: "owner_confirmed", value: "Chase Sapphire Preferred® Card" });
  expect(saved?.data.issuerDiscoveryObservationRef).toBe("86666666-6666-4666-8666-666666666602");
  expect(saved?.data.annualFee).toMatchObject({ status: "estimated", value: { minor: 9500, currency: "USD" } });
  expect(saved?.data.eligibility).toMatchObject({ status: "unknown" });
  expect(saved?.data.bonus).toMatchObject({ status: "unknown" });
  await expect(exactRow.getByText("In your card list")).toBeVisible();
  const corroboratedRow = discovery.locator("li").filter({ hasText: "••7744" });
  await activateControl(page, corroboratedRow.getByRole("button", { name: "Confirm held card" }), testInfo.project.name);
  await expect(corroboratedRow.getByText("In your card list")).toBeVisible();
  const corroboratedRecordsResponse = await request.get("/api/v1/wallet/records?recordType=card_account&limit=200");
  const corroboratedRecords = (await corroboratedRecordsResponse.json()).records as Array<{ data: Record<string, unknown> }>;
  const corroboratedSaved = corroboratedRecords.find((record) => record.data.issuerAccountRef === corroboratedAccountRef);
  expect(corroboratedSaved?.data.lastFour).toBe("7744");
  expect(corroboratedSaved?.data.issuerDiscoveryObservationRef).toBe("86666666-6666-4666-8666-666666666605");
});

test("W1-DISCOVERY-02: issuer-history bound is explicit when older saved transactions remain unchecked", async ({ page }, testInfo) => {
  await page.route("**/api/v1/connectors/plaid", (route) => route.request().method() === "GET"
    ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      configured: true,
      connectors: [{ connectorId: "synthetic-plaid-connection", status: "connected", sourceLabel: "Plaid · Synthetic Bank", lastSuccessfulReadAt: "2026-12-01T10:00:00.000Z" }],
    }) })
    : route.continue());
  await page.route("**/api/v1/wallet/issuer-transactions?summary=card_accounts&limit=20", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({
      accounts: [], totalAccountCount: 0, moreAccounts: false, scannedObservationCount: 25_000,
      authorizedObservationCount: 25_000, historyTruncated: true, sourceCoverage: "unknown", catalogVersion: "opencard-db@0.4.2",
    }),
  }));
  await page.goto("/wallet", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  const discovery = page.getByRole("region", { name: "Matches from issuer activity" });
  await expect(discovery).toBeVisible();
  await expect(discovery.getByText("0 credit accounts across 25,000 saved transactions · source coverage unknown")).toBeVisible();
  await expect(discovery.getByText("Stopped after 25,000 saved observations; older activity was not scanned.")).toBeVisible();
  await expect(discovery.getByText("How matching works")).toHaveCount(0);
  await page.screenshot({ path: `evidence/screens/wallet-card-source-discovery-truncated-${testInfo.project.name}.png` });
});
