# Action reassignment concurrency guard — 2026-12-02

PL021 is mapped as IMPLEMENTED_UNVERIFIED with an ID-specific assertion. The persisted action transition uses optimistic expectedVersion writes. The focused test creates an explicitly shared task, records the assignee acknowledgement, makes two owner clients submit different reassignments from the same version, and verifies that only one assignment commits. The stale request conflicts; assignment history remains append-only; the old assignee grant is revoked; the winner receives the only active grant; replay does not duplicate the assignment or outbox event.

The public-main regression test passes 4/4, zero failures/skips. Artifact: evidence/logs/action-assignment-concurrency-20261202-public.log (SHA-256 257a28353c8e0315fcfc589290fd2b2347bc03f13e8cb3c1f0df02b6f07a7fd1).

Limit: the two same-version requests are exercised in one synthetic process and one in-memory database. No multi-process or physical-device race, real household, live source, browser assignment flow, or R1 engineering qualification is claimed. PL021 remains unverified rather than passed.
