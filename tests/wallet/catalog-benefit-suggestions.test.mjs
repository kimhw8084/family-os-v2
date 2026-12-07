import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseCatalogBenefitTermSuggestion } from "../../packages/modules/wallet/catalog-benefit-suggestions.mjs";

test("suggests exact recurring statement-credit hints without asserting account terms", () => {
  assert.deepEqual(parseCatalogBenefitTermSuggestion("Get up to a $7 monthly statement credit after a qualifying subscription purchase."), {
    cap: "7.00", cadence: "monthly", capMinor: 700, source: "explicit_recurring_statement_credit_in_public_snapshot",
  });
  assert.deepEqual(parseCatalogBenefitTermSuggestion("With the $84 Disney Streaming Credit, get up to a $7 monthly statement credit after your qualifying subscription purchase."), {
    cap: "7.00", cadence: "monthly", capMinor: 700, source: "explicit_recurring_statement_credit_in_public_snapshot",
  });
  assert.deepEqual(parseCatalogBenefitTermSuggestion("Statement credits up to $300 semi-annually on prepaid bookings."), {
    cap: "300.00", cadence: "semiannual", capMinor: 30_000, source: "explicit_recurring_statement_credit_in_public_snapshot",
  });
  assert.deepEqual(parseCatalogBenefitTermSuggestion("Up to $200 in statement credits per calendar year for incidental fees."), {
    cap: "200.00", cadence: "calendar_annual", capMinor: 20_000, source: "explicit_recurring_statement_credit_in_public_snapshot",
  });
  assert.deepEqual(parseCatalogBenefitTermSuggestion("Every calendar year, earn up to $100 in statement credits on eligible purchases."), {
    cap: "100.00", cadence: "calendar_annual", capMinor: 10_000, source: "explicit_recurring_statement_credit_in_public_snapshot",
  });
});

test("leaves ambiguous, non-credit, unsupported cadence, and unrelated monthly activity unknown", () => {
  assert.equal(parseCatalogBenefitTermSuggestion("Up to $150 and another $1,000 in statement credits per calendar year."), null);
  assert.equal(parseCatalogBenefitTermSuggestion("Receive a $25 statement credit after three consecutive monthly taxi or rideshare transactions paid for with your card."), null);
  assert.equal(parseCatalogBenefitTermSuggestion("$65 statement credit each year after qualifying purchases."), null);
  assert.equal(parseCatalogBenefitTermSuggestion("Purchase protection up to $1,000 per item and $50,000 per calendar year."), null);
  assert.equal(parseCatalogBenefitTermSuggestion("Earn rewards each month."), null);
  assert.equal(parseCatalogBenefitTermSuggestion("$99999999999999999 monthly statement credit."), null);
});

test("offers only narrow extractable account hints from the pinned catalog and skips a known false-positive pattern", async () => {
  const catalog = JSON.parse(await readFile(new URL("../../packages/modules/wallet/catalog/us-credit-products-opencard-db-0.4.2.json", import.meta.url), "utf8"));
  const benefits = catalog.products.flatMap((product) => (product.benefits ?? []).map((benefit) => ({ productId: product.id, ...benefit })));
  const candidates = benefits.filter((benefit) => parseCatalogBenefitTermSuggestion(benefit.description));
  assert.equal(benefits.length, 1_760);
  assert.equal(candidates.length, 28);
  assert.equal(new Set(candidates.map((item) => item.productId)).size, 16);
  const taxiCredit = benefits.find((item) => item.title === "$25 statement credit for taxi or rideshare");
  assert.ok(taxiCredit);
  assert.equal(parseCatalogBenefitTermSuggestion(taxiCredit.description), null);
  for (const benefit of candidates) {
    const suggestion = parseCatalogBenefitTermSuggestion(benefit.description);
    assert.ok(suggestion);
    assert.equal(suggestion.source, "explicit_recurring_statement_credit_in_public_snapshot");
    assert.ok(Number.isSafeInteger(suggestion.capMinor));
  }
});
