export const PINNED_PUBLIC_CATALOG_VERSION = "opencard-db@0.4.2";

const ISSUER_CURATED_CATALOG_SOURCE_IDS = Object.freeze({
  "us-synchrony-mylowes-pro-rewards-amex": "family-os-issuer-curated@2026-12-13",
});

export function catalogSourceIdForProduct(productId) {
  return typeof productId === "string"
    ? ISSUER_CURATED_CATALOG_SOURCE_IDS[productId] ?? PINNED_PUBLIC_CATALOG_VERSION
    : null;
}

export function isCatalogSourceIdForProduct(productId, sourceId) {
  return typeof sourceId === "string" && catalogSourceIdForProduct(productId) === sourceId;
}

const PUBLIC_IDENTIFIER_CARD_URLS = Object.freeze({
  "us-barclays-aarp-essential-rewards": "https://cards.barclaycardus.com/banking/credit-card/aarp/mastercard-world/co-brand-partner-site/f4556161-509f-4c39-9c6c-757c24490e9d/",
  "us-barclays-aarp-travel-rewards": "https://cards.barclaycardus.com/banking/credit-card/aarp/mastercard-world/co-brand-partner-site/be971ac5-4adc-4971-917e-bd44e931a8b7/",
  "us-synchrony-mylowes-pro-rewards-amex": "https://businessapply.syf.com/cs/groups/public/documents/eb_tcdoc/CML/eb061339.html",
});

/** Exact public product or issuer-term routes whose numeric path identifiers are already reviewed. */
export function isPinnedPublicIdentifierCatalogUrl(productId, value) {
  return typeof productId === "string" && PUBLIC_IDENTIFIER_CARD_URLS[productId] === value;
}
