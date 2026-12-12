export const PINNED_PUBLIC_CATALOG_VERSION = "opencard-db@0.4.2";

const PUBLIC_IDENTIFIER_CARD_URLS = Object.freeze({
  "us-barclays-aarp-essential-rewards": "https://cards.barclaycardus.com/banking/credit-card/aarp/mastercard-world/co-brand-partner-site/f4556161-509f-4c39-9c6c-757c24490e9d/",
  "us-barclays-aarp-travel-rewards": "https://cards.barclaycardus.com/banking/credit-card/aarp/mastercard-world/co-brand-partner-site/be971ac5-4adc-4971-917e-bd44e931a8b7/",
});

/** Exact public product routes whose opaque path identifiers are already catalog-pinned. */
export function isPinnedPublicIdentifierCatalogUrl(productId, value) {
  return typeof productId === "string" && PUBLIC_IDENTIFIER_CARD_URLS[productId] === value;
}
