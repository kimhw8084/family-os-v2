import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  getCardCatalogProductById,
  getCardCatalogMetadata,
  matchCardCatalogAccountName,
  searchCardCatalogProducts,
} from "../../packages/modules/wallet/card-catalog.mjs";

test("W1-CATALOG-01: pinned US product snapshot reports its measured fields without claiming coverage", () => {
  const metadata = getCardCatalogMetadata();
  assert.equal(metadata.version, "opencard-db@0.4.2");
  assert.equal(metadata.sourceCommit, "b3f34f81b2a0f11a36a5eab4ce5ce5eaa109ea6a");
  assert.equal(metadata.sourceSha256, "3bd65d8237c4d3835656c45a5cb480319117a06abb4358e0b46db989966ac73d");
  assert.equal(metadata.productCount, 428);
  assert.deepEqual(metadata.fieldCoverage, {
    issuer: 428,
    officialProductUrl: 428,
    citedSources: 428,
    lastVerified: 428,
    annualFee: 406,
    rewardStructure: 428,
    signupBonus: 251,
    benefitDescriptions: 247,
  });
  assert.equal(metadata.coverage, "community_snapshot_not_complete");
  assert.equal(metadata.accountTerms, "never_established_by_this_catalog");
});

test("W1-CATALOG-02: search returns sourced product facts and excludes issuer artwork", () => {
  const products = searchCardCatalogProducts("Sapphire Preferred", { limit: 4 });
  const preferred = products.find((product) => product.id === "us-chase-sapphire-preferred");
  assert.ok(preferred);
  assert.equal(preferred.name, "Chase Sapphire Preferred® Card");
  assert.equal(preferred.annualFee.amount, 95);
  assert.equal(preferred.lastVerified, "2026-07-24");
  assert.ok(preferred.sources.some((source) => source.startsWith("https://")));
  assert.equal(Object.hasOwn(preferred, "image"), false);
  assert.equal(Object.hasOwn(preferred, "binHints"), false);
  assert.equal(products.length <= 4, true);
  assert.deepEqual(searchCardCatalogProducts("x"), []);
  assert.throws(() => searchCardCatalogProducts("sapphire", { limit: 31 }), /between 1 and 30/);
});

test("W1-CATALOG-03: exact account names produce one conservative product proposal", () => {
  const preferred = matchCardCatalogAccountName("Chase Sapphire Preferred ending in 0042");
  assert.equal(preferred.status, "candidate");
  assert.equal(preferred.product.id, "us-chase-sapphire-preferred");
  assert.equal(preferred.product.name, "Chase Sapphire Preferred® Card");

  const venture = matchCardCatalogAccountName("Capital One Venture X Rewards");
  assert.equal(venture.status, "candidate");
  assert.equal(venture.product.id, "us-capital-one-venture-x");
  assert.equal(venture.product.annualFee.amount, 395);
  assert.equal(venture.product.signupBonus.asOf, "2026-07-24");
  assert.equal(venture.product.signupBonus.spendCurrency, "USD");
});

test("W1-CATALOG-04: ambiguous, issuer-only, and unsupported source names stay unresolved", () => {
  const businessPlatinum = matchCardCatalogAccountName("Business Platinum Card");
  assert.equal(businessPlatinum.status, "ambiguous");
  assert.ok(businessPlatinum.products.length > 1);

  const gold = matchCardCatalogAccountName("American Express Gold Card");
  assert.equal(gold.status, "candidate");
  assert.equal(gold.product.id, "us-amex-gold");

  const chase = matchCardCatalogAccountName("Chase Credit Card");
  assert.equal(chase.status, "issuer_only");
  assert.equal(chase.issuer.issuerId, "chase");

  const unsupported = matchCardCatalogAccountName("Unknown Bank Platinum ending in 1234");
  assert.equal(unsupported.status, "unknown");
  assert.equal(unsupported.product, null);
  assert.equal(matchCardCatalogAccountName(null).status, "unknown");
  assert.throws(() => matchCardCatalogAccountName("Chase Sapphire", { limit: 11 }), /between 1 and 10/);
});

test("W1-CATALOG-05: benefit attribution preserves issuer, co-brand, and network distinctions", () => {
  const snapshotPath = new URL("../../packages/modules/wallet/catalog/us-credit-products-opencard-db-0.4.2.json", import.meta.url);
  const snapshot = JSON.parse(readFileSync(fileURLToPath(snapshotPath), "utf8"));
  for (const source of ["issuer", "co-brand", "network"]) {
    const raw = snapshot.products.find((product) => product.benefits.some((benefit) => benefit.source === source));
    assert.ok(raw, `snapshot should contain a ${source}-attributed benefit`);
    const product = searchCardCatalogProducts(raw.name, { limit: 30 }).find((candidate) => candidate.id === raw.id);
    assert.ok(product);
    assert.ok(product.benefits.some((benefit) => benefit.source === source));
  }
});

test("W1-CATALOG-06: product lookup returns only the pinned safe catalog projection", () => {
  const product = getCardCatalogProductById("us-amex-blue-cash-everyday");
  assert.equal(product?.id, "us-amex-blue-cash-everyday");
  assert.equal(product?.benefits.length, 9);
  assert.equal(getCardCatalogProductById("not-a-product"), null);
  assert.equal(getCardCatalogProductById({ toString: true }), null);
  assert.equal(Object.hasOwn(product ?? {}, "annualApr"), false);
  assert.equal(product?.sourceCount, 2);
  assert.equal(product?.sourceOmissionCount, 1);
  assert.equal(product?.sources.length, 1);
  assert.equal(product?.sources.some((source) => /91101-10-0/.test(source)), false);
});

test("W1-CATALOG-07: every projected product URL passes the wallet persistence identifier guard", () => {
  const snapshotPath = new URL("../../packages/modules/wallet/catalog/us-credit-products-opencard-db-0.4.2.json", import.meta.url);
  const rawProducts = JSON.parse(readFileSync(fileURLToPath(snapshotPath), "utf8")).products;
  const hasLongNumericIdentifier = (value) => {
    const withoutIsoDates = value.replace(/\b\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?\b/g, " ");
    return (withoutIsoDates.match(/(?:\d[ -]?){8,34}/g) ?? []).some((candidate) => candidate.replace(/\D/g, "").length >= 8);
  };
  const withheldOfficialProducts = rawProducts.filter((product) => hasLongNumericIdentifier(product.officialUrl));
  const unsafeCitationCount = rawProducts.reduce((count, product) => count + product.sources.filter(hasLongNumericIdentifier).length, 0);
  const affectedCitationProducts = rawProducts.filter((product) => product.sources.some(hasLongNumericIdentifier));
  assert.equal(withheldOfficialProducts.length, 21);
  assert.equal(unsafeCitationCount, 74);
  assert.equal(affectedCitationProducts.length, 58);

  for (const raw of rawProducts) {
    const projected = getCardCatalogProductById(raw.id);
    assert.ok(projected, `safe projection should exist for ${raw.id}`);
    assert.equal(projected.officialUrlWithheld, hasLongNumericIdentifier(raw.officialUrl), raw.id);
    assert.equal(projected.officialUrl, hasLongNumericIdentifier(raw.officialUrl) ? null : raw.officialUrl, raw.id);
    assert.equal(projected.status, raw.status, `snapshot status must stay explicit for ${raw.id}`);
    assert.equal(projected.sourceCount, raw.sources.length, raw.id);
    assert.equal(projected.sourceOmissionCount, raw.sources.filter(hasLongNumericIdentifier).length, raw.id);
    assert.deepEqual(projected.sources, raw.sources.filter((source) => !hasLongNumericIdentifier(source)), raw.id);
    for (const url of [projected.officialUrl, ...projected.sources].filter(Boolean)) {
      assert.equal(hasLongNumericIdentifier(url), false, `${raw.id} leaked a persistence-rejected URL`);
    }
  }

  const aarp = getCardCatalogProductById("us-barclays-aarp-essential-rewards");
  assert.equal(aarp?.status, "active");
  assert.equal(aarp?.officialUrl, null);
  assert.equal(aarp?.officialUrlWithheld, true);
  assert.equal(aarp?.sourceCount, 2);
  assert.equal(aarp?.sourceOmissionCount, 1);
  assert.equal(aarp?.sources.length, 1);
});
