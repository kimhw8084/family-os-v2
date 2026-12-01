# Outlook Amazon mapping revocation validation

Synthetic-only validation of the existing migration `0040_outlook_mapping_revocation_paths.sql` and its `0039` link-detachment trigger.

- `T-PR004-GMAIL-CORRELATION-01`: passed. Covers mismatched cross-provider account labels, direct database rejection of the mismatched Outlook link, successful exact-reference/package match after matching owner labels, and source-consent revocation detaching Outlook order/package links. It also asserts no return-package progression, package events, or ledger entries.
- `T-PL-CROSS-MAILBOX-REVOKE-01`: passed. Covers source-consent revocation, source-account disable, and connector revocation; each invalidates the active Outlook mapping.
- Focused run: Node v26.13.0 with `--experimental-strip-types --test --test-name-pattern='T-PR004-GMAIL-CORRELATION-01|T-PL-CROSS-MAILBOX-REVOKE-01' tests/platform/gmail-oauth.test.mjs` — 2 passed, 0 failed, 0 skipped.
- Full focused Gmail connector suite: `node --experimental-strip-types --test tests/platform/gmail-oauth.test.mjs` — 37 passed, 0 failed, 0 skipped.

These tests use synthetic provider responses, fixtures, and scanner results. They do not establish live Gmail or Microsoft authorization, household source coverage, or production qualification.
