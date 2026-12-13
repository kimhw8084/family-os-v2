import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { activateControl } from "../helpers/activate-control.ts";

const origin = process.env.FAMILY_OS_ORIGIN || "http://127.0.0.1:3100";

test("W1-CATALOG-05: owner finds a card, reviews its public outline, and persists only an estimate", async ({ page, request, playwright }, testInfo) => {
  test.setTimeout(120_000);
  const catalogResponse = await request.get("/api/v1/wallet/card-catalog?q=Sapphire%20Preferred&limit=8");
  expect(catalogResponse.status()).toBe(200);
  const catalog = await catalogResponse.json();
  expect(catalog.metadata.productCount).toBe(429);
  expect(catalog.metadata.communitySnapshotProductCount).toBe(428);
  expect(catalog.metadata.issuerCuratedProductCount).toBe(1);
  expect(catalog.metadata.coverage).toBe("community_snapshot_with_issuer_curated_additions");
  expect(catalog.products.some((product: { id: string }) => product.id === "us-chase-sapphire-preferred")).toBe(true);
  const preferredProduct = catalog.products.find((product: { id: string }) => product.id === "us-chase-sapphire-preferred");
  const expectedBenefitCount = preferredProduct.benefits.length;
  expect(expectedBenefitCount).toBe(18);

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
  await page.getByText(`Public outline · ${expectedBenefitCount} benefit descriptions`).click();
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
  await expect(page.getByRole("status")).toContainText(`Card saved from the pinned product catalog. ${expectedBenefitCount} benefit review drafts prepared; terms and applicability remain unknown.`);
  const recordsResponse = await request.get("/api/v1/wallet/records?recordType=card_account&limit=200");
  expect(recordsResponse.status()).toBe(200);
  const records = (await recordsResponse.json()).records as Array<{ recordRef: string; data: Record<string, unknown> }>;
  const saved = records.find((record) => record.data.lastFour === lastFour);
  expect(saved?.data.catalogProductId).toBe("us-chase-sapphire-preferred");
  expect(saved?.data.catalogSnapshotVersion).toBe("opencard-db@0.4.2");
  expect(saved?.data.annualFee).toMatchObject({ status: "estimated", value: { minor: 9500, currency: "USD" } });
  expect((saved?.data.catalogBenefitOutlines as unknown[]).length).toBe(expectedBenefitCount);
  const benefitWorkspace = await (await request.get("/api/v1/wallet/benefits?limit=100")).json();
  const preparedDrafts = benefitWorkspace.benefits.filter((item: { rule: { accountId: string; catalogHint?: { productId: string; applicability: string }; status: string; ownerConfirmedTerms: boolean } }) => item.rule.accountId === saved?.recordRef);
  expect(preparedDrafts).toHaveLength(expectedBenefitCount);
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

test("A1-CATALOG-MYLOWES-01: issuer-curated Synchrony product keeps its own source through private benefit preparation", async ({ page, request }, testInfo) => {
  const catalogResponse = await request.get("/api/v1/wallet/card-catalog?q=MyLowe%E2%80%99s%20PRO%20Rewards%20American%20Express&limit=8");
  expect(catalogResponse.status()).toBe(200);
  const catalog = await catalogResponse.json();
  const product = catalog.products.find((item: { id: string }) => item.id === "us-synchrony-mylowes-pro-rewards-amex");
  expect(product).toMatchObject({
    catalogSourceId: "family-os-issuer-curated@2026-12-13",
    name: "MyLowe’s PRO Rewards American Express Card",
    issuer: "Synchrony Bank",
    issuerId: "synchrony",
    segment: "business",
    status: "active",
    annualFee: null,
    signupBonus: null,
    sourceCount: 3,
  });
  expect(product.benefits).toHaveLength(4);

  await page.goto("/wallet", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  const search = page.getByRole("searchbox", { name: "Find a card product" });
  await search.fill("MyLowe’s PRO Rewards American Express");
  const productChoice = page.getByRole("button", { name: /MyLowe’s PRO Rewards American Express Card.*Synchrony Bank.*business.*active listing/ });
  await expect(productChoice).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText(/428 community products \+ 1 issuer-curated addition/)).toBeVisible();
  await activateControl(page, productChoice, testInfo.project.name);
  await expect(page.getByRole("textbox", { name: "Issuer" })).toHaveValue("Synchrony Bank");
  await expect(page.getByRole("textbox", { name: "Product" })).toHaveValue("MyLowe’s PRO Rewards American Express Card");
  await expect(page.getByText(/not proof of your account terms/)).toBeVisible();
  await page.getByText("Public outline · 4 benefit descriptions").click();
  await expect(page.getByRole("link", { name: "Open issuer product page" })).toHaveAttribute("href", "https://businessapply.syf.com/cs/groups/public/documents/eb_tcdoc/CML/eb061339.html");

  const lastFour = String(1000 + Math.floor(Math.random() * 9000));
  await page.getByLabel("Last four digits (optional)").fill(lastFour);
  await activateControl(page, page.getByRole("button", { name: "Save held card" }), testInfo.project.name);
  await expect(page.getByRole("status")).toContainText("4 benefit review drafts prepared; terms and applicability remain unknown.");
  const records = (await (await request.get("/api/v1/wallet/records?recordType=card_account&limit=200")).json()).records as Array<{ recordRef: string; data: Record<string, unknown> }>;
  const saved = records.find((record) => record.data.lastFour === lastFour);
  expect(saved?.data.catalogProductId).toBe("us-synchrony-mylowes-pro-rewards-amex");
  expect(saved?.data.catalogProductProvenance).toMatchObject({
    sourceId: "family-os-issuer-curated@2026-12-13",
    evidenceRef: "us-synchrony-mylowes-pro-rewards-amex",
  });
  expect(saved?.data.annualFee).toMatchObject({ status: "unknown", value: null });
  expect(saved?.data.bonus).toMatchObject({ status: "unknown", value: null });
  const benefitWorkspace = await (await request.get("/api/v1/wallet/benefits?limit=100")).json();
  const prepared = benefitWorkspace.benefits.filter((item: { rule: { accountId: string; catalogHint?: { productId: string; applicability: string }; status: string; ownerConfirmedTerms: boolean } }) => item.rule.accountId === saved?.recordRef);
  expect(prepared).toHaveLength(4);
  expect(prepared.every((item: { rule: { catalogHint?: { productId: string; applicability: string }; status: string; ownerConfirmedTerms: boolean } }) =>
    item.rule.catalogHint?.productId === "us-synchrony-mylowes-pro-rewards-amex" && item.rule.catalogHint.applicability === "unknown" && item.rule.status === "unknown" && item.rule.ownerConfirmedTerms === false)).toBe(true);
  expect(prepared.every((item: { rule: { catalogHint?: { version: string } } }) =>
    item.rule.catalogHint?.version === "family-os-issuer-curated@2026-12-13")).toBe(true);
});

test("A1-CATALOG-SOURCE-VERSION-01: legacy Wells Fargo Bilt never links to the successor card generation", async ({ page, request }, testInfo) => {
  const catalogResponse = await request.get("/api/v1/wallet/card-catalog?q=Bilt%20Card&limit=8");
  expect(catalogResponse.status()).toBe(200);
  const product = (await catalogResponse.json()).products.find((candidate: { id: string }) => candidate.id === "us-wells-fargo-bilt");
  expect(product).toMatchObject({
    status: "discontinued",
    officialUrl: null,
    officialUrlWithheld: false,
    sources: [],
    sourceCount: 0,
    sourceOmissionCount: 0,
    annualFee: null,
    rewards: null,
    signupBonus: null,
    lastVerified: null,
  });
  expect(product.benefits).toEqual([]);
  const scopeNote = "The Wells Fargo Bilt Mastercard was retired after 2026-02-06. Current Bilt card pages describe separate Column-issued Bilt Card 2.0 products; no verified legacy terms source is available, so no benefits, rates, fees, or bonuses are prefilled.";
  expect(product.sourceScopeNote).toBe(scopeNote);
  expect(product.sourceScopeEvidenceUrl).toBe("https://support.biltrewards.com/hc/en-us/articles/40834037331085-Bilt-Card-2-0-Transition");

  await page.goto("/wallet", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  await page.getByRole("searchbox", { name: "Find a card product" }).fill("Bilt Card");
  const choice = page.getByRole("button", { name: /Bilt Card.*Wells Fargo.*discontinued listing/ }).first();
  await expect(choice).toBeVisible({ timeout: 10_000 });
  await activateControl(page, choice, testInfo.project.name);
  await page.getByText("Public outline · 0 benefit descriptions").click();
  await expect(page.getByRole("note")).toContainText(scopeNote);
  await expect(page.getByText("No benefit descriptions are present in this snapshot.")).toHaveCount(0);
  await expect(page.getByText("Snapshot date unknown")).toBeVisible();
  await expect(page.locator("a[href*='biltrewards.com/card'], a[href*='bilt.com/card']")).toHaveCount(0);
  const transitionNoticeLink = page.getByRole("link", { name: "Review issuer transition notice" });
  await expect(transitionNoticeLink).toHaveAttribute("href", product.sourceScopeEvidenceUrl);
  await expect(transitionNoticeLink).toHaveCSS("text-decoration-line", "underline");
  await expect(page.getByRole("link", { name: "Open issuer product page" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open cited product source" })).toHaveCount(0);
  await page.getByRole("note").first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: `evidence/screens/wallet-card-catalog-legacy-bilt-picker-${testInfo.project.name}.png`, animations: "disabled", caret: "hide" });

  const lastFour = String(1000 + Math.floor(Math.random() * 9000));
  await page.getByLabel("Last four digits (optional)").fill(lastFour);
  let catalogDraftRequests = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/v1/wallet/benefits/catalog-drafts") && request.method() === "POST") catalogDraftRequests += 1;
  });
  await activateControl(page, page.getByRole("button", { name: "Save held card" }), testInfo.project.name);
  await expect(page.getByRole("status")).toContainText("No benefit descriptions are available for this product in the pinned snapshot; account terms remain unknown.");
  expect(catalogDraftRequests).toBe(0, "empty outlines should not trigger a draft API request that must fail for a discontinued product");
  const recordsResponse = await request.get("/api/v1/wallet/records?recordType=card_account&limit=200");
  expect(recordsResponse.status()).toBe(200);
  const records = (await recordsResponse.json()).records as Array<{ data: Record<string, unknown> }>;
  const saved = records.find((record) => record.data.lastFour === lastFour);
  expect(saved?.data).toMatchObject({
    catalogProductId: "us-wells-fargo-bilt",
    catalogOfficialUrl: null,
    catalogOfficialUrlWithheld: false,
    catalogSources: [],
    catalogSourceScopeNote: scopeNote,
    catalogBenefitOutlines: [],
    catalogLastVerified: null,
    catalogSignupBonusHint: null,
  });
  expect(saved?.data).not.toHaveProperty("catalogSourceScopeEvidenceUrl",
    "numeric issuer article identifiers remain display-only and do not enter wallet persistence");
  await expect(page.getByRole("note")).toContainText(scopeNote);
  const savedTransitionNoticeLink = page.getByRole("link", { name: "Review issuer transition notice" });
  await expect(savedTransitionNoticeLink).toHaveAttribute("href", product.sourceScopeEvidenceUrl);
  await expect(savedTransitionNoticeLink).toHaveCSS("text-decoration-line", "underline");
  await expect(savedTransitionNoticeLink).toHaveCSS("min-height", "44px");
  await savedTransitionNoticeLink.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `evidence/screens/wallet-card-catalog-legacy-bilt-scope-${testInfo.project.name}.png`, animations: "disabled", caret: "hide" });
});

test("A1-CATALOG-ARCHIVE-SCOPE-01: archive-only card listings cannot prefill current terms", async ({ page, request }, testInfo) => {
  const catalogResponse = await request.get("/api/v1/wallet/card-catalog?q=Arrival%20Plus&limit=8");
  expect(catalogResponse.status()).toBe(200);
  const product = (await catalogResponse.json()).products.find((candidate: { id: string }) => candidate.id === "us-barclays-arrival-plus");
  const archivedUrl = "https://web.archive.org/web/20190119224625/https://cards.barclaycardus.com/banking/cards/barclaycard-arrival-plus-world-elite-mastercard/";
  expect(product).toMatchObject({
    status: "unknown",
    officialUrl: null,
    officialUrlWithheld: false,
    sources: [],
    sourceCount: 0,
    sourceOmissionCount: 0,
    annualFee: null,
    rewards: null,
    signupBonus: null,
    lastVerified: null,
    sourceScopeEvidenceUrl: archivedUrl,
    sourceScopeEvidenceLabel: "Review archived issuer page",
  });
  expect(product.benefits).toEqual([]);
  const scopeNote = "Only an archived product-page capture dated 2019-01-19 is indexed. Current card availability and account-specific terms remain unknown; no benefits, rates, fees, or bonuses are prefilled.";
  expect(product.sourceScopeNote).toBe(scopeNote);

  await page.goto("/wallet", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  await page.getByRole("searchbox", { name: "Find a card product" }).fill("Arrival Plus");
  const choice = page.getByRole("button", { name: /Barclays.*Arrival Plus.*status unknown/ }).first();
  await expect(choice).toBeVisible({ timeout: 10_000 });
  await expect(choice).toContainText("Public fee unavailable");
  await expect(choice).toContainText("Snapshot date unknown");
  await activateControl(page, choice, testInfo.project.name);
  await page.getByText("Public outline · 0 benefit descriptions").click();
  const productOutline = page.locator("details");
  await expect(productOutline.getByRole("note")).toContainText(scopeNote);
  const archivedSourceLink = productOutline.getByRole("link", { name: "Review archived issuer page" });
  await expect(archivedSourceLink).toHaveAttribute("href", archivedUrl);
  await expect(archivedSourceLink).toHaveCSS("text-decoration-line", "underline");
  await expect(page.getByRole("link", { name: "Open issuer product page" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open cited product source" })).toHaveCount(0);
  await productOutline.getByRole("note").scrollIntoViewIfNeeded();
  await page.screenshot({ path: `evidence/screens/wallet-card-catalog-archive-only-picker-${testInfo.project.name}.png`, animations: "disabled", caret: "hide" });

  const lastFour = String(1000 + Math.floor(Math.random() * 9000));
  await page.getByLabel("Last four digits (optional)").fill(lastFour);
  let catalogDraftRequests = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/v1/wallet/benefits/catalog-drafts") && request.method() === "POST") catalogDraftRequests += 1;
  });
  await activateControl(page, page.getByRole("button", { name: "Save held card" }), testInfo.project.name);
  await expect(page.getByRole("status")).toContainText("No benefit descriptions are available for this product in the pinned snapshot; account terms remain unknown.");
  expect(catalogDraftRequests).toBe(0);
  const recordsResponse = await request.get("/api/v1/wallet/records?recordType=card_account&limit=200");
  expect(recordsResponse.status()).toBe(200);
  const records = (await recordsResponse.json()).records as Array<{ data: Record<string, unknown> }>;
  const saved = records.find((record) => record.data.lastFour === lastFour);
  expect(saved?.data).toMatchObject({
    catalogProductId: "us-barclays-arrival-plus",
    catalogOfficialUrl: null,
    catalogSources: [],
    catalogSourceScopeNote: scopeNote,
    catalogBenefitOutlines: [],
    catalogLastVerified: null,
    catalogSignupBonusHint: null,
  });
  expect(saved?.data).not.toHaveProperty("catalogSourceScopeEvidenceUrl");
  const savedCardRow = page.locator(".wallet-card-row").filter({ hasText: "Barclays Arrival Plus® World Elite Mastercard®" });
  await expect(savedCardRow.getByRole("note")).toContainText(scopeNote);
  const savedArchivedSourceLink = savedCardRow.getByRole("link", { name: "Review archived issuer page" });
  await expect(savedArchivedSourceLink).toHaveAttribute("href", archivedUrl);
  await expect(savedArchivedSourceLink).toHaveCSS("min-height", "44px");
  await savedArchivedSourceLink.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `evidence/screens/wallet-card-catalog-archive-only-saved-${testInfo.project.name}.png`, animations: "disabled", caret: "hide" });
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
  await expect(page.locator("details").getByRole("note")).toHaveCount(0);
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
    "nextOffset", "offset", "scannedObservationCount", "sourceCoverage", "totalAccountCount",
  ]);
  const emptySecondPage = await request.get("/api/v1/wallet/issuer-transactions?summary=card_accounts&limit=20&offset=20");
  expect(emptySecondPage.status()).toBe(200);
  expect(await emptySecondPage.json()).toMatchObject({ offset: 20, nextOffset: null, moreAccounts: false });
  expect((await request.get("/api/v1/wallet/issuer-transactions?limit=101")).status()).toBe(400);
  expect((await request.get("/api/v1/wallet/issuer-transactions?summary=card_accounts&limit=20&cursor=ignored")).status()).toBe(400);
  expect((await request.get("/api/v1/wallet/issuer-transactions?summary=card_accounts&limit=20&offset=25001")).status()).toBe(400);
  expect((await request.get("/api/v1/wallet/issuer-transactions?summary=card_accounts&limit=20&offset=0&offset=20")).status()).toBe(400);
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
  await expect(discovery.getByRole("button", { name: "Prepare card now" })).toHaveCount(2);
  await expect(discovery).toContainText("Business Platinum Card");
  await expect(discovery).toContainText("Ambiguous match");
  await expect(discovery).toContainText(/Issuer only · Issuer is identifiable, but the product variant is not/);
  await expect(discovery).toContainText("One exact product name; other observed names identify the same issuer.");
  const violations = await new AxeBuilder({ page }).include("[aria-labelledby='card-issuer-discovery-title']").analyze();
  expect(violations.violations, JSON.stringify(violations.violations)).toEqual([]);
  await page.screenshot({ path: `evidence/screens/wallet-card-source-discovery-${testInfo.project.name}.png` });

  const exactRow = discovery.locator("li").filter({ hasText: "••1234" });
  const confirm = exactRow.getByRole("button", { name: "Prepare card now" });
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
  await activateControl(page, corroboratedRow.getByRole("button", { name: "Prepare card now" }), testInfo.project.name);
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

test("A1-W1-CARD-CHAIN-01: persisted discovery prepares benefit drafts, requires account confirmation, and archives a rejected match", async ({ page, request }, testInfo) => {
  test.setTimeout(90_000);
  const catalogResponse = await request.get("/api/v1/wallet/card-catalog?q=Sapphire%20Preferred&limit=8");
  expect(catalogResponse.status()).toBe(200);
  const catalog = await catalogResponse.json();
  const product = catalog.products.find((item: { id: string }) => item.id === "us-chase-sapphire-preferred");
  expect(product).toBeTruthy();
  const accountRef = () => randomUUID().replaceAll("-", "").repeat(2).slice(0, 64);
  const exactAccountRef = accountRef();
  const conflictAccountRef = accountRef();
  const exactRecordRef = randomUUID();
  const conflictRecordRef = randomUUID();

  const seedDraft = async (recordRef: string, issuerAccountRef: string, lastFour: string, observationRef: string) => {
    const provenance = { sourceId: "Plaid · Synthetic fixture", evidenceRef: observationRef,
      capturedAt: "2026-12-03T10:00:00.000Z", asOf: "2026-12-03", policyVersion: "issuer-card-discovery-v1" };
    const unknown = (reason: string) => ({ status: "unknown", value: null, provenance, reason });
    const response = await request.post("/api/v1/wallet/records", {
      headers: { origin, "content-type": "application/json" },
      data: { recordRef, clientActionId: randomUUID(), recordType: "card_account", data: {
        id: recordRef, sourceNamespace: "plaid-issuer-card-discovery-v1", issuerId: product.issuerId, productId: product.id,
        productVersionId: null, lifecycle: "discovered", openedOn: null, closedOn: null, lastFour,
        issuer: { status: "observed_unconfirmed", value: product.issuer, provenance },
        product: { status: "observed_unconfirmed", value: product.name, provenance },
        annualFee: unknown("Exact fee on this account is unknown."), renewalDate: unknown("Exact renewal date is unknown."),
        eligibility: unknown("Personal eligibility is unknown."), bonus: unknown("Personal offer is unknown."),
        issuerAccountRef, issuerDiscoveryObservationRef: observationRef,
        issuerDiscoverySourceLabel: "Plaid · Synthetic fixture", issuerDiscoveryObservedAt: "2026-12-03T10:00:00.000Z",
        issuerDiscoveryMatch: "normalized_product_name", catalogProductId: product.id, catalogSnapshotVersion: catalog.metadata.version,
        catalogLastVerified: product.lastVerified, catalogOfficialUrl: product.officialUrl,
        catalogOfficialUrlWithheld: product.officialUrlWithheld, catalogSources: product.sources,
        catalogSourceCount: product.sourceCount, catalogSourceOmissionCount: product.sourceOmissionCount,
        catalogBenefitOutlines: product.benefits, catalogSignupBonusHint: product.signupBonus,
      } },
    });
    expect(response.status()).toBe(201);
  };
  const exactObservationRef = randomUUID();
  const conflictObservationRef = randomUUID();
  await seedDraft(exactRecordRef, exactAccountRef, "1234", exactObservationRef);
  await seedDraft(conflictRecordRef, conflictAccountRef, "2211", conflictObservationRef);

  await page.route("**/api/v1/connectors/plaid", (route) => route.request().method() === "GET"
    ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ connectors: [{ status: "connected" }] }) })
    : route.continue());
  await page.route("**/api/v1/wallet/issuer-transactions?summary=card_accounts&limit=20", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({ catalogVersion: catalog.metadata.version, sourceCoverage: "unknown",
      scannedObservationCount: 2, totalAccountCount: 2, moreAccounts: false, historyTruncated: false,
      accounts: [
        { issuerAccountRef: exactAccountRef, observationRef: exactObservationRef, accountName: "Chase Sapphire Preferred", accountMask: "1234",
          sourceLabel: "Plaid · Synthetic fixture", observedAt: "2026-12-03T10:00:00.000Z", observationCount: 1, observedNames: ["Chase Sapphire Preferred"],
          status: "candidate", match: "normalized_product_name", product, reason: "Exact product-name match; ownership remains unconfirmed." },
        { issuerAccountRef: conflictAccountRef, observationRef: conflictObservationRef, accountName: "Business Platinum Card", accountMask: "2211",
          sourceLabel: "Plaid · Synthetic fixture", observedAt: "2026-12-03T09:00:00.000Z", observationCount: 2, observedNames: ["Business Platinum Card", "Platinum Card"],
          status: "ambiguous", product: null, reason: "Observed account names do not resolve to one exact product." },
      ],
    }),
  }));

  await page.goto("/wallet", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  const discovery = page.getByRole("region", { name: "Matches from issuer activity" });
  const exactRow = discovery.locator("li").filter({ hasText: "••1234" });
  const conflictRow = discovery.locator("li").filter({ hasText: "••2211" });
  await expect(exactRow.getByText("Private draft · verify account")).toBeVisible();
  await expect(exactRow.getByRole("button", { name: "Confirm exact account" })).toBeVisible();
  await expect(conflictRow.getByText("Ambiguous match")).toBeVisible();
  await expect(conflictRow.getByRole("button", { name: "Not held" })).toBeVisible();
  const accessibility = await new AxeBuilder({ page }).include("[aria-labelledby='card-issuer-discovery-title']").analyze();
  expect(accessibility.violations).toEqual([]);
  await page.screenshot({ path: `evidence/screens/wallet-card-automation-chain-${testInfo.project.name}.png`, animations: "disabled", caret: "hide" });

  await activateControl(page, exactRow.getByRole("button", { name: "Confirm exact account" }), testInfo.project.name);
  await expect(page.getByRole("status")).toContainText("Card confirmed. Public benefit review is prepared automatically.");
  const savedResponse = await request.get(`/api/v1/wallet/records/${exactRecordRef}`);
  expect(savedResponse.status()).toBe(200);
  const saved = (await savedResponse.json()).record;
  expect(saved.data).toMatchObject({ lifecycle: "active", sourceNamespace: "owner-confirmed-issuer-observation",
    issuer: { status: "owner_confirmed" }, product: { status: "owner_confirmed" },
    annualFee: { status: "unknown", value: null }, renewalDate: { status: "unknown", value: null },
    eligibility: { status: "unknown", value: null }, bonus: { status: "unknown", value: null } });
  const benefitsResponse = await request.get("/api/v1/wallet/benefits?limit=100");
  expect(benefitsResponse.status()).toBe(200);
  const benefits = (await benefitsResponse.json()).benefits.filter((item: { rule: { accountId: string } }) => item.rule.accountId === exactRecordRef);
  expect(benefits.length).toBeGreaterThan(0);
  expect(benefits.every((item: { rule: { status: string; ownerConfirmedTerms: boolean; catalogHint?: { applicability: string } } }) =>
    item.rule.status === "unknown" && item.rule.ownerConfirmedTerms === false && item.rule.catalogHint?.applicability === "unknown")).toBe(true);

  await activateControl(page, conflictRow.getByRole("button", { name: "Not held" }), testInfo.project.name);
  await expect(page.getByRole("status")).toContainText("Card marked not held and removed from active wallet workflows.");
  const dismissedResponse = await request.get(`/api/v1/wallet/records/${conflictRecordRef}`);
  expect(dismissedResponse.status()).toBe(200);
  expect((await dismissedResponse.json()).record).toMatchObject({ status: "archived", data: { lifecycle: "not_held" } });
});

test("A1-W1-CARD-PAGING-01: exact and ambiguous account matches remain reachable beyond the first 20 groups", async ({ page, request }, testInfo) => {
  const catalogResponse = await request.get("/api/v1/wallet/card-catalog?q=Sapphire%20Preferred&limit=8");
  expect(catalogResponse.status()).toBe(200);
  const catalog = await catalogResponse.json();
  const product = catalog.products.find((item: { id: string }) => item.id === "us-chase-sapphire-preferred");
  expect(product).toBeTruthy();
  const accountAt = (index: number) => ({
    issuerAccountRef: (index + 1).toString(16).padStart(64, "0"), observationRef: randomUUID(),
    accountName: index === 20 ? "Business Platinum Card" : "Chase Sapphire Preferred", accountMask: String(index).padStart(4, "0"),
    sourceLabel: "Plaid · Synthetic fixture", observedAt: `2026-12-${String((index % 28) + 1).padStart(2, "0")}T10:00:00.000Z`,
    observationCount: 1, observedNames: [index === 20 ? "Business Platinum Card" : "Chase Sapphire Preferred"],
    status: index === 20 ? "ambiguous" : "candidate", match: index === 20 ? null : "normalized_product_name",
    product: index === 20 ? null : product, reason: index === 20 ? "Observed names do not resolve to one exact product." : "Exact match; account ownership remains unconfirmed.",
  });
  const fetchedOffsets: number[] = [];
  const accounts = Array.from({ length: 21 }, (_, index) => accountAt(index));
  await page.addInitScript(({ seededAccounts, catalogVersion }) => {
    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const requestUrl = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
      const url = new URL(requestUrl, window.location.href);
      if (url.pathname === "/api/v1/connectors/plaid") {
        return Promise.resolve(new Response(JSON.stringify({ connectors: [{ status: "connected" }] }), {
          status: 200, headers: { "content-type": "application/json" },
        }));
      }
      if (url.pathname === "/api/v1/wallet/issuer-transactions") {
        const offset = Number(url.searchParams.get("offset") ?? 0);
        const limit = Number(url.searchParams.get("limit") ?? 20);
        const pageAccounts = seededAccounts.slice(offset, offset + limit);
        const nextOffset = offset + pageAccounts.length < seededAccounts.length ? offset + pageAccounts.length : null;
        const offsets = (window as Window & { __familyOsCardDiscoveryOffsets?: number[] }).__familyOsCardDiscoveryOffsets ?? [];
        offsets.push(offset);
        (window as Window & { __familyOsCardDiscoveryOffsets?: number[] }).__familyOsCardDiscoveryOffsets = offsets;
        return Promise.resolve(new Response(JSON.stringify({ accounts: pageAccounts, totalAccountCount: seededAccounts.length,
          offset, nextOffset, moreAccounts: nextOffset !== null, scannedObservationCount: seededAccounts.length,
          historyTruncated: false, sourceCoverage: "unknown", catalogVersion }), {
          status: 200, headers: { "content-type": "application/json" },
        }));
      }
      return originalFetch(input, init);
    };
  }, { seededAccounts: accounts, catalogVersion: catalog.metadata.version });
  await page.goto("/wallet", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  const discovery = page.getByRole("region", { name: "Matches from issuer activity" });
  await expect(discovery.locator("li")).toHaveCount(20);
  await expect(discovery.getByRole("button", { name: "Load 1 more · 1 remaining" })).toBeVisible();
  await discovery.getByRole("button", { name: "Load 1 more · 1 remaining" }).click();
  const lastRow = discovery.locator("li").filter({ hasText: "••0020" });
  await expect(discovery.locator("li")).toHaveCount(21);
  await expect(lastRow.getByText("Ambiguous match")).toBeVisible();
  await expect(discovery.getByRole("button", { name: /Load .* more/ })).toHaveCount(0);
  await lastRow.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `evidence/screens/wallet-card-discovery-pagination-${testInfo.project.name}.png`, animations: "disabled", caret: "hide" });
  fetchedOffsets.push(...await page.evaluate(() => (window as Window & { __familyOsCardDiscoveryOffsets?: number[] }).__familyOsCardDiscoveryOffsets ?? []));
  expect([...new Set(fetchedOffsets)].sort((left, right) => left - right)).toEqual([0, 20]);
  const accessibility = await new AxeBuilder({ page }).include("[aria-labelledby='card-issuer-discovery-title']").analyze();
  expect(accessibility.violations).toEqual([]);
});
