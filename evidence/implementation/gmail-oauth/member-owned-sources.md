# Private Gmail sources for household account holders

Checkpoint: 2026-12-01. Engineering evidence uses synthetic users, encrypted local SQLite, a stub Google transport, and a private production build. No household or external account was accessed.

## Change

Active household owners and members can each authorize and operate one private Gmail source for a mailbox they control. Connector status, OAuth state and credentials, imports, evidence, Amazon account labels, and event matches remain scoped to that account holder. A household owner cannot inspect or revoke a member's source; a member cannot inspect or revoke the owner's source. Read-only members cannot connect. An Amazon label remains an explicit same-mailbox account assertion, and lifecycle evidence requires a separate opt-in.

Owner-only worker and household health remains server-protected. The Integrations client now resolves the signed-in role before requesting health data; members receive a quiet scope note and the browser sends no request to the owner-only route.

## Verification

- Focused Gmail OAuth and private-source suite: 34 passed, 0 failed, 0 skipped (`member-owned-sources-unit.log`). It proves consent, member-owned connection, distinct private account label, cross-account denial, and read-only denial.
- Full unit suite: 343 passed, 0 failed, 0 skipped (`member-owned-sources-full-unit.log`).
- Production browser: 8/8 tests passed across Chromium/WebKit desktop and phone emulation (`member-owned-sources-browser.log`). The owner journey confirms health still loads; the member journey uses an invited synthetic account and authenticated browser session, asserts private status and the own-mailbox disclosure, sends no owner-health request, and has no horizontal overflow.
- Strict TypeScript check and optimized production build passed (`member-owned-sources-typecheck.log`, `member-owned-sources-final-build.log`).
- Frozen ZIP baseline and 971-row requirement ledger checks pass. Release verification remains blocked; this slice has no engineering pass or live-source qualification.
- The fresh exact-release result is `BLOCKED` with 981 failures, 0/971 engineering passes, and no release commit (`member-owned-sources-exact-release-audit.log`).

## Rendered review

All four member Integrations captures were inspected after the owner-only health panel initially rendered as a red error. The final member view explains the access scope without an error or retry affordance. Exact screenshots and hashes are in `member-owned-sources-screenshots.sha256`.

## Boundaries

This does not establish source completeness. There is still only one Gmail source per account holder; multiple Gmail accounts under one person are unsupported. Gmail OAuth is not configured, there is no household mailbox, and the supported email parser is not complete Amazon buyer history. Amazon U.S. order/return, issuer, merchant, and carrier coverage remain unavailable or unqualified. Return eligibility, carrier acceptance, refunds, and financial effects continue to require exact evidence and their separate implementation gates. PR001 remains `NOT_STARTED` because discovering every authorized retailer account and order is not implemented.

The overall Family OS ledger remains 971 IDs: 206 `IMPLEMENTED_UNVERIFIED`, 765 `NOT_STARTED`, 0 `PASS_ENGINEERING`. Family use is not qualified.
