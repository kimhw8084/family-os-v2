# v73 Bank of America Premium Rewards disclosure and offer integration

Date: 2026-12-13 (America/Chicago)
Branch: isolated `codex/a1-w1-automation-foundation`; stable production unchanged.

## Change

Pinned Bank of America's exact [Premium Rewards product disclosure](https://secure.bankofamerica.com/apply-now-services/credit-cards/rest/get-disclosures/v1/usa/show-in-browser?cId=4079490&isMobile=true&locale=en_US&poCd=57) only to the Premium Rewards product. The Premium Rewards Elite sibling is rejected by the exact-product scope regression. The existing product benefits page and product page remain in the source set.

The PDF reward headings now remain separate tier sections. The parser extracts the 1.5 and 2 point-per-dollar clauses rather than merging adjacent lines into one 1.5 rate. It preserves the source's account-open, refund, reward-exclusion, and closure/expiration clauses. An APR index date does not become the source edition or benefit-effective date.

Public acquisition offers now preserve day-based windows separately from month-based windows. This source's offer is persisted as an unconfirmed owner review candidate with `windowDays: 90`, not as a guessed three-month duration or an accepted household bonus. The issuer review remains private and deterministic; eligibility, accepted offer, and personalized dates are unknown.

## Actual public-source worker qualification

The worker fetched all 3 pinned source URLs successfully and persisted 3 source snapshots. It prepared/projected 7/7 synthetic benefit drafts and matched 2/7 benefit outlines from the acquired sources. The 2 matches are the $100 calendar-year airline incidental credit and the $100 airport-security credit every four years. The airline amount remains an unselected maximum-accumulation schedule candidate; five other outlines have no matched passage.

The worker extracted one public welcome-offer candidate: 60,000 points, $4,000 minimum spend, a 90-day window, no public start/end date, unknown applicability, and no source edition date. It persisted one private bonus-review record with `ownerConfirmedTerms: false`. Card reward evidence includes three rate clauses (1.5, 2, and 1.5 points per dollar), refund treatment, one account-open eligibility clause, one reward-exclusion clause, and one closure/expiration clause. Reward effective dates remain unknown. The extra 1.5 clause is retained as a separate clause because the source describes fallback processing for some travel-coded transactions; it is not collapsed into an asserted household earn rate.

The replay probe made no new source attempt and created no duplicate bonus review. These records were written to the qualification database for a synthetic card and closed with the qualification fixture; they are not household records. Zero manual creation actions and zero qualification-owner interactions are harness measurements, not evidence of owner-time savings. No independent source adjudication or actual cardholder term verification was performed.

## Verification

- Focused exact-product parser, scope, day-window, and persisted-review tests: passed.
- Full Node 26.13 suite: 667/667 passed; zero skipped.
- Typecheck: passed.
- Bundle check: passed; all 638 wallet IDs and 971 total requirement/test IDs preserved.
- Release-scope mapping: 971/971 verified (R1 794, R2 142, R3 35).
- Sanitized acquisition and persistence evidence: `evidence/logs/a1-w1-bofa-premium-rewards-worker-v73-2026-12-13.json`.

This is a candidate-only source improvement. It does not qualify household automation or any R0 gate. Stable production remains unchanged; R1–R3 remain deferred.
