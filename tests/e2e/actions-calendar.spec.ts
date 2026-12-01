import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";

const origin = process.env.FAMILY_OS_ORIGIN || "http://127.0.0.1:3100";

test("PL017-PL020, PL031-PL032, PL056-PL058, PL070: scoped action and calendar screens load on every browser surface", async ({ page, request, playwright }, testInfo) => {
  const actionResponse = await request.get("/api/v1/actions");
  expect(actionResponse.status()).toBe(200);
  const actionBody = await actionResponse.json();
  expect(Array.isArray(actionBody.actions)).toBe(true);
  expect(actionBody.externalActionSubmitted).toBe(false);

  const calendarResponse = await request.get("/api/v1/calendar");
  expect(calendarResponse.status()).toBe(200);
  const calendarBody = await calendarResponse.json();
  expect(Array.isArray(calendarBody.events)).toBe(true);
  expect(typeof calendarBody.timezone).toBe("string");
  expect(calendarBody.externalActionSubmitted).toBe(false);

  const anonymous = await playwright.request.newContext({ baseURL: origin, storageState: { cookies: [], origins: [] } });
  try {
    expect((await anonymous.get("/api/v1/actions")).status()).toBe(401);
    expect((await anonymous.get("/api/v1/calendar")).status()).toBe(401);
    const attemptedCompletion = await anonymous.post(`/api/v1/actions/${randomUUID()}/transition`, {
      headers: { origin, "content-type": "application/json" },
      data: { expectedVersion: 1, clientActionId: randomUUID(), command: "complete" },
    });
    expect(attemptedCompletion.status()).toBe(401);
  } finally { await anonymous.dispose(); }

  await page.goto("/actions");
  await expect(page.getByRole("heading", { name: "Actions", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Needs attention", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Refresh" })).toBeVisible();
  const emptyState = page.locator("#main-content .emptyState");
  if (await emptyState.count()) {
    await expect(emptyState.getByRole("heading", { name: "Nothing needs attention yet." })).toBeVisible();
    await expect(emptyState).toContainText("Imported orders with unresolved timing");
    await expect(emptyState).not.toContainText("Verified dates");
  }
  const actionRows = page.locator("#main-content li.action");
  if (await actionRows.count()) {
    const firstAction = actionRows.first();
    await expect(firstAction.locator(".card")).toHaveCount(0);
    await expect(firstAction.locator(".badge")).toHaveCount(0);
    const reviewLink = firstAction.getByRole("link", { name: "Review item", exact: true });
    if (await reviewLink.count()) {
      await expect(reviewLink).toHaveAttribute("href", /\/orders\?itemRef=/);
      if (testInfo.project.name.endsWith("mobile")) {
        expect(await reviewLink.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
      }
    }
    const moreActions = firstAction.locator("details.moreActions");
    if (await moreActions.count()) {
      const summary = moreActions.locator("summary");
      await expect(moreActions).not.toHaveAttribute("open", "");
      await summary.focus();
      await page.keyboard.press("Enter");
      await expect(moreActions).toHaveAttribute("open", "");
      await page.keyboard.press("Enter");
      await expect(moreActions).not.toHaveAttribute("open", "");
    }
  }
  await page.screenshot({ path: `evidence/screens/action-inbox-${testInfo.project.name}.png` });

  await page.goto("/calendar");
  await expect(page.getByRole("heading", { name: "Calendar", exact: true })).toBeVisible();
  await expect(page.getByRole("form", { name: "Filter household calendar" })).toBeVisible();
  await expect(page.getByLabel("From")).toBeVisible();
  await expect(page.getByRole("button", { name: "Apply filters" })).toBeVisible();
  await page.screenshot({ path: `evidence/screens/action-calendar-${testInfo.project.name}.png` });
});
