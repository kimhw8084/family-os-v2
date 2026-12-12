# A1/W1 issuer benefit intelligence — v42 engineering evidence

## Candidate changes

This isolated candidate expands exact-product source discovery for the consumer American Express Platinum page with seven additional benefit outlines. The outlines trigger replay-safe encrypted draft preparation, while amounts, cadence, enrollment, effective dates and personalized applicability remain unknown until source evidence and owner review support them.

Issuer parsing now prefers the matching detailed benefit section, keeps headline annual totals separate from a body sentence's recurring schedule, preserves dated restrictions as clauses rather than benefit-wide dates, extracts exact membership and purchase-domain constraints, and parses decimal dollar amounts without truncation. A reproduced `$12.95` → `$12` error is covered by parser assertions. The persistent worker keeps an amount schedule's own effective dates and does not copy benefit-level dates over them. Parser version: `issuer-benefit-intelligence@41`.

The return-date conflict browser test now scrolls its checkbox into the emulated iPhone WebKit layout viewport after a filled text control shrinks `innerHeight`, then performs the ordinary pointer check. This is a test harness adjustment; application state and matching thresholds were not changed for that browser quirk.

## Representative public-source run

The sanitized report at `evidence/logs/a1-w1-issuer-source-representative-v42-2026-12-12.json` was generated from 19 synthetic card records and publicly available issuer pages. All 19 file-backed SQLCipher databases were closed, reopened, and queried before readback. It prepared and persisted 104/104 benefit drafts, found source passages for 66/104 drafts, and acquired 37/39 attempted source URLs; two Chase requests failed. Passage matches are not an independently adjudicated accuracy measure.

| Measure | Result |
| --- | ---: |
| Catalog products / benefit-bearing products | 428 / 247 |
| Benefit products with an allowlisted URL candidate | 240 / 247 |
| Products without an allowlisted candidate | 7 |
| Sampled structured field slots with candidates | 296 / 2,184 (13.6%) |
| Sampled slots without candidates | 1,888 |
| Stale slots / candidate-bearing but unknown slots | 67 / 88 |
| Observed or disputed slots | 141 |
| Fresh comparable reward-rate candidates with an explicit effective date | 0 / 40 |
| Sampled products with personalized applicability unknown | 37 / 37 |

For consumer Platinum, 13/13 draft outlines had a matching source passage. Extracted candidates included 20 amount schedules, two cadence clauses, five enrollment clauses, 19 merchant constraints, eight eligibility clauses, five exclusions and seven renewal clauses. No benefit-wide effective dates or expiration candidates were extracted. All 13 personalized applicability values remained unknown. The report includes candidates, not completeness or correctness; all 11 of 13 benefit schedules with any amount evidence still have unknown schedule state because terms were not uniquely resolved.

Reward-source reconciliation found 40 fresh comparable candidate rates and no explicit effective dates, excluded 21 non-current revisions, and retained one unresolved same-source rate-variant group. It observed no cross-source disagreement. Zero disagreements in this sample is not evidence that sources agree generally.

The fixture required zero record-creation actions and zero scripted owner interactions after synthetic cards had already been seeded, while leaving 104 personalized applicability decisions. Card discovery, household account authorization, transaction-to-benefit use, actual owner effort and time saved were not measured. No household data or external financial or merchant action was used.

## Verification

- Full Node 26.13 suite: 616/616; zero failures, cancellations or skips. `evidence/logs/a1-w1-full-unit-v42-final-node26-2026-12-12.log`.
- Focused issuer-field tests: 4/4; source amount, cadence, enrollment, exclusions, merchant, renewal and narrow-date regressions. `evidence/logs/a1-w1-benefit-issuer-field-coverage-v42-2026-12-12.log`.
- Card-discovery-to-benefit-preparation E2E: 8/8 across Chromium/WebKit desktop/mobile. `evidence/logs/a1-w1-card-benefit-chain-e2e-v42-4browser-2026-12-12.log`.
- Refreshed edited return-date conflict and adjacent date flows: 24/24 across Chromium/WebKit desktop/mobile. `evidence/logs/a1-w1-return-draft-conflict-e2e-v42-final-4browser-2026-12-12.log`.
- Exact merchant-bound payment matcher: 5/5, including missing and mismatched merchant identity. `evidence/logs/a1-w1-merchant-exact-match-unit-v42-2026-12-12.log`.
- Optimized build and TypeScript check pass; frozen bundle preserves 638 wallet IDs and all 971 requirements; release scope remains R1=794/R2=142/R3=35. See the corresponding `*-v42-2026-12-12.log` files in `evidence/logs/`.

Stable production and all R0 gate statuses are unchanged. This is synthetic/public-source engineering qualification, not actual household automation or R0 controlled-use qualification. Real card and mailbox authorization, household coverage, independent source adjudication, physical recovery, device notification and observed owner effort remain open. R1–R3 stay deferred; all 971 original requirements remain preserved.
