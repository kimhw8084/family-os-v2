# CX040 — refund reversal follow-up

This slice turns a full reversal observation into two private household obligations in the same SQLite transaction: reconcile the payment/refund and revisit the affected return item. The Action inbox links to the refund workspace and the exact item. Both entries explicitly say the deadline is unknown; no generic merchant window is inferred. Replaying the source event is idempotent, and using the same private source transaction under another request does not create a second pair of tasks.

The reversal also flows through the existing idempotent cross-module outbox. The independent `$6,150` bonus-spend oracle is restored, the `$350` refund expectation becomes unresolved again, and the card-closure obligation remains open. An ordinary member cannot see the owner's reversal tasks. The browser flow verifies both links, unknown timing, mobile tap size, and that no merchant or issuer action was submitted.

## Evidence

- `unit-final.log`: full unit suite, 326 passed, 0 failed, 0 skipped.
- `typecheck-final.log`: strict TypeScript check.
- `build-final.log`: production build for the app and current workflow.
- `e2e-four-profiles.log`: production Chromium and WebKit, desktop and mobile, synthetic database only.
- `screenshots.sha256`: hashes for rendered desktop/mobile review screenshots.

This is engineering evidence only. It does not establish live issuer reversal coverage, source completeness, a running household worker, or live-family qualification. The owner must still connect authorized sources and complete the eventual consolidated onboarding step.
