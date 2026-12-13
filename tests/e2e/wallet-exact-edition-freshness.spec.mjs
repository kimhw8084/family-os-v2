import { join } from "node:path";
import { expect, test } from "@playwright/test";

const sourceUrl = "https://www.americanexpress.com/content/dam/amex/en-us/company/legal/cardmember-agreements/public-site-2026-q3-pdf-cmas/cps-lending/amex-cash-magnet-09-30-2026.pdf";

test("an undated reward candidate shows its exact issuer as-of date and stale status", async ({ page }, testInfo) => {
  await page.route("**/api/v1/wallet/benefits?*", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: {
      ...body,
      cardIssuerRewards: [{
        cardRef: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        productId: "us-amex-cash-magnet",
        productName: "American Express Cash Magnet Card",
        sources: [{
          sourceId: "cash-magnet-as-of-2026-09-30",
          snapshotRef: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          url: sourceUrl,
          capturedAt: "2026-12-13T14:00:00.000Z",
          lastCheckedAt: "2026-12-13T14:00:00.000Z",
          fetchFreshness: "fresh",
          sourceAsOf: "2026-09-30",
          sourceEffectiveFrom: null,
          editionFreshness: "stale",
          program: {
            state: "source_candidates_unconfirmed",
            sourceAsOf: "2026-09-30",
            sourceEffectiveFrom: null,
            currentness: "unknown_until_explicit_source_edition_or_effective_date",
            coverage: { matchedRateCount: 1, note: "Synthetic source-evidence UI fixture." },
            terms: {
              rewardRate: { state: "observed_unconfirmed", value: [], candidates: [{
                basis: "percent_of_purchase", unit: "Reward Dollars", percentBps: "150", cadence: "billing_cycle",
                effectiveFrom: null, effectiveTo: null, scope: "Synthetic public issuer reward clause.",
              }], evidence: [], reason: "Synthetic public-source candidate." },
              rewardPromotions: { state: "unknown", value: null, candidates: [], evidence: [], reason: "Unavailable." },
              eligibility: { state: "unknown", value: null, candidates: [], evidence: [], reason: "Unavailable." },
              exclusions: { state: "unknown", value: null, candidates: [], evidence: [], reason: "Unavailable." },
              refundTreatment: { state: "unknown", value: null, candidates: [], evidence: [], reason: "Unavailable." },
              expiration: { state: "unknown", value: null, candidates: [], evidence: [], reason: "Unavailable." },
              stacking: { state: "unknown", value: null, candidates: [], evidence: [], reason: "Unavailable." },
            },
          },
        }],
        reconciliation: {
          state: "unknown", candidateRateCount: 0, undatedCandidateCount: 0,
          explicitlyEffectiveDatedCandidateCount: 0, corroboratedGroupCount: 0,
          conflictCount: 0, sourceVariantCount: 0, excludedNonCurrentSourceCount: 1,
          conflicts: [], sourceVariants: [], method: "Synthetic UI fixture.",
        },
      }],
    } });
  });

  await page.goto("/wallet/benefits", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Card reward rules" })).toBeVisible();
  const source = page.locator(".wallet-product-reward-source");
  await expect(source.locator(".wallet-product-reward-source-meta")).toContainText("edition 2026-09-30");
  await expect(source).toContainText("1.5% Reward Dollars");
  await expect(source).toContainText("per billing cycle");
  await expect(source).toContainText("Source date: 2026-09-30 · stale edition");
  await expect(source).toContainText("Effective dates and household applicability remain unverified");
  await expect(source).toContainText("these rates do not feed current estimates");
  await page.screenshot({ path: join("evidence/screens", `wallet-exact-edition-${testInfo.project.name}.png`), animations: "disabled", caret: "hide" });
});
