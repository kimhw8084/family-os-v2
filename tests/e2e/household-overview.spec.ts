import { expect, test, type Route } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { activateControl } from "../helpers/activate-control";

const origin = process.env.FAMILY_OS_ORIGIN || "http://127.0.0.1:3100";

function contrastRatio(first: string, second: string): number {
  const luminance = (color: string) => {
    const channels = color.match(/\d+(?:\.\d+)?/g)?.slice(0, 3).map(Number);
    if (!channels || channels.length !== 3) throw new Error(`Unexpected computed color: ${color}`);
    const linear = channels.map((value) => {
      const normalized = value / 255;
      return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
  };
  const values = [luminance(first), luminance(second)].sort((left, right) => right - left);
  return (values[0]! + 0.05) / (values[1]! + 0.05);
}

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
  await expect(page.getByRole("region", { name: "Next actions" })).toContainText(actionBody.actions.length === 0 ? "No open actions" : "All actions");
  await expect(page.getByText("Coverage stays unknown until each source is reconciled.")).toBeVisible();
  const mobile = testInfo.project.name.endsWith("mobile");
  const metrics = page.locator('dl[aria-label="Your household workspace"]');
  const metricColumnCount = await metrics.evaluate((element) => getComputedStyle(element).gridTemplateColumns.trim().split(/\s+/).length);
  expect(metricColumnCount).toBe(mobile ? 1 : 3);
  const horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(horizontalOverflow).toBe(false);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `evidence/screens/overview-persisted-${testInfo.project.name}.png`, fullPage: !mobile });

  await activateControl(page, page.getByRole("button", { name: "Refresh overview" }), testInfo.project.name);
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

test("W-T-R002: source-empty overview puts automatic setup before zero-value metrics", async ({ page }, testInfo) => {
  await page.route(/\/api\/v1\/actions\?limit=500(?:&|$)/, (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ actions: [], delegateMembers: [], projectionPending: false }),
  }));
  await page.route(/\/api\/v1\/wallet\/records\?recordType=card_account&limit=200(?:&|$)/, (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ records: [], nextCursor: null }),
  }));
  await page.route(/\/api\/v1\/connectors\/(google-gmail|microsoft-graph|plaid)(?:\?.*)?$/, (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ connectors: [] }),
  }));

  await page.goto("/");
  const metrics = page.locator('dl[aria-label="Your household workspace"]');
  await expect(metrics).toHaveCount(0);
  const nextActions = page.getByRole("region", { name: "Next actions" });
  const connect = nextActions.getByRole("link", { name: "Connect sources" });
  await expect(connect).toHaveClass(/button-primary/);
  const connectColors = await connect.evaluate((element) => ({
    foreground: getComputedStyle(element).color,
    background: getComputedStyle(element).backgroundColor,
  }));
  expect(contrastRatio(connectColors.foreground, connectColors.background)).toBeGreaterThanOrEqual(4.5);
  await expect(nextActions).toContainText("Source coverage stays unknown");
  await expect(nextActions.getByRole("link", { name: "Import a file" })).toBeVisible();

  if (testInfo.project.name.endsWith("mobile")) {
    await page.setViewportSize({ width: 320, height: 740 });
    const bounds = await connect.boundingBox();
    const nav = await page.locator(".mobile-nav").boundingBox();
    expect(bounds).not.toBeNull();
    expect(nav).not.toBeNull();
    expect(bounds!.height).toBeGreaterThanOrEqual(44);
    expect(bounds!.y + bounds!.height).toBeLessThan(nav!.y);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  }
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.mouse.move(0, 0);
  const defaultInteractionState = await connect.evaluate((element) => ({
    focused: element === document.activeElement,
    focusVisible: element.matches(":focus-visible"),
    hovered: element.matches(":hover"),
    textDecorationLine: getComputedStyle(element).textDecorationLine,
  }));
  expect(defaultInteractionState).toEqual({ focused: false, focusVisible: false, hovered: false, textDecorationLine: "none" });
  await expect(nextActions).toHaveScreenshot("source-empty-next-actions.png", { animations: "disabled", caret: "hide", scale: "css" });
  let keyboardFocused = false;
  for (let tab = 0; tab < 64; tab += 1) {
    await page.keyboard.press("Tab");
    if (await connect.evaluate((element) => element === document.activeElement)) {
      keyboardFocused = true;
      break;
    }
  }
  if (!keyboardFocused) {
    expect(testInfo.project.name.startsWith("webkit")).toBe(true);
    await page.keyboard.press("Tab");
    await connect.focus();
  }
  await expect(connect).toBeFocused();
  const focusStyle = await connect.evaluate((element) => ({
    focusVisible: element.matches(":focus-visible"),
    outlineStyle: getComputedStyle(element).outlineStyle,
    outlineWidth: getComputedStyle(element).outlineWidth,
    outlineColor: getComputedStyle(element).outlineColor,
  }));
  expect(focusStyle.focusVisible).toBe(true);
  expect(focusStyle.outlineStyle).toBe("solid");
  expect(focusStyle.outlineWidth).toBe("2px");
  expect(focusStyle.outlineColor).not.toBe("rgba(0, 0, 0, 0)");
  await expect(nextActions).toHaveScreenshot("source-action-keyboard-focus.png", { animations: "disabled", caret: "hide", scale: "css" });
});

test("PL017/PL056: empty Action Inbox keeps source setup primary and omits an idle refresh control", async ({ page }, testInfo) => {
  await page.route(/\/api\/v1\/actions(?:\?.*)?$/, (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ actions: [], delegateMembers: [], projectionPending: false }),
  }));
  await page.goto("/actions");
  const inbox = page.getByRole("region", { name: "Needs attention" });
  await expect(inbox).toContainText("No open actions right now.");
  const connect = inbox.getByRole("link", { name: "Connect a source" });
  await expect(connect).toHaveClass(/button-primary/);
  await expect(inbox.getByRole("link", { name: "Import a file" })).toBeVisible();
  await expect(inbox.getByRole("button", { name: "Refresh" })).toHaveCount(0);
  await expect(inbox).not.toContainText("Private until a task is shared");

  if (testInfo.project.name.endsWith("mobile")) {
    await page.setViewportSize({ width: 320, height: 740 });
    const bounds = await connect.boundingBox();
    const nav = await page.locator(".mobile-nav").boundingBox();
    expect(bounds).not.toBeNull();
    expect(nav).not.toBeNull();
    expect(bounds!.width).toBeGreaterThanOrEqual(44);
    expect(bounds!.height).toBeGreaterThanOrEqual(44);
    expect(bounds!.y + bounds!.height).toBeLessThan(nav!.y);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  }
});

test("W-T-R002: a failed wallet read stays unavailable instead of becoming zero", async ({ page }) => {
  const heldConnectorRoutes: Route[] = [];
  await page.route(/\/api\/v1\/actions\?limit=500(?:&|$)/, (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ actions: [], delegateMembers: [], projectionPending: false }),
  }));
  await page.route(/\/api\/v1\/wallet\/records\?recordType=card_account/, (route) => route.fulfill({
    status: 503,
    contentType: "application/json",
    body: JSON.stringify({ error: "wallet_unavailable" }),
  }));
  await page.route(/\/api\/v1\/connectors\/(google-gmail|microsoft-graph|plaid)(?:\?.*)?$/, (route) => new Promise<void>(() => {
    heldConnectorRoutes.push(route);
  }));
  await page.goto("/");
  await expect.poll(() => heldConnectorRoutes.length).toBeGreaterThanOrEqual(3);
  const cards = page.getByRole("region", { name: "Card inventory" });
  await expect(cards.getByRole("alert")).toContainText("No account totals are assumed.");
  await expect(page.locator('dl[aria-label="Your household workspace"] > div').nth(1).locator("dd")).toContainText("—");
  await expect(cards).not.toContainText("No card accounts are visible yet");
  await Promise.all(heldConnectorRoutes.map((route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ connectors: [] }),
  })));
});

test("W-T-R002: untrusted action links cannot navigate the dashboard off origin", async ({ page }, testInfo) => {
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
  await activateControl(page, review, testInfo.project.name);
  await expect(page).toHaveURL(/\/actions$/);
  expect(new URL(page.url()).origin).toBe(origin);
});
