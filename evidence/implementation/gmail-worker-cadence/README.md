# Gmail worker cadence evidence

This updates the persisted optional Gmail worker's catch-up limit for the user goal of high-volume automatic ingestion.

## Bounded behavior

- At most one worker-wide Gmail poll claim is accepted for each 60-second interval. The SQLite claim serializes concurrent worker loops and survives restarts.
- A tick handles one eligible private owner connector, at most one Gmail page, 20 messages and 25 MiB. Connector leases, latest disclosure/consent checks, fixed-code health reporting and existing idempotent imports remain active.
- The theoretical ceiling is at most 1,200 source messages/hour across the app's database, before message-size/scan/network time and before sharing ticks among multiple connectors. That is a configured bound, not observed throughput or a service-level guarantee.
- Google's published Gmail API cost is 60 quota units per raw message `messages.get` and 5 per `messages.list`; one full page therefore costs at most 1,205 units per tick, below the published 6,000 per minute per user/project. A `403 userRateLimitExceeded` stays a rate-limit failure and never triggers OAuth reauthorization.
- Standard-tier Gmail API usage is documented by Google as no-charge; this change adds no paid service, Pub/Sub, or push-notification dependency. OAuth remains disabled until owner configuration and restricted-scope review.

## Verification

`T-PL038-GMAIL-WORKER-02` checks the persisted 59,999 ms not-due boundary, the exact 60,000 ms due boundary, the 20-message dispatch cap, worker restart behavior and concurrent-loop exclusion. `T-PL-GMAIL-04` verifies both HTTP 429 and Gmail user-quota HTTP 403 are fixed-code throttling errors and retain `Retry-After`; neither exposes provider response text.

The focused worker/read-only tests pass 14/14. The full unit/integration suite, strict typecheck, production build, Gmail browser journey, bundle checks and exact-release audit are recorded alongside this evidence. All provider data is synthetic; no owner source or quota was contacted.

## Limits

This is bounded periodic polling, not mailbox synchronization. One worker database uses one account page per minute globally; multiple connected mailboxes share that budget. It does not create source completeness, provide real-time push, catch historical edits outside the owner query, or change any purchase, merchant, issuer or wallet state by itself.

Google primary reference: [Gmail API quotas and method costs](https://developers.google.com/workspace/gmail/api/guides/quotas).
