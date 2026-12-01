import { expect, test } from "@playwright/test";
import { makeZipArchive } from "../helpers/zip-archive.mjs";

const eicarTestString = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";

async function assertScrolledWorkspaceChrome(page: import("@playwright/test").Page) {
  const state = await page.locator(".topbar").evaluate((element) => {
    const background = getComputedStyle(element).backgroundColor;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas is unavailable for the opaque-header contract.");
    context.fillStyle = background;
    const normalized = context.fillStyle;
    const alphaMatch = /^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)$/i.exec(normalized);
    return {
      viewportWidth: document.documentElement.clientWidth,
      documentWidth: document.documentElement.scrollWidth,
      scrollX: window.scrollX,
      alpha: alphaMatch ? Number(alphaMatch[1]) : 1,
      breadcrumbLeft: document.querySelector<HTMLElement>(".crumb")?.getBoundingClientRect().left ?? -1,
    };
  });
  expect(state.documentWidth, `workspace overflows the viewport: ${JSON.stringify(state)}`).toBeLessThanOrEqual(state.viewportWidth);
  expect(Math.abs(state.scrollX), `workspace is horizontally scrolled: ${JSON.stringify(state)}`).toBeLessThanOrEqual(1);
  expect(state.breadcrumbLeft, `navigation title is clipped: ${JSON.stringify(state)}`).toBeGreaterThanOrEqual(0);
  expect(state.alpha, `sticky header lets scrolling copy ghost through: ${JSON.stringify(state)}`).toBe(1);
}

test("PR005: installed ClamAV scans a synthetic Amazon export before exact preview and owner review", async ({ page }, testInfo) => {
  expect(process.env.FAMILY_OS_CLAMSCAN_PATH).toBeTruthy();
  const orderId = `123-9876543-${testInfo.project.name.startsWith("webkit") ? "1111111" : "2222222"}`;
  const archive = makeZipArchive([{
    name: "Your Shopping History/Physical Orders.1.json",
    body: JSON.stringify([{
      eventDate: "2026-11-27T16:10:00.000Z",
      orderDate: "2026-11-26T16:10:00.000Z",
      marketplace: "US",
      productName: "Synthetic scanner-qualified kettle",
      website: "Amazon.com",
      orderId,
      currencyCode: "USD",
      quantity: 2,
      productCondition: "New",
      totalOwed: 39.98,
    }]),
  }]);

  await page.goto("/inbox");
  await page.getByText("One-time archive backfill", { exact: true }).click();
  await page.locator("#order-file").setInputFiles({ name: "synthetic-shopping-history.zip", mimeType: "application/zip", buffer: archive });
  const uploadPromise = page.waitForResponse((response) => response.url().endsWith("/api/v1/imports") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Upload private order file" }).click();
  const uploadResponse = await uploadPromise;
  expect(uploadResponse.status()).toBe(201);
  const uploaded = await uploadResponse.json();
  expect(uploaded).toMatchObject({ status: "clean", scanDetailCode: "no_detection", sourceCoverage: "unknown" });

  const row = page.locator(".import-card").filter({ hasText: uploaded.contentSha256.slice(0, 8) });
  await expect(row.locator(".state-clean")).toHaveText("clean");
  const previewPromise = page.waitForResponse((response) => response.url().endsWith(`/api/v1/imports/${uploaded.importBatchId}/preview`) && response.request().method() === "POST");
  await row.getByRole("button", { name: "Preview Amazon orders" }).click();
  const previewResponse = await previewPromise;
  expect(previewResponse.status()).toBe(200);
  const preview = await previewResponse.json();
  expect(preview.counts).toMatchObject({ orders: 1, units: 2, recognizedFiles: 1, coverage: "unknown" });
  expect(preview.preview).toEqual([
    { orderId, itemName: "Synthetic scanner-qualified kettle", amountMinor: null, currency: "USD", deliveryDate: null, returnDeadline: null, unitOrdinal: 1, sourceQuantity: 2 },
    { orderId, itemName: "Synthetic scanner-qualified kettle", amountMinor: null, currency: "USD", deliveryDate: null, returnDeadline: null, unitOrdinal: 2, sourceQuantity: 2 },
  ]);
  await expect(row.locator(".preview-summary")).toContainText("1 order · 2 item observations");
  await expect(row.locator(".preview-summary")).toContainText("Unknown amount");
  await expect(row.locator(".preview-summary")).toContainText("source coverage unknown");
  await expect(row.locator(".preview-summary")).toContainText("Unknown");
  if (testInfo.project.name.endsWith("mobile")) {
    const mobilePreview = row.locator(".import-preview-mobile");
    await expect(mobilePreview).toBeVisible();
    await expect(mobilePreview).toContainText("Unit 1 of 2");
    await expect(mobilePreview).toContainText("Unit 2 of 2");
    const overflow = await mobilePreview.evaluate((element) => element.scrollWidth > element.clientWidth);
    expect(overflow).toBe(false);
  } else {
    await expect(row.locator(".import-preview-desktop")).toBeVisible();
    await expect(row.locator(".import-preview-mobile")).toBeHidden();
  }
  const createReview = row.getByRole("button", { name: "Create owner review" });
  await expect(createReview).toBeVisible();
  await createReview.scrollIntoViewIfNeeded();
  if (testInfo.project.name.endsWith("mobile")) {
    const bounds = await page.evaluate(() => ({
      action: document.querySelector<HTMLButtonElement>(".preview-summary button.button-primary")?.getBoundingClientRect(),
      navigation: document.querySelector<HTMLElement>(".mobile-nav")?.getBoundingClientRect(),
    }));
    expect(bounds.action?.bottom ?? 0).toBeLessThanOrEqual(bounds.navigation?.top ?? 0);
  }
  await assertScrolledWorkspaceChrome(page);
  await page.screenshot({ path: `evidence/screens/amazon-export-clean-scan-${testInfo.project.name}.png` });

  const reviewPromise = page.waitForResponse((response) => response.url().endsWith(`/api/v1/imports/${uploaded.importBatchId}/preview`) && response.request().method() === "POST");
  await createReview.click();
  const reviewResponse = await reviewPromise;
  expect(reviewResponse.status()).toBe(201);
  const review = await reviewResponse.json();
  expect(review.review?.reviewState).toBe("pending_review");
  await expect(page.getByText(/Created an owner review with 2 item observations from 1 order/)).toBeVisible();
  await expect(row.locator(".preview-saved")).toHaveText("Owner review saved");
  await expect(row.getByRole("button", { name: "Create owner review" })).toHaveCount(0);
  await page.goto("/orders");
  await expect(page.getByText(orderId, { exact: true })).toHaveCount(0);
});

test("Local scanner negative: ClamAV quarantines EICAR test content inside an archive and keeps every order unreadable", async ({ page }, testInfo) => {
  expect(process.env.FAMILY_OS_CLAMSCAN_PATH).toBeTruthy();
  const orderId = `123-7654321-${testInfo.project.name.startsWith("webkit") ? "3333333" : "4444444"}`;
  const archive = makeZipArchive([
    { name: "Your Shopping History/Physical Orders.1.json", body: JSON.stringify([{ orderId, productName: "Must remain unreadable", quantity: 1 }]) },
    { name: "scanner-validation/eicar-test.txt", body: eicarTestString },
  ]);

  await page.goto("/inbox");
  await page.getByText("One-time archive backfill", { exact: true }).click();
  await page.locator("#order-file").setInputFiles({ name: "synthetic-quarantine-test.zip", mimeType: "application/zip", buffer: archive });
  const uploadPromise = page.waitForResponse((response) => response.url().endsWith("/api/v1/imports") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Upload private order file" }).click();
  const uploadResponse = await uploadPromise;
  expect(uploadResponse.status()).toBe(201);
  const uploaded = await uploadResponse.json();
  expect(uploaded).toMatchObject({ status: "quarantined", scanDetailCode: "threat_detected", sourceCoverage: "unknown" });

  const row = page.locator(".import-card").filter({ hasText: uploaded.contentSha256.slice(0, 8) });
  await expect(row.locator(".state-quarantined")).toHaveText("quarantined");
  await expect(row.getByRole("button", { name: "Preview Amazon orders" })).toHaveCount(0);
  await expect(row.locator(".preview-summary")).toHaveCount(0);
  await row.scrollIntoViewIfNeeded();
  await assertScrolledWorkspaceChrome(page);
  await page.screenshot({ path: `evidence/screens/amazon-export-eicar-quarantined-${testInfo.project.name}.png` });
  await page.goto("/orders");
  await expect(page.getByText(orderId, { exact: true })).toHaveCount(0);
});
