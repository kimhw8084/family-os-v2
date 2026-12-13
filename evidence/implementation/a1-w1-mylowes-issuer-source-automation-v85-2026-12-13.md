# A1/W1: Lowe’s PRO Rewards issuer source automation

Date: 2026-12-13
Candidate: `codex/a1-w1-automation-foundation`
Parser: `issuer-benefit-intelligence@85`
Classification: synthetic household records + public issuer source; not household qualification

## Product and source boundary

Added the current MyLowe’s PRO Rewards American Express product as a separate Synchrony-issued catalog row. The community catalog’s legacy Amex Lowe’s product remains distinct. Its saved provenance uses `family-os-issuer-curated@2026-12-13`; the community row retains `opencard-db@0.4.2`. The picker states the measured composition as 428 community products plus one issuer-curated addition. The new row keeps annual fee, acquisition bonus, personalized eligibility, offer dates, and effective dates unknown. Its public product summary and Lowe’s program terms remain separate pinned source candidates.

The combined Synchrony agreement contains two Lowe’s card agreements and a separate card rewards program section. The parser starts product reward extraction at the exact automatic-enrollment clause, extracts the agreement edition from its `REV 10/2026` footer, and never converts the APR date, the revision date, or the April special-retailer list into a reward effective date.

## Automated source preparation

One acquired source prepares four encrypted, owner-private benefit drafts and matches one of four benefit outlines. The source contains an automatic-enrollment statement, a required MyLowe’s PRO account/card link, two reward rates, selected U.S. merchant-category restrictions, net-purchase wording, exclusions, posting conditions, and closure-related forfeiture wording. The product’s individualized applicability remains unknown.

The parser retains only two reward candidates: 2 points per USD at selected special retailers, and 1 point per USD on other eligible purchases. The foreign-MCC sentence confirms the base rate and remains a merchant constraint; it does not create a duplicate third rate. Neither parsed rate has an explicit effective interval.

Refund treatment now requires an accounting relationship between purchases/credits/returns and earned rewards. It accepts net-purchase deductions, reward reversals, and credits that reduce reward earnings. It rejects nearby headings such as “Credit Rewards Terms” and unrelated merchant-rate clauses. Regression cases preserve verified U.S. Bank and American Express wording.

## Qualification evidence

The selected-source qualification used one encrypted, file-backed SQLite database, closed and reopened it before readback, and replayed the successful source unchanged. It persisted all four benefit drafts with no wallet projection write failures. The source replay left the snapshot and four drafts unchanged.

The worker attempted all three pinned public product sources: Synchrony succeeded; the Lowe’s business-credit page and Lowe’s program-terms page failed closed as `issuer_source_http_status`. No alternate acquisition path or access bypass was used. This means current 5% discount and introductory-offer terms were not acquired by the worker and are not represented as verified candidates in this qualification.

Measured benefit-outline structured fields: 25 candidate values across 8 of 88 slots (9.09%). This is field presence, not completeness or accuracy. The four automatic drafts and zero review interactions are synthetic preseeded-record results. Four personalized applicability decisions remain; no household effort, source precision, or savings measurement is claimed.

The rendered card-catalog flow passed in Chromium desktop and WebKit mobile: it found the current product, showed the mixed catalog composition, saved a synthetic held-card record with the issuer-curated source identity, and prepared four benefit drafts with unknown applicability. The payment-matcher suite passed 6/6, including a direct assertion that merchant identity is part of the exported exact-match function. The edited return-date conflict flow passed in Chromium desktop and WebKit mobile; new conflicting source candidates cleared stale date/evidence prefill while preserving an unrelated edited return ID. The scoped wallet/purchase Node suite passed 348/348, with the post-provenance card-discovery suite passing 27/27. Typecheck, optimized build, frozen bundle integrity (638 wallet IDs; 971 requirement/test IDs), and the 971-ID release map passed.

## Remaining limits

This is one product route, not comprehensive issuer coverage. It does not establish a household card, organization eligibility, Lowe’s reward-account enrollment, personalized terms, benefit use, a current public promotion, or exact program expiration. The product is a business card whose agreement restricts use to business purposes; the household owner must decide whether it is relevant to a real held account. Historical Amex Lowe’s terms do not transfer to this Synchrony product.

Stable production and all R0 gates are unchanged. R1–R3 and all 971 original requirement IDs remain preserved. No live household source, financial action, or merchant action was used.

## Artifacts

- `packages/modules/wallet/card-catalog.mjs`
- `packages/modules/wallet/catalog-public-source-allowlist.mjs`
- `packages/modules/wallet/issuer-benefit-intelligence.mjs`
- `tests/wallet/card-catalog.test.mjs`
- `tests/wallet/issuer-benefit-intelligence.test.mjs`
- `tests/purchases/payment-suggestion.test.mjs`
- `tests/e2e/purchase-returns.spec.mjs`
- `evidence/logs/a1-w1-mylowes-issuer-source-qualification-v85-2026-12-13.json`
