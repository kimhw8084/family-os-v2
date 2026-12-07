# Amazon exception queue — 2026-12-06

## Candidate behavior

The isolated Orders screen now has a server-filtered **Needs attention** queue. It includes an import review only when an order still requires owner confirmation or the import records stale facts. Ordinary unknown fields alone do not make a review an exception; those observations remain in **All orders**. The UI states that distinction, preserves the queue in the URL, and resets pagination/detail state when the queue changes.

The query remains owner-scoped, keyset-paginated, and cache-private. A cursor is bound to its queue; changing queue or using a cursor whose anchor no longer qualifies is rejected. Automatic observations with unknown fields are therefore not incorrectly pulled back into the exception queue. This does not change import classification, owner decisions, source coverage, or persisted purchase facts.

Existing Amazon archive comparison remains the batch reconciliation flow. The new queue helps owners locate unresolved imports; it does not bulk-confirm orders or make item keep/return choices.

## Verification

- Purchase repository and review-queue suite: **26 passed, 0 failed, 0 skipped**, including a real SQLite fixture that proves owner-confirmation/stale selection, ordinary-unknown exclusion, stable queue pagination, cross-queue cursor rejection, all-orders visibility, and household member isolation. Log: `evidence/logs/a1-exception-queue-unit-2026-12-06.log`.
- Orders interaction: **4 tests per profile, 16 executions total**, Chromium and WebKit desktop and iPhone-sized mobile. The synthetic flow switches both queues, confirms an automatic observation with unknown fields is excluded from Needs attention, restores All orders, and checks document width. Log: `evidence/logs/a1-exception-queue-e2e-2026-12-06.log`.
- TypeScript check passed: `evidence/logs/a1-exception-queue-typecheck-2026-12-06.log`.
- Rendered queue screenshots: `evidence/screens/purchase-exception-queue-{chromium-desktop,webkit-desktop,chromium-mobile,webkit-mobile}.png`; restored full queue screenshots: `evidence/screens/purchase-all-review-queue-{chromium-desktop,webkit-desktop,chromium-mobile,webkit-mobile}.png`.
- `git diff --check` passed.

All records and browser responses in this qualification are synthetic. Actual source exception rates, source coverage, owner time, and household effort reduction remain unknown. This change is isolated and undeployed; the production release, live data, and R0 gates are unchanged.
