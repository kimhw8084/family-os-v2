# A1/W1 issuer reward-tier reconciliation — v82

This is isolated candidate engineering evidence. Stable production and R0 gate status are unchanged. The original 971-ID specification and 638 wallet requirements remain intact; R1–R3 remain deferred.

## Change

- The exact Amex Gold product route now binds official detail clauses for 4X restaurant and U.S. supermarket rewards to their matching annual caps and explicit 1X post-cap rates. It requires the nearby category label and the same previously extracted cap amount; unrelated base rates are not used as post-cap evidence.
- Issuer multiplier candidates now participate in cross-source comparison. Reward measures include the headline and post-cap multipliers, cap boundary, cadence, and currency. Calendar cap cadence is part of the comparison identity, so an annual cap cannot silently merge with a monthly cap.
- Conflict and variant review now renders source-stated multiplier values and their cap/post-cap schedules. It continues to mark dates and household applicability unknown and never selects a rate for household calculations.
- The selected-source report includes multiplier tier transitions and evidence clauses, in addition to per-source rate counts.

## Public-source persistence qualification

The 3-product run used synthetic owners/cards, official public issuer sources, encrypted SQLite, database close/reopen/readback, and one unchanged replay per successful source. No household data, credentials, or external financial/merchant actions were involved.

| Product | Source attempts | Persisted drafts | Benefit passages matched | Successful-source replay |
| --- | ---: | ---: | ---: | ---: |
| American Express Gold | 2/2 | 8/8 | 8/8 | 2/2 unchanged |
| U.S. Bank Business Altitude Power | 2/3; one product mismatch rejected | 4/4 | 0/4 | 2/2 unchanged |
| U.S. Bank Business Leverage | 2/3; one product mismatch rejected | 4/4 | 0/4 | 2/2 unchanged |
| **Total** | **6/8 success; 2 fail closed** | **16/16** | **8/16** | **6/6 unchanged** |

All three encrypted databases reopened before readback. Replays added no source snapshots and did not change benefit draft counts. The two U.S. Bank mismatch routes were rejected as `issuer_source_product_mismatch`; their two product-rule and FAQ sources per product passed the exact-product checks.

The public Amex Gold product page produced two scoped annual transitions:

- restaurants: 4X through $50,000 per calendar year, then 1X;
- U.S. supermarkets: 4X through $25,000 per calendar year, then 1X.

These are public-source candidates. The issuer page has no explicit effective/edition date, and household account applicability remains unknown. [American Express Gold Card](https://www.americanexpress.com/us/credit-cards/card/gold-card/)

Across six persisted program snapshots, 20 reward-rate candidates were acquired. The comparison counted 18 fresh comparable candidates; all 18 were undated, with no source disagreements and six exact-rule corroboration groups. No welcome-offer candidate was found in this selected run. All six source captures leave effective-from/effective-to unknown. Program-term field counts and source clauses are in the selected JSON evidence.

The qualification reports 16 automatically persisted benefit drafts and zero manual record-creation actions. Its zero owner interactions come from preseeded fixtures and are not household-effort results. Personalized applicability remains unknown for all 16 drafts; no independent human adjudication of the captured passages, owner time saved, or financial value was measured.

## Verification

- `tests/wallet/issuer-benefit-intelligence.test.mjs`: 109 passed, 0 failed, 0 skipped. Includes 4X-versus-5X and 1X-versus-2X post-cap source disagreement regressions.
- Focused lifecycle suite for transaction reconciliation, benefit candidates, bonus candidates, payment matching, and return-date drafts: 28 passed, 0 failed, 0 skipped.
- The complete wallet-benefit catalog E2E file passed 11/11 in Chromium desktop and 11/11 in WebKit mobile. It covers the rendered cap schedules, multiplier disagreement review, source-clause details, and existing lifecycle screens.
- The new schedule/conflict browser cases passed again with Axe accessibility scans: 2/2 on Chromium desktop and 2/2 on WebKit mobile, with zero reported violations.
- TypeScript check, `tools/check_bundle.py`, and release-scope mapping passed; bundle verification reports the preserved 638 wallet IDs and 971 requirement/test mappings.
- Screenshots: `evidence/screens/card-reward-amex-post-cap-chromium-desktop.png`, `evidence/screens/card-reward-amex-post-cap-webkit-mobile.png`, `evidence/screens/card-reward-multiplier-conflict-chromium-desktop.png`, and `evidence/screens/card-reward-multiplier-conflict-webkit-mobile.png`.

## Cross-module workflow qualification

The persistent worker poll sequence acquires authorized mailbox and issuer observations, applies purchase-to-wallet effects, reconciles authorized issuer transactions and discovered cards, prepares purchase payment recommendations, refreshes issuer benefit drafts, creates reminders and inbox projections, then delivers queued notifications. The isolated worker regression verifies this ordering, plus automatic private card discovery → benefit preparation → official-source acquisition and unchanged replay across the worker's successive polls. In the integrated lifecycle set, 170/170 tests passed; it includes 137 supported historical accounts persisted in bounded ticks, transaction/bonus/benefit reconciliation, missed-run/replay cases, refreshed issuer conflicts, return-date conflict invalidation, and exact merchant-bound payment matching. See `evidence/logs/a1-w1-integrated-lifecycle-v82-2026-12-13.log`.

The cross-module browser run passed seven selected purchase workflows in Chromium desktop and WebKit mobile (14/14 total): order ingestion and owner-only item decisions, sparse fields staying unknown, conflicting return deadlines staying unresolved, refreshed evidence clearing a stale date draft, display of an owner-imported return artifact, refund reversal restoring bonus and purchase actions, and a unique exact-source/amount refund suggestion that still requires owner confirmation. See `evidence/logs/a1-w1-purchase-cross-module-e2e-v82-2026-12-13.log`. These are synthetic, encrypted-database engineering fixtures; they do not establish authorized household source coverage, actual record completeness, or owner-time savings.

## All-in-scope public-source run

To avoid extrapolating from the selected sample, the v82 parser was run against all 240 supported synthetic product scenarios. Every encrypted database closed, reopened, and read back successfully. The worker attempted 345 source URLs (312 pinned catalog candidates plus 33 issuer-linked sources): 318 succeeded and persisted; 27 failed closed. There were successful sources on 225/240 products and none on 15/240. The worker replayed all 318 successful source captures unchanged. This establishes persistence and idempotent replay coverage for this run, not source accuracy.

It matched 1,108/1,774 benefit outlines (181/240 products). That is passage coverage only; no independent human precision/recall adjudication was performed. Candidate values appeared in 2,963/39,028 instrumented field slots (7.59%). The report records 1,408 unknown slots that still carry candidates, 36,065 without candidates, and 44 stale slots. Effective-from, effective-to, and enrollment-deadline candidates appeared on only 4, 13, and 5 of 1,774 benefit drafts, respectively.

Across 318 source snapshots, 521 reward candidates were acquired, 508 were fresh-comparable, and only 8/508 had explicit effective dates; 500/508 remained undated. Five source-variant groups remain unresolved; there were 28 exact corroboration groups and zero reported source disagreements. The run parsed 33 welcome-offer candidates across 27 sources; none had explicit offer dates and all 33 had unknown personal applicability. It automatically created 25 synthetic bonus review drafts, but offer acceptance remains an owner decision. The issuer parser found 8 post-cap transitions across 5 products, including the Gold restaurant and supermarket tiers.

The report's 1,774 automatic drafts, 25 bonus review drafts, and zero manual-record-creation actions are seeded-fixture results. It records zero qualification-owner interactions because all card scenarios were preseeded; elapsed time saved and household value remain unmeasured. `sourceAcquisitionCoverage` failure counts, field-level coverage, and the qualified transition schedule are in the sanitized all-catalog JSON.

## Remaining limits

The all-catalog run measures candidate coverage, but it does not establish complete or accurate issuer terms. Fifteen products had no acquired source, benefit passages matched 1,108/1,774 outlines without human precision/recall review, 500/508 fresh reward candidates were undated, and all 1,774 personal applicability decisions remain unknown. Actual card discovery, live mailbox/order/transaction ingestion, household benefit utilization, bonus/credit/closure effects, owner effort, and realized savings remain unqualified. Production and R0 remain unchanged.

Detailed artifacts: `evidence/logs/a1-w1-selected-issuer-benefit-program-terms-v82-2026-12-13.json`, `evidence/logs/a1-w1-issuer-benefit-all-catalog-v82-2026-12-13.json`, `evidence/logs/a1-w1-issuer-benefit-intelligence-v82-2026-12-13.log`, `evidence/logs/a1-w1-lifecycle-reconciliation-v82-2026-12-13.log`, `evidence/logs/a1-w1-integrated-lifecycle-v82-2026-12-13.log`, `evidence/logs/a1-w1-purchase-cross-module-e2e-v82-2026-12-13.log`, `evidence/logs/a1-w1-wallet-benefit-catalog-e2e-v82-2026-12-13.log`, `evidence/logs/a1-w1-amex-reward-schedules-a11y-e2e-v82-2026-12-13.log`, `evidence/logs/a1-w1-typecheck-v82-2026-12-13.log`, and `evidence/logs/a1-w1-build-v82-2026-12-13.log`.
