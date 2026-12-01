# PL053 — source read freshness

## Behavior

The Gmail source status keeps the last attempted poll and last successful read in separate persisted fields. Attempt time is written when the worker acquires the connector lease. Successful-read time advances only after the poll and automatic correlation finish without source-processing errors. A failed attempt advances only the attempt time and preserves the previous success time.

The legacy `last_poll_at` remains for existing scheduling and display compatibility. The migration backfills that value into `last_attempt_at`, but deliberately leaves historical success unknown. `coverage_status` is not changed by a successful read: a successful bounded Gmail query still does not prove mailbox, search-query, account, or household source completeness.

The connection-status screen uses short local date/time formatting, shows “Not recorded” and “No successful read yet” for absent history, and keeps “Source coverage: Unknown” visible. The owner-provided Amazon account label is collapsed until requested; the summary exposes whether a label exists without showing an email or merchant credential.

## Evidence

- `packages/platform/db/migrations/0028_gmail_read_freshness.sql`
- `packages/platform/connectors/gmail-oauth.mjs`
- `apps/web/components/gmail-connector.tsx`
- `tests/platform/gmail-oauth.test.mjs` — `T-PL053`: success advances both timestamps; a later provider failure advances attempt only; coverage stays unknown; member scope and token secrecy are checked.
- `tests/e2e/gmail-import-review.spec.mjs` — `T-PL036-GMAIL-INBOX-01` and `T-PR004-GMAIL-CORRELATION-02`: rendered freshness state and keyboard/mobile account-label disclosure interaction.
- `pl053-focused.log` — focused worker freshness state transition 1/1 passed, zero skips.
- `gmail-ui-e2e.log` — freshness view and account-label edit/revoke journey passed 8/8 across Chromium/WebKit desktop and phone emulation, zero skips. The section title is asserted in view, and all four updated source-status captures were opened for visual review.
- `full-unit.log` — integrated suite 311/311 passed, zero skips; `typecheck.log` and `build.log` — strict TypeScript and optimized production build passed.
- `bundle-check.log`, `ledger-validation.log`, `diff-check.log`, and `exact-release-audit.log` — frozen bundle, denominator, whitespace, and exact-release gate results. The full release remains blocked; these checks do not convert the PL053 row to `PASS_ENGINEERING`.
- `../../screens/gmail-source-freshness-{chromium,webkit}-{desktop,mobile}.png` — actual browser captures inspected after the phone disclosure was collapsed by default.

## Limits

These are synthetic engineering fixtures. OAuth is not configured, no live Gmail mailbox was contacted, Gmail search completeness is not established, and other source adapters are not qualified by this change. A successful poll is evidence only that this bounded worker read completed without reported processing errors. This PL053 implementation is `IMPLEMENTED_UNVERIFIED`; it does not pass an engineering or household-live release gate.

The current exact-release audit remains blocked at 0/971 `PASS_ENGINEERING`, 189 `IMPLEMENTED_UNVERIFIED`, 782 `NOT_STARTED`, 981 failures, Q0–Q8 incomplete, Q9 blocked, and no release commit. Family use is not ready.
