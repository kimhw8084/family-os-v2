# A1/W1 issuer benefit exact edition and billing-cycle evidence — v83

## Change

Added the exact-product Amex Cash Magnet Card agreement to the pinned official source list after its older card page began redirecting to a generic catalog. The PDF text extractor separates digits in the printed issue date and wraps prose at line breaks. The product-scoped parser now reads the official “As of” date through those PDF text artifacts and only attaches a billing-cycle cadence when the same Cash Magnet Reward Dollars section explicitly links that period to its 1.5 percent purchase rate.

The resulting reward candidate preserves the issuer's unit, `Reward Dollars`, at 150 basis points per billing cycle. The issue date is provenance only. It does not become a reward effective date. Account applicability, enrollment, and the rate's effective interval remain unknown. The source's edition is stale under the 45-day policy, so the candidate is excluded from current reward estimates. The prior marketing page remains a product-mismatch failure. The public agreement matched zero community benefit outlines in this run, so this is reward-program evidence, not complete benefit catalog coverage.

Official source: [Amex Cash Magnet Card Member Agreement and Reward Program supplement](https://www.americanexpress.com/content/dam/amex/en-us/company/legal/cardmember-agreements/public-site-2026-q3-pdf-cmas/cps-lending/amex-cash-magnet-09-30-2026.pdf).

## Persisted-source qualification

The worker acquired the public PDF, stored it in one encrypted SQLite qualification database, closed and reopened the database, read the source and reward candidate back, then replayed the captured response unchanged. The separate marketing route failed closed on product mismatch. The PDF captured on 2026-12-13 reports an issuer issue date of 2026-09-30, a fresh fetch, and a stale edition. It yielded one reward-rate candidate, two exclusion candidates, and five refund-treatment candidates. It yielded no effective dates, enrollment requirement, personal eligibility, or expiration candidates. The stale source is not used for calculations. One synthetic benefit draft was created from the catalog record, but zero benefit outlines matched this PDF.

Synthetic owner-effort counters: zero manual record-creation actions and zero qualification interactions; one personalized applicability decision remains. Elapsed time savings were not measured, so no household effort reduction is claimed.

## All-in-scope source run

The pinned `opencard-db@0.4.2` catalog contains 428 products, of which 240 supported product scenarios with benefit outlines entered this source run; seven were excluded because only archived product evidence was indexed. The worker used synthetic private databases and public source URLs. All 240 databases were closed and reopened before readback.

The bulk capture ran before the targeted PDF whitespace and billing-cycle refinement above. Its acquisition, replay, outline, and benefit-field aggregates are retained as a separate coverage snapshot; the subsequently corrected Cash Magnet document was requalified independently under parser v83. Do not interpret the bulk row's quarter-only date extraction as the final Cash Magnet result.

The run attempted 344 public source requests, persisted 301 successful snapshots, and failed closed on 43 requests. It replayed all 301 captured successful requests unchanged. Twenty-seven of 240 product scenarios had no successful source in this capture. Of 1,774 synthetic benefit drafts, 1,066 benefit outlines received a source passage; passage precision and recall were not independently adjudicated.

Across 39,028 benefit-field slots, 2,838 had candidates (7.27%), 44 were stale, 1,350 remained unknown despite candidates, and 36,190 had no candidates. Card reward reconciliation found 489 fresh comparable candidates, of which 9 had explicit effective dates and 480 did not. It reported five unresolved source-variant groups and no exact-structure disagreement; neither result measures semantic correctness. Twenty-six public welcome-offer candidates had unknown account applicability and no explicit dates.

The automatic-draft counters are fixture behavior, not household automation: zero manual record creation actions and zero scripted owner interactions do not measure time saved. Actual card discovery, held-account terms, personalized benefit eligibility, merchant matching precision, exception frequency, and realized household value remain unqualified.

## Verification

- 430 wallet, purchase, and persisted source/job tests passed, including Amazon enrichment and duplicate-safe replay, source-change review actions, payment identity, return-date conflicts, and refund-to-wallet/bonus effects.
- The targeted official-source parser test passed. The wallet-and-purchase typecheck and optimized production build passed.
- Rendered synthetic source status passed once in Chromium desktop and once in WebKit mobile. Both screenshots show the exact issue date, per-billing-cycle candidate, stale edition, unknown account applicability, and calculation exclusion.
- Frozen-bundle integrity passed with 638 wallet IDs and 971 unique requirements; release mapping passed with R1=794, R2=142, R3=35.
- Stable production and R0 deployment were unchanged. All original requirements remain deferred exactly as specified; R1–R3 remain deferred.

## Evidence

- `evidence/logs/a1-w1-cash-magnet-source-persistence-v83-2026-12-13.json`
- `evidence/logs/a1-w1-issuer-benefit-all-catalog-v83-2026-12-13.json`
- `evidence/logs/a1-w1-automation-regression-v83-2026-12-13.json`
- `evidence/logs/a1-w1-wallet-exact-edition-e2e-v83-2026-12-13.json`
- `evidence/logs/a1-w1-wallet-purchases-unit-v83-2026-12-13.log`
- `evidence/logs/a1-w1-wallet-exact-edition-e2e-v83-2026-12-13.log`
- `evidence/screens/wallet-exact-edition-chromium-desktop.png`
- `evidence/screens/wallet-exact-edition-webkit-mobile.png`
