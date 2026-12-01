# Shared implementation contracts v1

This is the frozen boundary for P1 and parallel module work. It supplements the binding root architecture and does not reduce any requirement.

## Identity and authorization

- Every authenticated request resolves to one active `user_id`, `household_id`, `membership_id`, and session version on the server.
- Roles are `owner`, `administrator`, `member`, and `read_only`; role alone never grants access to an owner's private source or record.
- Each record has an owner and an explicit visibility grant: `private`, `household_summary`, `household_full`, or a named-member grant. New/imported records default to `private`.
- A shared task can reference a private record. Its projection contains only task text, due state, and other explicitly granted fields. Loading the record, evidence, attachment, QR/label, export, search result, event, or notification requires a separate permission check.
- All reads and writes go through `packages/platform/authz`; do not use client filters as authorization. Recheck membership and grants for every request, event delivery, worker job, and attachment download. Return indistinguishable `404` for absent and unauthorized resource IDs.
- Mutations carry `expected_version` and an idempotency key. A repeated key returns the original result; a stale version returns `409` without writing.

## Data and money

- Stable UUIDs identify domain records. Source IDs are namespaced by provider and source account; never identify an account by card last four digits.
- Store money as integer minor units plus ISO-4217 currency. Unknown is `NULL` plus a typed reason; it is never zero. FX uses a versioned rational/decimal rate and source evidence.
- Points/units use exact decimal strings or scaled integers with explicit scale. No binary floating point is permitted in domain calculations.
- Order-level amount allocation uses largest remainder on integer minor units, ties by stable line/unit ID, and must sum exactly to the original amount. Missing components remain unknown.
- Ledger entries are append-only. Corrections and reversals add linked entries; no original financial evidence is deleted or overwritten.
- Return principal, noncash credit, fee, reward, realized saving, avoided loss, and estimate are distinct event types. A refund never becomes profit. Payment/refund evidence for one transaction cannot be booked twice.

## Dates, evidence, and source coverage

- Instants are RFC 3339 UTC. Date-only obligations are ISO `YYYY-MM-DD` with an IANA timezone if known; never coerce them into midnight UTC.
- Every deadline stores type, basis event, exact source/evidence, effective date, timezone, calculation policy version, and whether it is confirmed, estimated, stale, disputed, or unknown.
- Return request-by, ship/drop-off-by, receive-by, pickup, and refund-follow-up are separate obligations. Generic public policy cannot become item-specific confirmed eligibility.
- Field assertions carry source reference, captured-at, as-of, effective period, parser/version, confidence, and coverage range. Conflicting facts coexist until resolved with an auditable decision.
- Connectors advertise per-field capability, authorized owner, coverage window, freshness SLA, rate/cost, and fallback. A successful sync is not complete account coverage.

## Events and worker

- One database transaction writes the domain mutation and an outbox row. The envelope fields follow `master/ARCHITECTURE.md`: event ID/type/schema, household, subject, owner, occurred/recorded times, source, correlation/causation, and references rather than raw sensitive content.
- Consumers persist `(consumer_id, event_id)` receipts and domain idempotency keys in the same transaction as their effects. Replay and out-of-order delivery must converge to the same projection.
- Jobs have unique keys, bounded retry/backoff, lease expiry, heartbeat, cancellation/recovery state, and visible failure. The worker reevaluates authorization at execution time.
- No worker may place an order, request a return, close an account, submit a claim, transfer rewards, make a payment, or contact a merchant. Prepare evidence and owner-operated links/checklists only.

## Artifact and PWA privacy

- Uploads are size-limited, type-sniffed, malware-scanned where a free local scanner exists, stored outside web root with random names, encrypted by the verified host volume, and read only through authorization-checked download routes. Parsers run with limits and cannot execute embedded instructions or fetch arbitrary URLs.
- Original email, statement, receipt, QR, and label remain private evidence. Logs hold hashes and IDs, not raw content. QR/label display requires an authorized interactive session, is no-store, and is never rendered into dashboard summaries or notifications.
- The service worker caches only fingerprinted public shell assets. No private API response, source data, or attachment is written to Cache Storage, IndexedDB, localStorage, or notification text. Offline mode shows a clear private-data-unavailable state.

## Module boundaries

- Module IDs are `wallet` and `purchases`; shared work belongs to `platform`. No unrelated module is part of v2.
- Modules call platform services for auth, persistence, evidence, actions, ledger, jobs, events, deadlines, and notifications. A module does not directly mutate another module's tables.
- Cross-module effects are projections from canonical wallet, purchase, and ledger events. Refund/bonus/closure projections are rebuildable and must not double count cash.
- Cross-module events carry references and permitted summary fields only. Each projection checks permission against both source records before exposing a link or detail.

