import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";

const origin = process.env.FAMILY_OS_ORIGIN || "http://127.0.0.1:3100";

test("W-T-R002: overview reloads private card inventory and source state from persisted APIs", async ({ page, request }, testInfo) => {
  const recordRef = randomUUID();
  const product = `Overview test card ${testInfo.project.name}`;
  const created = await request.post("/api/v1/wallet/records", {
    headers: { origin },
    data: {
      recordRef,
      clientActionId: randomUUID(),
      recordType: "card_account",
      data: {
        id: recordRef,
        issuerId: "Synthetic Local Issuer",
        productId: product,
        lifecycle: "active",
        lastFour: "4242",
      },
    },
  });
  expect(created.status()).toBe(201);

  const persisted = await request.get("/api/v1/wallet/records?recordType=card_account&limit=200");
  expect(persisted.status()).toBe(200);
  expect((await persisted.json()).records.map((record: { recordRef: string }) => record.recordRef)).toContain(recordRef);

  const actions = await request.get("/api/v1/actions?limit=500");
  expect(actions.status()).toBe(200);
  const actionBody = await actions.json();

  await page.goto("/");
  const cardInventory = page.getByRole("region", { name: "Card inventory" });
  await expect(cardInventory.getByText(product, { exact: true })).toBeVisible();
  await expect(cardInventory.getByText("Synthetic Local Issuer ···· 4242 · active", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Next actions" })).toContainText(actionBody.actions.length === 0 ? "Connected sources and confirmed records will surface the next action here." : "All actions");
  await expect(page.getByText("Coverage stays unknown until each source is reconciled.")).toBeVisible();
  const mobile = testInfo.project.name.endsWith("mobile");
  const metrics = page.locator('dl[aria-label="Your household workspace"]');
  const metricColumnCount = await metrics.evaluate((element) => getComputedStyle(element).gridTemplateColumns.trim().split(/\s+/).length);
  expect(metricColumnCount).toBe(mobile ? 1 : 3);
  const horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(horizontalOverflow).toBe(false);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `evidence/screens/overview-persisted-${testInfo.project.name}.png`, fullPage: !mobile });

  await page.getByRole("button", { name: "Refresh overview" }).click();
  await expect(cardInventory.getByText(product, { exact: true })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("region", { name: "Card inventory" }).getByText(product, { exact: true })).toBeVisible();
  await expect(page.getByText(/Scoped to your account/).first()).toBeVisible();
  if (mobile) {
    const sourceHeading = page.getByRole("heading", { name: "Source health" });
    await sourceHeading.evaluate((element) => element.scrollIntoView({ block: "center" }));
    const headingBox = await sourceHeading.boundingBox();
    const navBox = await page.locator(".mobile-nav").boundingBox();
    expect(headingBox).not.toBeNull();
    expect(navBox).not.toBeNull();
    expect(headingBox!.y + headingBox!.height).toBeLessThan(navBox!.y);
    const refreshButton = page.getByRole("button", { name: "Refresh overview" });
    await refreshButton.evaluate((element) => element.scrollIntoView({ block: "center" }));
    const buttonBox = await refreshButton.boundingBox();
    expect(buttonBox).not.toBeNull();
    expect(buttonBox!.y + buttonBox!.height).toBeLessThan(navBox!.y);
    await page.screenshot({ path: `evidence/screens/overview-source-health-${testInfo.project.name}.png` });
  }
});

test("W-T-R002: a failed wallet read stays unavailable instead of becoming zero", async ({ page }) => {
  await page.route(/\/api\/v1\/wallet\/records\?recordType=card_account/, (route) => route.fulfill({
    status: 503,
    contentType: "application/json",
    body: JSON.stringify({ error: "wallet_unavailable" }),
  }));
  await page.goto("/");
  const cards = page.getByRole("region", { name: "Card inventory" });
  await expect(cards.getByRole("alert")).toContainText("No account totals are assumed.");
  await expect(page.locator('dl[aria-label="Your household workspace"] > div').nth(1).locator("dd")).toContainText("—");
  await expect(cards).not.toContainText("No card accounts are visible yet");
});

test("W-T-R002: untrusted action links cannot navigate the dashboard off origin", async ({ page }) => {
  await page.route(/\/api\/v1\/actions\?limit=500(?:&|$)/, (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      actions: [{
        actionId: "synthetic-action",
        title: "Review a synthetic household task",
        state: "open",
        deadline: { dateKind: "unknown", localDate: null, instantUtc: null, status: "unknown" },
        workflowHref: "//attacker.invalid/collect",
        workflowLabel: "Review",
      }],
      delegateMembers: [],
      projectionPending: false,
      externalActionSubmitted: false,
    }),
  }));
  await page.goto("/");
  const actions = page.getByRole("region", { name: "Next actions" });
  const review = actions.getByRole("link", { name: "Review", exact: true });
  await expect(review).toHaveAttribute("href", "/actions");
  await review.click();
  await expect(page).toHaveURL(/\/actions$/);
  expect(new URL(page.url()).origin).toBe(origin);
});
