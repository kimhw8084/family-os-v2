import { createHash } from "node:crypto";

export const ISSUER_BENEFIT_INTELLIGENCE_VERSION = "issuer-benefit-intelligence@85";

// Community-provided URLs never expand this allowlist. Issuer-disclosed
// co-brand product pages are included only when the card snapshot cites them.
const ISSUER_HOSTS = Object.freeze({
  amex: ["americanexpress.com", "amex.com", "schwab.com"],
  chase: ["chase.com", "chasecdn.com", "chasebenefits.com"],
  barclays: ["barclaycardus.com", "wyndhamrewardscreditcard.com", "boh.com"],
  "us-bank": ["usbank.com", "skypassvisa.com", "aaa.com"],
  synchrony: ["synchrony.com", "synchronybankterms.com", "syf.com", "carecredit.com", "verizon.com", "ss7.vzw.com", "cathaypacific.com", "onepay.com"],
  "capital-one": ["capitalone.com"],
  "bank-of-america": ["bankofamerica.com"],
  citi: ["citi.com", "citibank.com", "aa.com"],
  "wells-fargo": ["wellsfargo.com", "wf.com"],
  comenity: ["comenity.net", "breadfinancial.com", "aaa.com", "playstation.com"],
  "first-electronic-bank": ["cardless.com", "latam.com", "booking.com"],
  "credit-one-bank": ["creditonebank.com"],
  "navy-federal": ["navyfederal.org"],
  fnbo: ["fnbo.com", "jalusacardsupport.com", "anacardusa.com", "firstbankcard.com"],
  td: ["td.com", "tdbank.com"],
  usaa: ["usaa.com"],
  discover: ["discover.com"],
  bmo: ["bmo.com"],
  "first-bank-trust": ["bestwestern.com", "imprint.co"],
  "affinity-fcu": ["affinityfcu.com"],
  penfed: ["penfed.org"],
  ubs: ["ubs.com"],
  citizens: ["citizensbank.com"],
  "harvard-fcu": ["harvardfcu.org", "harvardcard.com"],
  icbc: ["icbc-us.com"],
  truist: ["truist.com"],
  "aod-fcu": ["aodfcu.com"],
  "coastal-community-bank": ["aven.com", "robinhood.com"],
  column: ["bilt.com", "biltrewards.com"],
  "fifth-third": ["53.com"],
  hsbc: ["us.hsbc.com"],
  "capital-bank": [],
  pnc: ["pnc.com"],
  sofi: ["sofi.com"],
  alliant: ["alliantcreditunion.org"],
  becu: ["becu.org"],
  cfna: ["cfna.com", "firestonecompleteautocare.com"],
  "city-national-bank": ["cnb.com"],
  "merrick-bank": ["ollocard.com"],
  "lead-bank": ["nibbles.com", "revolut.com"],
  "goldman-sachs": ["apple.com"],
  "cross-river-bank": ["upgrade.com"],
  elan: ["fidelity.com"],
  "first-tech-fcu": ["firsttechfed.com"],
  regions: ["regions.com"],
  "stanford-fcu": ["sfcu.org"],
  "evolve-bank-trust": ["step.com"],
  webbank: ["gemini.com"],
  wescom: ["wescom.org"],
});
const KNOWN_REFERRAL_HOSTS = new Set(["cards.barclaycardus.com", "www.wyndhamrewardscreditcard.com"]);
// Product-specific partner hosts stay outside the issuer-wide allowlist. These
// exact hostnames are present in the pinned community product snapshot and
// each hostname is dedicated to the matching co-branded card product.
const PRODUCT_SOURCE_HOSTS = Object.freeze({
  "us-synchrony-mylowes-pro-rewards-amex": Object.freeze(["www.lowes.com"]),
  "us-barclays-holland-america-line-rewards-visa": Object.freeze(["www.hollandamericavisa.com"]),
  "us-barclays-priceline-vip-rewards-visa": Object.freeze(["www.pricelinevisa.com"]),
  "us-barclays-rci-elite-rewards-world-mastercard": Object.freeze(["www.rcimastercard.com"]),
  "us-barclays-wyndham-rewards-earner-business": Object.freeze(["www.wyndhamhotels.com"]),
});
const AMEX_MEMBERSHIP_REWARDS_TERMS_URL = "https://www.americanexpress.com/content/dam/amex/us/rewards/membership-rewards/mr-terms-conditions-november-2026.pdf";
const AMEX_CASH_MAGNET_Q3_TERMS_URL = "https://www.americanexpress.com/content/dam/amex/en-us/company/legal/cardmember-agreements/public-site-2026-q3-pdf-cmas/cps-lending/amex-cash-magnet-09-30-2026.pdf";
const AMEX_LOWES_BUSINESS_REWARDS_TERMS_URL = "https://www.americanexpress.com/content/dam/amex/en-us/company/legal/cardmember-agreements/public-site-2021-08-31-pdf-cma/lowes-business-rewards-card-08-31-2021.pdf";
const MYLOWES_PRO_SYNCHRONY_TERMS_URL = "https://businessapply.syf.com/cs/groups/public/documents/eb_tcdoc/CML/eb061339.html";
const MYLOWES_BUSINESS_CREDIT_URL = "https://www.lowes.com/l/Credit/business-credit-center";
const MYLOWES_PRO_TERMS_URL = "https://www.lowes.com/l/about/terms-and-conditions-of-use";
const BOFA_PREMIUM_REWARDS_DISCLOSURE_URL = "https://secure.bankofamerica.com/apply-now-services/credit-cards/rest/get-disclosures/v1/usa/show-in-browser?cId=4079490&isMobile=true&locale=en_US&poCd=57";
// Product-scoped official issuer benefit pages pinned by the application.
// Community URLs cannot extend source acquisition.
const ISSUER_TERM_SOURCE_OVERRIDES = Object.freeze({
  // The archived agreement is product-specific and machine-readable even
  // though the older application page now redirects to a generic card list.
  // Its edition is preserved as source evidence; the filename does not make
  // any reward rate effective for a household account.
  "us-amex-cash-magnet": Object.freeze([
    AMEX_CASH_MAGNET_Q3_TERMS_URL,
  ]),
  "us-amex-lowes": Object.freeze([
    AMEX_LOWES_BUSINESS_REWARDS_TERMS_URL,
  ]),
  "us-synchrony-mylowes-pro-rewards-amex": Object.freeze([
    MYLOWES_PRO_SYNCHRONY_TERMS_URL,
    MYLOWES_BUSINESS_CREDIT_URL,
    MYLOWES_PRO_TERMS_URL,
  ]),
  "us-amex-everyday-preferred": Object.freeze([AMEX_MEMBERSHIP_REWARDS_TERMS_URL]),
  "us-amex-green": Object.freeze([AMEX_MEMBERSHIP_REWARDS_TERMS_URL]),
  "us-amex-gold": Object.freeze([
    "https://www.americanexpress.com/en-us/account/get-started/gold/explore-benefits",
  ]),
  "us-amex-corporate-platinum": Object.freeze([
    "https://www.americanexpress.com/en-us/business/corporate/cards/platinum-card/benefit-terms-assurance-disclosures/",
  ]),
  "us-capital-one-spark-1-5-cash-select": Object.freeze([
    "https://www.capitalone.com/small-business/credit-cards/spark-cash-select/",
  ]),
  "us-discover-it-secured": Object.freeze([
    "https://www.discover.com/credit-cards/secured-credit-card/",
  ]),
  "us-chase-sapphire-reserve": Object.freeze([
    "https://www.chase.com/sapphire-cards/personal/reserve",
    // This shared issuer terms page contains separate Reserve and Preferred
    // sections. It is pinned only for those exact products and parsed against
    // each product's own benefit outlines.
    "https://www.chase.com/personal/credit-cards/offerdetails/chasesapphire",
    "https://www.chasebenefits.com/K113-006/pdf/BGC11559.pdf",
  ]),
  "us-chase-sapphire-preferred": Object.freeze([
    "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0551_0560_Web.pdf",
    "https://www.chase.com/personal/credit-cards/offerdetails/chasesapphire",
    "https://www.chase.com/sapphire-cards/personal/preferred",
  ]),
  "us-chase-world-of-hyatt": Object.freeze([
    "https://creditcards.chase.com/travel-credit-cards/world-of-hyatt",
  ]),
  "us-chase-world-of-hyatt-business": Object.freeze([
    "https://creditcards.chase.com/travel-credit-cards/world-of-hyatt",
    "https://creditcards.chase.com/business-credit-cards/world-of-hyatt/hyatt-business-card",
  ]),
  "us-us-bank-business-altitude-power": Object.freeze([
    "https://rewards.usbank.com/benefits/card/BizAltitudePowerVSBenefits/program-rules",
    "https://rewards.usbank.com/benefits/card/BizAltitudePowerVSBenefits/faqs",
  ]),
  "us-us-bank-business-leverage": Object.freeze([
    "https://rewards.usbank.com/benefits/card/BizLeverageBenefits/program-rules",
    "https://rewards.usbank.com/benefits/card/BizLeverageBenefits/faqs",
  ]),
  "us-citi-strata-premier": Object.freeze([
    "https://www.citi.com/credit-cards/credit-card-rewards/citi-strata-premier-benefits",
  ]),
  "us-chase-ritz-carlton-rewards": Object.freeze([
    "https://marriott.chase.com/ritz-carlton/benefits",
  ]),
  "us-capital-one-venture-x": Object.freeze([
    "https://www.capitalone.com/learn-grow/more-than-money/all-about-venture-x/",
    "https://www.capitalone.com/learn-grow/money-management/credit-cards-rewards-benefits/",
  ]),
  "us-comenity-nfl-extra-points": Object.freeze([
    "https://d.comenity.net/nflvisa/common/legal/rewardstermsandconditionsdisclosure.xhtml",
  ]),
  "us-icbc-us-premier-visa-signature": Object.freeze([
    "https://www.icbc-us.com/en/column/1438058793715253373.html",
  ]),
  "us-synchrony-cathay-pacific": Object.freeze([
    "https://credit.syf.com/essimages/cs/groups/ess_webasset/dualcard/@cathay/en/html/ess011383.html",
  ]),
  "us-synchrony-verizon-visa": Object.freeze([
    "https://www.verizon.com/support/verizon-visa-card-rewards-legal/",
    "https://www.verizon.com/support/verizon-visa-card-faqs/",
  ]),
  "us-synchrony-walmart-onepay-cashrewards": Object.freeze([
    "https://www.onepay.com/legal/onepay-rewards-terms",
    "https://apply.syf.com/cs/groups/public/documents/et_tcdoc/e079073.pdf",
  ]),
  "us-barclays-hawaiian-airlines-world-elite": Object.freeze([
    "https://www.boh.com/personal/credit-card/benefits",
  ]),
  "us-barclays-holland-america-line-rewards-visa": Object.freeze([
    "https://www.barclaycardus.com/applycontent/TnCs.jsp?tc49251",
  ]),
  "us-barclays-priceline-vip-rewards-visa": Object.freeze([
    "https://www.barclaycardus.com/applycontent/TnCs.jsp?tc49076",
  ]),
  "us-barclays-rci-elite-rewards-world-mastercard": Object.freeze([
    "https://www.barclaycardus.com/applycontent/TnCs.jsp?tc48579",
  ]),
  "us-barclays-wyndham-rewards-earner": Object.freeze([
    "https://www.barclaycardus.com/applycontent/TnCs.jsp?tc49156",
  ]),
  "us-barclays-wyndham-rewards-earner-plus": Object.freeze([
    "https://www.barclaycardus.com/applycontent/TnCs.jsp?tc49153",
  ]),
  "us-barclays-wyndham-rewards-earner-business": Object.freeze([
    "https://www.wyndhamrewardscreditcard.com/earner-business-card/",
    "https://www.wyndhamhotels.com/wyndham-rewards/earner-card-perks",
    "https://www.wyndhamhotels.com/wyndham-rewards/terms",
    "https://www.barclaycardus.com/apply/action/tncContent?prodidreq=CBVVB82804",
  ]),
  "us-cb2-visa-signature": Object.freeze([
    "https://cb2.imprint.co/credit/legal/rewards-terms/en-us",
    "https://media-assets.imprint.co/partners/cb2/legal/rewards-terms-en",
  ]),
  "us-crate-and-barrel-visa-signature": Object.freeze([
    "https://crate.imprint.co/credit/legal/rewards-terms/en-us",
    "https://media-assets.imprint.co/partners/cbh/legal/rewards-terms-en",
  ]),
  "us-td-aeroplan-visa-signature": Object.freeze([
    "https://www.feeds.td.com/en/document/oao/pdf/CC_AER.pdf",
  ]),
  "us-us-bank-altitude-reserve": Object.freeze([
    "https://rewards.usbank.com/benefits/card/AltitudeReserveBenefits/faqs",
    "https://rewards.usbank.com/benefits/card/AltitudeReserveBenefits/program-rules",
  ]),
  "us-bank-of-america-premium-rewards": Object.freeze([
    // This issuer benefit page is explicitly linked from the exact Premium
    // Rewards product page and its H1 names that card product.
    "https://www.bankofamerica.com/credit-cards/premium-benefits/",
    // Exact Bank of America product disclosure: includes this product's
    // bonus, reward program, and its two statement-credit terms.
    BOFA_PREMIUM_REWARDS_DISCLOSURE_URL,
  ]),
  "us-us-bank-flexperks-travel-rewards": Object.freeze([
    "https://rewards.usbank.com/benefits/card/FlexPerksTravelBenefits/faqs",
    "https://rewards.usbank.com/benefits/card/FlexPerksTravelBenefits/program-rules",
  ]),
  "us-usaa-rewards-visa-signature": Object.freeze([
    "https://content.usaa.com/mcontent/static_assets/Media/universal_guide_to_benefits.pdf",
  ]),
  "us-first-ana-card-usa-plus": Object.freeze([
    "https://www.anacardusa.com/en/benefits/",
  ]),
});
// These partner legal routes redirect to one immutable, product-specific
// Imprint PDF. Permit only the observed source-to-document pairs.
const PRODUCT_SOURCE_REDIRECTS = Object.freeze({
  "us-barclays-wyndham-rewards-earner-business": Object.freeze({
    "https://www.barclaycardus.com/apply/action/tncContent?prodidreq=CBVVB82804": "https://www.barclaycardus.com/applycontent/TnCs.jsp?tc43114",
  }),
  "us-bank-of-america-platinum-plus": Object.freeze({
    "https://www.bankofamerica.com/smallbusiness/credit-cards/products/platinum-plus-business-credit-card/": "https://business.bankofamerica.com/en/credit-cards/platinum-plus",
  }),
  "us-chase-freedom-unlimited": Object.freeze({
    "https://chase.com/freedomunlimited/rewardsagreement": "https://www.chase.com/freedomunlimited/rewardsagreement",
    "https://www.chase.com/freedomunlimited/rewardsagreement": "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0509_Web.pdf",
  }),
  "us-chase-aeroplan": Object.freeze({
    "https://www.chase.com/aeroplancard/rewardsagreement": "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0538_Web.pdf",
  }),
  "us-chase-doordash-rewards-mastercard": Object.freeze({
    "https://www.chase.com/doordash/rewardsagreement": "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0542_Web.pdf",
  }),
  "us-chase-freedom-flex": Object.freeze({
    "https://www.chase.com/freedomflex/rewardsagreement": "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0534_Web.pdf",
  }),
  "us-chase-freedom-rise": Object.freeze({
    "https://chase.com/freedomrise/rewardsagreement": "https://www.chase.com/freedomrise/rewardsagreement",
    "https://www.chase.com/freedomrise/rewardsagreement": "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0540_Web.pdf",
  }),
  "us-chase-iberia-signature": Object.freeze({
    "https://www.chase.com/iberiacard/rewardsagreement": "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0527_Web.pdf",
  }),
  "us-chase-sapphire-preferred": Object.freeze({
    "https://www.chase.com/sapphirepreferred/rewardsagreement": "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0551_0560_Web.pdf",
  }),
  "us-chase-sapphire-reserve": Object.freeze({
    "https://www.chase.com/sapphirereserve/rewardsagreement": "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0550_Web.pdf",
  }),
  "us-chase-united-business": Object.freeze({
    "https://www.chase.com/unitedbusinesscard/rewardsagreement": "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0303_Web.pdf",
  }),
  "us-chase-united-club-business": Object.freeze({
    "https://www.chase.com/unitedclubbusinesscard/rewardsagreement": "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0479_Web.pdf",
  }),
  "us-chase-united-explorer": Object.freeze({
    "https://www.chase.com/unitedexplorercard/rewardsagreement": "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0480_Web.pdf",
  }),
  "us-chase-united-gateway": Object.freeze({
    "https://www.chase.com/unitedgatewaycard/rewardsagreement": "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0261_0262_Web.pdf",
  }),
  "us-chase-united-quest": Object.freeze({
    "https://www.chase.com/unitedquestcard/rewardsagreement": "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0278_Web.pdf",
  }),
  "us-chase-world-of-hyatt": Object.freeze({
    "https://www.chase.com/worldofhyattcard/rewardsagreement": "https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0456_Web.pdf",
  }),
  "us-chase-disney": Object.freeze({
    "https://www.chase.com/disneyrewardsterms": "https://asset.chase.com/content/dam/card/rulesregulations/en/RPC0044_0474_0553.pdf",
  }),
  "us-cb2-visa-signature": Object.freeze({
    "https://cb2.imprint.co/credit/legal/rewards-terms/en-us": "https://media-assets.imprint.co/partners/cb2/legal/rewards-terms-en",
  }),
  "us-crate-and-barrel-visa-signature": Object.freeze({
    "https://crate.imprint.co/credit/legal/rewards-terms/en-us": "https://media-assets.imprint.co/partners/cbh/legal/rewards-terms-en",
  }),
  "us-column-bilt-blue": Object.freeze({
    "https://www.biltrewards.com/terms/blue-card-guide-to-benefits": "https://www.bilt.com/terms/blue-card-guide-to-benefits",
  }),
  "us-column-bilt-obsidian": Object.freeze({
    "https://www.biltrewards.com/terms/obsidian-card-guide-to-benefits": "https://www.bilt.com/terms/obsidian-card-guide-to-benefits",
  }),
  "us-column-bilt-palladium": Object.freeze({
    "https://www.biltrewards.com/terms/palladium-card-guide-to-benefits": "https://www.bilt.com/terms/palladium-card-guide-to-benefits",
  }),
});
const PRODUCT_SOURCE_RELEVANCE_OVERRIDES = Object.freeze({
  "us-chase-world-of-hyatt": Object.freeze({
    reject: Object.freeze(["https://www.chase.com/worldofhyattbuscard/rewardsagreement"]),
  }),
  "us-chase-world-of-hyatt-business": Object.freeze({
    accept: Object.freeze(["https://www.chase.com/worldofhyattbuscard/rewardsagreement"]),
  }),
});
const STOP_WORDS = new Set(["the", "and", "with", "for", "from", "your", "you", "are", "this", "that", "card", "credit", "benefit", "benefits", "annual", "year", "per", "up", "to", "on", "at", "in", "of", "a", "an", "is", "be", "will", "may", "can", "when", "if", "each", "all", "or", "plus", "statement", "fee", "reward"]);
const MAX_SOURCE_CHARS = 2_000_000;
const MAX_BENEFITS = 40;
const MAX_EVIDENCE_PER_FIELD = 5;
const MAX_EXCLUSION_EVIDENCE = 16;
export const MAX_DISCOVERED_ISSUER_TERM_SOURCES = 8;
const PRODUCT_SOURCE_CANONICAL_URLS = Object.freeze({
  "us-citi-aadvantage-executive": Object.freeze({
    "https://creditcards.aa.com/citi-executive-card-american-airlines-direct/": "https://creditcards.aa.com/credit-cards/citi-executive-card-american-airlines-direct/",
  }),
  "us-citi-aadvantage-mileup": Object.freeze({
    "https://creditcards.aa.com/citi-mileup-card-american-airlines-direct/": "https://creditcards.aa.com/credit-cards/citi-mileup-card-american-airlines-direct/",
  }),
  "us-amex-corporate-platinum": Object.freeze({
    "https://www.americanexpress.com/en-us/business/corporate/cards/platinum-card/": "https://www.americanexpress.com/en-us/business/corporate/more-corporate-cards/platinum-card/",
  }),
  "us-capital-one-spark-1-5-cash-select": Object.freeze({
    "https://www.capitalone.com/small-business/credit-cards/spark-cash-select": "https://www.capitalone.com/small-business/credit-cards/spark-cash-select/",
  }),
  "us-discover-it-secured": Object.freeze({
    "https://www.discover.com/credit-cards/secured/": "https://www.discover.com/credit-cards/secured-credit-card/",
  }),
  "us-barclays-wyndham-rewards-earner-business": Object.freeze({
    "https://www.wyndhamrewardscreditcard.com/earner-business": "https://www.wyndhamrewardscreditcard.com/earner-business-card/",
    "https://www.wyndhamrewardscreditcard.com/earner-business-card/www.WyndhamRewards.com/terms/cardmemberrate": "https://www.wyndhamhotels.com/wyndham-rewards/earner-card-perks",
    "https://www.wyndhamhotels.com/en-us/wyndham-rewards/earner-card-perks": "https://www.wyndhamhotels.com/wyndham-rewards/earner-card-perks",
  }),
  "us-barclays-princess-rewards-visa": Object.freeze({
    "https://cards.barclaycardus.com/credit-card/fa2c9fe2-570f-4194-83e3-8db3ed2700b7": "https://cards.barclaycardus.com/banking/credit-card/princess/visa-signature/co-brand-partner-site/fa2c9fe2-570f-4194-83e3-8db3ed2700b7/",
    "https://cards.barclaycardus.com/banking/credit-card/princess/visa-signature/co-brand-partner-site/fa2c9fe2-570f-4194-83e3-8db3ed2700b7/?proveEnabled=false": "https://cards.barclaycardus.com/banking/credit-card/princess/visa-signature/co-brand-partner-site/fa2c9fe2-570f-4194-83e3-8db3ed2700b7/",
  }),
  "us-wells-fargo-choice-privileges": Object.freeze({
    "https://creditcards.wellsfargo.com/wells-fargo-choice-privileges-credit-cards/": "https://creditcards.wellsfargo.com/wells-fargo-choice-privileges-credit-cards",
    "https://creditcards.wellsfargo.com/wells-fargo-choice-privileges-credit-cards/?sub_channel=WEB&vendor_code=WF": "https://creditcards.wellsfargo.com/wells-fargo-choice-privileges-credit-cards",
    "https://creditcards.wellsfargo.com/wells-fargo-choice-privileges-credit-cards?sub_channel=WEB&vendor_code=WF": "https://creditcards.wellsfargo.com/wells-fargo-choice-privileges-credit-cards",
  }),
  "us-wells-fargo-choice-privileges-select": Object.freeze({
    "https://creditcards.wellsfargo.com/wells-fargo-choice-privileges-credit-cards/": "https://creditcards.wellsfargo.com/wells-fargo-choice-privileges-credit-cards",
    "https://creditcards.wellsfargo.com/wells-fargo-choice-privileges-credit-cards/?sub_channel=WEB&vendor_code=WF": "https://creditcards.wellsfargo.com/wells-fargo-choice-privileges-credit-cards",
    "https://creditcards.wellsfargo.com/wells-fargo-choice-privileges-credit-cards?sub_channel=WEB&vendor_code=WF": "https://creditcards.wellsfargo.com/wells-fargo-choice-privileges-credit-cards",
  }),
  "us-bank-of-america-business-advantage-customized-cash": Object.freeze({
    "https://www.bankofamerica.com/smallbusiness/credit-cards/products/cash-rewards-business-credit-card": "https://business.bankofamerica.com/en/credit-cards/business-advantage-customized-cash-rewards",
    "https://www.bankofamerica.com/smallbusiness/credit-cards/products/cash-rewards-business-credit-card/": "https://business.bankofamerica.com/en/credit-cards/business-advantage-customized-cash-rewards",
  }),
  "us-bank-of-america-business-advantage-travel-rewards": Object.freeze({
    "https://www.bankofamerica.com/smallbusiness/credit-cards/products/travel-rewards-business-credit-card": "https://business.bankofamerica.com/en/credit-cards/business-advantage-travel-rewards",
    "https://www.bankofamerica.com/smallbusiness/credit-cards/products/travel-rewards-business-credit-card/": "https://business.bankofamerica.com/en/credit-cards/business-advantage-travel-rewards",
  }),
  "us-bank-of-america-business-advantage-unlimited-cash": Object.freeze({
    "https://www.bankofamerica.com/smallbusiness/credit-cards/products/unlimited-cash-rewards-business-credit-card": "https://business.bankofamerica.com/en/credit-cards/business-advantage-unlimited-cash-rewards",
    "https://www.bankofamerica.com/smallbusiness/credit-cards/products/unlimited-cash-rewards-business-credit-card/": "https://business.bankofamerica.com/en/credit-cards/business-advantage-unlimited-cash-rewards",
  }),
  "us-usaa-cashback-rewards-plus-amex": Object.freeze({
    "https://www.usaa.com/banking/credit-cards-public/cash-back/rewards-plus/?akredirect=true": "https://www.usaa.com/banking/credit-cards-public/cash-back/rewards-plus/",
  }),
  "us-usaa-eagle-adapt-visa": Object.freeze({
    "https://www.usaa.com/banking/credit-cards-public/cash-back/eagle-adapt/?akredirect=true": "https://www.usaa.com/banking/credit-cards-public/cash-back/eagle-adapt/",
    "https://www.usaa.com/banking/credit-cards-public/cash-back/eagle-adapt/rates-and-fees/?akredirect=true": "https://www.usaa.com/banking/credit-cards-public/cash-back/eagle-adapt/rates-and-fees/",
  }),
  "us-usaa-eagle-ascend-amex": Object.freeze({
    "https://www.usaa.com/banking/credit-cards-public/build-credit/eagle-ascend/?akredirect=true": "https://www.usaa.com/banking/credit-cards-public/build-credit/eagle-ascend/",
    "https://www.usaa.com/banking/credit-cards-public/build-credit/eagle-ascend/rates-and-fees/?akredirect=true": "https://www.usaa.com/banking/credit-cards-public/build-credit/eagle-ascend/rates-and-fees/",
  }),
  "us-usaa-eagle-navigator-visa-signature": Object.freeze({
    "https://www.usaa.com/banking/credit-cards-public/rewards/travel-eagle-navigator/?akredirect=true": "https://www.usaa.com/banking/credit-cards-public/rewards/travel-eagle-navigator/",
  }),
  "us-usaa-preferred-cash-rewards-visa-signature": Object.freeze({
    "https://www.usaa.com/banking/credit-cards-public/cash-back/preferred-cash/?akredirect=true": "https://www.usaa.com/banking/credit-cards-public/cash-back/preferred-cash/",
  }),
  "us-usaa-rate-advantage-visa-platinum": Object.freeze({
    "https://www.usaa.com/banking/credit-cards-public/low-interest/rate-advantage/?akredirect=true": "https://www.usaa.com/banking/credit-cards-public/low-interest/rate-advantage/",
  }),
  "us-usaa-secured-amex": Object.freeze({
    "https://www.usaa.com/banking/credit-cards-public/build-credit/secured-american-express/?akredirect=true": "https://www.usaa.com/banking/credit-cards-public/build-credit/secured-american-express/",
  }),
  "us-wells-fargo-active-cash": Object.freeze({
    "https://creditcards.wellsfargo.com/active-cash-credit-card/?sub_channel=WEB&vendor_code=WF": "https://creditcards.wellsfargo.com/active-cash-credit-card/",
  }),
  "us-wells-fargo-autograph-journey": Object.freeze({
    "https://creditcards.wellsfargo.com/autograph-journey-visa-credit-card?sub_channel=WEB&vendor_code=WF": "https://creditcards.wellsfargo.com/autograph-journey-visa-credit-card",
  }),
  "us-wells-fargo-expedia-one-key": Object.freeze({
    "https://creditcards.wellsfargo.com/one-key-credit-card/?sub_channel=WEB&vendor_code=WF": "https://creditcards.wellsfargo.com/one-key-credit-card/",
  }),
  "us-wells-fargo-reflect": Object.freeze({
    "https://creditcards.wellsfargo.com/reflect-visa-credit-card/?sub_channel=WEB&vendor_code=WF": "https://creditcards.wellsfargo.com/reflect-visa-credit-card/",
  }),
  "us-wells-fargo-signify-business-cash": Object.freeze({
    "https://creditcards.wellsfargo.com/business-credit-cards/signify-business-cash-credit-card?sub_channel=WEB&vendor_code=WF": "https://creditcards.wellsfargo.com/business-credit-cards/signify-business-cash-credit-card",
  }),
  "us-chase-sapphire-preferred": Object.freeze({
    "https://creditcards.chase.com/rewards-credit-cards/sapphire/preferred": "https://www.chase.com/sapphire-cards/personal/preferred",
    "https://www.chase.com/personal/credit-cards/sapphire/preferred": "https://www.chase.com/sapphire-cards/personal/preferred",
    "https://www.chase.com/sapphire-cards/personal/preferred/": "https://www.chase.com/sapphire-cards/personal/preferred",
  }),
  "us-chase-sapphire-reserve": Object.freeze({
    "https://creditcards.chase.com/rewards-credit-cards/sapphire/reserve": "https://www.chase.com/sapphire-cards/personal/reserve",
    "https://www.chase.com/personal/credit-cards/sapphire/reserve": "https://www.chase.com/sapphire-cards/personal/reserve",
  }),
});
const CURATED_BENEFIT_HEADING_ALIASES = Object.freeze({
  "us-synchrony-mylowes-pro-rewards-amex": Object.freeze({
    "pro-rewards-points": [
      /^make purchases with the card and earn mylowe.?s rewards points\b/i,
      /^earning mylowe.?s rewards points\b/i,
    ],
  }),
  "us-amex-everyday-preferred": Object.freeze({
    "extra-points-30-purchases": [/^50%\s+extra points\b/i],
  }),
  "us-bank-of-america-premium-rewards": Object.freeze({
    "airline-incidental-credit": [
      /^get up to \$\s*100 in airline incidental statement credits\b/i,
      /^airline incidental statement credit\b/i,
    ],
    "airport-security-credit": [
      /^get up to \$\s*100 in airport security statement credits\b/i,
      /^airport security statement credit\b/i,
    ],
    "travel-insurance-protections": [
      /^trip delay reimbursement\b/i,
      /^trip cancellation\s*\/\s*interruption\b/i,
      /^baggage delay\b/i,
      /^lost luggage reimbursement\b/i,
      /^travel and emergency assistance services\b/i,
      /^emergency evacuation and transportation coverage\b/i,
    ],
    "purchase-protections": [
      /^purchase security\b/i,
      /^warranty manager service\b/i,
      /^return protection\b/i,
    ],
    "visa-signature-concierge": [/^concierge service\b/i],
  }),
  "us-barclays-wyndham-rewards-earner-business": Object.freeze({
    "diamond-status": [/^get diamond!?$/i],
    "wholesale-club-credit": [
      /^\(10\)\s*\$65\s+annual wholesale statement credit\s*:/i,
      /^\$65\s*:\s*statement credit after making eligible wholesale membership club purchases\b/i,
    ],
    "accounting-software-credit": [
      /^\(12\)\s*\$50\s+annual accounting software statement credit\s*:/i,
    ],
    "cardmember-booking-discount": [
      /^save with our cardmember rate\b/i,
      /^(?:<b>\s*)?\*?\s*wyndham rewards rate\s*&\s*cardmember rate terms\s*&\s*conditions\b/i,
    ],
    "anniversary-bonus": [/^\(2\)\s*anniversary bonus\s*:/i],
    "free-night-redemption-discount": [
      /^earn free nights faster\b/i,
      /^\(4\)\s*cardmember redemption discount\s*:/i,
      /^wyndham rewards earner business card\s*\(opened (?:prior to|on or after) june 17,? 2026\)\s*:/i,
    ],
  }),
  "us-chase-ritz-carlton-rewards": Object.freeze({
    "club-level-upgrade": [/^the ritz-carlton club level\b/i],
    "hotel-credit": [/^\$\s*100 hotel credit\b/i],
    "airport-lounge-access": [/^access airport lounges worldwide\b/i],
    "no-foreign-transaction-fees": [/^\$\s*0 foreign transaction fees\b/i],
    "platinum-elite-status": [/^path to platinum elite status\b/i],
  }),
  "us-chase-sapphire-reserve": Object.freeze({
    "ihg-platinum-status": [/^ihg(?:®)? one rewards platinum elite status\b/i],
    "apple-subscriptions": [/^apple tv and apple music, worth \$\s*324 annually\b/i],
    "doordash-membership": [/^.{0,100}\bcomplimentary dashpass membership\b/i],
    "doordash-promos": [/^up to \$\s*420 annually in monthly doordash promos\b/i],
    "stubhub-credit": [/^up to \$\s*300 in annual credits\b/i],
    "lyft-ride-credit-points": [/^\$\s*120 and 5x total points on lyft rides\b/i],
    "peloton-credit-points": [/^10x points and \$\s*120 annual credit\b/i],
    "edit-hotel-credit": [/^\s*\$\s*500\s+credit for stays with the edit\b/i],
    "lounge-network": [/\b(?:chase sapphire lounge|priority pass lounge)\b/i],
    "dining-credit": [/\b(?:sapphire exclusive tables|dining credit)\b/i],
    "primary-rental-cdw": [/\bauto rental (?:collision damage waiver|coverage)\b/i],
    "trip-cancellation": [/\btrip cancellation and interruption insurance\b/i],
  }),
  "us-chase-sapphire-preferred": Object.freeze({
    "doorstep-delivery": [/^complimentary dashpass(?: membership)?\b/i],
    "doordash-monthly-promo": [/^\$\s*10 monthly promotion on doordash non-restaurant orders?\b/i,
      /^complimentary dashpass membership\b/i],
    "apple-tv-subscription": [/^complimentary apple tv for chase sapphire preferred\b/i],
    "hotel-credit": [/^\$\s*100 annual chase travel hotel credit\b/i],
    "application-fee-credit": [/^global entry or tsa precheck(?:\s*®)? or nexus application fee statement credit\b/i],
    "peloton-points-boost": [/^10x or 5x total points on eligible peloton equipment and accessory purchases\b/i,
      /^5x points on peloton\b/i],
    "lyft-points-boost": [/^5x points offer on lyft purchases\b/i, /^5x points on lyft rides\b/i],
  }),
  "us-chase-disney-inspire": Object.freeze({
    "disney-streaming-credit": [/^\$\s*10 statement credit on qualifying subscriptions each month\b/i],
    "disney-resort-rewards": [/^200 disney rewards dollars on u\.s\. disney resort spend each anniversary year\b/i],
    "theme-park-ticket-credit": [/^\$\s*100 statement credit on u\.s\. disney theme park tickets spend each anniversary year\b/i],
  }),
  "us-icbc-us-premier-visa-signature": Object.freeze({
    "visa-signature-concierge": [/^\s*(?:•\s*)?(?:24\/7\s+)?visa signature concierge service\b/i],
  }),
  "us-amex-platinum": Object.freeze({
    "hotel-fine-hotels": [/\bfine hotels \+ resorts\b/i, /\bhotel collection\b/i],
    "hotel-credit": [/^\s*(?:\$\s*600\s+)?hotel credit\b/i],
    "clear-credit": [/^\s*(?:\$\s*219\s+)?clear\+ credit\b/i, /^clear\+ gets you to your gate faster\b/i],
    "resy-credit": [/^\s*(?:\$\s*400\s+)?resy credit\b/i],
    "digital-entertainment-credit": [/^\s*(?:\$\s*300\s+)?digital entertainment credit\b/i],
    "lululemon-credit": [/^\s*(?:\$\s*300\s+)?lululemon credit\b/i],
    "walmart-plus-credit": [/^\s*(?:\$\s*155\s+)?walmart\+ credit\b/i],
    "oura-ring-credit": [/^\s*(?:\$\s*200\s+)?oura ring credit\b/i],
    "global-entry-tsa": [/\bfee credit for global entry or tsa precheck\b/i],
    "uber-one": [/\buber one credit\b/i],
  }),
  "us-capital-one-venture-x": Object.freeze({
    "priority-pass": [/\bpriority pass.{0,8}lounges?\b/i],
    "capital-one-lounges": [/\bcapital one lounges?\b/i],
    "annual-travel-credit": [/\btravel credits?:\s*\$\s*300 annual credit to use through capital one travel\b/i,
      /\breceive a \$\s*300 annual travel credit for bookings through capital one travel\b/i],
    "anniversary-miles": [/\banniversary bonus:\s*10,000 bonus miles every year, starting on your first anniversary\b/i],
    "tsa-global-entry": [/\bglobal entry or tsa precheck(?:\s*®)? reimbursement:\s*up to a \$\s*120 statement credit on your application fee\b/i,
      /\breceive up to a \$\s*120 credit for global entry or tsa precheck(?:\s*®)? application fees?\b/i],
  }),
  "us-citi-strata-premier": Object.freeze({
    "hotel-credit": [/^\s*annual hotel credit\b/i],
  }),
  "us-synchrony-cathay-pacific": Object.freeze({
    "business-class-lounge-redemption": [/\bcathay business class lounge access redemption\b/i],
    "redemption-discount": [/\b10% redemption discount on hotel(?: stays?)? and experiences\b/i],
    "flight-discount": [/\bsave up to 15% on eligible flights\b/i],
    "status-points": [/\bstatus points\b/i],
  }),
  "us-synchrony-verizon-visa": Object.freeze({
    "auto-pay-savings": [/\bnew enrollees? to verizon'?s auto pay for (?:wireless|fios) bills\b/i, /\bauto pay and paper[- ]free billing is required for verizon bill discount\b/i],
    "device-financing": [/\bdevice financing offer for verizon visa card\b/i, /\binterest[- ]free financing with 36 equal monthly payments\b/i],
  }),
  "us-synchrony-walmart-onepay-cashrewards": Object.freeze({
    // OnePay's official program terms have one unmarked, product-specific
    // paragraph introducing the card's earning section. Use its exact opener
    // as a section boundary so neighboring deposit-account terms stay out.
    "cashrewards-program": [/^a cashrewards card earns onepay points on purchases/i],
  }),
  "us-us-bank-flexperks-travel-rewards": Object.freeze({
    "award-ticket-incidental-reimbursement": [/\bairline allowance\b/i],
  }),
  "us-usaa-rewards-visa-signature": Object.freeze({
    "auto-rental-coverage": [/\bauto rental collision damage waiver\b/i],
    "trip-cancellation-interruption": [/\btrip cancellation\s*\/\s*trip interruption\b/i],
    "baggage-delay": [/\bbaggage delay reimbursement\b/i],
  }),
  "us-barclays-hawaiian-airlines-world-elite": Object.freeze({
    "fifty-off-companion-discount": [/^one-time 50%-off companion discount\b/i],
    "hundred-companion-discount": [/^\$100 companion discount\b/i],
    "two-free-checked-bags": [/^two free checked bags\b/i],
    "no-foreign-transaction-fees": [/^no foreign transaction fees\b/i],
    "points-never-expire": [/^points that never expire\b/i],
  }),
  "us-first-ana-card-usa-plus": Object.freeze({
    "extra-flight-bonus-miles": [/\badditional flight bonus miles\b/i, /\b25% flight bonus miles\b/i],
    "first-purchase-bonus": [/\bearn 5,000 bonus miles after your first purchase\b/i],
    "ana-partner-discounts": [/\bdiscount benefits at ana partner hotels and group retail stores\b/i],
  }),
});
const CURATED_PRODUCT_SECTION_BOUNDARIES = Object.freeze({
  "us-chase-disney-inspire": Object.freeze([
    // Chase's product page renders this adjacent redemption section as a
    // plain div, not a semantic heading. Without the source-boundary rule,
    // its Pay Yourself Back terms share the streaming-credit benefit block
    // because both sections mention statement credits and the same merchants.
    /^redeem disney rewards dollars with pay yourself back\b/i,
    /^disney theme park\s*&\s*resort perks$/i,
    /^card designs$/i,
  ]),
  "us-synchrony-walmart-onepay-cashrewards": Object.freeze([/^deposit account$/i]),
  // This archived USAA guide contains Visa Signature services outside the
  // five catalog benefits. Keep those exact PDF sections from leaking into a
  // preceding catalog benefit when their headings have no catalog match.
  "us-usaa-rewards-visa-signature": Object.freeze([
    /^concierge services$/i,
    /^cellular telephone protection$/i,
    /^purchase security$/i,
    /^travel and emergency assistance services$/i,
  ]),
  // The BOH co-brand page inserts unrelated discounted travel between card
  // rewards and fee benefits without a semantic HTML heading. Keep it from
  // leaking monthly/quarterly offer terms into the neighboring fee outline.
  "us-barclays-hawaiian-airlines-world-elite": Object.freeze([
    /^access to discounted travel$/i,
    /^share atmos rewards points\b/i,
    /^it'?s the year of points$/i,
  ]),
});
const CURATED_REWARD_TIER_SOURCE_SECTIONS = Object.freeze({
  "us-amex-gold": Object.freeze({
    sourceUrl: "https://www.americanexpress.com/us/credit-cards/card/gold-card/",
    begin: /^how you earn$/i,
    end: /^more rewards\s*&\s*pay with points info$/i,
    splitHeadings: true,
  }),
  "us-barclays-hawaiian-airlines-world-elite": Object.freeze({
    sourceUrl: "https://www.boh.com/personal/credit-card/benefits",
    begin: /^make the most of your card$/i,
    end: /^(?:two free checked bags|one-time 50%-off companion discount|\$100 companion discount|share atmos rewards points|no foreign transaction fees|access to discounted travel)$/i,
  }),
});
const CURATED_PRODUCT_VARIANT_SOURCE_SCOPES = Object.freeze({
  "us-amex-everyday-preferred": Object.freeze({
    sourceUrl: AMEX_MEMBERSHIP_REWARDS_TERMS_URL,
    tableProduct: "Amex EveryDay Preferred Credit Card",
  }),
  "us-amex-green": Object.freeze({
    sourceUrl: AMEX_MEMBERSHIP_REWARDS_TERMS_URL,
    tableProduct: "American Express Classic Green Card",
  }),
  "us-chase-sapphire-preferred": Object.freeze({
    sourceUrl: "https://www.chase.com/personal/credit-cards/offerdetails/chasesapphire",
    begin: /^chase sapphire preferred\b/i,
    end: /^(?:j\.p\. morgan reserve(?:\s+®)?|chase sapphire reserve, j\.p\. morgan reserve, & chase sapphire reserve for business card terms)$/i,
  }),
  "us-chase-world-of-hyatt": Object.freeze({
    sourceUrl: "https://creditcards.chase.com/travel-credit-cards/world-of-hyatt",
    begin: /^world of hyatt credit card$/i,
    end: /^world of hyatt business credit card$/i,
  }),
  "us-chase-world-of-hyatt-business": Object.freeze({
    sourceUrl: "https://creditcards.chase.com/travel-credit-cards/world-of-hyatt",
    begin: /^world of hyatt business credit card$/i,
    end: /^business credit cards$/i,
  }),
  "us-capital-one-venture-x": Object.freeze({
    sourceUrl: "https://www.capitalone.com/learn-grow/money-management/credit-cards-rewards-benefits/",
    begin: /^venture\s+x\s*:?$/i,
    end: /^venture(?:\s*one)?\s*:?$/i,
  }),
  "us-capital-one-spark-1-5-cash-select": Object.freeze({
    sourceUrl: "https://www.capitalone.com/small-business/credit-cards/spark-cash-select/",
    begin: /^spark\s+1\.5%\s+cash\s+select$/i,
    end: /^more cash back cards$/i,
  }),
});
const CURATED_PRODUCT_SHARED_TERMS = Object.freeze({
  // These official clauses explicitly apply to OnePay products or the
  // CashRewards Card. Keep them scoped to this catalog product so nearby
  // Deposit Account and other issuer terms cannot leak into its benefit.
  "us-synchrony-walmart-onepay-cashrewards": Object.freeze([
    /^for all onepay products\s*in\s+["“]?limited-use/i,
    /^to earn onepay points in connection with the use of a onepay product\b/i,
    /^when a onepay product allows you to earn onepay points through a\s+["“]?\s*purchase\b/i,
    /^\s*(?:(?:[1-7])\.\s*)?(?:balance transfers|cash advances or cash-like transactions|transactions for cash substitutes|lottery tickets|any checks|unauthorized or fraudulent charges|atm withdrawals)\b/i,
    /^onepay rewards terms onepay cashrewards world mastercard account\b.*cardholders automatically earn onepay points as rewards on purchases\b/i,
    /^purchases are net purchases for goods or services made with your account, minus returns, refunds, and adjustments\b/i,
    /^certain transactions do not qualify as purchases\b/i,
    /^onepay points are earned on purchases as follows\b/i,
    /^for purposes of this program, ["“]?walmart["”]? means\b/i,
    /^walmart does not include sam'?s club\b/i,
    /^your walmart\+ membership must be linked to your account to earn 5%/i,
    /^onepay points are forfeited if all of your onepay products are closed\b/i,
    /^onepay points will be immediately forfeited\b/i,
  ]),
});
const CURATED_PRODUCT_SHARED_TERM_BENEFIT_IDS = Object.freeze({
  // These are card reward-program clauses. Applying them to unrelated catalog
  // outlines (fees, credit-score tools, or card controls) creates false matches.
  "us-synchrony-walmart-onepay-cashrewards": Object.freeze(["cashrewards-program"]),
});
const CURATED_PRODUCT_BENEFIT_SHARED_TERMS = Object.freeze({
  // Capital One's current public benefit summary puts complete card-specific
  // credit conditions in the document footer rather than beside its product
  // bullets. These clauses are bound only to the exact matching Venture X item.
  "us-capital-one-venture-x": Object.freeze({
    "annual-travel-credit": Object.freeze([
      /^annually, eligible venture x primary account holders will receive a \$300 capital one travel credit\b/i,
      /^each annual credit will expire on the next account open date anniversary\b/i,
      /^if the purchase using the credit is canceled, the credit will be restored if it is not expired\b/i,
      /^a venture x card account must be open and in good standing to receive or use the credit\b/i,
    ]),
    "tsa-global-entry": Object.freeze([
      /^to receive a statement credit, you must use your eligible capital one credit card to complete the application and pay the application fee for either global entry or tsa precheck/i,
      /^to receive a statement credit up to \$120, you must use your venture or venture x card to either complete the global entry application and pay the current application fee/i,
      /^one statement credit will be processed per account every 4 years, and the credit will apply to the application fee that is charged to your card first\b/i,
      /^your eligible card account must be open and in good standing at the time of statement credit fulfillment\b/i,
      /^statement credits will be reversed if an eligible purchase is returned, refunded, canceled, or modified\b/i,
      /^fees charged to a ventureone card are not eligible\b/i,
    ]),
  }),
});

function cleanText(value, maximum = 2000) {
  if (typeof value !== "string") return "";
  return value.normalize("NFKC").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ").trim().slice(0, maximum);
}

function splitSourceSentences(value) {
  const protectedDot = "\uE001";
  return value.replace(/\b(?:e\.g|i\.e|u\.s|u\.k|st)\./gi, (abbreviation) => abbreviation.replaceAll(".", protectedDot))
    // Official issuer pages commonly place superscript footnote markers
    // between sentence punctuation and the next sentence. Treat those marks
    // as part of the preceding quote while preserving the boundary.
    .replace(/([.!?])(\s*[†‡*]+)(\s+)(?=[A-Z0-9$])/gu, "$1$2\uE002$3")
    .split(/\uE002|(?<=[.!?])\s+(?=[A-Z0-9$])/)
    .map((sentence) => sentence.replaceAll(protectedDot, "."));
}

/** @param {string} value @param {string} issuerId @param {string | null} [productId] */
export function isIssuerBenefitSourceUrl(value, issuerId, productId = null) {
  const url = typeof value === "string" ? normalizedSourceCandidate(value, productId) : null;
  const allowed = typeof issuerId === "string" ? ISSUER_HOSTS[issuerId] ?? [] : [];
  const issuerHost = allowed.some((host) => url && (url.hostname === host || url.hostname.endsWith("." + host)));
  const productHost = typeof productId === "string" && (PRODUCT_SOURCE_HOSTS[productId] ?? []).includes(url?.hostname);
  return Boolean(url && (issuerHost || productHost));
}

/** Allow only the specifically pinned cross-host disclosure redirects. */
export function isIssuerBenefitSourceRedirectAllowed(productId, sourceUrl, targetUrl) {
  return typeof productId === "string" && PRODUCT_SOURCE_REDIRECTS[productId]?.[sourceUrl] === targetUrl;
}

const ACCOUNT_SCHEDULE_SCOPES = new Set([
  "account", "account level", "each account", "per account", "each enrolled account", "per enrolled account",
]);

/** Normalize only explicit, unambiguous per-account schedule wording. Other scopes stay owner-reviewed. */
export function issuerBenefitScheduleScope(value) {
  if (value === undefined || value === null || value === "") return "account";
  if (typeof value !== "string") return null;
  const normalized = value.normalize("NFKC").toLocaleLowerCase("en-US").replace(/[^a-z0-9]+/g, " ").trim();
  return ACCOUNT_SCHEDULE_SCOPES.has(normalized) ? "account" : null;
}

function normalizedSourceCandidate(value, productId = null) {
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  // Canonicalize only exact product-scoped source aliases and observed tracking
  // redirects to current issuer pages, avoiding duplicate fetches and stale
  // or query-bearing source identities.
  const canonical = typeof productId === "string" ? PRODUCT_SOURCE_CANONICAL_URLS[productId]?.[url.toString()] : null;
  if (canonical) {
    try { url = new URL(canonical); } catch { return null; }
  }
  if (url.hash) {
    // Fragments are never sent to the server. A root-page fragment may be an
    // application route, so keep that URL out of server-side acquisition.
    if (url.pathname === "/") return null;
    url.hash = "";
  }
  if (url.search) {
    // A small set of Barclays terms routes uses a public offer-document ID in
    // the query string. Permit only an exact product source or exact observed
    // redirect target; the redirect destination is evidence identity, not a
    // second independently scheduled acquisition candidate.
    const productOverrides = typeof productId === "string" ? ISSUER_TERM_SOURCE_OVERRIDES[productId] ?? [] : [];
    const redirectTargets = typeof productId === "string" ? Object.values(PRODUCT_SOURCE_REDIRECTS[productId] ?? {}) : [];
    if (productOverrides.includes(url.toString()) || redirectTargets.includes(url.toString())) return url;
    // Pinned product pages on these hosts use only this referral parameter.
    // Drop it before persistence/fetch so tracking identifiers never become
    // part of source identity or evidence URLs. Unknown parameters fail closed.
    if (!KNOWN_REFERRAL_HOSTS.has(url.hostname) ||
        url.pathname === "/" || [...url.searchParams.keys()].length === 0 ||
        [...url.searchParams.keys()].some((key) => key.toLocaleLowerCase("en-US") !== "referrerid")) return null;
    url.search = "";
  }
  return url;
}

/** Normalize a verified issuer redirect target before fetching or persisting its source identity. */
export function canonicalIssuerBenefitSourceUrl(value, productId) {
  return typeof productId === "string" ? normalizedSourceCandidate(value, productId)?.toString() ?? null : null;
}

const GENERIC_PRODUCT_IDENTITY_WORDS = new Set([
  "us", "the", "from", "and", "with", "for", "card", "credit", "bank", "banking", "visa", "mastercard",
  "amex", "american", "express", "rewards",
]);
const PRODUCT_VARIANT_MARKERS = new Set(["business", "corporate", "secured", "student", "world", "elite", "signature", "x", "ventureone"]);

function issuerProductIdentityTokens(product) {
  if (!product || typeof product.name !== "string") return [];
  const issuerWords = new Set(cleanText(product.issuer, 120).toLocaleLowerCase("en-US").split(/[^a-z0-9]+/).filter(Boolean));
  const identityWords = [...cleanText(product.name, 240).toLocaleLowerCase("en-US")
    .replace(/[®™©]/g, "").split(/[^a-z0-9]+/)
    .filter((word) => (word.length >= 3 || word === "x") && !GENERIC_PRODUCT_IDENTITY_WORDS.has(word) && !issuerWords.has(word))];
  return [...new Set(identityWords)];
}

/** Require card-specific identity in issuer-discovered paths before terms can be acquired or merged.
 * @param {{id: string, issuerId: string, name: string, officialUrl?: string | null}} product
 * @param {string} value
 */
export function isIssuerBenefitSourceProductRelevant(product, value) {
  const url = typeof value === "string" ? normalizedSourceCandidate(value, product?.id) : null;
  if (!product || !url || !isIssuerBenefitSourceUrl(url.toString(), product.issuerId, product.id)) return false;
  const relevanceOverride = PRODUCT_SOURCE_RELEVANCE_OVERRIDES[product.id];
  if (relevanceOverride?.reject?.includes(url.toString())) return false;
  if (relevanceOverride?.accept?.includes(url.toString())) return true;
  const explicit = [...(ISSUER_TERM_SOURCE_OVERRIDES[product.id] ?? []), product.officialUrl]
    .map((candidate) => normalizedSourceCandidate(candidate, product.id)?.toString()).filter(Boolean);
  if (explicit.includes(url.toString()) || Object.values(PRODUCT_SOURCE_REDIRECTS[product.id] ?? {}).includes(url.toString())) return true;
  const identity = issuerProductIdentityTokens(product);
  if (identity.length === 0) return false;
  let path;
  try {
    path = decodeURIComponent(`${url.hostname}${url.pathname}`).toLocaleLowerCase("en-US")
      // "small-business" is a site navigation category, not proof that the
      // page belongs to a business variant. Exact business product URLs are
      // already accepted by their product-scoped official URL or source pin.
      .replace(/(^|\/)small-business(?=\/|$)/g, "$1");
  } catch { return false; }
  const words = path.split(/[^a-z0-9]+/).filter(Boolean);
  const compactPath = words.join("");
  const productVariants = new Set(identity.filter((token) => PRODUCT_VARIANT_MARKERS.has(token)));
  if ([...PRODUCT_VARIANT_MARKERS].some((variant) => words.includes(variant) && !productVariants.has(variant))) return false;
  if (!productVariants.has("x") && identity.some((token) => token !== "x" && compactPath.includes(`${token}x`))) return false;
  return identity.every((token, index) => {
    if (words.includes(token) || (token.length >= 4 && compactPath.includes(token))) return true;
    if (token === "x" && index > 0) return compactPath.includes(`${identity[index - 1]}x`);
    if (identity[index + 1] === "x") return compactPath.includes(`${token}x`);
    return false;
  });
}

export function issuerBenefitSourceCandidates(product, { limit = 5 } = {}) {
  if (!product || typeof product.issuerId !== "string" || !Array.isArray(product.sources)) return [];
  if (!Number.isInteger(limit) || limit < 1 || limit > 10) throw new RangeError("issuer_source_limit_invalid");
  const seen = new Set();
  const result = [];
  const curated = ISSUER_TERM_SOURCE_OVERRIDES[product.id] ?? [];
  const hasProductIdentity = issuerProductIdentityTokens(product).length > 0;
  const orderedCandidates = [
    ...curated.map((url) => ({ url, explicit: true })),
    { url: product.officialUrl, explicit: true },
    ...product.sources.map((url) => ({ url, explicit: false })),
  ];
  for (const item of orderedCandidates) {
    const candidate = item.url;
    const url = typeof candidate === "string" ? normalizedSourceCandidate(candidate, product.id) : null;
    if (!url || !isIssuerBenefitSourceUrl(url.toString(), product.issuerId, product.id)) continue;
    if (!item.explicit && hasProductIdentity && !isIssuerBenefitSourceProductRelevant(product, url.toString())) continue;
    const normalized = url.toString();
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
    if (result.length >= limit) break;
  }
  return result;
}

/** Discover only benefit/offer terms explicitly linked from an allowlisted issuer page. */
export function issuerBenefitLinkedTermCandidates(html, baseUrl, issuerId, { limit = MAX_DISCOVERED_ISSUER_TERM_SOURCES, product = null } = {}) {
  const base = typeof baseUrl === "string" ? normalizedSourceCandidate(baseUrl, product?.id) : null;
  if (!base || !isIssuerBenefitSourceUrl(base.toString(), issuerId, product?.id) ||
      (product !== null && (product.issuerId !== issuerId || !isIssuerBenefitSourceProductRelevant(product, base.toString()))) ||
      typeof html !== "string" || html.length > MAX_SOURCE_CHARS * 4 ||
      !Number.isInteger(limit) || limit < 1 || limit > MAX_DISCOVERED_ISSUER_TERM_SOURCES) return [];
  const safeHtml = html.replace(/<!--([\s\S]*?)-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ");
  const termLinkCue = /\b(?:benefit(?:s)?\s+(?:guide|terms?|and conditions)|guide\s+to\s+benefits|card\s+benefits?|(?:view|see|explore|learn more about)\s+(?:your\s+)?(?:card\s+)?benefits?|cardmember\s+(?:agreement|terms?)|rewards?\s+(?:program\s+)?terms?(?:\s+and\s+conditions)?|rewards?\s+and\s+benefits|terms?\s+(?:and|&)\s+conditions|terms?\s+apply|(?:offer|program)\s+terms?|summary\s+of\s+credit\s+terms|rates?\s+(?:and|&)\s+fees|pricing\s+(?:and|&)\s+terms|fine\s+print)\b/i;
  const urlCue = /(?:benefits?[-_/]?(?:guide|terms?|conditions?)|(?:cardmember|rewards?)[-_/]?(?:agreement|terms?)|terms?[-_/](?:benefit|reward|card)|summary[-_/](?:of[-_/])?credit[-_/]terms|rates?[-_/]and[-_/]fees|offer[-_/]terms)/i;
  const decode = (value) => value.replace(/&amp;|&#0*38;|&#x0*26;/gi, "&")
    .replace(/&quot;|&#0*34;/gi, '"').replace(/&#0*39;|&#x0*27;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">");
  const results = [];
  const seen = new Set();
  const expression = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a\s*>/gi;
  for (const match of safeHtml.matchAll(expression)) {
    const rawHref = decode(match[1] ?? match[2] ?? match[3] ?? "").trim();
    const label = cleanText(decode((match[4] ?? "").replace(/<[^>]*>/g, " ")), 240);
    if (!rawHref || (!termLinkCue.test(label) && !urlCue.test(rawHref))) continue;
    let resolved;
    try { resolved = new URL(rawHref, base).toString(); } catch { continue; }
    const candidate = normalizedSourceCandidate(resolved, product?.id);
    if (!candidate || !isIssuerBenefitSourceUrl(candidate.toString(), issuerId, product?.id)) continue;
    // A cited issuer page may link within its own host, or to another exact
    // issuer host explicitly listed above. Do not crawl arbitrary subdomains.
    const exactAllowedHost = (ISSUER_HOSTS[issuerId] ?? []).some((host) => host === candidate.hostname ||
      host === candidate.hostname.replace(/^www\./i, ""));
    const exactProductHost = typeof product?.id === "string" && (PRODUCT_SOURCE_HOSTS[product.id] ?? []).includes(candidate.hostname);
    if (candidate.hostname !== base.hostname && !exactAllowedHost && !exactProductHost) continue;
    let decodedPath;
    try { decodedPath = decodeURIComponent(candidate.pathname); } catch { continue; }
    if (/(?:^|\D)(?:\d[ /-]?){8,34}(?:$|\D)/.test(decodedPath)) continue;
    const url = candidate.toString();
    if (product && !isIssuerBenefitSourceProductRelevant(product, url)) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    results.push({ url, label: label || "Official benefit terms" });
    if (results.length >= limit) break;
  }
  return results;
}

export function htmlToIssuerText(html) {
  if (typeof html !== "string" || html.length > MAX_SOURCE_CHARS * 4) throw new RangeError("issuer_document_too_large");
  const text = html
    .replace(/<(script|style|noscript|svg|template|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "\n")
    .replace(/<h([1-6])\b[^>]*>/gi, "\n\uE000$1")
    .replace(/<\/h[1-6]\s*>/gi, "\n")
    .replace(/<(?:br|hr)\b[^>]*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|tr|section|article|main|dd|dt|ul|ol|table)\s*>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ").replace(/&amp;/gi, "&")
    .replace(/&quot;|&#0*34;/gi, '"').replace(/&apos;|&#0*39;|&#x0*27;/gi, "'")
    .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">");
  const seenLines = new Map();
  const cleanLines = [];
  let headingRegion = 0;
  for (const value of text.split(/\r?\n/)) {
    const line = cleanText(value, 1800);
    if (!line) continue;
    if (line.startsWith("\uE000")) headingRegion += 1;
    // Repeated navigation and footer text is compacted inside a section, but
    // an identical clause repeated under another semantic heading carries a
    // different benefit scope and must survive normalization.
    if (seenLines.get(line) === headingRegion) continue;
    seenLines.set(line, headingRegion);
    cleanLines.push(line);
  }
  const clean = cleanLines.join("\n");
  if (clean.length > MAX_SOURCE_CHARS) throw new RangeError("issuer_text_too_large");
  return clean;
}

function words(value) {
  return [...new Set(cleanText(value, 1200).toLocaleLowerCase("en-US")
    .replace(/[®™©]/g, "").replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/)
    .filter((word) => word.length > 2 && !STOP_WORDS.has(word)))];
}

function benefitEvidenceBlocks(lines, benefit, productId, allBenefits = [benefit], sourceUrl = null) {
  const title = cleanText(benefit?.title, 200);
  if (!title || words(title).length === 0) return [];
  const allRows = lines.map((raw) => ({
    markedHeading: raw.startsWith("\uE000"),
    headingLevel: raw.startsWith("\uE000") ? Number(raw[1]) : 6,
    text: cleanText(raw.replace(/^\uE000[1-6]/, ""), 1800),
  }));
  const variantScope = CURATED_PRODUCT_VARIANT_SOURCE_SCOPES[productId];
  let rows = allRows;
  if (variantScope && !variantScope.tableProduct && sourceUrl === variantScope.sourceUrl) {
    let inProductSection = false;
    const scopedRows = [];
    for (const row of allRows) {
      if (variantScope.begin.test(row.text)) { inProductSection = true; continue; }
      if (variantScope.end.test(row.text)) { inProductSection = false; continue; }
      if (inProductSection) scopedRows.push(row);
    }
    rows = scopedRows;
  }
  const hasSemanticHeadings = rows.some((row) => row.markedHeading);
  const sentenceText = (value) => value.replace(/(?:\s*[†‡*]+)+\s*$/u, "").trim();
  // "Benefit Details" labels the body nested under an issuer benefit heading;
  // treating it as a section boundary discards the actual terms immediately
  // below it (including caps, merchant rules, and explicit effective dates).
  const heading = (row) => !/^benefit details$/i.test(row.text) && (row.markedHeading || (row.text.length <= 180 && !/[.!?]$/.test(sentenceText(row.text)) &&
    words(row.text).length <= 20 && (!hasSemanticHeadings ||
      /\$\s*\d|\b(?:credits?|value|membership|status|benefits?|insurance|reimbursement|cash|subscriptions?|promos?|discounts?)\b/i.test(row.text))));
  const normalizeTitle = (value) => cleanText(value, 500).toLocaleLowerCase("en-US").replace(/[®™©]/g, "")
    .replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
  const titleMatchesFor = (row, candidateBenefit) => {
    const normalized = row.text.toLocaleLowerCase("en-US");
    const titleNormalized = normalizeTitle(candidateBenefit?.title ?? "");
    if (!titleNormalized) return false;
    if (normalizeTitle(normalized).includes(titleNormalized)) return true;
    const aliases = CURATED_BENEFIT_HEADING_ALIASES[productId]?.[candidateBenefit?.id] ?? [];
    return aliases.some((pattern) => pattern.test(row.text));
  };
  const titleMatches = (row) => titleMatchesFor(row, benefit);
  const preserveUnmarkedBenefitLabelContext = CURATED_REWARD_TIER_SOURCE_SECTIONS[productId]?.sourceUrl === sourceUrl;
  const isProductBenefitLabel = (row) => allBenefits.some((candidate) => titleMatchesFor(row, candidate));
  const benefitLabelPrefixLength = (row, candidateBenefit) => {
    const normalizedRow = normalizeTitle(row.text);
    const normalizedCandidate = normalizeTitle(candidateBenefit?.title ?? "");
    if (normalizedCandidate && normalizedRow.startsWith(normalizedCandidate)) {
      const tokenCount = normalizedCandidate.split(" ").length;
      const tokens = [...row.text.matchAll(/[\p{L}\p{N}]+/gu)];
      if (tokens[tokenCount - 1]) return tokens[tokenCount - 1].index + tokens[tokenCount - 1][0].length;
    }
    for (const pattern of CURATED_BENEFIT_HEADING_ALIASES[productId]?.[candidateBenefit?.id] ?? []) {
      const match = pattern.exec(row.text.slice(0, 180));
      const suffix = match?.index === 0 ? row.text.slice(match[0].length) : "";
      if (match?.index === 0 && (!suffix.trim() || /^\s*[:–—-]/.test(suffix))) return match[0].length;
    }
    return 0;
  };
  const benefitAliasPrefixLength = (row, candidateBenefit) => {
    for (const pattern of CURATED_BENEFIT_HEADING_ALIASES[productId]?.[candidateBenefit?.id] ?? []) {
      const match = pattern.exec(row.text.slice(0, 180));
      if (match?.index === 0) return match[0].length;
    }
    return 0;
  };
  const startsWithBenefitLabel = (row) => benefitLabelPrefixLength(row, benefit) > 0 || benefitAliasPrefixLength(row, benefit) > 0;
  const startsWithCatalogBenefitLabel = (row) => allBenefits.some((candidate) =>
    benefitLabelPrefixLength(row, candidate) > 0 || benefitAliasPrefixLength(row, candidate) > 0);
  const inlineBenefitBody = (row, candidateBenefit = benefit) => {
    if (benefitAliasPrefixLength(row, candidateBenefit) > 0) return row.text;
    const labelEnd = benefitLabelPrefixLength(row, candidateBenefit) || benefitAliasPrefixLength(row, candidateBenefit);
    if (!labelEnd || labelEnd >= 180) return "";
    return cleanText(row.text.slice(labelEnd).replace(/^\s*(?:[:.·–—-]\s*)+/, ""), 1800);
  };
  const removeTitleLead = (value, candidateBenefit = benefit) => {
    const row = { text: value };
    const labelEnd = benefitLabelPrefixLength(row, candidateBenefit) || benefitAliasPrefixLength(row, candidateBenefit);
    return labelEnd > 0 && labelEnd < 180
      ? value.slice(labelEnd).replace(/^\s*(?:[:.·–—-]\s*)+/, "").trim() : value;
  };
  const isCuratedProductSectionBoundary = (row) =>
    (CURATED_PRODUCT_SECTION_BOUNDARIES[productId] ?? []).some((pattern) => pattern.test(row.text));
  const headings = rows.map((row, index) => heading(row) || isCuratedProductSectionBoundary(row) ||
    (!row.markedHeading && row.text.length <= 180 && startsWithCatalogBenefitLabel(row) && isProductBenefitLabel(row) &&
      allBenefits.some((candidate) => normalizeTitle(row.text) === normalizeTitle(candidate.title) || Boolean(inlineBenefitBody(row, candidate))))
    ? index : -1).filter((index) => index >= 0);
  const matchingSections = headings.flatMap((index) => {
    const row = rows[index];
    if (!titleMatches(row)) return [];
    const nextHeading = headings.find((candidate) => candidate > index &&
      (!rows[candidate].markedHeading || rows[candidate].headingLevel <= row.headingLevel)) ?? rows.length;
    const childHeading = row.markedHeading ? headings.find((candidate) => candidate > index && candidate < nextHeading &&
      rows[candidate].markedHeading && rows[candidate].headingLevel > row.headingLevel) : null;
    const sectionEnd = childHeading ?? nextHeading;
    const hasBenefitDetails = rows.slice(index + 1, sectionEnd).some((item) =>
      item.markedHeading && /^benefit details$/i.test(item.text));
    return [{ index, row, sectionEnd, hasBenefitDetails }];
  });
  // Issuer pages often repeat a compact benefit tile before a dedicated
  // "Benefit Details" section. Prefer the detailed section so a page-length
  // FAQ or repeated marketing copy cannot consume the evidence limit first.
  const detailedSections = matchingSections.filter((section) => section.hasBenefitDetails);
  const selectedSections = detailedSections.length ? detailedSections : matchingSections;
  const blocks = [];
  // Preserve the structural association separately from quoted text: a
  // dedicated issuer detail heading scopes its following clauses to that
  // named benefit without inventing words in the evidence quote.
  blocks.scopedByBenefitDetailsHeading = detailedSections.length > 0;
  blocks.amountHeadingCandidates = [];
  for (const { index, row, sectionEnd } of selectedSections) {
    const titleOnlyRow = !row.markedHeading && normalizeTitle(row.text) === normalizeTitle(title);
    const titleHeading = !row.markedHeading && headings.includes(index) && titleMatches(row);
    const inlineBody = titleHeading ? inlineBenefitBody(row) : "";
    const bodyRows = rows.slice(index + (row.markedHeading || titleOnlyRow || titleHeading ? 1 : 0), Math.min(sectionEnd, index + 25));
    const firstBodyIndex = bodyRows.findIndex((item) => !item.markedHeading);
    const firstBody = firstBodyIndex >= 0 ? bodyRows[firstBodyIndex] : null;
    const supportedAmountKinds = new Set(["statement_credit", "fee_reimbursement", "closed_loop_cash", "merchant_credit", "service_discount"]);
    const amountHeadingValues = firstBody && row.markedHeading && titleMatches(row)
      ? amountCandidates(row.text, contextualAmountKind(firstBody.text, benefit)) : [];
    const bodyAmountValues = new Set(bodyRows.flatMap((item) => supportedAmountKinds.has(contextualAmountKind(item.text, benefit))
      ? amountCandidates(item.text, contextualAmountKind(item.text, benefit)) : []));
    const headingAmountAlreadyInBody = amountHeadingValues.some((value) => bodyAmountValues.has(value));
    const amountHeadingAppliesToBody = amountHeadingValues.length > 0 && !headingAmountAlreadyInBody && firstBody &&
      supportedAmountKinds.has(contextualAmountKind(firstBody.text, benefit));
    if (amountHeadingAppliesToBody) {
      const standaloneCadences = cadenceCandidate(firstBody.text);
      const explicitHeadingCadence = bodyAmountValues.size === 0 &&
        /\b(?:statement|fee) credits?\b/i.test(firstBody.text) && standaloneCadences.length === 1
        ? standaloneCadences[0] : null;
      blocks.amountHeadingCandidates.push({
        amounts: amountHeadingValues,
        kind: contextualAmountKind(firstBody.text, benefit),
        cadence: explicitHeadingCadence,
        quote: row.text,
        cadenceQuote: explicitHeadingCadence ? firstBody.text : null,
      });
    }
    // A headline is evidence for an amount only. Do not concatenate it with
    // body text, since that would transfer the body's cadence or dates.
    const amountAndContext = [];
    const retainedBodyRows = bodyRows;
    const headingContext = amountHeadingAppliesToBody ? []
      : row.markedHeading && titleMatches(row) && firstBody
        ? [{ ...firstBody, text: `${row.text}. ${firstBody.text}`, markedHeading: false, preserveHeadingContext: true }]
        : preserveUnmarkedBenefitLabelContext && titleHeading && inlineBody
          ? [{ ...row, markedHeading: false, preserveHeadingContext: true }]
          : preserveUnmarkedBenefitLabelContext && titleOnlyRow && firstBody
            ? [{ ...firstBody, text: `${row.text}. ${firstBody.text}`, markedHeading: false, preserveHeadingContext: true }]
            : [];
    const retainedSectionBodyRows = headingContext.length
      ? bodyRows.filter((_item, bodyIndex) => bodyIndex !== firstBodyIndex) : retainedBodyRows;
    const section = [...(headingContext.length ? headingContext
      : row.markedHeading && titleMatches(row) ? [{ ...row, markedHeading: false }] : []),
      ...(inlineBody && !headingContext.length ? [{ ...row, text: inlineBody }] : []), ...amountAndContext, ...retainedSectionBodyRows]
      .filter((item) => !item.markedHeading)
      .flatMap((item) => item.preserveHeadingContext ? [item.text]
        : item.text.length > 180 && isProductBenefitLabel(item)
        ? startsWithBenefitLabel(item) ? [removeTitleLead(item.text)]
          : splitSourceSentences(item.text).map((sentence) => cleanText(sentence, 500))
          .filter((sentence) => titleMatchesFor({ ...item, text: sentence }, benefit))
        : [item.text])
      .filter(Boolean);
    for (const passage of section) {
      const clean = cleanText(passage, 1800);
      if (clean && !blocks.includes(clean)) blocks.push(clean);
      if (blocks.length >= 40) break;
    }
    if (blocks.length >= 40) break;
  }
  // Some issuer pages put the complete terms paragraph in one long, unmarked
  // text row. Admit it only when that row starts with the product-scoped benefit
  // label; a later mention inside a generic rewards paragraph is not a section.
  for (const row of rows) {
    if (row.markedHeading || row.text.length <= 180 || !startsWithBenefitLabel(row)) continue;
    const termBody = removeTitleLead(row.text);
    if (termBody && !blocks.includes(termBody)) blocks.push(termBody);
    if (blocks.length >= 40) break;
  }
  const sharedTermPatterns = [
    ...((CURATED_PRODUCT_SHARED_TERM_BENEFIT_IDS[productId] ?? []).includes(benefit.id)
      ? CURATED_PRODUCT_SHARED_TERMS[productId] ?? [] : []),
    ...(CURATED_PRODUCT_BENEFIT_SHARED_TERMS[productId]?.[benefit.id] ?? []),
  ];
  for (const row of allRows) {
    if (sharedTermPatterns.some((pattern) => pattern.test(row.text)) && !blocks.includes(row.text)) {
      blocks.push(row.text);
    }
  }
  // A benefit title in prose is its own evidence boundary even when the page also
  // has unrelated semantic headings. Keep only the exact-title sentence.
  if (blocks.length === 0) {
    for (const row of rows) {
      if (row.text.length <= 180 || !titleMatches(row)) continue;
      const matchingSentences = splitSourceSentences(row.text)
        .map((sentence) => cleanText(sentence, 500))
        .filter((sentence) => sentence.length <= 500 && titleMatches({ ...row, text: sentence }));
      for (const sentence of matchingSentences) {
        if (!blocks.includes(sentence)) blocks.push(sentence);
        if (blocks.length >= 8) break;
      }
      if (blocks.length >= 8) break;
    }
  }
  if (productId === "us-chase-sapphire-preferred" &&
      sourceUrl !== "https://www.chase.com/personal/credit-cards/offerdetails/chasesapphire" &&
      (benefit.id === "doorstep-delivery" || benefit.id === "doordash-monthly-promo")) {
    // Chase publishes the one-year DashPass offer and its $10 monthly member
    // promotion in the same section. Keep their source clauses distinct so
    // the membership's annual value cannot become the monthly promotion cap.
    const keepPassage = benefit.id === "doorstep-delivery"
      ? /\bcomplimentary dashpass(?: by doordash)? membership for one year\b|\bcomplimentary dashpass membership\b|\bactivate by\s+(?:December\s+31,?\s+20\d{2}|\d{1,2}\/\d{1,2}\/20\d{2})/i
      : /\bdashpass members get up to \$10 off each month\b|\bactivate by\s+(?:December\s+31,?\s+20\d{2}|\d{1,2}\/\d{1,2}\/20\d{2})/i;
    const scopedBlocks = blocks.flatMap((passage) => splitSourceSentences(passage)
      .filter((sentence) => keepPassage.test(sentence)));
    scopedBlocks.scopedByBenefitDetailsHeading = blocks.scopedByBenefitDetailsHeading;
    scopedBlocks.amountHeadingCandidates = blocks.amountHeadingCandidates;
    return scopedBlocks;
  }
  return blocks;
}

function pdfBenefitHeading(value, productId, benefits) {
  const title = cleanText(value
    .replace(/(?:\.{2,}|…+|·{2,})\s*\d{1,3}\s*$/u, "")
    .replace(/\s+\d{1,3}$/, ""), 180);
  if (!title) return null;
  if (/^additional terms$/i.test(title)) return title;
  if ((CURATED_PRODUCT_SECTION_BOUNDARIES[productId] ?? []).some((pattern) => pattern.test(title))) return title;
  const normalized = title.toLocaleLowerCase("en-US").replace(/[®™©]/g, "")
    .replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
  const isBenefit = benefits.some((benefit) => {
    const candidate = cleanText(benefit?.title, 200).toLocaleLowerCase("en-US").replace(/[®™©]/g, "")
      .replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
    if (candidate && normalized === candidate) return true;
    return title.trim().split(/\s+/).length <= 8 &&
      (CURATED_BENEFIT_HEADING_ALIASES[productId]?.[benefit?.id] ?? []).some((pattern) => pattern.test(title));
  });
  return isBenefit ? title : null;
}

const AMEX_MR_CONSUMER_CARD_ROSTER = Object.freeze([
  "Amex EveryDay Preferred Credit Card",
  "American Express Classic Green Card",
  "American Express Senior Green Card",
  "American Express Traditional Green Card",
  "Centurion Card",
]);

function amexMrConsumerCardData(sourceText, productId) {
  const scope = CURATED_PRODUCT_VARIANT_SOURCE_SCOPES[productId];
  if (typeof scope?.tableProduct !== "string") return null;
  const chunks = sourceText.split(/\r?\n[ \t]*\r?\n+/)
    .map((chunk) => chunk.split(/\r?\n/).map((line) => cleanText(line, 1800)));
  const normalize = (value) => cleanText(value, 300).replace(/[®™©]/g, "")
    .replace(/\s+/g, " ").trim().toLocaleLowerCase("en-US");
  for (let index = 0; index < chunks.length - 1; index += 1) {
    const rosterLines = chunks[index];
    const productHeaderIndex = rosterLines.findIndex((line) => /^Product Name\s+Automatically$/i.test(line));
    const enrolledHeaderIndex = rosterLines.findIndex((line, lineIndex) =>
      lineIndex > productHeaderIndex && /^Enrolled\?$/i.test(line));
    if (productHeaderIndex < 0 || enrolledHeaderIndex !== productHeaderIndex + 1) continue;
    const roster = [];
    for (let lineIndex = 0; lineIndex < rosterLines.length; lineIndex += 1) {
      const line = rosterLines[lineIndex];
      const everyday = /^Amex EveryDay®?\s+(Yes|No)$/i.exec(line);
      if (everyday) {
        const next = rosterLines[lineIndex + 1];
        if (!/^(?:Preferred )?Credit Card$/i.test(next ?? "")) return null;
        roster.push({ name: `Amex EveryDay ${next}`, automaticEnrollment: everyday[1].toLocaleLowerCase("en-US") === "yes",
          rowQuote: `${line} ${next}` });
        lineIndex += 1;
      } else {
        const americanExpress = /^American Express®?\s+(Yes|No)$/i.exec(line);
        if (americanExpress) {
          const next = rosterLines[lineIndex + 1];
          if (!/^(?:Classic|Senior|Traditional) Green Card$/i.test(next ?? "")) return null;
          roster.push({ name: `American Express ${next}`, automaticEnrollment: americanExpress[1].toLocaleLowerCase("en-US") === "yes",
            rowQuote: `${line} ${next}` });
          lineIndex += 1;
        } else {
          const centurion = /^Centurion®? Card\s+(Yes|No)$/i.exec(line);
          if (centurion) roster.push({ name: "Centurion Card", automaticEnrollment: centurion[1].toLocaleLowerCase("en-US") === "yes", rowQuote: line });
        }
      }
    }
    const normalizedTarget = normalize(scope.tableProduct);
    if (!roster.some((row) => normalize(row.name) === normalizedTarget)) continue;
    if (roster.length !== AMEX_MR_CONSUMER_CARD_ROSTER.length ||
        roster.some((row, index) => normalize(row.name) !== normalize(AMEX_MR_CONSUMER_CARD_ROSTER[index]))) return null;
    const targetIndex = roster.findIndex((row) => normalize(row.name) === normalizedTarget);
    if (targetIndex < 0) return null;

    const detailLines = chunks[index + 1];
    if (!detailLines.some((line) => /^Annual\s+Additional points on some purchases$/i.test(line))) return null;
    const rowStarts = detailLines.flatMap((line, lineIndex) =>
      /^(?:None|\$\d{1,4}(?:,\d{3})*(?:\.\d{2})?)\s+\S/i.test(line) ? [lineIndex] : []);
    if (rowStarts.length !== roster.length) return null;
    const start = rowStarts[targetIndex];
    const end = rowStarts[targetIndex + 1] ?? detailLines.length;
    const row = detailLines.slice(start, end).filter((line) => !/^Page\s+\d+\s+of\s+\d+$/i.test(line));
    if (row.length === 0) return null;
    return {
      lines: splitSourceSentences(cleanText(row.join(" "), 20_000))
        .map((sentence) => cleanText(sentence, 1800)).filter(Boolean),
      automaticEnrollment: roster[targetIndex].automaticEnrollment,
      enrollmentQuote: `${rosterLines[productHeaderIndex]} ${rosterLines[productHeaderIndex + 1]} ${roster[targetIndex].rowQuote}`,
    };
  }
  return null;
}

function issuerSourceLines(sourceText, mediaType, productId, benefits, sourceUrl = null) {
  if (sourceUrl === AMEX_MEMBERSHIP_REWARDS_TERMS_URL) {
    return mediaType === "application/pdf" ? amexMrConsumerCardData(sourceText, productId)?.lines ?? [] : [];
  }
  const sourceLines = sourceText.split(/\r?\n/).map((line) => cleanText(line, 1800));
  if (mediaType !== "application/pdf") return sourceLines;
  const lines = [];
  let paragraph = [];
  let paragraphLength = 0;
  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    const text = cleanText(paragraph.join(" "), 1800);
    lines.push(...splitSourceSentences(text).map((sentence) => cleanText(sentence, 1800)).filter(Boolean));
    paragraph = [];
    paragraphLength = 0;
  };
  for (let index = 0; index < sourceLines.length; index += 1) {
    const line = sourceLines[index];
    if (!line) { flushParagraph(); continue; }
    if (/^\d{1,3}$/.test(line)) { flushParagraph(); continue; }
    const bofaProgramHeader = productId === "us-bank-of-america-premium-rewards"
      ? /^premium rewards\s+program information\.\s*(.*)$/i.exec(line) : null;
    if (bofaProgramHeader) {
      flushParagraph();
      lines.push(String.fromCharCode(0xe000) + "2" + "Premium Rewards Program Information");
      if (bofaProgramHeader[1].trim()) {
        paragraph.push(cleanText(bofaProgramHeader[1], 1800));
        paragraphLength = paragraph[0].length;
      }
      continue;
    }
    const bofaRewardTier = productId === "us-bank-of-america-premium-rewards"
      ? /^(1\.5|2)\s+points?\s*:\s*(.*)$/i.exec(line) : null;
    if (bofaRewardTier) {
      flushParagraph();
      lines.push(String.fromCharCode(0xe000) + "2" + `${bofaRewardTier[1]} Points`);
      if (bofaRewardTier[2].trim()) {
        paragraph.push(cleanText(bofaRewardTier[2], 1800));
        paragraphLength = paragraph[0].length;
      }
      continue;
    }
    let heading = pdfBenefitHeading(line, productId, benefits);
    if (!heading) {
      for (let offset = 1; offset <= 2 && index + offset < sourceLines.length; offset += 1) {
        const next = sourceLines[index + offset];
        if (/^\d{1,3}$/.test(next) || /[.!?]$/.test(next)) break;
        heading = pdfBenefitHeading(line + " " + next, productId, benefits);
        if (heading) { index += offset; break; }
      }
    }
    if (heading) {
      flushParagraph();
      lines.push(String.fromCharCode(0xe000) + "2" + heading);
      continue;
    }
    paragraph.push(line);
    paragraphLength += line.length + 1;
    if (/[.!?]$/.test(line) || paragraphLength >= 1500) flushParagraph();
  }
  flushParagraph();
  return lines;
}

function evidenceRef(sourceUrl, contentSha256, capturedAt, quote) {
  const cleanQuote = cleanText(quote, 500);
  const withoutDates = cleanQuote.replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ").replace(/\b\d{1,2}\/\d{1,2}\/20\d{2}\b/g, " ");
  const containsLongNumericIdentifier = (withoutDates.match(/(?:\d[ -]?){8,34}/g) ?? [])
    .some((candidate) => candidate.replace(/\D/g, "").length >= 8);
  return { sourceUrl, contentSha256, capturedAt, quote: containsLongNumericIdentifier ? null : cleanQuote,
    quoteOmitted: containsLongNumericIdentifier ? "long_numeric_identifier_guard" : null };
}

function redactLongNumericSequences(value) {
  const cleanValue = cleanText(value, 500);
  const dates = [];
  const protectDate = (date) => {
    const token = String.fromCharCode(0xe100 + dates.length);
    dates.push([token, date]);
    return token;
  };
  let safe = cleanValue.replace(/\b\d{4}-\d{2}-\d{2}\b/g, protectDate)
    .replace(/\b\d{1,2}\/\d{1,2}\/20\d{2}\b/g, protectDate)
    .replace(/(?:\d[ -]?){8,34}/g, "[redacted numeric sequence]");
  for (const [token, date] of dates) safe = safe.replaceAll(token, date);
  return safe;
}

function sourceAsOfField(sourceText, sourceUrl, contentSha256, capturedAt) {
  const effectiveMarker = /\b(?:these\s+)?(?:programs?|coverages?)\b[^.!?]{0,160}\beffective\s+(?:on|from)\s+/i.exec(sourceText.slice(0, 12_000));
  const effectiveFromDate = effectiveMarker
    ? explicitDate(sourceText.slice(effectiveMarker.index + effectiveMarker[0].length, effectiveMarker.index + effectiveMarker[0].length + 60))
    : null;
  const effectiveFromEvidence = effectiveMarker && effectiveFromDate
    ? [evidenceRef(sourceUrl, contentSha256, capturedAt, cleanText(sourceText.slice(effectiveMarker.index,
      sourceText.indexOf(".", effectiveMarker.index + effectiveMarker[0].length) + 1 || effectiveMarker.index + effectiveMarker[0].length + 60), 500))]
    : [];
  const result = (value, precision, evidence) => ({
    value, precision, evidence, effectiveFrom: effectiveFromDate, effectiveFromEvidence,
  });
  if (sourceUrl === MYLOWES_PRO_SYNCHRONY_TERMS_URL &&
      /new card accounts will be automatically enrolled into the mylowe.?s pro rewards program/i.test(sourceText)) {
    // Synchrony hosts several Lowe's credit agreements on one page. The
    // October 1, 2026 disclosures elsewhere on that page concern APRs, not
    // this points program. Bind edition provenance to the MLPRA terms footer.
    const revision = /\bBRC\s+MLPRA\s+MLPRC\s+COMBO\s+MPOS\s+\(REV\s+(0?[1-9]|1[0-2])\/(20\d{2})\)/i.exec(sourceText);
    if (revision) {
      const month = String(Number(revision[1])).padStart(2, "0");
      return { value: `${revision[2]}-${month}`, precision: "month",
        evidence: [evidenceRef(sourceUrl, contentSha256, capturedAt, revision[0])],
        effectiveFrom: null, effectiveFromEvidence: [] };
    }
  }
  const markerPattern = /\b(?:guide to benefits|benefit guide)\b[^.!?]{0,180}\b(?:benefit|coverage|terms?)\b[^.!?]{0,80}\b(?:in effect|effective)\s+as of\b/gi;
  for (const marker of sourceText.matchAll(markerPattern)) {
    const tail = sourceText.slice(marker.index + marker[0].length, marker.index + marker[0].length + 48);
    const date = explicitDate(tail);
    if (!date) continue;
    const quote = cleanText(sourceText.slice(marker.index, marker.index + marker[0].length + 48), 500);
    return result(date, "day", [evidenceRef(sourceUrl, contentSha256, capturedAt, quote)]);
  }
  // Some benefit guides identify the edition in their title using only a
  // month and year. Preserve that precision rather than assigning an
  // invented day or mistaking a separate program-effective date for an issue
  // date.
  const monthEdition = /\b(?:guide to benefits|benefit guide)\b[^\n.!?]{0,100}[–—-]\s*(0?[1-9]|1[0-2])\/(20\d{2})\b/i.exec(sourceText.slice(0, 12_000));
  if (monthEdition) {
    const month = String(Number(monthEdition[1])).padStart(2, "0");
    const value = `${monthEdition[2]}-${month}`;
    const quote = cleanText(monthEdition[0], 500);
    return result(value, "month", [evidenceRef(sourceUrl, contentSha256, capturedAt, quote)]);
  }
  if (sourceUrl === AMEX_MEMBERSHIP_REWARDS_TERMS_URL) {
    const editionHeader = cleanText(sourceText.slice(0, 2_000), 2_000);
    const edition = /^Membership Rewards\s*®?\s+Program Terms and Conditions\s+Last Updated:\s*(January|February|March|April|May|June|July|August|September|October|November|December)\s+(20\d{2})\b/i.exec(editionHeader);
    if (edition) {
      const month = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]
        .indexOf(edition[1].toLocaleLowerCase("en-US")) + 1;
      const value = `${edition[2]}-${String(month).padStart(2, "0")}`;
      return result(value, "month", [evidenceRef(sourceUrl, contentSha256, capturedAt, edition[0])]);
    }
  }
  // Some public program terms publish their edition date directly below the
  // terms title. Keep it as source edition provenance only; it does not set a
  // benefit or reward rule's effective dates.
  const termsEdition = /(?:^|\n)[^\n]{0,120}\b(?:program\s+)?terms\b[^\n]{0,100}\n\s*(?:effective\s+)?as\s+of\s+([^\n.!?]{1,60})/i.exec(sourceText.slice(0, 12_000));
  const editionDate = termsEdition ? explicitDate(termsEdition[1]) : null;
  if (editionDate && termsEdition) {
    const start = Math.max(0, termsEdition.index ?? 0);
    const quote = cleanText(sourceText.slice(start, start + termsEdition[0].length), 500);
    return result(editionDate, "day", [evidenceRef(sourceUrl, contentSha256, capturedAt, quote)]);
  }
  const accurateAsOf = /\b(?:information|terms?|details?|costs?|rates?)\b[^.!?]{0,180}\b(?:accurate|correct)\s+as\s+of\s+([^.\n!?]{1,60})/i.exec(sourceText.slice(0, 12_000));
  // Wyndham's official terms page labels its edition on a parenthetical line
  // directly below "Terms & Conditions". Bind the date to that heading so an
  // unrelated parenthetical rule date cannot become source-edition metadata.
  const editionHeaderText = sourceText.slice(0, 12_000)
    .replace(/\\r\\n/g, "\n").replace(/\\n|\\r/g, "\n")
    .replace(/<(?:br|hr)\b[^>]*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|h[1-6]|li|section)\s*>/gi, "\n")
    .replace(/&nbsp;|&#160;/gi, " ").replace(/&amp;/gi, "&")
    .replace(/<[^>]*>/g, " ");
  const parentheticalTermsPattern = /(?:^|\n)[^\n]{0,120}\b(?:program\s+)?terms\b[^\n]{0,100}\n\s*\(\s*effective\s+([^\n)]{1,60})\s*\)/gi;
  for (const parentheticalTermsEdition of editionHeaderText.matchAll(parentheticalTermsPattern)) {
    const parentheticalEditionDate = explicitDate(parentheticalTermsEdition[1]);
    if (!parentheticalEditionDate) continue;
    const start = Math.max(0, parentheticalTermsEdition.index ?? 0);
    const quote = cleanText(editionHeaderText.slice(start, start + parentheticalTermsEdition[0].length), 500);
    return result(parentheticalEditionDate, "day", [evidenceRef(sourceUrl, contentSha256, capturedAt, quote)]);
  }
  const accurateDate = accurateAsOf ? explicitDate(accurateAsOf[1]) : null;
  if (accurateDate && accurateAsOf) {
    const start = Math.max(0, accurateAsOf.index ?? 0);
    const quote = cleanText(sourceText.slice(start, start + accurateAsOf[0].length), 500);
    return result(accurateDate, "day", [evidenceRef(sourceUrl, contentSha256, capturedAt, quote)]);
  }
  if (sourceUrl === AMEX_CASH_MAGNET_Q3_TERMS_URL) {
    // The PDF text layer inserts spaces between glyphs in the printed date.
    const amexAsOf = /\bAs\s+of\s*:\s*((?:\d\s*){1,2})\s*\/\s*((?:\d\s*){1,2})\s*\/\s*((?:\d\s*){4})\b/i.exec(sourceText.slice(0, 1_200));
    const asOfDate = amexAsOf
      ? explicitDate(`${amexAsOf[1].replace(/\s/g, "")}/${amexAsOf[2].replace(/\s/g, "")}/${amexAsOf[3].replace(/\s/g, "")}`)
      : null;
    if (asOfDate && amexAsOf) {
      return result(asOfDate, "day", [evidenceRef(sourceUrl, contentSha256, capturedAt, amexAsOf[0])]);
    }
  }
  let officialChaseSource = false;
  try {
    const hostname = new URL(sourceUrl).hostname;
    officialChaseSource = hostname === "chase.com" || hostname.endsWith(".chase.com");
  } catch { /* Invalid source URLs cannot establish an edition date. */ }
  if (officialChaseSource) {
    const legalAgreementEdition = /(?:^|\n)\s*RPA\d{4}(?:_\d{4})?\s*\n\s*(\d{1,2}\/\d{1,2}\/20\d{2})\b/i.exec(sourceText.slice(-12_000));
    const legalEditionDate = legalAgreementEdition ? explicitDate(legalAgreementEdition[1]) : null;
    if (legalEditionDate && legalAgreementEdition) {
      return result(legalEditionDate, "day", [evidenceRef(sourceUrl, contentSha256, capturedAt, cleanText(legalAgreementEdition[0], 500))]);
    }
  }
  // Amex's public quarterly agreement archive encodes the edition period in
  // the official document path. Preserve its quarter precision as edition
  // provenance only; it does not establish benefit or reward effective dates.
  try {
    const url = new URL(sourceUrl);
    const host = url.hostname.toLocaleLowerCase("en-US");
    const archiveDay = /\/public-site-(20\d{2})-(\d{2})-(\d{2})-pdf-cma\/[^/]+\.pdf$/i.exec(url.pathname);
    if ((host === "americanexpress.com" || host.endsWith(".americanexpress.com")) && archiveDay) {
      const [, year, month, day] = archiveDay;
      const issueDate = `${year}-${month}-${day}`;
      if (isDateOnly(issueDate)) {
        return result(issueDate, "day", [evidenceRef(sourceUrl, contentSha256, capturedAt, `public-site-${year}-${month}-${day}-pdf-cma`)]);
      }
    }
    const archiveEdition = /\/public-site-(20\d{2})-q([1-4])-pdf-cmas\/cps-lending\/[^/]+\.pdf$/i.exec(url.pathname);
    if ((host === "americanexpress.com" || host.endsWith(".americanexpress.com")) && archiveEdition) {
      const [, year, quarter] = archiveEdition;
      const archiveSegment = `public-site-${year}-q${quarter}-pdf-cmas`;
      return result(`${year}-Q${quarter}`, "quarter",
        [evidenceRef(sourceUrl, contentSha256, capturedAt, archiveSegment)]);
    }
  } catch { /* Invalid source URLs cannot establish an edition period. */ }
  return result(null, null, []);
}

function valueField(candidates, evidenceByCandidate, { normalize = (value) => value, limit = MAX_EVIDENCE_PER_FIELD } = {}) {
  const values = [...new Set(candidates.map(normalize).filter((value) => value !== null && value !== undefined && value !== ""))];
  const support = [];
  const seen = new Set();
  candidates.forEach((raw, index) => {
    const value = normalize(raw);
    if (!values.includes(value)) return;
    for (const evidence of evidenceByCandidate[index] ?? []) {
      const key = value + "\u0000" + evidence.quote;
      if (seen.has(key)) continue;
      seen.add(key);
      support.push({ value, ...evidence });
      if (support.length >= limit) return;
    }
  });
  return values.length === 0
    ? { state: "unknown", value: null, candidates: [], evidence: [], reason: "No exact matching term was found in the current public source text." }
    : values.length === 1
      ? { state: "observed_unconfirmed", value: values[0], candidates: values, evidence: support, reason: "Public issuer text candidate; verify product version and personalized account terms." }
      : { state: "disputed", value: null, candidates: values, evidence: support, reason: "Conflicting values appear in the matched source passages; owner review is required." };
}

function componentField(field, schedules, component) {
  if (!Array.isArray(schedules) || schedules.length < 2 || !Array.isArray(field.candidates)) return field;
  const hasUnscheduledComponent = component === "cadence" && field.state === "observed_unconfirmed" &&
    field.candidates.length === 1 && schedules.some((schedule) => schedule.cadence === null) &&
    schedules.some((schedule) => typeof schedule.cadence === "string");
  if (!hasUnscheduledComponent && (field.state !== "disputed" || field.candidates.length < 2)) return field;
  if (hasUnscheduledComponent) return {
    ...field,
    state: "unknown",
    value: null,
    reason: "Only some separate amount components state a cadence; the cadence for the full benefit is unknown.",
  };
  const byComponent = new Map();
  const grouped = new Map();
  for (const schedule of schedules) {
    const value = component === "amountMinor" ? schedule.amountMinor : schedule.cadence;
    if (value === null || value === undefined) continue;
    byComponent.set(value, true);
    const key = JSON.stringify([schedule.kind, schedule.cadence ?? null, schedule.scope ?? null]);
    const values = grouped.get(key) ?? new Set();
    values.add(schedule.amountMinor);
    grouped.set(key, values);
  }
  const hasCompetingValuesWithinOneComponent = [...grouped.values()].some((values) => values.size > 1);
  const candidatesAreFullyScheduled = field.candidates.every((candidate) => byComponent.has(candidate));
  if (!candidatesAreFullyScheduled || hasCompetingValuesWithinOneComponent || grouped.size < 2) return field;
  return {
    ...field,
    state: "unknown",
    value: null,
    reason: `The source states multiple separate ${component === "amountMinor" ? "amounts" : "periods"}; see the individually scoped amount schedule.`,
  };
}

function componentKindField(field) {
  if (field.state !== "disputed" || !Array.isArray(field.candidates) || field.candidates.length < 2) return field;
  return {
    ...field,
    state: "unknown",
    value: null,
    reason: "The matched benefit includes more than one source-stated value type; inspect each structured amount component separately.",
  };
}

function explicitDate(value) {
  const text = String(value ?? "");
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/.exec(text);
  const us = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/.exec(text);
  const usShort = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(\d{2})\b/.exec(text);
  const named = /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan\.?|Feb\.?|Mar\.?|Apr\.?|Jun\.?|Jul\.?|Aug\.?|Sep\.?|Sept\.?|Oct\.?|Nov\.?|Dec\.?)\s+(0?[1-9]|[12]\d|3[01])(?:,\s*|\s+)(20\d{2})\b/i.exec(text);
  if (iso) {
    const year = Number(iso[1]);
    const month = Number(iso[2]) - 1;
    const day = Number(iso[3]);
    const date = new Date(Date.UTC(year, month, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month && date.getUTCDate() === day ? iso[0] : null;
  }
  if (us) {
    const date = new Date(Date.UTC(Number(us[3]), Number(us[1]) - 1, Number(us[2])));
    if (date.getUTCFullYear() !== Number(us[3]) || date.getUTCMonth() !== Number(us[1]) - 1 || date.getUTCDate() !== Number(us[2])) return null;
    return date.toISOString().slice(0, 10);
  }
  if (usShort) {
    // Issuer benefit guides commonly print dates as MM/DD/YY. Use a fixed
    // 00-69 => 2000-2069, 70-99 => 1970-1999 pivot; never use retrieval time.
    const shortYear = Number(usShort[3]);
    const year = shortYear <= 69 ? 2000 + shortYear : 1900 + shortYear;
    const date = new Date(Date.UTC(year, Number(usShort[1]) - 1, Number(usShort[2])));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== Number(usShort[1]) - 1 || date.getUTCDate() !== Number(usShort[2])) return null;
    return date.toISOString().slice(0, 10);
  }
  if (named) {
    const monthNames = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
    const month = monthNames.findIndex((name) => name.startsWith(named[1].toLocaleLowerCase("en-US").replace(/\.$/, "")));
    if (month < 0) return null;
    const date = new Date(Date.UTC(Number(named[3]), month, Number(named[2])));
    if (date.getUTCFullYear() !== Number(named[3]) || date.getUTCMonth() !== month || date.getUTCDate() !== Number(named[2])) return null;
    return date.toISOString().slice(0, 10);
  }
  return null;
}

function isDateOnly(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const timestamp = Date.parse(value + "T00:00:00.000Z");
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

function isPurchaseThresholdAmount(block, match) {
  const before = block.slice(Math.max(0, match.index - 120), match.index);
  const after = block.slice(match.index + match[0].length, match.index + match[0].length + 60);
  const trailingMinimum = /\b(?:stay|booking|reservation|purchase|transaction|order|spend|spending)\s+(?:(?:of|for)\s+)?(?:at\s+least\s+)?$/i.test(before) &&
    /^\s*(?:or\s+more|and\s+up|or\s+greater|at\s+least|minimum)\b/i.test(after);
  const qualifyingSpendThreshold = /\b(?:after|once|when|upon)\s*$/i.test(before) &&
    /^\s*(?:(?:or\s+more)\s+)?in\s+(?:(?:qualifying|eligible|net|total)\s+){0,2}purchases?\b/i.test(after);
  return trailingMinimum || qualifyingSpendThreshold;
}

function amountCandidates(block, inheritedKind = "unknown", allowUnclassified = false) {
  const classified = amountKind(block);
  const kind = inheritedKind === "insurance_limit" ? inheritedKind : classified === "unknown" ? inheritedKind : classified;
  if (!allowUnclassified && !new Set(["statement_credit", "fee_reimbursement", "closed_loop_cash", "merchant_credit", "service_discount"]).has(kind)) return [];
  return sourceAmountMatches(block).flatMap((match) => {
    if (isPurchaseThresholdAmount(block, match)) return [];
    const [whole, fraction = ""] = match[1].replaceAll(",", "").split(".");
    const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
    return minor > 0n && minor <= BigInt(Number.MAX_SAFE_INTEGER) ? [minor.toString()] : [];
  });
}

function sourceAmountMatches(text) {
  // A trailing punctuation comma must not make the decimal optional group
  // backtrack: $12.95, then is 1,295 cents, never $12 or 1,200 cents.
  return [...String(text ?? "").matchAll(/(?:up to\s*)?\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?!\d|,\d|\.\d)/gi)];
}

function amountKind(block) {
  const text = block.toLocaleLowerCase("en-US");
  if (/\b(?:insurance|coverage limit|maximum coverage|covered loss|per (?:trip|occurrence|claim)|reimbursement limit)\b/.test(text)) return "insurance_limit";
  if (/\b(?:estimated|annual|yearly|retail) value\b|\bvalue (?:of|with|up to)\b|\bin value\b|\bvalued at\b|\bworth\s+\$/.test(text)) return "estimated_value";
  if (/\b(?:miles?|points?|reward units?)\b/.test(text) && !/\b(?:statement|fee) credit\b/.test(text)) return "reward_units";
  if (/\b(?:in-app|app) credits?\b|\b(?:promo|promotion)s?\b[^.;]{0,100}\b(?:to spend on|to save on)\b|\bpromo(?:tion)?s?\b[^.;]{0,100}\b(?:qualifying|any)\b[^.;]{0,80}\b(?:orders?|purchases?)\b|\$\s*\d[\d,.]*[^.;]{0,80}\bto spend on\s+(?:DoorDash|StubHub|viagogo|Lyft|Peloton)\b/i.test(text)) return "merchant_credit";
  if (/\buber cash\b|\b(?:cash|wallet) balance\b/.test(text)) return "closed_loop_cash";
  if (/\bproperty credits?\b|\bcredit\s+towards?\s+eligible charges?\b|\bcredit\s+toward\s+eligible charges?\b/i.test(text)) return "merchant_credit";
  if (/\b(?:statement credits?|fee credits?|application fee credits?|credits? applied to (?:your )?(?:card|account))\b/.test(text)) return "statement_credit";
  if (/\b(?:reimburse\w*|reimbursement)\b/.test(text)) return "fee_reimbursement";
  if ((/\$\s*\d[\d,.]*\s*(?:\/\s*(?:month|mo)\b|off\b)|\b(?:monthly )?bill discount\b/.test(text)) && /\b(?:off|discount)\b/.test(text)) return "service_discount";
  return "unknown";
}

function cadenceCandidate(block) {
  const text = block.toLocaleLowerCase("en-US");
  if (isAccountAnniversaryYearDefinition(text)) return ["anniversary"];
  const matches = [];
  if (/\b(?:from\s+)?january(?:\s+1)?\s+through\s+june(?:\s+30)?\b/.test(text)) matches.push("calendar_half_1");
  if (/\b(?:from\s+)?july(?:\s+1)?\s+through\s+december(?:\s+31)?\b/.test(text)) matches.push("calendar_half_2");
  if (/\b(?:per|each|every)\s+(?:calendar\s+)?month|monthly\b|\/\s*(?:month|mo)\b/.test(text)) matches.push("monthly");
  if (/\b(?:per|each|every)\s+quarter|quarterly\b/.test(text)) matches.push("quarterly");
  if (/\b(?:during|in|for)\s+(?:any\s+|each\s+|every\s+)?calendar\s+quarter\b/.test(text)) matches.push("quarterly");
  if (/\b(?:per|each|every)\s+six months|semi[- ]annual(?:ly)?\b/.test(text)) matches.push("semiannual");
  if (/\b(?:per|each|every)\s+calendar\s+year|\bcalendar\s+yearly\b/.test(text)) matches.push("calendar_annual");
  if (/\b(?:per|each|every)\s+year|(?<!semi-)(?<!semi )\bannually\b|\byearly\b|\bannual(?:\s+\w+){0,2}\s+(?:credits?|allowances?|benefits?|bonuses?|reimbursements?)\b|\bonce\s+(?:per|a)\s+year\b|\bon\s+an\s+annual\s+basis\b/.test(text)) matches.push("annual_unspecified");
  if (/\b(?:per|each|every)\s+(?:(?:cardmember|card|account)\s+)?anniversary\s+year|\bevery\s+account\s+anniversary\s+year\b|\baccount\s+anniversary\b/.test(text)) matches.push("anniversary");
  if (/\b(?:per|each|every)\s+card\s+anniversary\s+year\b/.test(text)) matches.push("anniversary");
  const years = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
  for (const match of text.matchAll(/\bevery\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s+years?\b/g)) {
    matches.push(`every_${years[match[1]] ?? Number(match[1])}_years`);
  }
  const month = /\b(?:in|each)\s+(january|february|march|april|may|june|july|august|september|october|november|december)\b/.exec(text);
  if (month) {
    const monthIndex = "january february march april may june july august september october november december".split(" ").indexOf(month[1]) + 1;
    if (monthIndex > 0) matches.push("calendar_month_" + String(monthIndex).padStart(2, "0"));
  }
  const uniqueMatches = [...new Set(matches)];
  // When one clause states both a calendar year and annual language, keep the
  // precise reset period instead of treating the same schedule as a conflict.
  if (uniqueMatches.includes("calendar_annual")) return uniqueMatches.filter((cadence) => cadence !== "annual_unspecified");
  return uniqueMatches;
}

function isAccountAnniversaryYearDefinition(text) {
  return /\bannual means\b/i.test(text) &&
    /\baccount[ -]open(?: date)?\b/i.test(text) &&
    /\bfirst statement(?: date)?\b.{0,100}\banniversary\b/i.test(text) &&
    /\b(?:12|twelve) monthly billing cycles?\b/i.test(text);
}

function amountScope(sentence, match, matches, index) {
  const previous = matches[index - 1];
  const next = matches[index + 1];
  const before = sentence.slice(Math.max(previous ? previous.index + previous[0].length : 0, match.index - 120), match.index);
  const after = sentence.slice(match.index + match[0].length, Math.min(next?.index ?? sentence.length, match.index + match[0].length + 180));
  const scopeSeparators = [...before.matchAll(/[,;]|\b(?:plus|and|or)\b(?!\s+(?:more|less|fewer|greater|higher|lower)\b)/gi)];
  const lastScopeSeparator = scopeSeparators.at(-1);
  const beforeScope = before.slice(lastScopeSeparator ? lastScopeSeparator.index + lastScopeSeparator[0].length : Math.max(0, before.length - 100)).slice(-100);
  const eachPattern = /\b(?:for\s+)?each\s+(((?:(?:prepaid|eligible|qualifying|covered|Fios|hotel|round-trip|airline|award|travel)\s+){0,5})(?:transaction|purchase|booking|stay|reservation|trip|room|person|ticket|cardmember|account(?:\s+or\s+line)?(?!\s+anniversary)|service|line))\b/i;
  const each = eachPattern.exec(after) ?? eachPattern.exec(beforeScope);
  if (each) return `each ${cleanText(each[1], 100)}`;
  const perPattern = /\bper\s+(((?:(?:prepaid|eligible|qualifying|covered|Fios|hotel|round-trip|airline|award|travel)\s+){0,5})(?:transaction|purchase|booking|stay|reservation|trip|room|person|ticket|cardmember|account(?:\s+or\s+line)?(?!\s+anniversary)|service|line))\b/i;
  const per = perPattern.exec(after) ?? perPattern.exec(beforeScope);
  if (per) return `per ${cleanText(per[1], 100)}`;
  const accumulation = /\b(?:total\s+)?maximum\s+(?:annual\s+)?(?:accumulation|cap|limit)\b/i.exec(before);
  if (accumulation) return cleanText(accumulation[0], 120).toLocaleLowerCase("en-US");
  if (/\bup\s+to\b/i.test(`${before} ${match[0]}`) && /\b(?:annually|annual(?:ly)?|calendar\s+year|per\s+year|each\s+year)\b/i.test(after)) {
    return "maximum accumulation";
  }
  const maximum = /\b(?:total\s+)?maximum\s+(?:of\b|amount\b|value\b)?/i.exec(before);
  if (maximum && /\b(?:annually|annual|calendar\s+year|per\s+year|each\s+year)\b/i.test(after)) return "total maximum accumulation";
  if (maximum) return cleanText(maximum[0], 120).toLocaleLowerCase("en-US").trim();
  const depending = /\bdepending on\s+([^.;]{1,140})/i.exec(after);
  if (depending) return cleanText(depending[1], 120).toLocaleLowerCase("en-US");
  return null;
}

function fieldEvidence(blocks, sourceUrl, contentSha256, capturedAt, predicate) {
  const candidates = [];
  const evidence = [];
  for (const block of blocks) {
    for (const value of predicate(block)) {
      candidates.push(value);
      evidence.push([evidenceRef(sourceUrl, contentSha256, capturedAt, block)]);
    }
  }
  return valueField(candidates, evidence);
}

function sentenceCandidates(blocks, predicate) {
  return blocks.filter((block) => predicate.test(block)).map((block) => cleanText(block, 500));
}

function evidenceField(items, sourceUrl, contentSha256, capturedAt, maximum = MAX_EVIDENCE_PER_FIELD) {
  const sourceClauses = [...new Set(items)].slice(0, maximum);
  const unique = [...new Set(sourceClauses.map(redactLongNumericSequences))];
  return unique.length === 0
    ? { state: "unknown", value: null, candidates: [], evidence: [], reason: "No exact matching clause was found in the current public source text." }
    : { state: "observed_unconfirmed", value: unique, candidates: unique,
      evidence: sourceClauses.map((quote) => evidenceRef(sourceUrl, contentSha256, capturedAt, quote)),
      reason: "Exact source clauses are retained for review; personal eligibility and applicability are unverified." };
}

function minorUnitsFromDecimal(value) {
  const [whole, fraction = ""] = String(value).replaceAll(",", "").split(".");
  const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  return minor > 0n && minor <= BigInt(Number.MAX_SAFE_INTEGER) ? minor.toString() : null;
}

function rewardRateCandidates(sentences, sourceUrl = null, productId = null) {
  const values = [];
  const inlineMultiplier = /\b(\d{1,3}(?:\.\d{1,2})?)\s*x\s+((?:total\s+)?points?)\s+(?:on|for)\s+([^.;]{5,430})/i;
  const unitRate = /\b(\d{1,6}(?:,\d{3})*(?:\.\d{1,4})?)\s*x?\s+(Asia Miles|Status Points|Verizon Dollars|Bonus Points?|points?|miles?)(?:\s+total)?\s+(?:for\s+)?(?:every|each|per)\s+(?:US\$|\$|USD\s*)(\d{1,6}(?:,\d{3})*(?:\.\d{1,2})?)(?:\s*(?:U\.?S\.?\s*)?(?:dollars?|USD))?\b/i;
  const dollarRate = /\b(\d{1,6}(?:,\d{3})*(?:\.\d{1,4})?)\s*x?\s+(Asia Miles|Status Points|Verizon Dollars|Bonus Points?|points?|miles?)(?:\s+total)?\s+(?:for\s+)?(?:every|each|per)\s+(?:U\.?S\.?\s+)?(?:dollar|USD)\b/i;
  const oneDollarUnitRate = /\b(\d{1,6}(?:,\d{3})*|one|two|three|four|five|six|seven|eight|nine|ten)\s+(Asia Miles|Status Points|Verizon Dollars|Bonus Points?|points?|miles?)\s+(?:for\s+)?(?:every|each|per)\s+(?:1|one)\s+(?:U\.?S\.?\s+)?dollars?\b/i;
  const percentRate = /\b(\d{1,3}(?:\.\d{1,2})?)%\s+(?:in\s+)?(Verizon Dollars|cash back|cashback)(?:\s+rewards?)?\s+(?:for|on|at|with)\b/i;
  const amexMrTableProduct = sourceUrl === AMEX_MEMBERSHIP_REWARDS_TERMS_URL &&
    ["us-amex-everyday-preferred", "us-amex-green"].includes(productId);
  for (const sentence of sentences) {
    // Some issuer rules express a total as “4 additional Points (6 points
    // total) for every $1”. Use the explicit total; dropping every numeric
    // parenthetical used to erase this rate entirely. Other parentheticals
    // such as “10 Points (1 base and 9 bonus Points)” remain explanatory and
    // are omitted from matching while the complete clause stays in evidence.
    const additionalTotal = /\b\d{1,6}(?:,\d{3})*(?:\.\d{1,4})?\s+(?:additional|bonus)\s+(Asia Miles|Status Points|Verizon Dollars|Bonus Points?|points?|miles?)\s*\(\s*(?:for\s+a\s+total\s+of\s*)?(\d{1,6}(?:,\d{3})*(?:\.\d{1,4})?)\s+(?:total\s+)?(Asia Miles|Status Points|Verizon Dollars|Bonus Points?|points?|miles?)(?:\s+total)?\s*\)/i.exec(sentence);
    const normalizeUnit = (value) => cleanText(value, 80).toLocaleLowerCase("en-US")
      .replace(/^bonus\s+/, "").replace(/s$/, "");
    const matchText = !amexMrTableProduct && additionalTotal && normalizeUnit(additionalTotal[1]) === normalizeUnit(additionalTotal[3])
      ? sentence.replace(additionalTotal[0], `${additionalTotal[2]} ${additionalTotal[3]} total`)
      : sentence.replace(/\(\s*\d[^)]{0,100}\)/g, " ")
        .replace(/\bbase\s+(?=(?:points?|miles?)\s+(?:for|per|each)\b)/gi, "");
    const firstSpendThreshold = /\bon\s+(?:your\s+)?first\s+\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)\s+spent\b/i.exec(sentence);
    const firstSpendThresholdMinor = firstSpendThreshold ? minorUnitsFromDecimal(firstSpendThreshold[1]) : null;
    const match = unitRate.exec(matchText) ?? dollarRate.exec(matchText);
    const oneDollarMatch = match ? null : oneDollarUnitRate.exec(matchText);
    // Preserve the issuer's explicit reward total and spend threshold when
    // the source never states a per-dollar accrual unit. The review UI marks
    // this candidate unquantified so it cannot enter spend calculations.
    if (!amexMrTableProduct && !match && additionalTotal && firstSpendThresholdMinor &&
        normalizeUnit(additionalTotal[1]) === normalizeUnit(additionalTotal[3])) {
      values.push({ basis: "threshold_total_unresolved", unit: cleanText(additionalTotal[3], 40),
        rewardUnits: additionalTotal[2].replaceAll(",", ""), capSpendMinor: firstSpendThresholdMinor,
        spendCurrency: "USD", scope: cleanText(sentence, 500) });
    }
    if (match) {
      const spend = match[3] ?? "1";
      const spendMinor = minorUnitsFromDecimal(spend);
      if (spendMinor) {
        const cadences = cadenceCandidate(sentence);
        const cap = /\b(?:up to\s+a\s+)?(?:maximum|max(?:imum)?\s+of)\s+(\d[\d,]*)\s+(?:Asia Miles|Status Points|Verizon Dollars|points?|miles?)\s+(?:per|each)\s+(calendar\s+year|year|month|quarter)\b/i.exec(sentence);
        const spendCap = /\bfirst\s+\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)\s+(?:of\s+)?(?:eligible\s+)?(?:net\s+)?(?:purchases?|spend|transactions?)[^.;]{0,80}\b(?:each|per)\s+(?:monthly\s+)?billing\s+cycle\b/i.exec(sentence) ??
          /\bfirst\s+\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)[^.;]{0,80}\b(?:each|per)\s+(?:monthly\s+)?billing\s+cycle\b/i.exec(sentence);
        const overCap = /\b(?:over|above|after|more\s+than)\s+\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)[^.;]{0,180}?\b(?:earn|receive)\s+(\d{1,6}(?:\.\d{1,4})?)\s+(Asia Miles|Status Points|Verizon Dollars|points?|miles?)\s+(?:for\s+)?(?:every|each|per)\s+(?:US\$|\$|USD\s*)(\d{1,6}(?:,\d{3})*(?:\.\d{1,2})?)/i.exec(sentence);
        const spendCapMinor = spendCap ? minorUnitsFromDecimal(spendCap[1]) : null;
        const overCapSpendMinor = overCap ? minorUnitsFromDecimal(overCap[1]) : null;
        const overCapRateSpendMinor = overCap ? minorUnitsFromDecimal(overCap[4]) : null;
        values.push({
          basis: "units_per_spend",
          unit: cleanText(match[2], 40),
          rewardUnits: match[1].replaceAll(",", ""),
          spendMinor,
          spendCurrency: "USD",
          cadence: /\bmonthly\s+billing cycle\b|\bper month\b|\bmonthly\b/i.test(sentence) ? "monthly"
            : /\b(?:each|every|that)\s+billing cycle\b/i.test(sentence) ? "billing_cycle"
            : cadences.length === 1 ? cadences[0] : null,
          ...(cap ? { capUnits: cap[1].replaceAll(",", ""), capCadence: cap[2].toLocaleLowerCase("en-US").includes("calendar") ? "calendar_annual"
            : cap[2].toLocaleLowerCase("en-US") === "year" ? "annual_unspecified" : cap[2].toLocaleLowerCase("en-US") } : {}),
          ...(spendCapMinor ? { capSpendMinor: spendCapMinor, capSpendCadence: "billing_cycle" } : {}),
          ...(overCapSpendMinor && overCapRateSpendMinor && match[1].replaceAll(",", "") === overCap[2].replaceAll(",", "") ? {
            appliesAboveSpendMinor: overCapSpendMinor,
            ...(cadences.length === 1 ? { appliesAboveSpendCadence: cadences[0] } : {}),
            aboveCapRewardUnits: overCap[2].replaceAll(",", ""),
            aboveCapSpendMinor: overCapRateSpendMinor,
          } : {}),
          scope: cleanText(sentence, 500),
        });
      }
    }
    if (oneDollarMatch) {
      const rewardUnits = countValue(oneDollarMatch[1]);
      if (rewardUnits !== null && rewardUnits > 0) {
        values.push({ basis: "units_per_spend", unit: cleanText(oneDollarMatch[2], 40),
          rewardUnits: String(rewardUnits), spendMinor: "100", spendCurrency: "USD", cadence: null,
          scope: cleanText(sentence, 500) });
      }
    }
    const multiplier = inlineMultiplier.exec(sentence);
    if (multiplier) {
      const cap = /\bup to\s+(\d{1,3}(?:,\d{3})*)\s+total\s+points?\b/i.exec(sentence);
      values.push({ basis: "issuer_multiplier", multiplier: multiplier[1], unit: cleanText(multiplier[2], 40),
        ...(cap ? { capUnits: cap[1].replaceAll(",", "") } : {}), scope: cleanText(sentence, 500) });
    }
    const percent = percentRate.exec(sentence);
    const ratePrerequisite = /^\s*to\s+(?:receive|earn)\b[^.;]{0,120}\byou\s+must\b/i.test(sentence);
    if (percent && !ratePrerequisite) {
      const percentBps = minorUnitsFromDecimal(percent[1]);
      if (percentBps) {
        const cadences = cadenceCandidate(sentence);
        // Some issuer clauses state the post-cap rate in a compact tier, e.g.
        // "2% ... up to $50,000 per calendar year, then 1% ... thereafter."
        // Keep both rates and bind the boundary to that exact clause. Without
        // this, household spending projections could incorrectly extend the
        // headline rate beyond its stated cap.
        const percentSpendTier = /\bup\s+to\s+\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)\b[^.;]{0,80}\bper\s+(calendar\s+year|year|month|quarter|billing\s+cycle)\b[^.;]{0,60}\bthen\s+(\d{1,3}(?:\.\d{1,2})?)%\s+(?:on|for)\s+([^.;]+?)(?:\s+thereafter)?\s*[.!?]?\s*$/i.exec(sentence);
        const boundedPercentTier = percentSpendTier && percent.index < percentSpendTier.index ? percentSpendTier : null;
        const capSpendMinor = boundedPercentTier ? minorUnitsFromDecimal(boundedPercentTier[1]) : null;
        const capCadence = boundedPercentTier
          ? /calendar\s+year/i.test(boundedPercentTier[2]) ? "calendar_annual"
            : boundedPercentTier[2].toLocaleLowerCase("en-US") === "year" ? "annual_unspecified"
              : boundedPercentTier[2].toLocaleLowerCase("en-US") === "month" ? "monthly"
                : boundedPercentTier[2].toLocaleLowerCase("en-US") === "quarter" ? "quarterly" : "billing_cycle"
          : null;
        const aboveCapBps = boundedPercentTier ? minorUnitsFromDecimal(boundedPercentTier[3]) : null;
        values.push({
          basis: "percent_of_purchase",
          unit: cleanText(percent[2], 40).toLocaleLowerCase("en-US"),
          percentBps,
          cadence: capCadence ?? (cadences.length === 1 ? cadences[0] : null),
          ...(capSpendMinor && capCadence ? { capSpendMinor, capSpendCadence: capCadence } : {}),
          ...(capSpendMinor && capCadence && aboveCapBps ? { appliesAboveSpendMinor: capSpendMinor,
            appliesAboveSpendCadence: capCadence, aboveCapPercentBps: aboveCapBps } : {}),
          scope: cleanText(sentence, 500),
        });
      }
    }
    if (amexMrTableProduct) {
      const additionalPoints = /\b(\d{1,3})\s+additional points?\s+\(for a total of\s+(\d{1,3})\s+points?\)\s+(?:on|for)\s+([^.;]{5,430})/i.exec(sentence);
      if (additionalPoints) {
        const spendCap = /\bfirst\s+\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)[^.;]{0,90}\b(?:in|per)\s+(?:a\s+)?(calendar\s+year|year|month|quarter)\b/i.exec(sentence);
        const spendMinor = minorUnitsFromDecimal("1");
        const hasExplicitDollarBasis = /\b(?:for\s+each|for\s+every|per)\s+(?:eligible\s+)?dollar\s+charged\b/i.test(sentence);
        const capMinor = spendCap ? minorUnitsFromDecimal(spendCap[1]) : null;
        values.push({
          basis: hasExplicitDollarBasis ? "units_per_spend" : "issuer_multiplier",
          ...(hasExplicitDollarBasis ? { rewardUnits: additionalPoints[2], spendMinor, spendCurrency: "USD" }
            : { multiplier: additionalPoints[2] }),
          additionalRewardUnits: additionalPoints[1],
          unit: "points",
          ...(capMinor ? { capSpendMinor: capMinor, capSpendCadence: /calendar\s+year/i.test(spendCap[2]) ? "calendar_annual"
            : spendCap[2].toLocaleLowerCase("en-US") === "year" ? "annual_unspecified" : spendCap[2].toLocaleLowerCase("en-US") } : {}),
          scope: cleanText(sentence, 500),
        });
      }
      const purchaseCountBonus = /(\d{1,3}(?:\.\d{1,2})?)%\s+extra points?\b/i.exec(sentence);
      const purchaseCount = /\b(?:make|complete)\s+(\d{1,3})\s+or\s+more\s+(?:separate\s+)?purchases?\b/i.exec(sentence);
      if (purchaseCountBonus && purchaseCount && /\bbilling period\b/i.test(sentence)) {
        const bonusRateBps = minorUnitsFromDecimal(purchaseCountBonus[1]);
        const refundTreatment = /\b(?:less|minus|net of|reduced by)\b[^.;]{0,120}\b(?:returns?|refunds?|credits?|adjustments?)\b/i.exec(sentence);
        if (bonusRateBps) values.push({ basis: "percentage_of_base_earnings", bonusRateBps, unit: "points",
          cadence: "billing_cycle", eligibility: `${purchaseCount[1]} or more purchases in a billing period`,
          ...(refundTreatment ? { refundTreatment: cleanText(refundTreatment[0], 180) } : {}), scope: cleanText(sentence, 500) });
      }
    }
    if (/^\s*onepay points are earned on purchases as follows\b/i.test(sentence)) {
      const onepayRate = /\b(\d{1,3}(?:\.\d{1,2})?)%\s+(?:on|for)\s+(?:purchases?\b|all other eligible purchases\b)/gi;
      const rateMatches = [...sentence.matchAll(onepayRate)];
      for (const [index, rate] of rateMatches.entries()) {
        const previousDelimiter = sentence.lastIndexOf(";", rate.index);
        const nextDelimiter = sentence.indexOf(";", rate.index + rate[0].length);
        const itemStart = /:\s*\(i\)\s*/i.exec(sentence);
        const segmentStart = previousDelimiter >= 0 ? previousDelimiter + 1
          : itemStart ? itemStart.index + itemStart[0].length : 0;
        const segmentEnd = nextDelimiter >= 0 ? nextDelimiter : sentence.length;
        const percentBps = minorUnitsFromDecimal(rate[1]);
        if (!percentBps) continue;
        values.push({ basis: "percent_of_purchase", unit: "OnePay Points", percentBps, cadence: null,
          scope: cleanText(sentence.slice(segmentStart, segmentEnd).replace(/^\s*(?:and\s+)?\([ivx]+\)\s*/i, ""), 500) });
      }
    }
  }
  return values.filter((value, index, all) => all.findIndex((candidate) => JSON.stringify(candidate) === JSON.stringify(value)) === index);
}

function curatedRewardTierCandidates(rows, productId, sourceUrl) {
  const section = CURATED_REWARD_TIER_SOURCE_SECTIONS[productId];
  if (!section || sourceUrl !== section.sourceUrl) return [];
  const candidates = [];
  let inSection = false;
  let pending = null;
  if (section.splitHeadings) {
    let category = null;
    let detail = [];
    const appendCurrent = () => {
      if (!pending || !category || detail.length === 0) return;
      const scope = cleanText(`${pending.multiplier}x ${pending.unit} ${category}. ${detail.join(" ")}`, 500);
      const cap = /\bup to\s+\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)\s*(k)?\s+in purchases?\s+per calendar year\b/i.exec(scope);
      const capBaseMinor = cap ? minorUnitsFromDecimal(cap[1]) : null;
      const capSpendMinor = capBaseMinor ? BigInt(capBaseMinor) * (cap[2] ? 1000n : 1n) : null;
      const capSpend = capSpendMinor !== null && capSpendMinor <= BigInt(Number.MAX_SAFE_INTEGER)
        ? capSpendMinor.toString() : null;
      candidates.push({ basis: "issuer_multiplier", multiplier: pending.multiplier, unit: pending.unit, scope,
        ...(capSpend ? { capSpendMinor: capSpend, capSpendCadence: "calendar_annual" } : {}) });
    };
    for (const row of rows) {
      const text = cleanText(row.text, 500);
      if (row.heading && section.begin.test(text)) { inSection = true; continue; }
      if (!inSection) continue;
      if (row.heading && section.end.test(text)) { appendCurrent(); break; }
      const tier = /^(\d{1,3}(?:\.\d{1,2})?)\s*x\s+(?:membership rewards\s*)?points?$/i.exec(text);
      if (row.heading && tier) {
        appendCurrent();
        pending = { multiplier: tier[1], unit: "points" };
        category = null;
        detail = [];
        continue;
      }
      if (!pending) continue;
      if (row.heading && /^(?:at|on)\s+.{3,120}$/i.test(text)) {
        category = text;
        continue;
      }
      if (category && !row.heading) detail.push(text);
    }
    appendCurrent();
    // The issuer repeats its base earning rule in a separate program panel.
    // Attach it only from the exact Gold card page and exact sentence.
    for (const row of rows) {
      const sentence = cleanText(row.text, 500);
      const base = /^earn\s+(\d{1,3}(?:\.\d{1,2})?)\s*x\s+membership rewards\s*[®™]?\s+points?\s+on\s+all other eligible purchases\.?\s*[†‡*]*$/i.exec(sentence);
      if (!base) continue;
      candidates.push({ basis: "issuer_multiplier", multiplier: base[1], unit: "points", scope: sentence });
    }
    // The current Gold product page repeats the capped restaurant and grocery
    // tiers in its benefit details and states their post-cap 1X rate there.
    // Bind only the exact detail clause to the immediately preceding category
    // label and an already extracted cap; never infer a post-cap rate from the
    // separate, uncapped base-rate sentence.
    for (let index = 0; index < rows.length; index += 1) {
      const detail = cleanText(rows[index].text, 500);
      const postCap = /^per dollar spent on up to \$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)\s+in purchases per calendar year, then\s+(\d{1,3}(?:\.\d{1,2})?)x\s+(?:membership rewards\s*)?points?(?:\s+for the rest of the year)?\.?\s*[†‡*]*$/i.exec(detail);
      if (!postCap) continue;
      let category = null;
      let headlineMultiplier = null;
      for (let previous = index - 1; previous >= Math.max(0, index - 5); previous -= 1) {
        const label = cleanText(rows[previous].text, 500);
        const categoryLabel = /^(\d{1,3}(?:\.\d{1,2})?)x\s+points?\s+at\s+(restaurants worldwide|u\.?s\.? supermarkets)$/i.exec(label);
        if (!categoryLabel) continue;
        headlineMultiplier = categoryLabel[1];
        category = /restaurants worldwide/i.test(categoryLabel[2]) ? "restaurant" : "supermarket";
        break;
      }
      if (!category) continue;
      const capBaseMinor = minorUnitsFromDecimal(postCap[1]);
      const capSpendMinor = capBaseMinor ? BigInt(capBaseMinor) : null;
      const capSpend = capSpendMinor !== null && capSpendMinor <= BigInt(Number.MAX_SAFE_INTEGER)
        ? capSpendMinor.toString() : null;
      const candidate = candidates.find((rate) => rate.multiplier === headlineMultiplier &&
        rate.capSpendMinor === capSpend && rate.capSpendCadence === "calendar_annual" &&
        (category === "restaurant" ? /restaurants/i.test(rate.scope) : /supermarkets|grocer/i.test(rate.scope)));
      if (!candidate) continue;
      candidate.appliesAboveSpendMinor = capSpend;
      candidate.appliesAboveSpendCadence = "calendar_annual";
      candidate.aboveCapMultiplier = postCap[2];
      candidate.scope = cleanText(`${candidate.scope} ${detail}`, 500);
    }
    return candidates.filter((value, index, all) => all.findIndex((candidate) => JSON.stringify(candidate) === JSON.stringify(value)) === index);
  }
  for (const row of rows) {
    const text = cleanText(row.text, 500);
    if (section.begin.test(text)) { inSection = true; pending = null; continue; }
    if (!inSection) continue;
    if (section.end.test(text)) break;
    const inlineTier = /^(\d{1,3}(?:\.\d{1,2})?)\s*x\s+(points?|miles?)\s+(?:on|for)\s+(.{5,430})$/i.exec(text);
    if (inlineTier) {
      candidates.push({ basis: "issuer_multiplier", multiplier: inlineTier[1], unit: cleanText(inlineTier[2], 40),
        scope: cleanText(`${inlineTier[1]}x ${inlineTier[2]} on ${inlineTier[3]}`, 500) });
      pending = null;
      continue;
    }
    const tierLabel = /^(\d{1,3}(?:\.\d{1,2})?)\s*x\s+(points?|miles?)$/i.exec(text);
    if (tierLabel) { pending = { multiplier: tierLabel[1], unit: cleanText(tierLabel[2], 40) }; continue; }
    if (pending && /^on\s+.{5,430}$/i.test(text)) {
      candidates.push({ basis: "issuer_multiplier", multiplier: pending.multiplier, unit: pending.unit,
        scope: cleanText(`${pending.multiplier}x ${pending.unit} ${text}`, 500) });
      pending = null;
    } else if (pending && row.heading) pending = null;
  }
  return candidates.filter((value, index, all) => all.findIndex((candidate) => JSON.stringify(candidate) === JSON.stringify(value)) === index);
}

function relativeRewardPromotionCandidates(rows, sourceUrl, contentSha256, capturedAt) {
  const sentences = [...new Set(rows.flatMap((row) => splitSourceSentences(row.text)
    .map((sentence) => cleanText(sentence, 500)).filter(Boolean)))];
  const matches = sentences.flatMap((sentence) => {
    const match = /\b(?:earn|earning)\s+(?:an\s+)?additional\s+(\d{1,3}(?:\.\d{1,2})?)%\s+bonus\s+on\s+([^.;]{1,150}\b(?:points?|miles?|rewards?)\b)/i.exec(sentence);
    if (!match) return [];
    const percentBps = minorUnitsFromDecimal(match[1]);
    const unit = /\b(Atmos\s+Rewards\s+points|OnePay\s+Points|Bilt\s+Points|Asia\s+Miles|Status\s+Points|Verizon\s+Dollars|Reward\s+Dollars|points?|miles?|rewards?)\b/i.exec(match[2])?.[1];
    return percentBps && unit ? [{ sentence, percentBps, unit: cleanText(unit, 60) }] : [];
  });
  const uniqueMatches = matches.filter((item, index) => matches.findIndex((candidate) =>
    candidate.percentBps === item.percentBps && candidate.unit.toLocaleLowerCase("en-US") === item.unit.toLocaleLowerCase("en-US")) === index);
  if (uniqueMatches.length !== 1) return { candidates: [], contextSentences: [] };

  const { sentence: scope, percentBps, unit } = uniqueMatches[0];
  const contextSentences = sentences.filter((item) =>
    /\b(?:this offer|this promotion|for this promotion|promotional period|maximum of\s+[\d,]+\s+(?:bonus\s+)?(?:points?|miles?)|Hawaii residents|address as of|address associated with|net purchases|credits?,? returns? and adjustments|points? will appear|points? (?:will be|are) posted)\b/i.test(item));
  if (!contextSentences.some((item) => /\b(?:this offer is for|promotional period starts|for this promotion|maximum of\s+[\d,]+\s+(?:bonus\s+)?(?:points?|miles?))\b/i.test(item))) {
    return { candidates: [], contextSentences: [] };
  }

  const capCandidates = contextSentences.flatMap((item) => {
    const match = /\bmaximum(?:\s+of)?\s+([\d,]{1,15})\s+(?:bonus\s+)?(points?|miles?)\b/i.exec(item);
    return match ? [{ units: match[1].replaceAll(",", ""), unit: cleanText(match[2], 40).toLocaleLowerCase("en-US"), sentence: item }] : [];
  }).filter((item, index, all) => all.findIndex((candidate) => candidate.units === item.units && candidate.unit === item.unit) === index);
  const cap = capCandidates.length === 1 ? capCandidates[0] : null;
  const periodSentences = contextSentences.filter((item) => /\b(?:promotional period|ends?\s+(?:with|on)|through|until)\b/i.test(item));
  const endDate = effectiveDateField(periodSentences, "to", sourceUrl, contentSha256, capturedAt);
  const startSentence = contextSentences.find((item) => /\bpromotional period starts with\b/i.test(item)) ?? null;
  let effectiveFromPeriod = { state: "unknown", precision: null, period: null, qualifier: null, sourceClause: null };
  if (startSentence) {
    const startMatch = /\bpromotional period starts with\s+([\s\S]*?)(?:\s+and\s+ends?\b|[.!?]|$)/i.exec(startSentence);
    const qualifier = cleanText(startMatch?.[1] ?? "", 180) || null;
    const statement = /\b(?:your|the)\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(20\d{2})\s+statement\b/i.exec(qualifier ?? "");
    const monthIndex = statement ? ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]
      .indexOf(statement[1].toLocaleLowerCase("en-US")) + 1 : 0;
    effectiveFromPeriod = {
      state: qualifier ? "observed_unconfirmed" : "unknown",
      precision: statement ? "statement_cycle" : null,
      period: statement ? `${statement[2]}-${String(monthIndex).padStart(2, "0")}` : null,
      qualifier,
      sourceClause: startSentence,
    };
  }
  const eligibility = contextSentences.filter((item) => /\b(?:this offer is for|Hawaii residents|address as of|address associated with|account is closed|open, active and in good standing)\b/i.test(item));
  const refundTreatment = contextSentences.find((item) => /\b(?:net purchases|credits?,? returns? and adjustments)\b/i.test(item)) ?? null;
  const fulfillment = contextSentences.find((item) => /\bpoints?(?:\s+earned\s+from\s+this\s+promotion)?\s+(?:will appear|will be posted|are posted)\b/i.test(item)) ?? null;
  const toValue = endDate.state === "observed_unconfirmed" && typeof endDate.value === "string" ? endDate.value : null;
  return {
    candidates: [{
      basis: "percentage_of_base_earnings",
      bonusRateBps: percentBps,
      unit,
      capUnits: cap?.units ?? null,
      capUnit: cap?.unit ?? null,
      effectiveFrom: null,
      effectiveFromPeriod,
      effectiveTo: toValue,
      eligibility,
      refundTreatment,
      fulfillment,
      scope,
    }],
    contextSentences,
  };
}

function majorDecimalFromText(value) {
  if (typeof value !== "string") return null;
  const match = /^(\d{1,12}(?:,\d{3})*)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const whole = match[1].replaceAll(",", "");
  const minor = BigInt(whole) * 100n + BigInt((match[2] ?? "").padEnd(2, "0"));
  if (minor <= 0n || minor > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return `${whole}.${(match[2] ?? "").padEnd(2, "0")}`;
}

function countValue(value) {
  if (/^\d{1,3}$/.test(value)) return Number(value);
  const words = new Map([["one", 1], ["two", 2], ["three", 3], ["four", 4], ["five", 5], ["six", 6],
    ["seven", 7], ["eight", 8], ["nine", 9], ["ten", 10], ["eleven", 11], ["twelve", 12]]);
  return words.get(value.toLocaleLowerCase("en-US")) ?? null;
}

function acquisitionWelcomeOfferCandidates(rows, sourceUrl, contentSha256, capturedAt) {
  const segments = [];
  let heading = "";
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const text = cleanText(row.text, 1800);
    if (!text) continue;
    if (row.heading) {
      heading = text;
      if (/^new cardmember offer$/i.test(text)) {
        const offerLines = [];
        let next = index + 1;
        while (next < rows.length && !rows[next].heading) {
          offerLines.push(cleanText(rows[next].text, 700));
          next += 1;
        }
        const joinedOffer = cleanText(offerLines.filter(Boolean).join(" "), 700);
        if (joinedOffer) segments.push({ heading, sentence: joinedOffer });
        index = next - 1;
      }
      continue;
    }
    for (const sentence of splitSourceSentences(text).map((value) => cleanText(value, 700)).filter(Boolean)) {
      segments.push({ heading, sentence });
    }
  }
  const candidates = [];
  const cashReward = /\b(?:earn|receive|get|enjoy|qualify\s+for)\s+(?:a\s+)?\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)\s+(cash\s*back|cashback|statement\s+credit|cash\s+bonus)\b/i;
  const unitReward = /\b(?:earn|receive|get|enjoy|qualify\s+for)\s+((?:\d{1,3}(?:,\d{3})+|\d{1,12}))\s+(?:(bonus)\s+)?(membership\s+rewards\s+points|hilton\s+honors\s+points|marriott\s+bonvoy\s+points|aadvantage\s+miles|lifemiles|points?|miles?)\b/i;
  const certificateReward = /\b(?:earn|receive|get|enjoy|qualify\s+for)\s+(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(free\s+nights?)\b/i;
  const spendPatterns = [
    /\bspend(?:ing)?\s+(?:at\s+least\s+)?(?:a\s+total\s+of\s+)?\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)/i,
    /\b(?:purchases?|charges?)\s+(?:total(?:ing)?|of|worth)\s+\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)/i,
    /\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)\s+(?:in|on)\s+(?:eligible\s+)?(?:net\s+)?purchases?\b/i,
    /\btransactions?\s+total(?:ing)?\s+(?:at\s+least\s+)?\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)/i,
  ];
  const duration = /\b(?:within|in|over|during|for)\s+(?:the\s+|your\s+)?(?:(?:first|initial)\s+)?(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:calendar\s+)?(days?|months?)\b/i;
  for (const { heading: headingText, sentence } of segments) {
    const welcomeContext = /\b(?:welcome|sign[ -]?up|new\s+cardmember|new\s+member|acquisition)\s+(?:cardmember\s+)?(?:offer|bonus|reward|points?|miles?)\b/i.test(`${headingText} ${sentence}`);
    const cash = cashReward.exec(sentence);
    const unit = unitReward.exec(sentence);
    const certificate = certificateReward.exec(sentence);
    if (!cash && !unit && !certificate) continue;

    const spendValues = spendPatterns.map((pattern) => pattern.exec(sentence)?.[1]).filter(Boolean)
      .map(majorDecimalFromText).filter(Boolean);
    const distinctSpendValues = [...new Set(spendValues)];
    const spendMajor = distinctSpendValues.length === 1 ? distinctSpendValues[0] : null;
    const durationMatch = duration.exec(sentence);
    const durationValue = durationMatch ? countValue(durationMatch[1]) : null;
    const durationUnit = durationMatch?.[2]?.toLocaleLowerCase("en-US") ?? null;
    const newAccountOfferShape = spendMajor !== null && durationValue !== null &&
      /\b(?:account opening|account open date|card membership)\b/i.test(sentence);
    if (!welcomeContext && !newAccountOfferShape) continue;
    let rewardKind = null;
    let rewardUnitLabel = null;
    let rewardValue = null;
    if (cash) {
      rewardKind = "cash";
      rewardUnitLabel = cleanText(cash[2], 60).toLocaleLowerCase("en-US");
      rewardValue = majorDecimalFromText(cash[1]);
    } else if (unit) {
      const units = BigInt(unit[1].replaceAll(",", ""));
      if (units > 0n && units <= BigInt(Number.MAX_SAFE_INTEGER)) {
        rewardUnitLabel = cleanText(`${unit[2] ? `${unit[2]} ` : ""}${unit[3]}`, 60);
        rewardKind = /\bmiles?\b/i.test(rewardUnitLabel) || /lifemiles/i.test(rewardUnitLabel) ? "miles" : "points";
        rewardValue = units.toString();
      }
    } else if (certificate) {
      const count = countValue(certificate[1]);
      if (count !== null && count > 0) {
        rewardKind = "certificate";
        rewardUnitLabel = cleanText(certificate[2], 60);
        rewardValue = String(count);
      }
    }
    if (!rewardKind || !rewardUnitLabel || !rewardValue) continue;

    const end = effectiveDateField([sentence], "to", sourceUrl, contentSha256, capturedAt);
    const start = effectiveDateField([sentence], "from", sourceUrl, contentSha256, capturedAt);
    const value = {
      basis: "issuer_welcome_offer_candidate",
      rewardKind,
      rewardUnitLabel,
      rewardValue,
      currency: "USD",
      minimumSpend: spendMajor,
      windowMonths: durationUnit?.startsWith("month") ? durationValue : null,
      windowDays: durationUnit?.startsWith("day") ? durationValue : null,
      startsOn: start.state === "observed_unconfirmed" ? start.value : null,
      endsOn: end.state === "observed_unconfirmed" ? end.value : null,
      effectiveDateState: start.state === "observed_unconfirmed" || end.state === "observed_unconfirmed" ? "observed_unconfirmed" : "unknown",
      applicability: { state: "unknown", reason: "A public product offer does not establish the offer presented to or accepted by this account." },
      eligibility: /\b(?:eligible|cardmember|cardholder|account|purchases?|spend)\b/i.test(sentence) ? [sentence] : [],
      exclusions: /\b(?:not eligible|excluded|excluding|does not qualify|do not qualify|may not qualify|ineligible)\b/i.test(sentence) ? [sentence] : [],
      scope: cleanText(`${headingText ? `${headingText}: ` : ""}${sentence}`, 500),
      evidence: [evidenceRef(sourceUrl, contentSha256, capturedAt, sentence)],
    };
    if (!candidates.some((candidate) => JSON.stringify(candidate) === JSON.stringify(value))) candidates.push(value);
  }

  // Multiple product offers on one public page are often alternate card
  // variants. Curated product routes are section-scoped above; other pages
  // fail closed until there is only one distinguishable offer.
  const variants = new Set(candidates.map((candidate) => JSON.stringify([
    candidate.rewardKind, candidate.rewardUnitLabel, candidate.rewardValue, candidate.minimumSpend,
    candidate.windowMonths, candidate.windowDays, candidate.startsOn, candidate.endsOn,
  ])));
  if (variants.size > 1) return [];
  return candidates;
}

function cardRewardProgramIntelligence(sourceText, lines, sourceUrl, contentSha256, capturedAt, rewards, productId) {
  const amexMrTable = sourceUrl === AMEX_MEMBERSHIP_REWARDS_TERMS_URL
    ? amexMrConsumerCardData(sourceText, productId) : null;
  if (sourceUrl === AMEX_MEMBERSHIP_REWARDS_TERMS_URL && (!amexMrTable || lines.length === 0)) return null;
  if (!rewards || typeof rewards !== "object" || !Array.isArray(rewards.categories)) return null;
  const allRows = lines.map((line) => ({
    heading: line.startsWith("\uE000"),
    headingLevel: line.startsWith("\uE000") ? Number(line[1]) : 6,
    text: cleanText(line.replace(/^\uE000[1-6]/, ""), 1800),
  }));
  const variantScope = CURATED_PRODUCT_VARIANT_SOURCE_SCOPES[productId];
  let rows = allRows;
  if (variantScope && !variantScope.tableProduct && sourceUrl === variantScope.sourceUrl) {
    let inProductSection = false;
    rows = [];
    for (const row of allRows) {
      if (variantScope.begin.test(row.text)) { inProductSection = true; continue; }
      if (variantScope.end.test(row.text)) { inProductSection = false; continue; }
      if (inProductSection) rows.push(row);
    }
  }
  if (productId === "us-synchrony-mylowes-pro-rewards-amex" && sourceUrl === MYLOWES_PRO_SYNCHRONY_TERMS_URL) {
    // Synchrony concatenates several Lowe's card agreements. Start reward
    // analysis at the product's automatic-enrollment clause so the preceding
    // APR and payment terms cannot contaminate this card's reward evidence.
    const start = rows.findIndex((row) => /new card accounts will be automatically enrolled into the mylowe.?s pro rewards program/i.test(row.text));
    if (start >= 0) rows = rows.slice(start);
  }
  const earningHeading = /\b(?:earning|earn|how to earn|earnings?)\b.{0,60}\b(?:points?|miles?|rewards?|cash back|cashback)\b|\b(?:rewards?|points?|miles?)\s+(?:program|earning|earnings?)\b/i;
  const begins = rows.flatMap((row, index) => row.heading && (earningHeading.test(row.text) ||
    (productId === "us-bank-of-america-premium-rewards" && /^\d+(?:\.\d+)?\s+points?$/i.test(row.text))) ? [index] : []);
  const sectionRows = [];
  for (const start of begins) {
    const headingLevel = rows[start].headingLevel;
    let end = rows.length;
    for (let index = start + 1; index < rows.length; index += 1) {
      if (rows[index].heading && rows[index].headingLevel <= headingLevel) { end = index; break; }
    }
    sectionRows.push(...rows.slice(start + 1, end).map((row) => row.text));
  }
  let sourceRows = sectionRows.length > 0 ? sectionRows : rows.map((row) => row.text);
  if (productId === "us-bank-of-america-premium-rewards" && sourceUrl === BOFA_PREMIUM_REWARDS_DISCLOSURE_URL) {
    const begin = rows.findIndex((row) => row.heading && /^premium rewards program information$/i.test(row.text));
    const end = begin < 0 ? -1 : rows.findIndex((row, index) => index > begin && row.heading &&
      /^airline incidental statement credit$/i.test(row.text));
    if (begin >= 0 && end > begin) sourceRows = rows.slice(begin + 1, end).map((row) => row.text);
  }
  const sentences = [...new Set(sourceRows.flatMap((row) => splitSourceSentences(row).map((item) => cleanText(item, 500))).filter(Boolean))];
  const promotions = relativeRewardPromotionCandidates(rows, sourceUrl, contentSha256, capturedAt);
  const promotionContext = promotions.contextSentences;
  const programSentences = [...new Set([...sentences, ...promotionContext])];
  const hasCashMagnetRewardDollarContext = productId === "us-amex-cash-magnet" &&
    sourceUrl === AMEX_CASH_MAGNET_Q3_TERMS_URL &&
    /\bamerican express cash magnet\b/i.test(sourceText) &&
    /\bhow your reward program works\b/i.test(sourceText) &&
    /\breward dollars\b/i.test(sourceText);
  const hasCashMagnetBillingCycleRateContext = hasCashMagnetRewardDollarContext &&
    /\bbased on a percentage of the dollar amount of your eligible purchases during each billing period\b[\s\S]{0,180}\byou will earn a reward of\s+1\.5 percent on your eligible purchases\b/i.test(sourceText.replace(/\s+/g, " "));
  const sourceRewardRates = (sentence) => {
    if (productId === "us-synchrony-mylowes-pro-rewards-amex" && sourceUrl === MYLOWES_PRO_SYNCHRONY_TERMS_URL &&
        /^any foreign mcc will earn one point for every 1 u\.?s\.? dollar spent regardless of the category\.?$/i.test(sentence)) {
      // This clause confirms the base rate for a subset of transactions; it
      // does not define a third earning tier alongside the all-other-purchase
      // rate. Preserve it in merchant constraints without double-counting it.
      return [];
    }
    const standard = rewardRateCandidates([sentence], sourceUrl, productId);
    if (standard.length || !hasCashMagnetRewardDollarContext) return standard;
    // This official agreement writes the Cash Magnet rate as "a reward of
    // 1.5 percent" under its Reward Dollars heading. Keep this narrow to the
    // exact issuer document/product pair; do not infer cash back from a bare
    // percentage on other products.
    const match = /\breward of\s+(\d{1,3}(?:\.\d{1,2})?)\s+percent\s+(?:on|for)\s+(?:your\s+)?eligible purchases\b/i.exec(sentence);
    if (!match) return [];
    const percentBps = minorUnitsFromDecimal(match[1]);
    return percentBps ? [{ basis: "percent_of_purchase", unit: "Reward Dollars", percentBps,
      cadence: hasCashMagnetBillingCycleRateContext ? "billing_cycle" : null, scope: cleanText(sentence, 500) }] : [];
  };
  const isExcludedOrIllustrativeRate = (sentence) =>
    /^\s*(?:for example|e\.g\.)\b/i.test(sentence) ||
    /\b(?:for this promotion|during (?:the )?promotional period|additional\s+\d+(?:\.\d+)?%\s+bonus)\b/i.test(sentence) ||
    /\b(?:do not|does not|did not|will not|cannot|may not)\s+(?:qualify to\s+)?(?:earn|receive|be awarded)\b/i.test(sentence) ||
    /\b(?:points?|miles?|rewards?)\b.{0,80}\b(?:are not awarded|will not be awarded|are not earned)\b/i.test(sentence) ||
    /\b(?:welcome|sign[ -]?up|new account|introductory|acquisition)\s+(?:offer|bonus|reward|points?)\b/i.test(sentence);
  const earningSentenceRecords = sourceRows.flatMap((block, sourceBlockIndex) => splitSourceSentences(block)
    .map((item) => cleanText(item, 500))
    .filter((sentence) => sentence && !isExcludedOrIllustrativeRate(sentence) && sourceRewardRates(sentence).length > 0)
    .map((sentence) => ({ sentence, sourceBlockIndex, rates: sourceRewardRates(sentence) })));
  const earningSentences = [...new Set(earningSentenceRecords.map(({ sentence }) => sentence))];
  const rateRecords = [
    ...earningSentenceRecords.flatMap(({ sourceBlockIndex, rates: sentenceRates }) =>
      sentenceRates.map((rate) => ({ ...rate, sourceBlockIndex }))),
    ...curatedRewardTierCandidates(allRows, productId, sourceUrl).map((rate) => ({ ...rate, sourceBlockIndex: -1 })),
  ];
  const ratesWithEffectiveDates = [];
  for (const rate of rateRecords) {
    const previous = ratesWithEffectiveDates.at(-1);
    if (rate.appliesAboveSpendMinor && previous && previous.sourceBlockIndex === rate.sourceBlockIndex &&
        previous.capSpendMinor === rate.appliesAboveSpendMinor && previous.capSpendCadence === rate.cadence &&
        previous.spendCurrency === rate.spendCurrency) {
      previous.appliesAboveSpendMinor = rate.appliesAboveSpendMinor;
      previous.aboveCapRewardUnits = rate.aboveCapRewardUnits;
      previous.aboveCapSpendMinor = rate.aboveCapSpendMinor;
      previous.scope = cleanText(`${previous.scope} Over-cap clause: ${rate.scope}`, 500);
      continue;
    }
    const from = effectiveDateField([rate.scope], "from", sourceUrl, contentSha256, capturedAt);
    const to = effectiveDateField([rate.scope], "to", sourceUrl, contentSha256, capturedAt);
    ratesWithEffectiveDates.push({ ...rate,
      sourceBlockIndex: rate.sourceBlockIndex,
      effectiveFrom: from.state === "observed_unconfirmed" ? from.value : null,
      effectiveTo: to.state === "observed_unconfirmed" ? to.value : null,
    });
  }
  for (const rate of ratesWithEffectiveDates) delete rate.sourceBlockIndex;
  const rates = structuredArrayField(ratesWithEffectiveDates, sourceUrl, contentSha256, capturedAt, "card reward rate");
  const eligibilityClauses = sentenceCandidates(programSentences, /\b(?:account must be open|account must remain open|account remains open|open with active charging privileges|in good standing|participation.{0,80}restricted to|cardmember.{0,80}eligible|eligible net purchases|purchases? minus credits? and returns?|Hawaii residents|address as of|organization.{0,100}(?:eligible|not eligible)|card must be saved to|myLowe.?s pro rewards account)\b/i);
  if (productId === "us-amex-everyday-preferred" && sourceUrl === AMEX_MEMBERSHIP_REWARDS_TERMS_URL) {
    for (const sentence of programSentences) {
      if (/\b(?:make|complete)\s+\d{1,3}\s+or\s+more\s+(?:separate\s+)?purchases?\b.{0,120}\bbilling period\b/i.test(sentence) &&
          !eligibilityClauses.includes(sentence)) eligibilityClauses.push(sentence);
    }
  }
  // Repeated reward-rate clauses can fill the bounded evidence field before
  // the issuer's account-standing rule. Keep explicit account, membership,
  // and residence conditions ahead of broad “eligible net purchases” text.
  const accountEligibilityPriority = /\b(?:account must be open|account must remain open|account remains open|in good standing|participation.{0,80}restricted to|eligible cardmembers?)\b/i;
  eligibilityClauses.sort((left, right) => Number(accountEligibilityPriority.test(right)) - Number(accountEligibilityPriority.test(left)));
  const eligibility = evidenceField(eligibilityClauses, sourceUrl, contentSha256, capturedAt);
  const exclusions = evidenceField(sentenceCandidates(programSentences, /\b(?:will not be awarded|will not earn|do not earn|does not earn|not eligible to earn|excluded from earning|points? are not awarded|eligible purchases? do not include|not eligible to earn points)\b/i),
    sourceUrl, contentSha256, capturedAt);
  const merchantConstraints = evidenceField(sentenceCandidates(programSentences,
    /\b(?:merchant category code|special retailers|foreign mcc|merchant.?s mcc|merchant code|third-party payment account|third-party delivery|merchant must|purchases at (?:lowe.?s|restaurants|office supply|wireless))\b/i),
    sourceUrl, contentSha256, capturedAt);
  const refundTreatment = evidenceField(sentenceCandidates(programSentences,
    /\b(?:net\s+(?:eligible\s+)?purchases?|purchases?)\b.{0,120}\b(?:minus|less|net of|subtract(?:ed)?)\b.{0,100}\b(?:credits?|returns?|refunds?|adjustments?)\b|\b(?:credits?|returns?|refunds?|adjustments?)(?:\s*(?:,|and|or)\s*(?:credits?|returns?|refunds?|adjustments?)){0,3}\b.{0,120}\b(?:are|will be|were|may be)?\s*(?:deducted|subtracted|excluded|reduced)\b.{0,80}\b(?:from\s+)?(?:purchases?|net\s+purchases?|points?|miles?|rewards?|earnings?)\b|\b(?:credits?|returns?|refunds?|adjustments?)\b.{0,100}\b(?:reduce|reduces|reduced|reverse|reverses|reversed|deduct|deducted|subtract|subtracted|adjust|adjusted)\b.{0,100}\b(?:points?|miles?|rewards?|earnings?)\b|\b(?:points?|miles?|rewards?|earnings?)\b.{0,100}\b(?:reversed|reduced|deducted|adjusted|removed)\b.{0,80}\b(?:returns?|refunds?|credits?|adjustments?|purchases?)\b/i),
    sourceUrl, contentSha256, capturedAt);
  const expiration = evidenceField(sentenceCandidates(programSentences,
    /\b(?:points?|miles?|rewards?)\b.{0,100}\b(?:do not expire|never expire|will not expire|expire|expiration|forfeit(?:ed|ure)?|lose all)\b|\b(?:points?|miles?|rewards?)\b.{0,100}\b(?:will be )?lost\b.{0,60}\b(?:when|upon)\b.{0,50}\b(?:account|card account)\b.{0,40}\bclos(?:ed|ure)\b/i),
    sourceUrl, contentSha256, capturedAt);
  const stacking = evidenceField(sentenceCandidates(programSentences, /\b(?:hierarchy|only be awarded for one|not awarded for both|cannot be combined|will not receive both|in combination with)\b/i),
    sourceUrl, contentSha256, capturedAt);
  const effectiveFrom = effectiveDateField(earningSentences, "from", sourceUrl, contentSha256, capturedAt);
  const effectiveTo = effectiveDateField(earningSentences, "to", sourceUrl, contentSha256, capturedAt);
  const lowesProgramLinkSentence = productId === "us-synchrony-mylowes-pro-rewards-amex" && sourceUrl === MYLOWES_PRO_SYNCHRONY_TERMS_URL
    ? programSentences.find((sentence) => /your card must be saved to your mylowe.?s pro rewards account/i.test(sentence)) ?? null
    : null;
  const lowesAutomaticEnrollmentSentence = lowesProgramLinkSentence
    ? programSentences.find((sentence) => /new card accounts will be automatically enrolled into the mylowe.?s pro rewards program/i.test(sentence)) ?? null
    : null;
  const enrollmentRequirement = lowesAutomaticEnrollmentSentence && lowesProgramLinkSentence
    ? { state: "observed_unconfirmed", value: "program_account_and_card_link_required",
      candidates: ["program_account_and_card_link_required"],
      evidence: [lowesAutomaticEnrollmentSentence, lowesProgramLinkSentence].map((quote) =>
        ({ value: "program_account_and_card_link_required", ...evidenceRef(sourceUrl, contentSha256, capturedAt, quote) })),
      reason: "New card accounts are automatically enrolled, but the official terms require an eligible organization and the card to be saved to its MyLowe’s PRO Rewards Account." }
    : amexMrTable?.automaticEnrollment === true
    ? { state: "observed_unconfirmed", value: "not_required", candidates: ["not_required"],
      evidence: [{ value: "not_required", ...evidenceRef(sourceUrl, contentSha256, capturedAt, amexMrTable.enrollmentQuote) }],
      reason: "The exact product row is marked automatically enrolled in Membership Rewards; this does not confirm a held account's enrollment." }
    : { state: "unknown", value: null, candidates: [], evidence: [],
      reason: "No product-scoped automatic enrollment row was found in the official source." };
  return {
    state: rates.state === "unknown" ? "no_source_rate_match" : "source_candidates_unconfirmed",
    sourceAsOf: null,
    sourceEffectiveFrom: null,
    terms: { enrollmentRequirement, rewardRate: rates,
      acquisitionOffers: structuredArrayField(acquisitionWelcomeOfferCandidates(rows, sourceUrl, contentSha256, capturedAt), sourceUrl, contentSha256, capturedAt, "issuer welcome offer"),
      rewardPromotions: structuredArrayField(promotions.candidates, sourceUrl, contentSha256, capturedAt, "effective reward promotion"),
      eligibility, exclusions, merchantConstraints, refundTreatment, expiration, stacking, effectiveFrom, effectiveTo },
    applicability: { state: "unknown", value: null, reason: "Official product text cannot establish the held account's personalized terms or household eligibility." },
    currentness: "unknown_until_explicit_source_edition_or_effective_date",
    coverage: {
      status: "partial",
      matchedRateCount: Array.isArray(rates.value) ? rates.value.length : 0,
      matchedPromotionCount: promotions.candidates.length,
      catalogCategoryCount: rewards.categories.length,
      note: "Official source clauses are preserved as candidates. Undated or non-effective terms are excluded from current earning calculations.",
    },
  };
}

function rewardUnitAwardCandidates(sentences) {
  const values = [];
  const award = /\b(\d{1,12}(?:,\d{3})*)\s+(?:bonus\s+)?(Disney\s+Rewards\s+Dollars|Wyndham\s+Rewards\s+points|Bilt\s+Points|OnePay\s+Points|Asia\s+Miles|Status\s+Points|Verizon\s+Dollars|Reward\s+Dollars|points?|miles?|rewards?)\b/gi;
  for (const sentence of sentences) {
    if (!/\b(?:bonus|award(?:ed)?|earn|receive|milestone|anniversary)\b/i.test(sentence) ||
        /\b(?:per|each)\s+(?:\$|dollar)|\bfor every\s+(?:\$|dollar)|\bpoints?\s+per\s+/i.test(sentence)) continue;
    for (const match of sentence.matchAll(award)) {
      if (sentence[match.index - 1] === "$" || sentence[match.index - 1] === "%") continue;
      const rewardUnits = BigInt(match[1].replaceAll(",", ""));
      if (rewardUnits <= 0n || rewardUnits > BigInt(Number.MAX_SAFE_INTEGER)) continue;
      const cadences = cadenceCandidate(sentence);
      const value = {
        basis: "fixed_award",
        rewardUnits: rewardUnits.toString(),
        unit: cleanText(match[2], 60),
        cadence: cadences.length === 1 ? cadences[0] : null,
        scope: cleanText(sentence, 500),
      };
      if (!values.some((item) => JSON.stringify(item) === JSON.stringify(value))) values.push(value);
    }
  }
  return values;
}

function discountRateCandidates(sentences, benefit, productId, sourceUrl) {
  const values = [];
  for (const sentence of sentences) {
    for (const match of sentence.matchAll(/\b(\d{1,3}(?:\.\d{1,2})?)\s*%\s*(?:(?:-\s*)?(?:(?:or\s+more\s+)?off|discount)\b|redemption\s+discount\b|(?:fewer|less)\s+[^.;]{0,60}\b(?:points?|miles?)\b)/gi)) {
      const percentBps = minorUnitsFromDecimal(match[1]);
      if (!percentBps) continue;
      let scope = sentence;
      if (productId === "us-barclays-wyndham-rewards-earner-business" && benefit?.id === "cardmember-booking-discount") {
        const prefix = sentence.slice(0, match.index);
        const cardmemberStart = [...prefix.matchAll(/\bfor\s+cardmembers?\b/gi)].at(-1)?.index ?? -1;
        const nonCardmemberStart = [...prefix.matchAll(/\bfor\s+members?\s+who\s+are\s+not\s+cardmembers?\b/gi)].at(-1)?.index ?? -1;
        if (cardmemberStart < 0 || nonCardmemberStart > cardmemberStart) continue;
        const sectionEnd = sentence.indexOf(";", match.index);
        scope = sentence.slice(cardmemberStart, sectionEnd < 0 ? sentence.length : sectionEnd);
      }
      if (productId === "us-barclays-wyndham-rewards-earner-business" && benefit?.id === "free-night-redemption-discount") {
        const hasExactBusinessEdition = /\b(?:Wyndham Rewards\s+)?Earner Business Card\b/i.test(sentence);
        const isProductSpecificBarclaysTerms = sourceUrl === "https://www.barclaycardus.com/applycontent/TnCs.jsp?tc43114";
        if (!hasExactBusinessEdition && !isProductSpecificBarclaysTerms) continue;
      }
      const value = { basis: "percentage_discount", percentBps, scope: cleanText(scope, 500) };
      if (!values.some((candidate) => JSON.stringify(candidate) === JSON.stringify(value))) values.push(value);
    }
  }
  return values;
}

function benefitUnitCandidates(sentences) {
  const values = [];
  for (const sentence of sentences) {
    const match = /\b(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten)\s+free\s+(checked\s+bags?|baggage items?|bags?)\b/i.exec(sentence);
    if (!match) continue;
    const quantity = /^\d+$/.test(match[1]) ? match[1] : String(["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"].indexOf(match[1].toLocaleLowerCase("en-US")) + 1);
    const value = { quantity, unit: cleanText(match[2], 40).toLocaleLowerCase("en-US"), scope: cleanText(sentence, 500) };
    if (!values.some((candidate) => JSON.stringify(candidate) === JSON.stringify(value))) values.push(value);
  }
  return values;
}

function structuredArrayField(values, sourceUrl, contentSha256, capturedAt, fieldName) {
  const unique = values.filter((value, index, all) => all.findIndex((candidate) => JSON.stringify(candidate) === JSON.stringify(value)) === index);
  return unique.length === 0
    ? { state: "unknown", value: null, candidates: [], evidence: [], reason: `No exact ${fieldName} was found in the matched issuer passage.` }
    : { state: "observed_unconfirmed", value: unique, candidates: unique,
      evidence: unique.map((value) => ({ value, ...evidenceRef(sourceUrl, contentSha256, capturedAt, value.scope ?? "") })),
      reason: `Structured ${fieldName} candidate from an official passage; product applicability and personalized account terms remain unverified.` };
}

function effectiveDateField(blocks, kind, sourceUrl, contentSha256, capturedAt) {
  const predicate = kind === "from"
    ? /\b(?:effective(?:\s+(?:as\s+of|beginning|date|on|from))?|available\s+(?:beginning|starting)|introduced\s+on|starting(?:\s+on)?|begins?\s+(?:on|from)?|from(?=\s+(?:\d{1,2}\/\d{1,2}\/20\d{2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2},?\s+20\d{2})))\b/i
    : /\b(?:effective\s+through|ends?(?:\s+on)?|expires?\s+(?:on|after)|valid\s+through|available\s+through|continues\s+through|through|until)\b/i;
  const matches = [];
  for (const block of blocks) {
    for (const trigger of block.matchAll(new RegExp(predicate.source, "gi"))) {
      const tail = block.slice(trigger.index + trigger[0].length);
      const dateImmediatelyFollows = /^\s*(?:(?:on|as of)\s+)?(?:20\d{2}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2},?\s+20\d{2})/i.test(tail);
      if (!dateImmediatelyFollows) continue;
      const date = explicitDate(tail);
      // A dated eligibility threshold followed by a longer relative duration
      // is not an absolute expiry for the benefit instance.
      const relativeDurationExtendsDate = kind === "to" &&
        /\bor\s+for\s+\d+\s+months?\b.{0,80}\bwhichever\s+is\s+longer\b/i.test(tail);
      // A date attached to a narrow enrollment, merchant, or eligibility
      // condition does not date every field on the benefit. Keep the full
      // clause in sourceClauses for review, but do not promote it to the
      // benefit-wide effective range used by field reconciliation.
      const ruleScopedFrom = kind === "from" &&
        /\b(?:requires?|must|need to|minimum|eligible|eligibility|only|excludes?|excluded|not eligible|not available|does not apply|subject to|limited to)\b/i.test(tail);
      if (date && !ruleScopedFrom && !relativeDurationExtendsDate) { matches.push({ date, quote: block }); break; }
    }
  }
  return valueField(matches.map((item) => item.date), matches.map((item) => [evidenceRef(sourceUrl, contentSha256, capturedAt, item.quote)]));
}

function enrollmentDeadlineField(blocks, sourceUrl, contentSha256, capturedAt) {
  const dates = [];
  const evidence = [];
  const datePattern = "(?:20\\d{2}-\\d{2}-\\d{2}|\\d{1,2}\\/\\d{1,2}\\/\\d{2,4}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\s+\\d{1,2},?\\s+20\\d{2})";
  const pattern = new RegExp(`\\b(?:activate(?:d|s)?|activation|enroll(?:ed|ment)?|register(?:ed|ation)?|link(?:ed|s)?)\\b[^.;]{0,120}?\\bby\\s+(${datePattern})`, "gi");
  for (const block of blocks) {
    for (const match of block.matchAll(pattern)) {
      const date = explicitDate(match[1]);
      if (!date) continue;
      dates.push(date);
      evidence.push([evidenceRef(sourceUrl, contentSha256, capturedAt, block)]);
    }
  }
  return valueField(dates, evidence);
}

function hasExplicitScheduleCue(sentence) {
  return /\b(?:up\s+to|maximum\s+(?:annual\s+)?(?:accumulation|cap|limit)(?:\s+of)?|(?:get|receive|earn|provide|provides|apply|applied|reimburse\w*|enjoy)\b.{0,80}\b(?:statement\s+)?(?:credits?|cash|discount|reimbursement))\b/i.test(sentence) ||
    /\bannual\b.{0,40}\b(?:statement\s+)?credits?\b/i.test(sentence) ||
    /\b(?:credits?|cash|discount|reimbursement)\b.{0,160}\b(?:of|per|each|monthly|quarterly|annually|anniversary)\b/i.test(sentence) ||
    /\$\s*\d[\d,.]*\s*(?:\/\s*(?:month|mo|year|yr)\b|off\b|per\s+|each\s+)/i.test(sentence);
}

function contextualAmountKind(text, benefit) {
  // Descriptive catalog copy is discovery metadata, not evidence that an
  // unrelated amount on an issuer page is a credit or insurance limit.
  const explicit = amountKind(text);
  if (benefit?.category === "insurance" && /\$\s*\d/.test(text) &&
      !new Set(["estimated_value", "reward_units"]).has(explicit)) return "insurance_limit";
  return explicit;
}

function explicitAmountKinds(text) {
  const value = String(text ?? "").toLocaleLowerCase("en-US");
  const kinds = [];
  if (/\b(?:insurance|coverage limit|maximum coverage|covered loss|per (?:trip|occurrence|claim)|reimbursement limit)\b/.test(value)) kinds.push("insurance_limit");
  if (/\b(?:estimated|annual|yearly|retail) value\b|\bvalue (?:of|with|up to)\b|\bin value\b|\bvalued at\b|\bworth\s+\$/.test(value)) kinds.push("estimated_value");
  if (/\buber cash\b|\b(?:cash|wallet) balance\b/.test(value)) kinds.push("closed_loop_cash");
  if (/\bproperty credits?\b|\bcredit\s+towards?\s+eligible charges?\b|\bcredit\s+toward\s+eligible charges?\b|\b(?:in-app|app) credits?\b|\b(?:promo|promotion)s?\b[^.;]{0,100}\b(?:to spend on|to save on)\b|\b(?:promo|promotion)s?\b[^.;]{0,100}\b(?:qualifying|any)\b[^.;]{0,80}\b(?:orders?|purchases?)\b|\$\s*\d[\d,.]*[^.;]{0,80}\bto spend on\s+(?:DoorDash|StubHub|viagogo|Lyft|Peloton)\b/i.test(value)) kinds.push("merchant_credit");
  if (/\b(?:statement credits?|fee credits?|application fee credits?|credits? applied to (?:your )?(?:card|account))\b/.test(value)) kinds.push("statement_credit");
  if (/\b(?:reimburse\w*|reimbursement)\b/.test(value)) kinds.push("fee_reimbursement");
  if (!kinds.includes("merchant_credit") && ((/\$\s*\d[\d,.]*\s*(?:\/\s*(?:month|mo)\b|off\b)|\b(?:monthly )?bill discount\b/.test(value)) && /\b(?:off|discount)\b/.test(value))) kinds.push("service_discount");
  if (!kinds.includes("merchant_credit") && /\$\s*\d[\d,.]*[^.;]{0,70}\b(?:discount|off)\b/i.test(value) && !kinds.includes("service_discount")) kinds.push("service_discount");
  const hasCreditKind = kinds.some((kind) => ["statement_credit", "fee_reimbursement", "merchant_credit", "service_discount", "closed_loop_cash"].includes(kind));
  if (!hasCreditKind && /\b(?:miles?|points?|reward units?)\b/.test(value)) kinds.push("reward_units");
  return [...new Set(kinds)];
}

function amountClause(sentence, matches, index) {
  const match = matches[index];
  let start = matches[index - 1] ? matches[index - 1].index + matches[index - 1][0].length : 0;
  let end = matches[index + 1]?.index ?? sentence.length;
  const separator = /[,;]|\b(?:plus|and|or)\b(?!\s+(?:more|less|fewer|greater|higher|lower)\b)/gi;
  const before = sentence.slice(start, match.index);
  const priorSeparators = [...before.matchAll(separator)];
  if (priorSeparators.length) start += priorSeparators.at(-1).index + priorSeparators.at(-1)[0].length;
  const afterStart = match.index + match[0].length;
  const after = sentence.slice(afterStart, end);
  const nextSeparator = separator.exec(after);
  if (nextSeparator) end = afterStart + nextSeparator.index;
  return cleanText(sentence.slice(start, end), 900);
}

function amountKindForMatch(sentence, matches, index, benefit) {
  const match = matches[index];
  // An MSRP ceiling is a vehicle eligibility rule, not the insurer's
  // reimbursement limit. Do not inherit the surrounding coverage wording.
  if (/\bMSRP\s+of\s*$/i.test(sentence.slice(Math.max(0, match.index - 32), match.index))) return "unknown";
  const clause = amountClause(sentence, matches, index);
  let localKinds = explicitAmountKinds(clause);
  const statementCreditReimbursement = localKinds.includes("statement_credit") && localKinds.includes("fee_reimbursement") &&
    (/\bstatement credits?\b[\s\S]{0,120}\bas (?:a )?reimbursement\b/i.test(clause) ||
      /\breimburse\w*\b[\s\S]{0,120}\bstatement credits?\b/i.test(clause));
  if (statementCreditReimbursement) localKinds = localKinds.filter((kind) => kind !== "fee_reimbursement");
  const insuranceLimitContext = benefit?.category === "insurance" && /\$\s*\d/.test(sentence) &&
    /\b(?:coverage|covered (?:traveler|person|trip|loss|expense|reason)|covered travel delay|theft|collision damage|medical (?:services|expenses?)|emergency evacuation|baggage delay|lost luggage|per (?:ticket|(?:eligible )?item|trip|occurrence|claim|incident)|non[- ]?refundable passenger fares?|prepaid non[- ]?refundable travel expenses?|store (?:won't|will not) accept|retailer (?:does not|will not|won't) accept|eligible items?|personal property)\b/i.test(sentence);
  if (insuranceLimitContext && !localKinds.some((kind) => ["estimated_value", "reward_units", "statement_credit"].includes(kind)) &&
      localKinds.every((kind) => kind === "fee_reimbursement" || kind === "insurance_limit")) return "insurance_limit";
  if (localKinds.length === 1) return localKinds[0];
  if (localKinds.length > 1) return "unknown";
  const sentenceKinds = explicitAmountKinds(sentence);
  if (sentenceKinds.length === 1) return sentenceKinds[0];
  if (benefit?.category === "insurance" && /\$\s*\d/.test(clause) &&
      !sentenceKinds.some((kind) => ["estimated_value", "reward_units"].includes(kind))) return "insurance_limit";
  return "unknown";
}

function benefitLabelMentioned(sentence, candidate, productId) {
  const title = cleanText(candidate?.title, 200);
  const normalizedSentence = sentence.toLocaleLowerCase("en-US").replace(/[®™©]/g, "")
    .replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
  const normalizedTitle = title.toLocaleLowerCase("en-US").replace(/[®™©]/g, "")
    .replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
  if (normalizedTitle && normalizedSentence.includes(normalizedTitle)) return true;
  const aliases = CURATED_BENEFIT_HEADING_ALIASES[productId]?.[candidate?.id] ?? [];
  return aliases.some((pattern) => {
    // Product-page aliases are anchored when selecting a benefit section. For
    // cross-benefit sentences, the same label may follow a conjunction, so
    // test the label body without those section-boundary anchors.
    const source = pattern.source.startsWith("^\\s*") ? pattern.source.slice(4) : pattern.source;
    return new RegExp(source, pattern.flags).test(sentence);
  });
}

function distinctBenefitLabelsMentioned(sentence, benefits, productId) {
  const referenced = benefits.filter((candidate) => benefitLabelMentioned(sentence, candidate, productId));
  const labels = [...new Set(referenced.map((candidate) => cleanText(candidate?.title, 200)
    .toLocaleLowerCase("en-US").replace(/[®™©]/g, "").replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ")))]
    .filter(Boolean);
  // Catalog entries can describe the same benefit at different levels of
  // detail (for example, “Status Points” and “Earn 10 Status Points per …”).
  // A shorter nested label is not independent evidence of a second benefit.
  return labels.filter((label) => !labels.some((other) => other !== label && other.includes(label))).length;
}

function summarizeBenefitBlocks(blocks, sourceUrl, contentSha256, capturedAt, benefit, productId, allBenefits = [benefit]) {
  const scopedByBenefitDetailsHeading = blocks.scopedByBenefitDetailsHeading === true;
  const sentences = blocks.flatMap((block) => splitSourceSentences(block).map((part) => cleanText(part, 1800)).filter(Boolean));
  // A paragraph may list terms for multiple benefits (for example, reward
  // earning exclusions for both a travel credit and a hotel credit). Keep the
  // clause as evidence, but do not use its repeated amounts to synthesize an
  // individual benefit schedule.
  const benefitSpecificSentences = sentences.filter((sentence) => {
    if (scopedByBenefitDetailsHeading) return true;
    const mentionedBenefits = allBenefits.filter((candidate) => benefitLabelMentioned(sentence, candidate, productId));
    const namesCurrentBenefit = mentionedBenefits.some((candidate) => candidate.id === benefit.id);
    const namesOnlyOtherBenefits = mentionedBenefits.some((candidate) => candidate.id !== benefit.id) && !namesCurrentBenefit;
    return !namesOnlyOtherBenefits && distinctBenefitLabelsMentioned(sentence, allBenefits, productId) < 2;
  });
  const accountAnniversaryYearDefined = benefitSpecificSentences.some(isAccountAnniversaryYearDefinition);
  const benefitCadenceCandidate = (text) => {
    const candidates = cadenceCandidate(text);
    if (!accountAnniversaryYearDefined) return candidates;
    return [...new Set(candidates.map((candidate) => candidate === "annual_unspecified" ? "anniversary" : candidate))];
  };
  const amountKindValues = [];
  const amountKindEvidence = [];
  const amountCandidateValues = [];
  const amountCandidateEvidence = [];
  for (const sentence of benefitSpecificSentences) {
    const matches = sourceAmountMatches(sentence);
    for (const [index, match] of matches.entries()) {
      const clause = amountClause(sentence, matches, index);
      const kind = amountKindForMatch(sentence, matches, index, benefit);
      const unclassifiedBenefitHeadingAmount = kind === "unknown" && benefitLabelMentioned(sentence, benefit, productId);
      if (kind !== "unknown") {
        amountKindValues.push(kind);
        amountKindEvidence.push([evidenceRef(sourceUrl, contentSha256, capturedAt, clause)]);
      }
      for (const value of amountCandidates(clause, kind, unclassifiedBenefitHeadingAmount)) {
        amountCandidateValues.push(value);
        amountCandidateEvidence.push([evidenceRef(sourceUrl, contentSha256, capturedAt, clause)]);
      }
    }
  }
  let amountKinds = componentKindField(valueField(amountKindValues, amountKindEvidence));
  const amountCandidatesField = valueField(amountCandidateValues, amountCandidateEvidence);
  const amountScheduleValues = [];
  const amountScheduleEvidence = [];
  const supportedScheduleKinds = new Set(["statement_credit", "fee_reimbursement", "closed_loop_cash", "merchant_credit", "service_discount"]);
  const scheduleParts = [];
  for (const sentence of benefitSpecificSentences) {
    const sentenceAmounts = sourceAmountMatches(sentence);
    const sentenceKinds = explicitAmountKinds(sentence);
    for (const [matchIndex, match] of sentenceAmounts.entries()) {
      if (isPurchaseThresholdAmount(sentence, match)) continue;
      const clause = amountClause(sentence, sentenceAmounts, matchIndex);
      const kind = amountKindForMatch(sentence, sentenceAmounts, matchIndex, benefit);
      if (!supportedScheduleKinds.has(kind) ||
          (!hasExplicitScheduleCue(clause) && !(sentenceKinds.length === 1 && hasExplicitScheduleCue(sentence)))) continue;
      const minor = minorUnitsFromDecimal(match[1]);
      if (!minor) continue;
      scheduleParts.push({ sentence, sentenceAmounts, match, matchIndex, clause, kind, minor });
    }
  }
  const explicitScheduleCadences = scheduleParts.flatMap((part) => benefitCadenceCandidate(part.clause));
  const distinctScheduleAmounts = new Set(scheduleParts.map((part) => part.minor));
  const sectionCadences = [...new Set(benefitSpecificSentences.filter((sentence) =>
    !/\b(?:renew\w*|expire\w*|expiration|end date|valid through|redeem by|use by)\b/i.test(sentence))
    .flatMap((sentence) => benefitCadenceCandidate(sentence)))];
  const uniqueExplicitScheduleCadences = [...new Set(explicitScheduleCadences)];
  const oneUnambiguousSectionCadence = distinctScheduleAmounts.size === 1
    ? uniqueExplicitScheduleCadences.length === 1 ? uniqueExplicitScheduleCadences[0]
      : uniqueExplicitScheduleCadences.length === 0 && sectionCadences.length === 1 ? sectionCadences[0] : null
    : null;
  for (const part of scheduleParts) {
    const { sentence, sentenceAmounts, match, matchIndex, kind, minor } = part;
    const previous = sentenceAmounts[matchIndex - 1];
    const next = sentenceAmounts[matchIndex + 1];
    const localStart = Math.max(previous ? previous.index + previous[0].length : 0, match.index - 120);
    const localEnd = Math.min(next?.index ?? sentence.length, match.index + match[0].length + 180);
    const cadencePrefix = sentence.slice(localStart, match.index);
    const separators = [...cadencePrefix.matchAll(/\b(?:plus|and|or)\b(?!\s+(?:more|less|fewer|greater|higher|lower)\b)/gi)];
    const lastSeparator = separators.at(-1);
    const amountLocalStart = lastSeparator ? localStart + lastSeparator.index + lastSeparator[0].length : localStart;
    const afterAmountCadences = benefitCadenceCandidate(sentence.slice(match.index + match[0].length, localEnd));
    let localCadences = afterAmountCadences.length === 1 ? afterAmountCadences
      : benefitCadenceCandidate(sentence.slice(amountLocalStart, localEnd));
    const scope = amountScope(sentence, match, sentenceAmounts, matchIndex);
    const unitScopedMaximum = Boolean(scope && /^(?:each|per)\b/i.test(scope) && afterAmountCadences.length === 0 && previous && !lastSeparator);
    if (unitScopedMaximum) localCadences = [];
    if (scope && /\bmaximum\b/.test(scope)) {
      const capCadences = benefitCadenceCandidate(sentence.slice(match.index + match[0].length, localEnd));
      const annualCapCadences = capCadences.filter((cadence) =>
        ["annual_unspecified", "calendar_annual", "anniversary"].includes(cadence));
      if (annualCapCadences.length === 1) localCadences = annualCapCadences;
      else if (capCadences.length === 1) localCadences = capCadences;
    }
    const assignedCadences = unitScopedMaximum ? [null]
      : localCadences.length === 1 ? localCadences
      : localCadences.length > 1 && /\band again\b/i.test(sentence.slice(amountLocalStart, localEnd))
        ? localCadences : [localCadences.length > 1 ? null : oneUnambiguousSectionCadence];
    const isAlternative = sentenceAmounts.some((candidate) => {
      if (candidate.index === match.index) return false;
      const between = candidate.index > match.index
        ? sentence.slice(match.index + match[0].length, candidate.index)
        : sentence.slice(candidate.index + candidate[0].length, match.index);
      return /\bor\b(?!\s+(?:more|less|fewer|greater|higher|lower)\b)/i.test(between) &&
        /\bor(?:\s+(?:an?|the))?\s*$/i.test(between);
    });
    const start = Math.max(0, match.index - 100);
    const end = Math.min(sentence.length, match.index + match[0].length + 180);
    const support = evidenceRef(sourceUrl, contentSha256, capturedAt, sentence.slice(start, end));
    const localEffectiveFrom = effectiveDateField([sentence], "from", sourceUrl, contentSha256, capturedAt);
    const localEffectiveTo = effectiveDateField([sentence], "to", sourceUrl, contentSha256, capturedAt);
    const effectiveRange = {
      ...(localEffectiveFrom.state === "observed_unconfirmed" ? { effectiveFrom: localEffectiveFrom.value } : {}),
      ...(localEffectiveTo.state === "observed_unconfirmed" ? { effectiveTo: localEffectiveTo.value } : {}),
    };
    for (const cadence of assignedCadences) {
      const schedule = { amountMinor: minor.toString(), currency: "USD", kind, cadence,
        ...(scope ? { scope: cleanText(scope, 140) } : {}),
        ...effectiveRange,
        ...(isAlternative ? { alternative: true } : {}) };
      const sameAnnualPeriod = (left, right) => left === right ||
        new Set([left, right]).size === 2 && new Set([left, right]).has("annual_unspecified") && new Set([left, right]).has("calendar_annual");
      const existingIndex = amountScheduleValues.findIndex((item) => item.amountMinor === schedule.amountMinor &&
        item.kind === schedule.kind && sameAnnualPeriod(item.cadence, schedule.cadence) && Boolean(item.alternative) === Boolean(schedule.alternative) &&
        item.effectiveFrom === schedule.effectiveFrom && item.effectiveTo === schedule.effectiveTo &&
        (!item.scope || !schedule.scope || item.scope === schedule.scope));
      if (existingIndex < 0) {
        amountScheduleValues.push(schedule);
        amountScheduleEvidence.push([support]);
      } else {
        const existing = amountScheduleValues[existingIndex];
        const resolvedCadence = existing.cadence === "annual_unspecified" && schedule.cadence === "calendar_annual"
          ? "calendar_annual" : existing.cadence;
        const resolvedScope = existing.scope ?? schedule.scope;
        amountScheduleValues[existingIndex] = { ...existing, cadence: resolvedCadence,
          ...(resolvedScope ? { scope: resolvedScope } : {}) };
        if (!amountScheduleEvidence[existingIndex].some((item) => item.sourceUrl === support.sourceUrl && item.quote === support.quote)) {
          amountScheduleEvidence[existingIndex].push(support);
        }
      }
    }
  }
  // Some issuer summaries place the exact allowance on the product bullet and
  // its accounting type/period in a separate, product-scoped footnote. Join
  // those facts only when the benefit has one unambiguous amount, one exact
  // source-stated type, and one exact account cadence across its scoped clauses.
  for (const heading of blocks.amountHeadingCandidates ?? []) {
    if (!supportedScheduleKinds.has(heading.kind)) continue;
    for (const amountMinor of heading.amounts ?? []) {
      const headingCadence = accountAnniversaryYearDefined && heading.cadence === "annual_unspecified"
        ? "anniversary" : heading.cadence ?? null;
      const schedule = { amountMinor, currency: "USD", kind: heading.kind, cadence: headingCadence };
      const duplicate = amountScheduleValues.some((item) => item.amountMinor === schedule.amountMinor &&
        item.kind === schedule.kind && item.cadence === schedule.cadence && !item.effectiveFrom && !item.effectiveTo);
      const lessSpecificHeadingDuplicate = schedule.cadence === null && amountScheduleValues.some((item) =>
        item.amountMinor === schedule.amountMinor && item.kind === schedule.kind &&
        (typeof item.cadence === "string" || typeof item.scope === "string") && !item.effectiveFrom && !item.effectiveTo);
      if (duplicate || lessSpecificHeadingDuplicate) continue;
      amountScheduleValues.push(schedule);
      amountScheduleEvidence.push([
        evidenceRef(sourceUrl, contentSha256, capturedAt, heading.quote),
        ...(heading.cadenceQuote ? [evidenceRef(sourceUrl, contentSha256, capturedAt, heading.cadenceQuote)] : []),
      ]);
    }
  }
  if (amountScheduleValues.length === 0) {
    const distinctAmounts = [...new Set(amountCandidateValues)];
    const typedCadenceSentences = benefitSpecificSentences.filter((sentence) => {
      const kinds = explicitAmountKinds(sentence).filter((kind) => supportedScheduleKinds.has(kind));
      return kinds.length === 1 && benefitCadenceCandidate(sentence).length === 1 && /\bper account\b/i.test(sentence);
    });
    const types = [...new Set(typedCadenceSentences.flatMap((sentence) =>
      explicitAmountKinds(sentence).filter((kind) => supportedScheduleKinds.has(kind))))];
    const cadences = [...new Set(typedCadenceSentences.flatMap(benefitCadenceCandidate))];
    if (distinctAmounts.length === 1 && types.length === 1 && cadences.length === 1) {
      const schedule = { amountMinor: distinctAmounts[0], currency: "USD", kind: types[0], cadence: cadences[0], scope: "per account" };
      const amountEvidence = amountCandidateEvidence.flatMap((references, index) =>
        amountCandidateValues[index] === distinctAmounts[0] ? references : []);
      const termEvidence = typedCadenceSentences.map((sentence) => evidenceRef(sourceUrl, contentSha256, capturedAt, sentence));
      const evidence = [...amountEvidence, ...termEvidence].filter((item, index, all) => all.findIndex((candidate) =>
        candidate.sourceUrl === item.sourceUrl && candidate.contentSha256 === item.contentSha256 && candidate.quote === item.quote) === index);
      amountScheduleValues.push(schedule);
      amountScheduleEvidence.push(evidence);
      if (amountKinds.state === "unknown") amountKinds = valueField([schedule.kind], [evidence]);
    }
  }
  const amountSchedule = amountScheduleValues.length === 0
    ? { state: "unknown", value: null, candidates: [], evidence: [], reason: "No exact monetary credit or cash schedule was found in the matched passage." }
    : { state: "observed_unconfirmed", value: amountScheduleValues, candidates: amountScheduleValues,
      evidence: amountScheduleValues.flatMap((schedule, index) => amountScheduleEvidence[index].map((item) => ({ value: schedule, ...item }))),
      reason: "Separate source-stated monetary components are retained as a candidate schedule; account applicability remains unverified." };
  const amount = componentField(amountCandidatesField, amountSchedule.value, "amountMinor");
  const coverageLimitValues = [];
  const coverageLimitEvidence = [];
  const deductibleValues = [];
  const deductibleEvidence = [];
  for (const sentence of benefitSpecificSentences) {
    const sentenceAmounts = sourceAmountMatches(sentence);
    for (const [matchIndex, match] of sentenceAmounts.entries()) {
      const clause = amountClause(sentence, sentenceAmounts, matchIndex);
      if (/\b(?:deductible|deductibles|copay|co-payment)\b/i.test(clause)) {
        const [whole, fraction = ""] = match[1].replaceAll(",", "").split(".");
        const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
        if (minor > 0n && minor <= BigInt(Number.MAX_SAFE_INTEGER)) {
          const explicitScope = /\b(?:per|each)\s+(?:covered\s+)?(?:claim|trip|event|person|traveler|occurrence|incident)\b/i.exec(clause)?.[0];
          const scope = explicitScope ? cleanText(explicitScope, 120) : "source scope not stated";
          const value = { amountMinor: minor.toString(), currency: "USD", scope };
          if (!deductibleValues.some((item) => JSON.stringify(item) === JSON.stringify(value))) {
            deductibleValues.push(value);
            deductibleEvidence.push(evidenceRef(sourceUrl, contentSha256, capturedAt, clause));
          }
        }
        continue;
      }
      if (amountKindForMatch(sentence, sentenceAmounts, matchIndex, benefit) !== "insurance_limit") continue;
      const [whole, fraction = ""] = match[1].replaceAll(",", "").split(".");
      const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
      if (minor <= 0n || minor > BigInt(Number.MAX_SAFE_INTEGER)) continue;
      const aggregatePeriod = /\btotal\s+per\s+[^,;.)]{1,80}/i.exec(clause)?.[0];
      const following = sentence.slice(match.index + match[0].length).split("$")[0].match(/^\s*(?:per|a|an|each|for|\/)[^,;)]{0,100}/i)?.[0] ?? "";
      const tail = following.match(/\bfor up to \d+ days?\b/i)?.[0] ?? "";
      const unit = following.match(/^\s*(?:per\s+(?:covered\s+)?[\w-]+|(?:a|an|each)\s+[\w-]+|for\s+[^,;)]{1,100}|\/\s*[\w-]+)/i)?.[0] ?? "";
      const scope = aggregatePeriod
        ? cleanText(aggregatePeriod, 120).toLocaleLowerCase("en-US")
        : cleanText(`${unit}${unit && tail ? " " : ""}${tail}`, 120).replace(/\.$/, "").replace(/\s+(?:and|or)\s*$/i, "");
      const limit = { amountMinor: minor.toString(), currency: "USD", scope: scope || "source scope not stated" };
      if (!coverageLimitValues.some((item) => JSON.stringify(item) === JSON.stringify(limit))) {
        coverageLimitValues.push(limit);
        coverageLimitEvidence.push(evidenceRef(sourceUrl, contentSha256, capturedAt, sentence));
      }
    }
  }
  const coverageLimits = coverageLimitValues.length === 0
    ? { state: "unknown", value: null, candidates: [], evidence: [], reason: "No exact monetary insurance limit was found." }
    : { state: "observed_unconfirmed", value: coverageLimitValues, candidates: coverageLimitValues,
      evidence: coverageLimitEvidence.map((item, index) => ({ value: coverageLimitValues[index], ...item })),
      reason: "Coverage limit amounts are separate from recurring benefit credits and remain subject to policy exclusions." };
  const deductibles = deductibleValues.length === 0
    ? { state: "unknown", value: null, candidates: [], evidence: [], reason: "No exact monetary deductible was found." }
    : { state: "observed_unconfirmed", value: deductibleValues, candidates: deductibleValues,
      evidence: deductibleEvidence.map((item, index) => ({ value: deductibleValues[index], ...item })),
      reason: "Source-stated policy deductibles are preserved separately from coverage limits; personalized eligibility remains unverified." };
  // Renewal and expiry language describes lifecycle, not an allowance reset.
  // Keep it in its dedicated clause fields instead of disputing a monthly or
  // quarterly schedule with an account-anniversary expiry sentence.
  const cadenceSentences = sentences.filter((sentence) =>
    !/\b(?:renew\w*|expire\w*|expiration|end date|valid through|redeem by|use by)\b/i.test(sentence));
  const scheduleCadenceValues = [];
  const scheduleCadenceEvidence = [];
  amountScheduleValues.forEach((schedule, index) => {
    if (typeof schedule.cadence !== "string") return;
    scheduleCadenceValues.push(schedule.cadence);
    scheduleCadenceEvidence.push(amountScheduleEvidence[index] ?? []);
  });
  const cadenceEvidence = scheduleCadenceValues.length > 0
    ? valueField(scheduleCadenceValues, scheduleCadenceEvidence)
    : fieldEvidence(cadenceSentences.filter((sentence) => benefitSpecificSentences.includes(sentence)), sourceUrl, contentSha256, capturedAt, benefitCadenceCandidate);
  // Prefer cadence attached to an exact monetary schedule. Broad annual
  // activation language or a calendar-year end can coexist with a monthly
  // credit without creating a false cadence conflict for that allowance.
  const cadence = componentField(cadenceEvidence, amountSchedule.value, "cadence");
  const enrollment = fieldEvidence(benefitSpecificSentences, sourceUrl, contentSha256, capturedAt, (block) => {
    const text = block.toLocaleLowerCase("en-US");
    if (/\b(?:no|without)\s+(?:prior\s+)?(?:registration|enrollment|activation)\s+(?:is\s+)?required\b|\bautomatically\s+enrolled\b|\bcardholders? automatically earn onepay points as rewards on purchases\b/.test(text)) return ["not_required"];
    if (/\b(?:must|need to|requires?)\b.{0,100}\b(?:register|enroll|activate|apply)\b|\b(?:registration|enrollment|activation|application)\b.{0,100}\brequired\b|\b(?:activate|activated)\b.{0,80}\b(?:by|to (?:receive|access|use|get))\b|\b(?:link|linking)\s+(?:your\s+)?apple id\b|\bclick the activation button\b|\bone-time activation\b|\b(?:add|link)\s+(?:your\s+)?[^.;]{0,80}\bcard\b[^.;]{0,100}\baccount\b/.test(text)) return ["required"];
    return [];
  });
  const merchantConstraints = [...new Set([
    ...sentenceCandidates(benefitSpecificSentences, /\b(?:for purposes of this program, ["“]?walmart["”]? means|walmart does not include|participating|eligible merchants?|(?:select|participating)\s+restaurants?|at participating|book(?:ed|ing)? through|made through|using [A-Z].{0,90} card|account or line|eligible (?:Fios )?service|eligible orders?|device purchases?.{0,80}active (?:phone )?lines?|(?:qualifying )?(?:purchases?|bookings?)\s+(?:made|booked|paid)?\s*(?:directly\s+)?(?:with|through|via|at|from)\s+[^,.;]{1,120}|qualifying\s+(?:dining|spa|hotel|resort|airline)\b[^.;]{0,160}|purchases?\s+must\s+be\s+identifiable[^.;]{0,160})\b/i),
    ...sentenceCandidates(benefitSpecificSentences, /\bqualifying purchases?\s+(?:are|also\s+include|include)\b[^.;]{0,240}/i),
    ...sentenceCandidates(benefitSpecificSentences, /\b(?:determined by|classified by|identified by)\s+(?:the\s+)?merchant category codes?\b/i),
    ...sentenceCandidates(benefitSpecificSentences, /\b(?:eligible|qualifying)\s+(?:DoorDash|StubHub|viagogo|Lyft|Peloton)\s+(?:orders?|purchases?|rides?|memberships?|equipment|hardware|accessories)\b[^.;]{0,160}/i),
    ...sentenceCandidates(benefitSpecificSentences, /\b(?:use|redeem|spend)\s+(?:your\s+)?[^.;]{1,80}\b(?:on|for)\s+[^.;]{1,80}\b(?:with|at)\s+[A-Z][\w’'&.-]*(?:\s+[A-Z][\w’'&.-]*){0,2}\b[^.;]{0,80}/i),
    // Keep provider-specific membership constraints and exact merchant
    // domains as source clauses so transaction-to-benefit matching can use
    // the stated merchant boundary without guessing from the benefit title.
    ...sentenceCandidates(benefitSpecificSentences, /\b(?:(?:for|on)\s+)?(?:one|a|an|the)\s+(?:(?:auto[- ]renewing|monthly|annual)\s+){0,2}[A-Z][\w+&.'-]*(?:\s+[A-Z][\w+&.'-]*){0,2}\s+(?:(?:monthly|annual)\s+)?(?:membership|subscription)\b/i),
    ...sentenceCandidates(benefitSpecificSentences, /\b(?:buy\w*|purchas\w*|order\w*)\b[^.;]{0,100}\b(?:at|from|through|on)\s+(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}\b/i),
  ])];
  const reversalPattern = /\b(?:revers(?:e|es|ed|al|als|ing)|claw\s*back|forfeit\w*|take\w*\s+back)\b/i;
  const reversalConditions = [...new Set([
    ...sentenceCandidates(benefitSpecificSentences, reversalPattern),
    ...sentenceCandidates(benefitSpecificSentences, /\b(?:minus|less|net of|adjusted for|reduced by)\b[^.;]{0,140}\b(?:returns?|refunds?|cancellations?|reversals?|adjustments?)\b/i),
  ])];
  const eligibility = sentenceCandidates(benefitSpecificSentences, /\b(?:primary cardmembers?|primary cardholders?|only the cardmember who is the primary cardholder|eligible cardmembers?|eligible accounts?|cardmembers? in good standing|account must be open|have an open\b.{0,100}\b(?:card )?account|in order to be eligible for\b.{0,120}\bmember must|logged into\b.{0,100}\bmember account|provided their valid member account number|(?:card|account)\s*\(?\s*(?:was\s+)?opened\s+(?:prior to|before|on or after|after)\b.{0,40}\b20\d{2}|(?:once|after) you spend\b[^.;]{0,120}\b(?:aggregate|minimum|per calendar year)|after\s+\$\s*\d[\d,]*(?:\.\d{1,2})?\s+in\s+(?:qualifying\s+)?purchases?|product must be open and in good standing|not in default|U\.S\.\s*(?:consumers?|residents?)|business cardmembers?|authorized users?|additional cardmembers?|new enrollees?|Verizon (?:Wireless )?Account (?:Owners?|Managers?)|eligible purchases?|eligible orders?|eligible (?:Peloton )?(?:memberships?|equipment|hardware|accessories|rides?)|qualifying (?:DoorDash|StubHub|viagogo|Lyft|Peloton)\s+(?:orders?|purchases?|rides?)|qualifying purchases? are|prepaid Pay Now|most rental vehicles with an MSRP of|(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten) nights? or more|minimum (?:stay|night)s?|(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten) guests? per visit|you must be\b.{0,100}\b(?:member|linked|enrolled)|membership\s+must\s+be\s+linked|your Walmart\+ membership must be linked to your Account|when an?\s+(?:[A-Z][\w’'&.-]*\s+){0,2}card is selected for the transaction)\b/i)
    .filter((sentence) => !reversalPattern.test(sentence));
  const exclusions = sentenceCandidates(benefitSpecificSentences, /\b(?:not eligible|will not (?:qualify|count|be eligible)|(?:do|does) not (?:qualify|include|apply|count)|not\s+treated\s+as|not\s+considered|excluding|excluded|exclusions?|cannot be combined|balance transfers?|cash advances?|cash-like transactions?|cash substitutes?|lottery tickets|casino gaming chips|racetrack wagers|similar betting transactions|checks that access your account|unauthorized or fraudulent charges|atm withdrawals|uses of atm services)\b/i);
  if (productId === "us-amex-everyday-preferred" && sourceUrl === AMEX_MEMBERSHIP_REWARDS_TERMS_URL) {
    for (const sentence of benefitSpecificSentences) {
      if (/\b(?:make|complete)\s+\d{1,3}\s+or\s+more\s+(?:separate\s+)?purchases?\b.{0,120}\bbilling period\b/i.test(sentence) &&
          !eligibility.includes(sentence)) eligibility.push(sentence);
    }
  }
  const rewardExclusions = sentenceCandidates(benefitSpecificSentences, /\b(?:will not earn|won't earn|does not earn|doesn't earn|do not earn|don't earn|not earn)\b[^.;]{0,160}\b(?:points?|miles?|cash back|rewards?|units?)\b/i);
  const renewal = sentenceCandidates(benefitSpecificSentences, /\brenew\w*\b/i)
    // Account-year definitions, anniversary allowances, and merchant posting
    // delays describe cadence or eligibility; without an explicit renewal
    // action they are not benefit-renewal evidence.
    // A streaming provider's own subscription auto-renewal is not renewal of
    // the card benefit. Keep it in the source clauses and eligibility context,
    // but do not project it as the issuer's benefit renewal schedule.
    .filter((sentence) => !/\bsubscription\b/i.test(sentence) || /\b(?:card|cardmember|benefit|credit|account|membership|offer)\b/i.test(sentence));
  const expiration = sentenceCandidates(benefitSpecificSentences, /\b(?:expires?|expiration|end date|valid through|redeem by|use by|forfeit\w*|(?:available|eligible|active|offer|membership|benefit|status|subscription|promo) through|(?:continues?|continuing)\b[^.!?]{0,100}\bthrough\s+(?:the\s+)?end\s+of\s+(?:the\s+)?(?:calendar\s+)?(?:year|month|quarter)|(?:through|until)\s+(?:\d{1,2}\/\d{1,2}\/20\d{2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2},?\s+20\d{2}))\b/i)
    .filter((sentence) => !/\b(?:delays? by the merchant|transaction date)\b/i.test(sentence) ||
      /\b(?:expires?|expiration|valid through|redeem by|use by|forfeit\w*)\b/i.test(sentence));
  const rewardRate = structuredArrayField(rewardRateCandidates(benefitSpecificSentences, sourceUrl, productId), sourceUrl, contentSha256, capturedAt, "reward rate");
  const rewardUnits = structuredArrayField(rewardUnitAwardCandidates(benefitSpecificSentences), sourceUrl, contentSha256, capturedAt, "fixed reward-unit award");
  const discountRate = structuredArrayField(discountRateCandidates(benefitSpecificSentences, benefit, productId, sourceUrl), sourceUrl, contentSha256, capturedAt, "percentage discount");
  const benefitUnits = structuredArrayField(benefitUnitCandidates(benefitSpecificSentences), sourceUrl, contentSha256, capturedAt, "non-monetary benefit quantity");
  const sourceClauses = evidenceField(benefitSpecificSentences, sourceUrl, contentSha256, capturedAt);
  return {
    amountKind: amountKinds,
    amountSchedule,
    rewardRate,
    rewardUnits,
    discountRate,
    benefitUnits,
    sourceClauses,
    amountMinor: amount,
    coverageLimits,
    deductibles,
    currency: amount.state === "unknown"
      ? { state: "unknown", value: null, candidates: [], evidence: [], reason: "No currency is inferred from an issuer text amount." }
      : { state: "observed_unconfirmed", value: "USD", candidates: ["USD"], evidence: amount.evidence, reason: "Dollar symbol in source text; account posting currency remains unverified." },
    cadence,
    enrollmentRequirement: enrollment,
    enrollmentDeadline: enrollmentDeadlineField(benefitSpecificSentences, sourceUrl, contentSha256, capturedAt),
    merchantConstraints: evidenceField(merchantConstraints, sourceUrl, contentSha256, capturedAt),
    eligibility: evidenceField(eligibility, sourceUrl, contentSha256, capturedAt),
    exclusions: evidenceField(exclusions, sourceUrl, contentSha256, capturedAt, MAX_EXCLUSION_EVIDENCE),
    rewardExclusions: evidenceField(rewardExclusions, sourceUrl, contentSha256, capturedAt),
    renewal: evidenceField(renewal, sourceUrl, contentSha256, capturedAt),
    expiration: evidenceField(expiration, sourceUrl, contentSha256, capturedAt),
    reversalConditions: evidenceField(reversalConditions, sourceUrl, contentSha256, capturedAt),
    // Resolve each effective date within its sentence. A clause such as
    // “expires on account anniversary” must not borrow the next date in the
    // same source paragraph when its own date is unstated.
    effectiveFrom: effectiveDateField(benefitSpecificSentences, "from", sourceUrl, contentSha256, capturedAt),
    effectiveTo: effectiveDateField(benefitSpecificSentences, "to", sourceUrl, contentSha256, capturedAt),
    applicability: { state: "unknown", value: null, candidates: [], evidence: [], reason: "Public product text cannot establish personalized account or household eligibility." },
  };
}

/** Extract source-linked candidates. Capture time is never treated as an effective date. */
export function extractIssuerBenefitIntelligence({
  sourceText, sourceUrl, issuerId, productId, benefits, rewards = null, capturedAt, contentSha256 = null, discoveredFromUrl = null,
  mediaType = "text/plain",
}) {
  const url = typeof sourceUrl === "string" ? normalizedSourceCandidate(sourceUrl, productId) : null;
  const discoveredFrom = discoveredFromUrl === null ? null
    : typeof discoveredFromUrl === "string" ? normalizedSourceCandidate(discoveredFromUrl, productId) : null;
  if (!url || typeof issuerId !== "string" || !isIssuerBenefitSourceUrl(url.toString(), issuerId, productId) || typeof productId !== "string" ||
      (discoveredFromUrl !== null && (!discoveredFrom || !isIssuerBenefitSourceUrl(discoveredFrom.toString(), issuerId, productId))) ||
      typeof capturedAt !== "string" || !Number.isFinite(Date.parse(capturedAt)) ||
      !Array.isArray(benefits) || benefits.length > MAX_BENEFITS ||
      !["text/html", "application/xhtml+xml", "text/plain", "application/pdf"].includes(mediaType)) {
    throw new TypeError("issuer_snapshot_input_invalid");
  }
  const normalized = typeof sourceText === "string" ? sourceText.normalize("NFKC") : "";
  if (!normalized.trim()) throw new RangeError("issuer_text_empty");
  if (normalized.length > MAX_SOURCE_CHARS) throw new RangeError("issuer_text_size_invalid");
  const normalizedTextSha256 = createHash("sha256").update(normalized, "utf8").digest("hex");
  const sha256 = contentSha256 ?? normalizedTextSha256;
  if (typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256)) throw new TypeError("issuer_content_hash_invalid");
  const sourceAsOf = sourceAsOfField(normalized, url.toString(), sha256, capturedAt);
  const lines = issuerSourceLines(normalized, mediaType, productId, benefits, url.toString());
  const cardRewards = cardRewardProgramIntelligence(normalized, lines, url.toString(), sha256, capturedAt, rewards, productId);
  const candidates = benefits.flatMap((benefit) => {
    if (!benefit || typeof benefit.id !== "string" || typeof benefit.title !== "string") return [];
      const blocks = benefitEvidenceBlocks(lines, benefit, productId, benefits, url.toString());
    return [{
      benefitId: cleanText(benefit.id, 100),
      title: cleanText(benefit.title, 200),
      state: blocks.length ? "source_match_unconfirmed" : "no_source_match",
      matchedPassageCount: blocks.length,
      terms: summarizeBenefitBlocks(blocks, url.toString(), sha256, capturedAt, benefit, productId, benefits),
    }];
  });
  return Object.freeze({
    version: ISSUER_BENEFIT_INTELLIGENCE_VERSION,
    issuerId,
    productId,
    source: { url: url.toString(), contentSha256: sha256, normalizedTextSha256, capturedAt,
      sourceAsOf: sourceAsOf.value, sourceAsOfPrecision: sourceAsOf.precision,
      sourceAsOfEvidence: sourceAsOf.evidence, sourceEffectiveFrom: sourceAsOf.effectiveFrom,
      sourceEffectiveFromEvidence: sourceAsOf.effectiveFromEvidence, mediaType,
      discoveredFromUrl: discoveredFrom?.toString() ?? null,
      effectiveDatePolicy: "explicit_source_dates_only" },
    cardRewardProgram: cardRewards ? { ...cardRewards, sourceAsOf: sourceAsOf.value,
      sourceEffectiveFrom: sourceAsOf.effectiveFrom,
      sourceAsOfEvidence: sourceAsOf.evidence,
      sourceEffectiveFromEvidence: sourceAsOf.effectiveFromEvidence } : null,
    candidates,
    coverage: {
      status: "partial",
      matchedBenefits: candidates.filter((candidate) => candidate.matchedPassageCount > 0).length,
      totalCatalogBenefits: candidates.length,
      note: "A matched public passage is not a complete issuer benefit catalog or personalized account term.",
    },
  });
}

/** Resolve source versions only when their effective dates are explicit and non-overlapping. */
export function resolveIssuerBenefitField(versions, asOf, { freshnessDays = 45 } = {}) {
  if (!isDateOnly(asOf) || !Array.isArray(versions) ||
      !Number.isInteger(freshnessDays) || freshnessDays < 1 || freshnessDays > 366) {
    return { state: "unknown", value: null, reason: "Invalid terms resolution input." };
  }
  const relevant = versions.filter((version) => version && (!version.effectiveFrom || isDateOnly(version.effectiveFrom)) &&
    (!version.effectiveTo || isDateOnly(version.effectiveTo)) && (version.effectiveFrom || version.effectiveTo) &&
    (!version.effectiveFrom || version.effectiveFrom <= asOf) && (!version.effectiveTo || version.effectiveTo >= asOf));
  if (relevant.length === 0) return { state: "unknown", value: null, reason: "No explicitly effective source version covers this date." };
  if (relevant.length > 1) return { state: "disputed", value: null, reason: "Multiple explicitly effective source versions overlap." };
  const current = relevant[0];
  const field = current.field ?? { state: current.status === "disputed" ? "disputed" : "observed_unconfirmed", value: current.value };
  if (field.state === "disputed" || current.status === "disputed") return { state: "disputed", value: null, reason: "The selected source version contains conflicting terms." };
  if (field.state !== "observed_unconfirmed") return { state: "unknown", value: null, reason: "This source version has no usable value." };
  const captured = Date.parse(current.capturedAt ?? current.provenance?.capturedAt);
  const target = Date.parse(asOf + "T23:59:59.999Z");
  const ageDays = Math.floor((target - captured) / 86_400_000);
  if (!Number.isFinite(captured) || ageDays < 0 || ageDays > freshnessDays) {
    return { state: "stale", value: null, reason: "The explicitly effective terms evidence is outside the freshness window." };
  }
  return { state: "observed_unconfirmed", value: field.value,
    reason: "Sourced candidate only; owner account eligibility and term confirmation remain outstanding." };
}

function rewardRateCandidateKey(rate) {
  if (!rate || typeof rate !== "object" || typeof rate.scope !== "string" ||
      !["units_per_spend", "percent_of_purchase", "issuer_multiplier"].includes(rate.basis) || typeof rate.unit !== "string") return null;
  const scope = rate.scope.normalize("NFKC").toLocaleLowerCase("en-US")
    .replace(/\b\d{1,3}(?:\.\d{1,2})?\s*x\s+(?:membership rewards\s*)?(?:total\s+)?points?\b/gi, " reward rate ")
    .replace(/\b\d[\d,]*(?:\.\d+)?\s*x?\s+(?:asia miles|status points|verizon dollars|points?|miles?)\s+(?:for\s+)?(?:every|each|per)\s+(?:us\$|\$|usd\s*)\d[\d,]*(?:\.\d+)?\b/gi, " reward rate ")
    .replace(/\b\d{1,3}(?:\.\d{1,2})?%\s+(?:in\s+)?(?:verizon dollars|cash back|cashback)\b/gi, " reward rate ")
    .replace(/\b(?:us\$|usd)\s*\d[\d,]*(?:\.\d+)?\b|\$\s*\d[\d,]*(?:\.\d+)?/gi, " amount ")
    .replace(/\d[\d,]*(?:\.\d+)?/g, " number ")
    .replace(/\bpoints?\b/g, "point")
    .replace(/\bmiles?\b/g, "mile")
    .replace(/[^\p{L}\s]+/gu, " ")
    .replace(/\s+/g, " ").trim();
  if (!scope) return null;
  const unit = rate.unit.toLocaleLowerCase("en-US").replace(/\bpoints\b/g, "point").replace(/\bmiles\b/g, "mile");
  return [rate.basis, unit, rate.spendCurrency ?? "unspecified",
    rate.cadence ?? "unspecified", rate.capSpendCadence ?? "cap-cadence-unspecified", scope].join("\u0000");
}

function rewardRateCandidateMeasure(rate) {
  return JSON.stringify({
    multiplier: rate.multiplier ?? null,
    rewardUnits: rate.rewardUnits ?? null,
    spendMinor: rate.spendMinor ?? null,
    spendCurrency: rate.spendCurrency ?? null,
    percentBps: rate.percentBps ?? null,
    cadence: rate.cadence ?? null,
    capSpendMinor: rate.capSpendMinor ?? null,
    capSpendCadence: rate.capSpendCadence ?? null,
    appliesAboveSpendMinor: rate.appliesAboveSpendMinor ?? null,
    appliesAboveSpendCadence: rate.appliesAboveSpendCadence ?? null,
    aboveCapPercentBps: rate.aboveCapPercentBps ?? null,
    aboveCapRewardUnits: rate.aboveCapRewardUnits ?? null,
    aboveCapMultiplier: rate.aboveCapMultiplier ?? null,
    aboveCapSpendMinor: rate.aboveCapSpendMinor ?? null,
  });
}

/** Compare only freshly fetched, lexically identical rate clauses; never select a personal or current earning rule. */
export function reconcileCardRewardRateSources(sources, asOf) {
  if (!Array.isArray(sources) || !isDateOnly(asOf)) {
    return { state: "unknown", candidateRateCount: 0, undatedCandidateCount: 0,
      explicitlyEffectiveDatedCandidateCount: 0, corroboratedGroupCount: 0, conflictCount: 0,
      excludedNonCurrentSourceCount: 0, conflicts: [],
      method: "Only exact normalized clause structure is compared; paraphrased clauses remain separate candidates." };
  }
  const groups = new Map();
  let candidateRateCount = 0;
  let undatedCandidateCount = 0;
  let explicitlyEffectiveDatedCandidateCount = 0;
  let excludedNonCurrentSourceCount = 0;
  for (const source of sources) {
    if (!source || typeof source !== "object") continue;
    if (source.fetchFreshness !== "fresh" || source.editionFreshness === "stale") {
      excludedNonCurrentSourceCount += 1;
      continue;
    }
    const program = source.program && typeof source.program === "object" ? source.program : null;
    const field = program?.terms?.rewardRate;
    const rates = Array.isArray(field?.candidates) ? field.candidates : Array.isArray(field?.value) ? field.value : [];
    const sourceId = typeof source.sourceId === "string" ? source.sourceId
      : typeof source.snapshotRef === "string" ? source.snapshotRef : typeof source.url === "string" ? source.url : null;
    if (!sourceId) continue;
    for (const rate of rates) {
      const key = rewardRateCandidateKey(rate);
      if (!key) continue;
      candidateRateCount += 1;
      const effectiveFrom = isDateOnly(rate.effectiveFrom) ? rate.effectiveFrom : null;
      const effectiveTo = isDateOnly(rate.effectiveTo) ? rate.effectiveTo : null;
      if (effectiveFrom || effectiveTo) explicitlyEffectiveDatedCandidateCount += 1;
      else undatedCandidateCount += 1;
      const entry = { sourceId, sourceUrl: source.url ?? null, sourceClause: rate.scope,
        measure: rewardRateCandidateMeasure(rate), rate,
        effectiveFrom, effectiveTo, explicitlyDated: Boolean(effectiveFrom || effectiveTo) };
      const group = groups.get(key) ?? [];
      group.push(entry);
      groups.set(key, group);
    }
  }
  const conflicts = [];
  const sourceVariants = [];
  let corroboratedGroupCount = 0;
  for (const entries of groups.values()) {
    const activeEntries = entries.filter((entry) => (!entry.effectiveFrom || entry.effectiveFrom <= asOf) &&
      (!entry.effectiveTo || entry.effectiveTo >= asOf));
    if (activeEntries.length === 0) continue;
    const bySource = new Map();
    for (const entry of activeEntries) {
      const values = bySource.get(entry.sourceId) ?? [];
      if (!values.some((value) => value.measure === entry.measure && value.effectiveFrom === entry.effectiveFrom && value.effectiveTo === entry.effectiveTo)) values.push(entry);
      bySource.set(entry.sourceId, values);
    }
    const uniqueSources = [...bySource.values()];
    const measures = new Set(activeEntries.map((entry) => entry.measure));
    const measureSets = uniqueSources.map((sourceEntries) => [...new Set(sourceEntries.map((entry) => entry.measure))].sort());
    const equalSourceSets = measureSets.length > 1 && measureSets.every((set) =>
      JSON.stringify(set) === JSON.stringify(measureSets[0]));
    if (equalSourceSets) {
      corroboratedGroupCount += 1;
      continue;
    }
    if (measures.size < 2) continue;
    if (uniqueSources.length === 1 || measureSets.some((set) => set.length > 1)) {
      sourceVariants.push({ state: uniqueSources.length === 1 ? "multiple_rate_candidates_within_source" : "source_candidate_sets_differ",
        sourceClausePattern: activeEntries[0].sourceClause,
        candidates: activeEntries.map(({ sourceId, sourceUrl, sourceClause, rate, effectiveFrom, effectiveTo }) => ({
          sourceId, sourceUrl, sourceClause, rate: { ...rate, effectiveFrom, effectiveTo },
        })) });
      continue;
    }
    const conflictingPairs = [];
    for (let left = 0; left < uniqueSources.length; left += 1) {
      for (let right = left + 1; right < uniqueSources.length; right += 1) {
        for (const a of uniqueSources[left]) for (const b of uniqueSources[right]) {
          if (a.measure === b.measure) continue;
          const aActive = (!a.effectiveFrom || a.effectiveFrom <= asOf) && (!a.effectiveTo || a.effectiveTo >= asOf);
          const bActive = (!b.effectiveFrom || b.effectiveFrom <= asOf) && (!b.effectiveTo || b.effectiveTo >= asOf);
          if (a.explicitlyDated && b.explicitlyDated && (!aActive || !bActive)) continue;
          conflictingPairs.push([a, b]);
        }
      }
    }
    if (!conflictingPairs.length) continue;
    const disputedEntries = [...new Map(conflictingPairs.flat().map((entry) =>
      [`${entry.sourceId}\u0000${entry.measure}\u0000${entry.effectiveFrom ?? ""}\u0000${entry.effectiveTo ?? ""}`, entry])).values()];
    conflicts.push({ state: disputedEntries.some((entry) => !entry.explicitlyDated)
      ? "undated_source_disagreement" : "overlapping_effective_source_disagreement",
      sourceClausePattern: disputedEntries[0].sourceClause,
      candidates: disputedEntries.map(({ sourceId, sourceUrl, sourceClause, rate, effectiveFrom, effectiveTo }) => ({
        sourceId, sourceUrl, sourceClause, rate: { ...rate, effectiveFrom, effectiveTo },
      })) });
  }
  return {
    state: conflicts.length ? "source_disagreement" : sourceVariants.length ? "source_variants_unresolved"
      : candidateRateCount ? "source_candidates_unconfirmed" : "no_source_rate_match",
    candidateRateCount,
    undatedCandidateCount,
    explicitlyEffectiveDatedCandidateCount,
    corroboratedGroupCount,
    conflictCount: conflicts.length,
    sourceVariantCount: sourceVariants.length,
    excludedNonCurrentSourceCount,
    conflicts,
    sourceVariants,
    method: "Only exact normalized clause structure is compared; paraphrased clauses remain separate candidates. No candidate is selected for household calculations or treated as personally applicable.",
  };
}
