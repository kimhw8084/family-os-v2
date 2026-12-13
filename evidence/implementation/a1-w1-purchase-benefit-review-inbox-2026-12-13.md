# A1/W1 posted benefit-purchase review task

Date: 2026-12-13 (America/Chicago)  
Branch: isolated `codex/a1-w1-automation-foundation`; stable production unchanged.

## Automatic chain

The source worker already stores authorized issuer observations, and the benefit matcher already exposes exact merchant candidates after an owner confirms the benefit rule. The persistent issuer reconciler now turns the current set of unique, posted exact purchase candidates into one private action per benefit. The action links to the matching benefit workflow; it does not include a raw transaction reference or date, infer eligible spend, apply an allowance amount, or create a benefit-use record. Pending, ambiguous, conflicted, stale-authorization, and non-exact candidates remain outside the task. A complete scan withdraws the prior task when source evidence changes; replay does not duplicate it. Recording an owner-confirmed exact applied amount removes that observation and refreshes the outstanding review.

## Qualification result

The synthetic encrypted database fixture contains four recurring exact merchant purchases and one owner-configured benefit match. The workspace exposes 4/4 candidates; a persistent worker tick creates one grouped action; the action remains private and links to the correct benefit. A changed observation replaces the prior source-version task, unchanged replay adds none, and the task is withdrawn after the owner records the exact applied amount. A second worker test crosses the 25,000-observation bound, introduces a fifth current purchase while older history remains unchecked, and confirms that the existing live workflow route is reused instead of multiplying open tasks. This represents workflow triggering and grouping, not automatic benefit-use determination.

No live transaction data or household effort was used. One benefit rule and its exact merchant descriptor still require owner confirmation. An owner must confirm the actual amount applied to the benefit; no auto-recorded use, savings, precision, or time saving is claimed. Issuer provider coverage remains unknown. Purchase evidence remains visible on the benefit screen even if the inbox task is acknowledged.

## Rendered interaction and verification

- Chromium and WebKit, desktop and mobile: 4/4 passes. Each browser flow configures the synthetic exact match, runs the real persistent reconciler, opens the single inbox task, and verifies all four purchase candidates on the linked workflow.
- Screens: `evidence/screens/issuer-purchase-review-inbox-*` and `evidence/screens/issuer-purchase-review-workflow-*`.
- Full Node 26.13 suite: 668 passed, 0 failed, 0 skipped (`evidence/logs/a1-w1-benefit-purchase-review-full-unit-2026-12-13.log`). Focused reconciler/action-center suites: 13 passed; truncated-history replay regression: 1 passed.
- Typecheck and optimized production build pass. Bundle validation preserves 638 wallet IDs and 971 requirement/test mappings; release-scope validation maps 971/971 IDs.
- Reproducible browser log: `evidence/logs/a1-w1-benefit-purchase-review-e2e-2026-12-13.log`; focused high-volume regression: `evidence/logs/a1-w1-benefit-truncated-history-test-2026-12-13.log`.

The merchant identity check inside exact payment matching and the stale return-date evidence invalidation remain covered by their existing focused regressions. This candidate is undeployed; R0 and live-household qualification are unchanged.
