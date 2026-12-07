import { expect, test } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";

const product = "Chase Sapphire Preferred Card";
const cardRef = "11111111-2222-4333-8444-555555555555";
test.use({ serviceWorkers: "block" });

const catalogCard = {
  recordRef: cardRef,
  recordType: "card_account",
  status: "active",
  version: 1,
  data: {
    issuer: { value: "Chase", status: "confirmed" },
    product: { value: product, status: "confirmed" },
    catalogSnapshotVersion: "opencard-db@0.4.2",
    catalogProductId: "us-chase-sapphire-preferred",
    catalogLastVerified: "2026-07-24",
    catalogOfficialUrl: "https://issuer.example/chase-card",
    catalogSignupBonusHint: {
      amount: 75_000, unit: "points", spendRequired: 5_000, spendCurrency: "USD", months: 3,
      description: "Synthetic community hint: 75,000 points after $5,000 spend within 3 months.",
      asOf: "2026-07-24",
    },
  },
};
const programUnitCard = {
  ...catalogCard,
  recordRef: "66666666-2222-4333-8444-555555555555",
  data: {
    ...catalogCard.data,
    issuer: { value: "American Express", status: "confirmed" },
    product: { value: "Hilton Honors Surpass Card", status: "confirmed" },
    catalogProductId: "us-amex-hilton-honors-surpass",
    catalogSignupBonusHint: {
      amount: 100_000, unit: "hilton_honors_bonus_points", spendRequired: 2_000, spendCurrency: "USD", months: 6,
      description: "Synthetic Hilton Honors points hint.", asOf: "2026-07-24",
    },
  },
};

test("W1 bonus hint: prefill public fields, keep account dates and terms unconfirmed, then save only after review", async ({ page }, testInfo) => {
  let saved: Record<string, any> | null = null;
  await page.route("**/api/v1/wallet/bonus-progress*", async (route) => {
    if (route.request().method() === "POST") {
      const posted = route.request().postDataJSON();
      saved = posted;
      return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ result: { recordRef: posted.recordRef } }) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      offers: [], liveSource: "not_connected", sourceCoverage: "unknown",
      issuerCoverage: { state: "not_connected", checkedCount: 0, authorizedCount: 0, moreAvailable: false },
    }) });
  });
  await page.route("**/api/v1/wallet/records*", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ records: [catalogCard], nextCursor: null }),
  }));

  await page.goto("/wallet/bonuses");
  await expect(page.getByRole("heading", { name: "Offer progress" })).toBeVisible();
  const hints = page.locator("details.bonus-catalog-hints");
  await expect(hints.locator("li")).toHaveCount(1);
  await expect(hints).toContainText("Public snapshot fields are clues only");
  await activatePrefill(page);

  const disclosure = page.locator("details.bonus-manual-entry").nth(0);
  await expect(disclosure).toHaveAttribute("open", "");
  const form = disclosure.locator("form.wallet-form");
  await expect(form.locator('[name="title"]')).toHaveValue("75000 points welcome offer");
  await expect(form.locator('[name="offerType"]')).toHaveValue("welcome");
  await expect(form.locator('[name="rewardKind"]')).toHaveValue("points");
  await expect(form.locator('[name="rewardValue"]')).toHaveValue("75000");
  await expect(form.locator('[name="minimumSpend"]')).toHaveValue("5000.00");
  await expect(form.locator('[name="accountRef"]')).toHaveValue(cardRef);
  await expect(form.locator('[name="startsOn"]')).toHaveValue("");
  await expect(form.locator('[name="endsOn"]')).toHaveValue("");
  await expect(form.locator('[name="sourceLabel"]')).toHaveValue("OpenCard DB opencard-db@0.4.2");
  await expect(form.locator('[name="sourceEvidenceRef"]')).toHaveValue("https://issuer.example/chase-card");
  await expect(form.locator('[name="sourceAsOf"]')).toHaveValue("2026-07-24");
  await expect(form.getByRole("checkbox", { name: /verified my account accepted this offer/ })).not.toBeChecked();
  await expect(disclosure).toContainText("Confirm the offer and exact dates in your issuer account");
  await expect(page.getByRole("status")).toContainText("Draft ready for review");
  const sourceLink = hints.getByRole("link", { name: "Open issuer product page" });
  await expect(sourceLink).toHaveAttribute("href", "https://issuer.example/chase-card");
  await form.locator('[name="sourceEvidenceRef"]').evaluate((element) => element.scrollIntoView({ block: "center" }));
  await expect(form.locator('[name="sourceEvidenceRef"]')).toBeInViewport();
  if (testInfo.project.name.includes("mobile")) {
    const button = hints.getByRole("button", { name: "Prefill review" });
    const bounds = await button.boundingBox();
    expect(bounds?.height ?? 0).toBeGreaterThanOrEqual(40);
  }

  const screenshotDirectory = resolve(process.cwd(), "evidence/screens");
  await mkdir(screenshotDirectory, { recursive: true });
  await page.screenshot({ path: join(screenshotDirectory, `wallet-bonus-catalog-citation-prefill-${testInfo.project.name}.png`), fullPage: false });

  await form.locator('[name="startsOn"]').fill("2026-11-01");
  await form.locator('[name="endsOn"]').fill("2027-01-31");
  await form.locator('[name="sourceLabel"]').fill("Synthetic current issuer offer");
  await form.locator('[name="sourceEvidenceRef"]').fill("https://issuer.example/current-accepted-offer");
  await form.locator('[name="sourceAsOf"]').fill("2026-12-06");
  await form.getByRole("checkbox", { name: /verified my account accepted this offer/ }).check();
  await form.getByRole("button", { name: "Save private offer" }).click();
  await expect.poll(() => saved).not.toBeNull();
  expect(saved).toMatchObject({
    recordRef: expect.any(String),
    clientActionId: expect.any(String),
    recordType: "bonus_contract",
    data: {
      title: "75000 points welcome offer", offerType: "welcome", rewardKind: "points", rewardValue: "75000",
      minimumSpend: "5000.00", currency: "USD", accountRef: cardRef, startsOn: "2026-11-01", endsOn: "2027-01-31",
      sourceLabel: "Synthetic current issuer offer", sourceEvidenceRef: "https://issuer.example/current-accepted-offer",
      sourceAsOf: "2026-12-06", ownerConfirmedTerms: true,
    },
  });
  await expect(page.getByRole("status")).toContainText("Offer terms saved privately");
});

test("W1 reward-unit alias: preserve a loyalty program's public reward unit in the rendered draft", async ({ page }, testInfo) => {
  await page.route("**/api/v1/wallet/bonus-progress*", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ offers: [], liveSource: "not_connected", sourceCoverage: "unknown", issuerCoverage: { state: "not_connected", checkedCount: 0, authorizedCount: 0, moreAvailable: false } }),
  }));
  await page.route("**/api/v1/wallet/records*", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({ records: [programUnitCard], nextCursor: null }),
  }));

  await page.goto("/wallet/bonuses");
  const hints = page.locator("details.bonus-catalog-hints");
  await hints.locator("summary").click();
  await expect(hints).toContainText("100000 Hilton Honors bonus points");
  await hints.getByRole("button", { name: "Prefill review" }).click();
  const title = page.locator('[name="title"]');
  await expect(title).toHaveValue("Hilton Honors points offer");
  expect((await title.inputValue()).length).toBeLessThanOrEqual(32);
  await expect(page.locator('[name="rewardKind"]')).toHaveValue("points");
  const screenshotDirectory = resolve(process.cwd(), "evidence/screens");
  await mkdir(screenshotDirectory, { recursive: true });
  await page.screenshot({ path: join(screenshotDirectory, `wallet-bonus-catalog-unit-alias-${testInfo.project.name}.png`), fullPage: false });
});

async function activatePrefill(page: import("@playwright/test").Page) {
  const disclosure = page.locator("details.bonus-catalog-hints");
  await disclosure.locator("summary").click();
  await expect(disclosure).toHaveAttribute("open", "");
  await disclosure.getByRole("button", { name: "Prefill review" }).click();
  await expect(page.locator("details.bonus-manual-entry").nth(0)).toHaveAttribute("open", "");
  await expect(page.locator('[name="title"]')).toBeFocused();
}
