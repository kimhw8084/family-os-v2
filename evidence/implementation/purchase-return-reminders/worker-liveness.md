# Persistent worker idle-liveness verification

Date: 2026-11-29 (America/Chicago)

## Defect and correction

The worker's idle poll used an unreferenced Node timer. With no queued work or other active handles, Node could exit after its first tick. That made the launcher appear to start while scheduled Gmail polling, reminders, cleanup and queued effects stopped.

Removed `timer.unref()` from the worker delay. Its idle poll now keeps the process alive until a signal or failure ends it. Production now waits five seconds only when the queue is idle; queued jobs remain immediate, and the Gmail provider's one-minute polling cadence is separate.

## Evidence

- Added a subprocess regression in `tests/platform/worker.test.mjs`. The child writes a tick marker, then the parent verifies it remains alive for 250ms with no other child handles, sends SIGTERM and verifies clean exit within two seconds.
- Focused worker suite: 11/11, zero skipped in `worker-idle-liveness.log`.
- Ran the private launcher against a fresh owner-only temporary directory and synthetic keys. The app returned HTTP 200 at `/login`; `apps/worker/index.mjs` remained running alongside Next; the encrypted database reported `service_health.state=healthy`, `detail_code=null` after 15 seconds.
- The local source adapters were unconfigured; this verifies process persistence and scheduler health only. It does not verify Gmail authorization, provider polling, complete ingestion, notifications, device installation, or household operation.
- After a concurrent production browser diagnostic exposed SQLITE_BUSY_SNAPSHOT during synthetic sign-up, reduced idle scheduler polling from one second to five seconds. The sequential production matrix subsequently passed 428/428; the two-worker SQLite contention case has not been rerun, so this is not a claim that concurrent writes are qualified.
