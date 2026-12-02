# CX039 concurrent purchase decisions

**Result:** narrow repository-level race and privacy evidence added on 2026-12-02. Status remains `IMPLEMENTED_UNVERIFIED`.

The regression test synchronizes two owner clients at the item-decision encryption boundary, then submits both against the same expected version. The independent expected outcome is one version increment, one decision-history row, one return intent, and one decision event; the stale client receives `ConflictError` with the new version. Replaying the winning client action leaves the return-intent count at one. No merchant action is submitted.

A different household member concurrently attempts the same private item. Membership alone grants no order access: the attempt and subsequent item listing both return `NotFoundError`. This preserves the documented private-order boundary. Authorized cross-member write access is not implemented or qualified by this test, so it is not a complete family-sharing qualification and does not close CX039.

Evidence: [focused test log](../logs/cx039-same-version-concurrency-unit.log); assertion in `tests/purchases/repository.test.mjs` under `CX039 / PL-SYNC / PL-AUTH`.

The test uses synthetic in-memory SQLite and the repository suite's test-only Base64 payload cryptor, which is not encryption. It does not test browser UI, real sources, household deployment, mobile devices, notifications, recovery, or live data.

## Release audit snapshot — 2026-12-02

The scoped R1 verifier remains BLOCKED: 794 in scope, 210 IMPLEMENTED_UNVERIFIED, 584 NOT_STARTED, 177 deferred, six engineering gates open, 801 failures, releaseCommit null, and live status BLOCKED. Log: `evidence/logs/cx039-r1-scoped-audit-20261202.log` (SHA-256 1d6a2e761dc5ad60b682a4564749f7a5d0eb52a3e03676fe31f6dcc86699002e).

The unchanged original verifier also remains BLOCKED: all 971 requirement and ledger rows present, zero engineering passes, 214 IMPLEMENTED_UNVERIFIED, 757 NOT_STARTED, 982 failures, and live status BLOCKED; bundle integrity checked. Log: `evidence/logs/cx039-full-verifier-20261202.log` (SHA-256 45c7208a738120ff31ed4fb11966ef6399dc389ab73de8e702fd83d7fe1de025).
