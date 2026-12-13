import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createWalletRepository } from "../../packages/modules/wallet/persistence.mjs";
import { createPayloadCryptor } from "../../packages/platform/crypto/index.mjs";
import { getCardCatalogMetadata, getCardCatalogProductById } from "../../packages/modules/wallet/card-catalog.mjs";
import { createIssuerBenefitIntelligenceWorker } from "../../packages/modules/wallet/issuer-benefit-worker.mjs";
import { catalogBenefitDraftCommands } from "../../packages/modules/wallet/src/catalog-benefit-drafts.ts";
import {
  ISSUER_BENEFIT_INTELLIGENCE_VERSION,
  canonicalIssuerBenefitSourceUrl,
  extractIssuerBenefitIntelligence,
  htmlToIssuerText,
  isIssuerBenefitSourceRedirectAllowed,
  isIssuerBenefitSourceProductRelevant,
  isIssuerBenefitSourceUrl,
  issuerBenefitLinkedTermCandidates,
  issuerBenefitSourceCandidates,
  reconcileCardRewardRateSources,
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

function onepayTermsHtml() {
  return `<html><body>
    <h1>OnePay Rewards Terms</h1>
    <p>Effective as of August 20, 2026</p>
    <h2>Program Overview</h2>
    <p>To earn OnePay Points in connection with the use of a OnePay Product, that OnePay Product must be open and in good standing (i.e. not suspended or restricted in any way). For the avoidance of doubt, you may not earn OnePay Points in connection with the use of a Deposit Account that is in "Limited-use," as that term is defined in the OnePay Deposit Account Agreement.</p>
    <p>When a OnePay Product allows you to earn OnePay Points through a “ Purchase ”, Purchase is defined as a net purchase for goods or services using a OnePay Product, excluding the following transactions:</p>
    <ol>
      <li>balance transfers,</li>
      <li>cash advances or cash-like transactions (e.g. receiving cash back in connection with a debit purchase),</li>
      <li>transactions for cash substitutes (e.g. traveler&#x27;s checks, foreign currency, money orders, or wire transfers)</li>
      <li>lottery tickets, casino gaming chips, racetrack wagers or similar betting transactions,</li>
      <li>any checks that access your account,</li>
      <li>unauthorized or fraudulent charges, and</li>
      <li>ATM withdrawals or other uses of ATM services</li>
    </ol>
    <p>For all OnePay Productsin "Limited-use," as that term “Walmart” does not include Purchases or other transactions that are made at a Walmart affiliate (e.g. Sam’s Club) or a third-party entity (e.g. third-party restaurants, retailers, service providers) located inside a Walmart retail store or gas station. Purchases made through third-party merchants on Walmart.com or the Walmart app are not treated as Walmart Purchases for purposes of earning OnePay Points.</p>
    <h2>CashRewards Card</h2>
    <p>A CashRewards Card earns OnePay Points on Purchases, minus returns, refunds, and adjustments. The amount of OnePay Points you can earn on a Purchase is based on the following:</p>
    <p>1.5% Cash Back on all Purchases: You earn OnePay Points equal to 1.5% of each $1 spent on Purchases with your CashRewards Card, which equals 1.5 OnePay Points per $1 spent.</p>
    <p>3% Cash Back at Walmart: You earn OnePay Points equal to 3% of each $1 spent on Purchases at Walmart with your CashRewards Card (1.5% additional OnePay Points on top of the 1.5% OnePay Points that are earned on every Purchase), which equals 3 OnePay Points per $1 spent.</p>
    <p>5% Cash Back at Walmart with Walmart+: If you are a Walmart+ member, instead of earning 3% cash back on your Purchases at Walmart, you earn OnePay Points equal to 5% of each $1 spent on Purchases at Walmart with your CashRewards Card (3.5% additional OnePay Points on top of the 1.5% OnePay Points that are earned on every Purchase), which equals 5 OnePay Points per $1 spent.</p>
    <p>To receive 5% cash back at Walmart, you must be a Walmart+ member at the time the Purchase is settled and your Walmart+ membership must be linked to your CashRewards Card.</p>
    <p>If, in any scenario, the email address associated with your Walmart+ membership is different from the email you provided during your application for a CashRewards Card or the email address you linked to your CashRewards Card in the OnePay app, you will earn 3% cash back on your purchases at Walmart.</p>
    <p>There are no caps on the total amount of OnePay Points you can earn through the use of a CashRewards Card.</p>
    <h2>Deposit Account</h2>
    <p>Upon selecting a Category you earn 3% of each $1 spent with a OnePay debit card within your selected Category, on up to a total of $150 spent per month.</p>
  </body></html>`;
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
  assert.equal(result.source.mediaType, "text/plain");
  assert.ok(candidate.terms.exclusions.evidence[0].quote.includes("third-party app stores"));
});

test("issuer effective dates must be real calendar dates before they enter the term timeline", () => {
  const extract = (sourceText) => extractIssuerBenefitIntelligence({
    sourceText,
    sourceUrl: HOST,
    issuerId: "chase",
    productId: "product-fixture",
    benefits: [{ id: "streaming-credit", title: "Streaming Credits", description: "Streaming subscription statement credit" }],
    capturedAt: NOW,
    contentSha256: createHash("sha256").update(sourceText).digest("hex"),
  }).candidates[0].terms;

  const impossible = extract([
    "Streaming Credits",
    "Receive up to $7 in statement credits each month. Effective as of 2026-02-31 and expires on 2026-13-01.",
  ].join("\n"));
  assert.equal(impossible.effectiveFrom.state, "unknown", "February 31 cannot enter an effective-from timeline");
  assert.equal(impossible.effectiveTo.state, "unknown", "month 13 cannot enter an effective-to timeline");

  const leapDay = extract([
    "Streaming Credits",
    "Receive up to $7 in statement credits each month. Effective as of 2024-02-29 and expires on 2024-03-01.",
  ].join("\n"));
  assert.equal(leapDay.effectiveFrom.value, "2024-02-29", "a real leap day remains valid evidence");
  assert.equal(leapDay.effectiveTo.value, "2024-03-01");
});

test("issuer benefit detail sections keep a rule-specific date off the benefit-wide timeline", () => {
  const product = getCardCatalogProductById("us-amex-platinum");
  const sourceUrl = "https://www.americanexpress.com/us/credit-cards/card/platinum/";
  const sourceText = htmlToIssuerText(`
    <h1>$600 Hotel Credit</h1>
    <h2>Benefit Details</h2>
    <p>A statement credit of up to $300 applies semi-annually to prepaid hotel bookings through the issuer portal, with a maximum of $600 per calendar year.</p>
    <p>From January 1, 2027, bookings at this hotel qualify for the credit only when the stay is at least two nights.</p>
    <h4>5X Points on Flights</h4>
    <p>Earn points on eligible flights.</p>
  `);
  const result = extractIssuerBenefitIntelligence({ sourceText, sourceUrl, issuerId: product.issuerId,
    productId: product.id, benefits: product.benefits, rewards: product.rewards, capturedAt: NOW, mediaType: "text/html" });
  const hotel = result.candidates.find((candidate) => candidate.benefitId === "hotel-credit");
  assert.ok(hotel);
  assert.ok(hotel.terms.amountSchedule.candidates.some((item) =>
    item.amountMinor === "30000" && item.kind === "statement_credit" && item.cadence === "semiannual"));
  assert.ok(hotel.terms.amountSchedule.candidates.some((item) =>
    item.amountMinor === "60000" && item.kind === "statement_credit" && item.cadence === "calendar_annual"));
  assert.ok(hotel.terms.amountSchedule.candidates.every((item) => !item.effectiveFrom && !item.effectiveTo),
    "an effective date for a separate hotel-eligibility rule does not date the credit schedule");
  assert.equal(hotel.terms.effectiveFrom.state, "unknown",
    "a date that changes only the minimum-stay rule must not date every benefit term");
  assert.ok(hotel.terms.sourceClauses.candidates.some((clause) =>
    clause.includes("January 1, 2027") && clause.includes("only when the stay is at least two nights")),
  "the dated restriction remains available as exact source text for owner review");
  assert.equal(result.source.sourceAsOf, null, "a benefit-rule effective date is not promoted to a page edition date");
  assert.equal(hotel.terms.applicability.state, "unknown", "public card terms never establish personalized eligibility");
  assert.equal(hotel.terms.sourceClauses.candidates.some((clause) => clause.includes("Earn points on eligible flights")), false,
    "the next issuer section cannot leak into the hotel benefit");
});

test("Platinum benefit candidates separate headline caps from recurring schedules and retain enrollment, merchant, and renewal clauses", () => {
  const product = getCardCatalogProductById("us-amex-platinum");
  const sourceUrl = "https://www.americanexpress.com/us/credit-cards/card/platinum/";
  const sourceText = htmlToIssuerText(`
    <section><h1>$219 CLEAR+ Credit</h1><h2>Benefit Details</h2><p>Up to $219 in statement credits each calendar year after paying for a CLEAR+ plan that is auto-renewing; taxes and service charges are excluded.</p></section>
    <section><h1>$400 Resy Credit</h1><h2>Benefit Details</h2><p>Up to $100 in statement credits each quarter at participating U.S. Resy restaurants. Enrollment required.</p></section>
    <section><h1>$300 Digital Entertainment Credit</h1><h2>Benefit Details</h2><p>Up to $25 in statement credits per month on qualifying purchases at participating streaming services. Enrollment required.</p></section>
    <section><h1>$300 lululemon Credit</h1><h2>Benefit Details</h2><p>Up to $75 in statement credit each quarter at U.S. stores and the brand website; outlet purchases are excluded. Card enrollment required.</p></section>
    <section><h1>$155 Walmart+ Credit</h1><h2>Benefit Details</h2><p>One auto-renewing monthly Walmart+ membership fee may receive a statement credit of up to $12.95, plus taxes, each month.</p></section>
    <section><h1>$200 Oura Ring Credit</h1><h2>Benefit Details</h2><p>Statement credits of up to $200 per calendar year are available when purchasing the ring at ouraring.com. Enrollment required.</p></section>
  `);
  const result = extractIssuerBenefitIntelligence({ sourceText, sourceUrl, issuerId: product.issuerId,
    productId: product.id, benefits: product.benefits, rewards: product.rewards, capturedAt: NOW, mediaType: "text/html" });
  const byId = new Map(result.candidates.map((candidate) => [candidate.benefitId, candidate]));
  const schedulesFor = (benefitId) => byId.get(benefitId)?.terms.amountSchedule.candidates.map((item) =>
    ({ amountMinor: item.amountMinor, cadence: item.cadence, kind: item.kind }));
  const containsSchedule = (benefitId, amountMinor, cadence) =>
    schedulesFor(benefitId)?.some((item) => item.amountMinor === amountMinor && item.cadence === cadence && item.kind === "statement_credit");

  assert.ok(containsSchedule("clear-credit", "21900", "calendar_annual"));
  assert.ok(containsSchedule("resy-credit", "40000", null), "headline total stays cadence-unknown");
  assert.ok(containsSchedule("resy-credit", "10000", "quarterly"));
  assert.ok(containsSchedule("digital-entertainment-credit", "30000", null));
  assert.ok(containsSchedule("digital-entertainment-credit", "2500", "monthly"));
  assert.ok(containsSchedule("lululemon-credit", "30000", null));
  assert.ok(containsSchedule("lululemon-credit", "7500", "quarterly"));
  assert.ok(containsSchedule("walmart-plus-credit", "15500", null));
  assert.ok(containsSchedule("walmart-plus-credit", "1295", "monthly"));
  assert.ok(containsSchedule("oura-ring-credit", "20000", "calendar_annual"));

  assert.deepEqual(byId.get("resy-credit")?.terms.enrollmentRequirement.candidates, ["required"]);
  assert.deepEqual(byId.get("digital-entertainment-credit")?.terms.enrollmentRequirement.candidates, ["required"]);
  assert.deepEqual(byId.get("lululemon-credit")?.terms.enrollmentRequirement.candidates, ["required"]);
  assert.deepEqual(byId.get("oura-ring-credit")?.terms.enrollmentRequirement.candidates, ["required"]);
  assert.ok(byId.get("resy-credit")?.terms.merchantConstraints.candidates.length);
  assert.ok(byId.get("digital-entertainment-credit")?.terms.merchantConstraints.candidates.length);
  assert.ok(byId.get("lululemon-credit")?.terms.exclusions.candidates.some((clause) => clause.includes("outlet purchases are excluded")));
  assert.ok(byId.get("walmart-plus-credit")?.terms.merchantConstraints.candidates.some((clause) => clause.includes("Walmart+ membership")));
  assert.ok(byId.get("clear-credit")?.terms.renewal.candidates.some((clause) => clause.includes("auto-renewing")));
  assert.ok(byId.get("walmart-plus-credit")?.terms.renewal.candidates.some((clause) => clause.includes("auto-renewing")));
  assert.ok(byId.get("oura-ring-credit")?.terms.merchantConstraints.candidates.some((clause) => clause.includes("ouraring.com")));
  for (const benefitId of ["clear-credit", "resy-credit", "digital-entertainment-credit", "lululemon-credit", "walmart-plus-credit", "oura-ring-credit"]) {
    assert.equal(byId.get(benefitId)?.terms.applicability.state, "unknown");
  }
});

test("official card pages separate a time-bound relative reward promotion from base rates and preserve partial statement-cycle dates", () => {
  const product = getCardCatalogProductById("us-barclays-hawaiian-airlines-world-elite");
  const sourceUrl = "https://www.boh.com/personal/credit-card/benefits";
  const sourceText = htmlToIssuerText(`
    <h2>Cardmember Benefits</h2>
    <h3>Make the most of your card</h3>
    <p>3x points on eligible Hawaiian Airlines and Alaska Airlines purchases.</p>
    <p>2x points on gas, dining, and eligible grocery store purchases.</p>
    <p>1x points on all other purchases.</p>
    <p>Two free checked bags on eligible Hawaiian Airlines and Alaska Airlines flights.</p>
    <p>One-time 50%-off companion discount for roundtrip main cabin travel on eligible flights.</p>
    <p>$100 companion discount for round-trip main cabin travel after each account anniversary.</p>
    <p>No foreign transaction fees on international purchases.</p>
    <p>Access to Discounted Travel</p>
    <p>Hawaii residents receive a 20% off discount code every quarter and access to monthly fare deals.</p>
    <p>Points that never expire.</p>
    <p>Plus, Hawaii residents will also earn a 50% bonus on Atmos Rewards points per $1 spent on all purchases up to 5,000 bonus points during the same period.</p>
    <p>This offer is for select Hawaiian Airlines World Elite Mastercard cardmembers who are Hawaii residents.</p>
    <p>Your address as of February 1, 2026 (or credit card open date if opened after February 1, 2026) must be within Hawaii and associated with Atmos Rewards.</p>
    <p>If your account is closed or you switch products during the promotional period, you may no longer be eligible.</p>
    <p>You will earn an additional 50% bonus on Atmos Rewards points per one dollar ($1) spent on all purchases less credits, returns and adjustments (Net Purchases).</p>
    <p>For this promotion, purchases that earn 3 points per $1 spent will earn 4.5 points per $1 spent. The promotional period starts with transactions made and reflected on your February 2026 statement and ends with transactions made through December 31, 2026 for a maximum of 5,000 bonus points.</p>
    <p>Points will appear in your Atmos Rewards account 4-6 weeks after your credit card statement closing date each month.</p>`);
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl, issuerId: product.issuerId, productId: product.id,
    benefits: product.benefits, rewards: product.rewards, capturedAt: NOW, mediaType: "text/html",
  });
  const byId = new Map(result.candidates.map((candidate) => [candidate.benefitId, candidate]));
  assert.equal(result.coverage.matchedBenefits, 5);
  const bagBenefit = byId.get("two-free-checked-bags");
  assert.deepEqual(bagBenefit.terms.benefitUnits.value.map(({ quantity, unit }) => ({ quantity, unit })), [{ quantity: "2", unit: "checked bags" }]);
  assert.ok(bagBenefit.terms.benefitUnits.evidence[0].quote.includes("eligible Hawaiian Airlines and Alaska Airlines flights"));
  const companionBenefit = byId.get("fifty-off-companion-discount");
  assert.deepEqual(companionBenefit.terms.discountRate.value.map(({ basis, percentBps }) => ({ basis, percentBps })),
    [{ basis: "percentage_discount", percentBps: "5000" }]);
  assert.equal(companionBenefit.terms.applicability.state, "unknown");
  const anniversaryDiscount = byId.get("hundred-companion-discount");
  assert.equal(anniversaryDiscount.terms.amountSchedule.candidates[0].kind, "service_discount");
  assert.equal(anniversaryDiscount.terms.amountSchedule.candidates[0].amountMinor, "10000");
  assert.equal(anniversaryDiscount.terms.amountSchedule.candidates[0].cadence, "anniversary");
  const noForeignFees = byId.get("no-foreign-transaction-fees");
  assert.equal(noForeignFees.terms.cadence.state, "unknown",
    "the unrelated quarterly fare discount does not become a fee benefit cadence");
  assert.equal(noForeignFees.terms.renewal.state, "unknown");
  assert.ok(noForeignFees.terms.sourceClauses.candidates.some((clause) => clause.includes("No foreign transaction fees on international purchases")));

  const program = result.cardRewardProgram;
  assert.equal(program.terms.rewardPromotions.state, "observed_unconfirmed");
  assert.equal(program.terms.rewardPromotions.value.length, 1);
  const [promotion] = program.terms.rewardPromotions.value;
  assert.deepEqual({ basis: promotion.basis, bonusRateBps: promotion.bonusRateBps, unit: promotion.unit,
    capUnits: promotion.capUnits, capUnit: promotion.capUnit, effectiveFrom: promotion.effectiveFrom,
    periodMonth: promotion.effectiveFromPeriod.period, periodPrecision: promotion.effectiveFromPeriod.precision,
    effectiveTo: promotion.effectiveTo }, {
    basis: "percentage_of_base_earnings", bonusRateBps: "5000", unit: "Atmos Rewards points",
    capUnits: "5000", capUnit: "points", effectiveFrom: null, periodMonth: "2026-02",
    periodPrecision: "statement_cycle", effectiveTo: "2026-12-31",
  });
  assert.ok(promotion.eligibility.some((clause) => clause.includes("select Hawaiian Airlines World Elite Mastercard cardmembers")));
  assert.ok(promotion.refundTreatment.includes("credits, returns and adjustments"));
  assert.ok(promotion.fulfillment.includes("4-6 weeks"));
  assert.equal(program.terms.rewardRate.candidates.some((rate) => /for this promotion/i.test(rate.scope)), false,
    "temporary boosted tiers do not become unqualified base earning rates");
  assert.equal(program.applicability.state, "unknown", "public promotional terms do not establish this held account's eligibility");
  assert.ok(program.terms.rewardPromotions.evidence[0].quote.includes("additional 50% bonus"));
});

test("BOH Hawaiian page benefit boundaries keep unrelated quarterly travel offers out of card benefits", () => {
  const product = getCardCatalogProductById("us-barclays-hawaiian-airlines-world-elite");
  const result = extractIssuerBenefitIntelligence({
    sourceText: htmlToIssuerText(`
      <h2>Cardmember Benefits</h2>
      <p>No foreign transaction fees on international purchases.</p>
      <p>Access to Discounted Travel</p>
      <p>Eligible Huakaʻi members receive a 20% off code every quarter and monthly fare deals.</p>
      <p>Points that never expire.</p>`),
    sourceUrl: "https://www.boh.com/personal/credit-card/benefits", issuerId: product.issuerId,
    productId: product.id, benefits: product.benefits, capturedAt: NOW, mediaType: "text/html",
  });
  const fee = result.candidates.find((candidate) => candidate.benefitId === "no-foreign-transaction-fees");
  const expiry = result.candidates.find((candidate) => candidate.benefitId === "points-never-expire");
  assert.equal(fee.state, "source_match_unconfirmed");
  assert.equal(fee.terms.cadence.state, "unknown");
  assert.equal(expiry.state, "source_match_unconfirmed", "the official point-expiry heading is recognized despite its wording variant");
});

test("BOH Hawaiian published category multipliers remain source candidates without inventing a per-dollar basis", () => {
  const product = getCardCatalogProductById("us-barclays-hawaiian-airlines-world-elite");
  const result = extractIssuerBenefitIntelligence({
    sourceText: htmlToIssuerText(`
      <h2>Cardmember Benefits</h2>
      <h3>Make the most of your card</h3>
      <p>3x points</p><p>on eligible Hawaiian Airlines and Alaska Airlines purchases</p>
      <p>2x points</p><p>on gas, dining, and eligible grocery store purchases</p>
      <p>1x points</p><p>on all other purchases</p>
      <p>Two free checked bags</p><p>on eligible Hawaiian Airlines and Alaska Airlines flights</p>`),
    sourceUrl: "https://www.boh.com/personal/credit-card/benefits", issuerId: product.issuerId,
    productId: product.id, benefits: product.benefits, rewards: product.rewards, capturedAt: NOW, mediaType: "text/html",
  });
  const rates = result.cardRewardProgram.terms.rewardRate.candidates;
  const multipliers = rates.filter((rate) => rate.basis === "issuer_multiplier");
  assert.deepEqual(multipliers.map(({ multiplier, unit, scope }) => ({ multiplier, unit, scope })), [
    { multiplier: "3", unit: "points", scope: "3x points on eligible Hawaiian Airlines and Alaska Airlines purchases" },
    { multiplier: "2", unit: "points", scope: "2x points on gas, dining, and eligible grocery store purchases" },
    { multiplier: "1", unit: "points", scope: "1x points on all other purchases" },
  ]);
  assert.equal(multipliers.some((rate) => rate.spendMinor || rate.rewardUnits), false,
    "the source's multiplier shorthand is not treated as points per dollar without an explicit denominator");
  assert.equal(result.cardRewardProgram.applicability.state, "unknown");
});

test("Amex Gold split issuer headings preserve source-bound reward tiers and spend caps", () => {
  const product = getCardCatalogProductById("us-amex-gold");
  const sourceUrl = "https://www.americanexpress.com/us/credit-cards/card/gold-card/";
  const sourceText = htmlToIssuerText(`
    <h3>How You Earn</h3>
    <h3>4X POINTS</h3><h4>At Restaurants</h4><p>Worldwide, on up to $50K in purchases per calendar year.</p>
    <h3>4X POINTS</h3><h4>On Groceries</h4><p>At U.S. supermarkets, on up to $25K in purchases per calendar year.</p>
    <h3>5X POINTS</h3><h4>On Prepaid Hotels</h4><p>Booked through AmexTravel.com or Amex Travel App.</p>
    <h3>3X POINTS</h3><h4>On Flights</h4><p>Booked through AmexTravel.com or directly through airlines.</p>
    <h3>2X POINTS</h3><h4>On Prepaid Car Rentals</h4><p>Booked through AmexTravel.com and cruises booked and paid through AmexTravel.com.</p>
    <h3>More Rewards &amp; Pay with Points Info</h3>
    <h4>Earn 1X Membership Rewards® points</h4><p>Earn 1X Membership Rewards® points on all other eligible purchases. ‡</p>
    <h2>Dining &amp; Groceries</h2>
    <h3>4X Points on Restaurants &amp; U.S. Supermarkets</h3>
    <h4>4X Points at Restaurants Worldwide</h4><p>Per dollar spent on up to $50,000 in purchases per calendar year, then 1X points. ‡</p>
    <h4>4X Points at U.S. Supermarkets</h4><p>Per dollar spent on up to $25,000 in purchases per calendar year, then 1X points for the rest of the year. ‡</p>
    <h2>Dining Credit</h2><p>Annual value $120; this amount is a benefit value, not a reward tier.</p>
    <h2>Other card offers</h2><p>Earn 9X points on unrelated promotional purchases.</p>`);
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl, issuerId: product.issuerId, productId: product.id, benefits: product.benefits,
    rewards: product.rewards, capturedAt: NOW, mediaType: "text/html",
  });
  const program = result.cardRewardProgram;
  const rates = program.terms.rewardRate.candidates;
  const byScope = new Map(rates.map((rate) => [rate.scope, rate]));
  const restaurant = rates.find((rate) => rate.multiplier === "4" && /At Restaurants/.test(rate.scope));
  const grocery = rates.find((rate) => rate.multiplier === "4" && /On Groceries/.test(rate.scope));
  assert.equal(rates.length, 6, "five split-heading category rates and one explicit base rate are retained");
  assert.ok(restaurant);
  assert.equal(restaurant.basis, "issuer_multiplier");
  assert.equal(restaurant.unit, "points");
  assert.equal(restaurant.capSpendMinor, "5000000");
  assert.equal(restaurant.capSpendCadence, "calendar_annual");
  assert.equal(restaurant.appliesAboveSpendMinor, "5000000");
  assert.equal(restaurant.appliesAboveSpendCadence, "calendar_annual");
  assert.equal(restaurant.aboveCapMultiplier, "1");
  assert.match(restaurant.scope, /then 1X points/);
  assert.ok(grocery);
  assert.equal(grocery.capSpendMinor, "2500000");
  assert.equal(grocery.capSpendCadence, "calendar_annual");
  assert.equal(grocery.appliesAboveSpendMinor, "2500000");
  assert.equal(grocery.aboveCapMultiplier, "1");
  const uncapped = rates.find((rate) => rate.multiplier === "1" && /all other eligible purchases/i.test(rate.scope));
  assert.equal(uncapped.appliesAboveSpendMinor, undefined, "the unrelated base rate is not treated as evidence for category post-cap tiers");
  assert.ok(rates.some((rate) => rate.multiplier === "5" && /prepaid hotels/i.test(rate.scope) && /AmexTravel\.com/i.test(rate.scope)));
  assert.ok(rates.some((rate) => rate.multiplier === "3" && /On Flights/.test(rate.scope)));
  assert.ok(rates.some((rate) => rate.multiplier === "2" && /prepaid car rentals/i.test(rate.scope) && /cruises/i.test(rate.scope)));
  assert.ok(rates.some((rate) => rate.multiplier === "1" && /all other eligible purchases/i.test(rate.scope)));
  assert.equal(rates.some((rate) => rate.multiplier === "9"), false, "unrelated promotional prose outside the issuer tier section is excluded");
  assert.equal(rates.every((rate) => !rate.effectiveFrom && !rate.effectiveTo), true,
    "rates remain undated because the source does not publish an edition date");
  assert.equal(program.sourceAsOf, null);
  assert.equal(program.applicability.state, "unknown");
  assert.equal(byScope.size, rates.length);
});

test("dated benefit guides preserve their explicit edition date and PDF media type without assigning account eligibility", () => {
  const sourceText = [
    "Your Guide to Benefits describes the benefit that is in effect as of 06/11/26.",
    "Your effective date of eligibility is determined by Chase.",
    "Return Protection",
    "Coverage is subject to the conditions and exclusions described in this Guide.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: "https://www.chasebenefits.com/K113-006/pdf/BGC11559.pdf", issuerId: "chase",
    productId: "us-chase-sapphire-reserve", benefits: [{ id: "return-protection", title: "Return Protection" }],
    capturedAt: NOW, mediaType: "application/pdf",
  });
  assert.equal(result.source.sourceAsOf, "2026-06-11");
  assert.equal(result.source.mediaType, "application/pdf");
  assert.ok(result.source.sourceAsOfEvidence[0].quote.includes("06/11/26"));
  assert.equal(result.candidates[0].terms.effectiveFrom.state, "unknown",
    "a guide's edition date does not substitute for a benefit or account eligibility date");
  assert.equal(result.candidates[0].terms.applicability.state, "unknown");
});

test("dated credit terms preserve their stated accuracy date instead of inheriting fetch freshness", () => {
  const product = getCardCatalogProductById("us-td-aeroplan-visa-signature");
  const result = extractIssuerBenefitIntelligence({
    sourceText: "TD Aeroplan Important Credit Card Terms and Conditions\nThe information about the costs of the card described below is accurate as of September 12, 2019.\nForeign Transactions: None.",
    sourceUrl: issuerBenefitSourceCandidates(product)[0], issuerId: product.issuerId, productId: product.id,
    benefits: product.benefits, capturedAt: NOW, mediaType: "application/pdf",
  });
  assert.equal(result.source.sourceAsOf, "2019-09-12");
  assert.ok(result.source.sourceAsOfEvidence[0].quote.includes("accurate as of September 12, 2019"));
  assert.equal(result.source.capturedAt, NOW, "retrieval time stays distinct from the old source accuracy date");
});

test("parenthetical terms edition dates stay source provenance and do not date benefit rules", () => {
  // The live Wyndham page embeds its terms body as escaped markup inside the
  // normalized source. Preserve that representation so this exercises the
  // actual source boundary rather than a cleaner hand-authored HTML fixture.
  const sourceText = [
    "\uE0002 Terms & Conditions",
    "\uE0001 Terms & Conditions",
    "WYNDHAM REWARDS<sup>® </sup><br>\\r\\nTerms &amp; Conditions&nbsp;<br>\\r\\n<br>\\r\\n(Effective October 29, 2026)</p>\\r\\n<p style=\\\"text-align: center;\\\">",
    "Streaming Credits",
    "Receive up to $7 in statement credits each month for eligible subscriptions. Enrollment required.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({
    sourceText,
    sourceUrl: "https://www.wyndhamhotels.com/wyndham-rewards/terms",
    issuerId: "barclays",
    productId: "us-barclays-wyndham-rewards-earner-business",
    benefits: [{ id: "streaming-credit", title: "Streaming Credits", description: "Monthly statement credit" }],
    capturedAt: NOW,
    contentSha256: createHash("sha256").update(sourceText).digest("hex"),
    mediaType: "text/html",
  });

  assert.equal(result.source.sourceAsOf, "2026-10-29");
  assert.equal(result.source.sourceAsOfPrecision, "day");
  assert.equal(result.source.sourceEffectiveFrom, null,
    "a terms edition label is not a program-effective date");
  assert.ok(result.source.sourceAsOfEvidence[0].quote.includes("Terms & Conditions"));
  assert.ok(result.source.sourceAsOfEvidence[0].quote.includes("Effective October 29, 2026"));
  assert.equal(result.candidates[0].terms.effectiveFrom.state, "unknown",
    "a source edition date does not date an individual card benefit");
  assert.equal(result.candidates[0].terms.effectiveTo.state, "unknown");
});

test("Disney Inspire official sections automatically populate distinct credit and reward benefits without bonus leakage", () => {
  const product = getCardCatalogProductById("us-chase-disney-inspire");
  const sourceUrl = "https://creditcards.chase.com/rewards-credit-cards/disney/inspire";
  const sourceText = htmlToIssuerText(`
    <h3>$200 Statement Credit</h3>
    <p>New cardmember offer: earn a $200 statement credit after spending $1,000 in the first 3 months.</p>
    <h3>$10 Statement Credit on Qualifying Subscriptions Each Month</h3>
    <p>You will receive a $10.00 statement credit applied to your account after $10.00 or more in Qualifying Purchases each month. Qualifying Purchases are when you use your Disney Inspire Visa Card to purchase Services subscriptions or add-ons directly at DisneyPlus.com, Hulu.com, or Stream.ESPN.com. An annual subscription would only be eligible for a one-time $10.00 statement credit in the month of the purchase. You must activate each calendar year on Chase.com or the Chase Mobile app. You will receive this benefit starting the day after activation, continuing each month through the end of the calendar year. Your streaming subscription automatically renews for another monthly or annual subscription period unless you cancel it. Purchases will not qualify if made through a third-party device or digital platform unless it redirects to one of the listed websites, or as a bundle with cable services or another bundle.</p>
    <h3>200 Disney Rewards Dollars on U.S. Disney Resort Spend Each Anniversary Year</h3>
    <p>You will receive 200 Disney Rewards Dollars automatically applied to your account after $2,000 in Qualifying Purchases each Anniversary Year. Qualifying Purchases include Disney Resort stays and Disney Cruise Line stateroom rates booked directly with Disney in U.S. Dollars. Adventures by Disney and international Disney Resorts or Parks do not qualify. Anniversary Year means the year beginning with your credit card account open date through its anniversary and each 12 months after that. Delays by the merchant could extend the transaction date beyond the Anniversary Year end date and will be allocated toward the following Anniversary Year's reward.</p>
    <h3>$100 Statement Credit on U.S. Disney Theme Park Tickets Spend Each Anniversary Year</h3>
    <p>You will receive a $100 statement credit automatically applied to your account after $200 in Qualifying Purchases each Anniversary Year. Qualifying Purchases are U.S. Disney Theme Park tickets purchased directly with Disney. Tickets purchased as part of Disney Vacation Packages do not qualify. Anniversary Year means the year beginning with your credit card account open date through its anniversary and each 12 months after that.</p>
    <div>Card Designs</div>
    <p>Your previous card remains activated until the expiration date of the previous card unless otherwise requested.</p>
  `);
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl, issuerId: product.issuerId, productId: product.id,
    benefits: product.benefits, rewards: product.rewards, capturedAt: NOW,
    contentSha256: createHash("sha256").update(sourceText).digest("hex"), mediaType: "text/html",
  });
  const byId = new Map(result.candidates.map((candidate) => [candidate.benefitId, candidate]));
  const streaming = byId.get("disney-streaming-credit");
  const resort = byId.get("disney-resort-rewards");
  const tickets = byId.get("theme-park-ticket-credit");

  assert.equal(result.candidates.length, 3);
  assert.ok([streaming, resort, tickets].every((candidate) => candidate?.matchedPassageCount > 0));
  const welcomeOffers = result.cardRewardProgram.terms.acquisitionOffers;
  assert.equal(welcomeOffers.state, "observed_unconfirmed");
  assert.deepEqual(welcomeOffers.value.map(({ rewardKind, rewardValue, rewardUnitLabel, minimumSpend, windowMonths }) =>
    ({ rewardKind, rewardValue, rewardUnitLabel, minimumSpend, windowMonths })), [{
    rewardKind: "cash", rewardValue: "200.00", rewardUnitLabel: "statement credit", minimumSpend: "1000.00", windowMonths: 3,
  }]);
  assert.equal(welcomeOffers.value[0].startsOn, null);
  assert.equal(welcomeOffers.value[0].endsOn, null);
  assert.equal(welcomeOffers.value[0].evidence[0].sourceUrl, sourceUrl);
  assert.equal(welcomeOffers.value[0].applicability.state, "unknown",
    "issuer offer terms are only public candidates and do not assert this household account accepted them");
  assert.ok(streaming.terms.amountSchedule.candidates.some((candidate) =>
    candidate.amountMinor === "1000" && candidate.kind === "statement_credit" && candidate.cadence === "monthly"));
  assert.equal(streaming.terms.cadence.state, "observed_unconfirmed");
  assert.equal(streaming.terms.cadence.value, "monthly",
    "annual activation does not conflict with the monthly cadence attached to the $10 credit schedule");
  assert.equal(streaming.terms.enrollmentRequirement.value, "required");
  assert.ok(streaming.terms.merchantConstraints.candidates.some((clause) => clause.includes("DisneyPlus.com")));
  assert.ok(streaming.terms.exclusions.candidates.some((clause) => clause.includes("third-party device")));
  assert.ok(streaming.terms.expiration.candidates.some((clause) => clause.includes("end of the calendar year")));
  assert.equal(streaming.terms.renewal.candidates.some((clause) => clause.includes("subscription automatically renews")), false,
    "merchant subscription renewal is not reported as the card benefit renewal schedule");
  for (const benefit of [resort, tickets]) {
    assert.equal(benefit.terms.renewal.candidates.some((clause) => /Anniversary Year|Delays by the merchant/i.test(clause)), false,
      "anniversary-year definitions and merchant posting delays are not issuer-benefit renewal terms");
  }
  assert.equal(streaming.terms.amountSchedule.candidates.some((candidate) => candidate.amountMinor === "20000"), false,
    "the new-cardmember $200 welcome offer must not leak into the monthly streaming benefit");
  assert.ok(resort.terms.rewardUnits.candidates.some((candidate) =>
    candidate.rewardUnits === "200" && candidate.unit === "Disney Rewards Dollars" && candidate.cadence === "anniversary"),
  "Disney Rewards Dollars stay fixed reward-unit awards, never USD statement-credit schedules");
  assert.equal(resort.terms.amountSchedule.candidates.some((candidate) => candidate.amountMinor === "20000"), false,
    "the $200 reward-unit award cannot be interpreted as a $200 cash credit");
  assert.ok(resort.terms.eligibility.candidates.some((clause) => clause.includes("$2,000")));
  assert.ok(resort.terms.merchantConstraints.candidates.some((clause) => clause.includes("Disney Cruise Line")));
  assert.ok(resort.terms.exclusions.candidates.some((clause) => clause.includes("international Disney Resorts")));
  assert.equal(resort.terms.expiration.candidates.some((clause) => clause.includes("Delays by the merchant")), false,
    "late transaction allocation is not misreported as benefit expiration");
  assert.ok(tickets.terms.amountSchedule.candidates.some((candidate) =>
    candidate.amountMinor === "10000" && candidate.kind === "statement_credit"));
  assert.ok(tickets.terms.eligibility.candidates.some((clause) => clause.includes("$200")));
  assert.equal(tickets.terms.expiration.candidates.some((clause) => clause.includes("previous card remains activated")), false,
    "card design validity must not leak into benefit expiration");
  assert.equal(result.candidates.every((candidate) => candidate.terms.effectiveFrom.state === "unknown"), true,
    "anniversary conditions are not benefit-wide effective dates");
  assert.equal(result.candidates.every((candidate) => candidate.terms.applicability.state === "unknown"), true);

  const otherProduct = getCardCatalogProductById("us-chase-disney-premier");
  const otherProductResult = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl, issuerId: otherProduct.issuerId, productId: otherProduct.id,
    benefits: otherProduct.benefits, rewards: otherProduct.rewards, capturedAt: NOW, mediaType: "text/html",
  });
  assert.equal(otherProductResult.candidates.some((candidate) => candidate.matchedPassageCount > 0), false,
    "Disney Inspire section aliases cannot seed the separate Disney Premier card");
});

test("issuer welcome offer intelligence preserves loyalty currency, qualifying spend, duration, and account uncertainty", () => {
  const product = getCardCatalogProductById("us-amex-gold");
  const sourceUrl = issuerBenefitSourceCandidates(product).find((url) => url.includes("americanexpress.com"));
  assert.ok(sourceUrl, "the fixture is bound to an allowlisted product-specific issuer route");
  const sourceText = htmlToIssuerText(`<html><body>
    <h2>Welcome offer</h2>
    <p>Earn 60,000 Membership Rewards points after you spend $4,000 in eligible purchases on your new Card within your first 6 months of Card Membership.</p>
  </body></html>`);
  const result = extractIssuerBenefitIntelligence({ sourceText, sourceUrl, issuerId: product.issuerId, productId: product.id,
    benefits: product.benefits, rewards: product.rewards, capturedAt: NOW });
  assert.deepEqual(result.cardRewardProgram.terms.acquisitionOffers.value.map(({ rewardKind, rewardUnitLabel, rewardValue, minimumSpend, windowMonths }) =>
    ({ rewardKind, rewardUnitLabel, rewardValue, minimumSpend, windowMonths })), [{
    rewardKind: "points", rewardUnitLabel: "Membership Rewards points", rewardValue: "60000", minimumSpend: "4000.00", windowMonths: 6,
  }]);
  const offer = result.cardRewardProgram.terms.acquisitionOffers.value[0];
  assert.equal(offer.startsOn, null);
  assert.equal(offer.endsOn, null);
  assert.equal(offer.effectiveDateState, "unknown");
  assert.equal(offer.applicability.state, "unknown");
  assert.equal(offer.evidence[0].sourceUrl, sourceUrl);
  assert.equal(offer.evidence[0].quote, "Earn 60,000 Membership Rewards points after you spend $4,000 in eligible purchases on your new Card within your first 6 months of Card Membership.");
});

test("issuer welcome offer dates are extracted only from the same supported promotional passage", () => {
  const product = getCardCatalogProductById("us-chase-disney-inspire");
  const sourceUrl = issuerBenefitSourceCandidates(product)[0];
  const sourceText = htmlToIssuerText(`<html><body><h2>Welcome offer</h2>
    <p>New cardmember offer: earn a $200 statement credit after spending $1,000 in the first 3 months, valid from January 1, 2027 through March 31, 2027.</p>
  </body></html>`);
  const result = extractIssuerBenefitIntelligence({ sourceText, sourceUrl, issuerId: product.issuerId, productId: product.id,
    benefits: product.benefits, rewards: product.rewards, capturedAt: NOW });
  assert.deepEqual(result.cardRewardProgram.terms.acquisitionOffers.value.map(({ rewardValue, minimumSpend, windowMonths, startsOn, endsOn }) =>
    ({ rewardValue, minimumSpend, windowMonths, startsOn, endsOn })), [{
    rewardValue: "200.00", minimumSpend: "1000.00", windowMonths: 3, startsOn: "2027-01-01", endsOn: "2027-03-31",
  }]);
  assert.equal(result.cardRewardProgram.terms.acquisitionOffers.value[0].effectiveDateState, "observed_unconfirmed");
  assert.equal(result.cardRewardProgram.terms.acquisitionOffers.value[0].applicability.state, "unknown");
});

test("Disney unmarked redemption section cannot contaminate streaming terms in the encrypted worker projection", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "disney-source-boundary-test", resolveKey: () => Buffer.alloc(32, 0x6d) });
  const walletRepository = createWalletRepository(db, cryptor);
  const product = getCardCatalogProductById("us-chase-disney-inspire");
  const [sourceUrl] = issuerBenefitSourceCandidates(product);
  const sourceHtml = `
    <html><body>
      <div>$10 Statement Credit on Qualifying Subscriptions Each Month</div>
      <p>You will receive a $10.00 statement credit applied to your account after $10.00 or more in Qualifying Purchases each month. Qualifying Purchases are when you use your Disney Inspire Visa Card to purchase Services subscriptions or add-ons directly at DisneyPlus.com, Hulu.com, or Stream.ESPN.com. You must activate each calendar year. Your subscription automatically renews for another monthly or annual subscription period unless you cancel it. Purchases will not qualify if made through a third-party digital platform.</p>
      <div>Redeem Disney Rewards Dollars with Pay Yourself Back</div>
      <p>Disney Rewards Dollars may be redeemed for a statement credit toward purchases at DisneyPlus.com, Hulu.com and Stream.ESPN.com, and airline purchases, excluding purchases made with third-party providers and travel agencies, within 90 days of purchase. Disney Rewards Dollars cannot be redeemed for a statement credit using a Disney Rewards Redemption Card.</p>
      <div>Disney Theme Park &amp; Resort Perks</div>
      <p>Offers may be subject to availability, capacity limits and additional restrictions.</p>
      <div>Card Designs</div>
      <p>Your previous card remains activated until the expiration date of the previous card unless otherwise requested.</p>
    </body></html>`;
  const cardRef = randomUUID();
  try {
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: { id: cardRef, lifecycle: "active", catalogProductId: product.id,
        catalogSnapshotVersion: getCardCatalogMetadata().version }, clientActionId: randomUUID(), now: NOW,
    });
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async (url) => {
        assert.equal(String(url), sourceUrl);
        return new Response(sourceHtml, { status: 200, headers: { "content-type": "text/html" } });
      },
    });

    let prepared = await worker.runOneTick({ now: NOW });
    if (prepared.kind === "catalog_benefit_preparation") {
      assert.equal(prepared.success, true, JSON.stringify(prepared));
    } else {
      assert.equal(prepared.success, true, JSON.stringify(prepared));
    }
    const acquired = await worker.runOneTick({ now: NOW });
    assert.equal(acquired.success, true, JSON.stringify(acquired));
    assert.equal(acquired.attempted, true, JSON.stringify(acquired));

    const snapshot = db.prepare(`SELECT parser_version AS parserVersion, structured_terms_json AS termsJson
      FROM issuer_benefit_term_snapshots WHERE source_url = ?`).get(sourceUrl);
    assert.equal(snapshot.parserVersion, ISSUER_BENEFIT_INTELLIGENCE_VERSION);
    const extracted = JSON.parse(snapshot.termsJson).candidates.find((item) =>
      item.benefitId === "disney-streaming-credit");
    assert.ok(extracted?.terms.merchantConstraints.candidates.some((clause) => clause.includes("DisneyPlus.com")));
    assert.deepEqual(extracted.terms.cadence.candidates, ["monthly"],
      "encrypted source evidence preserves the exact monetary schedule cadence without annual activation noise");
    for (const fieldName of ["merchantConstraints", "eligibility", "exclusions", "sourceClauses"]) {
      const field = extracted.terms[fieldName];
      const clauses = [...(field?.candidates ?? []), ...(field?.value ? Array.isArray(field.value) ? field.value : [field.value] : [])];
      assert.equal(clauses.some((clause) => /Pay Yourself Back|Disney Rewards Dollars|airline purchases|third-party providers and travel agencies|Disney Rewards Redemption Card/i.test(clause)), false,
        `${fieldName} must not absorb adjacent redemption-program terms`);
    }
    const recordRefs = db.prepare(`SELECT record_ref AS recordRef FROM wallet_records WHERE record_type = 'benefit'`).all();
    const persistedStreaming = recordRefs.map(({ recordRef }) => walletRepository.readWalletRecord(owner, recordRef))
      .map((record) => record?.data)
      .find((data) => data?.catalogHint?.benefitId === "disney-streaming-credit");
    assert.ok(persistedStreaming, "the source-backed benefit remains persisted in encrypted wallet storage");
    const projected = persistedStreaming.catalogHint.issuerTerms.terms.merchantConstraints;
    assert.equal(projected.candidates.some((clause) => /Pay Yourself Back|airline purchases|third-party providers and travel agencies/i.test(clause)), false,
      "the encrypted wallet projection retains benefit-scoped evidence only");
    assert.equal(extracted.terms.renewal.candidates.some((clause) => clause.includes("subscription automatically renews")), false,
      "merchant subscription renewal is not propagated as the issuer benefit renewal schedule");
    const persistedResort = recordRefs.map(({ recordRef }) => walletRepository.readWalletRecord(owner, recordRef))
      .map((record) => record?.data)
      .find((data) => data?.catalogHint?.benefitId === "disney-resort-rewards");
    assert.ok(persistedResort);
    assert.equal(persistedResort.catalogHint.issuerTerms.terms.renewal.candidates.some((clause) => /Anniversary Year|Delays by the merchant/i.test(clause)), false,
      "encrypted projection keeps allowance cadence and posting exceptions out of benefit renewal terms");
    assert.equal(persistedStreaming.catalogHint.issuerTerms.applicability.state, "unknown",
      "a public product page does not establish the household cardholder's enrollment or applicability");
    const persistedTicket = recordRefs.map(({ recordRef }) => walletRepository.readWalletRecord(owner, recordRef))
      .map((record) => record?.data)
      .find((data) => data?.catalogHint?.benefitId === "theme-park-ticket-credit");
    assert.ok(persistedTicket);
    assert.equal(persistedTicket.catalogHint.issuerTerms.terms.expiration.candidates.some((clause) => clause.includes("previous card remains activated")), false,
      "adjacent card design terms are not propagated into the benefit expiration projection");
  } finally {
    close();
  }
});

test("fixed bonus points remain reward units with source-stated anniversary conditions, never money", () => {
  const product = getCardCatalogProductById("us-barclays-wyndham-rewards-earner-plus");
  const benefit = product.benefits.find((item) => item.id === "anniversary-bonus");
  const sourceText = [
    benefit.title,
    "You will earn 7,500 bonus points if you spend $15,000 in Net Purchases each card anniversary year.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: issuerBenefitSourceCandidates(product)[0], issuerId: product.issuerId, productId: product.id,
    benefits: [benefit], capturedAt: NOW,
  });
  const terms = result.candidates[0].terms;
  assert.equal(terms.rewardUnits.state, "observed_unconfirmed");
  assert.deepEqual(terms.rewardUnits.value, [{
    basis: "fixed_award", rewardUnits: "7500", unit: "points", cadence: "anniversary",
    scope: "You will earn 7,500 bonus points if you spend $15,000 in Net Purchases each card anniversary year.",
  }]);
  assert.equal(terms.amountSchedule.state, "unknown", "a points award is never represented as a dollar allowance");
  assert.equal(terms.amountMinor.state, "unknown");
  assert.equal(terms.applicability.state, "unknown");
});

test("Wyndham business issuer clauses populate annual credit terms and anniversary reward cadence", () => {
  const product = getCardCatalogProductById("us-barclays-wyndham-rewards-earner-business");
  const selected = ["diamond-status", "wholesale-club-credit", "accounting-software-credit", "anniversary-bonus"]
    .map((id) => product.benefits.find((benefit) => benefit.id === id));
  const sourceText = [
    "Get DIAMOND!",
    "Automatically receive a Wyndham Rewards DIAMOND member level and enjoy suite upgrades, a welcome amenity at check-in at select hotels, and more.",
    "(10) $65 Annual Wholesale Statement Credit: Qualifying wholesale transactions are eligible to receive a single statement credit of $65 once you spend $65 or more in the aggregate per calendar year (January 1 through December 31) on qualifying wholesale transactions. To be eligible, the Account must be open and in Good Standing and the Primary Cardmember or authorized users must use the Account. Qualifying wholesale transactions will be determined by merchant category code. This benefit is subject to change at any time.",
    "This is an annual benefit and the maximum credit available per Account is $65 each calendar year (January 1 through December 31).",
    "(12) $50 Annual Accounting Software Statement Credit: Qualifying accounting software purchases are eligible to receive statement credits up to $50 in the aggregate per calendar year (January 1 through December 31). The Account must be open and in Good Standing and the Primary Cardmember or authorized users must use the Account. Qualifying purchases are determined by merchant category code.",
    "Anniversary Bonus",
    "Receive 15,000 bonus points each anniversary year after payment of your annual fee.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({ sourceText, sourceUrl: issuerBenefitSourceCandidates(product)[0],
    issuerId: product.issuerId, productId: product.id, benefits: selected, capturedAt: NOW });
  const byId = new Map(result.candidates.map((candidate) => [candidate.benefitId, candidate.terms]));
  const diamond = byId.get("diamond-status");
  assert.equal(result.candidates.find((candidate) => candidate.benefitId === "diamond-status").matchedPassageCount > 0, true,
    "the issuer's live tile label maps to the catalog benefit without a false no-match");
  assert.ok(diamond.sourceClauses.candidates.some((value) => value.includes("Automatically receive a Wyndham Rewards DIAMOND member level")));
  const wholesale = byId.get("wholesale-club-credit");
  assert.ok(wholesale.amountSchedule.candidates.some((value) => value.amountMinor === "6500" &&
    value.kind === "statement_credit" && value.cadence === "calendar_annual"),
  "the $65 amount is separated from the $65 purchase threshold and tied to the exact calendar-year cap");
  assert.equal(wholesale.cadence.state, "observed_unconfirmed");
  assert.equal(wholesale.cadence.value, "calendar_annual",
    "calendar-year language resolves annual wording when it appears in the same source clause");
  assert.ok(wholesale.eligibility.candidates.some((value) => /open and in Good Standing/i.test(value)));
  assert.ok(wholesale.eligibility.candidates.some((value) => /spend \$65 or more in the aggregate per calendar year/i.test(value)),
    "the qualifying purchase threshold is retained as a condition, separate from the credit cap");
  assert.ok(wholesale.merchantConstraints.candidates.some((value) => /merchant category code/i.test(value)));
  assert.ok(wholesale.sourceClauses.candidates.some((value) => /subject to change/i.test(value)),
    "the source-change disclaimer stays visible without being mislabeled as a renewal rule");
  assert.equal(wholesale.applicability.state, "unknown");

  const accounting = byId.get("accounting-software-credit");
  assert.ok(accounting.amountSchedule.candidates.some((value) => value.amountMinor === "5000" &&
    value.kind === "statement_credit" && value.cadence === "calendar_annual"));
  assert.ok(accounting.merchantConstraints.candidates.some((value) => /merchant category code/i.test(value)));
  assert.equal(accounting.applicability.state, "unknown");

  const anniversary = byId.get("anniversary-bonus");
  assert.equal(anniversary.rewardUnits.value[0].rewardUnits, "15000");
  assert.equal(anniversary.rewardUnits.value[0].cadence, "anniversary");
  assert.equal(anniversary.amountSchedule.state, "unknown", "reward points never become a dollar allowance");
});

test("Wyndham redemption source retains both account-opening editions without selecting a personal rate", () => {
  const product = getCardCatalogProductById("us-barclays-wyndham-rewards-earner-business");
  const benefit = product.benefits.find((item) => item.id === "free-night-redemption-discount");
  const sourceText = [
    "Get free nights faster by redeeming 10-25% fewer Wyndham Rewards points when you book Free Nights.",
    "Wyndham Rewards Earner Business Card (opened prior to June 17, 2026): 10% Redemption Discount;",
    "Wyndham Rewards Earner Business Card (opened on or after June 17, 2026): 20% Redemption Discount;",
    "Wyndham Rewards Earner Premier Card: 25% Redemption Discount.",
    "Wyndham Rewards Earner Plus Card: 10% Redemption Discount.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({ sourceText,
    sourceUrl: "https://www.wyndhamhotels.com/wyndham-rewards/terms", issuerId: product.issuerId,
    productId: product.id, benefits: [benefit], capturedAt: NOW });
  const terms = result.candidates[0].terms;
  assert.deepEqual(terms.discountRate.candidates.map((item) => item.percentBps).sort(), ["1000", "2000"]);
  assert.ok(terms.discountRate.candidates.every((item) => /opened (?:prior to|on or after) June 17, 2026/i.test(item.scope)));
  assert.ok(terms.discountRate.candidates.every((item) => /Earner Business Card/i.test(item.scope)),
    "generic ranges and other product variants cannot become a Business-card rate candidate");
  assert.ok(terms.eligibility.candidates.some((item) => /opened prior to June 17, 2026/i.test(item)));
  assert.ok(terms.eligibility.candidates.some((item) => /opened on or after June 17, 2026/i.test(item)));
  assert.equal(terms.applicability.state, "unknown", "the account opening date has not been supplied");
  assert.equal(terms.effectiveFrom.state, "unknown", "account edition selectors are not benefit effective dates");
  assert.equal(terms.effectiveTo.state, "unknown");
});

test("Wyndham shared perks range is not assigned to the business free-night benefit", () => {
  const product = getCardCatalogProductById("us-barclays-wyndham-rewards-earner-business");
  const benefit = product.benefits.find((item) => item.id === "free-night-redemption-discount");
  const result = extractIssuerBenefitIntelligence({
    sourceText: "Get free nights faster by redeeming 10-25% fewer Wyndham Rewards points when you book Free Nights.",
    sourceUrl: "https://www.wyndhamhotels.com/wyndham-rewards/earner-card-perks", issuerId: product.issuerId,
    productId: product.id, benefits: [benefit], capturedAt: NOW,
  });
  assert.equal(result.candidates[0].terms.discountRate.state, "unknown");
  assert.deepEqual(result.candidates[0].terms.discountRate.candidates, [],
    "a cross-product range stays visible only in cited source clauses, not a numeric Business-card field");
});

test("Wyndham cardmember booking discount excludes the ordinary member rate", () => {
  const product = getCardCatalogProductById("us-barclays-wyndham-rewards-earner-business");
  const benefit = product.benefits.find((item) => item.id === "cardmember-booking-discount");
  const sourceText = [
    "Save with Our Cardmember Rate",
    "Wyndham Rewards Rate & Cardmember Rate Terms & Conditions",
    "The Wyndham Rewards Rate discount level received by a Member will vary by property. For Members who are not Cardmembers, the amount is 2% or more off the applicable Compared Rate (the Standard Discount); for Cardmembers, the amount is 4% or more off the applicable Compared Rate (the Cardmember Discount), with the choice of discount level varying by property (subject to the above-described minimums).",
    "In the case of Cardmembers, only the Cardmember who is the primary cardholder will receive the Cardmember Discount. A Cardmember should allow 24 to 48 hours after credit card account opening for the Cardmember Discount to become available.",
    "For clarity, in order to be eligible for the Cardmember Discount, a Member must: (i) have an open Wyndham Rewards Earner, Earner Plus or Earner Business Card account; and (ii) be logged into their Wyndham Rewards Member account at the time of online booking, or have provided their valid Member account number to the agent assisting with the reservation via the official toll free reservation number of Wyndham Rewards or participating Hotel Chain.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({ sourceText,
    sourceUrl: "https://www.wyndhamhotels.com/wyndham-rewards/earner-card-perks", issuerId: product.issuerId,
    productId: product.id, benefits: [benefit], capturedAt: NOW });
  const terms = result.candidates[0].terms;
  assert.deepEqual(terms.discountRate.candidates.map((item) => item.percentBps), ["400"],
    "the 2% general member rate is never attached to the card benefit");
  assert.match(terms.discountRate.candidates[0].scope, /for Cardmembers, the amount is 4% or more off/i);
  assert.ok(terms.eligibility.candidates.some((value) => /only the Cardmember who is the primary cardholder/i.test(value)));
  assert.ok(terms.eligibility.candidates.some((value) => /in order to be eligible for the Cardmember Discount/i.test(value)));
  assert.ok(terms.eligibility.candidates.some((value) => /logged into their Wyndham Rewards Member account/i.test(value)));
  assert.equal(terms.applicability.state, "unknown", "source terms do not establish a household member's card eligibility");
});

test("annual-basis issuer awards do not infer a card anniversary or calendar-year reset", () => {
  const product = getCardCatalogProductById("us-barclays-wyndham-rewards-earner-plus");
  const benefit = product.benefits.find((item) => item.id === "anniversary-bonus");
  const result = extractIssuerBenefitIntelligence({
    sourceText: [benefit.title,
      "You will be eligible to receive 15,000 bonus points on an annual basis after paying the annual fee in full and if your Card Account is in Good Standing at the time of fulfillment."].join("\n"),
    sourceUrl: issuerBenefitSourceCandidates(product)[0], issuerId: product.issuerId, productId: product.id,
    benefits: [benefit], capturedAt: NOW,
  });
  const terms = result.candidates[0].terms;
  assert.deepEqual(terms.rewardUnits.value.map((item) => ({ rewardUnits: item.rewardUnits, unit: item.unit, cadence: item.cadence })),
    [{ rewardUnits: "15000", unit: "points", cadence: "annual_unspecified" }]);
  assert.equal(terms.amountSchedule.state, "unknown");
  assert.equal(terms.applicability.state, "unknown");
});

test("effective-dated benefit schedules separate a per-booking credit from its annual cap and preserve reversal clauses", () => {
  const sourceText = [
    "$500 credit for stays with The Edit",
    "Receive a statement credit of up to $250 for each prepaid booking with The Edit, up to $500 annually. Two-night minimum. Purchases that qualify will not earn points.",
    "$500 Credit for stays with The Edit for Chase Sapphire Reserve and J.P. Morgan Reserve Personal Cards: Starting 1/1/2026, a statement credit of up to $250 will be automatically applied to qualifying purchases with The Edit by Chase Travel, for a total maximum accumulation of $500 in statement credits each calendar year.",
    "Calendar year means January 1 through December 31 of that same year.",
    "Qualifying purchases are prepaid Pay Now stays of 2 nights or more paid with the card by you or an authorized user.",
    "We may reverse statement credits if an eligible purchase is returned, canceled, or modified, or if you close your account within 90 days of receiving a statement credit.",
    "Any portion of a purchase that qualifies for this credit will not earn points.",
  ].join("\n");
  const product = getCardCatalogProductById("us-chase-sapphire-reserve");
  const benefit = product.benefits.find((item) => item.id === "edit-hotel-credit");
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: HOST, issuerId: "chase", productId: product.id,
    benefits: [benefit], capturedAt: NOW,
  });
  const terms = result.candidates[0].terms;
  assert.equal(result.candidates[0].state, "source_match_unconfirmed");
  assert.deepEqual(terms.amountSchedule.value, [
    { amountMinor: "25000", currency: "USD", kind: "statement_credit", cadence: null, scope: "each prepaid booking" },
    { amountMinor: "50000", currency: "USD", kind: "statement_credit", cadence: "annual_unspecified", scope: "maximum accumulation" },
    { amountMinor: "25000", currency: "USD", kind: "statement_credit", cadence: null, effectiveFrom: "2026-01-01" },
    { amountMinor: "50000", currency: "USD", kind: "statement_credit", cadence: "calendar_annual", scope: "total maximum accumulation", effectiveFrom: "2026-01-01" },
  ], "undated copy and explicitly effective schedules remain separate rather than sharing an inferred date");
  assert.equal(terms.effectiveFrom.value, "2026-01-01");
  assert.equal(terms.effectiveTo.state, "unknown", "the source does not state a benefit end date");
  assert.equal(terms.merchantConstraints.state, "observed_unconfirmed");
  assert.ok(terms.merchantConstraints.value.some((clause) => clause.includes("The Edit by Chase Travel")));
  assert.equal(terms.eligibility.state, "observed_unconfirmed");
  assert.ok(terms.eligibility.value.some((clause) => clause.includes("2 nights or more")));
  assert.equal(terms.exclusions.state, "unknown", "a points-earning limit does not mean the benefit itself is excluded");
  assert.equal(terms.rewardExclusions.state, "observed_unconfirmed");
  assert.ok(terms.rewardExclusions.value.some((clause) => clause.includes("will not earn points")));
  assert.equal(terms.reversalConditions.state, "observed_unconfirmed");
  assert.ok(terms.reversalConditions.value[0].includes("returned, canceled, or modified"));
  assert.ok(terms.reversalConditions.evidence[0].quote.includes("close your account within 90 days"));
  assert.equal(terms.amountKind.value, "statement_credit", "non-monetary points exclusions do not create a false amount-kind conflict");
  assert.equal(terms.applicability.state, "unknown", "public terms never confirm the owner's exact account or benefit eligibility");
  assert.ok(terms.amountSchedule.value.every((schedule) => !schedule.alternative));

  const summary = extractIssuerBenefitIntelligence({
    sourceText: ["$500 credit for stays with The Edit", "Receive a statement credit of up to $250 for each prepaid booking with The Edit, up to $500 annually."].join("\n"),
    sourceUrl: HOST, issuerId: "chase", productId: product.id, benefits: [benefit], capturedAt: NOW,
  }).candidates[0].terms.amountSchedule.value;
  assert.deepEqual(summary, [
    { amountMinor: "25000", currency: "USD", kind: "statement_credit", cadence: null, scope: "each prepaid booking" },
    { amountMinor: "50000", currency: "USD", kind: "statement_credit", cadence: "annual_unspecified", scope: "maximum accumulation" },
  ], "a nearby booking scope does not leak to an annual aggregate amount");
});

test("annual credit caps do not leak their cadence to a per-transaction maximum", () => {
  const product = getCardCatalogProductById("us-chase-sapphire-reserve");
  const benefit = product.benefits.find((item) => item.id === "edit-hotel-credit");
  const result = extractIssuerBenefitIntelligence({
    sourceText: [
      benefit.title,
      "Enjoy up to $500 in automatic statement credits annually with a maximum of $250 per transaction.",
    ].join("\n"),
    sourceUrl: "https://www.chase.com/sapphire-cards/personal/reserve", issuerId: "chase",
    productId: product.id, benefits: [benefit], capturedAt: NOW,
  });
  assert.deepEqual(result.candidates[0].terms.amountSchedule.value, [
    { amountMinor: "50000", currency: "USD", kind: "statement_credit", cadence: "annual_unspecified", scope: "maximum accumulation" },
    { amountMinor: "25000", currency: "USD", kind: "statement_credit", cadence: null, scope: "per transaction" },
  ], "the per-transaction ceiling is not represented as a second annual benefit allowance");
  assert.ok(result.candidates[0].terms.amountSchedule.evidence[1].quote.includes("maximum of $250 per transaction"));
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

test("effective-dated half-year issuer credits keep each period and ignore amount-only availability references", () => {
  const sourceText = [
    "$300 Annual Dining Credit",
    "Get up to $150 in statement credits from January through June and again from July through December for a maximum of $300 annually when you dine at restaurants part of the Sapphire Reserve Exclusive Tables program on OpenTable.",
    "A statement credit will be automatically applied to your account for dining purchases at select restaurants up to a maximum accumulation of $150 in statement credits from January 1 through June 30 and up to $150 from July 1 through December 31, for a total maximum accumulation of $300 in statement credits each calendar year.",
    "To qualify, dining purchases must be identifiable by Chase as having been made directly with the select restaurants.",
    "Third-party payment processors and delivery platforms do not qualify. Activation required.",
    "The $300 Annual Dining Credit must be available at the time qualifying purchases are made to be applied to your account.",
    "This offer remains available through December 31, 2027.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: HOST, issuerId: "chase", productId: "dated-half-year-credit-fixture",
    benefits: [{ id: "dining", title: "$300 Annual Dining Credit" }], capturedAt: NOW,
  });
  const terms = result.candidates[0].terms;
  assert.deepEqual(terms.amountSchedule.value.map(({ amountMinor, cadence }) => ({ amountMinor, cadence })), [
    { amountMinor: "15000", cadence: "calendar_half_1" },
    { amountMinor: "15000", cadence: "calendar_half_2" },
    { amountMinor: "30000", cadence: "calendar_annual" },
  ]);
  assert.ok(terms.merchantConstraints.value.some((value) => value.includes("identifiable by Chase")));
  assert.equal(terms.enrollmentRequirement.value, "required");
  assert.equal(terms.effectiveTo.value, "2027-12-31");
  assert.ok(terms.expiration.value.some((value) => value.includes("through December 31, 2027")));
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

  const anniversaryCredit = extractIssuerBenefitIntelligence({
    sourceText: [
      "$300 Annual Travel Credit",
      "Get up to $300 in statement credits for travel purchases each account anniversary year.",
      "A statement credit is automatically applied for qualifying travel purchases up to an annual maximum accumulation of $300.",
      "Annual means the year beginning with your account open date through the first statement date after your account open date anniversary.",
    ].join("\n"),
    sourceUrl: HOST, issuerId: "chase", productId: "anniversary-credit-fixture",
    benefits: [{ id: "travel-credit", title: "$300 Annual Travel Credit" }], capturedAt: NOW,
  }).candidates[0].terms;
  assert.deepEqual(anniversaryCredit.amountSchedule.value, [
    { amountMinor: "30000", currency: "USD", kind: "statement_credit", cadence: "anniversary", scope: "maximum accumulation" },
  ]);
});

test("an issuer-defined account year resolves annual travel-credit cadence without treating billing cycles as monthly credits", () => {
  const product = getCardCatalogProductById("us-chase-sapphire-reserve");
  const terms = extractIssuerBenefitIntelligence({
    sourceText: [
      "$300 Annual Travel Credit",
      "A statement credit applies to eligible travel purchases, up to an annual maximum accumulation of $300.",
      "Annual means the account-open year through the first statement after the opening anniversary, then the 12 monthly billing cycles each year.",
      "Call to confirm the next $300 Annual Travel Credit.",
    ].join(" "),
    sourceUrl: "https://www.chase.com/personal/credit-cards/offerdetails/chasesapphire",
    issuerId: "chase", productId: product.id,
    benefits: product.benefits.filter((benefit) => benefit.id === "annual-travel-credit"), capturedAt: NOW,
  }).candidates[0].terms;

  assert.equal(terms.cadence.state, "observed_unconfirmed");
  assert.equal(terms.cadence.value, "anniversary",
    "the issuer's definition distinguishes account-anniversary years from calendar years and monthly billing cycles");
  assert.deepEqual(terms.amountSchedule.value.map(({ amountMinor, cadence }) => ({ amountMinor, cadence })), [
    { amountMinor: "30000", cadence: "anniversary" },
  ], "the $300 cap follows the source-defined account year without acquiring an unsupported effective interval");
  assert.equal(terms.amountSchedule.value[0].effectiveFrom, undefined);
  assert.equal(terms.amountSchedule.value[0].effectiveTo, undefined);
  assert.ok(!terms.cadence.candidates.includes("monthly"));
  assert.ok(!terms.cadence.candidates.includes("annual_unspecified"));
});

test("legitimate multi-option and multi-period schedules are not mislabeled as conflicting scalar terms", () => {
  const goldUber = extractIssuerBenefitIntelligence({
    sourceText: [
      "Uber Cash",
      "$120 Uber Cash",
      "American Express® Gold Card Members get $10 in Uber Cash each month to use on orders and rides in the U.S. when an Amex Card is selected for the transaction. (That’s up to $120 Uber Cash annually.) Just add your Card to your Uber account to start getting your monthly Uber Cash.",
      "You can use your Uber Cash on orders and rides with Uber in the U.S. when you select an Amex Card for your transaction.",
    ].join("\n"),
    sourceUrl: "https://www.americanexpress.com/en-us/account/get-started/gold/explore-benefits", issuerId: "amex",
    productId: "us-amex-gold", benefits: [{ id: "uber-cash-credit", title: "Uber Cash" }], capturedAt: NOW,
  }).candidates[0].terms;
  assert.equal(goldUber.amountSchedule.state, "observed_unconfirmed");
  assert.deepEqual(goldUber.amountSchedule.value.map(({ amountMinor, cadence, scope }) => ({ amountMinor, cadence, scope: scope ?? null })), [
    { amountMinor: "1000", cadence: "monthly", scope: null },
    { amountMinor: "12000", cadence: "annual_unspecified", scope: "maximum accumulation" },
  ], "the official monthly amount and explicit annual maximum remain separate source-bound terms");
  assert.equal(goldUber.amountMinor.state, "unknown", "a recurring allowance and its annual maximum are not one scalar credit");
  assert.equal(goldUber.enrollmentRequirement.state, "observed_unconfirmed");
  assert.equal(goldUber.enrollmentRequirement.value, "required",
    "the official instruction to add the Gold Card to the Uber account is represented as a setup requirement");
  assert.ok(goldUber.merchantConstraints.candidates.some((clause) => /orders and rides with Uber in the U\.S\./i.test(clause)),
    "the exact in-US Uber use boundary is preserved from the benefit passage");
  assert.ok(goldUber.eligibility.candidates.some((clause) => /when an Amex Card is selected for the transaction/i.test(clause)),
    "the required Amex payment condition is captured without assuming account eligibility");
  assert.equal(goldUber.applicability.state, "unknown",
    "public terms never establish whether this source product or account is household-applicable");

  const uber = extractIssuerBenefitIntelligence({
    sourceText: [
      "Uber Cash",
      "Add your Card to your Uber account and pay for rides or orders in the U.S. with an Amex Card to get $15 in Uber Cash monthly, plus a $20 bonus in December.",
    ].join("\n"),
    sourceUrl: "https://www.americanexpress.com/us/credit-cards/card/platinum/", issuerId: "amex",
    productId: "us-amex-platinum", benefits: [{ id: "uber-cash", title: "Uber Cash" }], capturedAt: NOW,
  }).candidates[0].terms;
  assert.equal(uber.amountSchedule.state, "observed_unconfirmed");
  assert.deepEqual(uber.amountSchedule.value.map(({ amountMinor, cadence }) => ({ amountMinor, cadence })), [
    { amountMinor: "1500", cadence: "monthly" },
    { amountMinor: "2000", cadence: "calendar_month_12" },
  ]);
  assert.equal(uber.amountSchedule.value.some((schedule) => schedule.alternative), false,
    "merchant options such as rides or orders do not make benefit amounts alternative choices");
  assert.equal(uber.amountMinor.state, "unknown", "the source gives two separate values, not conflicting values for one scalar amount");
  assert.deepEqual(uber.amountMinor.candidates, ["1500", "2000"]);
  assert.equal(uber.cadence.state, "unknown", "the two explicit periods remain visible on their separate schedules");
  assert.deepEqual(uber.cadence.candidates, ["monthly", "calendar_month_12"]);

  const options = extractIssuerBenefitIntelligence({
    sourceText: [
      "Global Entry or TSA PreCheck fee credit",
      "Receive a $120 statement credit every 4 years after applying for Global Entry, or an $85 statement credit for a five-year TSA PreCheck membership.",
    ].join("\n"),
    sourceUrl: "https://www.americanexpress.com/us/credit-cards/card/platinum/", issuerId: "amex",
    productId: "us-amex-platinum", benefits: [{ id: "global-entry-tsa", title: "Global Entry or TSA PreCheck fee credit" }], capturedAt: NOW,
  }).candidates[0].terms;
  assert.equal(options.amountSchedule.state, "observed_unconfirmed");
  assert.equal(options.amountMinor.state, "unknown", "alternative application-fee options are not a source conflict");
  assert.deepEqual(options.amountMinor.candidates, ["12000", "8500"]);
  assert.equal(options.cadence.state, "unknown", "one option's four-year term cannot stand in for another option with no stated period");
  assert.deepEqual(options.amountSchedule.value.map(({ amountMinor, cadence }) => ({ amountMinor, cadence })), [
    { amountMinor: "12000", cadence: "every_4_years" },
    { amountMinor: "8500", cadence: null },
  ]);
  assert.equal(options.amountSchedule.value.every((schedule) => schedule.alternative), true,
    "the explicit or between dollar options remains a real alternative marker");

  const genuineConflict = extractIssuerBenefitIntelligence({
    sourceText: [
      "Streaming Credit",
      "Receive up to $7 in statement credits each month for eligible streaming subscriptions.",
      "Receive up to $9 in statement credits each month for eligible streaming subscriptions.",
    ].join("\n"), sourceUrl: HOST, issuerId: "chase", productId: "single-schedule-conflict",
    benefits: [{ id: "streaming", title: "Streaming Credit" }], capturedAt: NOW,
  }).candidates[0].terms;
  assert.equal(genuineConflict.amountMinor.state, "disputed", "same-scope, same-cadence different values remain an actionable conflict");
});

test("inline issuer benefit labels preserve the clause and exclude booking minimums from benefit amounts", () => {
  const product = getCardCatalogProductById("us-citi-strata-premier");
  const benefit = product.benefits.find((item) => item.id === "hotel-credit");
  const result = extractIssuerBenefitIntelligence({
    sourceText: htmlToIssuerText("<p>Annual hotel credit: Once per year, receive $100 off a hotel stay of $500 or more when booked through Citi Travel.</p>"),
    sourceUrl: "https://www.citi.com/credit-cards/credit-card-rewards/citi-strata-premier-benefits",
    issuerId: "citi", productId: product.id, benefits: [benefit], capturedAt: NOW,
  }).candidates[0];

  assert.equal(result.matchedPassageCount, 1, "the exact product-scoped alias anchors the inline benefit clause");
  assert.equal(result.terms.amountMinor.state, "observed_unconfirmed");
  assert.deepEqual(result.terms.amountMinor.candidates, ["10000"], "the $500 booking threshold is not treated as card value");
  assert.deepEqual(result.terms.amountSchedule.value, [
    { amountMinor: "10000", currency: "USD", kind: "service_discount", cadence: "annual_unspecified" },
  ]);
  assert.ok(result.terms.merchantConstraints.value.some((clause) => clause.includes("Citi Travel")));
});

test("Amex source wording maps the Uber One credit to its exact catalog benefit without inventing account terms", () => {
  const product = getCardCatalogProductById("us-amex-platinum");
  const benefit = product.benefits.find((item) => item.id === "uber-one");
  const candidate = extractIssuerBenefitIntelligence({
    sourceText: htmlToIssuerText("<h3>Up to $120 Uber One Credit</h3><p>Statement credits per calendar year after purchase of an auto-renewing Uber One membership. Terms Apply. ‡</p>"),
    sourceUrl: "https://www.americanexpress.com/us/credit-cards/card/platinum/",
    issuerId: "amex", productId: product.id, benefits: [benefit], capturedAt: NOW,
  }).candidates[0];

  assert.equal(candidate.matchedPassageCount, 2,
    "the source's matched heading and its following official paragraph remain independently counted");
  assert.equal(candidate.terms.amountSchedule.state, "observed_unconfirmed");
  assert.deepEqual(candidate.terms.amountSchedule.value, [
    { amountMinor: "12000", currency: "USD", kind: "statement_credit", cadence: "calendar_annual" },
  ]);
  assert.equal(candidate.terms.effectiveFrom.state, "unknown");
  assert.equal(candidate.terms.effectiveTo.state, "unknown");
  assert.equal(candidate.terms.applicability.state, "unknown");
});

test("merchant-restricted credits stay distinct from statement credits and generic credit wording stays unknown", () => {
  const merchant = extractIssuerBenefitIntelligence({
    sourceText: [
      "Hotel Collection Property Credit",
      "Receive a $100 credit towards eligible charges at participating hotels for each booking.",
    ].join("\n"), sourceUrl: "https://www.americanexpress.com/us/credit-cards/card/platinum/",
    issuerId: "amex", productId: "merchant-credit-fixture",
    benefits: [{ id: "hotel-property-credit", title: "Hotel Collection Property Credit" }], capturedAt: NOW,
  }).candidates[0].terms;
  assert.equal(merchant.amountKind.value, "merchant_credit");
  assert.equal(merchant.amountSchedule.value[0].kind, "merchant_credit");
  assert.equal(merchant.amountMinor.value, "10000");

  const generic = extractIssuerBenefitIntelligence({
    sourceText: ["Premium Hotel Benefit", "Receive a $100 credit each time you book."].join("\n"),
    sourceUrl: "https://www.americanexpress.com/us/credit-cards/card/platinum/",
    issuerId: "amex", productId: "unclassified-credit-fixture",
    benefits: [{ id: "hotel-benefit", title: "Premium Hotel Benefit" }], capturedAt: NOW,
  }).candidates[0].terms;
  assert.equal(generic.amountMinor.state, "unknown", "an unspecified credit is not invented as a statement credit");
  assert.equal(generic.amountSchedule.state, "unknown");
});

test("semiannual language does not create a duplicate annual cadence", () => {
  const terms = extractIssuerBenefitIntelligence({
    sourceText: ["Travel Credit", "Receive up to $300 in statement credits semi-annually for eligible travel purchases."].join("\n"),
    sourceUrl: HOST, issuerId: "chase", productId: "semiannual-cadence-fixture",
    benefits: [{ id: "travel", title: "Travel Credit" }], capturedAt: NOW,
  }).candidates[0].terms;
  assert.deepEqual(terms.amountSchedule.value.map((item) => item.cadence), ["semiannual"]);
  assert.deepEqual(terms.cadence.candidates, ["semiannual"]);
});

test("monetary schedules separate statement credits from estimated values and insurance limits", () => {
  const sourceText = [
    "Airport Lounge Access",
    "Enjoy over $850 in annual value through airport lounges and partner access.",
    "The lounge network is valued at over $850 in annual access value for frequent travelers.",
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
  assert.equal(result.candidates[0].terms.amountSchedule.state, "unknown", "estimated-value language never creates an allowance schedule");
  assert.equal(result.candidates[1].terms.amountMinor.state, "unknown", "insurance coverage limit is not a recurring card credit");
  assert.equal(result.candidates[1].terms.amountKind.value, "insurance_limit");
  assert.deepEqual(result.candidates[1].terms.coverageLimits.value, [
    { amountMinor: "1000000", currency: "USD", scope: "per covered trip" },
  ]);
  assert.deepEqual(result.candidates[2].terms.amountSchedule.value, [
    { amountMinor: "1500", currency: "USD", kind: "closed_loop_cash", cadence: "monthly" },
    { amountMinor: "2000", currency: "USD", kind: "closed_loop_cash", cadence: "calendar_month_12" },
  ]);
  assert.equal(result.candidates[2].terms.amountMinor.state, "unknown", "a compound schedule is not reduced to one misleading allowance amount");
  assert.equal(result.candidates[2].terms.amountSchedule.state, "observed_unconfirmed");
});

test("issuer benefit language keeps a fee-credit cadence and classifies insurance reimbursements as coverage limits", () => {
  const product = getCardCatalogProductById("us-chase-sapphire-reserve");
  const benefits = ["global-entry-tsa", "primary-rental-cdw", "return-protection"]
    .map((id) => product.benefits.find((benefit) => benefit.id === id));
  const sourceText = [
    "Global Entry, TSA PreCheck® or NEXUS fee credit",
    "Receive one statement credit of up to $120 every four years as reimbursement for the application fee charged to your card.",
    "Auto Rental Coverage",
    "Decline the rental company’s collision insurance and charge the entire rental cost to your card. Coverage is primary and provides reimbursement up to $75,000 for theft and collision damage for most rental vehicles in the U.S. and abroad.",
    "Return Protection",
    "Eligible items refused by a merchant within 90 days may be reimbursed: up to $500 per item; $1,000 total per 12-month period.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: "https://www.chase.com/sapphire-cards/personal/reserve", issuerId: "chase",
    productId: product.id, benefits, capturedAt: NOW,
  });
  const credit = result.candidates.find((candidate) => candidate.benefitId === "global-entry-tsa").terms;
  assert.deepEqual(credit.amountSchedule.value, [
    { amountMinor: "12000", currency: "USD", kind: "statement_credit", cadence: "every_4_years" },
  ], "reimbursement wording describes the statement credit instead of creating a competing amount kind");
  assert.equal(credit.amountKind.value, "statement_credit");
  assert.ok(credit.amountSchedule.evidence[0].quote.includes("every four years as reimbursement"));

  const insurance = result.candidates.find((candidate) => candidate.benefitId === "primary-rental-cdw").terms;
  assert.equal(insurance.amountSchedule.state, "unknown", "an insurance limit cannot become a spendable benefit allowance");
  assert.equal(insurance.amountKind.value, "insurance_limit");
  assert.deepEqual(insurance.coverageLimits.value, [
    { amountMinor: "7500000", currency: "USD", scope: "for theft and collision damage for most rental vehicles in the U.S. and abroad" },
  ]);
  assert.ok(insurance.coverageLimits.evidence[0].quote.includes("$75,000 for theft and collision damage"));

  const returnProtection = result.candidates.find((candidate) => candidate.benefitId === "return-protection").terms;
  assert.equal(returnProtection.amountSchedule.state, "unknown", "a claim limit is never presented as a spendable credit schedule");
  assert.equal(returnProtection.amountKind.value, "insurance_limit");
  assert.deepEqual(returnProtection.coverageLimits.value, [
    { amountMinor: "50000", currency: "USD", scope: "per item" },
    { amountMinor: "100000", currency: "USD", scope: "total per 12-month period" },
  ]);
  assert.equal(returnProtection.coverageLimits.evidence.length, 2);
  assert.ok(returnProtection.coverageLimits.evidence.every((item) =>
    item.sourceUrl === "https://www.chase.com/sapphire-cards/personal/reserve" && typeof item.quote === "string"));
});

test("Sapphire Preferred source sections separate DashPass offers and retain limited-time earning terms", () => {
  const product = getCardCatalogProductById("us-chase-sapphire-preferred");
  const benefitIds = ["doorstep-delivery", "doordash-monthly-promo", "peloton-points-boost", "lyft-points-boost", "primary-rental-cdw"];
  const benefits = benefitIds.map((id) => product.benefits.find((benefit) => benefit.id === id));
  const sourceText = [
    "Complimentary DashPass membership",
    "Enjoy a complimentary DashPass by DoorDash membership for one year—an annual value of $120. * DashPass members get up to $10 off each month to spend on groceries, beauty, electronics and more, plus $0 delivery fees and lower service fees on eligible orders. * Activate by December 31, 2029.",
    "5x points on Peloton",
    "Get 5x total points on Peloton equipment and accessory purchases over $150 with a max earn of 25,000 points. Shop Peloton Bikes, Treads and Row+. Offer ends December 31, 2027.",
    "5x points on Lyft rides",
    "Earn 5x total points on eligible Lyft products and services, including rideshare, bike and scooter rides, and subscription and membership products through September 30, 2027.",
    "Auto Rental Coverage",
    "Decline the rental company’s collision insurance and charge the entire rental cost to your card. Coverage is primary and provides reimbursement up to $60,000 for theft and collision damage for most rental vehicles with an MSRP of $125,000 or less.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: "https://www.chase.com/sapphire-cards/personal/preferred", issuerId: "chase",
    productId: product.id, benefits, capturedAt: NOW,
  });
  const byId = new Map(result.candidates.map((candidate) => [candidate.benefitId, candidate.terms]));
  const membership = byId.get("doorstep-delivery");
  const monthlyPromo = byId.get("doordash-monthly-promo");
  assert.ok(membership.sourceClauses.candidates.some((clause) => clause.includes("membership for one year")));
  assert.equal(membership.sourceClauses.candidates.some((clause) => clause.includes("$10 off each month")), false,
    "the recurring promotion must not leak into the complimentary membership record");
  assert.ok(membership.sourceClauses.candidates.some((clause) => clause.includes("Activate by December 31, 2029")));
  assert.deepEqual(monthlyPromo.amountSchedule.candidates.map(({ amountMinor, kind, cadence }) => ({ amountMinor, kind, cadence })), [
    { amountMinor: "1000", kind: "service_discount", cadence: "monthly" },
  ], "the source's annual membership value must not become a monthly promo allowance");
  assert.ok(monthlyPromo.eligibility.candidates.some((clause) => clause.includes("DashPass members")));
  assert.ok(monthlyPromo.merchantConstraints.candidates.some((clause) => clause.includes("eligible orders")));

  assert.ok(byId.get("peloton-points-boost").sourceClauses.candidates.some((clause) => clause.includes("max earn of 25,000 points")));
  assert.ok(byId.get("peloton-points-boost").effectiveTo.candidates.includes("2027-12-31"));
  assert.ok(byId.get("lyft-points-boost").sourceClauses.candidates.some((clause) => clause.includes("subscription and membership products")));
  assert.ok(byId.get("lyft-points-boost").effectiveTo.candidates.includes("2027-09-30"));

  const rental = byId.get("primary-rental-cdw");
  assert.deepEqual(rental.coverageLimits.candidates.map(({ amountMinor }) => amountMinor), ["6000000"],
    "the $125,000 MSRP eligibility ceiling is not an insurance payout limit");
  assert.ok(rental.eligibility.candidates.some((clause) => clause.includes("MSRP of $125,000 or less")));
});

test("Sapphire shared official terms are exact-product scoped and contribute detailed lifecycle terms", () => {
  const product = getCardCatalogProductById("us-chase-sapphire-preferred");
  const reserve = getCardCatalogProductById("us-chase-sapphire-reserve");
  const unrelatedChaseCard = getCardCatalogProductById("us-chase-ritz-carlton-rewards");
  const sourceUrl = "https://www.chase.com/personal/credit-cards/offerdetails/chasesapphire";
  const rewardsAgreementUrl = "https://www.chase.com/sapphirepreferred/rewardsagreement";
  const rewardsAgreementPdf = "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0551_0560_Web.pdf";
  assert.ok(issuerBenefitSourceCandidates(product).includes(sourceUrl), "the linked issuer terms page is acquired automatically");
  assert.ok(issuerBenefitSourceCandidates(product).includes(rewardsAgreementPdf), "the official linked reward agreement PDF is acquired automatically");
  assert.ok(issuerBenefitSourceCandidates(reserve).includes(sourceUrl), "the same linked issuer terms page is acquired for Reserve after exact product scoping");
  assert.equal(isIssuerBenefitSourceProductRelevant(product, sourceUrl), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(reserve, sourceUrl), true,
    "the same official URL is explicitly pinned for the Reserve section without weakening generic product matching");
  assert.equal(isIssuerBenefitSourceProductRelevant(unrelatedChaseCard, sourceUrl), false,
    "a shared Sapphire terms route cannot source a separate Chase product");
  assert.equal(isIssuerBenefitSourceProductRelevant(product, rewardsAgreementPdf), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(reserve, rewardsAgreementPdf), false);
  assert.equal(isIssuerBenefitSourceRedirectAllowed(product.id, rewardsAgreementUrl, rewardsAgreementPdf), true,
    "only the exact official reward-agreement redirect is approved");
  assert.equal(isIssuerBenefitSourceRedirectAllowed(product.id, rewardsAgreementUrl, "https://asset.chase.com/other.pdf"), false,
    "an unrelated cross-host redirect remains blocked");
  const preferredSources = issuerBenefitSourceCandidates(product);
  assert.equal(preferredSources.filter((url) => url === "https://www.chase.com/sapphire-cards/personal/preferred").length, 1,
    "the retired community product path resolves to the current issuer page without creating duplicate acquisition work");
  assert.equal(preferredSources.includes("https://creditcards.chase.com/rewards-credit-cards/sapphire/preferred"), false);
  assert.equal(preferredSources.includes("https://www.chase.com/personal/credit-cards/sapphire/preferred"), false,
    "the retired Chase official-product route resolves to the current product page");
  assert.equal(preferredSources.includes("https://www.chase.com/sapphire-cards/personal/preferred/"), false,
    "slash and no-slash forms of the same current page share one stable source identity");

  const sourceText = htmlToIssuerText(`<html><body>
    <h2>Chase Sapphire Reserve</h2><h3>Complimentary DashPass</h3><p>Reserve-only $15 monthly promotion applies to one restaurant order.</p>
    <h2>Chase Sapphire Preferred®</h2>
    <h3>Earning in the Rewards Program</h3><p>Earn 2 points for every $1 spent on eligible dining purchases.</p>
    <h3>$100 Annual Chase Travel Hotel Credit</h3><p>A statement credit will be applied for qualifying hotel accommodation purchases through Chase Travel up to $100 each account anniversary year. The first $100 in purchases will not earn rewards points.</p>
    <h3>Complimentary DashPass</h3><p>You and your authorized users receive at least 12 months of complimentary DashPass when the membership is activated by December 31, 2029, from activation until December 31, 2029 or for 12 months, whichever is longer.</p>
    <p>To receive benefits, you must first add the eligible card as a payment method and then click the activation button.</p>
    <h3>$10 Monthly Promotion on DoorDash Non-Restaurant Orders</h3><p>Once activated, you receive a $10 off promotion each calendar month on one qualifying non-restaurant order on DoorDash while enrolled in DashPass.</p>
    <p>Discount applies to subtotal only, not fees, taxes or gratuity. Unused value is forfeited; the discount does not roll over and is not refunded after redemption. Gift cards are excluded and one redemption per month per person is allowed.</p>
    <h3>10X or 5X total points on eligible Peloton equipment and accessory purchases through 12/31/2027</h3>
    <p>Sapphire Preferred earns 5 points for each $1 spent on up to $5,000 in purchases over $150 through Peloton from 4/1/2025 through 12/31/2027. Four additional points are earned on top of the base point. Points are deducted if an order is canceled or returned.</p>
    <h3>5X Points Offer on Lyft Purchases</h3><p>You earn 5X points on qualifying Lyft products through September 30, 2027, including rideshare, bike and scooter rides, subscriptions and memberships.</p>
    <h2>J.P. Morgan Reserve®</h2><h3>Complimentary DashPass</h3><p>J.P. Morgan Reserve-only $15 monthly promotion applies to one restaurant order.</p>
    <h2>Chase Sapphire Reserve, J.P. Morgan Reserve, &amp; Chase Sapphire Reserve for Business Card Terms</h2>
    <h3>$15 Monthly Promotion on DoorDash Orders</h3><p>Reserve-only $15 promotion applies to qualifying restaurant orders.</p>
  </body></html>`);
  const benefitIds = ["hotel-credit", "doorstep-delivery", "doordash-monthly-promo", "peloton-points-boost", "lyft-points-boost"];
  const benefits = benefitIds.map((id) => product.benefits.find((benefit) => benefit.id === id));
  const result = extractIssuerBenefitIntelligence({ sourceText, sourceUrl, issuerId: "chase", productId: product.id,
    benefits, rewards: product.rewards, capturedAt: NOW, mediaType: "text/html" });
  const byId = new Map(result.candidates.map((candidate) => [candidate.benefitId, candidate.terms]));

  const hotel = byId.get("hotel-credit");
  assert.ok(hotel.amountSchedule.candidates.some((item) => item.amountMinor === "10000"));
  assert.equal(hotel.cadence.value, "anniversary",
    "the account-anniversary allowance schedule belongs in cadence, not benefit renewal");
  assert.equal(hotel.renewal.state, "unknown",
    "a yearly credit does not establish that the benefit itself renews");
  assert.ok(hotel.rewardExclusions.candidates.some((clause) => clause.includes("will not earn rewards points")));

  const membership = byId.get("doorstep-delivery");
  assert.ok(membership.sourceClauses.candidates.some((clause) => clause.includes("at least 12 months")));
  assert.equal(membership.sourceClauses.candidates.some((clause) => clause.includes("$10 off promotion")), false);
  assert.equal(membership.effectiveTo.state, "unknown",
    "the absolute date plus a later 12-month membership duration is not a fixed expiration date");
  assert.equal(membership.enrollmentRequirement.value, "required");

  const promo = byId.get("doordash-monthly-promo");
  assert.ok(promo.amountSchedule.candidates.some((item) => item.amountMinor === "1000" && item.cadence === "monthly"));
  assert.ok(promo.sourceClauses.candidates.some((clause) => clause.includes("one qualifying non-restaurant order")));
  assert.equal(promo.sourceClauses.candidates.some((clause) => clause.includes("Reserve-only")), false,
    "the neighboring Reserve-only $15 offer cannot contaminate the Preferred $10 offer");

  const peloton = byId.get("peloton-points-boost");
  assert.ok(peloton.sourceClauses.candidates.some((clause) => clause.includes("Points are deducted if an order is canceled or returned")));
  assert.equal(peloton.effectiveFrom.value, "2025-04-01");
  assert.equal(peloton.effectiveTo.value, "2027-12-31", JSON.stringify(peloton.effectiveTo));
  const lyft = byId.get("lyft-points-boost");
  assert.ok(lyft.effectiveTo.candidates.includes("2027-09-30"));
  assert.ok(lyft.sourceClauses.candidates.every((clause) => !clause.includes("Reserve-only")));

  const reserveBenefits = ["edit-hotel-credit", "dining-credit"]
    .map((id) => reserve.benefits.find((benefit) => benefit.id === id));
  const reserveSection = htmlToIssuerText(`<html><body>
    <h2>Chase Sapphire Reserve®</h2>
    <h3>$500 Credit for stays with The Edit</h3>
    <p>Starting 1/1/2026, a statement credit up to $250 applies to each qualifying prepaid two-night booking, up to $500 in statement credits each calendar year.</p>
    <p>Credits may be reversed if a qualifying purchase is returned, canceled, or modified; the qualifying portion will not earn points.</p>
    <h3>$300 Annual Dining Credit</h3>
    <p>Get up to $150 in statement credits from January through June and again from July through December for a maximum of $300 annually.</p>
    <p>Qualifying dining purchases must be made directly with select restaurants.</p>
    <h2>Chase Sapphire Preferred®</h2>
    <h3>Hotel Credit</h3><p>Preferred-only hotel terms stay in their own product section.</p>
  </body></html>`);
  const reserveResult = extractIssuerBenefitIntelligence({ sourceText: reserveSection, sourceUrl, issuerId: "chase",
    productId: reserve.id, benefits: reserveBenefits, rewards: reserve.rewards, capturedAt: NOW, mediaType: "text/html" });
  const reserveById = new Map(reserveResult.candidates.map((candidate) => [candidate.benefitId, candidate.terms]));
  const edit = reserveById.get("edit-hotel-credit");
  assert.equal(edit.effectiveFrom.value, "2026-01-01");
  assert.ok(edit.amountSchedule.candidates.some((item) => item.amountMinor === "25000" && item.effectiveFrom === "2026-01-01"));
  assert.ok(edit.amountSchedule.candidates.some((item) => item.amountMinor === "50000" && item.cadence === "calendar_annual"));
  assert.ok(edit.rewardExclusions.candidates.some((clause) => clause.includes("will not earn points")));
  const dining = reserveById.get("dining-credit");
  assert.ok(dining.amountSchedule.candidates.some((item) => item.amountMinor === "15000" && item.cadence === "calendar_half_1"));
  assert.ok(dining.merchantConstraints.candidates.some((clause) => clause.includes("made directly with")));
});

test("source redirects follow only verified exact routes for the matching card product", () => {
  const routes = [
    ["us-bank-of-america-platinum-plus", "https://www.bankofamerica.com/smallbusiness/credit-cards/products/platinum-plus-business-credit-card/", "https://business.bankofamerica.com/en/credit-cards/platinum-plus"],
    ["us-chase-aeroplan", "https://www.chase.com/aeroplancard/rewardsagreement", "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0538_Web.pdf"],
    ["us-chase-doordash-rewards-mastercard", "https://www.chase.com/doordash/rewardsagreement", "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0542_Web.pdf"],
    ["us-chase-freedom-flex", "https://www.chase.com/freedomflex/rewardsagreement", "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0534_Web.pdf"],
    ["us-chase-freedom-rise", "https://chase.com/freedomrise/rewardsagreement", "https://www.chase.com/freedomrise/rewardsagreement"],
    ["us-chase-freedom-rise", "https://www.chase.com/freedomrise/rewardsagreement", "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0540_Web.pdf"],
    ["us-chase-iberia-signature", "https://www.chase.com/iberiacard/rewardsagreement", "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0527_Web.pdf"],
    ["us-chase-freedom-unlimited", "https://chase.com/freedomunlimited/rewardsagreement", "https://www.chase.com/freedomunlimited/rewardsagreement"],
    ["us-chase-freedom-unlimited", "https://www.chase.com/freedomunlimited/rewardsagreement", "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0509_Web.pdf"],
    ["us-chase-united-business", "https://www.chase.com/unitedbusinesscard/rewardsagreement", "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0303_Web.pdf"],
    ["us-chase-united-club-business", "https://www.chase.com/unitedclubbusinesscard/rewardsagreement", "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0479_Web.pdf"],
    ["us-chase-united-explorer", "https://www.chase.com/unitedexplorercard/rewardsagreement", "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0480_Web.pdf"],
    ["us-chase-united-gateway", "https://www.chase.com/unitedgatewaycard/rewardsagreement", "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0261_0262_Web.pdf"],
    ["us-chase-united-quest", "https://www.chase.com/unitedquestcard/rewardsagreement", "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0278_Web.pdf"],
    ["us-chase-world-of-hyatt", "https://www.chase.com/worldofhyattcard/rewardsagreement", "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0456_Web.pdf"],
    ["us-chase-disney", "https://www.chase.com/disneyrewardsterms", "https://asset.chase.com/content/dam/card/rulesregulations/en/RPC0044_0474_0553.pdf"],
    ["us-column-bilt-blue", "https://www.biltrewards.com/terms/blue-card-guide-to-benefits", "https://www.bilt.com/terms/blue-card-guide-to-benefits"],
    ["us-column-bilt-obsidian", "https://www.biltrewards.com/terms/obsidian-card-guide-to-benefits", "https://www.bilt.com/terms/obsidian-card-guide-to-benefits"],
    ["us-column-bilt-palladium", "https://www.biltrewards.com/terms/palladium-card-guide-to-benefits", "https://www.bilt.com/terms/palladium-card-guide-to-benefits"],
  ];
  for (const [productId, sourceUrl, targetUrl, productRelevant = true] of routes) {
    const product = getCardCatalogProductById(productId);
    assert.equal(isIssuerBenefitSourceRedirectAllowed(productId, sourceUrl, targetUrl), true, productId);
    assert.equal(isIssuerBenefitSourceUrl(targetUrl, product.issuerId, productId), true, productId);
    assert.equal(isIssuerBenefitSourceProductRelevant(product, targetUrl), productRelevant, productId);
    assert.equal(isIssuerBenefitSourceRedirectAllowed(productId, sourceUrl, `${targetUrl}?other=1`), false, productId);
  }
  const unrelated = "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0510_Web.pdf";
  assert.equal(isIssuerBenefitSourceRedirectAllowed("us-chase-freedom-unlimited",
    "https://www.chase.com/freedomunlimited/rewardsagreement", unrelated), false);
  assert.equal(isIssuerBenefitSourceProductRelevant(getCardCatalogProductById("us-chase-freedom-unlimited"), unrelated), false,
    "an unrelated agreement document cannot borrow the exact redirect's product relevance");
  assert.equal(isIssuerBenefitSourceProductRelevant(getCardCatalogProductById("us-first-latam-airlines"),
    "https://latampass.latam.com/us/en"), false,
  "a redirect that loses the product path stays blocked even when the host is approved");
});

test("Citi co-brand canonical redirects stay bound to the exact Executive and MileUp products", () => {
  const cases = [
    ["us-citi-aadvantage-executive", "https://creditcards.aa.com/citi-executive-card-american-airlines-direct/",
      "https://creditcards.aa.com/credit-cards/citi-executive-card-american-airlines-direct/"],
    ["us-citi-aadvantage-mileup", "https://creditcards.aa.com/citi-mileup-card-american-airlines-direct/",
      "https://creditcards.aa.com/credit-cards/citi-mileup-card-american-airlines-direct/"],
  ];
  for (const [productId, sourceUrl, canonicalUrl] of cases) {
    const product = getCardCatalogProductById(productId);
    assert.equal(canonicalIssuerBenefitSourceUrl(sourceUrl, productId), canonicalUrl);
    assert.equal(issuerBenefitSourceCandidates(product)[0], canonicalUrl);
    assert.equal(isIssuerBenefitSourceProductRelevant(product, canonicalUrl), true);
  }
  const executive = getCardCatalogProductById("us-citi-aadvantage-executive");
  const mileup = getCardCatalogProductById("us-citi-aadvantage-mileup");
  assert.equal(isIssuerBenefitSourceProductRelevant(executive, cases[1][2]), false,
    "MileUp canonical content cannot be attached to Executive");
  assert.equal(isIssuerBenefitSourceProductRelevant(mileup, cases[0][2]), false,
    "Executive canonical content cannot be attached to MileUp");
});

test("Corporate Platinum canonical redirect stays bound to the exact Amex corporate product", () => {
  const product = getCardCatalogProductById("us-amex-corporate-platinum");
  const sourceUrl = "https://www.americanexpress.com/en-us/business/corporate/cards/platinum-card/";
  const canonicalUrl = "https://www.americanexpress.com/en-us/business/corporate/more-corporate-cards/platinum-card/";
  const benefitTermsUrl = "https://www.americanexpress.com/en-us/business/corporate/cards/platinum-card/benefit-terms-assurance-disclosures/";
  assert.equal(canonicalIssuerBenefitSourceUrl(sourceUrl, product.id), canonicalUrl);
  assert.equal(issuerBenefitSourceCandidates(product)[0], benefitTermsUrl);
  assert.equal(issuerBenefitSourceCandidates(product).includes(canonicalUrl), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(product, canonicalUrl), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(product, benefitTermsUrl), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(getCardCatalogProductById("us-amex-platinum"), canonicalUrl), false,
    "Corporate terms cannot be attached to the consumer Platinum product");
  assert.equal(isIssuerBenefitSourceProductRelevant(getCardCatalogProductById("us-amex-platinum"), benefitTermsUrl), false,
    "Corporate terms cannot be acquired for the consumer Platinum product");
});

test("Capital One Spark Select and Discover Secured redirects stay bound to exact products", () => {
  const cases = [
    {
      productId: "us-capital-one-spark-1-5-cash-select",
      siblingId: "us-capital-one-spark-cash",
      sourceUrl: "https://www.capitalone.com/small-business/credit-cards/spark-cash-select",
      canonicalUrl: "https://www.capitalone.com/small-business/credit-cards/spark-cash-select/",
    },
    {
      productId: "us-discover-it-secured",
      siblingId: "us-discover-it-cash-back",
      sourceUrl: "https://www.discover.com/credit-cards/secured/",
      canonicalUrl: "https://www.discover.com/credit-cards/secured-credit-card/",
    },
  ];
  for (const item of cases) {
    const product = getCardCatalogProductById(item.productId);
    assert.equal(canonicalIssuerBenefitSourceUrl(item.sourceUrl, item.productId), item.canonicalUrl);
    assert.ok(issuerBenefitSourceCandidates(product).includes(item.canonicalUrl));
    assert.equal(isIssuerBenefitSourceProductRelevant(product, item.canonicalUrl), true);
    assert.equal(isIssuerBenefitSourceProductRelevant(getCardCatalogProductById(item.siblingId), item.canonicalUrl), false,
      `${item.productId} terms cannot be attributed to sibling ${item.siblingId}`);
  }
  const sparkCash = getCardCatalogProductById("us-capital-one-spark-cash");
  assert.equal(isIssuerBenefitSourceProductRelevant(sparkCash, sparkCash.officialUrl), true,
    "the exact Spark Cash official product URL remains accepted despite its small-business navigation path");
});

test("current Chase World of Hyatt Business route stays separate from the personal card", () => {
  const product = getCardCatalogProductById("us-chase-world-of-hyatt-business");
  const personal = getCardCatalogProductById("us-chase-world-of-hyatt");
  const sharedSourceUrl = "https://creditcards.chase.com/travel-credit-cards/world-of-hyatt";
  const sourceUrl = "https://creditcards.chase.com/business-credit-cards/world-of-hyatt/hyatt-business-card";
  const businessAgreementUrl = "https://www.chase.com/worldofhyattbuscard/rewardsagreement";
  assert.equal(canonicalIssuerBenefitSourceUrl(sourceUrl, product.id), sourceUrl);
  assert.ok(issuerBenefitSourceCandidates(product).includes(sourceUrl),
    "the verified current product page is acquired alongside the retired catalog route");
  assert.ok(issuerBenefitSourceCandidates(product).includes(sharedSourceUrl),
    "the official shared card-offer page is pinned for its exact business-card section");
  assert.equal(isIssuerBenefitSourceProductRelevant(product, sourceUrl), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(personal, sourceUrl), false,
    "business-card terms cannot be attributed to the personal World of Hyatt card");
  assert.equal(isIssuerBenefitSourceProductRelevant(personal, businessAgreementUrl), false,
    "the abbreviated business rewards-agreement route must not be discovered for the personal card");
  assert.equal(isIssuerBenefitSourceProductRelevant(product, businessAgreementUrl), true,
    "the exact abbreviated business rewards-agreement route remains eligible for business-card source discovery");
  assert.ok(issuerBenefitSourceCandidates(personal).includes(sharedSourceUrl));
});

test("Chase World of Hyatt official offer lines reconcile only inside the matching card section", () => {
  const sourceUrl = "https://creditcards.chase.com/travel-credit-cards/world-of-hyatt";
  const business = getCardCatalogProductById("us-chase-world-of-hyatt-business");
  const personal = getCardCatalogProductById("us-chase-world-of-hyatt");
  const sourceText = htmlToIssuerText(`<html><body>
    <h1>World of Hyatt Credit Cards</h1>
    <h2>World of Hyatt Credit Card</h2>
    <h3>NEW CARDMEMBER OFFER</h3>
    <p>Earn 4 Free Nights at any Category 1-4 Hyatt hotel</p>
    <p>after spending $5,000 within the first 3 months of account opening.</p>
    <h3>AT A GLANCE</h3>
    <p>Earn up to 9X total points per $1 at Hyatt hotels and resorts.</p>
    <h2>World of Hyatt Business Credit Card</h2>
    <h3>NEW CARDMEMBER OFFER</h3>
    <p>Earn 70,000 Bonus Points</p>
    <p>after you spend $7,000 on purchases within the first 3 months of account opening.</p>
    <h3>AT A GLANCE</h3>
    <p>Earn 2 Bonus Points total per $1 spent in your top three spend categories each quarter.</p>
    <h2>Business Credit Cards</h2>
    <p>Earn 70,000 Bonus Points.</p>
  </body></html>`);
  const extract = (product) => extractIssuerBenefitIntelligence({ sourceText, sourceUrl, issuerId: product.issuerId,
    productId: product.id, benefits: product.benefits, rewards: product.rewards, capturedAt: NOW,
    contentSha256: createHash("sha256").update(sourceText).digest("hex") }).cardRewardProgram.terms.acquisitionOffers;

  const businessOffers = extract(business);
  assert.equal(businessOffers.state, "observed_unconfirmed");
  assert.deepEqual(businessOffers.value.map(({ rewardKind, rewardUnitLabel, rewardValue, minimumSpend, windowMonths, startsOn, endsOn }) =>
    ({ rewardKind, rewardUnitLabel, rewardValue, minimumSpend, windowMonths, startsOn, endsOn })), [{
    rewardKind: "points", rewardUnitLabel: "Bonus Points", rewardValue: "70000", minimumSpend: "7000.00",
    windowMonths: 3, startsOn: null, endsOn: null,
  }]);
  assert.equal(businessOffers.value[0].effectiveDateState, "unknown",
    "an ‘offer ending soon’ banner or capture date cannot establish exact offer dates");
  assert.equal(businessOffers.value[0].applicability.state, "unknown");
  assert.equal(businessOffers.value[0].evidence[0].sourceUrl, sourceUrl);
  assert.match(businessOffers.value[0].evidence[0].quote, /Earn 70,000 Bonus Points after you spend \$7,000/);
  assert.doesNotMatch(businessOffers.value[0].evidence[0].quote, /4 Free Nights|\$5,000/,
    "the personal card's neighboring offer is excluded from the business-card evidence");

  const personalOffers = extract(personal);
  assert.equal(personalOffers.state, "observed_unconfirmed");
  assert.deepEqual(personalOffers.value.map(({ rewardKind, rewardUnitLabel, rewardValue, minimumSpend, windowMonths, startsOn, endsOn }) =>
    ({ rewardKind, rewardUnitLabel, rewardValue, minimumSpend, windowMonths, startsOn, endsOn })), [{
    rewardKind: "certificate", rewardUnitLabel: "Free Nights", rewardValue: "4", minimumSpend: "5000.00",
    windowMonths: 3, startsOn: null, endsOn: null,
  }]);
  assert.equal(personalOffers.value[0].applicability.state, "unknown");
  assert.match(personalOffers.value[0].evidence[0].quote, /Earn 4 Free Nights.*\$5,000.*3 months/);
  assert.doesNotMatch(personalOffers.value[0].evidence[0].quote, /70,000 Bonus Points|\$7,000/,
    "the business card's neighboring offer is excluded from the personal-card evidence");
});

test("Sapphire Reserve retired catalog paths canonicalize to current issuer pages and its exact official agreement redirect", () => {
  const product = getCardCatalogProductById("us-chase-sapphire-reserve");
  const currentProductPage = "https://www.chase.com/sapphire-cards/personal/reserve";
  const retiredCatalogPaths = [
    "https://creditcards.chase.com/rewards-credit-cards/sapphire/reserve",
    "https://www.chase.com/personal/credit-cards/sapphire/reserve",
  ];
  const sources = issuerBenefitSourceCandidates(product);
  assert.equal(sources.filter((url) => url === currentProductPage).length, 1,
    "both exact retired catalog paths resolve to one currently linked issuer page");
  assert.ok(retiredCatalogPaths.every((url) => !sources.includes(url)));

  const agreementUrl = "https://www.chase.com/sapphirereserve/rewardsagreement";
  const agreementPdf = "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0550_Web.pdf";
  assert.equal(isIssuerBenefitSourceRedirectAllowed(product.id, agreementUrl, agreementPdf), true,
    "the issuer-linked Reserve rewards agreement is allowed for its exact product");
  assert.equal(isIssuerBenefitSourceRedirectAllowed("us-chase-sapphire-preferred", agreementUrl, agreementPdf), false,
    "Reserve disclosure cannot be attached to Preferred");
  assert.equal(isIssuerBenefitSourceRedirectAllowed(product.id, agreementUrl, "https://asset.chase.com/other.pdf"), false,
    "an arbitrary cross-host destination remains denied");
  assert.deepEqual(issuerBenefitLinkedTermCandidates(
    `<a href="/sapphirereserve/rewardsagreement">Rewards Program Agreement</a>`,
    currentProductPage, "chase", { product }), [
    { url: agreementUrl, label: "Rewards Program Agreement" },
  ], "the linked Reserve terms document enters acquisition from its official product page");
});

test("punctuated benefit labels bound neighboring insurance terms and retain deductibles separately", () => {
  const product = getCardCatalogProductById("us-chase-sapphire-reserve");
  const benefitIds = ["primary-rental-cdw", "lost-luggage", "trip-cancellation", "emergency-medical-dental"];
  const benefits = benefitIds.map((id) => product.benefits.find((benefit) => benefit.id === id));
  const sourceText = [
    "Primary Auto Rental Collision Damage Waiver.",
    "Coverage provides reimbursement up to $75,000 for theft and collision damage.",
    "Lost Luggage Reimbursement.",
    "Reimbursement is limited to $2,000 per bag and $10,000 for all covered travelers per trip.",
    "Trip Cancellation and Interruption Insurance.",
    "You can be reimbursed up to $10,000 per covered traveler and $20,000 per trip.",
    "Emergency Medical and Dental.",
    "You can be reimbursed up to $2,500 for medical expenses, subject to a $50 deductible.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: HOST, issuerId: "chase", productId: product.id, benefits, capturedAt: NOW,
  });
  const byId = new Map(result.candidates.map((candidate) => [candidate.benefitId, candidate.terms]));
  assert.deepEqual(byId.get("primary-rental-cdw").coverageLimits.value, [
    { amountMinor: "7500000", currency: "USD", scope: "for theft and collision damage" },
  ], "following benefit sections cannot leak coverage limits into rental protection");
  assert.deepEqual(byId.get("lost-luggage").coverageLimits.value.map(({ amountMinor }) => amountMinor), ["200000", "1000000"]);
  assert.deepEqual(byId.get("trip-cancellation").coverageLimits.value.map(({ amountMinor }) => amountMinor), ["1000000", "2000000"]);
  assert.deepEqual(byId.get("emergency-medical-dental").coverageLimits.value, [
    { amountMinor: "250000", currency: "USD", scope: "for medical expenses" },
  ], "a deductible is not misreported as an insured limit");
  assert.deepEqual(byId.get("emergency-medical-dental").deductibles.value, [
    { amountMinor: "5000", currency: "USD", scope: "source scope not stated" },
  ]);
  assert.ok(byId.get("emergency-medical-dental").deductibles.evidence[0].quote.includes("$50 deductible"));
});

test("mixed monetary clauses bind each amount to its own benefit type", () => {
  const mixedTypes = extractIssuerBenefitIntelligence({
    sourceText: [
      "Travel and Hotel Benefits",
      "Receive a $100 statement credit each calendar year for eligible purchases, which do not earn points, plus a $250 property credit for each qualifying hotel stay.",
    ].join("\n"),
    sourceUrl: "https://www.americanexpress.com/us/credit-cards/card/platinum/", issuerId: "amex", productId: "mixed-money-kind-fixture",
    benefits: [{ id: "travel-hotel", title: "Travel and Hotel Benefits" }], capturedAt: NOW,
  }).candidates[0].terms;
  assert.deepEqual(mixedTypes.amountSchedule.value, [
    { amountMinor: "10000", currency: "USD", kind: "statement_credit", cadence: "calendar_annual" },
    { amountMinor: "25000", currency: "USD", kind: "merchant_credit", cadence: null, scope: "each qualifying hotel stay" },
  ], "a property credit must not inherit the statement-credit type or cadence from another amount");
  assert.equal(mixedTypes.amountKind.state, "unknown", "a multi-kind benefit has no one scalar amount kind");
  assert.equal(mixedTypes.rewardExclusions.state, "observed_unconfirmed", "a reward-earning exclusion does not change the monetary type of the adjacent benefit");

  const creditAndValue = extractIssuerBenefitIntelligence({
    sourceText: [
      "Annual Travel Credit and Lounge Value",
      "Receive a $100 statement credit each calendar year plus $250 in estimated annual value from lounge access.",
    ].join("\n"),
    sourceUrl: "https://www.americanexpress.com/us/credit-cards/card/platinum/", issuerId: "amex", productId: "mixed-credit-value-fixture",
    benefits: [{ id: "travel-lounge", title: "Annual Travel Credit and Lounge Value" }], capturedAt: NOW,
  }).candidates[0].terms;
  assert.deepEqual(creditAndValue.amountSchedule.value, [
    { amountMinor: "10000", currency: "USD", kind: "statement_credit", cadence: "calendar_annual" },
  ], "estimated lounge value must not erase or become a statement-credit schedule");
  assert.deepEqual(creditAndValue.amountMinor.candidates, ["10000"]);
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
  assert.equal(autoPay.amountMinor.state, "unknown", "separate line/service caps are not collapsed into one allowance amount");
  assert.equal(autoPay.amountSchedule.state, "observed_unconfirmed");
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

test("product-level issuer reward rules capture rate tiers, billing-cycle cap, hierarchy, exclusions, refunds, and expiry", () => {
  const product = getCardCatalogProductById("us-us-bank-altitude-reserve");
  const sourceUrl = "https://rewards.usbank.com/benefits/card/AltitudeReserveBenefits/program-rules";
  const sourceText = [
    "Rewards Program",
    "Earning Points",
    "The account earns 1 Point for every $1 in eligible Net Purchases.",
    "10 Points (1 base and 9 bonus Points) for every $1 spent on prepaid car and hotel reservations in the Travel Center; those reservations do not qualify for the travel-category bonus.",
    "5 Points (1 base and 4 bonus Points) for every $1 spent on prepaid flights in the Travel Center.",
    "3 Points (1 base and 2 bonus Points) for every $1 spent on mobile wallet transactions on the first $5,000 each billing cycle. Transactions over $5,000 earn 1 Point for every $1 spent that billing cycle.",
    "3 Points (1 base and 2 bonus Points) for every $1 spent on travel-category purchases.",
    "When a purchase qualifies as both mobile wallet and travel, additional Points are awarded for one type only; the hierarchy is mobile wallet before travel.",
    "Net Purchases equal purchases minus credits and returns posted during the billing cycle.",
    "Points are not awarded for balance transfers, interest, fees, or cash advances.",
    "Points do not expire while the account remains open; account closure causes forfeiture.",
    "The account must be open and in good standing at the billing-cycle close.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({
    sourceText,
    sourceUrl,
    issuerId: product.issuerId,
    productId: product.id,
    benefits: product.benefits,
    rewards: product.rewards,
    capturedAt: NOW,
    contentSha256: createHash("sha256").update(sourceText).digest("hex"),
  });

  const program = result.cardRewardProgram;
  assert.equal(program.state, "source_candidates_unconfirmed");
  assert.equal(program.sourceAsOf, null, "capture time is never promoted to an issuer edition date");
  assert.equal(program.currentness, "unknown_until_explicit_source_edition_or_effective_date");
  assert.equal(program.applicability.state, "unknown");
  assert.equal(program.terms.effectiveFrom.state, "unknown");
  assert.equal(program.terms.effectiveTo.state, "unknown");
  const rates = program.terms.rewardRate.value;
  assert.deepEqual(rates.map((rate) => rate.rewardUnits), ["1", "10", "5", "3", "3"]);
  assert.equal(rates[1].spendMinor, "100");
  assert.match(rates[1].scope, /prepaid car and hotel reservations/);
  assert.equal(rates[3].capSpendMinor, "500000");
  assert.equal(rates[3].capSpendCadence, "billing_cycle");
  assert.equal(rates[3].appliesAboveSpendMinor, "500000");
  assert.equal(rates[3].aboveCapRewardUnits, "1");
  assert.equal(rates[3].aboveCapSpendMinor, "100");
  assert.match(rates[3].scope, /Over-cap clause: Transactions over \$5,000/);
  assert.match(program.terms.stacking.value[0], /hierarchy is mobile wallet before travel/);
  assert.match(program.terms.refundTreatment.value[0], /purchases minus credits and returns/);
  assert.match(program.terms.exclusions.value[0], /balance transfers, interest, fees/);
  assert.match(program.terms.expiration.value[0], /do not expire while the account remains open/);
  assert.ok(program.terms.eligibility.value.some((value) => /open and in good standing/.test(value)));
  assert.ok(program.terms.rewardRate.evidence.every((item) => item.sourceUrl === sourceUrl && item.quote));
});

test("the official Altitude Reserve FAQ automatically contributes reward and closure lifecycle evidence", () => {
  const product = getCardCatalogProductById("us-us-bank-altitude-reserve");
  const sourceUrl = "https://rewards.usbank.com/benefits/card/AltitudeReserveBenefits/faqs";
  assert.ok(issuerBenefitSourceCandidates(product).includes(sourceUrl));
  assert.equal(isIssuerBenefitSourceUrl(sourceUrl, product.issuerId, product.id), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(product, sourceUrl), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(getCardCatalogProductById("us-us-bank-flexperks-travel-rewards"), sourceUrl), false,
    "an Altitude Reserve rewards FAQ cannot seed another U.S. Bank card");

  const sourceText = [
    "U.S. Bank Altitude Reserve rewards FAQ",
    "Earn 1 point per dollar on eligible net purchases while the account is open and in good standing.",
    "Earn 10 points per dollar on prepaid car and hotel reservations booked through the Travel Center.",
    "Earn 5 points per dollar on prepaid flights booked through the Travel Center.",
    "Earn 3 points per dollar on the first $5,000 in mobile wallet purchases each billing cycle; purchases above the cap earn 1 point per dollar.",
    "Net purchases subtract credits and returns posted in the billing cycle.",
    "Remaining points are lost when the account is closed.",
  ].join("\n");
  const program = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl, issuerId: product.issuerId, productId: product.id,
    benefits: product.benefits, rewards: product.rewards, capturedAt: NOW,
    contentSha256: createHash("sha256").update(sourceText).digest("hex"),
  }).cardRewardProgram;

  assert.equal(program.sourceAsOf, null, "a current fetch is not a source edition date");
  assert.equal(program.applicability.state, "unknown");
  assert.deepEqual(program.terms.rewardRate.value.map((rate) => rate.rewardUnits), ["1", "10", "5", "3"]);
  assert.equal(program.terms.rewardRate.value[3].capSpendMinor, "500000");
  assert.match(program.terms.refundTreatment.value[0], /credits and returns/);
  assert.match(program.terms.expiration.value[0], /lost when the account is closed/);
  assert.equal(program.terms.effectiveFrom.state, "unknown");
});

test("card reward extraction drops excluded and illustrative rates before source candidates are persisted", () => {
  const product = getCardCatalogProductById("us-us-bank-altitude-reserve");
  const sourceUrl = "https://rewards.usbank.com/benefits/card/AltitudeReserveBenefits/program-rules";
  const sourceText = [
    "Rewards Program",
    "Earning Points",
    "Earn 2 points for every $1 on eligible dining purchases.",
    "Purchases on excluded categories will not qualify to earn 9 points for every $1.",
    "For example, you may earn 7 points for every $1 on a sample purchase.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({ sourceText, sourceUrl, issuerId: product.issuerId,
    productId: product.id, benefits: product.benefits, rewards: product.rewards, capturedAt: NOW,
    contentSha256: createHash("sha256").update(sourceText).digest("hex") });
  assert.deepEqual(result.cardRewardProgram.terms.rewardRate.value.map((rate) => rate.rewardUnits), ["2"]);
});

test("card reward rate effective dates bind only to the exact rate clause that states them", () => {
  const product = getCardCatalogProductById("us-us-bank-altitude-reserve");
  const sourceUrl = "https://rewards.usbank.com/benefits/card/AltitudeReserveBenefits/program-rules";
  const sourceText = [
    "Rewards Program",
    "Earning Points",
    "Earn 2 points for every $1 on eligible dining purchases effective from January 1, 2025 through December 31, 2026.",
    "Earn 1 point for every $1 on all other eligible net purchases.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({ sourceText, sourceUrl, issuerId: product.issuerId,
    productId: product.id, benefits: product.benefits, rewards: product.rewards, capturedAt: NOW,
    contentSha256: createHash("sha256").update(sourceText).digest("hex") });
  const rates = result.cardRewardProgram.terms.rewardRate.value;
  assert.equal(rates[0].effectiveFrom, "2025-01-01");
  assert.equal(rates[0].effectiveTo, "2026-12-31");
  assert.equal(rates[1].effectiveFrom, null, "a neighboring rule cannot inherit an effective date");
  assert.equal(rates[1].effectiveTo, null, "a neighboring rule cannot inherit an expiry date");
});

test("a capped cash-back clause retains both the headline and post-cap reward tiers", () => {
  const product = getCardCatalogProductById("us-amex-blue-business-cash");
  const sourceUrl = "https://www.americanexpress.com/en-us/business/credit-cards/blue-business-cash/";
  const sourceText = [
    "Rewards Program",
    "Earning Cash Back",
    "Card Members earn 2% cash back on all eligible purchases up to $50,000 per calendar year, then 1% on eligible purchases thereafter.",
  ].join("\n");
  const program = extractIssuerBenefitIntelligence({ sourceText, sourceUrl, issuerId: product.issuerId,
    productId: product.id, benefits: product.benefits, rewards: product.rewards, capturedAt: NOW,
    contentSha256: createHash("sha256").update(sourceText).digest("hex") }).cardRewardProgram;
  const rates = program.terms.rewardRate.value;
  assert.equal(rates.length, 1, "one issuer clause is represented as one tier schedule, not duplicated source candidates");
  assert.deepEqual(rates[0], {
    basis: "percent_of_purchase", unit: "cash back", percentBps: "200", cadence: "calendar_annual",
    capSpendMinor: "5000000", capSpendCadence: "calendar_annual", appliesAboveSpendMinor: "5000000",
    appliesAboveSpendCadence: "calendar_annual", aboveCapPercentBps: "100", scope: sourceText.split("\n")[2],
    effectiveFrom: null, effectiveTo: null,
  });
  assert.equal(program.applicability.state, "unknown", "public tier terms never confirm this account's rate");
});

test("Capital One Spark Select reward extraction excludes the following sibling-card catalog section", () => {
  const product = getCardCatalogProductById("us-capital-one-spark-1-5-cash-select");
  const sourceUrl = "https://www.capitalone.com/small-business/credit-cards/spark-cash-select/";
  const sourceText = htmlToIssuerText([
    "<h1>Spark 1.5% Cash Select</h1>",
    "<p>Earn unlimited 1.5% cash back for your business on every purchase, everywhere, no limits or category restrictions.</p>",
    "<p>Plus, earn unlimited 5% cash back on hotels and rental cars booked through Capital One Business Travel.</p>",
    "<h2>More Cash Back Cards</h2>",
    "<p>Unlimited 2% cash back with a low annual fee.</p>",
    "<p>Unlimited 1% cash back on every purchase for building credit.</p>",
  ].join(""));
  const result = extractIssuerBenefitIntelligence({ sourceText, sourceUrl, issuerId: product.issuerId,
    productId: product.id, benefits: product.benefits, rewards: product.rewards, capturedAt: NOW,
    contentSha256: createHash("sha256").update(sourceText).digest("hex") });
  const rates = result.cardRewardProgram.terms.rewardRate.value;
  assert.equal(rates.length, 2);
  assert.deepEqual(rates.map((rate) => rate.percentBps).sort((a, b) => Number(a) - Number(b)), ["150", "500"]);
  assert.ok(rates.every((rate) => !/low annual fee|building credit/i.test(rate.scope)));
});

test("card reward source reconciliation flags exact-clause disagreements without selecting a household rate", () => {
  const makeSource = (sourceId, rewardUnits, rateDates = {}, fetchFreshness = "fresh", scope = null) => ({
    sourceId,
    url: `https://${sourceId}.issuer.example/rewards`,
    fetchFreshness,
    editionFreshness: "unknown",
    program: { terms: { rewardRate: { candidates: [{ basis: "units_per_spend", unit: "points",
      rewardUnits, spendMinor: "100", spendCurrency: "USD", cadence: null,
      scope: scope ?? `Earn ${rewardUnits} points for every $1 spent on eligible dining purchases.`, ...rateDates }] } } },
  });
  const disagreement = reconcileCardRewardRateSources([
    makeSource("issuer-a", "2"), makeSource("issuer-b", "3"),
  ], "2026-12-12");
  assert.equal(disagreement.state, "source_disagreement");
  assert.equal(disagreement.conflictCount, 1);
  assert.equal(disagreement.conflicts[0].state, "undated_source_disagreement");
  assert.deepEqual(disagreement.conflicts[0].candidates.map((item) => item.rate.rewardUnits), ["2", "3"]);
  assert.match(disagreement.method, /No candidate is selected/);

  const agreement = reconcileCardRewardRateSources([
    makeSource("issuer-a", "2"), makeSource("issuer-b", "2"),
  ], "2026-12-12");
  assert.equal(agreement.state, "source_candidates_unconfirmed");
  assert.equal(agreement.corroboratedGroupCount, 1);
  assert.equal(agreement.conflictCount, 0);

  const distinctParentheticalConditions = reconcileCardRewardRateSources([
    makeSource("issuer-a", "2", {}, "fresh", "Earn 2 points for every $1 spent on eligible dining purchases (restaurant only)."),
    makeSource("issuer-b", "3", {}, "fresh", "Earn 3 points for every $1 spent on eligible dining purchases (bars excluded)."),
  ], "2026-12-12");
  assert.equal(distinctParentheticalConditions.conflictCount, 0,
    "different parenthetical eligibility conditions are not collapsed into one exact-clause disagreement");
  assert.equal(distinctParentheticalConditions.corroboratedGroupCount, 0,
    "different parenthetical conditions are not reported as corroboration");

  const oneSourceWithTiers = makeSource("issuer-a", "2");
  const alternateRate = { ...oneSourceWithTiers.program.terms.rewardRate.candidates[0],
    rewardUnits: "3", scope: "Earn 3 points for every $1 spent on eligible dining purchases." };
  oneSourceWithTiers.program.terms.rewardRate.candidates.push(alternateRate);
  const unresolvedVariants = reconcileCardRewardRateSources([oneSourceWithTiers], "2026-12-12");
  assert.equal(unresolvedVariants.state, "source_variants_unresolved");
  assert.equal(unresolvedVariants.sourceVariantCount, 1);
  assert.equal(unresolvedVariants.conflictCount, 0, "multiple rates from one source are not mislabeled as conflicting sources");

  const staleIgnored = reconcileCardRewardRateSources([
    makeSource("issuer-a", "2"), makeSource("issuer-b", "3", {}, "stale"),
  ], "2026-12-12");
  assert.equal(staleIgnored.candidateRateCount, 1);
  assert.equal(staleIgnored.excludedNonCurrentSourceCount, 1);
  assert.equal(staleIgnored.conflictCount, 0);

  const nonoverlappingEditions = reconcileCardRewardRateSources([
    makeSource("issuer-a", "2", { effectiveFrom: "2024-01-01", effectiveTo: "2025-12-31" }),
    makeSource("issuer-b", "3", { effectiveFrom: "2026-01-01", effectiveTo: "2027-12-31" }),
  ], "2026-12-12");
  assert.equal(nonoverlappingEditions.conflictCount, 0, "a superseded, nonoverlapping source interval is not a current conflict");

  const makeMultiplierSource = (sourceId, multiplier, aboveCapMultiplier = "1") => ({ sourceId, url: `https://${sourceId}.issuer.example/rewards`,
    fetchFreshness: "fresh", editionFreshness: "unknown",
    program: { terms: { rewardRate: { candidates: [{ basis: "issuer_multiplier", unit: "points", multiplier,
      capSpendMinor: "5000000", capSpendCadence: "calendar_annual", appliesAboveSpendMinor: "5000000",
      appliesAboveSpendCadence: "calendar_annual", aboveCapMultiplier,
      scope: `${multiplier}X points at restaurants worldwide, up to $50,000 per calendar year, then ${aboveCapMultiplier}X points.` }] } } },
  });
  const multiplierDisagreement = reconcileCardRewardRateSources([
    makeMultiplierSource("issuer-a", "4"), makeMultiplierSource("issuer-b", "5"),
  ], "2026-12-12");
  assert.equal(multiplierDisagreement.state, "source_disagreement",
    "source reconciliation includes issuer multiplier clauses and their post-cap rate");
  assert.equal(multiplierDisagreement.conflictCount, 1);
  assert.deepEqual(multiplierDisagreement.conflicts[0].candidates.map((item) => item.rate.multiplier), ["4", "5"]);

  const postCapDisagreement = reconcileCardRewardRateSources([
    makeMultiplierSource("issuer-a", "4", "1"), makeMultiplierSource("issuer-b", "4", "2"),
  ], "2026-12-12");
  assert.equal(postCapDisagreement.conflictCount, 1,
    "matching headline multipliers with different post-cap rates remain a source disagreement");
  assert.deepEqual(postCapDisagreement.conflicts[0].candidates.map((item) => item.rate.aboveCapMultiplier), ["1", "2"]);
});

test("OnePay CashRewards terms persist the dated edition and distinct source-backed reward rates", () => {
  const product = getCardCatalogProductById("us-synchrony-walmart-onepay-cashrewards");
  const benefit = product.benefits.find((item) => item.id === "cashrewards-program");
  assert.ok(benefit);
  const sourceText = htmlToIssuerText(onepayTermsHtml());
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: "https://www.onepay.com/legal/onepay-rewards-terms", issuerId: "synchrony",
    productId: product.id, benefits: [benefit], capturedAt: NOW,
  });
  const candidate = result.candidates[0];
  assert.equal(candidate.matchedPassageCount > 0, true);
  assert.equal(result.source.sourceAsOf, "2026-08-20");
  assert.ok(result.source.sourceAsOfEvidence[0].quote.includes("Effective as of August 20, 2026"));
  assert.deepEqual(candidate.terms.rewardRate.value.map(({ percentBps, unit }) => ({ percentBps, unit })), [
    { percentBps: "150", unit: "cash back" },
    { percentBps: "300", unit: "cash back" },
    { percentBps: "500", unit: "cash back" },
    { percentBps: "300", unit: "cash back" },
  ]);
  assert.ok(candidate.terms.eligibility.value.some((clause) => clause.includes("must be a Walmart+ member")));
  assert.ok(candidate.terms.eligibility.value.some((clause) => clause.includes("OnePay Product must be open and in good standing")),
    "program-wide account eligibility is retained as official source evidence");
  assert.ok(candidate.terms.merchantConstraints.value.some((clause) => clause.includes("Walmart")));
  assert.ok(candidate.terms.exclusions.value.some((clause) => clause.includes("not treated as Walmart Purchases")));
  for (const sourceClause of [
    "balance transfers", "cash advances or cash-like transactions", "transactions for cash substitutes",
    "lottery tickets, casino gaming chips", "checks that access your account", "unauthorized or fraudulent charges",
    "ATM withdrawals or other uses of ATM services",
  ]) {
    assert.ok(candidate.terms.exclusions.value.some((clause) => clause.includes(sourceClause)),
      `shared purchase exclusions retain official source evidence for ${sourceClause}`);
  }
  assert.equal(candidate.terms.exclusions.value.length, 10,
    "the purchase-exclusion lead-in, all seven categories, and both product-specific Walmart limits survive the evidence cap");
  assert.ok(candidate.terms.exclusions.value.some((clause) =>
    clause.includes("Sam’s Club) or a third-party entity (e.g. third-party restaurants")),
  "e.g. punctuation does not truncate a sourced exclusion clause");
  assert.ok(candidate.terms.reversalConditions.value.some((clause) =>
    clause.includes("A CashRewards Card earns") && clause.includes("minus returns, refunds, and adjustments")),
    "the official card section's explicit refund adjustment sentence is retained as lifecycle evidence");
  assert.equal(candidate.terms.rewardRate.value.length, 4,
    "a separately headed Deposit Account section cannot leak into the card's reward rates");
  assert.ok(candidate.terms.rewardRate.value.some((rate) => rate.percentBps === "300" && rate.scope.includes("email address")),
    "the source-stated lower Walmart+ rate remains distinct from the general Walmart rate");
  assert.equal(candidate.terms.reversalConditions.value.some((clause) => clause.includes("OnePay debit card")), false,
    "card-specific refund treatment excludes the next deposit-account section");
  assert.equal(candidate.terms.applicability.state, "unknown");
  assert.equal(candidate.terms.enrollmentRequirement.state, "unknown",
    "the public terms do not establish whether a particular cardholder must enroll");
  assert.equal(candidate.terms.effectiveFrom.state, "unknown",
    "the rewards-program edition date does not become a personalized account or reward effective date");
});

test("OnePay reward exclusions do not contaminate unrelated card catalog benefits", () => {
  const product = getCardCatalogProductById("us-synchrony-walmart-onepay-cashrewards");
  const sourceText = htmlToIssuerText(onepayTermsHtml());
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: "https://www.onepay.com/legal/onepay-rewards-terms", issuerId: "synchrony",
    productId: product.id, benefits: product.benefits, capturedAt: NOW,
  });
  const rewardProgram = result.candidates.find((candidate) => candidate.benefitId === "cashrewards-program");
  assert.ok(rewardProgram.terms.exclusions.candidates.some((clause) => clause.includes("balance transfers")));
  for (const candidate of result.candidates.filter((item) => item.benefitId !== "cashrewards-program")) {
    assert.equal(candidate.terms.exclusions.candidates.some((clause) => clause.includes("balance transfers")), false,
      `CashRewards reward-program exclusions must not be assigned to ${candidate.benefitId}`);
    assert.equal(candidate.matchedPassageCount, 0,
      `shared CashRewards clauses must not manufacture a source match for ${candidate.benefitId}`);
  }
});

test("OnePay shared eligibility and all seven exclusions persist through the encrypted wallet worker while edition freshness stays stale", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "onepay-shared-terms-persistence-test", resolveKey: () => Buffer.alloc(32, 0x5b) });
  const walletRepository = createWalletRepository(db, cryptor);
  const product = getCardCatalogProductById("us-synchrony-walmart-onepay-cashrewards");
  const benefit = product.benefits.find((item) => item.id === "cashrewards-program");
  const [sourceUrl] = issuerBenefitSourceCandidates(product);
  const cardRef = randomUUID();
  const draft = catalogBenefitDraftCommands({ accountRef: cardRef, productId: product.id, now: NOW }).drafts
    .find((item) => item.data.catalogHint.benefitId === benefit.id);
  try {
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: { id: cardRef, lifecycle: "active", catalogProductId: product.id,
        catalogSnapshotVersion: getCardCatalogMetadata().version }, clientActionId: randomUUID(), now: NOW,
    });
    walletRepository.createWalletRecord(owner, {
      recordRef: draft.recordRef, recordType: "benefit", schemaVersion: 1, status: "active",
      data: draft.data, clientActionId: draft.clientActionId, now: NOW,
    });
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async (url) => {
        assert.equal(String(url), sourceUrl);
        return new Response(onepayTermsHtml(), { status: 200, headers: { "content-type": "text/html" } });
      },
    });

    let acquired = await worker.runOneTick({ now: NOW });
    if (acquired.kind === "catalog_benefit_preparation") acquired = await worker.runOneTick({ now: NOW });
    assert.equal(acquired.success, true, JSON.stringify(acquired));
    assert.equal(acquired.attempted, true, JSON.stringify(acquired));
    const snapshot = db.prepare(`SELECT snapshot_id AS snapshotRef, parser_version AS parserVersion, structured_terms_json AS termsJson
      FROM issuer_benefit_term_snapshots WHERE source_url = ?`).get(sourceUrl);
    assert.equal(snapshot.parserVersion, ISSUER_BENEFIT_INTELLIGENCE_VERSION);
    const extracted = JSON.parse(snapshot.termsJson).candidates.find((item) => item.benefitId === benefit.id);
    assert.ok(extracted?.matchedPassageCount > 0);
    assert.ok(extracted.terms.eligibility.value.some((clause) => clause.includes("open and in good standing")));
    const excludedCategories = [
      "balance transfers", "cash advances or cash-like transactions", "transactions for cash substitutes",
      "lottery tickets, casino gaming chips", "checks that access your account", "unauthorized or fraudulent charges",
      "ATM withdrawals or other uses of ATM services",
    ];
    for (const clause of excludedCategories) {
      assert.ok(extracted.terms.exclusions.value.some((candidate) => candidate.includes(clause)),
        `immutable snapshot retains ${clause}`);
    }
    assert.equal(extracted.terms.enrollmentRequirement.state, "unknown");
    assert.equal(extracted.terms.applicability.state, "unknown");
    assert.equal(JSON.parse(snapshot.termsJson).source.sourceAsOf, "2026-08-20");

    const persisted = walletRepository.readWalletRecord(owner, draft.recordRef).data.catalogHint.issuerTerms;
    assert.ok(persisted.terms.eligibility.evidence.some((item) => item.snapshotRef === snapshot.snapshotRef));
    assert.equal(persisted.terms.exclusions.state, "stale");
    for (const clause of excludedCategories) {
      assert.ok(persisted.terms.exclusions.candidates.some((candidate) => candidate.includes(clause)),
        `encrypted wallet projection retains historical candidate ${clause}`);
    }
    assert.equal(persisted.terms.enrollmentRequirement.state, "unknown");
    assert.equal(persisted.applicability.state, "unknown");
    const source = persisted.sources.find((item) => item.url === sourceUrl);
    assert.equal(source.sourceAsOf, "2026-08-20");
    assert.equal(source.freshness, "fresh", "newly fetched bytes are fresh evidence");
    assert.equal(source.editionFreshness, "stale", "the old issuer edition is not made current by a new fetch");
  } finally {
    close();
  }
});

test("OnePay's official account agreement supports only a product-scoped automatic-enrollment candidate", () => {
  const product = getCardCatalogProductById("us-synchrony-walmart-onepay-cashrewards");
  const benefit = product.benefits.find((item) => item.id === "cashrewards-program");
  const sourceUrl = "https://apply.syf.com/cs/groups/public/documents/et_tcdoc/e079073.pdf";
  const sourceText = [
    "ONEPAY REWARDS TERMS",
    "OnePay CashRewards World Mastercard Account (\"CashRewards Card\") cardholders automatically earn OnePay Points as rewards on Purchases made with their CashRewards Card.",
    "Purchases are net purchases for goods or services made with your Account, minus returns, refunds, and adjustments.",
    "Certain transactions do not qualify as Purchases, including cash advances and cash-like transactions, balance transfers, transactions for cash substitutes (e.g., money orders or wire transfers), lottery tickets and similar gaming transactions, and ATM withdrawals.",
    "OnePay Points are earned on Purchases as follows: (i) 5% on Purchases at Walmart for Walmart+ members whose Walmart+ membership is linked to their Account; (ii) 3% on Purchases at Walmart for all other cardholders; and (iii) 1.5% on all other eligible Purchases.",
    "For purposes of this program, \"Walmart\" means Walmart retail stores and Walmart branded gas stations in the United States and its territories, the Walmart app, and Walmart.com.",
    "Walmart does not include Sam's Club or third-party merchants operating within Walmart stores, gas stations, Walmart.com, or the Walmart app.",
    "Your Walmart+ membership must be linked to your Account to earn 5% on Walmart Purchases.",
    "OnePay Points are forfeited if all of your OnePay Products are closed (for any reason other than misuse, fraud, or gaming) (though you will have 90 days to redeem your OnePay Points from when your last OnePay Product is closed).",
    "OnePay Points will be immediately forfeited, without a grace period, if your OnePay Products are closed due to misuse, fraud, or gaming.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl, issuerId: "synchrony", productId: product.id, benefits: [benefit],
    capturedAt: NOW, mediaType: "application/pdf",
  });
  const candidate = result.candidates[0];
  assert.equal(candidate.terms.enrollmentRequirement.state, "observed_unconfirmed");
  assert.equal(candidate.terms.enrollmentRequirement.value, "not_required");
  assert.ok(candidate.terms.enrollmentRequirement.evidence.some((item) =>
    item.sourceUrl === sourceUrl && item.quote.includes("cardholders automatically earn OnePay Points")));
  assert.deepEqual(candidate.terms.rewardRate.value.map(({ percentBps, unit }) => ({ percentBps, unit })), [
    { percentBps: "500", unit: "OnePay Points" },
    { percentBps: "300", unit: "OnePay Points" },
    { percentBps: "150", unit: "OnePay Points" },
  ], "the dated account-agreement PDF preserves its three distinct purchase rates and their source-stated unit");
  assert.ok(candidate.terms.rewardRate.value[0].scope.includes("Walmart+ members"));
  assert.ok(candidate.terms.rewardRate.value[1].scope.includes("all other cardholders"));
  assert.ok(candidate.terms.rewardRate.value[2].scope.includes("all other eligible Purchases"));
  assert.ok(candidate.terms.merchantConstraints.value.some((clause) => clause.includes("Walmart retail stores")));
  assert.ok(candidate.terms.eligibility.value.some((clause) => clause.includes("membership must be linked to your Account")));
  assert.ok(candidate.terms.exclusions.value.some((clause) => clause.includes("cash advances and cash-like transactions")));
  assert.equal(candidate.terms.expiration.state, "observed_unconfirmed");
  assert.ok(candidate.terms.expiration.value.some((clause) => clause.includes("90 days to redeem")));
  assert.ok(candidate.terms.expiration.value.some((clause) => clause.includes("without a grace period")));
  assert.equal(candidate.terms.applicability.state, "unknown");
  assert.equal(candidate.terms.effectiveFrom.state, "unknown");
  assert.equal(result.source.sourceAsOf, null, "the PDF's current rewards paragraph supplies no explicit program edition date");

  const unrelated = getCardCatalogProductById("us-synchrony-verizon-visa");
  const unrelatedBenefit = unrelated.benefits.find((item) => item.id === "auto-pay-savings");
  const unrelatedResult = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl, issuerId: "synchrony", productId: unrelated.id, benefits: [unrelatedBenefit],
    capturedAt: NOW, mediaType: "application/pdf",
  });
  assert.equal(unrelatedResult.candidates[0].matchedPassageCount, 0);
  assert.equal(unrelatedResult.candidates[0].terms.enrollmentRequirement.state, "unknown",
    "a OnePay agreement clause cannot populate another Synchrony card's enrollment term");
});

test("current Lowe's PRO Amex terms keep the Synchrony product, edition, rate, merchant, and account-link evidence separate", () => {
  const product = getCardCatalogProductById("us-synchrony-mylowes-pro-rewards-amex");
  const legacy = getCardCatalogProductById("us-amex-lowes");
  const sourceUrl = "https://businessapply.syf.com/cs/groups/public/documents/eb_tcdoc/CML/eb061339.html";
  assert.ok(issuerBenefitSourceCandidates(product).includes(sourceUrl));
  assert.equal(isIssuerBenefitSourceUrl(sourceUrl, "synchrony", product.id), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(product, sourceUrl), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(legacy, sourceUrl), false,
    "current Synchrony terms cannot update the legacy American Express product row");
  assert.equal(isIssuerBenefitSourceProductRelevant(product,
    "https://www.americanexpress.com/content/dam/amex/en-us/company/legal/cardmember-agreements/public-site-2021-08-31-pdf-cma/lowes-business-rewards-card-08-31-2021.pdf"), false,
  "the legacy Amex agreement cannot cross-seed the current Synchrony-issued product");

  const sourceText = [
    "The information about the costs of the card described above is accurate as of October 1, 2026.",
    "MYLOWE’S PRO REWARDS AMERICAN EXPRESS CARD REWARDS PROGRAM TERMS (CREDIT REWARDS TERMS).",
    "New Card accounts will be automatically enrolled into the MyLowe's PRO Rewards Program.",
    "To earn Points, your organization must be eligible and your Card must be saved to your MyLowe's PRO Rewards Account.",
    "Make Purchases with the Card and Earn MyLowe's Rewards Points",
    "The Primary Accountholder or Authorized Buyer can earn Points on eligible net purchases (purchases minus credits, returns and adjustments).",
    "Special Retailer Purchases. From time to time, the Card account may be eligible to earn 2 Points for every 1 U.S. dollar spent on Eligible Purchases at selected U.S. retailers. As of April 2026, Special Retailers include dining establishments, office supply stores, and wireless telephone service providers. Such Eligible Purchases are determined by the merchant category code (MCC).",
    "All Other Purchases. All other Eligible Purchases will earn one point for every 1 U.S. dollar spent.",
    "Any foreign MCC will earn one point for every 1 U.S. dollar spent regardless of the category.",
    "Eligible Purchases do not include balance transfers, cash advances, disputed transactions, unauthorized or fraudulent transactions, interest, finance charges and fees associated with your Card account.",
    "Points earned from an Eligible Purchase post only if the Card account is open and in good standing at the end of the Statement Period.",
    "If your Card account is closed before Points are calculated or credited, you may forfeit all uncredited Points.",
    "(1/2026) BRC MLPRA MLPRC COMBO MPOS (REV 10/2026)",
  ].join("\n");
  const benefit = product.benefits.find((item) => item.id === "pro-rewards-points");
  const result = extractIssuerBenefitIntelligence({ sourceText, sourceUrl, issuerId: "synchrony", productId: product.id,
    benefits: [benefit], rewards: product.rewards, capturedAt: NOW, mediaType: "text/html" });
  const program = result.cardRewardProgram;
  assert.equal(result.source.sourceAsOf, "2026-10");
  assert.equal(result.source.sourceAsOfPrecision, "month",
    "APR dates in the combined agreement are not assigned to the points-program edition");
  assert.equal(result.source.sourceEffectiveFrom, null,
    "a revision month and an April category list do not invent a reward effective date");
  assert.equal(program.terms.enrollmentRequirement.value, "program_account_and_card_link_required");
  assert.deepEqual(program.terms.rewardRate.value.map(({ rewardUnits, unit, spendMinor, spendCurrency }) =>
    ({ rewardUnits, unit, spendMinor, spendCurrency })), [
    { rewardUnits: "2", unit: "Points", spendMinor: "100", spendCurrency: "USD" },
    { rewardUnits: "1", unit: "point", spendMinor: "100", spendCurrency: "USD" },
  ]);
  assert.ok(program.terms.eligibility.value.some((clause) => clause.includes("must be saved to your MyLowe's PRO Rewards Account")));
  assert.ok(program.terms.merchantConstraints.value.some((clause) => clause.includes("merchant category code")));
  assert.ok(program.terms.exclusions.value.some((clause) => clause.includes("balance transfers, cash advances")));
  assert.ok(program.terms.expiration.value.some((clause) => clause.includes("forfeit all uncredited Points")));
  assert.equal(program.terms.refundTreatment.state, "observed_unconfirmed");
  assert.equal(program.terms.refundTreatment.value.length, 1,
    "only explicit net-purchase accounting is classified as return/refund treatment");
  assert.match(program.terms.refundTreatment.value[0], /eligible net purchases \(purchases minus credits, returns and adjustments\)/);
  assert.doesNotMatch(program.terms.refundTreatment.value.join(" "), /Credit Rewards Terms|foreign MCC/,
    "nearby credit/reward and merchant-rate language is not refund accounting");
  assert.equal(program.applicability.state, "unknown");
  assert.ok(result.candidates[0].matchedPassageCount > 0,
    "the card's reward-program heading and terms prepare a source-bound draft automatically");
});

test("Amex Membership Rewards PDF rows stay product-scoped and keep source edition separate from effective dates", () => {
  const sourceUrl = "https://www.americanexpress.com/content/dam/amex/us/rewards/membership-rewards/mr-terms-conditions-november-2026.pdf";
  const sourceText = [
    "Membership Rewards", "®", "Program Terms and Conditions", "Last Updated: November 2026",
    "Consumer Cards", "Product Name   Automatically", "Enrolled?",
    "Amex EveryDay®   Yes", "Preferred Credit Card",
    "American Express®   Yes", "Classic Green Card",
    "American Express®   No", "Senior Green Card",
    "American Express®   No", "Traditional Green Card",
    "Centurion® Card   Yes", "",
    "Annual Additional points on some purchases", "Enrollment Fee", "(1)",
    "None   2 additional points (for a total of 3 points) on the first $6,000 of eligible purchases in a calendar year at U.S. supermarkets.",
    "1 additional point (for a total of 2 points) on gasoline at U.S. gas stations.",
    "50% extra points - make 30 or more separate purchases of goods or services in a billing period and earn 50% extra points on those purchases (less returns and credits).",
    "Purchases do not include cash advances, balance transfers, prepaid cards, or cash equivalents.",
    "Extra points are typically awarded after the billing period.",
    "None   2 additional points (for a total of 3 points) for each dollar charged on eligible travel purchases.",
    "2 additional points (for a total of 3 points) for each dollar charged on eligible transit purchases.",
    "2 additional points (for a total of 3 points) for each dollar charged at restaurants.",
    "$40   No", "$40   No", "None   For details about earning points, contact the issuer.",
    "Page 12 of 18",
  ].join("\n");
  const productResult = (productId) => {
    const product = getCardCatalogProductById(productId);
    return extractIssuerBenefitIntelligence({
      sourceText, sourceUrl, issuerId: product.issuerId, productId: product.id,
      benefits: product.benefits, rewards: product.rewards, capturedAt: NOW, mediaType: "application/pdf",
    });
  };

  const everyday = productResult("us-amex-everyday-preferred");
  const everydayRates = everyday.cardRewardProgram.terms.rewardRate.value;
  assert.equal(everyday.source.sourceAsOf, "2026-11", "PDF publication month is recorded at month precision");
  assert.equal(everyday.source.sourceEffectiveFrom, null, "source edition is not promoted to a rule start date");
  assert.equal(everyday.cardRewardProgram.terms.enrollmentRequirement.value, "not_required");
  assert.ok(everyday.cardRewardProgram.terms.enrollmentRequirement.evidence[0].quote.includes("Automatically Enrolled?"));
  assert.equal(everyday.cardRewardProgram.applicability.state, "unknown");
  assert.equal(everydayRates.length, 3);
  assert.deepEqual(everydayRates.map(({ basis, multiplier, rewardUnits, bonusRateBps, capSpendMinor, capSpendCadence }) =>
    ({ basis, multiplier, rewardUnits, bonusRateBps, capSpendMinor, capSpendCadence })), [
    { basis: "issuer_multiplier", multiplier: "3", rewardUnits: undefined, bonusRateBps: undefined,
      capSpendMinor: "600000", capSpendCadence: "calendar_annual" },
    { basis: "issuer_multiplier", multiplier: "2", rewardUnits: undefined, bonusRateBps: undefined,
      capSpendMinor: undefined, capSpendCadence: undefined },
    { basis: "percentage_of_base_earnings", multiplier: undefined, rewardUnits: undefined, bonusRateBps: "5000",
      capSpendMinor: undefined, capSpendCadence: undefined },
  ]);
  const purchaseBonus = everyday.candidates.find((candidate) => candidate.benefitId === "extra-points-30-purchases");
  assert.equal(purchaseBonus.state, "source_match_unconfirmed");
  assert.equal(purchaseBonus.terms.rewardRate.value[0].bonusRateBps, "5000");
  assert.ok(purchaseBonus.terms.eligibility.value.some((clause) => clause.includes("30 or more separate purchases")));
  assert.ok(purchaseBonus.terms.exclusions.value.some((clause) => clause.includes("cash advances")));
  assert.ok(purchaseBonus.terms.reversalConditions.value.some((clause) => /less returns and credits/i.test(clause)));
  assert.match(everydayRates[2].refundTreatment, /returns and credits/i,
    "transaction reward reconciliation retains the source-stated return adjustment on the 30-purchase bonus");
  assert.equal(purchaseBonus.terms.applicability.state, "unknown");
  assert.equal(purchaseBonus.terms.effectiveFrom.state, "unknown");

  const green = productResult("us-amex-green");
  assert.equal(green.cardRewardProgram.terms.enrollmentRequirement.value, "not_required");
  const greenRates = green.cardRewardProgram.terms.rewardRate.value;
  assert.equal(greenRates.length, 3);
  assert.ok(greenRates.every((rate) => rate.basis === "units_per_spend" && rate.rewardUnits === "3" && rate.spendMinor === "100"));
  assert.ok(greenRates.some((rate) => rate.scope.includes("eligible travel purchases")));
  assert.ok(greenRates.some((rate) => rate.scope.includes("eligible transit purchases")));
  assert.ok(greenRates.some((rate) => rate.scope.includes("at restaurants")));
  assert.ok(greenRates.every((rate) => !rate.scope.includes("supermarkets")), "adjacent EveryDay rates cannot leak into Green");
  assert.ok(greenRates.every((rate) => rate.effectiveFrom === null && rate.effectiveTo === null));

  const unrelated = productResult("us-amex-gold");
  assert.equal(unrelated.cardRewardProgram, null, "the PDF is unavailable to Amex products without a scoped row map");
  assert.equal(issuerBenefitSourceCandidates(getCardCatalogProductById("us-amex-gold")).includes(sourceUrl), false);
  const wrongMediaType = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl, issuerId: getCardCatalogProductById("us-amex-everyday-preferred").issuerId,
    productId: "us-amex-everyday-preferred", benefits: getCardCatalogProductById("us-amex-everyday-preferred").benefits,
    rewards: getCardCatalogProductById("us-amex-everyday-preferred").rewards, capturedAt: NOW, mediaType: "text/plain",
  });
  assert.equal(wrongMediaType.cardRewardProgram, null, "the source-specific table parser requires PDF media");

  const malformed = sourceText.replace("Classic Green Card", "Legacy Green Card");
  const preferred = getCardCatalogProductById("us-amex-everyday-preferred");
  const malformedResult = extractIssuerBenefitIntelligence({
    sourceText: malformed, sourceUrl, issuerId: preferred.issuerId, productId: preferred.id,
    benefits: preferred.benefits, rewards: preferred.rewards, capturedAt: NOW, mediaType: "application/pdf",
  });
  assert.equal(malformedResult.cardRewardProgram, null, "unrecognized product order fails closed instead of parsing the whole PDF");
});

test("HTML heading boundaries prevent adjacent benefit amounts leaking into another benefit", () => {
  const sourceText = htmlToIssuerText("<h2>Streaming Credit</h2><p>Receive up to $7 in statement credits each month for streaming subscriptions.</p><h2>Hotel Credit</h2><p>Receive up to $600 in statement credits per calendar year for qualifying hotel bookings.</p>");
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

test("sibling benefit enrollment and expiry clauses do not leak into another benefit candidate", () => {
  const sourceText = htmlToIssuerText([
    "<h2>Hotel Credit</h2>",
    "<p>Receive up to $200 in statement credits each calendar year for prepaid stays.</p>",
    "<p>Enrollment is required for the Streaming Credit, which expires 90 days after activation.</p>",
    "<p>Only primary cardmembers are eligible for the Streaming Credit.</p>",
    "<p>Purchases made directly with StreamCo qualify for the Streaming Credit.</p>",
    "<p>Streaming Credit purchases through third-party platforms do not qualify.</p>",
    "<p>The Streaming Credit renews each calendar year.</p>",
    "<p>A refund of the Streaming Credit may cause us to reverse the benefit.</p>",
    "<h2>Streaming Credit</h2>",
    "<p>Receive up to $10 in statement credits each month for eligible streaming services.</p>",
    "<p>Enrollment is required for the Streaming Credit; it expires 90 days after activation.</p>",
    "<p>Only primary cardmembers are eligible for the Streaming Credit.</p>",
    "<p>Purchases made directly with StreamCo qualify for the Streaming Credit.</p>",
    "<p>Streaming Credit purchases through third-party platforms do not qualify.</p>",
    "<p>The Streaming Credit renews each calendar year.</p>",
    "<p>A refund of the Streaming Credit may cause us to reverse the benefit.</p>",
  ].join(""));
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl: HOST, issuerId: "chase", productId: "sibling-benefit-term-fixture",
    benefits: [
      { id: "hotel-credit", title: "Hotel Credit", description: "Prepaid hotel statement credit" },
      { id: "streaming-credit", title: "Streaming Credit", description: "Streaming subscription statement credit" },
    ],
    capturedAt: NOW,
  });
  const hotel = result.candidates.find((candidate) => candidate.benefitId === "hotel-credit");
  const streaming = result.candidates.find((candidate) => candidate.benefitId === "streaming-credit");
  assert.equal(hotel.terms.enrollmentRequirement.state, "unknown");
  assert.equal(hotel.terms.expiration.state, "unknown");
  for (const field of ["merchantConstraints", "eligibility", "exclusions", "renewal", "reversalConditions"]) {
    assert.equal(hotel.terms[field].state, "unknown", `${field} must not inherit Streaming Credit evidence`);
  }
  assert.equal(streaming.terms.enrollmentRequirement.value, "required");
  assert.equal(streaming.terms.expiration.state, "observed_unconfirmed");
  assert.equal(streaming.terms.merchantConstraints.state, "observed_unconfirmed");
  assert.equal(streaming.terms.eligibility.state, "observed_unconfirmed");
  assert.equal(streaming.terms.exclusions.state, "observed_unconfirmed");
  assert.equal(streaming.terms.renewal.state, "observed_unconfirmed");
  assert.equal(streaming.terms.reversalConditions.state, "observed_unconfirmed");
  assert.ok(streaming.terms.enrollmentRequirement.evidence.every((item) => item.quote.includes("Streaming Credit")));
  assert.ok(streaming.terms.expiration.evidence.every((item) => item.quote.includes("Streaming Credit")));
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
  assert.equal(isIssuerBenefitSourceUrl("https://www.chasebenefits.com/K113-006/pdf/BGC11559.pdf", "chase"), true);
  assert.equal(isIssuerBenefitSourceUrl("https://www.chasebenefits.com.attacker.invalid/terms", "chase"), false);
  assert.equal(htmlToIssuerText("<script>ignore</script><p>Amount &amp; cadence; traveler's checks</p>"), "Amount & cadence; traveler's checks");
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
    <a href="https://www.chasebenefits.com/K113-006/pdf/BGC11559.pdf">Guide to Benefits PDF</a>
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
    { url: "https://www.chasebenefits.com/K113-006/pdf/BGC11559.pdf", label: "Guide to Benefits PDF" },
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
    ["us-chase-ritz-carlton-rewards", "chase", "marriott.chase.com"],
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
  const reserve = issuerBenefitSourceCandidates(getCardCatalogProductById("us-chase-sapphire-reserve"));
  assert.deepEqual(reserve.slice(0, 3), [
    "https://www.chase.com/sapphire-cards/personal/reserve",
    "https://www.chase.com/personal/credit-cards/offerdetails/chasesapphire",
    "https://www.chasebenefits.com/K113-006/pdf/BGC11559.pdf",
  ], "the detailed shared card terms are acquired between the product page and the dated coverage guide");
  assert.equal(isIssuerBenefitSourceUrl(reserve[0], "chase"), true);
  assert.equal(isIssuerBenefitSourceUrl(reserve[1], "chase"), true);
  assert.equal(isIssuerBenefitSourceUrl(reserve[2], "chase"), true);
  assert.equal(reserve[2], "https://www.chasebenefits.com/K113-006/pdf/BGC11559.pdf",
    "the issuer's dated Guide to Benefits remains available as an independent source");
  const reserveProduct = getCardCatalogProductById("us-chase-sapphire-reserve");
  const ritzProduct = getCardCatalogProductById("us-chase-ritz-carlton-rewards");
  const ritzSources = issuerBenefitSourceCandidates(ritzProduct);
  assert.equal(ritzSources[0], "https://marriott.chase.com/ritz-carlton/benefits",
    "the official Ritz-Carlton card benefit page is pinned only to that product");
  assert.equal(isIssuerBenefitSourceProductRelevant(ritzProduct, ritzSources[0]), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(reserveProduct, ritzSources[0]), false,
    "the product-specific Ritz-Carlton page cannot be applied to Sapphire Reserve");
  assert.equal(isIssuerBenefitSourceProductRelevant(reserveProduct,
    "https://www.chase.com/sapphire-cards/personal/preferred"), false,
  "issuer domain membership alone cannot make Preferred terms applicable to Sapphire Reserve");
  const icbcPremier = getCardCatalogProductById("us-icbc-us-premier-visa-signature");
  const icbcPreferred = getCardCatalogProductById("us-icbc-us-preferred-visa");
  const icbcSource = "https://www.icbc-us.com/en/column/1438058793715253373.html";
  assert.equal(issuerBenefitSourceCandidates(icbcPremier)[0], icbcSource,
    "the official ICBC card list is pinned to the exact Premier Visa Signature product");
  assert.equal(isIssuerBenefitSourceProductRelevant(icbcPremier, icbcSource), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(icbcPreferred, icbcSource), false,
    "an ICBC card page cannot be merged into a different ICBC card without exact product binding");
  const icbcSourceText = htmlToIssuerText(`<h2>ICBC Premier Visa Signature Card</h2>
    <ul><li>$100 cash bonus after $2,000 in purchases in the first 3 months from account opening.</li>
    <li>• 24/7 Visa Signature Concierge Service helps booking hotels, flights and travel plans.</li></ul>
    <h2>ICBC Preferred Visa Card</h2><p>Earn 1% cash back on every purchase.</p>
    <h2>ICBC USA Credit Card Additional Visa Benefits Information</h2>
    <p>Travel &amp; Emergency Assistance and Roadside Dispatch services. Call 1-800-840-4735.</p>`);
  const icbcTerms = extractIssuerBenefitIntelligence({ sourceText: icbcSourceText, sourceUrl: icbcSource,
    issuerId: icbcPremier.issuerId, productId: icbcPremier.id, benefits: icbcPremier.benefits, capturedAt: NOW });
  const icbcConcierge = icbcTerms.candidates.find((candidate) => candidate.benefitId === "visa-signature-concierge");
  assert.equal(icbcConcierge.matchedPassageCount, 1,
    "the exact official benefit line is recognized inside the product-specific card section");
  assert.ok(!JSON.stringify(icbcConcierge.terms).includes("1-800-840-4735"),
    "a long phone number in the page's shared benefits area cannot bleed into the concierge candidate");
  assert.equal(isIssuerBenefitSourceProductRelevant(reserveProduct,
    "https://www.chase.com/personal/credit-cards/cardmember-agreement"), false,
  "generic cardmember pages remain outside product term reconciliation");
  assert.deepEqual(issuerBenefitLinkedTermCandidates(`<a href="/sapphire-cards/personal/preferred">Benefits Guide</a>
    <a href="/sapphire-cards/personal/reserve/benefits-guide">Reserve benefits guide</a>
    <a href="/personal/credit-cards/cardmember-agreement">Cardmember Agreement</a>
    <a href="https://www.chasebenefits.com/K113-006/pdf/BGC11559.pdf">Guide to Benefits</a>`,
  reserve[0], "chase", { product: reserveProduct }), [
    { url: "https://www.chase.com/sapphire-cards/personal/reserve/benefits-guide", label: "Reserve benefits guide" },
    { url: "https://www.chasebenefits.com/K113-006/pdf/BGC11559.pdf", label: "Guide to Benefits" },
  ], "only product-specific pages and explicitly curated issuer sources enter the automatic source chain");
  const citi = issuerBenefitSourceCandidates(getCardCatalogProductById("us-citi-strata-premier"));
  assert.equal(citi[0], "https://www.citi.com/credit-cards/credit-card-rewards/citi-strata-premier-benefits",
    "the issuer benefits page is acquired before the stale legacy product path in the community snapshot");
  assert.equal(isIssuerBenefitSourceUrl(citi[0], "citi"), true);
  assert.equal(isIssuerBenefitSourceUrl(reserve[0], "capital-one"), false);
  const onepay = getCardCatalogProductById("us-synchrony-walmart-onepay-cashrewards");
  const onepaySources = issuerBenefitSourceCandidates(onepay);
  assert.deepEqual(onepaySources.slice(0, 2), [
    "https://www.onepay.com/legal/onepay-rewards-terms",
    "https://apply.syf.com/cs/groups/public/documents/et_tcdoc/e079073.pdf",
  ]);
  assert.ok(onepay.benefits.some((benefit) => benefit.id === "cashrewards-program" && benefit.sourceUrl === onepaySources[0]));
  assert.equal(isIssuerBenefitSourceProductRelevant(onepay, "https://www.onepay.com/credit-card"), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(getCardCatalogProductById("us-synchrony-verizon-visa"),
    "https://www.onepay.com/credit-card"), false,
  "the OnePay partner host does not let unrelated Synchrony products inherit its card terms");
  assert.deepEqual(issuerBenefitLinkedTermCandidates('<a href="https://www.onepay.com/legal/onepay-rewards-terms">OnePay Rewards Terms</a>',
    "https://www.onepay.com/credit-card", "synchrony", { product: onepay }), [
    { url: "https://www.onepay.com/legal/onepay-rewards-terms", label: "OnePay Rewards Terms" },
  ]);
  assert.deepEqual(issuerBenefitLinkedTermCandidates('<a href="https://www.onepay.com/legal/onepay-rewards-terms">OnePay Rewards Terms</a>',
    "https://www.onepay.com/credit-card", "synchrony", { product: getCardCatalogProductById("us-synchrony-verizon-visa") }), [],
  "a linked same-issuer partner page still requires exact product relevance");
});

test("official co-brand terms are pinned per product and never widen issuer host access", () => {
  const cases = [
    ["us-barclays-holland-america-line-rewards-visa", "https://www.barclaycardus.com/applycontent/TnCs.jsp?tc49251", "https://www.hollandamericavisa.com/"],
    ["us-barclays-priceline-vip-rewards-visa", "https://www.barclaycardus.com/applycontent/TnCs.jsp?tc49076", "https://www.pricelinevisa.com/"],
    ["us-barclays-rci-elite-rewards-world-mastercard", "https://www.barclaycardus.com/applycontent/TnCs.jsp?tc48579", "https://www.rcimastercard.com/"],
    ["us-barclays-wyndham-rewards-earner", "https://www.barclaycardus.com/applycontent/TnCs.jsp?tc49156", null],
    ["us-barclays-wyndham-rewards-earner-plus", "https://www.barclaycardus.com/applycontent/TnCs.jsp?tc49153", null],
    ["us-cb2-visa-signature", "https://cb2.imprint.co/credit/legal/rewards-terms/en-us", "https://media-assets.imprint.co/partners/cb2/legal/rewards-terms-en"],
    ["us-crate-and-barrel-visa-signature", "https://crate.imprint.co/credit/legal/rewards-terms/en-us", "https://media-assets.imprint.co/partners/cbh/legal/rewards-terms-en"],
    ["us-td-aeroplan-visa-signature", "https://www.feeds.td.com/en/document/oao/pdf/CC_AER.pdf", null],
    ["us-us-bank-altitude-reserve", "https://rewards.usbank.com/benefits/card/AltitudeReserveBenefits/program-rules", null],
    ["us-us-bank-flexperks-travel-rewards", "https://rewards.usbank.com/benefits/card/FlexPerksTravelBenefits/faqs", null],
    ["us-usaa-rewards-visa-signature", "https://content.usaa.com/mcontent/static_assets/Media/universal_guide_to_benefits.pdf", null],
  ];
  for (const [productId, sourceUrl, finalUrl] of cases) {
    const product = getCardCatalogProductById(productId);
    const candidates = issuerBenefitSourceCandidates(product);
    assert.ok(candidates.includes(sourceUrl), `${productId} has its pinned official source`);
    assert.equal(isIssuerBenefitSourceUrl(sourceUrl, product.issuerId, productId), true);
    assert.equal(isIssuerBenefitSourceProductRelevant(product, sourceUrl), true);
    if (finalUrl) assert.equal(isIssuerBenefitSourceProductRelevant(product, finalUrl), true);
  }

  const holland = getCardCatalogProductById("us-barclays-holland-america-line-rewards-visa");
  const wyndham = getCardCatalogProductById("us-barclays-wyndham-rewards-earner");
  const wyndhamPlus = getCardCatalogProductById("us-barclays-wyndham-rewards-earner-plus");
  assert.equal(isIssuerBenefitSourceUrl("https://www.hollandamericavisa.com/", "barclays"), false,
    "partner hosts do not become issuer-wide source domains");
  assert.equal(isIssuerBenefitSourceUrl("https://sub.www.hollandamericavisa.com/", "barclays", holland.id), false,
    "partner source scope requires the exact catalog-pinned hostname");
  assert.equal(isIssuerBenefitSourceUrl("https://www.barclaycardus.com/applycontent/TnCs.jsp?tc49250", "barclays", holland.id), false,
    "arbitrary legal-document query IDs are rejected");
  assert.equal(isIssuerBenefitSourceUrl("https://www.barclaycardus.com/applycontent/TnCs.jsp?tc49156", "barclays", holland.id), false,
    "another card's exact legal-document ID is rejected");
  assert.equal(isIssuerBenefitSourceProductRelevant(wyndham, "https://www.barclaycardus.com/applycontent/TnCs.jsp?tc49153"), false,
    "Wyndham Earner Plus terms cannot seed Earner candidates");
  assert.equal(isIssuerBenefitSourceProductRelevant(wyndhamPlus, "https://www.barclaycardus.com/applycontent/TnCs.jsp?tc49156"), false,
    "Wyndham Earner terms cannot seed Earner Plus candidates");
  const cb2Terms = "https://cb2.imprint.co/credit/legal/rewards-terms/en-us";
  const cb2Pdf = "https://media-assets.imprint.co/partners/cb2/legal/rewards-terms-en";
  assert.equal(isIssuerBenefitSourceRedirectAllowed("us-cb2-visa-signature", cb2Terms, cb2Pdf), true);
  assert.equal(isIssuerBenefitSourceRedirectAllowed("us-cb2-visa-signature", cb2Terms,
    "https://attacker.invalid/terms"), false);
  assert.equal(isIssuerBenefitSourceRedirectAllowed("us-crate-and-barrel-visa-signature", cb2Terms, cb2Pdf), false,
    "Imprint redirects are pinned by card product as well as exact source and destination URLs");
  const flexperks = getCardCatalogProductById("us-us-bank-flexperks-travel-rewards");
  assert.equal(issuerBenefitSourceCandidates(flexperks).includes(
    "https://rewards.usbank.com/benefits/card/FlexPerksTravelBenefits/program-rules"), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(flexperks,
    "https://rewards.usbank.com/benefits/card/AltitudeReserveBenefits/program-rules"), false,
  "another U.S. Bank card's source cannot seed FlexPerks terms");
  const usaa = getCardCatalogProductById("us-usaa-rewards-visa-signature");
  assert.ok(issuerBenefitSourceCandidates(usaa).includes(
    "https://content.usaa.com/mcontent/static_assets/Media/universal_guide_to_benefits.pdf"));
  assert.equal(isIssuerBenefitSourceProductRelevant(usaa,
    "https://content.usaa.com/mcontent/static_assets/Media/universal_guide_to_benefits.pdf"), true);
});

test("official FlexPerks allowance evidence maps one exact card alias without inventing effective household terms", () => {
  const product = getCardCatalogProductById("us-us-bank-flexperks-travel-rewards");
  const sourceUrl = "https://rewards.usbank.com/benefits/card/FlexPerksTravelBenefits/faqs";
  const sourceText = [
    "Airline Allowance",
    "Eligible cardmembers may receive up to $25 in statement credit per round-trip airline award travel ticket.",
    "Redeem at least 10,000 FlexPoints for each qualifying award ticket and request the credit within 90 days after travel.",
    "Eligible purchases include checked baggage fees, onboard food and lounge memberships.",
    "The allowance is unavailable when airfare is paid with Real-Time Rewards.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl, issuerId: product.issuerId, productId: product.id,
    benefits: product.benefits, capturedAt: NOW,
  });
  const allowance = result.candidates.find((candidate) => candidate.benefitId === "award-ticket-incidental-reimbursement");
  const noForeignFee = result.candidates.find((candidate) => candidate.benefitId === "no-foreign-transaction-fees");
  assert.equal(allowance.state, "source_match_unconfirmed");
  assert.ok(allowance.matchedPassageCount > 0);
  assert.equal(noForeignFee.state, "no_source_match");
  assert.equal(allowance.terms.effectiveFrom.state, "unknown");
  assert.ok(allowance.terms.amountMinor.candidates.includes("2500"));
  assert.ok(allowance.terms.amountSchedule.value.some((schedule) =>
    schedule.scope === "per round-trip airline award travel ticket" && schedule.cadence === null));
  assert.equal(allowance.terms.rewardUnits.candidates.some((candidate) => candidate.unit === "points"), false,
    "the points needed to redeem are not misclassified as points awarded by the benefit");
});

test("official USAA Visa Signature guide aliases retain the old edition as unconfirmed evidence", () => {
  const product = getCardCatalogProductById("us-usaa-rewards-visa-signature");
  const sourceUrl = "https://content.usaa.com/mcontent/static_assets/Media/universal_guide_to_benefits.pdf";
  const sourceText = [
    "USAA Guide To Benefits – 11/2025 134802-1125",
    "These programs and coverages are effective on March 23, 2023.",
    "Auto Rental Collision Damage Waiver ........................................ 1",
    "Auto rental coverage applies to eligible cardholders when they use an eligible USAA card.",
    "Trip Cancellation/Trip Interruption ..................................... 12",
    "Eligible cardholders may receive coverage for a covered trip cancellation or interruption.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl, issuerId: product.issuerId, productId: product.id, benefits: product.benefits,
    capturedAt: NOW, mediaType: "application/pdf",
  });
  const rental = result.candidates.find((candidate) => candidate.benefitId === "auto-rental-coverage");
  const cancellation = result.candidates.find((candidate) => candidate.benefitId === "trip-cancellation-interruption");
  assert.equal(result.source.sourceAsOf, "2025-11", "the PDF title supplies month precision for its edition");
  assert.equal(result.source.sourceAsOfPrecision, "month");
  assert.equal(result.source.sourceEffectiveFrom, "2023-03-23", "the program-effective date stays distinct from the issue month");
  assert.ok(result.source.sourceAsOfEvidence[0].quote.includes("11/2025"));
  assert.ok(result.source.sourceEffectiveFromEvidence[0].quote.includes("March 23, 2023"));
  assert.equal(rental.state, "source_match_unconfirmed");
  assert.equal(cancellation.state, "source_match_unconfirmed");
  assert.equal(rental.terms.applicability.state, "unknown");
  assert.equal(cancellation.terms.applicability.state, "unknown");
  assert.equal(result.source.effectiveDatePolicy, "explicit_source_dates_only");
});

test("USAA PDF section boundaries prevent unrelated baggage, cellular, and purchase-security terms from contaminating catalog benefits", () => {
  const product = getCardCatalogProductById("us-usaa-rewards-visa-signature");
  const sourceUrl = "https://content.usaa.com/mcontent/static_assets/Media/universal_guide_to_benefits.pdf";
  const sourceText = [
    "USAA Guide To Benefits – 11/2025 134802-1125",
    "These programs and coverages are effective on March 23, 2023.",
    "Auto Rental Collision Damage Waiver",
    "Coverage applies to eligible rentals when the eligible card is used.",
    "Trip Cancellation/Trip Interruption",
    "Coverage applies to eligible covered trips subject to the guide.",
    "Baggage Delay Reimbursement ............................................ 4",
    "If your baggage is delayed, you can be reimbursed for essential items you purchase ($100 per day for three days maximum).",
    "Extended Warranty Protection ........................................... 6",
    "The manufacturer's warranty may be extended under the conditions in this guide.",
    "Cellular Telephone Protection .......................................... 8",
    "You can be reimbursed up to $500 when your eligible cell phone is stolen or damaged.",
    "Purchase Security ...................................................... 10",
    "Coverage is limited to the original price, up to $15,000 per claim and $50,000 per account.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl, issuerId: product.issuerId, productId: product.id, benefits: product.benefits,
    capturedAt: NOW, mediaType: "application/pdf",
  });
  const candidate = (benefitId) => result.candidates.find((item) => item.benefitId === benefitId);
  const rental = candidate("auto-rental-coverage");
  const baggage = candidate("baggage-delay");
  const warranty = candidate("extended-warranty");
  assert.equal(result.source.sourceAsOf, "2025-11");
  assert.equal(result.source.sourceAsOfPrecision, "month");
  assert.equal(result.source.sourceEffectiveFrom, "2023-03-23");
  assert.equal(rental.state, "source_match_unconfirmed");
  assert.equal(baggage.state, "source_match_unconfirmed", "the exact baggage heading has its own product-specific alias");
  assert.ok(baggage.terms.amountMinor.candidates.includes("10000"));
  assert.ok(!rental.terms.amountMinor.candidates.includes("10000"), "baggage reimbursement is not attributed to auto rental coverage");
  const warrantyEvidence = JSON.stringify(warranty.terms);
  assert.ok(!warrantyEvidence.includes("50000"), "cellular protection limit is not attributed to extended warranty");
  assert.ok(!warrantyEvidence.includes("1500000") && !warrantyEvidence.includes("5000000"),
    "purchase-security limits are not attributed to extended warranty");
  assert.ok(!warrantyEvidence.includes("Cellular Telephone Protection") && !warrantyEvidence.includes("Purchase Security"));
  for (const benefit of result.candidates) assert.equal(benefit.terms.applicability.state, "unknown");
});

test("redacted official quote metadata keeps verified source amount provenance available for encrypted benefit projection", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-redacted-evidence-test", resolveKey: () => Buffer.alloc(32, 0x53) });
  const walletRepository = createWalletRepository(db, cryptor);
  const product = getCardCatalogProductById("us-usaa-rewards-visa-signature");
  const benefit = product.benefits.find((item) => item.id === "travel-accident-insurance");
  const sourceUrl = "https://content.usaa.com/mcontent/static_assets/Media/universal_guide_to_benefits.pdf";
  const cardRef = randomUUID();
  const sourceText = `${benefit.title}\nThe maximum benefit is $500,000.00 per insured person under reference number 1234567890.`;
  try {
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: { id: cardRef, lifecycle: "active", catalogProductId: product.id,
        catalogSnapshotVersion: getCardCatalogMetadata().version }, clientActionId: randomUUID(), now: NOW,
    });
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async (url) => {
        assert.equal(String(url), sourceUrl);
        return new Response(sourceText, { status: 200, headers: { "content-type": "text/plain" } });
      },
    });
    assert.equal((await worker.runOneTick({ now: NOW })).kind, "catalog_benefit_preparation");
    const acquisition = await worker.runOneTick({ now: NOW });
    assert.equal(acquisition.success, true, JSON.stringify(acquisition));
    assert.equal(acquisition.propagatedCount, product.benefits.length,
      "privacy-safe redaction must not silently block one benefit's terms projection");
    const persisted = walletRepository.listWalletRecords(owner, { recordType: "benefit", limit: 20 })
      .find((record) => record.data.accountId === cardRef && record.data.catalogHint?.benefitId === benefit.id);
    assert.ok(persisted?.data.catalogHint?.issuerTerms);
    const field = persisted.data.catalogHint.issuerTerms.terms.coverageLimits;
    assert.equal(field.state, "unknown", "an undated source passage remains a candidate, not a current effective limit");
    assert.equal(field.value, null);
    assert.equal(field.candidates[0].amountMinor, "50000000");
    assert.equal(field.evidence[0].quote, null);
    assert.equal(field.evidence[0].quoteOmitted, "long_numeric_identifier_guard");
    assert.ok(field.evidence[0].snapshotRef, "opaque snapshot attribution survives even when the quoted numeric string is redacted");
    assert.equal(persisted.data.catalogHint.issuerTerms.applicability.state, "unknown");
  } finally {
    close();
  }
});

test("issuer snapshots fan out to every held account and cached snapshots populate later accounts", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-account-fanout-test", resolveKey: () => Buffer.alloc(32, 0x61) });
  const walletRepository = createWalletRepository(db, cryptor);
  const product = getCardCatalogProductById("us-amex-platinum");
  const sourceUrl = issuerBenefitSourceCandidates(product)[0];
  const sourceText = [
    "Uber One Credit",
    "Receive a $120 statement credit each calendar year after purchase of an auto-renewing Uber One membership. Enrollment required. Only primary cardmembers are eligible. Purchases made directly from Uber are eligible. Effective as of 2026-01-01 and expires on 2027-12-31.",
  ].join("\n");
  let failFetch = false;
  const accountRefs = [randomUUID(), randomUUID()];
  const createCard = (recordRef, now) => walletRepository.createWalletRecord(owner, {
    recordRef, recordType: "card_account", schemaVersion: 1, status: "active",
    data: { id: recordRef, lifecycle: "active", issuer: product.issuer, product: product.name,
      catalogProductId: product.id, catalogSnapshotVersion: getCardCatalogMetadata().version },
    clientActionId: randomUUID(), now,
  });
  try {
    for (const accountRef of accountRefs) createCard(accountRef, NOW);
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async (url) => {
        assert.equal(String(url), sourceUrl);
        if (failFetch) return new Response("temporarily unavailable", { status: 503, headers: { "content-type": "text/plain" } });
        return new Response(sourceText, { status: 200, headers: { "content-type": "text/plain" } });
      },
    });
    assert.equal((await worker.runOneTick({ now: NOW })).kind, "catalog_benefit_preparation");
    assert.equal((await worker.runOneTick({ now: NOW })).kind, "catalog_benefit_preparation",
      "each newly held account gets its own private benefit draft before public terms are projected");
    const acquisition = await worker.runOneTick({ now: NOW });
    assert.equal(acquisition.success, true, JSON.stringify(acquisition));
    assert.equal(acquisition.propagatedCount, product.benefits.length * accountRefs.length,
      "one product-level issuer fetch projects into each account's private benefit records");

    const uberBenefit = (accountRef) => walletRepository.listWalletRecords(owner, { recordType: "benefit", limit: 1000 })
      .find((record) => record.data.accountId === accountRef && record.data.catalogHint?.benefitId === "uber-one");
    for (const accountRef of accountRefs) {
      const benefit = uberBenefit(accountRef);
      assert.ok(benefit, `the source matcher prepares the Uber One benefit for ${accountRef}`);
      assert.equal(benefit.data.catalogHint.issuerTerms.sources.some((source) => source.matchedBenefit && source.freshness === "fresh"), true);
      assert.equal(benefit.data.catalogHint.issuerTerms.terms.amountSchedule.value[0].amountMinor, "12000");
      assert.equal(benefit.data.catalogHint.issuerTerms.applicability.state, "unknown");
    }

    const laterAccountRef = randomUUID();
    createCard(laterAccountRef, "2026-12-07T12:00:01.000Z");
    const preparedLaterAccount = await worker.runOneTick({ now: "2026-12-07T12:00:01.000Z" });
    assert.equal(preparedLaterAccount.kind, "catalog_benefit_preparation");
    const laterBenefit = uberBenefit(laterAccountRef);
    assert.ok(laterBenefit?.data.catalogHint.issuerTerms,
      "a new account reuses the encrypted product snapshot rather than waiting for the next issuer refresh");
    assert.equal(laterBenefit.data.catalogHint.issuerTerms.terms.amountSchedule.value[0].amountMinor, "12000");
    assert.equal(laterBenefit.data.catalogHint.issuerTerms.applicability.state, "unknown");

    failFetch = true;
    const failedRefresh = await worker.runOneTick({ now: "2027-02-12T12:00:00.000Z" });
    assert.equal(failedRefresh.success, false, "a due refresh failure is recorded without deleting historical evidence");
    for (const accountRef of [...accountRefs, laterAccountRef]) {
      const benefit = uberBenefit(accountRef);
      assert.equal(benefit.data.catalogHint.issuerTerms.sources.some((source) => source.freshness === "stale"), true,
        "the same persisted source is explicitly stale on each matching account after its freshness window");
      assert.equal(benefit.data.catalogHint.issuerTerms.terms.amountSchedule.state, "stale",
        "stale issuer candidates cannot remain presented as current on another holder's card");
    }
  } finally {
    close();
  }
});

test("source clause candidates redact long numeric identifiers without discarding explicit dates", () => {
  const product = getCardCatalogProductById("us-chase-ritz-carlton-rewards");
  const sourceUrl = "https://marriott.chase.com/ritz-carlton/benefits";
  const sourceText = htmlToIssuerText(`<h2>$300 Annual Travel Credit</h2><p>The Annual Travel Credit provides up to $300 each calendar year for qualifying purchases made directly with your card; to request it, call 1-855-896-2222, and submit eligible purchases by January 31, 2027.</p>`);
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl, issuerId: product.issuerId, productId: product.id, benefits: product.benefits, capturedAt: NOW,
  });
  const benefit = result.candidates.find((item) => item.benefitId === "annual-travel-credit");
  const field = benefit.terms.merchantConstraints;
  assert.equal(field.state, "observed_unconfirmed");
  assert.ok(field.value[0].includes("[redacted numeric sequence]"));
  assert.ok(!field.value[0].includes("1-855-896-2222"), "phone-like numbers never enter encrypted clause candidates");
  assert.ok(field.value[0].includes("January 31, 2027"), "explicit date evidence remains intact beside a redacted number");
  assert.equal(field.evidence[0].quote, null, "the original quote remains withheld when it contains a long number");
  assert.equal(field.evidence[0].quoteOmitted, "long_numeric_identifier_guard");
});

test("Ritz-Carlton issuer headings reconcile product-specific benefits without inventing current account terms", () => {
  const product = getCardCatalogProductById("us-chase-ritz-carlton-rewards");
  const sourceUrl = "https://marriott.chase.com/ritz-carlton/benefits";
  const sourceText = htmlToIssuerText(`<h3>$300 Annual Travel Credit</h3><p>Use for eligible airline purchases.</p>
    <h3>The Ritz-Carlton Club Level</h3><p>Three club upgrade certificates are available each year.</p>
    <h3>$100 Hotel Credit</h3><p>Enjoy a complimentary $100 credit for qualifying dining, spa, or other hotel activities.</p><p>Use the credit with any paid stay at The Ritz-Carlton or St. Regis of two nights or more.</p>
    <h3>Automatic Gold Elite Status</h3><p>Automatic Gold status applies each calendar year.</p>
    <h3>Path to Platinum Elite Status</h3><p>Spend $75,000 on eligible purchases each calendar year.</p>
    <h3>$0 Foreign Transaction Fees</h3><p>Purchases abroad have no foreign transaction fees.</p>
    <h3>Access Airport Lounges Worldwide</h3><p>Priority Pass Select membership permits up to two guests per visit.</p>`);
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl, issuerId: product.issuerId, productId: product.id,
    benefits: product.benefits, capturedAt: NOW,
  });
  const byId = new Map(result.candidates.map((candidate) => [candidate.benefitId, candidate]));
  assert.equal(result.coverage.matchedBenefits, 7,
    "official heading variants map to the exact supported catalog benefits, while two absent historical outlines stay unmatched");
  for (const id of ["club-level-upgrade", "hotel-credit", "annual-travel-credit", "gold-elite-status",
    "platinum-elite-status", "no-foreign-transaction-fees", "airport-lounge-access"]) {
    assert.ok(byId.get(id).matchedPassageCount > 0, `${id} has its product-specific official passage`);
    assert.equal(byId.get(id).terms.applicability.state, "unknown");
    assert.equal(byId.get(id).terms.effectiveFrom.state, "unknown");
  }
  assert.ok(byId.get("hotel-credit").terms.eligibility.candidates.some((value) => value.includes("two nights or more")),
    "the source-stated paid-stay condition is retained on the matching hotel credit");
  assert.ok(byId.get("hotel-credit").terms.eligibility.candidates.some((value) => value.startsWith("Use the credit with any paid stay at The Ritz-Carlton or St. Regis")),
    "sentence splitting preserves the St. Regis property with the two-night restriction");
  assert.ok(byId.get("hotel-credit").terms.amountMinor.candidates.includes("10000"),
    "the exact $100 amount is extracted from the official credit passage");
  assert.equal(byId.get("hotel-credit").terms.amountSchedule.state, "unknown",
    "a generic hotel credit is not silently classified as a merchant or statement credit");
  assert.equal(byId.get("hotel-credit").terms.amountMinor.value, "10000",
    "the exact $100 amount is retained independently from its unspecified accounting type");
  assert.ok(byId.get("platinum-elite-status").terms.eligibility.candidates.some((value) => value.includes("$75,000")),
    "the separate calendar-year spend threshold remains an eligibility candidate");
  assert.ok(byId.get("annual-travel-credit").terms.amountMinor.candidates.includes("30000"),
    "the source heading supplies the $300 amount without relying on the community catalog copy");
  assert.equal(byId.get("annual-travel-credit").terms.amountSchedule.state, "unknown",
    "a source heading without an explicit accounting type is not synthesized into a classified schedule");
  assert.equal(byId.get("annual-travel-credit").terms.cadence.value, "annual_unspecified",
    "the explicit Annual source heading supplies annual cadence without inventing a calendar or account-anniversary reset");
  assert.ok(byId.get("airport-lounge-access").terms.eligibility.candidates.some((value) => value.includes("two guests per visit")),
    "word-number guest limits remain structured source evidence");
  assert.equal(result.source.sourceAsOf, null, "a current fetch does not become a source edition date");
});

test("Capital One official benefit summaries keep Venture X terms out of neighboring card variants", () => {
  const product = getCardCatalogProductById("us-capital-one-venture-x");
  const sourceUrl = "https://www.capitalone.com/learn-grow/money-management/credit-cards-rewards-benefits/";
  assert.ok(issuerBenefitSourceCandidates(product).includes(sourceUrl), "the exact official issuer page is pinned for Venture X only");
  assert.equal(isIssuerBenefitSourceProductRelevant(product, sourceUrl), true);
  const sourceText = htmlToIssuerText(`<h3>Capital One travel credit cards</h3>
    <p>Venture X:</p><ul>
      <li>Earn 10X miles on hotels and rental cars booked through Capital One Travel.</li>
      <li>Receive a $300 annual travel credit for bookings through Capital One Travel.</li>
      <li>Receive up to a $120 credit for Global Entry or TSA PreCheck® application fees.</li>
      <li>$395 annual fee.</li>
    </ul>
    <p>Venture:</p><ul>
      <li>Earn 75,000 bonus miles once you spend $4,000 within the first three months of opening an account.</li>
      <li>Receive up to a $120 credit for Global Entry or TSA PreCheck application fees.</li>
    </ul>
    <p>VentureOne:</p><ul>
      <li>Earn 20,000 bonus miles once you spend $500 within three months of opening an account.</li>
    </ul>
    <p>Annually, eligible Venture X primary account holders will receive a $300 Capital One Travel credit ("Credit") to use toward purchases made through Capital One Travel. Each annual Credit will expire on the next account open date anniversary. The Credit may be used in whole for a single purchase or in part over multiple purchases. A Venture X card account must be open and in good standing to receive or use the Credit.</p>
    <p>To receive a statement credit, you must use your eligible Capital One credit card to complete the application and pay the application fee for either Global Entry or TSA PreCheck®. One statement credit will be processed per account every 4 years, and the credit will apply to the application fee that is charged to your card first. Your eligible card account must be open and in good standing at the time of statement credit fulfillment. Statement credits will be reversed if an eligible purchase is returned, refunded, canceled, or modified. Fees charged to a VentureOne card are not eligible.</p>`);
  const result = extractIssuerBenefitIntelligence({ sourceText, sourceUrl, issuerId: product.issuerId,
    productId: product.id, benefits: product.benefits, rewards: product.rewards, capturedAt: NOW });
  const byId = new Map(result.candidates.map((candidate) => [candidate.benefitId, candidate]));
  const travel = byId.get("annual-travel-credit").terms;
  assert.equal(byId.get("annual-travel-credit").matchedPassageCount, 2);
  assert.equal(travel.amountMinor.value, "30000");
  assert.equal(travel.cadence.value, "annual_unspecified");
  assert.equal(travel.amountSchedule.state, "unknown", "the issuer page does not say how the travel credit posts");
  assert.ok(travel.expiration.value.some((clause) => clause.includes("next account open date anniversary")));
  assert.ok(travel.eligibility.value.some((clause) => clause.includes("open and in good standing")));
  assert.equal(travel.effectiveFrom.state, "unknown", "the article publication/capture date is not a program effective date");

  const globalEntryCandidate = byId.get("tsa-global-entry");
  const globalEntry = globalEntryCandidate.terms;
  assert.ok(globalEntryCandidate.matchedPassageCount > 0);
  assert.equal(globalEntry.amountKind.value, "statement_credit");
  assert.deepEqual(globalEntry.amountSchedule.value, [{
    amountMinor: "12000", currency: "USD", kind: "statement_credit", cadence: "every_4_years", scope: "per account",
  }], "one explicitly stated amount, type, per-account scope, and cadence reconcile across the exact Venture X bullet and its issuer footnote");
  assert.ok(globalEntry.eligibility.value.some((clause) => clause.includes("open and in good standing")));
  assert.ok(globalEntry.reversalConditions.value.some((clause) => clause.includes("returned, refunded, canceled, or modified")));
  assert.ok(globalEntry.exclusions.value.some((clause) => clause.includes("VentureOne card are not eligible")));
  assert.equal(globalEntry.applicability.state, "unknown");
  assert.equal(globalEntry.effectiveFrom.state, "unknown");
  assert.equal(globalEntry.effectiveTo.state, "unknown");
  assert.doesNotMatch(JSON.stringify(globalEntry), /75,000|20,000/,
    "neighboring Venture and VentureOne welcome bonuses never enter the Venture X benefit draft");
  assert.equal(result.cardRewardProgram.coverage.matchedRateCount, 0,
    "multipliers on neighboring card variants do not become Venture X rates without an explicit unit statement");
  assert.deepEqual(result.cardRewardProgram.terms.rewardRate.candidates, []);
  assert.deepEqual(result.cardRewardProgram.terms.acquisitionOffers.candidates, [],
    "public welcome offers for neighboring Venture variants are not projected onto Venture X");
  assert.equal(result.source.sourceAsOf, null);
});

test("Comenity NFL Extra Points terms retain dated reward and refund clauses as stale product-bound evidence", () => {
  const product = getCardCatalogProductById("us-comenity-nfl-extra-points");
  const sourceUrl = "https://d.comenity.net/nflvisa/common/legal/rewardstermsandconditionsdisclosure.xhtml";
  assert.ok(issuerBenefitSourceCandidates(product).includes(sourceUrl));
  assert.equal(isIssuerBenefitSourceProductRelevant(product, sourceUrl), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(getCardCatalogProductById("us-comenity-bread-rewards-amex"), sourceUrl), false,
    "the NFL rewards URL cannot seed another Comenity product");
  const sourceText = [
    'NFL Extra Points Rewards Program Terms ("Program Terms")',
    "As of December 21,2023",
    "Earning Points",
    "Using your NFL Extra Points Visa Credit Card you will earn:",
    "3% back in Rewards for each $1 of Net Eligible Purchases made at NFLShop.com, NFL Team Retail Stores, NFL Team Online Stores, NFL Team Stadiums and qualifying NFL Game Ticket Purchases made at NFL Team Ticket Offices, Ticketmaster, SeatGeek and Sports Illustrated Tickets. 3% back earned is equal to 3 points per $1 spent.",
    "2% back in Rewards for each $1 of Net Eligible Purchases made at bars and restaurants, and on groceries, food delivery and fitness purchases such as memberships and gyms, as identified by Merchant Classification Codes. 2% back earned is equal to 2 points per $1 spent.",
    "1% back in Rewards for each $1 of Net Eligible Purchases made everywhere Visa is accepted. 1% back earned is equal to 1 point per $1 spent.",
    "Net Eligible Purchases means purchases minus any returns, refunds or credit adjustments.",
    "Purchases made with third-party payment accounts, including PayPal and Venmo, will not earn additional points.",
    "Points will expire 5 years after the date that they are posted to your Points balance.",
    "Points will be forfeited if your Account is closed.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({ sourceText, sourceUrl, issuerId: product.issuerId,
    productId: product.id, benefits: product.benefits, rewards: product.rewards, capturedAt: NOW });
  assert.equal(result.source.sourceAsOf, "2023-12-21");
  assert.equal(result.source.sourceAsOfPrecision, "day");
  assert.equal(result.source.sourceEffectiveFrom, null,
    "a source edition does not become the card's personalized reward effective period");
  const program = result.cardRewardProgram;
  assert.deepEqual(program.terms.rewardRate.value.map((rate) => rate.rewardUnits).sort(), ["1", "2", "3"]);
  assert.ok(program.terms.refundTreatment.value.some((clause) => clause.includes("returns, refunds or credit adjustments")));
  assert.ok(program.terms.exclusions.value.some((clause) => clause.includes("third-party payment accounts")));
  assert.ok(program.terms.expiration.value.some((clause) => clause.includes("expire 5 years")));
  assert.ok(program.terms.expiration.value.some((clause) => clause.includes("Account is closed")));
  assert.equal(program.applicability.state, "unknown");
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
  const businessProduct = getCardCatalogProductById("us-barclays-wyndham-rewards-earner-business");
  const business = issuerBenefitSourceCandidates(businessProduct);
  assert.deepEqual(business, [
    "https://www.wyndhamrewardscreditcard.com/earner-business-card/",
    "https://www.wyndhamhotels.com/wyndham-rewards/earner-card-perks",
    "https://www.wyndhamhotels.com/wyndham-rewards/terms",
    "https://www.barclaycardus.com/apply/action/tncContent?prodidreq=CBVVB82804",
  ]);
  assert.equal(canonicalIssuerBenefitSourceUrl(
    "https://www.wyndhamrewardscreditcard.com/earner-business-card/www.WyndhamRewards.com/terms/cardmemberrate",
    businessProduct.id), business[1], "the exact malformed issuer href is corrected to its official terms destination");
  assert.deepEqual(issuerBenefitLinkedTermCandidates(
    '<a href="www.WyndhamRewards.com/terms/cardmemberrate">Cardmember Rate</a>', business[0], "barclays", { product: businessProduct }),
  [{ url: business[1], label: "Cardmember Rate" }]);
  assert.equal(isIssuerBenefitSourceUrl(business[2], "barclays"), false,
    "the Wyndham partner host is scoped to its exact product, not the Barclays issuer-wide allowlist");
  assert.equal(isIssuerBenefitSourceUrl(business[2], "barclays", businessProduct.id), true);
  const businessTermsFinalUrl = "https://www.barclaycardus.com/applycontent/TnCs.jsp?tc43114";
  assert.equal(canonicalIssuerBenefitSourceUrl(businessTermsFinalUrl, businessProduct.id), businessTermsFinalUrl,
    "an exact observed redirect target can be verified without scheduling it a second time");
  assert.equal(isIssuerBenefitSourceRedirectAllowed(businessProduct.id, business[3], businessTermsFinalUrl), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(getCardCatalogProductById("us-barclays-wyndham-rewards-earner-plus"), business[0]), false,
    "business-card evidence cannot seed the Earner Plus variant");

});

test("issuer source relevance distinguishes product variants and compact X family slugs", () => {
  const amexPersonal = getCardCatalogProductById("us-amex-platinum");
  const amexBusiness = getCardCatalogProductById("us-amex-business-platinum");
  const businessPlatinumUrl = "https://www.americanexpress.com/us/credit-cards/business/business-credit-cards/american-express-business-platinum-credit-card-amex/";
  assert.equal(isIssuerBenefitSourceProductRelevant(amexPersonal, amexPersonal.officialUrl), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(amexBusiness, businessPlatinumUrl), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(amexPersonal, businessPlatinumUrl), false,
    "Business Platinum evidence cannot seed personal Platinum terms");

  const venture = getCardCatalogProductById("us-capital-one-venture");
  const ventureX = getCardCatalogProductById("us-capital-one-venture-x");
  assert.equal(isIssuerBenefitSourceProductRelevant(venture, venture.officialUrl), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(ventureX, ventureX.officialUrl), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(venture, ventureX.officialUrl), false,
    "Venture X evidence cannot seed Venture terms");
  assert.equal(isIssuerBenefitSourceProductRelevant(ventureX, venture.officialUrl), false,
    "the X suffix remains required when a URL uses separate slug tokens");
  assert.equal(isIssuerBenefitSourceProductRelevant(venture,
    "https://www.capitalone.com/credit-cards/ventureone/"), false,
  "a longer VentureOne slug does not satisfy the Venture identity token");
});

test("A1-ISSUER-SOURCE-EXACT-PRODUCT-01: newly curated benefit pages cannot cross-seed Gold or Sapphire variants", () => {
  const gold = getCardCatalogProductById("us-amex-gold");
  const goldPage = "https://www.americanexpress.com/en-us/account/get-started/gold/explore-benefits";
  assert.ok(issuerBenefitSourceCandidates(gold).includes(goldPage));
  assert.equal(isIssuerBenefitSourceProductRelevant(gold, goldPage), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(getCardCatalogProductById("us-amex-platinum"), goldPage), false);

  const preferred = getCardCatalogProductById("us-chase-sapphire-preferred");
  const preferredPage = "https://www.chase.com/sapphire-cards/personal/preferred";
  assert.ok(issuerBenefitSourceCandidates(preferred).includes(preferredPage));
  assert.equal(isIssuerBenefitSourceProductRelevant(preferred, preferredPage), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(getCardCatalogProductById("us-chase-sapphire-reserve"), preferredPage), false);
  assert.equal(isIssuerBenefitSourceUrl("https://www.chase.com/sapphire-cards/personal/preferred", "chase", preferred.id), true);
});

test("A1-ISSUER-SOURCE-CASH-MAGNET-01: Amex agreement source is exact-product scoped", () => {
  const product = getCardCatalogProductById("us-amex-cash-magnet");
  const [sourceUrl] = issuerBenefitSourceCandidates(product);
  assert.ok(issuerBenefitSourceCandidates(product).includes(sourceUrl));
  assert.equal(isIssuerBenefitSourceProductRelevant(product, sourceUrl), true);
  assert.equal(isIssuerBenefitSourceUrl(sourceUrl, product.issuerId, product.id), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(getCardCatalogProductById("us-amex-blue-cash-everyday"), sourceUrl), false,
    "Cash Magnet terms cannot seed Blue Cash Everyday");
  assert.equal(isIssuerBenefitSourceProductRelevant(getCardCatalogProductById("us-amex-everyday-preferred"), sourceUrl), false,
    "Cash Magnet terms cannot seed Everyday Preferred");

  const sourceText = [
    "As of :   0 9 / 3 0 /202 6",
    "Supplement to the Card Member Agreement",
    "How Your Reward Program Works",
    "American Express Cash Magnet Card",
    "How you earn reward dollars",
    "You will earn Reward Dollars for eligible purchases on your Cash Magnet Card.",
    "The number of reward dollars you earn is based on a percentage of the dollar amount of your eligible purchases during each billing period.",
    "You will earn a reward of 1.5 percent on your eligible purchases.",
    "Credits for eligible purchases will reduce the number of reward dollars you earn.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({ sourceText, sourceUrl, issuerId: product.issuerId,
    productId: product.id, benefits: product.benefits, rewards: product.rewards, capturedAt: NOW });
  const program = result.cardRewardProgram;
  assert.equal(program.terms.rewardRate.state, "observed_unconfirmed");
  assert.deepEqual(program.terms.rewardRate.value.map(({ basis, unit, percentBps, cadence, effectiveFrom, effectiveTo }) =>
    ({ basis, unit, percentBps, cadence, effectiveFrom, effectiveTo })), [{
    basis: "percent_of_purchase", unit: "Reward Dollars", percentBps: "150", cadence: "billing_cycle",
    effectiveFrom: null, effectiveTo: null,
  }]);
  assert.equal(program.terms.refundTreatment.state, "observed_unconfirmed");
  assert.equal(program.applicability.state, "unknown");
  assert.equal(program.currentness, "unknown_until_explicit_source_edition_or_effective_date");
  assert.equal(result.source.sourceAsOf, "2026-09-30");
  assert.equal(result.source.sourceAsOfPrecision, "day");
  assert.equal(result.source.sourceEffectiveFrom, null,
    "the agreement as-of date does not become a reward effective date");

  const quarterOnly = extractIssuerBenefitIntelligence({ sourceText: sourceText.replace(/^As of\s*:.*$/m, ""),
    sourceUrl, issuerId: product.issuerId, productId: product.id, benefits: product.benefits, rewards: product.rewards, capturedAt: NOW });
  assert.equal(quarterOnly.source.sourceAsOf, "2026-Q3",
    "when the agreement header date is absent, the official archive path supplies quarter-only provenance");
  assert.equal(quarterOnly.source.sourceAsOfPrecision, "quarter");
  assert.equal(quarterOnly.source.sourceEffectiveFrom, null);
});

test("A1-ISSUER-SOURCE-EXACT-PRODUCT-02: Premium Rewards benefit headings map to their exact aggregate outlines", () => {
  const product = getCardCatalogProductById("us-bank-of-america-premium-rewards");
  const otherProduct = getCardCatalogProductById("us-bank-of-america-premium-rewards-elite");
  const sourceUrl = "https://www.bankofamerica.com/credit-cards/premium-benefits/";
  assert.ok(issuerBenefitSourceCandidates(product).includes(sourceUrl));
  assert.equal(isIssuerBenefitSourceProductRelevant(product, sourceUrl), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(otherProduct, sourceUrl), false,
    "the issuer page H1 is scoped to Premium Rewards and cannot seed Premium Rewards Elite");

  const sourceText = htmlToIssuerText(`<html><body>
    <h1>Premium Rewards card benefits</h1>
    <h2>Emergency Travel Benefits</h2>
    <h3>Trip Delay Reimbursement</h3>
    <p>Eligible expenses can be reimbursed up to $500 per ticket after a covered travel delay longer than 12 hours.</p>
    <h3>Trip Cancellation/Interruption</h3>
    <p>Eligible nonrefundable passenger fares can be reimbursed up to $2,500.</p>
    <h2>Purchase Benefits</h2>
    <h3>Purchase Security</h3>
    <p>Eligible items may be repaired, replaced, or reimbursed if stolen or damaged within 90 days, up to $10,000 per claim.</p>
    <h3>Return Protection</h3>
    <p>Eligible personal property may receive reimbursement when the retailer refuses a return within 90 days, up to $250 per item and $1,000 annually.</p>
    <h2>Automotive Benefits</h2>
    <h3>Auto Rental Collision Damage Waiver</h3>
    <p>Rental collision and theft coverage is supplemental; decline the rental agency waiver.</p>
  </body></html>`);
  const result = extractIssuerBenefitIntelligence({ sourceText, sourceUrl, issuerId: product.issuerId,
    productId: product.id, benefits: product.benefits, rewards: product.rewards, capturedAt: NOW, mediaType: "text/html" });
  const byId = new Map(result.candidates.map((candidate) => [candidate.benefitId, candidate]));
  assert.ok(byId.get("travel-insurance-protections").matchedPassageCount >= 2,
    "the named travel coverage components are associated with the aggregate travel protection outline");
  assert.ok(byId.get("purchase-protections").matchedPassageCount >= 2,
    "purchase security and return protection are associated with the aggregate purchase protection outline");
  assert.ok(byId.get("auto-rental-cdw").matchedPassageCount > 0);
  assert.ok(byId.get("travel-insurance-protections").terms.coverageLimits.candidates.some((item) => item.amountMinor === "50000"),
    "a per-ticket trip-delay maximum remains an insurance coverage limit");
  assert.ok(byId.get("travel-insurance-protections").terms.coverageLimits.candidates.some((item) => item.amountMinor === "250000"),
    "nonrefundable-fare reimbursement stays insurance evidence");
  assert.ok(byId.get("purchase-protections").terms.coverageLimits.candidates.some((item) => item.amountMinor === "1000000"));
  assert.ok(byId.get("purchase-protections").terms.coverageLimits.candidates.some((item) => item.amountMinor === "25000"));
  assert.ok(byId.get("purchase-protections").terms.coverageLimits.candidates.some((item) => item.amountMinor === "100000"));
  assert.equal(byId.get("purchase-protections").terms.amountSchedule.state, "unknown",
    "insurance claim limits do not become spendable statement credits");
  assert.equal(byId.get("purchase-protections").terms.applicability.state, "unknown");
});

test("A1-ISSUER-SOURCE-EXACT-PRODUCT-03: Premium Rewards issuer credit cycles stay separate and undated", () => {
  const product = getCardCatalogProductById("us-bank-of-america-premium-rewards");
  const sourceUrl = product.officialUrl;
  const sourceText = htmlToIssuerText(`<html><body>
    <h1>Premium Rewards card details</h1>
    <h2>Travel statement credits</h2>
    <h3>Get up to $200 in combined travel statement credits</h3>
    <p>Get up to $100 in Airline Incidental Statement Credits annually for eligible airline services and fees</p>
    <p>Get up to $100 in Airport Security Statement Credits for application fees every four years</p>
    <h2>Visa Signature Luxury Hotel Collection</h2>
    <p>Book eligible hotel properties through the network program.</p>
    <h2>Concierge Service</h2>
    <p>Get assistance with travel planning, dining, and event reservations.</p>
  </body></html>`);
  const result = extractIssuerBenefitIntelligence({ sourceText, sourceUrl, issuerId: product.issuerId,
    productId: product.id, benefits: product.benefits, rewards: product.rewards, capturedAt: NOW, mediaType: "text/html" });
  const byId = new Map(result.candidates.map((candidate) => [candidate.benefitId, candidate]));
  const airline = byId.get("airline-incidental-credit");
  const security = byId.get("airport-security-credit");
  const airlineCredit = airline.terms.amountSchedule.candidates.find((item) => item.amountMinor === "10000");
  const securityCredit = security.terms.amountSchedule.candidates.find((item) => item.amountMinor === "10000");
  assert.equal(airlineCredit?.cadence, "annual_unspecified");
  assert.equal(securityCredit?.cadence, "every_4_years");
  assert.equal(airline.terms.amountSchedule.candidates.some((item) => item.amountMinor === "20000"), false,
    "the combined $200 headline is not assigned to either individual benefit");
  assert.equal(security.terms.amountSchedule.candidates.some((item) => item.amountMinor === "20000"), false);
  assert.ok(byId.get("visa-signature-hotel-collection").matchedPassageCount > 0);
  assert.ok(byId.get("visa-signature-concierge").matchedPassageCount > 0);
  assert.equal(airline.terms.effectiveFrom.state, "unknown");
  assert.equal(security.terms.effectiveTo.state, "unknown");
  assert.equal(airline.terms.applicability.state, "unknown");
  assert.equal(result.source.sourceAsOf, null, "capture time is not promoted to an issuer edition or effective date");
});

test("A1-ISSUER-SOURCE-EXACT-PRODUCT-04: Premium Rewards disclosure yields scoped unconfirmed offer, rates, and credit evidence", () => {
  const product = getCardCatalogProductById("us-bank-of-america-premium-rewards");
  const elite = getCardCatalogProductById("us-bank-of-america-premium-rewards-elite");
  const sourceUrl = "https://secure.bankofamerica.com/apply-now-services/credit-cards/rest/get-disclosures/v1/usa/show-in-browser?cId=4079490&isMobile=true&locale=en_US&poCd=57";
  assert.ok(issuerBenefitSourceCandidates(product).includes(sourceUrl));
  assert.equal(isIssuerBenefitSourceProductRelevant(product, sourceUrl), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(elite, sourceUrl), false,
    "the offer disclosure is pinned only to Premium Rewards and cannot seed Premium Rewards Elite");

  const sourceText = [
    "As of 11/30/2026 the index was 7.0%.",
    "Bonus Points Offer",
    "You will qualify for 60,000 bonus points if you use your new credit card account to make purchase transactions totaling at least $4,000 that post within 90 days of the account open date.",
    "Premium Rewards Program Information. How You Earn Points: Earn points when you use this card to make purchases;",
    "returns, credits and adjustments are deducted from purchases to determine net purchases.",
    "The following transactions will not earn points: balance transfers, cash advances, fees, interest, and fraudulent transactions.",
    "How You May Lose Rewards: Points do not expire while your account remains open; after some closures you must redeem them within 90 days.",
    "1.5 Points: Earn 1.5 base points for every $1 of Net",
    "Purchases on non-travel and dining spend each billing cycle.",
    "2 Points: Earn 2 base points for every $1 of Net Purchases",
    "made in the travel and dining category each billing cycle.",
    "Airline Incidental Statement Credit",
    "You are eligible for a statement credit of up to $100 each calendar year for qualifying airline incidental fee transactions with select U.S.-domestic carriers.",
    "Airline tickets, gift cards, duty-free purchases, award tickets, and some carriers do not qualify.",
    "Airport Security Statement Credit",
    "Up to $100 in statement credits per account every four years for TSA PreCheck or Global Entry application fees.",
  ].join("\n\n");
  const result = extractIssuerBenefitIntelligence({ sourceText, sourceUrl, issuerId: product.issuerId,
    productId: product.id, benefits: product.benefits, rewards: product.rewards, capturedAt: NOW, mediaType: "application/pdf" });
  const offer = result.cardRewardProgram.terms.acquisitionOffers.value;
  assert.equal(offer.length, 1);
  assert.deepEqual({ rewardValue: offer[0].rewardValue, minimumSpend: offer[0].minimumSpend,
    windowMonths: offer[0].windowMonths, windowDays: offer[0].windowDays },
  { rewardValue: "60000", minimumSpend: "4000.00", windowMonths: null, windowDays: 90 },
  "the exact 90-day source window is retained rather than rounded to three months");
  assert.equal(offer[0].applicability.state, "unknown");
  assert.equal(result.source.sourceAsOf, null,
    "an APR index date is not promoted to a source edition or benefit effective date");
  assert.ok(result.cardRewardProgram.terms.rewardRate.candidates.some((rate) => rate.rewardUnits === "1.5"));
  assert.ok(result.cardRewardProgram.terms.rewardRate.candidates.some((rate) => rate.rewardUnits === "2"));
  assert.equal(result.cardRewardProgram.terms.refundTreatment.state, "observed_unconfirmed");
  assert.equal(result.cardRewardProgram.terms.eligibility.state, "observed_unconfirmed");
  assert.equal(result.cardRewardProgram.terms.exclusions.state, "observed_unconfirmed");
  assert.equal(result.cardRewardProgram.terms.expiration.state, "observed_unconfirmed");

  const byId = new Map(result.candidates.map((candidate) => [candidate.benefitId, candidate]));
  const airline = byId.get("airline-incidental-credit");
  const security = byId.get("airport-security-credit");
  assert.ok(airline.terms.amountSchedule.candidates.some((candidate) =>
    candidate.amountMinor === "10000" && candidate.cadence === "calendar_annual"));
  assert.ok(security.terms.amountSchedule.candidates.some((candidate) =>
    candidate.amountMinor === "10000" && candidate.cadence === "every_4_years"));
  assert.ok(airline.terms.exclusions.candidates.some((clause) => clause.includes("gift cards")));
  assert.equal(airline.terms.applicability.state, "unknown");
});

test("A1-ISSUER-SOURCE-EXACT-PRODUCT-05: official 90-day offer evidence persists into one private review record", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const product = getCardCatalogProductById("us-bank-of-america-premium-rewards");
  const sources = issuerBenefitSourceCandidates(product);
  const disclosureUrl = "https://secure.bankofamerica.com/apply-now-services/credit-cards/rest/get-disclosures/v1/usa/show-in-browser?cId=4079490&isMobile=true&locale=en_US&poCd=57";
  const cardRef = randomUUID();
  const sourceText = [
    "Bonus Points Offer",
    "You will qualify for 60,000 bonus points if you use your new credit card account to make purchase transactions totaling at least $4,000 that post within 90 days of the account open date.",
    "Airline Incidental Statement Credit",
    "Up to $100 in statement credits each calendar year for qualifying airline incidental fee transactions with select U.S. domestic carriers.",
    "Airport Security Statement Credit",
    "Up to $100 in statement credits per account every four years for TSA PreCheck or Global Entry application fees.",
  ].join("\n");
  const walletRepository = createWalletRepository(db, createPayloadCryptor({
    activeKeyId: "bofa-issuer-review-test", resolveKey: () => Buffer.alloc(32, 0x70),
  }));
  try {
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: { id: cardRef, lifecycle: "active", catalogProductId: product.id,
        catalogSnapshotVersion: getCardCatalogMetadata().version }, clientActionId: randomUUID(), now: NOW,
    });
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async (url) => {
        assert.ok(sources.includes(String(url)), `unexpected issuer source request: ${url}`);
        return new Response(sourceText, { status: 200, headers: { "content-type": "text/plain" } });
      },
    });
    assert.equal((await worker.runOneTick({ now: NOW })).kind, "catalog_benefit_preparation");
    let acquisitions = 0;
    for (let tick = 0; tick < sources.length + 2; tick += 1) {
      const result = await worker.runOneTick({ now: new Date(Date.parse(NOW) + tick).toISOString() });
      if (!result.attempted) break;
      assert.equal(result.success, true, JSON.stringify(result));
      acquisitions += 1;
    }
    assert.equal(acquisitions, sources.length, "all pinned sources are fetched without owner record creation");

    const snapshot = db.prepare(`SELECT structured_terms_json AS termsJson FROM issuer_benefit_term_snapshots
      WHERE product_id = ? AND source_url = ? ORDER BY captured_at DESC LIMIT 1`).get(product.id, disclosureUrl);
    assert.ok(snapshot, "the product disclosure is persisted as an issuer source snapshot");
    const terms = JSON.parse(snapshot.termsJson);
    const offer = terms.cardRewardProgram.terms.acquisitionOffers.candidates[0];
    assert.deepEqual({ rewardValue: offer.rewardValue, minimumSpend: offer.minimumSpend,
      windowMonths: offer.windowMonths, windowDays: offer.windowDays, applicability: offer.applicability.state },
    { rewardValue: "60000", minimumSpend: "4000.00", windowMonths: null, windowDays: 90, applicability: "unknown" });

    const reviews = walletRepository.listWalletRecords(owner, { recordType: "bonus_contract", limit: 50 })
      .filter((record) => record.data.accountRef === cardRef && record.data.catalogHint?.kind === "issuer_acquisition_offer_review");
    assert.equal(reviews.length, 1, "offer evidence creates one deterministic private review record");
    assert.equal(reviews[0].data.ownerConfirmedTerms, false);
    assert.equal(reviews[0].data.catalogHint.windowMonths, null);
    assert.equal(reviews[0].data.catalogHint.windowDays, 90,
      "the owner review preserves the exact day window and never rounds it to months");
    assert.equal(reviews[0].data.catalogHint.issuerOffers.candidates[0].minimumSpendMinor, 400000);
    assert.equal(reviews[0].data.catalogHint.issuerOffers.applicability, "unknown");
    const replay = await worker.runOneTick({ now: "2026-12-08T12:00:00.000Z" });
    assert.equal(replay.attempted, false, "the persisted sources do not re-create the bonus review on replay");
    assert.equal(walletRepository.listWalletRecords(owner, { recordType: "bonus_contract", limit: 50 })
      .filter((record) => record.data.accountRef === cardRef && record.data.catalogHint?.kind === "issuer_acquisition_offer_review").length, 1);
  } finally {
    close();
  }
});

test("current Bilt Card 2.0 issuer terms cannot be attached to the legacy Wells Fargo Bilt catalog product", () => {
  const legacyProduct = getCardCatalogProductById("us-wells-fargo-bilt");
  const currentBiltTerms = "https://www.biltrewards.com/terms/bilt-card-offer-terms";
  assert.equal(isIssuerBenefitSourceUrl(currentBiltTerms, legacyProduct.issuerId, legacyProduct.id), false);
  assert.equal(isIssuerBenefitSourceProductRelevant(legacyProduct, currentBiltTerms), false);
  assert.deepEqual(issuerBenefitSourceCandidates(legacyProduct), [],
    "new Bilt product terms must not cross-seed historical Wells Fargo card terms");
});

test("pinned benefit-catalog source coverage remains explicit and measurable", () => {
  const catalog = JSON.parse(readFileSync(new URL("../../packages/modules/wallet/catalog/us-credit-products-opencard-db-0.4.2.json", import.meta.url), "utf8"));
  const projections = catalog.products.map((raw) => getCardCatalogProductById(raw.id));
  const products = projections.filter((product) => product?.benefits.length);
  const sourceScopeExclusions = projections.filter((product) => product?.sourceScopeNote);
  const candidates = products.filter((product) => issuerBenefitSourceCandidates(product).length > 0);
  assert.equal(products.length, 240);
  assert.equal(candidates.length, 240);
  assert.equal(products.length - candidates.length, 0,
    "all projected benefit products have at least one allowlisted product-specific source candidate");
  assert.deepEqual(sourceScopeExclusions.map((product) => product.id).sort(), [
    "us-barclays-arrival", "us-barclays-arrival-plus", "us-barclays-cashforward",
    "us-barclays-diamond-resorts-international", "us-barclays-uber-visa", "us-chase-fairmont", "us-wells-fargo-bilt",
  ], "seven raw catalog benefit products are excluded for unavailable, historical, or version-mismatched term sources");
});

test("verified issuer tracking redirects are fetched and persisted without their query identifiers", () => {
  const routes = [
    ["us-bank-of-america-business-advantage-customized-cash", "https://www.bankofamerica.com/smallbusiness/credit-cards/products/cash-rewards-business-credit-card", "https://business.bankofamerica.com/en/credit-cards/business-advantage-customized-cash-rewards"],
    ["us-bank-of-america-business-advantage-travel-rewards", "https://www.bankofamerica.com/smallbusiness/credit-cards/products/travel-rewards-business-credit-card", "https://business.bankofamerica.com/en/credit-cards/business-advantage-travel-rewards"],
    ["us-bank-of-america-business-advantage-unlimited-cash", "https://www.bankofamerica.com/smallbusiness/credit-cards/products/unlimited-cash-rewards-business-credit-card", "https://business.bankofamerica.com/en/credit-cards/business-advantage-unlimited-cash-rewards"],
    ["us-usaa-eagle-navigator-visa-signature", "https://www.usaa.com/banking/credit-cards-public/rewards/travel-eagle-navigator/?akredirect=true", "https://www.usaa.com/banking/credit-cards-public/rewards/travel-eagle-navigator/"],
    ["us-wells-fargo-active-cash", "https://creditcards.wellsfargo.com/active-cash-credit-card/?sub_channel=WEB&vendor_code=WF", "https://creditcards.wellsfargo.com/active-cash-credit-card/"],
    ["us-wells-fargo-signify-business-cash", "https://creditcards.wellsfargo.com/business-credit-cards/signify-business-cash-credit-card?sub_channel=WEB&vendor_code=WF", "https://creditcards.wellsfargo.com/business-credit-cards/signify-business-cash-credit-card"],
  ];
  for (const [productId, redirectTarget, canonicalUrl] of routes) {
    assert.equal(canonicalIssuerBenefitSourceUrl(redirectTarget, productId), canonicalUrl, productId);
    assert.equal(canonicalIssuerBenefitSourceUrl(`${canonicalUrl}?unexpected=1`, productId), null,
      `${productId} does not accept unrecognized source query parameters`);
  }
  assert.equal(canonicalIssuerBenefitSourceUrl(
    "https://www.usaa.com/banking/credit-cards-public/rewards/travel-eagle-navigator/?akredirect=false",
    "us-usaa-eagle-navigator-visa-signature"), null, "the USAA redirect parameter value is exact-pinned");
});

test("observed Princess and Choice Privileges routes canonicalize only for the pinned products", () => {
  const princess = getCardCatalogProductById("us-barclays-princess-rewards-visa");
  const princessCurrent = "https://cards.barclaycardus.com/banking/credit-card/princess/visa-signature/co-brand-partner-site/fa2c9fe2-570f-4194-83e3-8db3ed2700b7/";
  assert.deepEqual(issuerBenefitSourceCandidates(princess), [princessCurrent]);
  assert.equal(canonicalIssuerBenefitSourceUrl(
    "https://cards.barclaycardus.com/banking/credit-card/princess/visa-signature/co-brand-partner-site/fa2c9fe2-570f-4194-83e3-8db3ed2700b7/?proveEnabled=false",
    princess.id), princessCurrent);
  assert.equal(canonicalIssuerBenefitSourceUrl(`${princessCurrent}?proveEnabled=true`, princess.id), null,
    "an unobserved Princess query remains blocked");
  assert.equal(isIssuerBenefitSourceProductRelevant(getCardCatalogProductById("us-barclays-frontier-business"), princessCurrent), false,
    "the card-specific route cannot be reused by another Barclays product");

  const choiceRoute = "https://creditcards.wellsfargo.com/wells-fargo-choice-privileges-credit-cards";
  for (const productId of ["us-wells-fargo-choice-privileges", "us-wells-fargo-choice-privileges-select"]) {
    const product = getCardCatalogProductById(productId);
    assert.deepEqual(issuerBenefitSourceCandidates(product), [choiceRoute], productId);
    assert.equal(canonicalIssuerBenefitSourceUrl(
      `${choiceRoute}?sub_channel=WEB&vendor_code=WF`, productId), choiceRoute, productId);
    assert.equal(canonicalIssuerBenefitSourceUrl(`${choiceRoute}/`, productId), choiceRoute,
      `${productId} canonicalizes the observed slash redirect`);
    assert.equal(canonicalIssuerBenefitSourceUrl(
      `${choiceRoute}/?sub_channel=WEB&vendor_code=WF`, productId), choiceRoute,
      `${productId} canonicalizes the observed query-bearing slash route`);
    assert.equal(canonicalIssuerBenefitSourceUrl(`${choiceRoute}?sub_channel=WEB&vendor_code=OTHER`, productId), null,
      `${productId} rejects an unobserved referral value`);
  }
});

test("Bank of America business source aliases canonicalize only to their exact current product pages", async () => {
  const cases = [
    ["us-bank-of-america-business-advantage-customized-cash", "https://business.bankofamerica.com/en/credit-cards/business-advantage-customized-cash-rewards"],
    ["us-bank-of-america-business-advantage-travel-rewards", "https://business.bankofamerica.com/en/credit-cards/business-advantage-travel-rewards"],
    ["us-bank-of-america-business-advantage-unlimited-cash", "https://business.bankofamerica.com/en/credit-cards/business-advantage-unlimited-cash-rewards"],
  ];
  for (const [productId, sourceUrl] of cases) {
    const product = getCardCatalogProductById(productId);
    assert.deepEqual(issuerBenefitSourceCandidates(product), [sourceUrl], `${productId} deduplicates to its current official product page`);
    assert.equal(isIssuerBenefitSourceProductRelevant(product, sourceUrl), true, productId);
    assert.equal(canonicalIssuerBenefitSourceUrl(`${sourceUrl}?unexpected=1`, productId), null,
      `${productId} rejects unrelated source queries`);
  }

  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-bofa-business-canonical-test", resolveKey: () => Buffer.alloc(32, 0x62) });
  const walletRepository = createWalletRepository(db, cryptor);
  const product = getCardCatalogProductById(cases[0][0]);
  const sourceUrl = cases[0][1];
  const cardRef = randomUUID();
  try {
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: { id: cardRef, lifecycle: "active", catalogProductId: product.id,
        catalogSnapshotVersion: getCardCatalogMetadata().version }, clientActionId: randomUUID(), now: NOW,
    });
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async (url) => {
        assert.equal(String(url), sourceUrl, "the stale catalog alias is fetched through its exact current official page");
        return new Response(`<html><body><h2>${product.benefits[0].title}</h2><p>Current public card terms require review for each account.</p></body></html>`, {
          status: 200, headers: { "content-type": "text/html" },
        });
      },
    });
    assert.equal((await worker.runOneTick({ now: NOW })).kind, "catalog_benefit_preparation");
    assert.equal((await worker.runOneTick({ now: NOW })).success, true);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots WHERE product_id = ? AND source_url = ?")
      .get(product.id, sourceUrl).count, 1, "the encrypted worker snapshot retains only the verified current product route");
  } finally {
    close();
  }
});

test("issuer benefit worker persists the clean URL after fetching the exact USAA tracking redirect", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-tracking-redirect-test", resolveKey: () => Buffer.alloc(32, 0x61) });
  const walletRepository = createWalletRepository(db, cryptor);
  const product = getCardCatalogProductById("us-usaa-eagle-navigator-visa-signature");
  const sourceUrl = issuerBenefitSourceCandidates(product)[0];
  const cardRef = randomUUID();
  const requested = [];
  try {
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: { id: cardRef, lifecycle: "active", catalogProductId: product.id,
        catalogSnapshotVersion: getCardCatalogMetadata().version }, clientActionId: randomUUID(), now: NOW,
    });
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async (url) => {
        requested.push(String(url));
        if (requested.length === 1) return new Response(null, { status: 302, headers: { location: `${sourceUrl}?akredirect=true` } });
        assert.equal(String(url), `${sourceUrl}?akredirect=true`, "only the issuer's exact verified redirect target is requested");
        return new Response(`<html><body><h2>${product.benefits[0].title}</h2><p>Public benefit terms remain unconfirmed for this cardholder.</p></body></html>`, {
          status: 200, headers: { "content-type": "text/html" },
        });
      },
    });
    assert.equal((await worker.runOneTick({ now: NOW })).kind, "catalog_benefit_preparation");
    const acquired = await worker.runOneTick({ now: NOW });
    assert.equal(acquired.success, true, JSON.stringify(acquired));
    assert.deepEqual(requested, [sourceUrl, `${sourceUrl}?akredirect=true`]);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots WHERE product_id = ? AND source_url = ?")
      .get(product.id, sourceUrl).count, 1, "the canonical query-free URL is persisted as the source identity");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots WHERE product_id = ? AND source_url LIKE '%?%'")
      .get(product.id).count, 0, "redirect tracking parameters never enter evidence provenance");
  } finally {
    close();
  }
});

test("persisted cross-card issuer snapshots are excluded and counted instead of contaminating benefit terms", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-product-scope-test", resolveKey: () => Buffer.alloc(32, 0x4c) });
  const walletRepository = createWalletRepository(db, cryptor);
  const product = getCardCatalogProductById("us-chase-sapphire-reserve");
  const benefit = product.benefits.find((item) => item.id === "global-entry-tsa");
  const preferredUrl = "https://www.chase.com/sapphire-cards/personal/preferred";
  const [reserveUrl] = issuerBenefitSourceCandidates(product);
  const cardRef = randomUUID();
  const benefitRef = catalogBenefitDraftCommands({ accountRef: cardRef, productId: product.id, now: NOW })
    .drafts.find((draft) => draft.data.catalogHint.benefitId === benefit.id).recordRef;
  const legacySourceId = createHash("sha256").update("legacy-preferred-for-reserve-test").digest("hex");
  const wrongBody = `${benefit.title}\nReceive a $999 statement credit each calendar year for eligible accounts. Effective on 2026-01-01 and valid through 2026-12-31.`;
  const wrongHash = createHash("sha256").update(wrongBody).digest("hex");
  try {
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: { id: cardRef, lifecycle: "active", catalogProductId: product.id,
        catalogSnapshotVersion: getCardCatalogMetadata().version }, clientActionId: randomUUID(), now: NOW,
    });
    assert.equal((await createIssuerBenefitIntelligenceWorker(db, { walletRepository,
      fetchImpl: async () => new Response("unexpected", { status: 500 }) }).runOneTick({ now: NOW })).kind,
    "catalog_benefit_preparation");
    db.prepare(`INSERT INTO issuer_benefit_source_state
      (source_id, issuer_id, product_id, source_url, last_attempt_at, last_success_at, next_attempt_at,
        last_content_sha256, last_error_code, updated_at, discovered_from_url)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`)
      .run(legacySourceId, product.issuerId, product.id, preferredUrl, NOW, NOW, "2026-12-14T12:00:00.000Z",
        wrongHash, NOW, reserveUrl);
    const legacyTerms = extractIssuerBenefitIntelligence({ sourceText: wrongBody, sourceUrl: preferredUrl,
      issuerId: product.issuerId, productId: product.id, benefits: product.benefits,
      capturedAt: NOW, contentSha256: wrongHash, discoveredFromUrl: reserveUrl });
    db.prepare(`INSERT INTO issuer_benefit_term_snapshots
      (snapshot_id, source_id, issuer_id, product_id, source_url, content_sha256, captured_at,
        source_as_of, parser_version, structured_terms_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`)
      .run(randomUUID(), legacySourceId, product.issuerId, product.id, preferredUrl, wrongHash, NOW,
        ISSUER_BENEFIT_INTELLIGENCE_VERSION, JSON.stringify(legacyTerms));

    const worker = createIssuerBenefitIntelligenceWorker(db, { walletRepository,
      fetchImpl: async (url) => {
        assert.equal(String(url), reserveUrl);
        return new Response(`<html><body><h2>${benefit.title}</h2><p>Receive up to $120 as a statement credit once every four years. Effective on 2026-01-01 and valid through 2029-12-31.</p></body></html>`,
          { status: 200, headers: { "content-type": "text/html" } });
      } });
    const acquired = await worker.runOneTick({ now: NOW });
    assert.equal(acquired.success, true);
    const projected = walletRepository.readWalletRecord(owner, benefitRef).data.catalogHint.issuerTerms;
    const schedules = projected.terms.amountSchedule.candidates;
    assert.ok(schedules.some((item) => item.amountMinor === "12000" && item.sourceUrl === reserveUrl));
    assert.equal(schedules.some((item) => item.amountMinor === "99900"), false,
      "a legacy snapshot from a sibling card is not merged even if its text matches this benefit title");
    assert.equal(projected.sources.some((source) => source.url === preferredUrl), false);
    assert.equal(projected.coverage.excludedUnrelatedSourceCount, 1,
      "the excluded source remains visible as a source-scope limitation");
  } finally {
    close();
  }
});

test("worker discovers, persists, and attributes issuer-linked benefit terms without following untrusted links", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-linked-source-test", resolveKey: () => Buffer.alloc(32, 0x4b) });
  const walletRepository = createWalletRepository(db, cryptor);
  const product = getCardCatalogProductById("us-alliant-visa-signature-cashback");
  const benefit = product.benefits[0];
  const [rootUrl] = issuerBenefitSourceCandidates(product);
  const emptyUrl = new URL("/credit-cards/visa-signature-cashback/card-benefits/a-empty", rootUrl).toString();
  const termsUrl = new URL("/credit-cards/visa-signature-cashback/card-benefits/guide", rootUrl).toString();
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
          <a href="/credit-cards/visa-signature-cashback/card-benefits/a-empty">Benefit Terms</a>
          <a href="/credit-cards/visa-signature-cashback/card-benefits/guide">Guide to Benefits</a>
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

test("Chase Sapphire Reserve current benefit sections retain separate amount, cadence, enrollment, merchant, and deadline evidence", () => {
  const product = getCardCatalogProductById("us-chase-sapphire-reserve");
  const sourceUrl = "https://www.chase.com/sapphire-cards/personal/reserve";
  const sourceText = [
    "IHG One Rewards Platinum Elite status",
    "Hotel stays just got even better. Chase Sapphire Reserve cardmembers are rewarded with complimentary IHG ® Platinum Elite status until December 31, 2027. *",
    "Activate your benefit by linking your IHG One Rewards membership in the Benefits section of your account on chase.com or the Chase Mobile app. *",
    "Apple TV and Apple Music, worth $324 annually",
    "Get complimentary subscriptions to Apple TV * and Apple Music * through June 22, 2027, a value of $324 annually.",
    "Find the Apple TV and Apple Music offers and follow the prompts to link your Apple ID.",
    "$540 in total value with DoorDash",
    "Up to $420 annually in monthly DoorDash promos.",
    "Get up to $35 each month to spend on DoorDash, which includes a $15 monthly promo to spend on any qualifying DoorDash order and two $10 promos each month to save on groceries, daily essentials and more. *",
    "From ordering your favorite takeout to restocking your groceries, your complimentary DashPass membership, worth $120 annually, includes $0 delivery fees and reduced service fees on eligible DoorDash orders for a minimum of one year. Activate by December 31, 2029. *",
    "Up to $300 in annual credits",
    "Get up to $300 in annual statement credits on concert and event tickets purchased on StubHub and viagogo. *",
    "Get up to $150 in statement credits from January 1 through June 30, and again from July 1 through December 31 for a maximum of $300 annually for purchases on StubHub.com and viagogo.com. Activation required.",
    "$120 and 5x total points on Lyft rides",
    "You already earn 1x points on all your purchases, but with Lyft, you’ll receive an extra 4x bonus points on eligible Lyft rides through September 30, 2027. *",
    "Get access to up to $10 in monthly in-app credits, up to $120 annually, to use on Lyft rides through September 30, 2027. *",
    "10x points and $120 annual credit",
    "Earn 10x points on eligible Peloton hardware and accessory purchases, up to 50,000 total points. *",
    "Get up to $120 in annual statement credits towards Peloton memberships, including All-Access Membership, Rental, App One, App+, Guide or Strength+. *",
    "Activation required.",
  ].join("\n");
  const result = extractIssuerBenefitIntelligence({
    sourceText, sourceUrl, issuerId: "chase", productId: product.id, benefits: product.benefits,
    capturedAt: NOW, mediaType: "text/plain",
  });
  const byId = new Map(result.candidates.map((candidate) => [candidate.benefitId, candidate]));
  const expected = [
    "ihg-platinum-status", "apple-subscriptions", "doordash-membership", "doordash-promos",
    "stubhub-credit", "lyft-ride-credit-points", "peloton-credit-points",
  ];
  for (const benefitId of expected) assert.ok(byId.get(benefitId)?.matchedPassageCount >= 1, benefitId);

  const ihg = byId.get("ihg-platinum-status").terms;
  assert.equal(ihg.effectiveTo.value, "2027-12-31");
  assert.equal(ihg.enrollmentRequirement.value, "required");
  assert.equal(ihg.applicability.state, "unknown");

  const apple = byId.get("apple-subscriptions").terms;
  assert.equal(apple.enrollmentRequirement.value, "required");
  assert.equal(apple.effectiveTo.value, "2027-06-22");
  assert.equal(apple.enrollmentDeadline.state, "unknown", "a source end date is not misreported as an activation deadline");

  const doorDash = byId.get("doordash-promos").terms;
  assert.ok(doorDash.amountSchedule.candidates.some((item) => item.amountMinor === "1500" && item.cadence === "monthly"));
  assert.ok(doorDash.merchantConstraints.candidates.some((clause) => /qualifying DoorDash order/i.test(clause)));

  const dashPass = byId.get("doordash-membership").terms;
  assert.equal(dashPass.enrollmentRequirement.value, "required");
  assert.equal(dashPass.enrollmentDeadline.value, "2029-12-31");
  assert.equal(dashPass.applicability.state, "unknown");

  const stubhub = byId.get("stubhub-credit").terms;
  assert.equal(stubhub.enrollmentRequirement.value, "required");
  assert.equal(stubhub.effectiveTo.state, "unknown", "no end date is inferred from another source or the fetch date");
  assert.ok(stubhub.amountSchedule.candidates.some((item) => item.amountMinor === "15000" && item.cadence === "calendar_half_1"));

  const lyft = byId.get("lyft-ride-credit-points").terms;
  assert.equal(lyft.effectiveTo.value, "2027-09-30");
  assert.ok(lyft.amountSchedule.candidates.some((item) => item.amountMinor === "1000" && item.cadence === "monthly"));
  assert.ok(lyft.rewardRate.candidates.some((item) => item.multiplier === "5"));

  const peloton = byId.get("peloton-credit-points").terms;
  assert.equal(peloton.enrollmentRequirement.value, "required");
  assert.equal(peloton.effectiveTo.state, "unknown");
  assert.ok(peloton.amountSchedule.candidates.some((item) => item.amountMinor === "12000" && item.cadence === "annual_unspecified"));
  assert.ok(peloton.rewardRate.candidates.some((item) => item.multiplier === "10" && item.capUnits === "50000"));
  assert.ok(peloton.merchantConstraints.candidates.some((clause) => /eligible Peloton hardware/i.test(clause)));
  assert.equal(peloton.applicability.state, "unknown");
});

test("issuer activation deadlines survive worker reconciliation into the encrypted benefit projection", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-enrollment-deadline-test", resolveKey: () => Buffer.alloc(32, 0x63) });
  const walletRepository = createWalletRepository(db, cryptor);
  const product = getCardCatalogProductById("us-chase-sapphire-reserve");
  const sourceUrl = issuerBenefitSourceCandidates(product)[0];
  const cardRef = randomUUID();
  try {
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: { id: cardRef, lifecycle: "active", catalogProductId: product.id,
        catalogSnapshotVersion: getCardCatalogMetadata().version }, clientActionId: randomUUID(), now: NOW,
    });
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async (url) => {
        assert.equal(String(url), sourceUrl);
        return new Response(`<html><body><h2>Chase Sapphire Reserve</h2>
          <h3>DoorDash DashPass Membership</h3>
          <p>Activate your complimentary DashPass membership by December 31, 2029.</p>
          </body></html>`, { status: 200, headers: { "content-type": "text/html" } });
      },
    });
    assert.equal((await worker.runOneTick({ now: NOW })).kind, "catalog_benefit_preparation");
    const acquired = await worker.runOneTick({ now: NOW });
    assert.equal(acquired.success, true, JSON.stringify(acquired));
    const draft = walletRepository.listWalletRecords(owner, { recordType: "benefit", limit: 50 })
      .find((record) => record.data.accountId === cardRef && record.data.catalogHint?.benefitId === "doordash-membership");
    assert.ok(draft, "the benefit worker reconciles the catalog outline without manual record creation");
    const deadline = draft.data.catalogHint.issuerTerms.terms.enrollmentDeadline;
    assert.equal(deadline.value, "2029-12-31");
    assert.equal(deadline.state, "observed_unconfirmed");
    assert.ok(deadline.evidence.some((item) => item.quote.includes("Activate your complimentary DashPass membership by December 31, 2029")));
    assert.equal(draft.data.catalogHint.issuerTerms.applicability.state, "unknown",
      "public source acquisition does not decide personalized account enrollment");
  } finally {
    close();
  }
});

test("issuer-specific source fixtures persist scoped benefit schedules across Amex, Citi, and Capital One", async () => {
  const scenarios = [
    {
      productId: "us-amex-platinum", benefitId: "hotel-fine-hotels",
      passage: "Receive a $100 statement credit each calendar year plus a $250 property credit for each qualifying hotel stay. Effective on 2026-01-01 and valid through 2026-12-31.",
      schedules: [
        { amountMinor: "10000", currency: "USD", kind: "statement_credit", cadence: "calendar_annual" },
        { amountMinor: "25000", currency: "USD", kind: "merchant_credit", cadence: null, scope: "each qualifying hotel stay" },
      ],
    },
    {
      productId: "us-amex-platinum", benefitId: "uber-cash",
      passage: "Receive $15 in Uber Cash each month, plus a separate $20 in December. Effective on 2026-01-01 and valid through 2026-12-31.",
      schedules: [
        { amountMinor: "1500", currency: "USD", kind: "closed_loop_cash", cadence: "monthly" },
        { amountMinor: "2000", currency: "USD", kind: "closed_loop_cash", cadence: "calendar_month_12" },
      ],
    },
    {
      productId: "us-citi-strata-premier", benefitId: "hotel-credit",
      passage: "Receive a $100 statement credit once each calendar year for hotel bookings through Citi Travel. Effective on 2026-01-01 and valid through 2026-12-31.",
      schedules: [{ amountMinor: "10000", currency: "USD", kind: "statement_credit", cadence: "calendar_annual" }],
    },
    {
      productId: "us-capital-one-venture-x", benefitId: "annual-travel-credit",
      passage: "Receive up to $300 in statement credits each calendar year for eligible bookings through Capital One Travel. Effective on 2026-01-01 and valid through 2026-12-31.",
      schedules: [{ amountMinor: "30000", currency: "USD", kind: "statement_credit", cadence: "calendar_annual", scope: "maximum accumulation" }],
    },
  ];

  for (const scenario of scenarios) {
    const { db, principal, close } = fixture();
    const owner = principal();
    const cryptor = createPayloadCryptor({ activeKeyId: "issuer-source-chain-test", resolveKey: () => Buffer.alloc(32, 0x4d) });
    const walletRepository = createWalletRepository(db, cryptor);
    const product = getCardCatalogProductById(scenario.productId);
    assert.ok(product);
    const benefit = product.benefits.find((item) => item.id === scenario.benefitId);
    assert.ok(benefit, `${scenario.productId} catalog benefit is pinned`);
    const [sourceUrl] = issuerBenefitSourceCandidates(product);
    assert.ok(sourceUrl);
    const cardRef = randomUUID();
    const draft = catalogBenefitDraftCommands({ accountRef: cardRef, productId: product.id, now: NOW }).drafts
      .find((item) => item.data.catalogHint.benefitId === benefit.id);
    assert.ok(draft, `${scenario.productId} receives an unknown-terms catalog draft`);
    const requested = [];
    try {
      walletRepository.createWalletRecord(owner, {
        recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
        data: { id: cardRef, lifecycle: "active", catalogProductId: product.id,
          catalogSnapshotVersion: getCardCatalogMetadata().version }, clientActionId: randomUUID(), now: NOW,
      });
      walletRepository.createWalletRecord(owner, {
        recordRef: draft.recordRef, recordType: "benefit", schemaVersion: 1, status: "active",
        data: draft.data, clientActionId: draft.clientActionId, now: NOW,
      });
      const worker = createIssuerBenefitIntelligenceWorker(db, {
        walletRepository,
        fetchImpl: async (url) => {
          requested.push(String(url));
          assert.equal(String(url), sourceUrl);
          return new Response(`<html><body><h2>${benefit.title}</h2><p>${scenario.passage}</p></body></html>`, {
            status: 200, headers: { "content-type": "text/html" },
          });
        },
      });
      const prepared = await worker.runOneTick({ now: NOW });
      assert.equal(prepared.kind, "catalog_benefit_preparation");
      assert.equal(prepared.success, true);
      const acquired = await worker.runOneTick({ now: NOW });
      assert.equal(acquired.success, true, `${scenario.productId} official source candidate persists`);
      assert.deepEqual(requested, [sourceUrl]);

      const snapshot = db.prepare(`SELECT snapshot_id AS snapshotRef, structured_terms_json AS termsJson
        FROM issuer_benefit_term_snapshots WHERE source_url = ?`).get(sourceUrl);
      assert.ok(snapshot, `${scenario.productId} has a persisted source snapshot`);
      const extracted = JSON.parse(snapshot.termsJson).candidates.find((item) => item.benefitId === benefit.id);
      assert.ok(extracted?.matchedPassageCount > 0);
      assert.deepEqual(extracted.terms.amountSchedule.value, scenario.schedules,
        `${scenario.productId} schedule is exact and independently asserted`);
      const persisted = walletRepository.readWalletRecord(owner, draft.recordRef);
      assert.ok(persisted.version > 1, `${scenario.productId} worker persisted the encrypted benefit projection`);
      assert.equal(persisted.data.catalogHint.issuerTerms.terms.amountSchedule.state, "observed_unconfirmed");
      assert.deepEqual(persisted.data.catalogHint.issuerTerms.terms.amountSchedule.value, scenario.schedules);
      assert.equal(persisted.data.catalogHint.issuerTerms.applicability.state, "unknown");
      assert.equal(persisted.data.catalogHint.issuerTerms.terms.amountSchedule.evidence[0].snapshotRef, snapshot.snapshotRef);
    } finally {
      close();
    }
  }
});

test("compatible cross-source partial schedules deduplicate while conflicting scopes remain separate", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-cross-source-schedule-test", resolveKey: () => Buffer.alloc(32, 0x52) });
  const walletRepository = createWalletRepository(db, cryptor);
  const product = getCardCatalogProductById("us-amex-gold");
  const benefit = product.benefits.find((item) => item.id === "uber-cash-credit");
  const urls = issuerBenefitSourceCandidates(product);
  assert.equal(urls.length, 2);
  const passages = new Map([
    [urls[0], `<html><body><h2>Uber Cash</h2><p>American Express Gold Card Members get $10 in Uber Cash each month to use on orders and rides in the U.S. when an Amex Card is selected for the transaction. (That’s up to $120 Uber Cash annually.) Just add your Card to your Uber account to start getting your monthly Uber Cash.</p></body></html>`],
    [urls[1], `<html><body><h2>$120 Uber Cash</h2><p>Get $10 in Uber Cash each month when you add your Gold Card to your Uber account.</p><p>You can use your Uber Cash on orders and rides with Uber in the U.S. when you select an Amex Card for your transaction.</p></body></html>`],
  ]);
  const cardRef = randomUUID();
  const draft = catalogBenefitDraftCommands({ accountRef: cardRef, productId: product.id, now: NOW }).drafts
    .find((item) => item.data.catalogHint.benefitId === benefit.id);
  try {
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: { id: cardRef, lifecycle: "active", catalogProductId: product.id,
        catalogSnapshotVersion: getCardCatalogMetadata().version }, clientActionId: randomUUID(), now: NOW,
    });
    walletRepository.createWalletRecord(owner, {
      recordRef: draft.recordRef, recordType: "benefit", schemaVersion: 1, status: "active",
      data: draft.data, clientActionId: draft.clientActionId, now: NOW,
    });
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async (url) => {
        const text = passages.get(String(url));
        assert.ok(text, "worker fetches only the two allowlisted official product sources");
        return new Response(text, { status: 200, headers: { "content-type": "text/html" } });
      },
    });
    assert.equal((await worker.runOneTick({ now: NOW })).kind, "catalog_benefit_preparation");
    for (const url of urls) {
      const acquired = await worker.runOneTick({ now: NOW });
      assert.equal(acquired.success, true, `${url} is persisted before terms projection`);
    }

    const persisted = walletRepository.readWalletRecord(owner, draft.recordRef);
    const schedule = persisted.data.catalogHint.issuerTerms.terms.amountSchedule;
    assert.equal(schedule.state, "unknown",
      "fresh captures do not become effective terms when neither issuer page gives an effective date");
    assert.equal(schedule.value, null);
    const annual = schedule.candidates.filter((item) => item.amountMinor === "12000");
    assert.equal(annual.length, 1, "a generic exact-value headline reconciles with the sole compatible explicit annual cap");
    assert.equal(annual[0].cadence, "annual_unspecified");
    assert.equal(annual[0].scope, "maximum accumulation");
    assert.equal(annual[0].supportingSources.length, 2, "both official source snapshots remain attributable");
    const monthly = schedule.candidates.filter((item) => item.amountMinor === "1000");
    assert.equal(monthly.length, 1, "matching monthly schedules are deduplicated across issuer pages");
    assert.equal(monthly[0].cadence, "monthly");
    assert.equal(monthly[0].supportingSources.length, 2);
    const evidenceSnapshots = new Set(schedule.evidence.map((item) => item.snapshotRef));
    assert.equal(evidenceSnapshots.size, 2, "stored field evidence points to both immutable source snapshots");
    const enrollment = persisted.data.catalogHint.issuerTerms.terms.enrollmentRequirement;
    assert.equal(enrollment.state, "observed_unconfirmed");
    assert.equal(enrollment.value, "required", "the worker persists the linked-account setup condition for review");
    assert.ok(enrollment.evidence.some((item) => item.snapshotRef), "the setup condition retains immutable source provenance");
    const merchant = persisted.data.catalogHint.issuerTerms.terms.merchantConstraints;
    assert.equal(merchant.state, "observed_unconfirmed");
    assert.ok(merchant.candidates.some((clause) => /orders and rides with Uber in the U\.S\./i.test(clause)),
      "the worker persists the exact merchant and territory boundary for downstream review");
    assert.equal(persisted.data.catalogHint.issuerTerms.applicability.state, "unknown");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots WHERE product_id = ?").get(product.id).count, 2);

    const beforeReplayVersion = persisted.version;
    for (const url of urls) {
      const replay = await worker.runOneTick({ now: "2026-12-14T12:00:00.000Z" });
      assert.equal(replay.success, true);
      assert.equal(replay.changed, false, `${url} unchanged bytes do not create a new terms revision`);
    }
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots WHERE product_id = ?").get(product.id).count, 2);
    assert.equal(walletRepository.readWalletRecord(owner, draft.recordRef).version, beforeReplayVersion,
      "replaying the two fresh source pages is idempotent for persisted wallet records");

    passages.set(urls[0], `<html><body><h2>Uber Cash</h2><p>Receive $120 in Uber Cash per eligible transaction.</p></body></html>`);
    const changedPage = await worker.runOneTick({ now: "2026-12-21T12:00:00.000Z" });
    assert.equal(changedPage.success, true);
    assert.equal(changedPage.changed, true);
    const afterConflict = walletRepository.readWalletRecord(owner, draft.recordRef)
      .data.catalogHint.issuerTerms.terms.amountSchedule;
    const competingAmounts = afterConflict.candidates.filter((item) => item.amountMinor === "12000");
    assert.equal(competingAmounts.length, 3,
      "the historical generic headline, annual maximum, and independently scoped per-transaction term remain separate when profiles conflict");
    assert.ok(competingAmounts.some((item) => item.scope === "maximum accumulation" && item.cadence === "annual_unspecified"));
    assert.ok(competingAmounts.some((item) => item.scope === "per eligible transaction" && item.cadence === null));
    assert.ok(competingAmounts.some((item) => item.scope === undefined && item.cadence === null),
      "a generic older snapshot is not enriched with one of two incompatible newer term profiles");
    assert.equal(afterConflict.state, "unknown", "the changed candidate still lacks an effective date");
  } finally {
    close();
  }
});

test("worker follows only the pinned co-brand legal-document redirect and persists the effective-dated terms", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-partner-redirect-test", resolveKey: () => Buffer.alloc(32, 0x4d) });
  const walletRepository = createWalletRepository(db, cryptor);
  const product = getCardCatalogProductById("us-cb2-visa-signature");
  const sourceUrl = "https://cb2.imprint.co/credit/legal/rewards-terms/en-us";
  const finalUrl = "https://media-assets.imprint.co/partners/cb2/legal/rewards-terms-en";
  const cardRef = randomUUID();
  const requested = [];
  try {
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: { id: cardRef, lifecycle: "active", catalogProductId: product.id,
        catalogSnapshotVersion: getCardCatalogMetadata().version }, clientActionId: randomUUID(), now: NOW,
    });
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async (url) => {
        requested.push(String(url));
        if (String(url) === sourceUrl) return new Response(null, { status: 301, headers: { location: finalUrl } });
        if (String(url) !== finalUrl) throw new Error("unexpected_product_source");
        return new Response(`<html><body><h1>CB2 Visa Signature Credit Card Rewards Program Terms</h1>
          <h2>${product.benefits[0].title}</h2>
          <p>Eligible purchases earn Reward Dollars. No enrollment is required. Effective from January 1, 2026 and expires on December 31, 2026.</p>
          <p>Returned purchases reverse Reward Dollars. Personal eligibility depends on the cardholder account.</p>
        </body></html>`, { status: 200, headers: { "content-type": "text/html" } });
      },
    });
    const prepared = await worker.runOneTick({ now: NOW });
    assert.equal(prepared.kind, "catalog_benefit_preparation");
    const acquisition = await worker.runOneTick({ now: NOW });
    assert.equal(acquisition.success, true, JSON.stringify(acquisition));
    assert.deepEqual(requested, [sourceUrl, finalUrl]);
    const snapshot = db.prepare(`SELECT source_url AS sourceUrl, structured_terms_json AS termsJson
      FROM issuer_benefit_term_snapshots WHERE product_id = ?`).get(product.id);
    assert.equal(snapshot.sourceUrl, finalUrl, "the immutable snapshot records the final official document URL");
    const intelligence = JSON.parse(snapshot.termsJson);
    assert.equal(intelligence.source.effectiveDatePolicy, "explicit_source_dates_only");
    assert.equal(intelligence.candidates[0].terms.effectiveFrom.value, "2026-01-01");
    assert.equal(intelligence.candidates[0].terms.effectiveTo.value, "2026-12-31");
    assert.equal(intelligence.candidates[0].terms.enrollmentRequirement.value, "not_required");
    assert.equal(intelligence.candidates[0].terms.applicability.state, "unknown");
    const persisted = walletRepository.listWalletRecords(owner, { recordType: "benefit", limit: 20 })
      .find((record) => record.data.accountId === cardRef && record.data.catalogHint?.productId === product.id);
    assert.ok(persisted, "the benefit projection is persisted through the encrypted wallet repository");
  } finally {
    close();
  }
});

test("worker discovers and persists the exact Chase Disney terms PDF redirect", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-disney-redirect-test", resolveKey: () => Buffer.alloc(32, 0x5c) });
  const walletRepository = createWalletRepository(db, cryptor);
  const product = getCardCatalogProductById("us-chase-disney");
  const productUrl = issuerBenefitSourceCandidates(product)[0];
  const termsUrl = "https://www.chase.com/disneyrewardsterms";
  const pdfUrl = "https://asset.chase.com/content/dam/card/rulesregulations/en/RPC0044_0474_0553.pdf";
  const cardRef = randomUUID();
  const requested = [];
  try {
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: { id: cardRef, lifecycle: "active", catalogProductId: product.id,
        catalogSnapshotVersion: getCardCatalogMetadata().version }, clientActionId: randomUUID(), now: NOW,
    });
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async (url) => {
        const value = String(url);
        requested.push(value);
        if (value === productUrl) return new Response(`<html><body><h1>${product.name}</h1>
          <a href="${termsUrl}">Disney Visa Rewards Terms and Conditions</a></body></html>`, {
          status: 200, headers: { "content-type": "text/html" },
        });
        if (value === termsUrl) return new Response(null, { status: 302, headers: { location: pdfUrl } });
        if (value === pdfUrl) return new Response(`<html><body><h1>Disney Rewards Dollars Terms</h1>
          <p>Disney Visa Cardmembers earn rewards on eligible purchases. Returned purchases reverse rewards.</p>
          </body></html>`, { status: 200, headers: { "content-type": "text/html" } });
        throw new Error("unexpected_product_source");
      },
    });
    const prepared = await worker.runOneTick({ now: NOW });
    assert.equal(prepared.kind, "catalog_benefit_preparation");
    assert.equal((await worker.runOneTick({ now: NOW })).success, true, "the pinned Disney product page is acquired first");
    const terms = await worker.runOneTick({ now: NOW });
    assert.equal(terms.success, true, JSON.stringify(terms));
    assert.deepEqual(requested, [productUrl, termsUrl, pdfUrl]);
    const snapshot = db.prepare(`SELECT source_url AS sourceUrl FROM issuer_benefit_term_snapshots
      WHERE product_id = ? AND source_url = ?`).get(product.id, pdfUrl);
    assert.equal(snapshot.sourceUrl, pdfUrl, "the exact official PDF URL is the persisted evidence identity");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots WHERE source_url LIKE '%?%'")
      .get().count, 0, "no query-bearing route is persisted");
    assert.equal(isIssuerBenefitSourceProductRelevant(getCardCatalogProductById("us-chase-disney-inspire"), pdfUrl), false,
      "the base card's exact redirect cannot be borrowed by another Disney card product");
  } finally {
    close();
  }
});

test("issuer source responses above 12 MiB remain blocked before body reads", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-source-limit-test", resolveKey: () => Buffer.alloc(32, 0x5d) });
  const walletRepository = createWalletRepository(db, cryptor);
  const product = getCardCatalogProductById("us-wells-fargo-choice-privileges");
  const sourceUrl = issuerBenefitSourceCandidates(product)[0];
  const cardRef = randomUUID();
  let bodyRead = false;
  try {
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: { id: cardRef, lifecycle: "active", catalogProductId: product.id,
        catalogSnapshotVersion: getCardCatalogMetadata().version }, clientActionId: randomUUID(), now: NOW,
    });
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async (url) => {
        assert.equal(String(url), sourceUrl);
        return {
          status: 200,
          headers: new Headers({ "content-type": "text/html", "content-length": String(12 * 1024 * 1024 + 1) }),
          body: { getReader: () => ({
            async read() { bodyRead = true; return { done: true, value: undefined }; },
            async cancel() {},
          }) },
        };
      },
    });
    const prepared = await worker.runOneTick({ now: NOW });
    assert.equal(prepared.kind, "catalog_benefit_preparation");
    const acquisition = await worker.runOneTick({ now: NOW });
    assert.equal(acquisition.success, false);
    assert.equal(acquisition.errorCode, "issuer_source_size_limit");
    assert.equal(bodyRead, false, "declared oversize responses are rejected before allocating or reading the body");
  } finally {
    close();
  }
});

test("persisted benefit schedules do not inherit an effective date from a separate eligibility clause", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-clause-date-scope-test", resolveKey: () => Buffer.alloc(32, 0x57) });
  const walletRepository = createWalletRepository(db, cryptor);
  const product = getCardCatalogProductById("us-amex-platinum");
  const sourceUrl = "https://www.americanexpress.com/us/credit-cards/card/platinum/";
  const cardRef = randomUUID();
  const sourceText = `<html><body>
    <h1>$600 Hotel Credit</h1>
    <h2>Benefit Details</h2>
    <p>A statement credit of up to $300 applies semi-annually to prepaid hotel bookings through the issuer portal, with a maximum of $600 per calendar year.</p>
    <p>From January 1, 2027, bookings at this hotel qualify for the credit only when the stay is at least two nights.</p>
    <h4>5X Points on Flights</h4><p>Earn points on eligible flights.</p>
  </body></html>`;
  try {
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: { id: cardRef, lifecycle: "active", catalogProductId: product.id,
        catalogSnapshotVersion: getCardCatalogMetadata().version }, clientActionId: randomUUID(), now: NOW,
    });
    const worker = createIssuerBenefitIntelligenceWorker(db, { walletRepository,
      fetchImpl: async (url) => {
        assert.equal(String(url), sourceUrl);
        return new Response(sourceText, { status: 200, headers: { "content-type": "text/html" } });
      } });
    assert.equal((await worker.runOneTick({ now: NOW })).kind, "catalog_benefit_preparation");
    const acquired = await worker.runOneTick({ now: NOW });
    assert.equal(acquired.success, true, JSON.stringify(acquired));
    const stored = db.prepare(`SELECT structured_terms_json AS termsJson FROM issuer_benefit_term_snapshots
      WHERE product_id = ? AND source_url = ?`).get(product.id, sourceUrl);
    const captured = JSON.parse(stored.termsJson).candidates.find((item) => item.benefitId === "hotel-credit");
    assert.equal(captured.terms.effectiveFrom.state, "unknown",
      "the eligibility-only date must not become a persisted benefit-wide range");
    assert.ok(captured.terms.sourceClauses.candidates.some((clause) => clause.includes("January 1, 2027")));
    assert.ok(captured.terms.amountSchedule.candidates.every((item) => !item.effectiveFrom && !item.effectiveTo));
    const projected = walletRepository.listWalletRecords(owner, { recordType: "benefit", limit: 50 })
      .find((record) => record.data.accountId === cardRef && record.data.catalogHint?.benefitId === "hotel-credit");
    assert.ok(projected);
    assert.equal(projected.data.catalogHint.issuerTerms.terms.effectiveFrom.state, "unknown");
    assert.ok(projected.data.catalogHint.issuerTerms.terms.sourceClauses.candidates.some((clause) =>
      clause.includes("January 1, 2027")));
    const projectedSchedule = projected.data.catalogHint.issuerTerms.terms.amountSchedule;
    assert.equal(projectedSchedule.state, "unknown",
      "an undated schedule cannot become current by borrowing the eligibility rule date");
    assert.ok(projectedSchedule.candidates.every((item) => !item.effectiveFrom && !item.effectiveTo),
      "source projection preserves the dated restriction in its clause, not on the credit cadence");
    assert.equal(projectedSchedule.dated?.length ?? 0, 0,
      "the unrelated date cannot create a persisted dated schedule version");
  } finally {
    close();
  }
});

test("worker persists undated fixed-point awards on held cards and replay stays idempotent", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-reward-units-test", resolveKey: () => Buffer.alloc(32, 0x4e) });
  const walletRepository = createWalletRepository(db, cryptor);
  const product = getCardCatalogProductById("us-barclays-wyndham-rewards-earner-plus");
  const cardRef = randomUUID();
  const sourceUrl = issuerBenefitSourceCandidates(product)[0];
  const sourceText = `<html><body><h2>Anniversary Bonus</h2><p>You will be eligible to receive 15,000 bonus points on an annual basis after paying the annual fee in full and if your Card Account is in Good Standing at the time of fulfillment.</p></body></html>`;
  let fetchCount = 0;
  try {
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: { id: cardRef, lifecycle: "active", catalogProductId: product.id,
        catalogSnapshotVersion: getCardCatalogMetadata().version }, clientActionId: randomUUID(), now: NOW,
    });
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async (url) => {
        assert.equal(String(url), sourceUrl);
        fetchCount += 1;
        return new Response(sourceText, { status: 200, headers: { "content-type": "text/html" } });
      },
    });
    assert.equal((await worker.runOneTick({ now: NOW })).kind, "catalog_benefit_preparation");
    const acquired = await worker.runOneTick({ now: NOW });
    assert.equal(acquired.success, true, JSON.stringify(acquired));
    assert.equal(acquired.matchedBenefits, 1);
    let persisted = walletRepository.listWalletRecords(owner, { recordType: "benefit", limit: 20 })
      .find((record) => record.data.accountId === cardRef && record.data.catalogHint?.benefitId === "anniversary-bonus");
    assert.ok(persisted);
    assert.equal(persisted.data.catalogHint.issuerTerms.terms.rewardUnits.state, "unknown",
      "an undated point award stays a candidate rather than a current household rule");
    assert.deepEqual(persisted.data.catalogHint.issuerTerms.terms.rewardUnits.candidates.map((item) => ({
      rewardUnits: item.rewardUnits, unit: item.unit, cadence: item.cadence,
    })), [{ rewardUnits: "15000", unit: "points", cadence: "annual_unspecified" }]);
    assert.equal(persisted.data.catalogHint.issuerTerms.terms.amountSchedule.state, "unknown");
    const version = persisted.version;
    const replay = await worker.runOneTick({ now: "2026-12-15T12:00:00.000Z" });
    assert.equal(replay.success, true);
    assert.equal(replay.changed, false);
    assert.equal(fetchCount, 2, "the same public source was reacquired after the freshness interval");
    persisted = walletRepository.readWalletRecord(owner, persisted.recordRef);
    assert.equal(persisted.version, version, "identical content does not append another encrypted benefit revision");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots WHERE product_id = ?").get(product.id).count, 1,
      "replay keeps one immutable content snapshot when the source bytes are unchanged");
  } finally {
    close();
  }
});

test("worker persists card-level earning tiers and refund rules once, independently of benefit matches", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-card-rewards-test", resolveKey: () => Buffer.alloc(32, 0x4e) });
  const walletRepository = createWalletRepository(db, cryptor);
  const product = getCardCatalogProductById("us-us-bank-altitude-reserve");
  const faqUrl = "https://rewards.usbank.com/benefits/card/AltitudeReserveBenefits/faqs";
  const sourceUrl = "https://rewards.usbank.com/benefits/card/AltitudeReserveBenefits/program-rules";
  const cardRef = randomUUID();
  const sourceText = [
    "<html><body><h2>Rewards Program</h2><h3>Earning Points</h3>",
    "<p>The account earns 1 Point for every $1 in eligible Net Purchases.</p>",
    "<p>10 Points (1 base and 9 bonus Points) for every $1 spent on prepaid car and hotel reservations in the Travel Center.</p>",
    "<p>5 Points (1 base and 4 bonus Points) for every $1 spent on prepaid flights in the Travel Center.</p>",
    "<p>3 Points (1 base and 2 bonus Points) for every $1 spent on mobile wallet transactions on the first $5,000 each billing cycle. Transactions over $5,000 earn 1 Point for every $1 spent that billing cycle.</p>",
    "<p>3 Points (1 base and 2 bonus Points) for every $1 spent on travel-category purchases.</p>",
    "<p>When a purchase qualifies as both mobile wallet and travel, additional Points are awarded for one type only; the hierarchy is mobile wallet before travel.</p>",
    "<p>Net Purchases equal purchases minus credits and returns posted during the billing cycle.</p>",
    "<p>Points are not awarded for balance transfers, interest, fees, or cash advances.</p>",
    "<p>Points do not expire while the account remains open; account closure causes forfeiture.</p>",
    "<p>The account must be open and in good standing at the billing-cycle close.</p></body></html>",
  ].join("\n");
  const faqText = [
    "<html><body><h2>Earn and Redeem Points</h2>",
    "<p>Earn 1 point per dollar on eligible net purchases while the account is open and in good standing.</p>",
    "<p>Earn 10 points per dollar on prepaid car and hotel reservations booked through the Travel Center.</p>",
    "<p>Earn 5 points per dollar on prepaid flights booked through the Travel Center.</p>",
    "<p>Earn 3 points per dollar on the first $5,000 in mobile wallet purchases each billing cycle; purchases above the cap earn 1 point per dollar.</p>",
    "<p>Net purchases subtract credits and returns posted in the billing cycle.</p>",
    "<p>Subject to applicable law, any remaining points will be lost when an account is closed.</p></body></html>",
  ].join("\n");
  const bodies = new Map([[faqUrl, faqText], [sourceUrl, sourceText]]);
  let fetchCount = 0;
  try {
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: { id: cardRef, lifecycle: "active", catalogProductId: product.id,
        catalogSnapshotVersion: getCardCatalogMetadata().version }, clientActionId: randomUUID(), now: NOW,
    });
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async (url) => {
        const body = bodies.get(String(url));
        assert.ok(body, `unexpected issuer source request: ${url}`);
        fetchCount += 1;
        return new Response(body, { status: 200, headers: { "content-type": "text/html" } });
      },
    });
    assert.equal((await worker.runOneTick({ now: NOW })).kind, "catalog_benefit_preparation");
    const first = await worker.runOneTick({ now: NOW });
    assert.equal(first.success, true, JSON.stringify(first));
    assert.equal(first.matchedBenefits, 0, "the official rewards guide remains useful even when it names no catalog benefit outline");
    const faqSnapshot = db.prepare(`SELECT parser_version AS parserVersion, structured_terms_json AS termsJson
      FROM issuer_benefit_term_snapshots WHERE product_id = ? AND source_url = ?`).get(product.id, faqUrl);
    assert.ok(faqSnapshot, "the product-scoped FAQ is acquired and persisted independently of benefit matches");
    const faqTerms = JSON.parse(faqSnapshot.termsJson);
    assert.equal(faqSnapshot.parserVersion, ISSUER_BENEFIT_INTELLIGENCE_VERSION);
    assert.equal(faqTerms.cardRewardProgram.terms.rewardRate.value.length, 4);
    assert.match(faqTerms.cardRewardProgram.terms.refundTreatment.value[0], /credits and returns/);
    assert.match(faqTerms.cardRewardProgram.terms.expiration.value[0], /lost when an account is closed/);
    const second = await worker.runOneTick({ now: new Date(Date.parse(NOW) + 1).toISOString() });
    assert.equal(second.success, true, JSON.stringify(second));
    assert.equal(second.matchedBenefits, 0);
    const snapshot = db.prepare(`SELECT parser_version AS parserVersion, structured_terms_json AS termsJson
      FROM issuer_benefit_term_snapshots WHERE product_id = ? AND source_url = ?`).get(product.id, sourceUrl);
    assert.ok(snapshot, "the formal program rules remain a separate source snapshot");
    const terms = JSON.parse(snapshot.termsJson);
    assert.equal(snapshot.parserVersion, ISSUER_BENEFIT_INTELLIGENCE_VERSION);
    assert.equal(terms.cardRewardProgram.state, "source_candidates_unconfirmed");
    assert.equal(terms.cardRewardProgram.sourceAsOf, null);
    assert.deepEqual(terms.cardRewardProgram.terms.rewardRate.value.map((rate) => rate.rewardUnits), ["1", "10", "5", "3", "3"]);
    assert.equal(terms.cardRewardProgram.terms.rewardRate.value[3].capSpendMinor, "500000");
    assert.equal(terms.cardRewardProgram.terms.rewardRate.value[3].aboveCapRewardUnits, "1");
    assert.match(terms.cardRewardProgram.terms.refundTreatment.value[0], /credits and returns/);
    const replay = await worker.runOneTick({ now: "2026-12-15T12:00:00.000Z" });
    assert.equal(replay.success, true);
    assert.equal(replay.changed, false);
    assert.equal(fetchCount, 3, "one source is reacquired after its refresh interval without duplicating its snapshot");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots WHERE product_id = ?").get(product.id).count, 2,
      "each official page keeps one immutable content snapshot when the worker replays both acquisitions");
  } finally {
    close();
  }
});

test("reward-only catalog products still acquire official reward evidence without inventing benefit drafts", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-reward-only-test", resolveKey: () => Buffer.alloc(32, 0x4e) });
  const walletRepository = createWalletRepository(db, cryptor);
  const product = getCardCatalogProductById("us-affinity-fcu-business-first-visa");
  const cardRef = randomUUID();
  const sourceUrl = issuerBenefitSourceCandidates(product)[0];
  const sourceText = "<html><body><h2>Earn Rewards</h2><p>Earn 2 points for every $1 spent on eligible purchases. Net Purchases equal purchases minus credits and returns posted during the billing cycle. Points expire when the account closes.</p></body></html>";
  try {
    assert.equal(product.benefits.length, 0);
    assert.ok(product.rewards);
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: { id: cardRef, lifecycle: "active", catalogProductId: product.id,
        catalogSnapshotVersion: getCardCatalogMetadata().version }, clientActionId: randomUUID(), now: NOW,
    });
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async (url) => {
        assert.equal(String(url), sourceUrl);
        return new Response(sourceText, { status: 200, headers: { "content-type": "text/html" } });
      },
    });
    const acquisition = await worker.runOneTick({ now: NOW });
    assert.equal(acquisition.success, true, JSON.stringify(acquisition));
    assert.equal(acquisition.kind, undefined, "product reward acquisition is not reported as a fabricated benefit draft");
    assert.equal(walletRepository.listWalletRecords(owner, { recordType: "benefit", limit: 20 }).length, 0);
    const snapshot = db.prepare("SELECT structured_terms_json AS termsJson FROM issuer_benefit_term_snapshots WHERE product_id = ?").get(product.id);
    const program = JSON.parse(snapshot.termsJson).cardRewardProgram;
    assert.equal(program.terms.rewardRate.candidates[0].rewardUnits, "2");
    assert.match(program.terms.refundTreatment.value[0], /credits and returns posted during the billing cycle/);
    assert.equal(program.applicability.state, "unknown");
  } finally {
    close();
  }
});

test("reward extraction keeps total multipliers and cashback rewards separate from explanatory base rates", () => {
  const united = getCardCatalogProductById("us-chase-united-explorer");
  const unitedSource = issuerBenefitSourceCandidates(united)[0];
  const unitedResult = extractIssuerBenefitIntelligence({
    sourceText: [
      "How to earn miles",
      "You will earn:",
      "2 miles total for each $1 spent (1 additional mile on top of the 1 mile per $1 earned on each purchase) on qualifying United purchases.",
    ].join("\n"),
    sourceUrl: unitedSource, issuerId: united.issuerId, productId: united.id,
    benefits: united.benefits, rewards: united.rewards, capturedAt: NOW,
  });
  assert.deepEqual(unitedResult.cardRewardProgram.terms.rewardRate.value.map((rate) => rate.rewardUnits), ["2"],
    "the headline total multiplier takes precedence over the explanatory incremental base rate");

  const doordash = getCardCatalogProductById("us-chase-doordash-rewards-mastercard");
  const doordashSource = issuerBenefitSourceCandidates(doordash)[0];
  const doordashResult = extractIssuerBenefitIntelligence({
    sourceText: [
      "How to earn Cash Back rewards",
      "4% Cash Back rewards for each $1 spent on qualifying purchases made directly through DoorDash.",
      "1% cash back on all other purchases.",
    ].join("\n"),
    sourceUrl: doordashSource, issuerId: doordash.issuerId, productId: doordash.id,
    benefits: doordash.benefits, rewards: doordash.rewards, capturedAt: NOW,
  });
  assert.deepEqual(doordashResult.cardRewardProgram.terms.rewardRate.value.map((rate) => rate.percentBps).sort(), ["100", "400"],
    "percentage back expressed as rewards for each dollar preserves its actual basis points");
  assert.equal(doordashResult.cardRewardProgram.applicability.state, "unknown");
});

test("U.S. Bank Business reward rules keep exact product sources and explicit additional-point totals", () => {
  const leverage = getCardCatalogProductById("us-us-bank-business-leverage");
  const altitude = getCardCatalogProductById("us-us-bank-business-altitude-power");
  const leverageRules = "https://rewards.usbank.com/benefits/card/BizLeverageBenefits/program-rules";
  const altitudeRules = "https://rewards.usbank.com/benefits/card/BizAltitudePowerVSBenefits/program-rules";

  assert.equal(issuerBenefitSourceCandidates(leverage)[0], leverageRules);
  assert.equal(issuerBenefitSourceCandidates(altitude)[0], altitudeRules);
  assert.equal(isIssuerBenefitSourceProductRelevant(leverage, leverageRules), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(altitude, altitudeRules), true);
  assert.equal(isIssuerBenefitSourceProductRelevant(leverage, altitudeRules), false,
    "Business Altitude Power terms cannot seed Business Leverage");
  assert.equal(isIssuerBenefitSourceProductRelevant(altitude, leverageRules), false,
    "Business Leverage terms cannot seed Business Altitude Power");
  assert.equal(isIssuerBenefitSourceProductRelevant(getCardCatalogProductById("us-us-bank-business-altitude-connect"), altitudeRules), false,
    "the similarly named Altitude Connect card cannot inherit Power terms");

  const leverageProgram = extractIssuerBenefitIntelligence({
    sourceText: [
      "Rewards Program",
      "Earning Points",
      "Cardmembers will earn 1 Point for every $1 spent in eligible Net Purchases.",
      "Furthermore, you will earn additional Points for the following Net Purchases:",
      "You will earn 1 additional Point (2 points total) for every $1 spent in eligible net purchases in the top two categories of spend each month excluding gas station, electric vehicle charging station and grocery purchases made at wholesale clubs and discount stores/supercenters such as Target and Walmart.",
      "You will earn 4 additional points (5 points total) for every $1 spent in eligible Net Purchases spent on prepaid car and hotel reservations purchased in the Travel Center using your rewards credit card instead of Points.",
      "Rewards are earned on eligible net purchases. Net Purchases are purchases minus credits and returns.",
      "Account must be open and in good standing to earn and redeem rewards and benefits.",
      "Points will expire at the end of the calendar quarter that is five years from the date on which they were earned.",
    ].join("\n"),
    sourceUrl: leverageRules, issuerId: leverage.issuerId, productId: leverage.id,
    benefits: leverage.benefits, rewards: leverage.rewards, capturedAt: NOW,
  }).cardRewardProgram;
  const leverageRates = leverageProgram.terms.rewardRate.value;
  assert.equal(leverageRates.find((rate) => /top two categories/.test(rate.scope))?.rewardUnits, "2",
    "1 additional point plus the source-stated base is parsed as the explicit 2-point total");
  assert.equal(leverageRates.find((rate) => /top two categories/.test(rate.scope))?.cadence, "monthly");
  assert.equal(leverageRates.find((rate) => /prepaid car and hotel/.test(rate.scope))?.rewardUnits, "5",
    "4 additional points plus the stated total is parsed as 5, not 4");
  assert.equal(leverageRates.find((rate) => /1 Point for every \$1/.test(rate.scope))?.rewardUnits, "1");
  assert.ok(leverageProgram.terms.refundTreatment.value.some((clause) => /purchases minus credits and returns/.test(clause)));
  assert.ok(leverageProgram.terms.eligibility.value.some((clause) => /open and in good standing/.test(clause)));
  assert.ok(leverageProgram.terms.expiration.value.some((clause) => /five years from the date/.test(clause)));
  assert.equal(leverageProgram.terms.effectiveFrom.state, "unknown",
    "page capture time is not substituted for an issuer effective date");
  assert.equal(leverageProgram.terms.enrollmentRequirement.state, "unknown");
  assert.equal(leverageProgram.applicability.state, "unknown");

  const altitudeProgram = extractIssuerBenefitIntelligence({
    sourceText: [
      "Rewards Program",
      "Earning Points",
      "Cardmembers will earn 2 Points for every $1 spent in eligible Net Purchases.",
      "You will earn 4 additional Points (6 points total) for every $1 in eligible Net Purchases spent on prepaid car and hotel reservations purchased in the Travel Center using your rewards credit card instead of Points.",
      "You will earn 0.5 additional point (2.5 points total) on your first $5,000 spent in combined eligible Net Purchases made using a mobile wallet or a Virtual Card.",
      "During any calendar quarter in which you spend more than $5,000 combined in purchases using a mobile wallet or Virtual Card, you will earn 2 Points for each $1 spent, with no maximum.",
      "Rewards are earned on eligible net purchases. Net Purchases are purchases minus credits and returns.",
      "Points will expire if there is no reward, purchase, or balance activity on your account for 12 consecutive statement cycles.",
    ].join("\n"),
    sourceUrl: altitudeRules, issuerId: altitude.issuerId, productId: altitude.id,
    benefits: altitude.benefits, rewards: altitude.rewards, capturedAt: NOW,
  }).cardRewardProgram;
  assert.equal(altitudeProgram.terms.rewardRate.value.find((rate) => /prepaid car and hotel/.test(rate.scope))?.rewardUnits, "6");
  const unquantifiedMobileWalletTier = altitudeProgram.terms.rewardRate.value.find((rate) => rate.basis === "threshold_total_unresolved");
  assert.equal(unquantifiedMobileWalletTier?.rewardUnits, "2.5");
  assert.equal(unquantifiedMobileWalletTier?.unit, "points");
  assert.equal(unquantifiedMobileWalletTier?.capSpendMinor, "500000");
  assert.equal(unquantifiedMobileWalletTier?.spendMinor, undefined,
    "the source does not state a per-dollar accrual unit, so no dollar-normalized rate is fabricated");
  const mobileWalletOverCap = altitudeProgram.terms.rewardRate.value.find((rate) => /calendar quarter/.test(rate.scope));
  assert.equal(mobileWalletOverCap?.rewardUnits, "2");
  assert.equal(mobileWalletOverCap?.cadence, "quarterly");
  assert.equal(mobileWalletOverCap?.appliesAboveSpendMinor, "500000");
  assert.equal(mobileWalletOverCap?.appliesAboveSpendCadence, "quarterly");
  assert.ok(altitudeProgram.terms.expiration.value.some((clause) => /12 consecutive statement cycles/.test(clause)));
  assert.equal(altitudeProgram.terms.effectiveFrom.state, "unknown");
  assert.equal(altitudeProgram.applicability.state, "unknown");
});

test("official Chase agreement footer dates identify document editions without dating rewards terms", () => {
  const product = getCardCatalogProductById("us-chase-world-of-hyatt");
  const sourceUrl = "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0456_Web.pdf";
  const result = extractIssuerBenefitIntelligence({
    sourceText: [
      "World of Hyatt Card Rewards Program Agreement",
      "How you can earn Bonus Points",
      "You will earn 4 Bonus Points for each $1 USD spent on qualifying purchases made at Hyatt hotels.",
      "RPA0456",
      "01/15/2026",
    ].join("\n"),
    sourceUrl, issuerId: product.issuerId, productId: product.id,
    benefits: product.benefits, rewards: product.rewards, capturedAt: NOW, mediaType: "application/pdf",
  });
  assert.equal(result.source.sourceAsOf, "2026-01-15");
  assert.equal(result.source.sourceAsOfPrecision, "day");
  assert.equal(result.source.sourceEffectiveFrom, null, "a document edition stamp does not establish when any personalized earning rate took effect");
  assert.equal(result.cardRewardProgram.terms.rewardRate.value[0].effectiveFrom, null);
});

test("worker persists stale-edition benefit evidence as historical candidates in the encrypted wallet draft", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-structured-term-test", resolveKey: () => Buffer.alloc(32, 0x4c) });
  const walletRepository = createWalletRepository(db, cryptor);
  const product = getCardCatalogProductById("us-chase-sapphire-reserve");
  const benefit = product.benefits.find((item) => item.id === "edit-hotel-credit");
  const sourceUrls = issuerBenefitSourceCandidates(product);
  const sourceUrl = sourceUrls[0];
  const cardRef = randomUUID();
  const benefitRef = randomUUID();
  const requestedSourceUrls = [];
  const sourceText = [
    "$500 credit for stays with The Edit",
    "Receive a statement credit of up to $250 for each prepaid booking with The Edit, up to $500 annually. Two-night minimum. Purchases that qualify will not earn points.",
    "$500 Credit for stays with The Edit for Chase Sapphire Reserve and J.P. Morgan Reserve Personal Cards: Starting 1/1/2026, a statement credit of up to $250 will be automatically applied to qualifying purchases with The Edit by Chase Travel, for a total maximum accumulation of $500 in statement credits each calendar year.",
    "Qualifying purchases are prepaid Pay Now stays of 2 nights or more paid with the card by you or an authorized user.",
    "We may reverse statement credits if an eligible purchase is returned, canceled, or modified, or if you close your account within 90 days of receiving a statement credit.",
    "Any portion of a purchase that qualifies for this credit will not earn points.",
  ].join("\n");
  let fetchedSourceUrl = null;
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
        requestedSourceUrls.push(String(url));
        if (!sourceUrls.includes(String(url))) throw new Error("unexpected_source_url");
        fetchedSourceUrl = String(url);
        const body = `<html><body><h2>Reward your lifestyle</h2>
          <p>Your Guide to Benefits describes the benefit that is in effect as of 06/11/26.</p>
          <h3>$300 Annual Travel Credit</h3><p>Receive up to $300 for qualifying travel purchases.</p>
          <h3>$500 credit for stays with The Edit SM</h3><p>Receive a statement credit of up to $250 for each prepaid booking with The Edit, up to $500 annually. Two-night minimum. Purchases that qualify will not earn points.</p>
          <h3>$550+ in value when you stay with The Edit</h3><p>Experience hotel perks including a $100 property credit when booking through The Edit Hotel and Resort Collection.</p>
          <h3>$850+ in value with the Chase Sapphire Reserve Lounge Network</h3><p>Visit lounges for more than $850 in estimated annual value.</p>
          <h3>$300 dining credit</h3><p>Receive up to $150 twice a year for $300 annually at eligible restaurants.</p>
          <h3>$420 in DoorDash promos</h3><p>DashPass members get up to $35 each month on DoorDash.</p>
          ${sourceText.split("\n").map((line) => `<p>${line}</p>`).join("")}
          <p>The Edit Program Benefits for Chase Sapphire Reserve: hotel benefits vary by property and may be unavailable at some locations.</p>
          <p>Earning in the Rewards Program: purchases that qualify for the $300 Annual Travel Credit or the $500 Credit for stays with The Edit will not earn points.</p></body></html>`;
        return new Response(body, { status: 200, headers: { "content-type": "text/html" } });
      },
    });
    assert.equal((await worker.runOneTick({ now: NOW })).kind, "catalog_benefit_preparation");
    const sourceFetch = await worker.runOneTick({ now: NOW });
    assert.equal(sourceFetch.success, true, JSON.stringify({ sourceFetch, requestedSourceUrls, sourceUrls }));

    const snapshot = db.prepare(`SELECT source_as_of AS sourceAsOf, structured_terms_json AS termsJson FROM issuer_benefit_term_snapshots WHERE source_url = ?`).get(fetchedSourceUrl);
    assert.equal(snapshot.sourceAsOf, "2026-06-11", "the explicit source edition date is persisted separately from captured time");
    const captured = JSON.parse(snapshot.termsJson).candidates.find((candidate) => candidate.benefitId === benefit.id);
    assert.equal(JSON.parse(snapshot.termsJson).source.mediaType, "text/html");
    assert.equal(JSON.parse(snapshot.termsJson).source.sourceAsOf, "2026-06-11");
    assert.deepEqual(captured.terms.amountSchedule.value, [
      { amountMinor: "25000", currency: "USD", kind: "statement_credit", cadence: null, scope: "each prepaid booking" },
      { amountMinor: "50000", currency: "USD", kind: "statement_credit", cadence: "annual_unspecified", scope: "maximum accumulation" },
      { amountMinor: "25000", currency: "USD", kind: "statement_credit", cadence: null, effectiveFrom: "2026-01-01" },
      { amountMinor: "50000", currency: "USD", kind: "statement_credit", cadence: "calendar_annual", scope: "total maximum accumulation", effectiveFrom: "2026-01-01" },
    ], "the product-page parser does not leak unrelated annual travel, dining, lounge, or DoorDash amounts into this benefit");
    assert.equal(captured.terms.reversalConditions.state, "observed_unconfirmed");
    assert.equal(captured.terms.amountSchedule.value.find((item) => item.effectiveFrom === "2026-01-01" && item.amountMinor === "50000").cadence,
      "calendar_annual", "effective chronology remains attached to the annual cap clause that states it");
    assert.equal(captured.terms.applicability.state, "unknown");

    const projected = walletRepository.readWalletRecord(owner, benefitRef);
    const terms = projected.data.catalogHint.issuerTerms.terms;
    assert.ok(projected.version > 1, "the worker writes a revision to the persisted household benefit draft");
    assert.equal(terms.amountSchedule.state, "stale",
      "a recently fetched document with an old explicit edition date never projects its schedule as current");
    assert.equal(terms.amountSchedule.value, null);
    for (const historical of captured.terms.amountSchedule.value) {
      assert.ok(terms.amountSchedule.candidates.some((candidate) => Object.entries(historical)
        .every(([key, value]) => candidate[key] === value)),
      "every historical schedule remains available with its full term specificity for evidence review");
    }
    assert.equal(terms.reversalConditions.state, "stale",
      "clauses from an old issuer edition remain historical even when the fetch just succeeded");
    assert.equal(terms.reversalConditions.value, null);
    assert.ok(terms.reversalConditions.candidates[0].includes("returned, canceled, or modified"));
    assert.ok(terms.reversalConditions.evidence[0].snapshotRef, "projected clause evidence points to its immutable source snapshot");
    const sourceEvidence = projected.data.catalogHint.issuerTerms.sources.find((source) => source.url === fetchedSourceUrl);
    assert.equal(sourceEvidence.mediaType, "text/html");
    assert.equal(sourceEvidence.sourceAsOf, "2026-06-11");
    assert.equal(sourceEvidence.editionFreshness, "stale", "a fresh retrieval does not make an older issuer edition current");
    assert.ok(sourceEvidence.sourceAsOfEvidence[0].quote.includes("06/11/26"));
    assert.ok(!sourceEvidence.sourceAsOfEvidence[0].quote.includes("Terms 43"), "source date evidence starts at its cited clause");
    assert.equal(JSON.stringify(sourceEvidence).includes("contentSha256"), false,
      "source date evidence is retained without copying raw content hashes into the household projection");
    assert.equal(projected.data.catalogHint.issuerTerms.applicability.state, "unknown");
    assert.equal(JSON.stringify(projected.data.catalogHint.issuerTerms).includes("contentSha256"), false,
      "raw source hashes remain in the private evidence database rather than the benefit record text projection");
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
      bonusDraftCreatedCount: 0,
      kind: "catalog_benefit_preparation",
    }, "new catalog-linked held cards automatically prepare each missing benefit review draft");
    const firstPass = [];
    for (let tick = 0; tick < urls.length; tick += 1) {
      const result = await worker.runOneTick({ now: start });
      if (!result.attempted) break;
      assert.equal(result.success, true);
      firstPass.push(result);
    }
    assert.equal(firstPass.length, urls.length, "one persisted worker tick acquires each pinned and issuer-sourced document");
    assert.equal(fetchCalls.length, urls.length);
    assert.equal(fetchCalls[0].options.credentials, "omit");
    assert.equal(fetchCalls[0].options.redirect, "manual");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots").get().count, urls.length);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_source_state").get().count, urls.length);
    const persisted = walletRepository.readWalletRecord(owner, draftRef);
    assert.equal(persisted.data.catalogHint.issuerTerms.terms.amountMinor.state, "disputed");
    assert.equal(persisted.data.catalogHint.issuerTerms.terms.amountMinor.value, null);
    assert.equal(persisted.data.catalogHint.issuerTerms.terms.amountSchedule.state, "disputed",
      "currently overlapping source schedules remain disputed");
    assert.equal(persisted.data.catalogHint.issuerTerms.sources.length, urls.length);
    assert.ok(persisted.data.catalogHint.issuerTerms.sources.every((source) => /^[0-9a-f-]{36}$/.test(source.snapshotRef)));
    assert.ok(!JSON.stringify(persisted.data.catalogHint.issuerTerms).includes("contentSha256"), "raw numeric-looking hashes remain in the local evidence table, not wallet text fields");
    const idle = await worker.runOneTick({ now: start });
    assert.equal(idle.attempted, false);
    assert.equal(fetchCalls.length, urls.length);
    const beforeReplayVersion = persisted.version;
    const staleParserRow = db.prepare(`SELECT source_id AS sourceId, source_url AS sourceUrl, content_sha256 AS contentSha256
      FROM issuer_benefit_term_snapshots ORDER BY source_id LIMIT 1`).get();
    assert.ok(staleParserRow, "the previously captured source row exists for parser-upgrade qualification");
    db.prepare(`UPDATE issuer_benefit_term_snapshots SET parser_version = 'issuer-benefit-intelligence@74',
      structured_terms_json = '{}' WHERE source_id = ? AND content_sha256 = ?`)
      .run(staleParserRow.sourceId, staleParserRow.contentSha256);
    db.prepare(`UPDATE issuer_benefit_source_state SET next_attempt_at = ? WHERE source_id = ?`)
      .run("9999-12-31T23:59:59.999Z", staleParserRow.sourceId);
    const parserUpgrade = await worker.runOneTick({ now: start });
    assert.equal(parserUpgrade.success, true);
    assert.equal(parserUpgrade.changed, true,
      "a parser-version mismatch refreshes its persisted projection immediately, before the normal weekly poll is due");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots").get().count, urls.length,
      "unchanged source bytes are not recorded as a new terms revision");
    assert.equal(db.prepare("SELECT parser_version AS version FROM issuer_benefit_term_snapshots WHERE source_id = ? AND content_sha256 = ?")
      .get(staleParserRow.sourceId, staleParserRow.contentSha256).version, ISSUER_BENEFIT_INTELLIGENCE_VERSION,
      "stored extracted terms are upgraded in place while the same source bytes remain immutable");
    assert.equal(walletRepository.readWalletRecord(owner, draftRef).version, beforeReplayVersion,
      "a parser-version upgrade that reproduces the same extracted terms does not create an unnecessary wallet revision");
    assert.equal(db.prepare("SELECT last_success_at AS checked FROM issuer_benefit_source_state WHERE source_url = ?").get(staleParserRow.sourceUrl).checked,
      start, "freshness is driven by the latest successful check, even when the content hash is unchanged");
    const idleAfterParserUpgrade = await worker.runOneTick({ now: start });
    assert.equal(idleAfterParserUpgrade.attempted, false, "a parser refresh is not repeated after its projection is current");
    assert.equal(fetchCalls.length, urls.length + 1);
    assert.equal(Object.hasOwn(walletRepository.readWalletRecord(owner, draftRef).data.catalogHint.issuerTerms, "lastCheckedAt"), false,
      "source poll timestamps stay in source state and do not create weekly revisions on private benefit drafts");
    firstAmount = "700";
    firstEffectiveFrom = "2026-12-01";
    firstEffectiveTo = "2027-12-31";
    const changedSource = await worker.runOneTick({ now: "2026-12-05T12:00:00.000Z" });
    assert.equal(changedSource.success, true);
    assert.equal(changedSource.changed, true);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots").get().count, urls.length + 1,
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

test("same-timestamp source revisions use the authoritative latest content hash for current benefit terms", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-same-timestamp-revision-test", resolveKey: () => Buffer.alloc(32, 0x4b) });
  const walletRepository = createWalletRepository(db, cryptor);
  const cardRef = randomUUID();
  const draftRef = randomUUID();
  const product = getCardCatalogProductById("us-alliant-visa-signature-cashback");
  const benefit = product.benefits[0];
  const [sourceUrl] = issuerBenefitSourceCandidates(product);
  let amount = "5.00";
  let conflictingAmount = "6.00";
  const page = () => `<html><body><h2>${benefit.title}</h2><p>Receive up to $${amount} in statement credits each month for eligible purchases. Effective as of 2026-01-01 and expires on 2027-12-31.</p>${conflictingAmount ? `<p>Receive up to $${conflictingAmount} in statement credits each month for eligible purchases. Effective as of 2026-01-01 and expires on 2027-12-31.</p>` : ""}</body></html>`;
  try {
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: { id: cardRef, lifecycle: "active", catalogProductId: product.id,
        catalogSnapshotVersion: getCardCatalogMetadata().version }, clientActionId: randomUUID(), now: NOW,
    });
    walletRepository.createWalletRecord(owner, {
      recordRef: draftRef, recordType: "benefit", schemaVersion: 1, status: "active",
      data: { id: draftRef, accountId: cardRef, label: benefit.title,
        catalogHint: { version: "opencard-db@0.4.2", productId: product.id, benefitId: benefit.id,
          title: benefit.title, description: benefit.description, applicability: "unknown" } },
      clientActionId: randomUUID(), now: NOW,
    });
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async () => new Response(page(), { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }),
    });
    await worker.runOneTick({ now: NOW });
    const first = await worker.runOneTick({ now: NOW });
    assert.equal(first.success, true);
    assert.equal(walletRepository.readWalletRecord(owner, draftRef).data.catalogHint.issuerTerms.terms.amountSchedule.state, "disputed");
    amount = "7.00";
    conflictingAmount = null;
    db.prepare("UPDATE issuer_benefit_source_state SET next_attempt_at = ? WHERE source_url = ?").run(NOW, sourceUrl);
    const second = await worker.runOneTick({ now: NOW });
    assert.equal(second.success, true);
    assert.equal(second.changed, true);

    const state = db.prepare("SELECT last_content_sha256 AS hash FROM issuer_benefit_source_state WHERE source_url = ?").get(sourceUrl);
    const currentSnapshot = db.prepare(`SELECT snapshot_id AS snapshotRef FROM issuer_benefit_term_snapshots
      WHERE source_url = ? AND content_sha256 = ?`).get(sourceUrl, state.hash);
    const projected = walletRepository.readWalletRecord(owner, draftRef).data.catalogHint.issuerTerms;
    assert.equal(projected.sources.length, 1);
    assert.equal(projected.sources[0].snapshotRef, currentSnapshot.snapshotRef,
      "source summaries point to source state’s last content hash even when captures share one timestamp");
    assert.equal(projected.sources[0].matchedBenefit, true);
    assert.equal(projected.terms.amountSchedule.state, "observed_unconfirmed");
    assert.equal(projected.terms.amountSchedule.value[0].amountMinor, "700",
      "the new same-source revision clears a superseded conflict and replaces the old effective amount");
    assert.ok(projected.terms.amountSchedule.candidates.some((candidate) => candidate.amountMinor === "500") &&
      projected.terms.amountSchedule.candidates.some((candidate) => candidate.amountMinor === "600"),
      "the previous source revision remains available as historical evidence");
  } finally {
    close();
  }
});
