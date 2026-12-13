# Corporate Platinum official benefit terms source, v75

American Express serves a product-specific [Corporate Platinum Card benefit terms page](https://www.americanexpress.com/en-us/business/corporate/cards/platinum-card/benefit-terms-assurance-disclosures/) with HTTP 200 and a title identifying the exact corporate product. The isolated candidate now pins that source ahead of the product summary page for `us-amex-corporate-platinum`. The existing product-page alias remains scoped to the Corporate Platinum card, and a negative test prevents either corporate source from attaching to consumer Platinum.

The selected synthetic worker run acquired and persisted both the official benefit terms page and official product summary page, closed and reopened the encrypted database, and replayed both sources unchanged. It matched all three synthetic catalog benefit outlines. Across those records, 22/66 structured slots had candidates: two benefits had amount, cadence, enrollment, and merchant-constraint candidates; one had eligibility, exclusion, and renewal candidates; two had reversal-condition candidates. No effective-from/effective-to date, expiration date, or enrollment deadline was extracted. All three personal applicability values remain unknown.

This expands official term acquisition and populated additional source-backed candidate fields, but passage precision/recall was not independently adjudicated and household effort or savings was not measured. No financial or merchant actions were submitted. The selected product result is not a new catalog-wide measurement and does not change stable production or R0 status.

Sanitized aggregate: `evidence/logs/a1-w1-amex-corporate-platinum-benefit-terms-v75-2026-12-13.json`.
