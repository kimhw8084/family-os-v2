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
  await expect(form.locator('[name="sourceLabel"]')).toHaveValue("Community catalog hint · opencard-db@0.4.2");
  await expect(form.locator('[name="sourceEvidenceRef"]')).toHaveValue("");
  await expect(form.locator('[name="sourceAsOf"]')).toHaveValue("");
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

test("persisted catalog candidate is visible as unconfirmed and opens the minimal owner offer review", async ({ page }, testInfo) => {
  const offerRef = "77777777-2222-4333-8444-555555555555";
  const catalogHint = {
    kind: "community_signup_bonus_reference",
    source: "OpenCard DB",
    catalogVersion: "opencard-db@0.4.2",
    productId: "us-chase-sapphire-preferred",
    catalogAsOf: "2026-07-24",
    windowMonths: 3,
    description: catalogCard.data.catalogSignupBonusHint.description,
    officialProductUrl: "https://issuer.example/chase-card",
    ownerOfferVerified: false,
  };
  await page.route("**/api/v1/wallet/bonus-progress*", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      offers: [{
        contract: {
          recordRef: offerRef, title: "75000 points welcome offer", offerType: "welcome",
          reward: { kind: "points", value: "75000", currency: null }, accountRef: cardRef,
          currency: "USD", thresholdMinor: 500_000, startsOn: null, endsOn: null, status: "estimated",
          sourceLabel: "Community catalog hint · opencard-db@0.4.2", sourceEvidenceRef: null, sourceAsOf: null,
          ownerConfirmedTerms: false, catalogHint,
        },
        progress: {
          status: "unknown", confirmedSpend: null, pendingSpend: null, unresolvedActivityMinor: 0,
          threshold: { minor: 500_000, currency: "USD" }, remainingConfirmed: null,
          explanation: "Owner review required before eligible spend can be calculated.",
        },
        activities: [], returnForecast: null, issuerActivityCandidates: [],
      }],
      liveSource: "not_connected", sourceCoverage: "unknown",
      issuerCoverage: { state: "not_connected", checkedCount: 0, authorizedCount: 0, moreAvailable: false },
    }),
  }));
  await page.route("**/api/v1/wallet/records*", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({ records: [catalogCard], nextCursor: null }),
  }));

  await page.goto("/wallet/bonuses");
  const offer = page.locator("article.bonus-offer");
  await expect(offer.locator(".order-card-heading h3")).toHaveText("Welcome offer reference");
  await expect(offer.locator(".order-card-heading p")).toHaveText("Community catalog · amount and eligibility unverified");
  await expect(offer).toContainText("unverified reference");
  await expect(offer).toContainText("Community catalog reference · not account-specific");
  await expect(offer).toContainText("Snapshot as of 2026-07-24");
  await expect(offer).toContainText("3-month duration is a hint, not your account deadline");
  await expect(offer).toContainText("Source terms period: unknown through unknown");
  await expect(offer).toContainText("no evidence reference");
  await expect(page.locator("details.bonus-catalog-hints")).toHaveCount(0,
    "a persisted candidate replaces the duplicate form-prefill hint");
  if (testInfo.project.name.includes("mobile")) {
    const button = offer.getByRole("button", { name: "Compare account offer" });
    expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  const screenshotDirectory = resolve(process.cwd(), "evidence/screens");
  await mkdir(screenshotDirectory, { recursive: true });
  await page.screenshot({ path: join(screenshotDirectory, `wallet-bonus-persisted-candidate-${testInfo.project.name}.png`), fullPage: false });
  await offer.getByRole("button", { name: "Compare account offer" }).click();
  const form = page.locator("details.bonus-manual-entry").nth(0).locator("form.wallet-form");
  await expect(form.locator('[name="rewardValue"]')).toHaveValue("75000");
  await expect(form.locator('[name="minimumSpend"]')).toHaveValue("5000.00");
  await expect(form.locator('[name="startsOn"]')).toHaveValue("");
  await expect(form.locator('[name="endsOn"]')).toHaveValue("");
  await expect(form.locator('[name="sourceEvidenceRef"]')).toHaveValue("");
  await expect(form.locator('[name="sourceAsOf"]')).toHaveValue("");
  await expect(form.getByRole("checkbox", { name: /verified my account accepted this offer/ })).not.toBeChecked();
});

test("a reference without an issuer URL remains explicit and actionable without a broken link", async ({ page }) => {
  const offerRef = "77777777-3333-4333-8444-555555555555";
  await page.route("**/api/v1/wallet/bonus-progress*", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({
      offers: [{ contract: {
        recordRef: offerRef, title: "60000 points welcome offer", offerType: "welcome",
        reward: { kind: "points", value: "60000", currency: null }, accountRef: cardRef,
        currency: "USD", thresholdMinor: 300_000, startsOn: null, endsOn: null, status: "estimated",
        sourceLabel: "Community catalog hint · opencard-db@0.4.2", sourceEvidenceRef: null, sourceAsOf: null,
        ownerConfirmedTerms: false, catalogHint: { kind: "community_signup_bonus_reference", source: "OpenCard DB",
          catalogVersion: "opencard-db@0.4.2", productId: "us-barclays-arrival", catalogAsOf: null,
          windowMonths: 3, description: "Synthetic hint with no official product link", officialProductUrl: null, ownerOfferVerified: false },
      }, progress: { status: "unknown", confirmedSpend: null, pendingSpend: null, unresolvedActivityMinor: 0,
        threshold: { minor: 300_000, currency: "USD" }, remainingConfirmed: null,
        explanation: "Owner review required before eligible spend can be calculated." }, activities: [], returnForecast: null,
      }], liveSource: "not_connected", sourceCoverage: "unknown", issuerCoverage: { state: "not_connected", checkedCount: 0, authorizedCount: 0, moreAvailable: false },
    }),
  }));
  await page.route("**/api/v1/wallet/records*", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({ records: [{ ...catalogCard, data: {
      ...catalogCard.data,
      issuer: { status: "observed_unconfirmed", value: "Barclays" },
      catalogProductId: "us-barclays-arrival",
      catalogOfficialUrl: null,
      product: { status: "observed_unconfirmed", value: "Barclays Arrival World Mastercard" },
      catalogSignupBonusHint: { amount: 60_000, unit: "points", spendRequired: 3_000,
        spendCurrency: "USD", months: 3, description: "Synthetic Barclays Arrival hint", asOf: null },
    } }], nextCursor: null }),
  }));
  await page.goto("/wallet/bonuses");
  const offer = page.locator("article.bonus-offer");
  await expect(offer).toContainText("Community catalog reference · not account-specific");
  await expect(offer).toContainText("Linked account · Barclays Arrival World Mastercard");
  await expect(offer).toContainText("No issuer product link in the catalog");
  await expect(offer.getByRole("link")).toHaveCount(0);
  await expect(offer.getByRole("button", { name: "Compare account offer" })).toBeVisible();
  await page.screenshot({ path: join(process.cwd(), "evidence/screens", `wallet-bonus-reference-no-issuer-url-${test.info().project.name}.png`) });
});

test("official public offer candidates open a safe review draft without asserting account acceptance", async ({ page }, testInfo) => {
  const offerRef = "88888888-2222-4333-8444-555555555555";
  const sourceUrl = "https://creditcards.chase.com/rewards-credit-cards/disney/inspire";
  const issuerOffers = {
    version: 1, state: "source_candidates_unconfirmed", reconciliationState: "multiple_public_candidates_unreconciled",
    applicability: "unknown", checkedSourceCount: 2, partialCoverage: true,
    reason: "Public terms do not establish personalized account applicability.",
    sources: [{ url: sourceUrl, snapshotRef: "99999999-2222-4333-8444-555555555555", capturedAt: "2026-12-07T12:00:00.000Z", sourceAsOf: null, freshness: "fresh", editionFreshness: "unknown" }],
    candidates: [{
      rewardKind: "cash", rewardUnitLabel: "statement credit", rewardMinor: 20_000, rewardUnits: null,
      minimumSpendMinor: 100_000, windowMonths: 3, startsOn: null, endsOn: null, effectiveDateState: "unknown",
      corroboratingSourceCount: 1,
      applicability: { state: "unknown", reason: "Public product terms do not establish which offer this account received." },
      currentness: "unknown_without_explicit_offer_dates",
      sources: [{ url: sourceUrl, snapshotRef: "99999999-2222-4333-8444-555555555555", capturedAt: "2026-12-07T12:00:00.000Z",
        sourceAsOf: null, checkedAt: "2026-12-07T12:00:00.000Z", freshness: "fresh", editionFreshness: "unknown",
        evidenceQuote: "New cardmember offer: earn a $200 statement credit after spending $1,000 in the first 3 months.", evidenceQuoteOmitted: null }],
    }, {
      rewardKind: "cash", rewardUnitLabel: "statement credit", rewardMinor: 30_000, rewardUnits: null,
      minimumSpendMinor: 300_000, windowMonths: 3, startsOn: null, endsOn: null, effectiveDateState: "unknown",
      corroboratingSourceCount: 1,
      applicability: { state: "unknown", reason: "Public product terms do not establish which offer this account received." },
      currentness: "unknown_without_explicit_offer_dates",
      sources: [{ url: sourceUrl, snapshotRef: "99999999-2222-4333-8444-666666666666", capturedAt: "2026-12-07T12:00:01.000Z",
        sourceAsOf: null, checkedAt: "2026-12-07T12:00:01.000Z", freshness: "fresh", editionFreshness: "unknown",
        evidenceQuote: "New cardmember offer: earn a $300 statement credit after spending $3,000 in the first 3 months.", evidenceQuoteOmitted: null }],
    }],
  };
  await page.route("**/api/v1/wallet/bonus-progress*", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({
      offers: [{ contract: {
        recordRef: offerRef, title: "200 statement credit welcome offer", offerType: "welcome",
        reward: { kind: "cash", value: "20000", currency: "USD" }, accountRef: cardRef,
        currency: "USD", thresholdMinor: 100_000, startsOn: null, endsOn: null, status: "estimated",
        sourceLabel: "Community catalog hint · opencard-db@0.4.2", sourceEvidenceRef: null, sourceAsOf: null,
        ownerConfirmedTerms: false,
        catalogHint: { kind: "community_signup_bonus_reference", source: "OpenCard DB", catalogVersion: "opencard-db@0.4.2",
          productId: "us-chase-sapphire-preferred", catalogAsOf: "2026-07-24", windowMonths: 3,
          description: "Synthetic fixture", officialProductUrl: "https://issuer.example/chase-card", ownerOfferVerified: false, issuerOffers },
      }, progress: { status: "unknown", confirmedSpend: null, pendingSpend: null, unresolvedActivityMinor: 0,
        threshold: { minor: 100_000, currency: "USD" }, remainingConfirmed: null,
        explanation: "Offer applicability is unknown until owner review." }, activities: [], returnForecast: null, issuerActivityCandidates: [] }],
      liveSource: "not_connected", sourceCoverage: "unknown",
      issuerCoverage: { state: "not_connected", checkedCount: 0, authorizedCount: 0, moreAvailable: false },
    }),
  }));
  await page.route("**/api/v1/wallet/records*", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({ records: [catalogCard], nextCursor: null }),
  }));
  await page.goto("/wallet/bonuses");
  const offer = page.locator("article.bonus-offer");
  await expect(offer.locator(".order-card-heading h3")).toHaveText("Welcome offer reference");
  await expect(offer.locator(".order-card-heading p")).toHaveText("Community catalog · amount and eligibility unverified");
  await expect(offer.locator(".state-chip")).toHaveText("unverified reference");
  await expect(offer).toContainText("Conflicting public offer candidates · no variant selected");
  await expect(offer).toContainText("Official pages disagree on the offer terms");
  await expect(offer).toContainText("USD 200.00 · USD 1000.00 minimum spend · 3 months stated · exact offer dates unknown");
  await expect(offer).toContainText("account acceptance unknown");
  const source = offer.getByRole("link", { name: "Open captured issuer source" }).first();
  await expect(source).toHaveAttribute("href", sourceUrl);
  await expect(source).toHaveAttribute("rel", "noopener noreferrer");
  if (testInfo.project.name.includes("mobile")) {
    expect((await offer.getByRole("button", { name: "Review terms" }).first().boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  const screenshotDirectory = resolve(process.cwd(), "evidence/screens");
  await mkdir(screenshotDirectory, { recursive: true });
  await page.screenshot({ path: join(screenshotDirectory, `wallet-bonus-official-offer-candidate-${testInfo.project.name}.png`), fullPage: false });
  await offer.getByRole("button", { name: "Review terms" }).first().click();
  const disclosure = page.locator("details.bonus-manual-entry").nth(0);
  const form = disclosure.locator("form.wallet-form");
  await expect(form.locator('[name="title"]')).toHaveValue("200.00 statement credit welcome offer");
  await expect(form.locator('[name="rewardKind"]')).toHaveValue("cash");
  await expect(form.locator('[name="rewardValue"]')).toHaveValue("200.00");
  await expect(form.locator('[name="minimumSpend"]')).toHaveValue("1000.00");
  await expect(form.locator('[name="accountRef"]')).toHaveValue(cardRef);
  await expect(form.locator('[name="startsOn"]')).toHaveValue("");
  await expect(form.locator('[name="endsOn"]')).toHaveValue("");
  await expect(form.locator('[name="sourceEvidenceRef"]')).toHaveValue(sourceUrl);
  await expect(form.locator('[name="sourceAsOf"]')).toHaveValue("");
  await expect(form.getByRole("checkbox", { name: /verified my account accepted this offer/ })).not.toBeChecked();
  await expect(page.getByRole("status")).toContainText("Account applicability remains unknown");
});

test("issuer-only candidate remains actionable when the community catalog has no usable bonus hint", async ({ page }, testInfo) => {
  const sourceUrl = "https://creditcards.chase.com/rewards-credit-cards/disney/inspire";
  const issuerOffers = {
    version: 1, state: "source_candidates_unconfirmed", reconciliationState: "single_public_candidate_unconfirmed",
    applicability: "unknown", checkedSourceCount: 1, partialCoverage: true,
    reason: "Public terms do not establish personalized account applicability.", sources: [],
    candidates: [{ rewardKind: "cash", rewardUnitLabel: "statement credit", rewardMinor: 20_000, rewardUnits: null,
      minimumSpendMinor: 100_000, windowMonths: 3, startsOn: null, endsOn: null, effectiveDateState: "unknown",
      corroboratingSourceCount: 1, applicability: { state: "unknown", reason: "Account acceptance remains unknown." },
      currentness: "unknown_without_explicit_offer_dates", sources: [{ url: sourceUrl,
        snapshotRef: "99999999-3333-4333-8444-555555555555", capturedAt: "2026-12-07T12:00:00.000Z", sourceAsOf: null,
        checkedAt: "2026-12-07T12:00:00.000Z", freshness: "fresh", editionFreshness: "unknown",
        evidenceQuote: "Earn a $200 statement credit after spending $1,000 in the first 3 months.", evidenceQuoteOmitted: null }] }],
  };
  await page.route("**/api/v1/wallet/bonus-progress*", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({ offers: [{ contract: {
      recordRef: "88888888-3333-4333-8444-555555555555", title: "Official issuer welcome offer review · Disney Inspire Visa Card",
      offerType: "welcome", reward: { kind: "status", value: "Review issuer terms", currency: null }, accountRef: cardRef,
      currency: "USD", thresholdMinor: null, startsOn: null, endsOn: null, status: "estimated",
      sourceLabel: "Official issuer source candidates · account terms unknown", sourceEvidenceRef: null, sourceAsOf: null,
      ownerConfirmedTerms: false, catalogHint: { kind: "issuer_acquisition_offer_review", source: "official issuer page",
        productId: "us-chase-disney-inspire", catalogAsOf: null, windowMonths: null,
        description: issuerOffers.reason, officialProductUrl: null, ownerOfferVerified: false, issuerOnly: true, issuerOffers },
    }, progress: { status: "unknown", confirmedSpend: null, pendingSpend: null, unresolvedActivityMinor: 0,
      threshold: null, remainingConfirmed: null, explanation: "Issuer terms need owner review." },
    activities: [], returnForecast: null, issuerActivityCandidates: [] }], liveSource: "not_connected", sourceCoverage: "unknown",
    issuerCoverage: { state: "not_connected", checkedCount: 0, authorizedCount: 0, moreAvailable: false } }),
  }));
  const cardWithoutHint = { ...catalogCard, data: { ...catalogCard.data,
    product: { value: "Disney Inspire Visa Card", status: "confirmed" }, catalogProductId: "us-chase-disney-inspire",
    catalogSignupBonusHint: null, catalogOfficialUrl: sourceUrl } };
  await page.route("**/api/v1/wallet/records*", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({ records: [cardWithoutHint], nextCursor: null }),
  }));
  await page.goto("/wallet/bonuses");
  const offer = page.locator("article.bonus-offer");
  await expect(offer.locator(".state-chip")).toHaveText("issuer candidate");
  await expect(offer).toContainText("Official issuer terms candidate · account acceptance unknown");
  await expect(offer).toContainText("Official issuer text was captured for this card product");
  await expect(offer).toContainText("USD 200.00 · USD 1000.00 minimum spend");
  await expect(page.locator("details.bonus-catalog-hints")).toHaveCount(0);
  await expect(offer.getByRole("button", { name: "Review terms" })).toBeVisible();
  if (testInfo.project.name.includes("mobile")) {
    expect((await offer.getByRole("button", { name: "Review terms" }).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  const screenshotDirectory = resolve(process.cwd(), "evidence/screens");
  await mkdir(screenshotDirectory, { recursive: true });
  await page.screenshot({ path: join(screenshotDirectory, `wallet-bonus-issuer-only-candidate-${testInfo.project.name}.png`), fullPage: false });
  await offer.getByRole("button", { name: "Review terms" }).click();
  const form = page.locator("details.bonus-manual-entry").nth(0).locator("form.wallet-form");
  await expect(form.locator('[name="title"]')).toHaveValue("200.00 statement credit welcome offer");
  await expect(form.locator('[name="minimumSpend"]')).toHaveValue("1000.00");
  await expect(form.locator('[name="accountRef"]')).toHaveValue(cardRef);
  await expect(form.locator('[name="sourceEvidenceRef"]')).toHaveValue(sourceUrl);
  await expect(form.getByRole("checkbox", { name: /verified my account accepted this offer/ })).not.toBeChecked();
});

test("synthetic two-source World of Hyatt Business offer stays unconfirmed until owner review", async ({ page }, testInfo) => {
  const cardRecordRef = "11111111-2222-4333-8444-555555555555";
  const sourceUrl = "https://creditcards.chase.com/business-credit-cards/world-of-hyatt/hyatt-business-card";
  const corroboratingUrl = "https://creditcards.chase.com/travel-credit-cards/world-of-hyatt";
  const offerRef = "88888888-4444-4333-8444-555555555555";
  const issuerOffers = {
    version: 1, state: "source_candidates_unconfirmed", reconciliationState: "single_public_candidate_unconfirmed",
    applicability: "unknown", checkedSourceCount: 5, partialCoverage: true,
    reason: "Official public text is not an account-specific or accepted offer.",
    sources: [
      { url: sourceUrl, snapshotRef: "99999999-4444-4333-8444-555555555555", capturedAt: "2026-12-13T12:00:00.000Z", sourceAsOf: null, freshness: "fresh", editionFreshness: "unknown" },
      { url: corroboratingUrl, snapshotRef: "99999999-4444-4333-8444-666666666666", capturedAt: "2026-12-13T12:00:01.000Z", sourceAsOf: null, freshness: "fresh", editionFreshness: "unknown" },
    ],
    candidates: [{
      rewardKind: "points", rewardUnitLabel: "Bonus Points", rewardMinor: null, rewardUnits: 70_000,
      minimumSpendMinor: 700_000, windowMonths: 3, startsOn: null, endsOn: null, effectiveDateState: "unknown",
      corroboratingSourceCount: 2,
      applicability: { state: "unknown", reason: "Public product terms do not establish which offer this account received." },
      currentness: "unknown_without_explicit_offer_dates",
      sources: [
        { url: sourceUrl, snapshotRef: "99999999-4444-4333-8444-555555555555", capturedAt: "2026-12-13T12:00:00.000Z",
          sourceAsOf: null, checkedAt: "2026-12-13T12:00:00.000Z", freshness: "fresh", editionFreshness: "unknown",
          evidenceQuote: "Earn 70,000 Bonus Points after you spend $7,000 on purchases within the first 3 months of account opening.", evidenceQuoteOmitted: null },
        { url: corroboratingUrl, snapshotRef: "99999999-4444-4333-8444-666666666666", capturedAt: "2026-12-13T12:00:01.000Z",
          sourceAsOf: null, checkedAt: "2026-12-13T12:00:01.000Z", freshness: "fresh", editionFreshness: "unknown",
          evidenceQuote: "Earn 70,000 Bonus Points after you spend $7,000 on purchases within the first 3 months of account opening.", evidenceQuoteOmitted: null },
      ],
    }],
  };
  const card = { ...catalogCard, recordRef: cardRecordRef, data: { ...catalogCard.data,
    issuer: { value: "Chase", status: "confirmed" }, product: { value: "World of Hyatt Business Credit Card", status: "confirmed" },
    catalogProductId: "us-chase-world-of-hyatt-business", catalogSignupBonusHint: null,
    catalogOfficialUrl: sourceUrl } };
  await page.route("**/api/v1/wallet/bonus-progress*", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({ offers: [{ contract: {
      recordRef: offerRef, title: "Official issuer welcome offer review · World of Hyatt Business Credit Card",
      offerType: "welcome", reward: { kind: "status", value: "Review issuer terms", currency: null }, accountRef: cardRecordRef,
      currency: "USD", thresholdMinor: null, startsOn: null, endsOn: null, status: "estimated",
      sourceLabel: "Official issuer source candidates · account terms unknown", sourceEvidenceRef: null, sourceAsOf: null,
      ownerConfirmedTerms: false, catalogHint: { kind: "issuer_acquisition_offer_review", source: "official issuer page",
        productId: "us-chase-world-of-hyatt-business", catalogAsOf: null, windowMonths: 3,
        description: issuerOffers.reason, officialProductUrl: sourceUrl, ownerOfferVerified: false, issuerOnly: true, issuerOffers },
    }, progress: { status: "unknown", confirmedSpend: null, pendingSpend: null, unresolvedActivityMinor: 0,
      threshold: null, remainingConfirmed: null, explanation: "The public candidate is not the account's accepted offer." },
    activities: [], returnForecast: null, issuerActivityCandidates: [] }], liveSource: "not_connected", sourceCoverage: "unknown",
    issuerCoverage: { state: "not_connected", checkedCount: 0, authorizedCount: 0, moreAvailable: false } }),
  }));
  await page.route("**/api/v1/wallet/records*", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({ records: [card], nextCursor: null }),
  }));
  await page.goto("/wallet/bonuses");
  const offer = page.locator("article.bonus-offer");
  await expect(offer.locator(".state-chip")).toHaveText("issuer candidate");
  await expect(offer).toContainText("Official issuer terms candidate · account acceptance unknown");
  await expect(offer).toContainText("70,000 Bonus Points · USD 7000.00 minimum spend · 3 months stated · exact offer dates unknown");
  await expect(offer).toContainText("2 sources · offer dates not stated · account acceptance unknown");
  await expect(offer).toContainText("no bonus spend is attributed automatically");
  await expect(offer.getByRole("link", { name: "Open captured issuer source" })).toHaveCount(2);
  if (testInfo.project.name.includes("mobile")) {
    expect((await offer.getByRole("button", { name: "Review terms" }).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  const screenshotDirectory = resolve(process.cwd(), "evidence/screens");
  await mkdir(screenshotDirectory, { recursive: true });
  await page.screenshot({ path: join(screenshotDirectory, `wallet-bonus-hyatt-business-offer-${testInfo.project.name}.png`), fullPage: false });
  await offer.getByRole("button", { name: "Review terms" }).click();
  const form = page.locator("details.bonus-manual-entry").nth(0).locator("form.wallet-form");
  await expect(form.locator('[name="title"]')).toHaveValue("70000 Bonus Points welcome offer");
  await expect(form.locator('[name="rewardKind"]')).toHaveValue("points");
  await expect(form.locator('[name="rewardValue"]')).toHaveValue("70000");
  await expect(form.locator('[name="minimumSpend"]')).toHaveValue("7000.00");
  await expect(form.locator('[name="accountRef"]')).toHaveValue(cardRecordRef);
  await expect(form.locator('[name="startsOn"]')).toHaveValue("");
  await expect(form.locator('[name="endsOn"]')).toHaveValue("");
  await expect(form.locator('[name="sourceEvidenceRef"]')).toHaveValue(sourceUrl);
  await expect(form.locator('[name="sourceAsOf"]')).toHaveValue("");
  await expect(form.getByRole("checkbox", { name: /verified my account accepted this offer/ })).not.toBeChecked();
  await expect(page.getByRole("status")).toContainText("Account applicability remains unknown");
});

test("synthetic World of Hyatt free-night acquisition offer prepares a certificate review without accepting account terms", async ({ page }, testInfo) => {
  const cardRecordRef = "21111111-2222-4333-8444-555555555555";
  const offerRef = "28888888-4444-4333-8444-555555555555";
  const sourceUrl = "https://creditcards.chase.com/travel-credit-cards/world-of-hyatt";
  const snapshotRef = "29999999-4444-4333-8444-555555555555";
  const card = { ...catalogCard, recordRef: cardRecordRef, data: { ...catalogCard.data,
    issuer: { value: "Chase", status: "confirmed" }, product: { value: "World of Hyatt Credit Card", status: "confirmed" },
    catalogProductId: "us-chase-world-of-hyatt", catalogSignupBonusHint: null } };
  const candidate = {
    rewardKind: "certificate", rewardUnitLabel: "Free Nights", rewardMinor: null, rewardUnits: 4,
    minimumSpendMinor: 500_000, windowMonths: 3, startsOn: null, endsOn: null, effectiveDateState: "unknown",
    corroboratingSourceCount: 1, applicability: { state: "unknown", reason: "A public offer is not the account-specific offer accepted by this cardholder." },
    currentness: "unknown_without_explicit_offer_dates",
    sources: [{ url: sourceUrl, snapshotRef, capturedAt: "2026-12-13T12:00:00.000Z", sourceAsOf: null,
      checkedAt: "2026-12-13T12:00:00.000Z", freshness: "fresh", editionFreshness: "unknown",
      evidenceQuote: "Earn 4 Free Nights at any Category 1-4 Hyatt hotel after spending $5,000 within the first 3 months of account opening.",
      evidenceQuoteOmitted: null }],
  };
  await page.route("**/api/v1/wallet/bonus-progress*", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({ offers: [{ contract: {
      recordRef: offerRef, title: "Official issuer welcome offer review · World of Hyatt Credit Card",
      offerType: "welcome", reward: { kind: "status", value: "Review issuer terms", currency: null }, accountRef: cardRecordRef,
      currency: "USD", thresholdMinor: null, startsOn: null, endsOn: null, status: "estimated",
      sourceLabel: "Official issuer source candidates · account terms unknown", sourceEvidenceRef: null, sourceAsOf: null,
      ownerConfirmedTerms: false, catalogHint: { kind: "issuer_acquisition_offer_review", source: "official issuer page",
        productId: "us-chase-world-of-hyatt", catalogAsOf: null, windowMonths: 3,
        description: "Public product terms do not establish account-specific offer acceptance.", officialProductUrl: sourceUrl,
        ownerOfferVerified: false, issuerOnly: true, issuerOffers: {
          version: 1, state: "source_candidates_unconfirmed", reconciliationState: "single_public_candidate_unconfirmed",
          applicability: "unknown", checkedSourceCount: 3, partialCoverage: true,
          reason: "Public product terms do not establish the offer accepted for this account.",
          sources: [{ url: sourceUrl, snapshotRef, capturedAt: "2026-12-13T12:00:00.000Z", sourceAsOf: null, freshness: "fresh", editionFreshness: "unknown" }],
          candidates: [candidate],
        } },
    }, progress: { status: "unknown", confirmedSpend: null, pendingSpend: null, unresolvedActivityMinor: 0,
      threshold: null, remainingConfirmed: null, explanation: "The public candidate is not the account's accepted offer." },
    activities: [], returnForecast: null, issuerActivityCandidates: [] }], liveSource: "not_connected", sourceCoverage: "unknown",
    issuerCoverage: { state: "not_connected", checkedCount: 0, authorizedCount: 0, moreAvailable: false } }),
  }));
  await page.route("**/api/v1/wallet/records*", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({ records: [card], nextCursor: null }),
  }));
  await page.goto("/wallet/bonuses");
  const offer = page.locator("article.bonus-offer");
  await expect(offer).toContainText("4 Free Nights · USD 5000.00 minimum spend · 3 months stated · exact offer dates unknown");
  await expect(offer).toContainText("account acceptance unknown");
  if (testInfo.project.name.includes("mobile")) {
    expect((await offer.getByRole("button", { name: "Review terms" }).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  const screenshotDirectory = resolve(process.cwd(), "evidence/screens");
  await mkdir(screenshotDirectory, { recursive: true });
  await page.screenshot({ path: join(screenshotDirectory, `wallet-bonus-hyatt-free-nights-${testInfo.project.name}.png`), fullPage: false });
  await offer.getByRole("button", { name: "Review terms" }).click();
  const form = page.locator("details.bonus-manual-entry").nth(0).locator("form.wallet-form");
  await expect(form.locator('[name="title"]')).toHaveValue("4 Free Nights welcome offer");
  await expect(form.locator('[name="rewardKind"]')).toHaveValue("certificate");
  await expect(form.locator('[name="rewardValue"]')).toHaveValue("4 Free Nights");
  await expect(form.locator('[name="minimumSpend"]')).toHaveValue("5000.00");
  await expect(form.locator('[name="accountRef"]')).toHaveValue(cardRecordRef);
  await expect(form.locator('[name="startsOn"]')).toHaveValue("");
  await expect(form.locator('[name="endsOn"]')).toHaveValue("");
  await expect(form.locator("[name=sourceEvidenceRef]")).toHaveValue(sourceUrl);
  await expect(form.getByRole("checkbox", { name: /verified my account accepted this offer/ })).not.toBeChecked();
});

async function activatePrefill(page: import("@playwright/test").Page) {
  const disclosure = page.locator("details.bonus-catalog-hints");
  await disclosure.locator("summary").click();
  await expect(disclosure).toHaveAttribute("open", "");
  await disclosure.getByRole("button", { name: "Prefill review" }).click();
  await expect(page.locator("details.bonus-manual-entry").nth(0)).toHaveAttribute("open", "");
  await expect(page.locator('[name="title"]')).toBeFocused();
}
