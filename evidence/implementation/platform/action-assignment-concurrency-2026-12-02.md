# Action reassignment concurrency guard — 2026-12-02

PL021 is now mapped as IMPLEMENTED_UNVERIFIED with an ID-specific assertion. The persisted action transition uses optimistic expectedVersion writes. The focused test creates an explicitly shared task, records the assignee acknowledgement, makes two owner clients submit different reassignments from the same version, and verifies that only one assignment commits. The stale request conflicts; assignment history remains append-only; the old assignee grant is revoked; the winner receives the only active grant; replay does not duplicate the assignment or outbox event.

Focused result: 4 tests pass, zero failures/skips. Artifact: evidence/logs/action-assignment-concurrency-20261202.log (SHA-256 d458867dba70e69e669c79770e720eed280b910ae9220efb78ac684b0ff062e5). Full suite is recorded at evidence/logs/full-unit-20261202.log.

Limit: the two same-version requests are exercised in one synthetic process and one in-memory database. No multi-process or physical-device race, real household, live source, browser assignment flow, or R1 engineering qualification is claimed. PL021 therefore remains unverified rather than passed.
