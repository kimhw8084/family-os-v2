import { expect, test } from "@playwright/test";

test("W1 source status: disconnected issuer is explicit and does not claim history was checked", async ({ page }, testInfo) => {
  await page.goto("/wallet/bonuses");
  await expect(page.getByRole("heading", { name: "No offers imported" })).toBeVisible();
  await expect(page.getByText(/No issuer offer feed is connected\./)).toBeVisible();
  await expect(page.getByRole("link", { name: "Review available sources" })).toHaveAttribute("href", "/integrations");
  await page.screenshot({
    path: `evidence/screens/wallet-bonus-no-source-${testInfo.project.name}.png`,
    fullPage: testInfo.project.name.endsWith("desktop"),
  });
});

test("W1 source status: failed status lookup remains unknown rather than disconnected", async ({ page }) => {
  await page.route("**/api/v1/wallet/bonus-progress", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const upstream = await route.fetch();
    const body = await upstream.json();
    body.liveSource = "unknown";
    body.issuerCoverage = { state: "unknown", checkedCount: 0, authorizedCount: 0, moreAvailable: false };
    return route.fulfill({ response: upstream, body: JSON.stringify(body) });
  });
  await page.goto("/wallet/bonuses");
  await expect(page.getByRole("heading", { name: "No offers imported" })).toBeVisible();
  await expect(page.getByText(/Issuer connection status could not be checked\./)).toBeVisible();
  await expect(page.getByText(/No issuer offer feed is connected\./)).toHaveCount(0);
});
