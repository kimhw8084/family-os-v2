# Persistent source-health worker slice

The platform now registers `platform.source_health_review` in the long-running worker. `finishSourceSync` and explicit connector-state changes enqueue it transactionally when the recorded state is `degraded`, `stale`, `revoked`, or `blocked`. The handler rechecks membership, current source-record access, and write authorization before creating a generic, private action. A stable source obligation key limits the inbox to one action per connector, including after job retries or repeated failures.

The action uses no source identity, error text, credential, or private event body. A recovered connector is rechecked at execution time and produces no action. Jobs carry only an opaque connector reference and safe state code. Existing lease, retry, and authorization behavior remains in `packages/platform/jobs/`.

This is an internal health projection only. It does not authorize or contact Gmail/Amazon, poll any provider, refresh OAuth, scan uploaded artifacts, establish field/date coverage, or deliver web-push/email notifications. Live provider access remains disconnected. The action list UI and notification delivery are separate open work.

## Evidence

- Tests: `tests/platform/sources-events-jobs.test.mjs` and `tests/platform/worker.test.mjs`.
- Command: `node --experimental-strip-types --test tests/platform/sources-events-jobs.test.mjs tests/platform/worker.test.mjs`.
- Traceability: `traceability.csv` maps PL011, PL069, and PL076 to their behavioral assertions and limitations.
- This slice is synthetic-only and remains `IMPLEMENTED_UNVERIFIED` for root exact-release qualification.
