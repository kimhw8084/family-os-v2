# Action inbox and calendar projection

## Decision

The action inbox and calendar read from the shared household action, deadline, calendar-event, entity, grant, and outbox tables. `action_center_projection` is a rebuildable, reference-only SQLite projection keyed by action ID. The `platform.action-center.v1` consumer processes `action.changed` and `deadline.changed` events through durable consumer receipts. A partial outbox index covers those event types, ordered for household-scoped catch-up. The persistent worker catches up each pending household by at most 500 relevant events per poll; authenticated reads also catch up at most 500 for their household and return `projectionPending` while older events remain.

The authenticated web surface is `GET /api/v1/actions`, `POST /api/v1/actions/:actionId/transition`, and `GET /api/v1/calendar`, with separate `/actions` and `/calendar` pages. Route handlers derive user and household from the verified server session. Query or request-body scope fields cannot select identity. Mutation requests require same-origin JSON, a bounded body, an idempotency UUID, and an expected action version. Responses are private/no-store.

## Visibility and date rules

Action rows carry only references and workflow metadata. The UI uses a fixed generic action title; private subject labels and calendar titles are never returned. A date appears only while the viewer has full access to both its deadline record and its cited evidence record. The date fact must be explicitly stored and marked confirmed, estimated, stale, or disputed. Bare dates, unknown facts, malformed dates, missing evidence, and revoked/inaccessible records render as unknown. UTC instants are grouped in the record timezone or the viewer's household timezone; date-only facts remain date-only.

The calendar groups conflicts by owner, obligation reference, and deadline kind. It marks differing facts and preserves each one. It does not choose a replacement date. An unknown or inaccessible active deadline receives one generic owner verification action when its deadline event is consumed; the action has no due date. The consumer rechecks the deadline's household and owner against the event before materializing it. Event replay is idempotent.

## Limits

- This is a shared platform surface, not a complete generator for every domain obligation. It projects persisted actions and source deadlines/events already created by domain services.
- Worker and request catch-up use bounded batches; a backlog larger than 500 events for one household spans worker polls or authenticated reads.
- Calendar conflict detection covers differing deadline facts for a shared obligation. It does not detect overlapping travel or household schedule constraints.
- A verification action is not automatically closed when later evidence repairs the source deadline. The owner must review and update it.
- No link opening, external financial/merchant action, notification delivery, calendar export, or source adapter was added. Calendar rows never contain retailer or financial titles.
- Engineering tests use synthetic records and do not establish real household source coverage, deployment, device, or alert qualification.

## Verification

`tests/platform/action-center.test.mjs` covers PL007, PL010, PL017–PL020, PL025, PL027, PL031–PL032, PL056–PL058, and PL070, including revoked evidence/date access, stale membership, scope smuggling, oversized and malformed bodies, replay, stale versions, conflicts, timezone grouping, and human assertion versus evidence-backed verification. `tests/platform/worker.test.mjs` also proves the worker catches up an action created after its first poll and leaves subsequent reads/replays idempotent (PL017, PL077, PL099). The full project test and build results are recorded in the `action-center-*` logs.
