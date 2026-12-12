# A1/W1 Amex Gold issuer reward tier capture — 2026-12-12

## Demonstrated defect and change

The broad issuer-source qualification found that the official Amex Gold page returned no card reward-rate candidates even though it presents the earning tiers as split headings (`4X POINTS`, then a category heading, then a separate detail row). A second confirmed parser boundary was the issuer's abbreviated `$50K` / `$25K` annual purchase caps. The previous parser could not associate those rows with the reward tiers.

Parser `issuer-benefit-intelligence@43` now recognizes this structure only for the exact Amex Gold product page. It emits five category multipliers and the explicit 1X base-tier candidate. The two purchase caps are stored as integer minor units with an annual cadence. The multiplier basis remains `issuer_multiplier`; the parser does not invent a per-dollar denominator, effectivity date, currentness or personal applicability. A Gold-specific negative fixture places an unrelated 9X promotion outside the earning section and verifies it is excluded. The base-tier fixture includes the issuer's footnote marker.

## Persisted representative qualification

The expanded public-source run covered 21 seeded synthetic products, using separate encrypted file-backed SQLite databases closed and reopened before readback. It prepared, persisted and projected 130/130 benefit drafts. There were 92/130 catalog-outline passage matches; this is not an accuracy score. Routine record creation took zero actions from seeded cards, owner qualification interactions were zero, all 130 applicability decisions remain, and elapsed time saved is not measured.

The run acquired 44/51 source attempts (44 persisted snapshots). Three Chase requests failed: two Sapphire Reserve routes and the old Sapphire Preferred community URL. Thirty-nine of 44 acquired sources have no explicit edition date. Source URL candidates exist for 240/247 benefit-bearing catalog products; seven have no allowlisted candidate. Across 2,730 sampled structured field slots, 423 (15.49%) have candidates; 67 are stale and 2,307 have none.

Across 44 product sources, 82 reward-rate candidates were extracted. Forty-five fresh comparable candidates have no explicit effective date; zero are eligible for household calculations. One same-source rate-variant group remains unresolved, no rate group is corroborated, and every source applicability state remains unknown. Source match precision/recall and false-match rate have not been independently adjudicated.

For Amex Gold, the reopened source projection includes six reward candidates on the exact issuer page, including two annual purchase-cap values (`5000000` and `2500000` minor units). Source edition/effective dates and personal applicability remain unknown. The extracted rates are useful automated preparation, not confirmed account economics.

## Checks

- Focused Amex Gold, Sapphire Preferred, shared-page boundary, redirect, and exact-product tests: 5/5 (`evidence/logs/a1-w1-gold-reward-parser-v43-2026-12-12.log`).
- Existing source-disagreement and unresolved-tier review interactions: 8/8 across Chromium/WebKit desktop/mobile (`evidence/logs/a1-w1-gold-reward-e2e-v43-2026-12-12.log`).
- Full Node 26.13 suite: 621/621, zero skipped (`evidence/logs/a1-w1-unit-v43-2026-12-12.log`).
- Optimized Next build and post-build TypeScript check passed (`evidence/logs/a1-w1-build-v43-2026-12-12.log`, `evidence/logs/a1-w1-typecheck-v44-2026-12-12.log`).
- Frozen bundle and release-scope mappings passed (`evidence/logs/a1-w1-bundle-v43-2026-12-12.log`, `evidence/logs/a1-w1-release-scope-v43-2026-12-12.log`).
- Final source summary is sanitized and contains no captured source text: `evidence/logs/a1-w1-issuer-benefit-broad-v48-2026-12-12.json`. Raw excerpts remain in a private temporary directory outside Git.

## Boundary and remaining work

Stable production, R0 gates and the immutable 971-ID specification are unchanged. R1–R3 remain deferred. No real card, transaction, source authorization, benefit use, household effort, device, notification, backup or recovery result is claimed.

The implementation still needs independently adjudicated field-level accuracy, source edition/effective-date acquisition, broader official issuer coverage, persisted household transaction-to-benefit and bonus reconciliation, and measured real owner effort after source authorization and recovery qualification. Keep undated or stale terms excluded from household calculations.

Official source: [American Express Gold benefits and rewards](https://www.americanexpress.com/us/credit-cards/card/gold-card/). Its public page also presents detailed eligible merchant, enrollment, expiration, and protection terms, but the current acquisition lacks an explicit edition date, so no current personal applicability is inferred.
