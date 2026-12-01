# Outlook cross-mailbox mapping revocation

## Security boundary

An owner-entered Outlook-to-Amazon label only permits exact, owner-scoped lifecycle-event correlation while its source authorization remains active. The database revokes that mapping if the owner revokes source consent, disables the source account, revokes the connector, or changes the Outlook disclosure. The existing mapping-revocation trigger detaches cross-mailbox order and return-package references immediately, so a later read cannot keep presenting a link that lost authorization.

## Verification

- `tests/platform/gmail-oauth.test.mjs` now exercises all three underlying source authorization boundaries independently against the migrated SQLite schema.
- Its cross-provider lifecycle test creates a synthetic exact order/package match, revokes the Outlook source consent row directly, and verifies the mapping is revoked, order/package references are cleared, and the purchase timeline no longer exposes that Outlook evidence.
- Focused service suite: 37 passed, 0 failed, 0 skipped: [`outlook-mapping-revocation-test.log`](../../../logs/outlook-mapping-revocation-test.log).
- Cross-provider identity labels remain owner assertions. This does not verify an Amazon account, connect a household mailbox, establish source coverage, or qualify live operation.

## Implementation

- Authorization-trigger migrations: `packages/platform/db/migrations/0039_cross_mailbox_amazon_identity.sql` and `packages/platform/db/migrations/0040_outlook_mapping_revocation_paths.sql`.
- Negative coverage: `tests/platform/gmail-oauth.test.mjs` (`T-PL-CROSS-MAILBOX-REVOKE-01` and `T-PR004-GMAIL-CORRELATION-01`).
