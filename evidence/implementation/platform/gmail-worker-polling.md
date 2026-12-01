# Gmail worker polling verification

The persistent worker can optionally poll one owner-connected Gmail account when all Gmail OAuth environment values pass the connector's origin and redirect checks. Missing or invalid configuration leaves the Gmail service disabled. No Gmail call is made by the worker tests; they inject a synthetic service.

Before dispatch, the worker requires a connected credential, active owner membership, a zero-cost owner OAuth Gmail connector, an enabled source account, private undeleted connector and account records, active `source_connector` consent, an expired or absent poll lease, and the latest append-only disclosure receipt to match `GMAIL_DISCLOSURE_VERSION`. The connector service remains authoritative and rechecks current authorization as it claims and processes a poll. A historical disclosure receipt cannot authorize polling after a newer version is recorded.

Poll dispatch uses an atomic persisted `system_settings` tick claim at most once per 60-second interval, with one account per call and limits of 20 messages and 25 MiB. The 15-minute Gmail connector lease remains an independent overlap guard. A full page of raw messages costs at most 1,205 Gmail quota units (20 `messages.get` raw responses at 60 units each plus one `messages.list` at 5 units), below Google's published 6,000 quota units/minute/user/project; the worker does not use paid push infrastructure. Calls do not overlap across worker loops using the same database. Service errors contribute only fixed, validated error codes to worker health; message content and credentials are not logged. A user quota `403` is surfaced as throttling, not as an OAuth failure. The worker does not send email or issue merchant actions.

## Verification

| Command | Result | Log |
| --- | --- | --- |
| `rtk node --experimental-strip-types --test tests/platform/worker.test.mjs tests/platform/gmail-readonly.test.mjs` | 14 passed, 0 failed | [cadence/rate-limit focused log](../gmail-worker-cadence/focused-tests.log) |
| `rtk npm run test:unit` | 303 passed, 0 failed, 0 skipped | [unit log](../gmail-worker-cadence/full-unit.log) |
| `rtk npm run typecheck` | Passed | [typecheck log](../gmail-worker-cadence/typecheck.log) |
| `rtk npm run build` | Passed | [build log](../gmail-worker-cadence/build.log) |

Worker tests name PL038, PL093, and PL099 and cover disabled/mismatched configuration, disclosure-version and owner-consent rejection, exact one-minute restart scheduling, a 20-message bounded dispatch, and concurrent-loop exclusion. Read-only client tests verify that Gmail quota `403`s are not misclassified as revoked scope. Related connector tests cover OAuth scope, encrypted token storage, token revocation and expiry. The worker uses the connector service's existing idempotent import processing.

This is engineering qualification with synthetic data. Real Gmail source coverage remains unknown until an owner authorizes the connector, a real mailbox is observed and reconciled, and operational checks pass. No live account, device, alert, deployment or seven-day household observation is qualified here.
