# Amazon HTML lifecycle item evidence — 2026-12-07

## Change

The isolated A1/W1 candidate now reads a bounded set of item links from an authorized mailbox message's HTML alternative as well as from order-confirmation HTML. It accepts only fully qualified HTTPS links on amazon.com, www.amazon.com, or smile.amazon.com, with a product ASIN in /dp/, /gp/product/, or /gp/aw/d/. Query strings are not retained.

For a delivery or return event, HTML contributes an item ASIN only when the message also contains exactly one explicitly labelled item/product name and its normalized title matches the link's visible anchor title exactly. A unique matching ASIN stays unverified and retains the source artifact hash, capture metadata, and HTML anchor ordinal. Multiple links with different ASINs, or a conflict with an ASIN explicitly bound to the event line, produce conflicting_item_asin_evidence. Relative links do not acquire an assumed Amazon origin. No sender is authenticated; no eligibility, method, deadline window, refund, return case, or merchant action is inferred.

When a uniquely matched order later receives an exact item-level return observation, the existing workspace can surface its explicit authorization/completion dates as unverified evidence after the owner chooses “return” for that item. The owner still controls the keep/return decision and any return submission. Replayed source messages remain idempotent.

In the one synthetic integrated return journey, the owner makes one necessary item disposition choice; the order is already pending review, and the item ASIN plus both explicit date candidates are not retyped or manually associated. No return case is submitted. This scenario count demonstrates where work is removed in that fixture only; it is not household owner-effort evidence.

## Qualification

- Three synthetic HTML lifecycle fixtures: candidate classification 3/3, checked fact precision 1.00, explicit field completeness 1.00, expected-reason accuracy 1.00, deterministic replay 3/3.
- Two deliberate conflicting-item cases remain exceptions (2/3); no conflicting ASIN is selected.
- The synthetic Gmail worker / encrypted SQLite integration imports one order and one later HTML return message, persists exact item provenance, correlates both to one order and surfaces two unverified date candidates after the owner-controlled item choice. Reprocessing creates no extra order review or lifecycle event; two source messages produce two unique observations. It creates no return case and submits no merchant action.
- Full Node 26.13 unit suite: 547/547, zero skips. The focused import/mailbox suites: 83/83, zero skips.
- Edited return-date drafts were rechecked in unit tests (9/9 including exact-merchant payment matching) and the conflict-clearing browser workflow passed Chromium/WebKit desktop/mobile (4/4).
- Independent payment matcher fixtures remain 2/2 exact unique matches, 1 ambiguous, 6 none, 3 unavailable, 0 false suggestions; the matcher compares merchant identity itself.
- TypeScript typecheck and optimized Next build pass. Bundle integrity confirms 638 wallet IDs / 971 total requirements; the scoped-release map check and git diff --check pass.

Logs: evidence/logs/a1-w1-amazon-html-lifecycle-measurement-2026-12-07.log, evidence/logs/a1-w1-amazon-html-lifecycle-focused-tests-2026-12-07.log, evidence/logs/a1-w1-amazon-html-lifecycle-full-unit-2026-12-07.log, evidence/logs/a1-w1-return-draft-payment-matcher-recheck-2026-12-07.log, evidence/logs/a1-w1-return-draft-conflict-e2e-2026-12-07.log, evidence/logs/a1-w1-amazon-html-lifecycle-bundle-2026-12-07.log, and evidence/logs/a1-w1-amazon-html-lifecycle-scope-2026-12-07.log.

## Limits

This is a synthetic engineering result, not a live mailbox precision or coverage result. The lifecycle fixture set is intentionally small and conflict-heavy; its 2/3 exception rate is not representative of a household. One encrypted test database proves the persistence path only. It does not qualify source freshness, household coverage, actual owner effort, real deadlines, return completion, refunds, or financial effects.

The separate broader Amazon order baseline remains 4/7 automatically persistable messages and 84/200 (42%) populated normalized fields. Actual mailbox authorization and history reconciliation are still required to measure household coverage, field completeness, false matches, exception volume, and saved effort. Stable production remains unchanged; this candidate is isolated and R0 remains open.
