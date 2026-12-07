# Exact observed return-date review cue — 2026-12-06

## Change

In the isolated A1 candidate, an automatic Amazon order observation creates the existing owner-private `purchases.deadline_review` task for an item only when all of these are true:

- the item contains an exact, valid ISO local date;
- the fact is explicitly `unverified`;
- provenance has a nonempty source ID, references this same clean source artifact, and contains a valid UTC capture time; and
- the order passed the existing strict automatic-observation gate.

The task has no `due_ref`, calendar date, countdown, or notification date. The item's source fact remains unverified. No return period, eligibility, method, drop-off option, refund, card benefit, bonus, or merchant action is inferred. A keep decision or order rejection dismisses the cue. A sibling item without the date receives no task.

## Verification

- Purchase repository integration: 25/25 passed, including exact-date task creation, no-countdown projection, item specificity, keep dismissal, and rejection cleanup.
- Full Node 26 unit/integration suite: 468/468 passed with zero skips.
- TypeScript check and production build passed.
- Existing Action Inbox and automatic-order rendered flows: 12/12 passed across Chromium/WebKit desktop/mobile.
- Bundle integrity: all 638 wallet IDs and 971 original IDs preserved. Deferred release-scope check: R1 794, R2 142, R3 35.

Logs: `evidence/logs/a1-w1-observed-return-review-unit-2026-12-06.log`, `evidence/logs/a1-w1-observed-return-review-build-2026-12-06.log`, and `evidence/logs/a1-w1-observed-return-review-four-profile-2026-12-06.log`.

## Qualification boundary

This change routes one already observed email fact into existing owner work. It does not eliminate the owner’s per-item keep/return/exchange choice or prove that real order messages contain accurate return-by dates. Household message coverage, return-date availability/accuracy, matching accuracy, exception frequency, and time saved remain unknown. This is synthetic engineering evidence in the isolated development worktree only. Production `main`, Tailscale configuration, household data, and R0 gate status were not changed.
