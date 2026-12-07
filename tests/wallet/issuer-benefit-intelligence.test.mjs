import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createWalletRepository } from "../../packages/modules/wallet/persistence.mjs";
import { createPayloadCryptor } from "../../packages/platform/crypto/index.mjs";
import { getCardCatalogMetadata, getCardCatalogProductById } from "../../packages/modules/wallet/card-catalog.mjs";
import { createIssuerBenefitIntelligenceWorker } from "../../packages/modules/wallet/issuer-benefit-worker.mjs";
import {
  ISSUER_BENEFIT_INTELLIGENCE_VERSION,
  extractIssuerBenefitIntelligence,
  htmlToIssuerText,
  isIssuerBenefitSourceUrl,
  issuerBenefitLinkedTermCandidates,
  issuerBenefitSourceCandidates,
  resolveIssuerBenefitField,
} from "../../packages/modules/wallet/issuer-benefit-intelligence.mjs";
import { fixture } from "../platform/helpers.mjs";

const NOW = "2026-12-07T12:00:00.000Z";
const HOST = "https://creditcards.chase.com/rewards-credit-cards/sapphire/reserve";

function textFixture(amount, effectiveFrom = "2026-01-01", effectiveTo = "2026-12-31") {
  return [
    "Streaming Credits",
    "Receive up to $" + amount + " in statement credits each month for eligible streaming subscriptions. Enrollment required. Only primary cardmembers are eligible. Purchases through third-party app stores are excluded. Effective as of " + effectiveFrom + " and expires on " + effectiveTo + ".",
  ].join("\n");
}

test("official benefit extraction preserves field evidence, explicit effective dates, and personalized uncertainty", () => {
  const text = textFixture("7.00");
  const result = extractIssuerBenefitIntelligence({
    sourceText: text,
    sourceUrl: HOST,
    issuerId: "chase",
    productId: "product-fixture",
    benefits: [{ id: "streaming-credit", title: "Streaming Credits", description: "Streaming subscription statement credit" }],
    capturedAt: NOW,
    contentSha256: createHash("sha256").update(text).digest("hex"),
  });
  const candidate = result.candidates[0];
  assert.equal(candidate.state, "source_match_unconfirmed");
  assert.equal(candidate.terms.amountMinor.value, "700");
  assert.equal(candidate.terms.amountSchedule.state, "observed_unconfirmed");
  assert.deepEqual(candidate.terms.amountSchedule.value, [{ amountMinor: "700", currency: "USD", kind: "statement_credit", cadence: "monthly" }]);
  assert.equal(candidate.terms.cadence.value, "monthly");
  assert.equal(candidate.terms.enrollmentRequirement.value, "required");
  assert.equal(candidate.terms.effectiveFrom.value, "2026-01-01");
  assert.equal(candidate.terms.effectiveTo.value, "2026-12-31");
  assert.equal(candidate.terms.applicability.state, "unknown");
  assert.equal(result.source.sourceAsOf, null, "page capture is not promoted to issuer publication or effective date");
  assert.ok(candidate.terms.exclusions.evidence[0].quote.includes("third-party app stores"));
});

test("issuer benefit fixture keeps merchant, eligibility, enrollment, renewal and expiry terms separately sourced", () => {
  const sourceText = [
    "Premium Streaming Credit",
    "Primary cardmembers may receive up to $12 in statement credits per calendar month when they enroll. The credit applies only to purchases made through StreamCo directly. Purchases through third-party app stores are not eligible. Enrollment required.",
    "The benefit renews each cardmember year. Unused credits expire on account anniversary. Effective on 2026-01-01 and valid through 2026-12-31.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: HOST, issuerId: "chase", productId: "field-coverage-fixture",
    benefits: [{ id: "streaming", title: "Premium Streaming Credit", description: "Synthetic test passage only" }],
    capturedAt: NOW,
  });
  const terms = result.candidates[0].terms;
  assert.equal(terms.amountMinor.value, "1200");
  assert.equal(terms.cadence.value, "monthly", JSON.stringify(terms.cadence));
  assert.equal(terms.enrollmentRequirement.value, "required");
  assert.ok(terms.merchantConstraints.value.some((text) => text.includes("made through StreamCo")), JSON.stringify(terms.merchantConstraints));
  assert.ok(terms.eligibility.value.some((text) => text.includes("Primary cardmembers")), JSON.stringify(terms.eligibility));
  assert.ok(terms.exclusions.value.some((text) => text.includes("third-party app stores")));
  assert.ok(terms.renewal.value.some((text) => text.includes("renews each cardmember year")));
  assert.ok(terms.expiration.value.some((text) => text.includes("expire on account anniversary")));
  assert.equal(terms.effectiveFrom.value, "2026-01-01");
  assert.equal(terms.effectiveTo.value, "2026-12-31");
  assert.equal(terms.applicability.state, "unknown");
  for (const field of ["amountMinor", "cadence", "enrollmentRequirement", "merchantConstraints", "eligibility", "exclusions", "renewal", "expiration", "effectiveFrom", "effectiveTo"]) {
    assert.ok(terms[field].evidence.length > 0, `${field} retains passage-level evidence`);
  }
});

test("a single issuer cadence in a benefit section binds a separately stated credit amount without guessing across schedules", () => {
  const sourceText = [
    "Direct Streaming Credit",
    "Receive up to $9.50 in statement credits for StreamCo subscriptions paid directly to StreamCo.",
    "The credit is available each calendar month while the account is open.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: HOST, issuerId: "chase", productId: "separate-cadence-fixture",
    benefits: [{ id: "direct-streaming", title: "Direct Streaming Credit" }], capturedAt: NOW,
  });
  assert.deepEqual(result.candidates[0].terms.amountSchedule.value, [
    { amountMinor: "950", currency: "USD", kind: "statement_credit", cadence: "monthly" },
  ]);

  const conflictingText = [
    "Direct Streaming Credit",
    "Receive up to $9.50 in statement credits for direct subscriptions, with a separate annual cap of $80.",
    "The monthly credit is available each calendar month; the annual cap resets every calendar year.",
  ].join("\n");
  const conflicting = extractIssuerBenefitIntelligence({
    sourceText: conflictingText, sourceUrl: HOST, issuerId: "chase", productId: "multi-cadence-fixture",
    benefits: [{ id: "direct-streaming", title: "Direct Streaming Credit" }], capturedAt: NOW,
  });
  assert.ok(conflicting.candidates[0].terms.amountSchedule.value.every((item) => item.cadence === null),
    "two section cadences are not assigned to individual amounts without a local binding");
});

test("monetary schedules separate statement credits from estimated values and insurance limits", () => {
  const sourceText = [
    "Airport Lounge Access",
    "Enjoy over $850 in annual value through airport lounges and partner access.",
    "Travel Insurance",
    "Trip cancellation coverage pays up to $10,000 per covered trip under the insurance policy.",
    "Uber Cash",
    "Add your card to receive $15 in Uber Cash each month, plus a bonus $20 in December when you select this card for payment.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: "https://www.americanexpress.com/us/credit-cards/card/platinum/", issuerId: "amex", productId: "schedule-fixture",
    benefits: [
      { id: "lounge", title: "Airport Lounge Access" },
      { id: "insurance", title: "Travel Insurance" },
      { id: "uber", title: "Uber Cash" },
    ], capturedAt: NOW,
  });
  assert.equal(result.candidates[0].terms.amountMinor.state, "unknown", "estimated access value is not a wallet credit amount");
  assert.equal(result.candidates[0].terms.amountKind.value, "estimated_value");
  assert.equal(result.candidates[1].terms.amountMinor.state, "unknown", "insurance coverage limit is not a recurring card credit");
  assert.equal(result.candidates[1].terms.amountKind.value, "insurance_limit");
  assert.deepEqual(result.candidates[1].terms.coverageLimits.value, [
    { amountMinor: "1000000", currency: "USD", scope: "per covered trip" },
  ]);
  assert.deepEqual(result.candidates[2].terms.amountSchedule.value, [
    { amountMinor: "1500", currency: "USD", kind: "closed_loop_cash", cadence: "monthly" },
    { amountMinor: "2000", currency: "USD", kind: "closed_loop_cash", cadence: "calendar_month_12" },
  ]);
  assert.equal(result.candidates[2].terms.amountMinor.state, "disputed", "a compound schedule is not reduced to one misleading allowance amount");
});

test("issuer term parsing preserves service discount scope and reward-rate units without inventing effective dates", () => {
  const sourceText = [
    "Auto Pay savings",
    "New enrollees to Verizon's Auto Pay for wireless bills can get up to $10/month off each eligible account or line.",
    "New enrollees to Verizon's Auto Pay for Fios bills can get up to $10/mo off each eligible Fios service, up to $20/mo depending on the combination of services you select.",
    "Enrollment in Verizon's Auto Pay and paper-free billing is required.",
    "Device Financing Offer for Verizon Visa Card",
    "Verizon Visa Card holders get interest-free financing with 36 equal monthly payments on eligible device purchases with active phone lines made with the card.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: "https://www.verizon.com/support/verizon-visa-card-faqs/", issuerId: "synchrony",
    productId: "us-synchrony-verizon-visa", benefits: [
      { id: "auto-pay-savings", title: "Auto Pay savings" },
      { id: "device-financing", title: "0% APR device financing" },
    ], capturedAt: NOW,
  });
  const autoPay = result.candidates[0].terms;
  assert.equal(result.candidates[0].matchedPassageCount > 0, true);
  assert.equal(autoPay.amountSchedule.state, "observed_unconfirmed");
  assert.deepEqual(autoPay.amountSchedule.value.map(({ amountMinor, cadence, kind, scope }) => ({ amountMinor, cadence, kind, scope })), [
    { amountMinor: "1000", cadence: "monthly", kind: "service_discount", scope: "each eligible account or line" },
    { amountMinor: "1000", cadence: "monthly", kind: "service_discount", scope: "each eligible Fios service" },
    { amountMinor: "2000", cadence: "monthly", kind: "service_discount", scope: "the combination of services you select" },
  ]);
  assert.equal(autoPay.amountMinor.state, "disputed", "separate line/service caps are not collapsed into one allowance amount");
  assert.equal(autoPay.enrollmentRequirement.value, "required");
  assert.ok(autoPay.eligibility.value.some((item) => item.includes("New enrollees")));
  assert.ok(autoPay.merchantConstraints.value.some((item) => item.includes("eligible account or line")));
  assert.equal(autoPay.effectiveFrom.state, "unknown", "retrieval time is not promoted to an issuer effective date");

  const statusPoints = extractIssuerBenefitIntelligence({
    sourceText: ["Status Points", "In each monthly billing cycle the primary cardholder earns 10 Status Points for every US$5,000 in Eligible Purchases made in such month, up to a maximum of 100 Status Points per calendar year which resets on January 1st of each calendar year."].join("\n"),
    sourceUrl: "https://credit.syf.com/essimages/cs/groups/ess_webasset/dualcard/@cathay/en/html/ess011383.html", issuerId: "synchrony",
    productId: "us-synchrony-cathay-pacific", benefits: [{ id: "status-points", title: "Earn 10 Status Points per USD5,000 spent" }], capturedAt: NOW,
  }).candidates[0].terms;
  assert.equal(statusPoints.rewardRate.state, "observed_unconfirmed");
  assert.deepEqual(statusPoints.rewardRate.value, [{
    basis: "units_per_spend", unit: "Status Points", rewardUnits: "10", spendMinor: "500000", spendCurrency: "USD",
    cadence: "monthly", capUnits: "100", capCadence: "calendar_annual", scope: "In each monthly billing cycle the primary cardholder earns 10 Status Points for every US$5,000 in Eligible Purchases made in such month, up to a maximum of 100 Status Points per calendar year which resets on January 1st of each calendar year.",
  }]);
  assert.equal(statusPoints.effectiveFrom.state, "unknown");
});

test("HTML heading boundaries prevent adjacent benefit amounts leaking into another benefit", () => {
  const sourceText = htmlToIssuerText("<h2>Streaming Credit</h2><p>Up to $7 each month for streaming subscriptions.</p><h2>Hotel Credit</h2><p>Up to $600 per calendar year for qualifying hotel bookings.</p>");
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: HOST, issuerId: "chase", productId: "product-fixture",
    benefits: [{ id: "streaming", title: "Streaming Credit", description: "Streaming subscription statement credit" }],
    capturedAt: NOW,
  });
  assert.equal(result.candidates[0].terms.amountMinor.value, "700");
  assert.equal(result.candidates[0].terms.cadence.value, "monthly");
  assert.ok(result.candidates[0].terms.amountMinor.evidence.every((item) => !item.quote?.includes("$600")));
});

test("exact unmarked benefit labels remain isolated evidence boundaries on pages with semantic headings", () => {
  const sourceText = htmlToIssuerText([
    "<h2>Cardmember Benefits</h2>",
    "<p>Streaming Credit</p><p>Receive up to $8.25 in statement credits each calendar month.</p>",
    "<p>Hotel Credit</p><p>Receive up to $200 in statement credits each calendar year for eligible bookings.</p>",
  ].join(""));
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: HOST, issuerId: "chase", productId: "unmarked-benefit-label-fixture",
    benefits: [
      { id: "streaming", title: "Streaming Credit" },
      { id: "hotel", title: "Hotel Credit" },
    ],
    capturedAt: NOW,
  });
  assert.equal(result.version, ISSUER_BENEFIT_INTELLIGENCE_VERSION);
  assert.ok(result.candidates[0].matchedPassageCount >= 1);
  assert.equal(result.candidates[0].terms.amountMinor.value, "825");
  assert.equal(result.candidates[0].terms.cadence.value, "monthly");
  assert.ok(result.candidates[0].terms.amountMinor.evidence.every((item) => !item.quote?.includes("$200")));
  assert.equal(result.candidates[1].terms.amountMinor.value, "20000");
  assert.equal(result.candidates[1].terms.cadence.value, "calendar_annual");
  assert.ok(result.candidates[1].terms.amountMinor.evidence.every((item) => !item.quote?.includes("$8.25")));
});

test("conflicting exact term candidates are disputed and malformed evidence is not accepted", () => {
  const sourceText = htmlToIssuerText("<h2>Streaming Credits</h2><p>Receive up to $7.00 in statement credits each month for eligible streaming subscriptions.</p>") + "\n" +
    htmlToIssuerText("<h2>Streaming Credits</h2><p>Receive up to $9.00 in statement credits each month for eligible streaming subscriptions.</p>");
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: HOST, issuerId: "chase", productId: "product-fixture",
    benefits: [{ id: "streaming-credit", title: "Streaming Credits", description: "Streaming subscription statement credit" }],
    capturedAt: NOW,
  });
  assert.equal(result.candidates[0].terms.amountMinor.state, "disputed");
  assert.throws(() => extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: "https://attacker.invalid/terms", issuerId: "chase", productId: "product-fixture",
    benefits: [], capturedAt: NOW,
  }), /issuer_snapshot_input_invalid/);
  assert.throws(() => extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: HOST, issuerId: "chase", productId: "product-fixture",
    benefits: [], capturedAt: NOW, discoveredFromUrl: "https://attacker.invalid/product",
  }), /issuer_snapshot_input_invalid/, "source-parent provenance must satisfy the same issuer allowlist");
  assert.throws(() => extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: HOST, issuerId: "chase", productId: "product-fixture",
    benefits: [{ id: "x", title: "Streaming Credits" }], capturedAt: NOW, contentSha256: "bad",
  }), /issuer_content_hash_invalid/);
  assert.throws(() => extractIssuerBenefitIntelligence({
    sourceText: " \n ", sourceUrl: HOST, issuerId: "chase", productId: "product-fixture",
    benefits: [], capturedAt: NOW,
  }), /issuer_text_empty/);
});

test("issuer URL acquisition is restricted to exact configured issuer domain families", () => {
  assert.deepEqual(issuerBenefitSourceCandidates({
    issuerId: "chase",
    officialUrl: "https://creditcards.chase.com/card",
    sources: ["https://www.chase.com/terms", "https://chase.com.attacker.invalid/terms", "http://chase.com/terms"],
  }), ["https://creditcards.chase.com/card", "https://www.chase.com/terms"]);
  assert.deepEqual(issuerBenefitSourceCandidates({
    issuerId: "unconfigured-issuer",
    officialUrl: "https://issuer.invalid/card",
    sources: ["https://issuer.invalid/terms"],
  }), []);
  assert.equal(htmlToIssuerText("<script>ignore</script><p>Amount &amp; cadence</p>"), "Amount & cadence");
  const repeatedNavigation = `<p>${"x".repeat(1800)}</p>`.repeat(1250) + "<p>Unique Card Benefits Terms</p>";
  const compacted = htmlToIssuerText(repeatedNavigation);
  assert.equal(compacted, `${"x".repeat(1800)}\nUnique Card Benefits Terms`,
    "repeated navigation copy is deduplicated without dropping unique source text before the size guard");
});

test("benefit-term links are discovered only from allowlisted issuer pages and bounded to issuer terms", () => {
  const links = issuerBenefitLinkedTermCandidates(`
    <script><a href="https://attacker.invalid/benefits/terms">Benefits Terms</a></script>
    <a href="/rewards">Rewards</a>
    <a href="/card-benefits/guide">Guide to Benefits</a>
    <a href="https://chase.com/personal/credit-cards/rewards/terms">Rewards Program Terms and Conditions</a>
    <a href="https://www.chase.com/us/credit-cards/platinum/terms">Rates &amp; Fees</a>
    <a href="/card-benefits">Card Benefits</a>
    <a href="https://untrusted.creditcards.chase.com/benefit-terms">Benefit Terms</a>
    <a href="https://attacker.invalid/benefit-terms">Benefit Terms</a>
    <a href="/benefits/terms?id=customer-token">Benefit Terms</a>
    <a href="/benefits/terms/12345678">Benefit Terms</a>
    <a href="/terms-of-use">Terms of Use</a>
  `, HOST, "chase");
  assert.deepEqual(links, [
    { url: "https://creditcards.chase.com/card-benefits/guide", label: "Guide to Benefits" },
    { url: "https://chase.com/personal/credit-cards/rewards/terms", label: "Rewards Program Terms and Conditions" },
    { url: "https://www.chase.com/us/credit-cards/platinum/terms", label: "Rates & Fees" },
    { url: "https://creditcards.chase.com/card-benefits", label: "Card Benefits" },
  ]);
  assert.deepEqual(issuerBenefitLinkedTermCandidates(`<a href="https://www.firstbankcard.com/lynx/">Summary of Credit Terms</a>
    <a href="https://ss7.vzw.com/is/content/VerizonWireless/Device-Payment-Agreement-Template">Device Payment Terms &amp; Conditions</a>`,
  "https://www.anacardusa.com/en/benefits", "fnbo"), [
    { url: "https://www.firstbankcard.com/lynx/", label: "Summary of Credit Terms" },
  ], "cross-host source discovery requires a separately allowlisted issuer host");
  assert.deepEqual(issuerBenefitLinkedTermCandidates(`<a href="https://ss7.vzw.com/is/content/VerizonWireless/Device-Payment-Agreement-Template">Device Payment Terms &amp; Conditions</a>`,
    "https://www.verizon.com/support/verizon-visa-card-faqs/", "synchrony"), [
    { url: "https://ss7.vzw.com/is/content/VerizonWireless/Device-Payment-Agreement-Template", label: "Device Payment Terms & Conditions" },
  ]);
  assert.deepEqual(issuerBenefitLinkedTermCandidates('<a href="https://attacker.invalid/terms">Terms and Conditions</a>',
    "https://attacker.invalid/card", "chase"), []);
});

test("issuer-disclosed co-brand pages expand source acquisition only for their matching issuer", () => {
  const sources = [
    ["us-barclays-hawaiian-airlines-world-elite", "barclays", "www.boh.com"],
    ["us-booking-com-genius-rewards-visa-signature", "first-electronic-bank", "www.booking.com"],
    ["us-comenity-playstation-visa", "comenity", "www.playstation.com"],
    ["us-first-ana-card-usa-plus", "fnbo", "www.anacardusa.com"],
    ["us-synchrony-verizon-visa", "synchrony", "www.verizon.com"],
    ["us-synchrony-cathay-pacific", "synchrony", "pay.cathaypacific.com"],
  ];
  for (const [productId, issuerId, host] of sources) {
    const product = getCardCatalogProductById(productId);
    assert.equal(product.issuerId, issuerId);
    const candidate = issuerBenefitSourceCandidates(product).find((value) => new URL(value).hostname === host);
    assert.ok(candidate, `${productId} has an issuer-bound official source`);
    assert.equal(isIssuerBenefitSourceUrl(candidate, issuerId), true);
    assert.equal(isIssuerBenefitSourceUrl(candidate, "unrelated-issuer"), false);
  }
  const cathay = issuerBenefitSourceCandidates(getCardCatalogProductById("us-synchrony-cathay-pacific"));
  assert.equal(cathay[0], "https://credit.syf.com/essimages/cs/groups/ess_webasset/dualcard/@cathay/en/html/ess011383.html",
    "the card's linked issuer rewards terms are acquired before a marketing page");
  const verizon = issuerBenefitSourceCandidates(getCardCatalogProductById("us-synchrony-verizon-visa"));
  assert.deepEqual(verizon.slice(0, 2), [
    "https://www.verizon.com/support/verizon-visa-card-rewards-legal/",
    "https://www.verizon.com/support/verizon-visa-card-faqs/",
  ]);
  for (const source of [...cathay.slice(0, 1), ...verizon.slice(0, 2)]) {
    assert.equal(isIssuerBenefitSourceUrl(source, "synchrony"), true);
    assert.equal(isIssuerBenefitSourceUrl(source, "chase"), false);
  }
});

test("known issuer referral parameters are removed while unknown queries and root application routes fail closed", () => {
  const aarp = getCardCatalogProductById("us-barclays-aarp-essential-rewards");
  assert.equal(aarp.officialUrlWithheld, false, "only this pinned public card-product route is exempted from the numeric-identifier false positive");
  const candidates = issuerBenefitSourceCandidates(aarp);
  assert.equal(candidates.length, 1);
  assert.equal(new URL(candidates[0]).hostname, "cards.barclaycardus.com");
  assert.equal(new URL(candidates[0]).search, "");
  assert.match(new URL(candidates[0]).pathname, /\/aarp\/mastercard-world\/co-brand-partner-site\/[0-9a-f-]+\/$/);
  const referral = issuerBenefitSourceCandidates({
    issuerId: "barclays",
    officialUrl: "https://cards.barclaycardus.com/banking/credit-card/aarp/mastercard/card?referrerid=campaign-alpha",
    sources: [],
  });
  assert.equal(referral.length, 1);
  assert.equal(new URL(referral[0]).search, "");
  assert.deepEqual(issuerBenefitSourceCandidates({
    issuerId: "chase", officialUrl: "https://creditcards.chase.com/card?token=not-a-source", sources: [],
  }), []);
  assert.deepEqual(issuerBenefitSourceCandidates({
    issuerId: "barclays", officialUrl: "https://www.wyndhamrewardscreditcard.com/#/earner-card", sources: [],
  }), []);
  const business = issuerBenefitSourceCandidates(getCardCatalogProductById("us-barclays-wyndham-rewards-earner-business"));
  assert.ok(business.some((value) => new URL(value).pathname === "/earner-business" && new URL(value).search === ""));
});

test("pinned benefit-catalog source coverage remains explicit and measurable", () => {
  const catalog = JSON.parse(readFileSync(new URL("../../packages/modules/wallet/catalog/us-credit-products-opencard-db-0.4.2.json", import.meta.url), "utf8"));
  const products = catalog.products.map((raw) => getCardCatalogProductById(raw.id)).filter((product) => product?.benefits.length);
  const candidates = products.filter((product) => issuerBenefitSourceCandidates(product).length > 0);
  assert.equal(products.length, 247);
  assert.equal(candidates.length, 234);
  assert.equal(products.length - candidates.length, 13, "13 benefit products have no currently allowlisted official-source candidate");
});

test("worker discovers, persists, and attributes issuer-linked benefit terms without following untrusted links", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-linked-source-test", resolveKey: () => Buffer.alloc(32, 0x4b) });
  const walletRepository = createWalletRepository(db, cryptor);
  const product = getCardCatalogProductById("us-alliant-visa-signature-cashback");
  const benefit = product.benefits[0];
  const [rootUrl] = issuerBenefitSourceCandidates(product);
  const emptyUrl = new URL("/card-benefits/a-empty", rootUrl).toString();
  const termsUrl = new URL("/card-benefits/guide", rootUrl).toString();
  const cardRef = randomUUID();
  const benefitRef = randomUUID();
  const requested = [];
  try {
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: { id: cardRef, lifecycle: "active", catalogProductId: product.id,
        catalogSnapshotVersion: getCardCatalogMetadata().version }, clientActionId: randomUUID(), now: NOW,
    });
    walletRepository.createWalletRecord(owner, {
      recordRef: benefitRef, recordType: "benefit", schemaVersion: 1, status: "active",
      data: { id: benefitRef, accountId: cardRef, label: benefit.title,
        catalogHint: { version: "opencard-db@0.4.2", productId: product.id, benefitId: benefit.id,
          title: benefit.title, description: benefit.description, applicability: "unknown" } },
      clientActionId: randomUUID(), now: NOW,
    });
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async (url) => {
        requested.push(String(url));
        if (String(url) === rootUrl) return new Response(`<html><body>
          <a href="/card-benefits/a-empty">Benefit Terms</a>
          <a href="/card-benefits/guide">Guide to Benefits</a>
          <a href="https://attacker.invalid/benefit-terms">Benefit Terms</a>
        </body></html>`, { status: 200, headers: { "content-type": "text/html" } });
        if (String(url) === emptyUrl) return new Response("<html><body><script>client-only content</script></body></html>",
          { status: 200, headers: { "content-type": "text/html" } });
        if (String(url) === termsUrl) return new Response(`<html><body><h2>${benefit.title}</h2>
          <p>Terms apply to eligible card purchases. Effective as of 2026-01-01.</p></body></html>`,
        { status: 200, headers: { "content-type": "text/html" } });
        throw new Error("test_unexpected_source_request");
      },
    });

    const preparation = await worker.runOneTick({ now: NOW });
    assert.equal(preparation.kind, "catalog_benefit_preparation");
    const rootFetch = await worker.runOneTick({ now: NOW });
    assert.equal(rootFetch.success, true);
    assert.equal(rootFetch.discoveredSourceCount, 2);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_source_state").get().count, 3);
    const unavailableLinkedPage = await worker.runOneTick({ now: NOW });
    assert.deepEqual(unavailableLinkedPage, { attempted: true, success: false, errorCode: "issuer_source_text_empty" },
      "script-only issuer pages are distinguished from source extraction success");
    assert.equal(db.prepare("SELECT last_error_code AS error FROM issuer_benefit_source_state WHERE source_url = ?")
      .get(emptyUrl).error, "issuer_source_text_empty");
    const termsFetch = await worker.runOneTick({ now: NOW });
    assert.equal(termsFetch.success, true);
    assert.deepEqual(requested, [rootUrl, emptyUrl, termsUrl],
      "script-only sources remain visible and do not block a separate usable issuer terms link");

    const source = db.prepare(`SELECT discovered_from_url AS discoveredFromUrl FROM issuer_benefit_source_state
      WHERE source_url = ?`).get(termsUrl);
    assert.equal(source.discoveredFromUrl, rootUrl);
    const snapshot = db.prepare(`SELECT structured_terms_json AS termsJson FROM issuer_benefit_term_snapshots
      WHERE source_url = ?`).get(termsUrl);
    assert.equal(JSON.parse(snapshot.termsJson).source.discoveredFromUrl, rootUrl,
      "the immutable content snapshot retains the issuer page that disclosed this terms link");
    const persisted = walletRepository.readWalletRecord(owner, benefitRef).data.catalogHint.issuerTerms;
    assert.ok(persisted.sources.some((item) => item.url === termsUrl && item.discoveredFromUrl === rootUrl),
      "the private projection exposes both the terms page and its issuer-page provenance");
    assert.equal(persisted.coverage.totalKnownBenefitSources, 3);

    const recheckAt = "2026-12-14T12:00:00.000Z";
    await worker.runOneTick({ now: recheckAt }); // retry the script-only page; record a visible failure, not a snapshot
    await worker.runOneTick({ now: recheckAt }); // refresh the usable linked terms page
    const repeatedRoot = await worker.runOneTick({ now: recheckAt });
    assert.equal(repeatedRoot.success, true);
    assert.equal(repeatedRoot.discoveredSourceCount, 0, "re-fetching a product page does not duplicate link sources");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_source_state").get().count, 3);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots").get().count, 2,
      "unchanged root and terms content refresh freshness without duplicate immutable snapshots");
  } finally {
    close();
  }
});

test("effective-date resolution rejects undated, stale, and overlapping evidence", () => {
  const provenance = { sourceId: "fixture", evidenceRef: randomUUID(), capturedAt: NOW, asOf: "2026-12-07", policyVersion: "test" };
  const version = (id, from, to, value, capturedAt = NOW) => ({
    id, effectiveFrom: from, effectiveTo: to, status: "confirmed", value,
    provenance: { ...provenance, evidenceRef: id, capturedAt },
  });
  assert.equal(resolveIssuerBenefitField([], "2026-12-07").state, "unknown");
  assert.equal(resolveIssuerBenefitField([], "2026-02-31").state, "unknown", "impossible as-of dates are never resolved lexically");
  assert.equal(resolveIssuerBenefitField([version("end-only", null, "2026-12-31", "700")], "2026-12-07").state, "observed_unconfirmed",
    "an explicit end date limits a source version even when no start date is stated");
  assert.equal(resolveIssuerBenefitField([version("expired-end-only", null, "2026-06-30", "700")], "2026-12-07").state, "unknown");
  assert.equal(resolveIssuerBenefitField([version("a", "2026-01-01", "2026-06-30", "700")], "2026-12-07").state, "unknown");
  assert.equal(resolveIssuerBenefitField([
    version("a", "2026-01-01", null, "700"),
    version("b", "2026-06-01", null, "900"),
  ], "2026-12-07").state, "disputed");
  assert.equal(resolveIssuerBenefitField([version("old", "2026-01-01", null, "700", "2026-01-01T00:00:00.000Z")], "2026-12-07").state, "stale");
  const current = resolveIssuerBenefitField([version("current", "2026-01-01", null, "700")], "2026-12-07");
  assert.equal(current.state, "observed_unconfirmed");
  assert.equal(current.value, "700");
});

test("worker persists issuer snapshots, disputes overlapping source terms, and resolves non-overlapping effective revisions", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const start = "2026-11-15T12:00:00.000Z";
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-intelligence-test", resolveKey: () => Buffer.alloc(32, 0x49) });
  const walletRepository = createWalletRepository(db, cryptor);
  const cardRef = randomUUID();
  const product = getCardCatalogProductById("us-chase-sapphire-reserve");
  assert.ok(product && product.benefits.length > 1);
  const benefit = product.benefits[0];
  try {
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: {
        id: cardRef, lifecycle: "active", product: { status: "unknown", value: product.name, provenance: null },
        issuer: { status: "unknown", value: product.issuer, provenance: null },
        catalogProductId: product.id, catalogSnapshotVersion: getCardCatalogMetadata().version,
      },
      clientActionId: randomUUID(), now: start,
    });
    const draftRef = randomUUID();
    walletRepository.createWalletRecord(owner, {
      recordRef: draftRef, recordType: "benefit", schemaVersion: 1, status: "active",
      data: {
        id: draftRef, accountId: cardRef, label: benefit.title,
        catalogHint: {
          version: "opencard-db@0.4.2", productId: product.id, benefitId: benefit.id,
          title: benefit.title, description: benefit.description, applicability: "unknown",
        },
      },
      clientActionId: randomUUID(), now: start,
    });
    const urls = issuerBenefitSourceCandidates(product);
    assert.ok(urls.length >= 2);
    const fetchCalls = [];
    let firstAmount = "500";
    let firstEffectiveFrom = "2026-01-01";
    let firstEffectiveTo = "2026-11-30";
    const fetchImpl = async (url, options) => {
      fetchCalls.push({ url, options });
      const isFirst = url === urls[0];
      const amount = isFirst ? firstAmount : "600";
      const effectiveFrom = isFirst ? firstEffectiveFrom : "2026-01-01";
      const effectiveTo = isFirst ? firstEffectiveTo : "2026-11-30";
      const text = textFixture(amount, effectiveFrom, effectiveTo);
      return new Response("<html><body><p>" + benefit.title + "</p><p>" +
        text.split("\n")[1] + "</p></body></html>", {
        status: 200, headers: { "content-type": "text/html; charset=utf-8" },
      });
    };
    const worker = createIssuerBenefitIntelligenceWorker(db, { walletRepository, fetchImpl });
    const prepared = await worker.runOneTick({ now: start });
    assert.deepEqual(prepared, {
      attempted: true,
      success: true,
      cardRef,
      createdCount: product.benefits.length - 1,
      alreadyPreparedCount: 1,
      unsupportedCount: 0,
      kind: "catalog_benefit_preparation",
    }, "new catalog-linked held cards automatically prepare each missing benefit review draft");
    const first = await worker.runOneTick({ now: start });
    const second = await worker.runOneTick({ now: start });
    assert.equal(first.success, true);
    assert.equal(second.success, true);
    assert.equal(fetchCalls.length, 2);
    assert.equal(fetchCalls[0].options.credentials, "omit");
    assert.equal(fetchCalls[0].options.redirect, "manual");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots").get().count, 2);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_source_state").get().count, 2);
    const persisted = walletRepository.readWalletRecord(owner, draftRef);
    assert.equal(persisted.data.catalogHint.issuerTerms.terms.amountMinor.state, "disputed");
    assert.equal(persisted.data.catalogHint.issuerTerms.terms.amountMinor.value, null);
    assert.equal(persisted.data.catalogHint.issuerTerms.terms.amountSchedule.state, "disputed",
      "currently overlapping source schedules remain disputed");
    assert.equal(persisted.data.catalogHint.issuerTerms.sources.length, 2);
    assert.ok(persisted.data.catalogHint.issuerTerms.sources.every((source) => /^[0-9a-f-]{36}$/.test(source.snapshotRef)));
    assert.ok(!JSON.stringify(persisted.data.catalogHint.issuerTerms).includes("contentSha256"), "raw numeric-looking hashes remain in the local evidence table, not wallet text fields");
    const idle = await worker.runOneTick({ now: start });
    assert.equal(idle.attempted, false);
    assert.equal(fetchCalls.length, 2);
    const beforeReplayVersion = persisted.version;
    const staleParserRow = db.prepare(`SELECT source_id AS sourceId, content_sha256 AS contentSha256
      FROM issuer_benefit_term_snapshots ORDER BY source_id LIMIT 1`).get();
    assert.ok(staleParserRow, "the previously captured source row exists for parser-upgrade qualification");
    db.prepare(`UPDATE issuer_benefit_term_snapshots SET parser_version = 'issuer-benefit-intelligence@legacy',
      structured_terms_json = '{}' WHERE source_id = ? AND content_sha256 = ?`)
      .run(staleParserRow.sourceId, staleParserRow.contentSha256);
    const firstRefresh = await worker.runOneTick({ now: "2026-11-22T12:00:00.000Z" });
    const secondRefresh = await worker.runOneTick({ now: "2026-11-22T12:00:00.000Z" });
    assert.notEqual(firstRefresh.changed, secondRefresh.changed, "exactly one source requires a parser-version upgrade");
    assert.equal(firstRefresh.changed || secondRefresh.changed, true, "same source bytes are reprojected when the parser version changes");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots").get().count, 2,
      "unchanged source bytes are not recorded as a new terms revision");
    assert.equal(db.prepare("SELECT parser_version AS version FROM issuer_benefit_term_snapshots WHERE source_id = ? AND content_sha256 = ?")
      .get(staleParserRow.sourceId, staleParserRow.contentSha256).version, ISSUER_BENEFIT_INTELLIGENCE_VERSION,
      "stored extracted terms are upgraded in place while the same source bytes remain immutable");
    assert.equal(walletRepository.readWalletRecord(owner, draftRef).version, beforeReplayVersion + 1,
      "a changed parser projection is persisted once, without duplicate revisions on the next replay");
    assert.equal(db.prepare("SELECT last_success_at AS checked FROM issuer_benefit_source_state WHERE source_url = ?").get(urls[0]).checked,
      "2026-11-22T12:00:00.000Z", "freshness is driven by the latest successful check, even when the content hash is unchanged");
    assert.equal(Object.hasOwn(walletRepository.readWalletRecord(owner, draftRef).data.catalogHint.issuerTerms, "lastCheckedAt"), false,
      "source poll timestamps stay in source state and do not create weekly revisions on private benefit drafts");
    firstAmount = "700";
    firstEffectiveFrom = "2026-12-01";
    firstEffectiveTo = "2027-12-31";
    const changedSource = await worker.runOneTick({ now: "2026-12-05T12:00:00.000Z" });
    assert.equal(changedSource.success, true);
    assert.equal(changedSource.changed, true);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots").get().count, 3,
      "changed official text is retained as a separate source revision");
    const revised = walletRepository.readWalletRecord(owner, draftRef).data.catalogHint.issuerTerms.terms;
    assert.equal(revised.amountMinor.state, "observed_unconfirmed", JSON.stringify(revised.amountMinor));
    assert.equal(revised.amountMinor.value, "70000");
    assert.equal(revised.amountSchedule.state, "observed_unconfirmed",
      "an explicitly current schedule supersedes expired source terms without discarding their history");
    assert.equal(revised.amountSchedule.value[0].amountMinor, "70000");
    assert.equal(revised.effectiveFrom.value, "2026-12-01");
    const blockedWorker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async () => new Response(null, { status: 302, headers: { location: "https://attacker.invalid/capture" } }),
    });
    const blocked = await blockedWorker.runOneTick({ now: "2026-12-12T12:00:00.000Z" });
    assert.deepEqual(blocked, { attempted: true, success: false, errorCode: "issuer_source_redirect_blocked" });
    assert.equal(db.prepare("SELECT last_error_code AS error FROM issuer_benefit_source_state WHERE source_url = ?").get(urls[0]).error,
      "issuer_source_redirect_blocked");
    const staleAttempt = await blockedWorker.runOneTick({ now: "2027-02-01T12:00:00.000Z" });
    assert.deepEqual(staleAttempt, { attempted: true, success: false, errorCode: "issuer_source_redirect_blocked" });
    const staleTerms = walletRepository.readWalletRecord(owner, draftRef).data.catalogHint.issuerTerms.terms;
    assert.equal(staleTerms.eligibility.state, "stale",
      "a failed refresh reprojects stale issuer clauses into the encrypted benefit record");
    assert.equal(staleTerms.amountSchedule.state, "stale",
      "stale status reaches saved monetary terms after an unsuccessful refresh");
    assert.ok(staleTerms.eligibility.candidates.length > 0,
      "historical clause evidence remains available as a candidate after freshness expires");
    const staleVersion = walletRepository.readWalletRecord(owner, draftRef).version;
    const staleReplay = await blockedWorker.runOneTick({ now: "2027-02-08T12:00:00.000Z" });
    assert.equal(staleReplay.success, false);
    assert.equal(walletRepository.readWalletRecord(owner, draftRef).version, staleVersion,
      "repeated failed refreshes do not append duplicate stale-state wallet revisions");
  } finally {
    db.close();
  }
});

test("same-source copy revision with identical effective terms does not create a false overlap conflict", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-revision-test", resolveKey: () => Buffer.alloc(32, 0x4a) });
  const walletRepository = createWalletRepository(db, cryptor);
  const cardRef = randomUUID();
  const product = getCardCatalogProductById("us-alliant-visa-signature-cashback");
  assert.ok(product && product.benefits.length > 0);
  const benefit = product.benefits[0];
  const urls = issuerBenefitSourceCandidates(product);
  assert.equal(urls.length, 1, "the fixture uses one official source to isolate same-source versioning");
  const draftRef = randomUUID();
  const page = (note = "") => [
    "<html><body><h2>", benefit.title, "</h2><p>Receive up to $5.00 in statement credits each month for eligible purchases. Effective as of 2026-01-01 and expires on 2027-12-31.</p>",
    note ? "<p>" + note + "</p>" : "", "</body></html>",
  ].join("");
  let revisionNote = "";
  try {
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: {
        id: cardRef, lifecycle: "active", product: { status: "unknown", value: product.name, provenance: null },
        issuer: { status: "unknown", value: product.issuer, provenance: null },
        catalogProductId: product.id, catalogSnapshotVersion: getCardCatalogMetadata().version,
      },
      clientActionId: randomUUID(), now: NOW,
    });
    walletRepository.createWalletRecord(owner, {
      recordRef: draftRef, recordType: "benefit", schemaVersion: 1, status: "active",
      data: {
        id: draftRef, accountId: cardRef, label: benefit.title,
        catalogHint: {
          version: "opencard-db@0.4.2", productId: product.id, benefitId: benefit.id,
          title: benefit.title, description: benefit.description, applicability: "unknown",
        },
      },
      clientActionId: randomUUID(), now: NOW,
    });
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async () => new Response(page(revisionNote), {
        status: 200, headers: { "content-type": "text/html; charset=utf-8" },
      }),
    });
    await worker.runOneTick({ now: NOW });
    const firstCapture = await worker.runOneTick({ now: NOW });
    assert.equal(firstCapture.success, true);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots").get().count, 1);
    let current = walletRepository.readWalletRecord(owner, draftRef).data.catalogHint.issuerTerms.terms;
    assert.equal(current.amountSchedule.state, "observed_unconfirmed");
    assert.equal(current.amountSchedule.value[0].amountMinor, "500");

    revisionNote = "Program information updated.";
    const changedCopy = await worker.runOneTick({ now: "2026-12-14T12:00:00.000Z" });
    assert.equal(changedCopy.success, true);
    assert.equal(changedCopy.changed, true);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots").get().count, 2);
    current = walletRepository.readWalletRecord(owner, draftRef).data.catalogHint.issuerTerms.terms;
    assert.equal(current.amountSchedule.state, "observed_unconfirmed",
      "an identical active schedule on a newer source snapshot is not treated as an overlapping conflicting term");
    assert.equal(current.amountSchedule.value[0].amountMinor, "500");
    const beforeRepeat = walletRepository.readWalletRecord(owner, draftRef).version;
    const repeatedCheck = await worker.runOneTick({ now: "2026-12-21T12:00:00.000Z" });
    assert.equal(repeatedCheck.changed, false);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots").get().count, 2);
    assert.equal(walletRepository.readWalletRecord(owner, draftRef).version, beforeRepeat);
  } finally {
    close();
  }
});
