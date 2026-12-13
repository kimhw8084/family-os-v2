import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { catalogSourceIdForProduct, isPinnedPublicIdentifierCatalogUrl } from './catalog-public-source-allowlist.mjs';

const SNAPSHOT_PATH = new URL('./catalog/us-credit-products-opencard-db-0.4.2.json', import.meta.url);
const SNAPSHOT = JSON.parse(readFileSync(fileURLToPath(SNAPSHOT_PATH), 'utf8'));
const MAX_SEARCH_RESULTS = 30;
const ISSUER_ALIASES = Object.freeze({
  amex: ['amex', 'american express'],
  'bank-of-america': ['bank of america', 'bofa'],
  'capital-one': ['capital one'],
  chase: ['chase', 'jpmorgan chase', 'jpmorgan'],
  citi: ['citi', 'citibank', 'citigroup'],
  discover: ['discover'],
  'us-bank': ['us bank', 'u s bank'],
  'wells-fargo': ['wells fargo'],
});
const CHASE_RESERVE_BENEFIT_GUIDE_URL = 'https://www.chasebenefits.com/K113-006/pdf/BGC11559.pdf';
const CHASE_RESERVE_CURRENT_BENEFITS_URL = 'https://www.chase.com/sapphire-cards/personal/reserve';
const CHASE_PREFERRED_BENEFITS_URL = 'https://www.chase.com/sapphire-cards/personal/preferred';
const ONEPAY_REWARDS_TERMS_URL = 'https://www.onepay.com/legal/onepay-rewards-terms';
const WYNDHAM_BUSINESS_CARD_URL = 'https://www.wyndhamrewardscreditcard.com/earner-business-card/';
const AMEX_PLATINUM_BENEFITS_URL = 'https://www.americanexpress.com/us/credit-cards/card/platinum/';
const AMEX_GOLD_BENEFITS_URL = 'https://www.americanexpress.com/en-us/account/get-started/gold/explore-benefits';
const LEGACY_BILT_TRANSITION_URL = 'https://support.biltrewards.com/hc/en-us/articles/40834037331085-Bilt-Card-2-0-Transition';
const MYLOWES_PRO_SYNCHRONY_TERMS_URL = 'https://businessapply.syf.com/cs/groups/public/documents/eb_tcdoc/CML/eb061339.html';
const MYLOWES_BUSINESS_CREDIT_URL = 'https://www.lowes.com/l/Credit/business-credit-center';
const MYLOWES_PRO_TERMS_URL = 'https://www.lowes.com/l/about/terms-and-conditions-of-use';
// Kept separate from OpenCard DB's legacy Amex Lowe's row: current product
// identity and official terms name Synchrony as the issuer.
const ISSUER_CURATED_PRODUCTS = Object.freeze([Object.freeze({
  id: 'us-synchrony-mylowes-pro-rewards-amex',
  catalogSourceId: catalogSourceIdForProduct('us-synchrony-mylowes-pro-rewards-amex'),
  name: 'MyLowe’s PRO Rewards American Express Card',
  issuer: 'Synchrony Bank',
  issuerId: 'synchrony',
  status: 'active',
  segment: 'business',
  annualFee: null,
  rewards: { structure: 'official_terms_required', currency_label: 'MyLowe’s PRO Rewards Points', rate_type: 'points', categories: [] },
  signupBonus: null,
  benefits: [
    { id: 'pro-rewards-points', title: 'MyLowe’s PRO Rewards Points', category: 'rewards',
      description: 'Card points depend on the organization’s loyalty eligibility and status, selected merchant category codes, eligible net purchases, and linked MyLowe’s PRO Rewards terms. Account-specific eligibility and current terms remain unconfirmed.',
      source: 'issuer', sourceUrl: MYLOWES_PRO_SYNCHRONY_TERMS_URL },
    { id: 'lowes-everyday-discount', title: 'Lowe’s 5% Everyday Discount', category: 'shopping',
      description: 'The official Lowe’s credit page describes 5% off eligible U.S. Lowe’s store and Lowes.com purchases charged to eligible Lowe’s credit products; exclusions and combination rules apply, and account eligibility remains unconfirmed.',
      source: 'co-brand', sourceUrl: MYLOWES_BUSINESS_CREDIT_URL },
    { id: 'lowes-new-card-points-offer', title: 'New Card Lowe’s Points Offer', category: 'rewards',
      description: 'The official Lowe’s credit page describes an introductory earning rate for a limited period after opening; offer availability, personalized terms, and account eligibility remain unconfirmed.',
      source: 'co-brand', sourceUrl: MYLOWES_BUSINESS_CREDIT_URL },
    { id: 'lowes-new-account-discount', title: 'New Account In-Store Discount', category: 'shopping',
      description: 'The official Lowe’s credit page describes a one-time, in-store discount for qualifying new credit accounts; it must be requested at purchase and has a stated maximum and exclusions.',
      source: 'co-brand', sourceUrl: MYLOWES_BUSINESS_CREDIT_URL },
  ],
  officialUrl: MYLOWES_PRO_SYNCHRONY_TERMS_URL,
  sources: [MYLOWES_PRO_SYNCHRONY_TERMS_URL, MYLOWES_BUSINESS_CREDIT_URL, MYLOWES_PRO_TERMS_URL],
  lastVerified: '2026-12-13',
})]);
function archivedProductScopeNote(capturedOn, evidenceUrl) {
  return Object.freeze({
    note: `Only an archived product-page capture dated ${capturedOn} is indexed. Current card availability and account-specific terms remain unknown; no benefits, rates, fees, or bonuses are prefilled.`,
    evidenceUrl,
    evidenceLabel: 'Review archived issuer page',
  });
}
// The pinned community row is the discontinued Wells Fargo-issued Bilt 1.0
// product, while its current public URLs describe Bilt Card 2.0. Keep the
// catalog record for discovery, but do not present successor URLs as its
// issuer evidence.
const PRODUCT_SOURCE_SCOPE_NOTES = Object.freeze({
  'us-wells-fargo-bilt': Object.freeze({
    note: 'The Wells Fargo Bilt Mastercard was retired after 2026-02-06. Current Bilt card pages describe separate Column-issued Bilt Card 2.0 products; no verified legacy terms source is available, so no benefits, rates, fees, or bonuses are prefilled.',
    evidenceUrl: LEGACY_BILT_TRANSITION_URL,
    evidenceLabel: 'Review issuer transition notice',
  }),
  'us-barclays-arrival': archivedProductScopeNote('2019-08-23', 'https://web.archive.org/web/20190823001527/https://cards.barclaycardus.com/banking/about-us/newsroom/barclaycard-arrival-world-mastercard-travel-rewards-card/'),
  'us-barclays-arrival-plus': archivedProductScopeNote('2019-01-19', 'https://web.archive.org/web/20190119224625/https://cards.barclaycardus.com/banking/cards/barclaycard-arrival-plus-world-elite-mastercard/'),
  'us-barclays-cashforward': archivedProductScopeNote('2017-02-14', 'https://web.archive.org/web/20170214231009/https://home.barclaycardus.com/cards/barclaycard-cashforward.html'),
  'us-barclays-diamond-resorts-international': archivedProductScopeNote('2021-02-27', 'https://web.archive.org/web/20210227185747/https://cards.barclaycardus.com/banking/cards/diamond-resorts-international-mastercard/'),
  'us-barclays-uber-visa': archivedProductScopeNote('2020-08-16', 'https://web.archive.org/web/20200816075034/https://cards.barclaycardus.com/?p=uber'),
  'us-chase-fairmont': archivedProductScopeNote('2016-08-09', 'https://web.archive.org/web/20160809154338/https://creditcards.chase.com/a1/fairmont/LP'),
});
const ISSUER_BENEFIT_ADDITIONS = Object.freeze({
  'us-barclays-wyndham-rewards-earner-business': Object.freeze([
    Object.freeze({
      id: 'free-night-redemption-discount',
      title: 'Free Night Redemption Discount',
      category: 'rewards',
      description: 'Issuer terms describe a free-night point discount. The applicable account-opening edition and rate must be reconciled from current official terms.',
      source: 'issuer',
      sourceUrl: WYNDHAM_BUSINESS_CARD_URL,
    }),
  ]),
  'us-amex-gold': Object.freeze([
    ['dining-credit', 'Dining Credit', 'credit', 'Official card-specific dining statement credit; participating merchants, monthly cap and enrollment terms come from current issuer evidence.'],
    ['uber-cash-credit', 'Uber Cash', 'credit', 'Official monthly Uber Cash benefit; use, region and linked-card requirements come from current issuer evidence.'],
    ['resy-credit', 'Resy Credit', 'dining', 'Official Resy statement-credit benefit; calendar-period caps, enrollment and qualifying-purchase terms come from current issuer evidence.'],
    ['dunkin-credit', 'Dunkin’ Credit', 'dining', 'Official U.S. Dunkin’ statement-credit benefit; monthly cap and enrollment terms come from current issuer evidence.'],
    ['hertz-five-star-status', 'Hertz Five Star Status', 'travel', 'Official complimentary Hertz status; enrollment, secondary registration, availability and restrictions come from current issuer evidence.'],
    ['hotel-collection-benefit', 'The Hotel Collection', 'travel', 'Official hotel-program benefit; booking channel, minimum stay and eligible-charge terms come from current issuer evidence.'],
  ].map(([id, title, category, description]) => Object.freeze({
    id, title, category, description, source: 'issuer', sourceUrl: AMEX_GOLD_BENEFITS_URL,
  }))),
  'us-amex-platinum': Object.freeze([
    ['hotel-credit', 'Hotel Credit', 'travel', 'Official card-specific hotel credit; booking and eligibility terms remain unconfirmed.'],
    ['clear-credit', 'CLEAR+ Credit', 'travel', 'Official card-specific CLEAR+ membership credit; renewal and eligibility terms remain unconfirmed.'],
    ['resy-credit', 'Resy Credit', 'dining', 'Official card-specific Resy credit; enrollment and eligible-purchase terms remain unconfirmed.'],
    ['digital-entertainment-credit', 'Digital Entertainment Credit', 'entertainment', 'Official card-specific digital entertainment credit; enrollment and merchant terms remain unconfirmed.'],
    ['lululemon-credit', 'lululemon Credit', 'shopping', 'Official card-specific lululemon credit; enrollment and eligible-purchase terms remain unconfirmed.'],
    ['walmart-plus-credit', 'Walmart+ Credit', 'shopping', 'Official card-specific Walmart+ membership credit; renewal and eligibility terms remain unconfirmed.'],
    ['oura-ring-credit', 'Oura Ring Credit', 'shopping', 'Official card-specific Oura Ring credit; enrollment and eligible-purchase terms remain unconfirmed.'],
  ].map(([id, title, category, description]) => Object.freeze({
    id, title, category, description, source: 'issuer', sourceUrl: AMEX_PLATINUM_BENEFITS_URL,
  }))),
  'us-chase-sapphire-reserve': Object.freeze([
    ['ihg-platinum-status', 'IHG One Rewards Platinum Elite Status', 'status', 'Official cardmember status offer; primary-cardmember eligibility, activation, membership standing and end date remain source-bound.', CHASE_RESERVE_CURRENT_BENEFITS_URL],
    ['apple-subscriptions', 'Apple TV and Apple Music Subscription Offer', 'entertainment', 'Official subscription offer; activation deadline, minimum duration, account requirements and end date remain source-bound.', CHASE_RESERVE_CURRENT_BENEFITS_URL],
    ['doordash-membership', 'DoorDash DashPass Membership', 'other', 'Official membership offer; activation deadline, duration, renewal and account requirements remain source-bound.', CHASE_RESERVE_CURRENT_BENEFITS_URL],
    ['doordash-promos', 'DoorDash Monthly Promotions', 'other', 'Official recurring DoorDash member promotions; order and grocery constraints, separate monthly amounts, eligibility and end date remain source-bound.', CHASE_RESERVE_CURRENT_BENEFITS_URL],
    ['stubhub-credit', 'StubHub and viagogo Credits', 'credit', 'Official ticket-purchase statement-credit offer; merchant eligibility, half-year limits, activation and end date remain source-bound.', CHASE_RESERVE_CURRENT_BENEFITS_URL],
    ['lyft-ride-credit-points', 'Lyft Ride Credits and Points Offer', 'credit', 'Official Lyft ride credit and points offer; monthly cap, eligible rides, enrollment and end date remain source-bound.', CHASE_RESERVE_CURRENT_BENEFITS_URL],
    ['peloton-credit-points', 'Peloton Membership Credit and Points Offer', 'credit', 'Official Peloton membership credit and equipment points offer; monthly cap, purchase threshold, activation and end date remain source-bound.', CHASE_RESERVE_CURRENT_BENEFITS_URL],
    ['emergency-evacuation', 'Emergency Evacuation and Transportation', 'insurance', 'Emergency evacuation and transportation benefit; personal coverage terms remain unconfirmed.'],
    ['emergency-medical-dental', 'Emergency Medical and Dental', 'insurance', 'Emergency medical and dental benefit; personal coverage terms remain unconfirmed.'],
    ['extended-warranty', 'Extended Warranty Protection', 'insurance', 'Extended warranty benefit; personal coverage terms remain unconfirmed.'],
    ['purchase-protection', 'Purchase Protection', 'insurance', 'Purchase protection benefit; covered items and claim terms remain unconfirmed.'],
    ['return-protection', 'Return Protection', 'insurance', 'Return protection benefit; covered items and claim terms remain unconfirmed.'],
    ['roadside-assistance', 'Roadside Assistance', 'travel', 'Roadside assistance benefit; service and eligibility terms remain unconfirmed.'],
    ['travel-accident-insurance', 'Travel Accident Insurance', 'insurance', 'Travel accident benefit; covered travelers and claim terms remain unconfirmed.'],
    ['travel-emergency-assistance', 'Travel and Emergency Assistance', 'travel', 'Travel and emergency assistance benefit; service costs and eligibility remain unconfirmed.'],
    ['trip-delay-reimbursement', 'Trip Delay Reimbursement', 'insurance', 'Trip delay reimbursement benefit; delay and claim terms remain unconfirmed.'],
  ].map(([id, title, category, description, sourceUrl = CHASE_RESERVE_BENEFIT_GUIDE_URL]) => Object.freeze({
    id, title, category, description, source: 'issuer', sourceUrl,
  }))),
  'us-chase-sapphire-preferred': Object.freeze([
    ['trip-cancellation', 'Trip Cancellation and Interruption Insurance', 'insurance', 'Official card-specific travel coverage; covered reasons, limits and exclusions come from current issuer evidence.'],
    ['baggage-delay', 'Baggage Delay Insurance', 'insurance', 'Official card-specific baggage-delay coverage; timing, eligible purchases and limits come from current issuer evidence.'],
    ['primary-rental-cdw', 'Auto Rental Coverage', 'insurance', 'Official card-specific rental-vehicle coverage; rental, payment and vehicle restrictions come from current issuer evidence.'],
    ['doorstep-delivery', 'DoorDash DashPass Membership', 'other', 'Official DoorDash membership offer; activation window, duration, renewal and account requirements come from current issuer evidence.'],
    ['hotel-credit', 'Chase Travel Hotel Credit', 'credit', 'Official account-anniversary-year hotel statement credit; booking and eligible-charge terms come from current issuer evidence.'],
    ['application-fee-credit', 'Global Entry, TSA PreCheck or NEXUS Credit', 'credit', 'Official periodic application-fee statement credit; qualifying program and timing come from current issuer evidence.'],
    ['apple-tv-subscription', 'Apple TV Subscription', 'entertainment', 'Official subscription offer; activation deadline and duration come from current issuer evidence.'],
    ['doordash-monthly-promo', 'DoorDash Monthly Promotion', 'other', 'Official recurring DoorDash promotion; activation, eligible orders and end date come from current issuer evidence.'],
    ['peloton-points-boost', 'Peloton Purchase Points Offer', 'rewards', 'Official limited-time Peloton earning offer; spend threshold, cap and end date come from current issuer evidence.'],
    ['lyft-points-boost', 'Lyft Points Offer', 'rewards', 'Official limited-time Lyft earning offer; eligible services and end date come from current issuer evidence.'],
    ['emergency-evacuation', 'Emergency Evacuation and Transportation', 'insurance', 'Official card-specific emergency transportation coverage; covered travelers, triggering events and limits come from current issuer evidence.'],
    ['trip-delay', 'Trip Delay Reimbursement', 'insurance', 'Official card-specific trip-delay coverage; delay threshold, eligible expenses and limits come from current issuer evidence.'],
    ['travel-accident-insurance', 'Travel Accident Insurance', 'insurance', 'Official card-specific travel-accident coverage; covered transportation and travelers come from current issuer evidence.'],
    ['purchase-protection', 'Purchase Protection', 'insurance', 'Official card-specific purchase protection; covered items, duration, limits and exclusions come from current issuer evidence.'],
    ['extended-warranty', 'Extended Warranty Protection', 'insurance', 'Official card-specific extended-warranty coverage; eligible warranties, duration and limits come from current issuer evidence.'],
    ['lost-luggage', 'Lost Luggage Reimbursement', 'insurance', 'Official card-specific lost-luggage coverage; covered travelers, claim conditions and limits come from current issuer evidence.'],
    ['travel-emergency-assistance', 'Travel and Emergency Assistance', 'travel', 'Official card-specific travel assistance; included services and any service costs come from current issuer evidence.'],
    ['roadside-assistance', 'Roadside Assistance', 'travel', 'Official card-specific roadside assistance; dispatch conditions and service fees come from current issuer evidence.'],
  ].map(([id, title, category, description]) => Object.freeze({
    id, title, category, description, source: 'issuer', sourceUrl: CHASE_PREFERRED_BENEFITS_URL,
  }))),
  'us-synchrony-walmart-onepay-cashrewards': Object.freeze([Object.freeze({
    id: 'cashrewards-program', title: 'CashRewards Card', category: 'rewards',
    description: 'OnePay Points earning rates and program terms; personalized account offers and eligibility remain unverified.',
    source: 'issuer', sourceUrl: ONEPAY_REWARDS_TERMS_URL,
  })]),
});

function plainText(value, maxLength = 240) {
  if (typeof value !== 'string') return null;
  const clean = value.normalize('NFKC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return clean && clean.length <= maxLength ? clean : null;
}

function catalogBenefitText(value, maxLength = 500) {
  const clean = plainText(value, maxLength);
  return clean?.replace(/\b(?:\+?1[ .-]?)?(?:\(\d{3}\)|\d{3})[ .-]\d{3}[ .-]\d{4}\b/g, '[contact number omitted]') ?? null;
}

function hasLongNumericIdentifier(value) {
  const withoutIsoDates = value.replace(/\b\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?\b/g, ' ');
  return (withoutIsoDates.match(/(?:\d[ -]?){8,34}/g) ?? []).some((candidate) => candidate.replace(/\D/g, '').length >= 8);
}

function withoutKnownReferralParameter(value) {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && new Set(["cards.barclaycardus.com", "www.wyndhamrewardscreditcard.com"]).has(url.hostname) &&
        url.pathname !== "/" &&
        url.searchParams.size > 0 && [...url.searchParams.keys()].every((key) => key.toLocaleLowerCase("en-US") === "referrerid")) {
      url.search = "";
      return url.toString();
    }
  } catch { /* malformed catalog URLs remain subject to the existing filter */ }
  return value;
}

function safeCitationUrls(product) {
  if (PRODUCT_SOURCE_SCOPE_NOTES[product.id]) {
    return { sources: [], sourceCount: 0, sourceOmissionCount: 0 };
  }
  const candidates = product.sources;
  const sources = candidates.map(withoutKnownReferralParameter)
    .filter((value) => typeof value === 'string' && value.startsWith('https://') &&
      (!hasLongNumericIdentifier(value) || isKnownPublicIdentifierCardPath(product, value)));
  return { sources, sourceCount: product.sources.length, sourceOmissionCount: product.sources.length - sources.length };
}

function isKnownPublicIdentifierCardPath(product, value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.search && !url.hash &&
      isPinnedPublicIdentifierCatalogUrl(product?.id, url.toString());
  } catch { return false; }
}

function normalizeWords(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[®™©]/g, '')
    .toLowerCase()
    .replace(/\b(?:credit|card)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function issuerNames(product) {
  const aliases = ISSUER_ALIASES[product.issuerId] ?? [];
  return [...new Set([product.issuer, ...aliases].map(normalizeWords).filter(Boolean))]
    .sort((left, right) => right.length - left.length);
}

function stripIssuer(value, names) {
  let result = ` ${normalizeWords(value)} `;
  for (const name of names) result = result.replace(` ${name} `, ' ');
  return result.trim().replace(/\s+/g, ' ');
}

function productCore(product) {
  return stripIssuer(product.name, issuerNames(product));
}

function validSnapshot(snapshot) {
  return snapshot && snapshot.catalogVersion === 'opencard-db@0.4.2' &&
    snapshot.sourceCommit === 'b3f34f81b2a0f11a36a5eab4ce5ce5eaa109ea6a' &&
    snapshot.sourceSha256 === '3bd65d8237c4d3835656c45a5cb480319117a06abb4358e0b46db989966ac73d' &&
    snapshot.license === 'CC-BY-4.0' && Array.isArray(snapshot.products) &&
    snapshot.recordCount === snapshot.products.length &&
    snapshot.products.every((product) => product.country === undefined && typeof product.id === 'string' &&
      typeof product.name === 'string' && typeof product.issuer === 'string' &&
      typeof product.issuerId === 'string' && typeof product.officialUrl === 'string' &&
      product.officialUrl.startsWith('https://') && Array.isArray(product.sources) &&
      product.sources.length > 0 && product.sources.every((source) => typeof source === 'string' && source.startsWith('https://')) &&
      /^\d{4}-\d{2}-\d{2}$/.test(product.lastVerified));
}

if (!validSnapshot(SNAPSHOT)) throw new TypeError('Wallet card catalog snapshot failed validation');

const PRODUCTS = Object.freeze([
  ...SNAPSHOT.products.map((product) => Object.freeze(product)),
  ...ISSUER_CURATED_PRODUCTS,
]);
const ALL_ISSUER_NAMES = Object.freeze([...new Set(PRODUCTS.flatMap(issuerNames))].sort((left, right) => right.length - left.length));

function safeProduct(product) {
  const citations = safeCitationUrls(product);
  const safeOfficialUrl = withoutKnownReferralParameter(product.officialUrl);
  const sourceScope = PRODUCT_SOURCE_SCOPE_NOTES[product.id] ?? null;
  const sourceScopeExcluded = sourceScope !== null;
  const officialUrl = !sourceScopeExcluded && typeof safeOfficialUrl === 'string' && safeOfficialUrl.startsWith('https://') &&
    (!hasLongNumericIdentifier(safeOfficialUrl) || isKnownPublicIdentifierCardPath(product, safeOfficialUrl))
    ? safeOfficialUrl : null;
  return Object.freeze({
    id: plainText(product.id, 100),
    catalogSourceId: typeof product.catalogSourceId === 'string' ? product.catalogSourceId : SNAPSHOT.catalogVersion,
    name: plainText(product.name, 160),
    issuer: plainText(product.issuer, 120),
    issuerId: plainText(product.issuerId, 80),
    status: ['active', 'discontinued', 'invite_only', 'unknown'].includes(product.status) ? product.status : 'unknown',
    segment: ['personal', 'business', 'corporate'].includes(product.segment) ? product.segment : 'unknown',
    annualFee: !sourceScopeExcluded && product.annualFee && typeof product.annualFee.amount === 'number' &&
      Number.isFinite(product.annualFee.amount) && product.annualFee.currency === 'USD'
      ? { amount: product.annualFee.amount, currency: 'USD' } : null,
    rewards: !sourceScopeExcluded && product.rewards && typeof product.rewards === 'object' ? {
      currencyLabel: plainText(product.rewards.currency_label, 80),
      rateType: plainText(product.rewards.rate_type, 40),
      baseDescription: catalogBenefitText(product.rewards.base_rate?.description, 240),
      categories: Array.isArray(product.rewards.categories) ? product.rewards.categories.slice(0, 20).map((category) => ({
        label: plainText(category.label, 160),
        rate: Number.isFinite(category.points_per_dollar) ? category.points_per_dollar : null,
      })) : [],
    } : null,
    signupBonus: !sourceScopeExcluded && product.signupBonus && typeof product.signupBonus === 'object' ? {
      amount: Number.isFinite(product.signupBonus.amount) ? product.signupBonus.amount : null,
      unit: plainText(product.signupBonus.unit, 40),
      spendRequired: Number.isFinite(product.signupBonus.spend_required) ? product.signupBonus.spend_required : null,
      spendCurrency: plainText(product.signupBonus.spend_currency, 3),
      months: Number.isFinite(product.signupBonus.months) ? product.signupBonus.months : null,
      description: catalogBenefitText(product.signupBonus.description, 240),
      asOf: /^\d{4}-\d{2}-\d{2}$/.test(product.signupBonus.as_of ?? '') ? product.signupBonus.as_of : null,
    } : null,
    benefits: sourceScopeExcluded ? [] : [...new Map([...(Array.isArray(product.benefits) ? product.benefits : []), ...(ISSUER_BENEFIT_ADDITIONS[product.id] ?? [])]
      .map((benefit) => [benefit.id, benefit])).values()].slice(0, 40).map((benefit) => ({
      id: plainText(benefit.id, 80),
      title: catalogBenefitText(benefit.title, 160),
      category: plainText(benefit.category, 40),
      description: catalogBenefitText(benefit.description, 500),
      source: sourceScopeExcluded ? 'community'
        : ['issuer', 'co-brand', 'network', 'community'].includes(benefit.source) ? benefit.source : 'community',
      sourceUrl: [MYLOWES_PRO_SYNCHRONY_TERMS_URL, MYLOWES_BUSINESS_CREDIT_URL, MYLOWES_PRO_TERMS_URL,
        AMEX_PLATINUM_BENEFITS_URL, AMEX_GOLD_BENEFITS_URL, CHASE_PREFERRED_BENEFITS_URL,
        CHASE_RESERVE_CURRENT_BENEFITS_URL,
        CHASE_RESERVE_BENEFIT_GUIDE_URL, ONEPAY_REWARDS_TERMS_URL, WYNDHAM_BUSINESS_CARD_URL].includes(benefit.sourceUrl) ? benefit.sourceUrl : null,
    })).filter((benefit) => benefit.id && benefit.title),
    officialUrl,
    officialUrlWithheld: officialUrl === null && !sourceScopeExcluded,
    lastVerified: sourceScopeExcluded ? null : product.lastVerified,
    sourceScopeNote: sourceScope?.note ?? null,
    sourceScopeEvidenceUrl: sourceScope?.evidenceUrl ?? null,
    sourceScopeEvidenceLabel: sourceScope?.evidenceLabel ?? null,
    sources: Object.freeze(citations.sources),
    sourceCount: citations.sourceCount,
    sourceOmissionCount: citations.sourceOmissionCount,
  });
}

export function getCardCatalogMetadata() {
  const has = (predicate) => PRODUCTS.filter(predicate).length;
  return Object.freeze({
    version: SNAPSHOT.catalogVersion,
    sourceCommit: SNAPSHOT.sourceCommit,
    sourceSha256: SNAPSHOT.sourceSha256,
    license: SNAPSHOT.license,
    sourceUrl: SNAPSHOT.sourceUrl,
    productCount: PRODUCTS.length,
    communitySnapshotProductCount: SNAPSHOT.products.length,
    issuerCuratedProductCount: ISSUER_CURATED_PRODUCTS.length,
    fieldCoverage: Object.freeze({
      issuer: has((product) => Boolean(product.issuer)),
      officialProductUrl: PRODUCTS.filter((product) => Boolean(safeProduct(product).officialUrl)).length,
      citedSources: PRODUCTS.filter((product) => safeProduct(product).sources.length > 0).length,
      lastVerified: PRODUCTS.filter((product) => Boolean(safeProduct(product).lastVerified)).length,
      annualFee: PRODUCTS.filter((product) => safeProduct(product).annualFee !== null).length,
      rewardStructure: PRODUCTS.filter((product) => !PRODUCT_SOURCE_SCOPE_NOTES[product.id] && Boolean(product.rewards?.structure)).length,
      signupBonus: PRODUCTS.filter((product) => Boolean(safeProduct(product).signupBonus)).length,
      benefitDescriptions: PRODUCTS.filter((product) => safeProduct(product).benefits.length > 0).length,
    }),
    coverage: 'community_snapshot_with_issuer_curated_additions',
    accountTerms: 'never_established_by_this_catalog',
  });
}

export function searchCardCatalogProducts(query, { limit = 12 } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_SEARCH_RESULTS) throw new RangeError('Card catalog limit must be between 1 and 30');
  const raw = plainText(query, 100);
  const normalized = normalizeWords(raw);
  if (!normalized || normalized.length < 2) return Object.freeze([]);
  const products = PRODUCTS.filter((product) => {
    const haystack = normalizeWords(`${product.name} ${product.issuer} ${product.id}`);
    return haystack.includes(normalized);
  }).sort((left, right) => {
    const leftExact = productCore(left) === stripIssuer(normalized, ALL_ISSUER_NAMES) ? 0 : 1;
    const rightExact = productCore(right) === stripIssuer(normalized, ALL_ISSUER_NAMES) ? 0 : 1;
    return leftExact - rightExact || Number(right.status === 'active') - Number(left.status === 'active') || left.name.localeCompare(right.name);
  }).slice(0, limit);
  return Object.freeze(products.map(safeProduct));
}

export function getCardCatalogProductById(productId) {
  if (typeof productId !== 'string' || productId.length > 100) return null;
  const product = PRODUCTS.find((candidate) => candidate.id === productId);
  return product ? safeProduct(product) : null;
}

export function matchCardCatalogAccountName(accountName, { limit = 5 } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 10) throw new RangeError('Card discovery limit must be between 1 and 10');
  const raw = plainText(accountName, 160);
  if (!raw) return Object.freeze({ status: 'unknown', products: Object.freeze([]), reason: 'Account name is unavailable' });
  const withoutMask = raw.replace(/(?:ending\s+in|ends?\s+in|ending|\*{2,}|•{2,}|x{2,})\s*\d{0,4}$/i, '')
    .replace(/\b\d{4}\s*$/, ' ');
  const normalizedInput = normalizeWords(withoutMask);
  const exact = PRODUCTS.filter((product) => {
    const productIssuers = issuerNames(product);
    const accountCore = stripIssuer(withoutMask, productIssuers);
    const core = productCore(product);
    const issuerPresent = productIssuers.some((name) => ` ${normalizedInput} `.includes(` ${name} `));
    const exactProductLabel = normalizedInput === normalizeWords(product.name);
    return accountCore === core && (accountCore.length >= 5 || issuerPresent || exactProductLabel);
  });
  if (exact.length === 1) return Object.freeze({ status: 'candidate', match: 'normalized_product_name', product: safeProduct(exact[0]), products: Object.freeze([]) });
  if (exact.length > 1) return Object.freeze({ status: 'ambiguous', match: null, product: null, products: Object.freeze(exact.slice(0, limit).map(safeProduct)), reason: 'More than one catalog product shares this account name' });

  const issuerMatches = PRODUCTS.filter((product) => issuerNames(product).some((name) => normalizedInput === name || normalizedInput === `${name} credit`));
  const uniqueIssuers = [...new Map(issuerMatches.map((product) => [product.issuerId, product])).values()];
  if (uniqueIssuers.length === 1) return Object.freeze({ status: 'issuer_only', match: null, product: null, issuer: safeProduct(uniqueIssuers[0]), products: Object.freeze([]), reason: 'Issuer is identifiable, but the product variant is not' });
  return Object.freeze({ status: 'unknown', match: null, product: null, products: Object.freeze([]), reason: 'No exact supported product-name match; review the account evidence' });
}

export { SNAPSHOT as CARD_CATALOG_SNAPSHOT };
