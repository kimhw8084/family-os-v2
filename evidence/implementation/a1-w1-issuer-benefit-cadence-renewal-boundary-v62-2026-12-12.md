# Issuer benefit cadence and renewal boundary (parser v62)

## Defect and correction

An all-catalog source readback showed that the parser treated the phrase “account anniversary year” as renewal evidence even when the issuer only used it to define an allowance period. A merchant's own subscription auto-renewal and a delayed transaction allocation could also appear in the card-benefit renewal field. That mixed lifecycle fields and made some candidate benefit records claim renewal without an explicit issuer renewal action.

Parser v62 records benefit renewal only when the source contains an explicit renewal term. Anniversary/year cadence remains in the cadence field, transaction posting and expiry clauses stay in their existing evidence fields, and the unrelated subscription-renewal clause remains excluded from the card-benefit renewal field. The existing exact amount-schedule boundary also remains: monthly/quarterly allowance cadence is read from the exact monetary schedule, while missing or conflicting component schedules stay unselected.

## Source-backed qualification

The targeted Chase Disney Inspire run fetched its pinned public source, automatically prepared, persisted, and projected all 3 catalog benefit drafts, then closed/reopened its encrypted file-backed database before readback. It preserved a $10 monthly streaming-credit schedule, a 200-unit Disney Rewards Dollars anniversary award, and a $100 anniversary-year ticket credit as distinct monetary/reward units. It did not coerce reward dollars to USD, leak neighboring redemption terms, or attach streaming terms to the separate Disney Premier product. The source does not establish the account's benefit-wide effective dates or household applicability; all three remain unknown. No owner interaction was needed to create the candidates, but personalized term decisions and time saved are unqualified.

The parser v62 all-scope run closed/reopened 240 encrypted databases. It attempted 332 pinned official-source acquisitions; 301 snapshots persisted and 31 failed closed. At least one passage matched for 175/240 scoped products and 1,102/1,774 benefit outlines. Candidate values exist in 2,876/39,028 structured fields (7.37%); 45 candidate-bearing fields are stale. Only 2/254 fresh comparable reward rates have an explicit effective date, four source-variant groups are unresolved, zero rule groups are corroborated, and all 1,774 personalized applicability states remain unknown. Source page content can change between sweeps, so the small aggregate differences from v61 are not claimed as parser-only accuracy gains.

The sanitized count-only report is `evidence/logs/a1-w1-issuer-benefit-coverage-summary-v62-2026-12-12.json`. It excludes source URLs and excerpts. The full qualification output is kept in temporary local storage only.

## Automation and owner-effort evidence

The separate Amazon synthetic measurement remains at 26 fixture cases with fixture-oracle precision/recall/completeness of 1.0; this is not independent adjudication of real mailbox content. Eight of twelve synthetic order cases meet automatic observation criteria. The normalized rows populate 174/417 broad order/item field slots (41.73%), and 15 keep/return choices plus approximately 3 order-confirmation checks remain owner-controlled. Four order cases remain exceptions. A separate encrypted worker replay test read back 8 automatically observed orders, 11 review candidates, and 21 lifecycle event candidates after database reopen; all 26 messages deduplicated on replay. No source coverage or real household time savings is established. See `evidence/logs/a1-w1-amazon-automation-measurement-v61-2026-12-12.json` and `evidence/logs/a1-w1-amazon-lifecycle-db-reopen-v61-2026-12-12.log`.

## Verification

- Focused cadence, renewal, exact-product, and encrypted persistence regressions: 7/7 passed.
- Full Node 26.13 suite: 653/653 passed, zero skipped.
- `npm run typecheck`, `npm run build`, `python3 tools/check_bundle.py`, and `npm run release:scope:check` passed; all 638 wallet requirements and 971 original requirement IDs remain preserved.
- The existing benefit catalog review interaction was exercised in Chromium desktop and WebKit mobile at v61; this v62 change does not alter UI code.
- The source-review findings on stale edited return dates and exact merchant payment matching remain covered by full-suite regressions; stable production, R0 status, and nine R0 gates were not changed.

## Remaining boundary

This fixes one demonstrated term classification error and rechecks the live source pipeline; it does not provide broad issuer intelligence. Candidate-bearing field coverage is still 7.37%, explicit reward effective dates are rare, personal applicability is unknown, and no human passage precision or household-effort baseline has been measured. Amazon extraction and lifecycle evidence are synthetic, with unknown live source coverage. Keep all R0 gates and production deployment status unchanged; do not enable unverified personalized financial calculations.
