# Exact Amazon order update reconciliation — isolated A1/W1 candidate

Date: 2026-12-11 (America/Chicago)

Candidate: `codex/a1-w1-automation-foundation`, descended from the qualified candidate line based on `05d36ab`. Stable production is unchanged. This qualification uses synthetic mailbox messages and synthetic SQLite households only. Source coverage is explicitly `unknown`; the fixture is a software regression, not evidence of Amazon template frequency or household savings.

## Defect and behavior

An exact second-source Amazon order confirmation could be linked to an existing order by its exact order reference, but complementary date, money, item price, or deadline facts were discarded. Only the source link was retained. That made later, useful mailbox evidence fail to update an automatically observed order.

The purchase repository now reconciles source facts into the same canonical order only when the exact reference resolves uniquely, the order is still a pending automatic mailbox observation, every existing item is private and undecided, and all incoming facts carry the exact clean artifact ID and content hash. It fills only fields that were explicitly `unknown` and empty. It never replaces an existing fact. Item rows match by exact ASIN or exact normalized name with compatible unit ordinal; an ambiguous or unmatched unit is held as a conflicting source. Any disagreement in exact order totals, dates, currency, merchant, payment reference, item identity, or populated item facts remains a separate exception. A confirmed order, decided item, or ambiguous match is not edited.

Changes are encrypted under each existing record's AES-GCM context and recorded as versioned commands, audit entries, and outbox events. Newly discovered explicit but unverified return dates create one owner review cue without becoming a confirmed deadline or countdown. The source is rechecked for owner scope, clean scan, retention, batch identity, and mailbox authorization inside the write transaction after awaited encryption. Source references and command IDs make replay idempotent.

## Persisted outcomes

`tests/fixtures/amazon-order-update-lifecycle-v1.json` is an authored, three-message fixture used by the Gmail worker/SQLite integration in `tests/platform/gmail-oauth.test.mjs`:

1. A sparse HTML order provides an exact product ASIN but no purchase date or price.
2. A later exact-reference confirmation fills the order date, order total, currency, and per-unit item amount without making a second order or losing the earlier ASIN.
3. A later return message matches the exact order and item evidence as unverified. It has no canonical return effect until the owner chooses the item's outcome.

Measured on this fixture: **3/3** messages fetched and clean-scanned, **1** canonical order, **1** exact order update, **6** new order/item facts persisted, **1** owner disposition decision, **0** manual record-entry actions, and **3/3** duplicate messages suppressed on replay. The source coverage remains unknown. The owner choice remains necessary; no external merchant action is submitted. The data points describe this deliberately small synthetic scenario only.

`tests/purchases/repository.test.mjs` also qualifies a two-unit exact-order update through the repository. Three order-level fields and three line-item units are populated; a new explicit return date queues one review action, stays unverified, and does not create a countdown. Replay produces no second enrichment or review task. A conflicting order total and a richer update arriving after owner confirmation are each retained as non-automatic exceptions; neither overwrites the original order. A separate run reopens the enriched rows through real AES-GCM envelopes and confirms the values are not stored as plaintext. A write-boundary test deletes source retention during asynchronous encryption and verifies that no import or order commits.

## Qualification

- Focused repository enrichment, worker, conflict, and retention regressions: passed.
- Full Node 26.13 unit suite: **576/576 passed**, zero skipped. Log: `evidence/logs/a1-w1-full-unit-amazon-enrichment-2026-12-11.log`.
- TypeScript typecheck and optimized Next.js build: passed. Logs: `evidence/logs/a1-w1-amazon-enrichment-typecheck-2026-12-11.log` and `evidence/logs/a1-w1-amazon-enrichment-build-2026-12-11.log`.
- Frozen bundle verifier: passed; **638 wallet IDs / 971 total requirement IDs** preserved. Log: `evidence/logs/a1-w1-amazon-enrichment-bundle-2026-12-11.log`.
- Deferred release-scope integrity: passed; R1/R2/R3 remain **794/142/35**. Log: `evidence/logs/a1-w1-amazon-enrichment-scope-2026-12-11.log`.
- `git diff --check`: passed.

No user interface changed, no live mailbox was connected, and no household data, physical device, actual return/refund, source coverage, or production behavior was qualified. Broader catalog/source breadth, benefit and bonus accuracy, return-deadline recall, refund reconciliation accuracy, and household owner effort remain unmeasured. The stable production release and all R0 gate states are unchanged. R1–R3 remain deferred.
