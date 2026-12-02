# CX039 concurrent purchase decisions

**Result:** narrow repository-level race and privacy evidence added on 2026-12-02. Status remains `IMPLEMENTED_UNVERIFIED`.

The regression test synchronizes two owner clients at the item-decision encryption boundary, then submits both against the same expected version. The independent expected outcome is one version increment, one decision-history row, one return intent, and one decision event; the stale client receives `ConflictError` with the new version. Replaying the winning client action leaves the return-intent count at one. No merchant action is submitted.

A different household member concurrently attempts the same private item. Membership alone grants no order access: the attempt and subsequent item listing both return `NotFoundError`. This preserves the documented private-order boundary. Authorized cross-member write access is not implemented or qualified by this test, so it is not a complete family-sharing qualification and does not close CX039.

Evidence: [focused test log](../logs/cx039-same-version-concurrency-unit.log); assertion in `tests/purchases/repository.test.mjs` under `CX039 / PL-SYNC / PL-AUTH`.

The test uses synthetic in-memory SQLite and the repository suite's test-only Base64 payload cryptor, which is not encryption. It does not test browser UI, real sources, household deployment, mobile devices, notifications, recovery, or live data.
