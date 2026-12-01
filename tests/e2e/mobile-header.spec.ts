import { expect, test } from "@playwright/test";

test("phone app bar keeps household identity and one route title", async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/", { waitUntil: "commit" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true", { timeout: 20_000 });

  const bar = page.locator(".topbar");
  const home = bar.getByRole("link", { name: "Family OS" });
  const household = bar.locator(".member-chip span:not(.member-dot)");
  await expect(home).toHaveAttribute("href", "/");
  await expect(home).toBeVisible();
  await expect(home).toHaveCSS("min-height", "44px");
  await expect(household).toBeVisible();
  await expect(household).not.toHaveText("");
  await expect(bar.locator(".crumb > span").nth(1)).toHaveCSS("display", "none");
  await expect(bar.locator(".crumb > strong")).toBeHidden();
  const bounds = await bar.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { left: rect.left, right: rect.right, width: document.documentElement.clientWidth };
  });
  expect(bounds.left).toBeGreaterThanOrEqual(0);
  expect(bounds.right).toBeLessThanOrEqual(bounds.width);

  if (testInfo.project.name === "chromium-mobile") {
    await expect(bar).toHaveScreenshot("phone-app-bar.png", { animations: "disabled", caret: "hide", timeout: 15_000 });
  }
  if (testInfo.project.name === "chromium-desktop") {
    await page.keyboard.press("Tab");
    await expect(home).toBeFocused();
    await expect(home).toHaveCSS("outline-style", "solid");
  }
});
