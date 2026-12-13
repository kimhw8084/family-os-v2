# v93 Wyndham Earner Business issuer-source qualification

## Scope

This isolated candidate closes one demonstrated issuer evidence gap for the Wyndham Rewards Earner Business card. It pins exact, product-scoped sources, normalizes one malformed official card-page link, adds the missing source-backed free-night discount benefit outline, and structures the public terms needed to review that benefit family. Stable production is unchanged.

The reviewed official sources are the [Wyndham Earner Card Perks page](https://www.wyndhamhotels.com/wyndham-rewards/earner-card-perks), the [Wyndham Rewards terms page](https://www.wyndhamhotels.com/wyndham-rewards/terms), the [Wyndham Rewards Earner Business card page](https://www.wyndhamrewardscreditcard.com/earner-business-card/), and the exact product-specific [Barclays terms route](https://www.barclaycardus.com/apply/action/tncContent?prodidreq=CBVVB82804). The observed Barclays redirect is allowlisted as a single route pair; its final destination is not scheduled a second time.

## Extracted facts and uncertainty

- The perks page states at least a 4% cardmember rate discount while the ordinary member discount is at least 2%. The parser retains the 4% cardmember candidate only and excludes the 2% ordinary-member amount from the card benefit.
- The same shared perks page describes a family-wide 10–25% redemption range and other Wyndham products' rates. These are not assigned to the Business card's numeric field. Only exact Earner Business passages and the product-specific Barclays terms route contribute Business-card redemption candidates.
- The rate varies by property and excludes certain compared rates. Primary-cardholder, open-account, Wyndham membership/login, and booking-channel conditions are retained as eligibility or merchant evidence.
- The business card's free-night redemption terms include different 10%/20% editions selected by account-opening date. The applicable date has not been provided for any household account.
- The $65 wholesale and $50 accounting-software credits are represented as annual statement-credit candidates with source-stated merchant-category-code conditions. The parser does not derive an exact date range from the calendar-year cadence.
- These public pages do not provide benefit-wide effective intervals for the extracted candidates. The terms page's general program effective date is not substituted for a card benefit's effective date. Account applicability and current calculated values remain unknown.

## Qualification measurements

The live source worker run at `evidence/logs/a1-w1-wyndham-live-source-qualification-v5-2026-12-12.json` used no issuer credentials or household data. A second run with the file-backed qualification harness is recorded in `evidence/logs/a1-w1-wyndham-file-backed-qualification-v50-2026-12-12.json`: it created a mode-restricted temporary directory, used an encrypted SQLite file with a locally generated ephemeral key, closed and reopened the database, read back the wallet records, then zeroed the key and removed the temporary directory. Four unique source snapshots succeeded, with five HTTP fetches including the pinned Barclays redirect, zero failed source acquisitions, and zero unrelated source exclusions. At least one passage matched each of the 11 catalog benefit outlines. It prepared/read back 11/11 drafts, applied 44 product-wide projections, persisted 55 wallet revisions, and stored four source snapshots. All 11 account applicability states remained unknown. The persisted free-night benefit has three Business-scoped candidates (20%, and the distinct 10%/20% account-opening editions); no Premier 25% or generic range entered its numeric field.

Synthetic owner interaction count: 0. Synthetic manual record creation actions: 0. Applicability confirmations still required: 11. These figures measure a seeded engineering fixture only; actual household interaction count, time saved, source coverage, match precision, card holdings, and benefit usage were not measured. Source snapshot `sourceAsOf` is unknown; a successful recent fetch does not establish effective-date coverage.

For the broader issuer catalog, the latest all-scope evidence remains materially incomplete: 298/330 public-source attempts succeeded; 1,087/1,773 benefit outlines matched; 2,861/39,006 structured term-field slots contained candidates; four source variant groups remain unresolved; none is independently corroborated; and personalized applicability remains unknown. This targeted source fix must not be generalized as issuer-wide completeness.

After this targeted fix, the refreshed all-scope run reopened 240 encrypted SQLite databases and measured 302/333 successful public-source attempts, 1,076/1,774 matched benefit outlines, and 2,825/39,028 candidate-bearing structured fields (7.24%). Of 266 fresh comparable card reward rates, 2 have explicit effective dates and 264 are undated; four source variant groups remain unresolved, none is corroborated, and all 1,774 personal applicability states remain unknown. The different outline and field totals reflect the current 11-benefit Wyndham catalog outline and newly fetched source set; this run does not show an improvement in broad structured-field coverage. The sanitized register is `evidence/logs/a1-w1-issuer-benefit-coverage-summary-v93-2026-12-12.json`.

## Verification

- Full Node 26.13 unit suite: 650/650, zero skipped — `evidence/logs/a1-w1-unit-v93-2026-12-12.log`.
- Focused issuer/catalog/payment/return regression files: 111/111 — `evidence/logs/a1-w1-issuer-purchase-regressions-v93-2026-12-12.log`.
- Wallet benefit browser E2E: 40/40 across Chromium and WebKit desktop/mobile — `evidence/logs/a1-w1-wallet-benefit-e2e-v93-2026-12-12.log`.
- TypeScript check, optimized production build, bundle check, and release-scope check passed — `evidence/logs/a1-w1-typecheck-v93-2026-12-12.log`, `evidence/logs/a1-w1-build-v93-2026-12-12.log`, `evidence/logs/a1-w1-bundle-v93-2026-12-12.log`, and `evidence/logs/a1-w1-release-scope-v93-2026-12-12.log`.
- Parser regression verifies source discount scope, eligibility, unknown effective dates, and exact product route boundaries. Existing merchant-identity matching and conflicting return-date draft tests remain passing in the focused and full unit suites.

## Release boundary

This is candidate-only engineering qualification from public sources and synthetic records. It does not complete R0 or qualify a household's private deployment, mailbox, card inventory, Amazon history, return/refund history, alerts, device install, backup recovery, or owner effort. The deployed release and all nine R0 gates are unchanged. The frozen 638 wallet requirements and all 971 original requirement IDs remain preserved; R1–R3 remain deferred.
