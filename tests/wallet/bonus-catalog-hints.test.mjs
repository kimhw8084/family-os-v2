import test from "node:test";
import assert from "node:assert/strict";
import { catalogBonusDraftCommand, walletBonusCatalogPrefill } from "../../packages/modules/wallet/src/catalog-bonus-drafts.ts";
import { CARD_CATALOG_SNAPSHOT, getCardCatalogProductById } from "../../packages/modules/wallet/card-catalog.mjs";

const card = (overrides = {}) => ({
  recordRef: "11111111-2222-4333-8444-555555555555",
  status: "active",
  data: {
    issuer: { value: "Chase", status: "confirmed" },
    product: { value: "Chase Sapphire Preferred Card", status: "confirmed" },
    catalogSnapshotVersion: "opencard-db@0.4.2",
    catalogProductId: "us-chase-sapphire-preferred",
    catalogLastVerified: "2026-07-24",
    catalogOfficialUrl: "https://issuer.example/chase-card",
    catalogSignupBonusHint: {
      amount: 75_000,
      unit: "points",
      spendRequired: 5_000,
      spendCurrency: "USD",
      months: 3,
      description: "Synthetic community hint: 75,000 points after $5,000 spend within 3 months.",
      asOf: "2026-07-24",
    },
    ...overrides,
  },
});

const catalogPrefill = (snapshotProduct) => {
  const product = getCardCatalogProductById(snapshotProduct.id);
  if (!product?.signupBonus) return null;
  return walletBonusCatalogPrefill({
  recordRef: product.id,
  status: "active",
  data: {
    product: product.name,
    catalogProductId: product.id,
    catalogSnapshotVersion: CARD_CATALOG_SNAPSHOT.catalogVersion,
    catalogLastVerified: product.lastVerified,
    catalogOfficialUrl: product.officialUrl,
    catalogSignupBonusHint: {
      amount: product.signupBonus.amount,
      unit: product.signupBonus.unit,
      spendRequired: product.signupBonus.spendRequired,
      spendCurrency: product.signupBonus.spendCurrency,
      months: product.signupBonus.months,
      description: product.signupBonus.description,
      asOf: product.signupBonus.asOf,
    },
  },
});
};

test("W1 catalog hint prefill exposes exact snapshot values but never supplies account dates or confirmation", () => {
  const result = walletBonusCatalogPrefill(card());
  assert.deepEqual(result, {
    key: "11111111-2222-4333-8444-555555555555:us-chase-sapphire-preferred:2026-07-24",
    cardRef: "11111111-2222-4333-8444-555555555555",
    productName: "Chase Sapphire Preferred Card",
    title: "75000 points welcome offer",
    rewardKind: "points",
    rewardUnitLabel: "points",
    rewardValue: "75000",
    minimumSpend: "5000.00",
    windowMonths: 3,
    description: "Synthetic community hint: 75,000 points after $5,000 spend within 3 months.",
    catalogAsOf: "2026-07-24",
    sourceLabel: "Community catalog hint · opencard-db@0.4.2",
    sourceAsOf: null,
    sourceEvidenceRef: null,
    officialUrl: "https://issuer.example/chase-card",
  });
  assert.equal(Object.hasOwn(result, "startsOn"), false);
  assert.equal(Object.hasOwn(result, "endsOn"), false);
  assert.equal(Object.hasOwn(result, "ownerConfirmedTerms"), false);
});

test("W1 keeps the catalog date separate from issuer-source evidence", () => {
  const result = walletBonusCatalogPrefill(card({
    catalogSignupBonusHint: {
      amount: 75_000, unit: "points", spendRequired: 5_000, spendCurrency: "USD", months: 3,
      description: "Synthetic hint without its own check date.",
    },
  }));
  assert.equal(result?.catalogAsOf, "2026-07-24", "the product page may still show the product snapshot date");
  assert.equal(result?.sourceAsOf, null, "a community catalog date is never an issuer citation date");
  assert.equal(result?.sourceEvidenceRef, null, "a general issuer product page is not evidence for the accepted offer");
});

test("W1 only normalizes exact supported units and USD spend with safe integer-money formatting", () => {
  const cash = walletBonusCatalogPrefill(card({
    catalogSignupBonusHint: { amount: 250.5, unit: "USD", spendRequired: 1_000.25, spendCurrency: "USD", description: "Synthetic cash hint" },
  }));
  assert.equal(cash?.rewardKind, "cash");
  assert.equal(cash?.rewardUnitLabel, "cash");
  assert.equal(cash?.rewardValue, "250.50");
  assert.equal(cash?.minimumSpend, "1000.25");
  assert.equal(cash?.windowMonths, null);
  const miles = walletBonusCatalogPrefill(card({
    catalogSignupBonusHint: { amount: 60_000, unit: "miles", spendRequired: 3_000, spendCurrency: "USD", description: "Synthetic miles hint" },
  }));
  assert.equal(miles?.rewardKind, "miles");
  assert.equal(miles?.rewardUnitLabel, "miles");
  assert.equal(miles?.rewardValue, "60000");
});

test("W1 maps explicitly named reward-unit aliases without losing the program label", () => {
  const hilton = walletBonusCatalogPrefill(card({
    catalogSignupBonusHint: { amount: 100_000, unit: "hilton_honors_bonus_points", spendRequired: 2_000, spendCurrency: "USD", months: 6, description: "Synthetic Hilton Honors hint" },
  }));
  assert.equal(hilton?.rewardKind, "points");
  assert.equal(hilton?.rewardUnitLabel, "Hilton Honors bonus points");
  assert.equal(hilton?.title, "Hilton Honors points offer");

  const statementCredit = walletBonusCatalogPrefill(card({
    catalogSignupBonusHint: { amount: 200, unit: "USD statement credit", spendRequired: 1_000, spendCurrency: "USD", months: 3, description: "Synthetic statement credit hint" },
  }));
  assert.equal(statementCredit?.rewardKind, "cash");
  assert.equal(statementCredit?.rewardUnitLabel, "statement credit");

  const rewardDollars = walletBonusCatalogPrefill(card({
    catalogSignupBonusHint: { amount: 150, unit: "reward_dollars", spendRequired: 3_000, spendCurrency: "USD", months: 6, description: "Synthetic reward-dollar hint" },
  }));
  assert.equal(rewardDollars?.rewardKind, "cash");
  assert.equal(rewardDollars?.rewardUnitLabel, "Reward Dollars");
});

test("pinned community hints produce private estimated welcome-offer candidates without account dates or issuer citations", () => {
  const hinted = CARD_CATALOG_SNAPSHOT.products.filter((product) => product.signupBonus);
  const eligible = hinted.filter((product) => catalogPrefill(product));
  const withoutIssuerUrl = eligible.filter((product) => !getCardCatalogProductById(product.id)?.officialUrl);
  const withIssuerUrl = eligible.length - withoutIssuerUrl.length;
  const citationReady = eligible.filter((product) => catalogPrefill(product)?.sourceEvidenceRef);
  assert.equal(hinted.length, 251);
  assert.equal(eligible.length, 180, "source-scoped historical products cannot create current welcome-offer references");
  assert.equal(withIssuerUrl, 173, "the old URL requirement blocked 11 otherwise safe estimated references");
  assert.equal(withoutIssuerUrl.length, 7, "a missing issuer link does not block safe private catalog reference preparation");
  assert.ok(hinted.some((product) => product.status !== "active" && catalogPrefill(product)),
    "catalog application status does not suppress preparation for a held household card");
  assert.equal(citationReady.length, 0, "community hints never become issuer evidence references");
  const drafts = eligible.map((snapshotProduct, index) => {
    const product = getCardCatalogProductById(snapshotProduct.id);
    assert.ok(product);
    return catalogBonusDraftCommand({
    recordRef: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    status: "active",
    data: {
      product: product.name,
      catalogProductId: product.id,
      catalogSnapshotVersion: CARD_CATALOG_SNAPSHOT.catalogVersion,
      catalogLastVerified: product.lastVerified,
      catalogOfficialUrl: product.officialUrl,
      catalogSignupBonusHint: {
        amount: product.signupBonus.amount,
        unit: product.signupBonus.unit,
        spendRequired: product.signupBonus.spendRequired,
        spendCurrency: product.signupBonus.spendCurrency,
        months: product.signupBonus.months,
        description: product.signupBonus.description,
        asOf: product.signupBonus.asOf,
      },
    },
  }, "2026-12-07T12:00:00.000Z");
  });
  assert.equal(drafts.filter(Boolean).length, 180);
  assert.ok(drafts.every((draft) => draft?.data.status === "estimated" && draft.data.ownerConfirmedTerms === false));
  assert.ok(drafts.every((draft) => draft?.data.startsOn === null && draft.data.endsOn === null));
  assert.ok(drafts.every((draft) => draft?.data.sourceEvidenceRef === null && draft.data.sourceAsOf === null));
  assert.ok(drafts.every((draft) => draft?.data.catalogHint.ownerOfferVerified === false));
  assert.equal(eligible.filter((product) => product.signupBonus.unit === "USD OneKeyCash").length, 0);
  assert.equal(eligible.filter((product) => product.signupBonus.unit === "free_night_awards").length, 0);
});

test("W1 leaves unsupported, non-USD, incomplete, and stale-version hints unprefilled", () => {
  assert.equal(walletBonusCatalogPrefill(card({ catalogSignupBonusHint: { amount: 100, unit: "free_night_awards", spendRequired: 500, spendCurrency: "USD", description: "Unsupported unit" } })), null);
  assert.equal(walletBonusCatalogPrefill(card({ catalogSignupBonusHint: { amount: 100, unit: "Avios", spendRequired: 500, spendCurrency: "USD", description: "Unmapped loyalty currency" } })), null);
  assert.equal(walletBonusCatalogPrefill(card({ catalogSignupBonusHint: { amount: 100, unit: "bilt_cash", spendRequired: 500, spendCurrency: "USD", description: "Platform-specific reward currency" } })), null);
  assert.equal(walletBonusCatalogPrefill(card({ catalogSignupBonusHint: { amount: 100, unit: "toString", spendRequired: 500, spendCurrency: "USD", description: "Prototype key is not a reward unit" } })), null);
  assert.equal(walletBonusCatalogPrefill(card({ catalogSignupBonusHint: { amount: 100, unit: "USD OneKeyCash", spendRequired: 500, spendCurrency: "USD", description: "Platform-specific credit unit" } })), null);
  assert.equal(walletBonusCatalogPrefill(card({ catalogSignupBonusHint: { amount: 100, unit: "USD", spendRequired: 500, spendCurrency: "CAD", description: "Foreign spend" } })), null);
  assert.equal(walletBonusCatalogPrefill(card({ catalogSignupBonusHint: { amount: 100, unit: "USD", spendRequired: null, spendCurrency: "USD", description: "Missing spend" } })), null);
  assert.equal(walletBonusCatalogPrefill(card({ catalogSnapshotVersion: "unknown-snapshot" })), null);
  assert.equal(walletBonusCatalogPrefill(card({ catalogOfficialUrl: "http://issuer.example/card" }))?.officialUrl, null,
    "an unsafe issuer link is omitted without suppressing the clearly unconfirmed community reference");
  assert.equal(walletBonusCatalogPrefill({ ...card(), status: "closed" }), null);
});

test("a supported community hint remains available when the catalog has no issuer URL", () => {
  const result = walletBonusCatalogPrefill(card({ catalogOfficialUrl: null }));
  assert.ok(result);
  assert.equal(result.officialUrl, null);
  const draft = catalogBonusDraftCommand(card({ catalogOfficialUrl: null }), "2026-12-07T12:00:00.000Z");
  assert.equal(draft?.data.catalogHint.officialProductUrl, null);
  assert.equal(draft?.data.sourceEvidenceRef, null);
  assert.equal(draft?.data.ownerConfirmedTerms, false);
});

test("W1 keeps query/fragment product links visible but never treats them as bonus evidence", () => {
  for (const url of ["https://issuer.example/card?campaign=public", "https://issuer.example/card#offer"]) {
    const result = walletBonusCatalogPrefill(card({ catalogOfficialUrl: url }));
    assert.ok(result, "a usable public reward hint still prepopulates");
    assert.equal(result.officialUrl, url);
    assert.equal(result.sourceEvidenceRef, null, "a general product page is not accepted-offer evidence");
  }
});

test("catalog duration stays a reference hint and never becomes an account's bonus deadline", () => {
  const draft = catalogBonusDraftCommand(card(), "2026-12-07T12:00:00.000Z");
  assert.ok(draft);
  assert.equal(draft.data.accountRef, card().recordRef);
  assert.equal(draft.data.status, "estimated");
  assert.equal(draft.data.ownerConfirmedTerms, false);
  assert.equal(draft.data.startsOn, null);
  assert.equal(draft.data.endsOn, null);
  assert.equal(draft.data.sourceEvidenceRef, null);
  assert.equal(draft.data.sourceAsOf, null);
  assert.equal(draft.data.catalogHint.windowMonths, 3);
  assert.equal(draft.data.catalogHint.catalogAsOf, "2026-07-24");
  assert.equal(draft.data.catalogHint.ownerOfferVerified, false);
  assert.equal(catalogBonusDraftCommand(card(), "2026-12-07T12:00:00.000Z")?.recordRef, draft.recordRef,
    "replays use stable private record identity");
});
