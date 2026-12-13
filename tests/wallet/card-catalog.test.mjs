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
  assert.equal(metadata.productCount, 429);
  assert.equal(metadata.communitySnapshotProductCount, 428);
  assert.equal(metadata.issuerCuratedProductCount, 1);
  assert.deepEqual(metadata.fieldCoverage, {
    issuer: 429,
    officialProductUrl: 408,
    citedSources: 413,
    lastVerified: 422,
    annualFee: 399,
    rewardStructure: 422,
    signupBonus: 245,
    benefitDescriptions: 241,
  });
  assert.equal(metadata.coverage, "community_snapshot_with_issuer_curated_additions");
  assert.equal(metadata.accountTerms, "never_established_by_this_catalog");
});

test("current Lowe's PRO Rewards Amex stays distinct from the legacy Amex product and names Synchrony as issuer", () => {
  const product = getCardCatalogProductById("us-synchrony-mylowes-pro-rewards-amex");
  assert.ok(product);
  assert.equal(product.name, "MyLowe’s PRO Rewards American Express Card");
  assert.equal(product.catalogSourceId, "family-os-issuer-curated@2026-12-13");
  assert.equal(product.issuerId, "synchrony");
  assert.equal(product.status, "active");
  assert.equal(product.annualFee, null);
  assert.equal(product.signupBonus, null);
  assert.equal(product.benefits.length, 4);
  assert.equal(product.officialUrl, "https://businessapply.syf.com/cs/groups/public/documents/eb_tcdoc/CML/eb061339.html");
  assert.equal(product.sourceCount, 3);
  assert.equal(product.sourceOmissionCount, 0);
  assert.equal(getCardCatalogProductById("us-amex-lowes").issuerId, "amex");
  assert.equal(getCardCatalogProductById("us-amex-lowes").catalogSourceId, "opencard-db@0.4.2");
  const discovered = matchCardCatalogAccountName("MyLowe’s PRO Rewards American Express Card");
  assert.equal(discovered.status, "candidate");
  assert.equal(discovered.product.id, product.id);
  assert.equal(searchCardCatalogProducts("MyLowe’s PRO Rewards American Express", { limit: 4 })[0]?.id, product.id);
});

test("legacy Wells Fargo Bilt listing does not expose successor Bilt Card 2.0 URLs as issuer evidence", () => {
  const legacyBilt = getCardCatalogProductById("us-wells-fargo-bilt");
  assert.equal(legacyBilt.status, "discontinued");
  assert.equal(legacyBilt.officialUrl, null);
  assert.equal(legacyBilt.officialUrlWithheld, false,
    "version-mismatched links are omitted for source scope, not mislabeled as sensitive identifiers");
  assert.deepEqual(legacyBilt.sources, []);
  assert.equal(legacyBilt.sourceCount, 0);
  assert.equal(legacyBilt.sourceOmissionCount, 0);
  assert.equal(legacyBilt.lastVerified, null);
  assert.equal(legacyBilt.annualFee, null);
  assert.equal(legacyBilt.rewards, null);
  assert.equal(legacyBilt.signupBonus, null);
  assert.deepEqual(legacyBilt.benefits, [],
    "no successor-generation public outline or financial value is projected onto the discontinued product");
  assert.match(legacyBilt.sourceScopeNote, /no verified legacy terms source/i);
  assert.equal(legacyBilt.sourceScopeEvidenceUrl,
    "https://support.biltrewards.com/hc/en-us/articles/40834037331085-Bilt-Card-2-0-Transition");
  assert.equal(legacyBilt.sourceScopeEvidenceLabel, "Review issuer transition notice");
});

test("archived issuer-only listings are explicitly historical and cannot prefill current financial terms", () => {
  const excluded = [
    ["us-barclays-arrival", "2019-08-23"],
    ["us-barclays-arrival-plus", "2019-01-19"],
    ["us-barclays-cashforward", "2017-02-14"],
    ["us-barclays-diamond-resorts-international", "2021-02-27"],
    ["us-barclays-uber-visa", "2020-08-16"],
    ["us-chase-fairmont", "2016-08-09"],
  ];
  for (const [productId, capturedOn] of excluded) {
    const product = getCardCatalogProductById(productId);
    assert.equal(product.lastVerified, null, productId);
    assert.equal(product.annualFee, null, productId);
    assert.equal(product.rewards, null, productId);
    assert.equal(product.signupBonus, null, productId);
    assert.deepEqual(product.benefits, [], productId);
    assert.equal(product.officialUrl, null, productId);
    assert.deepEqual(product.sources, [], productId);
    assert.equal(product.sourceCount, 0, productId);
    assert.equal(product.sourceOmissionCount, 0, productId);
    assert.match(product.sourceScopeNote, new RegExp(`archived product-page capture dated ${capturedOn}`), productId);
    assert.equal(product.sourceScopeEvidenceUrl.startsWith("https://web.archive.org/web/"), true, productId);
    assert.equal(product.sourceScopeEvidenceLabel, "Review archived issuer page", productId);
  }
});

test("catalog benefit text omits public phone numbers before private wallet persistence", () => {
  const allways = getCardCatalogProductById("us-bank-of-america-allways-rewards");
  const contactBenefit = allways.benefits.find((benefit) => benefit.id === "dedicated-member-services");
  assert.ok(contactBenefit);
  assert.doesNotMatch(contactBenefit.description, /702[ .-]800[ .-]2088/);
  assert.match(contactBenefit.description, /\[contact number omitted\]/);

  const bonus = allways.signupBonus.description;
  assert.match(bonus, /30,000 Bonus Points/);
  assert.match(bonus, /\$1,500/);
  assert.doesNotMatch(bonus, /\[contact number omitted\]/,
    "ordinary money and reward values are not treated as contact identifiers");
});

test("Wyndham business discovery includes its separately sourced redemption benefit without fixing an account rate", () => {
  const business = getCardCatalogProductById("us-barclays-wyndham-rewards-earner-business");
  const benefit = business.benefits.find((item) => item.id === "free-night-redemption-discount");
  assert.ok(benefit);
  assert.equal(benefit.title, "Free Night Redemption Discount");
  assert.equal(benefit.source, "issuer");
  assert.equal(benefit.sourceUrl, "https://www.wyndhamrewardscreditcard.com/earner-business-card/");
  assert.match(benefit.description, /account-opening edition/i);
  assert.doesNotMatch(benefit.description, /\b(?:10|20)%\b/, "the catalog does not choose between source editions");
});

test("Chase Sapphire Reserve projects separately sourced current issuer benefits absent from the community row", () => {
  const reserve = getCardCatalogProductById("us-chase-sapphire-reserve");
  const expected = [
    "ihg-platinum-status", "apple-subscriptions", "doordash-membership", "doordash-promos",
    "stubhub-credit", "lyft-ride-credit-points", "peloton-credit-points",
  ];
  for (const benefitId of expected) {
    const benefit = reserve.benefits.find((item) => item.id === benefitId);
    assert.ok(benefit, benefitId);
    assert.equal(benefit.source, "issuer");
    assert.equal(benefit.sourceUrl, "https://www.chase.com/sapphire-cards/personal/reserve");
  }
  assert.equal(reserve.benefits.length, 25);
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

test("A1-CATALOG-ISSUER-OUTLINES-01: Gold and Sapphire Preferred benefits are separate exact-product issuer drafts", () => {
  const gold = getCardCatalogProductById("us-amex-gold");
  const goldById = new Map(gold.benefits.map((benefit) => [benefit.id, benefit]));
  assert.equal(goldById.size, gold.benefits.length, "curated issuer outlines replace duplicate community IDs");
  assert.equal(goldById.get("dining-credit").title, "Dining Credit");
  assert.equal(goldById.get("dining-credit").sourceUrl, "https://www.americanexpress.com/en-us/account/get-started/gold/explore-benefits");
  assert.equal(goldById.get("uber-cash-credit").source, "issuer");
  assert.equal(goldById.get("resy-credit").source, "issuer");
  assert.equal(goldById.get("hertz-five-star-status").source, "issuer");
  assert.equal(goldById.get("hotel-collection-benefit").source, "issuer");
  assert.match(goldById.get("dining-credit").description, /current issuer evidence/);

  const preferred = getCardCatalogProductById("us-chase-sapphire-preferred");
  const preferredById = new Map(preferred.benefits.map((benefit) => [benefit.id, benefit]));
  assert.equal(preferredById.size, preferred.benefits.length, "existing benefit IDs are overridden instead of duplicated");
  assert.equal(preferredById.get("hotel-credit").sourceUrl, "https://www.chase.com/sapphire-cards/personal/preferred");
  assert.equal(preferredById.get("application-fee-credit").source, "issuer");
  assert.equal(preferredById.get("apple-tv-subscription").source, "issuer");
  assert.equal(preferredById.get("peloton-points-boost").source, "issuer");
  assert.equal(preferredById.get("lyft-points-boost").source, "issuer");
  assert.equal(preferredById.get("emergency-evacuation").source, "issuer");
  assert.match(preferredById.get("apple-tv-subscription").description, /activation deadline/);
});

test("W1-CATALOG-08: issuer Guide to Benefits adds Reserve protection candidates without asserting coverage", () => {
  const product = getCardCatalogProductById("us-chase-sapphire-reserve");
  assert.equal(product?.benefits.length, 25);
  const returnProtection = product?.benefits.find((benefit) => benefit.id === "return-protection");
  assert.deepEqual(returnProtection, {
    id: "return-protection",
    title: "Return Protection",
    category: "insurance",
    description: "Return protection benefit; covered items and claim terms remain unconfirmed.",
    source: "issuer",
    sourceUrl: "https://www.chasebenefits.com/K113-006/pdf/BGC11559.pdf",
  });
  const issuerGuideBenefits = product?.benefits.filter((benefit) =>
    benefit.sourceUrl === "https://www.chasebenefits.com/K113-006/pdf/BGC11559.pdf");
  assert.equal(issuerGuideBenefits?.length, 9);
  assert.equal(issuerGuideBenefits?.some((benefit) => /\$\s?\d/.test(benefit.description)), false,
    "catalog expansion does not invent monetary amounts or personal coverage");
});

test("W1-CATALOG-09: current Platinum issuer benefit headings extend the community outline without personal terms", () => {
  const product = getCardCatalogProductById("us-amex-platinum");
  const business = getCardCatalogProductById("us-amex-business-platinum");
  const additions = product?.benefits.filter((benefit) => benefit.sourceUrl === "https://www.americanexpress.com/us/credit-cards/card/platinum/");
  assert.deepEqual(additions?.map(({ id, title, source, sourceUrl }) => ({ id, title, source, sourceUrl })), [
    { id: "hotel-credit", title: "Hotel Credit", source: "issuer", sourceUrl: "https://www.americanexpress.com/us/credit-cards/card/platinum/" },
    { id: "clear-credit", title: "CLEAR+ Credit", source: "issuer", sourceUrl: "https://www.americanexpress.com/us/credit-cards/card/platinum/" },
    { id: "resy-credit", title: "Resy Credit", source: "issuer", sourceUrl: "https://www.americanexpress.com/us/credit-cards/card/platinum/" },
    { id: "digital-entertainment-credit", title: "Digital Entertainment Credit", source: "issuer", sourceUrl: "https://www.americanexpress.com/us/credit-cards/card/platinum/" },
    { id: "lululemon-credit", title: "lululemon Credit", source: "issuer", sourceUrl: "https://www.americanexpress.com/us/credit-cards/card/platinum/" },
    { id: "walmart-plus-credit", title: "Walmart+ Credit", source: "issuer", sourceUrl: "https://www.americanexpress.com/us/credit-cards/card/platinum/" },
    { id: "oura-ring-credit", title: "Oura Ring Credit", source: "issuer", sourceUrl: "https://www.americanexpress.com/us/credit-cards/card/platinum/" },
  ]);
  assert.equal(product?.benefits.length, 13);
  assert.equal(business?.benefits.some((benefit) => additions?.some((item) => item.id === benefit.id && item.sourceUrl === benefit.sourceUrl)), false,
    "consumer Platinum source additions do not flow into Business Platinum");
  assert.equal(additions?.some((benefit) => /\$\s*\d/.test(benefit.description)), false,
    "source headings do not assert monetary allowances before term extraction");
});

test("W1-CATALOG-07: every projected product URL passes the wallet persistence identifier guard", () => {
  const snapshotPath = new URL("../../packages/modules/wallet/catalog/us-credit-products-opencard-db-0.4.2.json", import.meta.url);
  const rawProducts = JSON.parse(readFileSync(fileURLToPath(snapshotPath), "utf8")).products;
  const approvedPublicIdentifierPaths = new Map([
    ["us-barclays-aarp-essential-rewards", "/banking/credit-card/aarp/mastercard-world/co-brand-partner-site/f4556161-509f-4c39-9c6c-757c24490e9d/"],
    ["us-barclays-aarp-travel-rewards", "/banking/credit-card/aarp/mastercard-world/co-brand-partner-site/be971ac5-4adc-4971-917e-bd44e931a8b7/"],
  ]);
  const withoutKnownReferral = (value) => {
    try {
      const url = new URL(value);
      if (["cards.barclaycardus.com", "www.wyndhamrewardscreditcard.com"].includes(url.hostname) && url.pathname !== "/" &&
          url.searchParams.size > 0 && [...url.searchParams.keys()].every((key) => key.toLocaleLowerCase("en-US") === "referrerid")) {
        url.search = "";
        return url.toString();
      }
    } catch { /* test inputs are pinned URLs */ }
    return value;
  };
  const hasLongNumericIdentifier = (value) => {
    const withoutIsoDates = value.replace(/\b\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?\b/g, " ");
    return (withoutIsoDates.match(/(?:\d[ -]?){8,34}/g) ?? []).some((candidate) => candidate.replace(/\D/g, "").length >= 8);
  };
  const approvedPublicIdentifier = (product, value) => {
    try {
      const url = new URL(withoutKnownReferral(value));
      return product.issuerId === "barclays" && url.protocol === "https:" && url.hostname === "cards.barclaycardus.com" &&
        !url.username && !url.password && !url.port && !url.search && !url.hash &&
        approvedPublicIdentifierPaths.get(product.id) === url.pathname;
    } catch { return false; }
  };
  const rawNumericOfficialProducts = rawProducts.filter((product) => hasLongNumericIdentifier(product.officialUrl));
  const withheldOfficialProducts = rawProducts.filter((product) => hasLongNumericIdentifier(withoutKnownReferral(product.officialUrl)) &&
    !approvedPublicIdentifier(product, product.officialUrl));
  const unsafeCitationCount = rawProducts.reduce((count, product) => count + product.sources.filter(hasLongNumericIdentifier).length, 0);
  const affectedCitationProducts = rawProducts.filter((product) => product.sources.some(hasLongNumericIdentifier));
  const approvedOfficialExceptions = rawProducts.filter((product) => hasLongNumericIdentifier(product.officialUrl) && approvedPublicIdentifier(product, product.officialUrl));
  assert.equal(rawNumericOfficialProducts.length, 21);
  assert.equal(withheldOfficialProducts.length, 20);
  assert.equal(approvedOfficialExceptions.length, 1, "only one pinned public Barclaycard URL otherwise matches the numeric guard");
  assert.equal(unsafeCitationCount, 74);
  assert.equal(affectedCitationProducts.length, 58);
  const sourceScopeExcludedProductIds = new Set([
    "us-wells-fargo-bilt",
    "us-barclays-arrival",
    "us-barclays-arrival-plus",
    "us-barclays-cashforward",
    "us-barclays-diamond-resorts-international",
    "us-barclays-uber-visa",
    "us-chase-fairmont",
  ]);

  for (const raw of rawProducts) {
    const projected = getCardCatalogProductById(raw.id);
    assert.ok(projected, `safe projection should exist for ${raw.id}`);
    const normalizedOfficialUrl = withoutKnownReferral(raw.officialUrl);
    const sourceScopeExcluded = sourceScopeExcludedProductIds.has(raw.id);
    const withholdOfficialUrl = !sourceScopeExcluded && hasLongNumericIdentifier(normalizedOfficialUrl) && !approvedPublicIdentifier(raw, normalizedOfficialUrl);
    assert.equal(projected.officialUrlWithheld, withholdOfficialUrl, raw.id);
    assert.equal(projected.officialUrl, withholdOfficialUrl || sourceScopeExcluded ? null : normalizedOfficialUrl, raw.id);
    assert.equal(projected.status, raw.status, `snapshot status must stay explicit for ${raw.id}`);
    if (sourceScopeExcluded) {
      assert.equal(projected.sourceCount, 0, raw.id);
      assert.equal(projected.sourceOmissionCount, 0, raw.id);
      assert.deepEqual(projected.sources, [], raw.id);
    } else {
      assert.equal(projected.sourceCount, raw.sources.length, raw.id);
      const normalizedSources = raw.sources.map(withoutKnownReferral);
      assert.equal(projected.sourceOmissionCount, normalizedSources.filter((source) => hasLongNumericIdentifier(source) && !approvedPublicIdentifier(raw, source)).length, raw.id);
      assert.deepEqual(projected.sources, normalizedSources.filter((source) => !hasLongNumericIdentifier(source) || approvedPublicIdentifier(raw, source)), raw.id);
    }
    for (const url of [projected.officialUrl, ...projected.sources].filter(Boolean)) {
      assert.ok(!hasLongNumericIdentifier(url) || approvedPublicIdentifier(raw, url), `${raw.id} leaked a persistence-rejected URL`);
    }
  }

  const aarp = getCardCatalogProductById("us-barclays-aarp-essential-rewards");
  assert.equal(aarp?.status, "active");
  assert.equal(aarp?.officialUrl, "https://cards.barclaycardus.com" + approvedPublicIdentifierPaths.get("us-barclays-aarp-essential-rewards"));
  assert.equal(aarp?.officialUrlWithheld, false);
  assert.equal(aarp?.sourceCount, 2);
  assert.equal(aarp?.sourceOmissionCount, 0);
  assert.equal(aarp?.sources.length, 2);
});
