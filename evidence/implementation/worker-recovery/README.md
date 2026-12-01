# Persistent worker restart recovery

## Scope

The internal queue already persists due times, attempts, leases, and action/deadline outbox events in SQLite. This qualification adds an outage/restart integration assertion for the user-visible recovery path: an expired running lease is re-queued on the next claim, overdue internal work is executed once, and unprojected private action events are replayed into the action inbox after the worker returns.

The scenario advances a deterministic clock by seven days while the worker is stopped. The test does not rely on a wall-clock sleep. A second post-restart tick proves that settled work and its projection are not duplicated.

## Verification

- Focused integration: `T-PL068` passes 1/1 with zero skips (`focused.log`).
- Full unit/integration suite: recorded in `full-unit.log`.
- The test asserts the prior attempt ends as `retry / lease_expired`, the resumed attempt succeeds, one persisted handler effect exists, one event-consumer receipt exists, one action reaches the private owner's inbox, and a later restart produces no duplicate handler or projection effect.
- Local source and environment checks: recorded in `bundle-check.log` and `diff-check.log`.

## Limits

This is synthetic local worker evidence. It does not qualify an actual operating-system service manager waking the worker after reboot, deployment supervision, alert delivery, live Gmail catch-up, delivery of every external provider event, or household operation. Source authorization and coverage remain unconnected. The broader `PL068` recovery requirement stays `IMPLEMENTED_UNVERIFIED` until independent release qualification.
