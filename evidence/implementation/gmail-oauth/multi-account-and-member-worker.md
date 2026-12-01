# Multi-mailbox Gmail ingestion and member worker evidence

Date: 2026-12-01 (America/Chicago)

## Outcome

Active household owners and members can each connect more than one Gmail mailbox they control. The OAuth request asks Google to select an account. Family OS reads only `emailAddress` from Gmail `users.getProfile`, normalizes it, and keeps it only inside the encrypted credential envelope to prevent duplicate mailbox connections. Status APIs, source registers, logs and exports do not return that address. Google documents this profile projection and the restricted `gmail.readonly` scope at [Gmail users.getProfile](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users/getProfile).

The persistent worker now considers private member-owned Gmail sources in both its scheduler preflight and the connector poll query. A member source is polled under that member's authorization and remains private to that account holder. The household owner does not gain access to member message or import data.

With explicit account-holder consent, the worker can automatically find supported messages in the selected Gmail search, retain eligible evidence after the sensitive-content check and a clean local scan, and create a persisted **unverified pending order review**. This removes routine order recording for supported messages. It does not turn Gmail into complete Amazon history, create an eligibility fact from silence, assign generic return deadlines, or confirm a merchant, carrier, issuer or financial action. Unsupported formats and missing facts remain visible as unknown or owner-assisted work. A source read still has `coverage: unknown`.

## Privacy and migration behavior

- Each connector, query, import, account label, credential and event correlation is scoped to its account holder and household.
- Duplicate mailbox identities for the same account holder/household are rejected and the new grant is best-effort revoked before the error returns.
- A connected legacy source with no encrypted identity blocks another mailbox connection until its account holder revokes and reconnects after reviewing disclosure v5. The old v4 disclosure is not silently broadened.
- A read-only member cannot connect. The outer worker no longer filters otherwise-authorized member sources by role.
- The exact Gmail profile address is never exposed through the public status projection, rendered labels, log messages, evidence artifacts or export.

## Verification

Commands and raw output are captured under this directory:

- Gmail OAuth/read-only/worker focused suite: 53/53 passed, zero skips (`latest-focused-unit.log`). This includes independent owner/member source polling, duplicate identity rejection, legacy-identity stop behavior, and persisted worker scheduling for member sources.
- Full unit and integration suite: 345/345 passed, zero skips (`latest-full-unit.log`).
- Strict web typecheck passed (`latest-typecheck.log`); production build passed (`latest-build.log`).
- Production dependency audit: zero vulnerabilities (`latest-prod-audit.log`).
- Production browser journey: 3 tests × Chromium desktop, WebKit desktop, Chromium mobile, WebKit mobile = 12/12 passed, zero skips (`latest-multi-account-production-e2e-rerun.log`). It verifies the private multi-source projection, absence of mailbox-address text, add-mailbox consent gate, source-register disclosure via Enter on desktop and touch on mobile, 44px source-summary targets, and desktop two-column/mobile one-column layout. The consent flow also says supported Amazon confirmations enter the private review automatically, with no manual order entry, while facts remain unverified.
- The visual artifacts include initial page, expanded source status, and order automation consent viewport captures for Chromium and WebKit desktop/phone. They are named `evidence/screens/gmail-multi-account-ui-*.png`, `gmail-multi-account-sources-*.png`, and `gmail-order-auto-consent-*.png`; all twelve are checksummed in `multi-account-screenshots.sha256`. Desktop and phone captures were inspected after replacing a full-page capture that let fixed navigation overlap source details.
- `python3 tools/check_bundle.py` passes; requirement ledger validates the exact 971 IDs and preserves all 638 frozen wallet rows. The exact-release audit remains blocked (`latest-exact-release-audit.log`): 0/971 engineering passes, 981 gate failures, and no exact release commit.

## Qualification limits

No Google OAuth client is configured, no household mailbox or Amazon account was connected, and no live message was accessed. Gmail's restricted scope still requires applicable Google project/security review. These synthetic tests establish neither actual Gmail query coverage nor complete Amazon order, item, carrier, issuer, or refund history. They do not establish real device installs, alerts, private deployment, backup/restore observation, or seven-day household operation. Family use remains unqualified.
