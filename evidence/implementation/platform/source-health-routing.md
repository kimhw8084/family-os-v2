# Source health failure routing and worker recovery

Date: 2026-12-01
Data mode: synthetic fixtures only
Scope: Gmail, Outlook, Plaid, and the persistent source-health job/action path

Provider errors now use the existing `platform.source_health_review` job and owner-private `source.health_review` action. Persistent job payloads contain only an opaque connector reference and observed state. Error text, messages, tokens, transaction data, and merchant details remain out of the action and job payload.

Gmail transient mail API and OAuth token endpoint errors recheck the account’s current consent, disclosure, and active poll lease in a transaction before setting degraded health. Reauthorization-required transitions remain stale and preserve the distinction between failed attempts and successful reads.

Outlook transient Graph and OAuth token endpoint errors use the same route. The state command re-reads current credential status, consent, disclosure, account enablement, and poll lease in its transaction. If revocation wins while provider I/O is in flight, the poll returns `authorization_changed`; it cannot restore a revoked connector or enqueue a new health review.

Plaid transaction polling errors atomically record the safe error code, clear the claimed lease, set degraded health, and enqueue the review after rechecking current authorization. If provider-side Item removal fails after local revocation, polling remains stopped, the token remains encrypted for retry, a generic owner review is queued, and cleanup retries after the persisted delay. Worker restart tests cover lease recovery, cursor resume, duplicate transaction idempotence, revocation gating, and the actual `runWorker` Plaid dispatch path.

## Verification

| Check | Result |
| --- | ---: |
| Gmail, Outlook, Plaid, worker unit tests | 75 passed; 0 failed; 0 skipped |
| TypeScript | `npm run typecheck` passed |
| Browser worker-health flow | 4/4 profiles passed (Chromium/WebKit desktop/mobile) |
| Browser suite | Full 4-profile run is in progress; record its final result before release qualification |

The engineering evidence is synthetic. It does not qualify live Gmail, Outlook, Plaid, retailer coverage, real-device alerts, private deployment, backup recovery, or household operation. Keep R1-Q3 and household-live gates open until the exact release audit accepts the complete evidence set.
