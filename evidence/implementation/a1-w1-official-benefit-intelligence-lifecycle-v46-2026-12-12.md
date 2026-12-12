# A1/W1 official benefit intelligence and lifecycle coverage — 2026-12-12

## Candidate change

The isolated candidate adds official issuer benefit outlines for American Express Gold and Chase Sapphire Preferred, strengthens Sapphire Preferred source acquisition, and expands structured terms extraction. Sapphire Preferred's shared Chase terms page is bounded to the exact Preferred section and stops before the J.P. Morgan Reserve and Reserve shared-card clauses. The officially linked Preferred rewards agreement PDF is acquired through one exact, product-specific redirect pair; arbitrary cross-host redirects remain rejected.

The parser now preserves distinct DashPass membership and monthly-promotion terms, enrollment cues, offer/effective dates when explicitly stated, merchant restrictions, Peloton and Lyft promotion limits, hotel-credit cadence and reward exclusions. It does not misread a vehicle MSRP eligibility ceiling as an insurance payout limit. Undated reward candidates remain excluded from current or household reward calculations. Catalog benefit IDs are deduplicated when official outlines are added.

## Evidence and measurements

The source qualification used two seeded synthetic product records, exact allowlisted public issuer sources, and separate encrypted file-backed SQLite databases. Each database was closed and reopened before readback. The run prepared, persisted and projected 26 benefit drafts; all 26 remained unconfirmed for personal applicability. Routine record creation took zero actions in this preseeded fixture; the run required zero owner qualification interactions. This does not measure real household time saved.

The 428-product snapshot has source URL candidates for 240/247 benefit-bearing products (302 candidate URLs); seven benefit products have no candidate. URL presence does not establish successful acquisition or current, complete terms. Of 546 sampled structured field slots, 128 have candidates (23.44%); 418 have none. Forty-four candidate-bearing slots remain unknown and 84 are observed or disputed. The field inventory is sparse.

The Gold fixture projected 8/8 catalog benefit outlines and matched 8/8 source passages; 2/2 source requests succeeded. The Sapphire Preferred fixture projected 18/18 outlines and matched 18/18 source passages; five of seven source acquisitions succeeded, one returned a failure for the obsolete catalog URL `https://creditcards.chase.com/rewards-credit-cards/sapphire/preferred`, and the remaining attempt did not produce a new acquisition. The official product page, detailed terms page and linked rewards agreement are acquired. These passage counts are not independently adjudicated accuracy.

Sapphire Preferred yielded five fresh comparable reward-rate candidates; all five are undated, none corroborates another, and none is used in calculations. Eight of eight Gold and 18 of 18 Preferred benefit applicability values remain unknown. Source publication/effective dates are unknown for the acquired product pages. There is no independent false-match-rate measure, no representative household transaction match, and no owner-effort baseline.

## Defects and safeguards addressed

- Shared Preferred/Reserve source sections were explicitly delimited to prevent adjacent Reserve-only clauses from contaminating Preferred terms.
- A product-specific redirect is permitted only from the observed Preferred rewards-agreement route to the exact official Chase PDF.
- Superscript footnote markers no longer merge the DashPass membership value with the monthly promotion.
- Date extraction now accepts explicit “Offer ends Dec 31, 2027” wording and avoids treating an unrelated “from” date as an offer end.
- An MSRP ceiling remains eligibility evidence; only the actual coverage reimbursement cap is classified as a payout limit.
- Repeated benefit identifiers in the community catalog and official additions no longer create duplicate outlines.

## Verification

- Full Node 26.13 suite: 620 passed, zero skipped, zero failed (`evidence/logs/a1-w1-unit-v42-2026-12-12.log`).
- Optimized Next production build: passed (`evidence/logs/a1-w1-build-v42-2026-12-12.log`).
- Post-build TypeScript check: passed (`evidence/logs/a1-w1-typecheck-v43-2026-12-12.log`).
- Frozen bundle check: passed; 638 wallet IDs and all 971 requirements remain intact (`evidence/logs/a1-w1-bundle-v42-2026-12-12.log`).
- Release-scope mapping: passed; R1=794, R2=142, R3=35 (`evidence/logs/a1-w1-release-scope-v42-2026-12-12.log`).
- Focused issuer parser and card-catalog tests passed, including exact-product source scope, redirect denial, date boundaries, amount typing, and Reserve contamination cases.
- The raw source-run report, which contained public source excerpts, was moved outside the checkout. The committed aggregate report is `evidence/logs/a1-w1-issuer-benefit-official-lifecycle-v46-2026-12-12.json` and contains no captured text.

## Release boundary and next work

This is engineering qualification only. Stable production was not changed, no R0 gate was reclassified, the 971-ID specification remains immutable, and R1–R3 remain deferred. No live household source, card, order, transaction, return, refund, notification, device, or recovery result is claimed.

Remaining concrete automation limits are source-specific: remove or supersede the failed obsolete Chase URL without losing provenance; identify edition/effective dates from official issuer evidence; independently adjudicate parser precision/recall; expand structured terms coverage beyond 128/546 sampled slots; acquire actual owner-authorized cards and accepted offers; then run persisted household transaction/benefit/bonus matching and measure exceptions and owner effort against a real baseline. Until owner recovery and source authorization, continue with synthetic records only.

Official sources: [Chase Sapphire Preferred benefits](https://www.chase.com/sapphire-cards/personal/preferred), [Chase Sapphire card terms](https://www.chase.com/personal/credit-cards/offerdetails/chasesapphire), [Chase Sapphire Preferred rewards agreement PDF](https://asset.chase.com/content/dam/card/rulesregulations/en/RPA0551_0560_Web.pdf), [American Express Gold benefits](https://www.americanexpress.com/en-us/account/get-started/gold/explore-benefits).
