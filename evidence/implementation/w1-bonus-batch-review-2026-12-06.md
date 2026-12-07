# W1 issuer bonus batch review — 2026-12-06

## Change

In the isolated `codex/a1-w1-automation-foundation` candidate, an issuer transaction candidate now has one explicit `Eligible` or `Exclude` choice and the offer review has one save action for selected choices. An unselected transaction remains unknown. Each observation still goes through the existing owner-scoped bonus API, which revalidates the active source, exact linked card, confirmed offer dates, and candidate facts. Writes are sequential and each observation retains its deterministic idempotency identity. A partial failure leaves failed and unprocessed choices selected for retry; successful writes are removed from the pending set. A stale or revoked candidate is cleared with a refresh instruction.

The initial state has no save footer; it appears after the owner selects at least one decision. An explicit source refresh clears unsaved choices. Post-save refreshes preserve only choices whose full transaction facts are unchanged; changed or missing observations require a fresh decision. Desktop presents each choice beside its transaction. Mobile uses full-width 42px decision targets and keeps batch save above the bottom navigation.

## Synthetic measurement

The three-candidate browser fixture selected two decisions and left the third unknown. A forced transient failure after the first successful save produced three POST attempts for two unique records; retry reused the same deterministic record reference and did not duplicate the first record. The untouched candidate was never posted.

Decision interaction count for `N` chosen observations is now `N` choices plus one save, versus the prior two actions per observation (review checkbox plus per-row decision): for the tested `N=2`, 3 actions rather than 4 (25% fewer). The shared issuer-history loader scans up to 25,000 locally stored observations; the E2E fixture did not qualify rendering or batch interaction cost at that scale, so no maximum-scale interaction claim is made. A retry adds an action only for the failed batch. This measures UI actions in a synthetic review, not real household time or live issuer data. Eligibility still requires the owner's decision; no transaction or offer coverage is implied.

The review copy previously said the source checked at most 100 recent observations, which no longer matched the bounded 25,000-row loader. The screen now describes the bounded local scan and keeps provider and statement coverage explicitly unknown. E2E fixtures use the current `stored_history_scanned` state shape.

## Qualification evidence

- `tests/e2e/wallet-bonuses.spec.ts`: full six-test offer/reconciliation screen, 24/24 across Chromium and WebKit desktop/mobile; includes partial failure, stable retry ID, untouched unknown, and mobile overflow checks.
- `evidence/logs/a1-w1-bonus-batch-release-e2e-2026-12-06.log`
- `evidence/logs/a1-w1-bonus-batch-final-serialized-typecheck-2026-12-06.log`
- `evidence/logs/a1-w1-bonus-batch-release-unit-2026-12-06.log`: 489/489.
- `evidence/logs/a1-w1-bonus-batch-final-build-2026-12-06.log`
- Render captures: `evidence/screens/wallet-bonus-issuer-batch-selected-{chromium,webkit}-{desktop,mobile}.png`.

The 971-requirement release scope and 638 wallet requirement register remain unchanged. This candidate is not deployed; production R0 household qualification is still open.
