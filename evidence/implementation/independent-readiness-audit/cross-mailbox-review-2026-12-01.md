# Independent cross-mailbox authorization review

Date: 2026-12-01. Reviewer: read-only independent agent. Scope: Gmail/Outlook mapping scope, order and package matching, consent/revoke boundaries, UI truthfulness, and negative tests.

## Finding

Outlook mappings were revoked on the explicit Outlook disconnect and disclosure-change paths, but not when generic source consent was revoked, a source account was disabled, or the connector was revoked elsewhere. Repository reads rechecked current consent, so the review found no immediate read leak. The missing database invalidation could leave an active mapping and stale cross-mailbox associations after a non-UI authorization change. The audit also found no explicit cross-provider mismatched-label denial test.

## Resolution

Migration `0040_outlook_mapping_revocation_paths.sql` adds the three database invalidation triggers. They transition active mappings to revoked; migration `0039_cross_mailbox_amazon_identity.sql`'s existing mapping-state trigger then detaches linked observations and retires review actions atomically. The cross-provider service test now attempts a write with an exact order/package reference and deliberately mismatched owner labels; the database rejects it. `T-PL093-OUTLOOK-06` exercises all three generic revocation paths.

## Verification

- Focused Gmail/Outlook services: 48 passed, 0 failed, 0 skipped — `evidence/logs/cross-mailbox-provider-integration-final.log`.
- Full unit suite: 375 passed, 0 failed, 0 skipped — `evidence/logs/cross-mailbox-full-unit-final.log`.
- Frozen bundle and ledger validation pass — `evidence/logs/cross-mailbox-bundle-check-final.log` and `cross-mailbox-evidence-ledger-final.log`.
- Production typecheck/build pass — `evidence/logs/cross-mailbox-typecheck-final.log` and `cross-mailbox-build-final.log`.

This is a resolved local schema/test finding, not release qualification. All fixtures are synthetic. OAuth configuration, household authorization, source completeness, actual devices, private deployment, production alerts, observed restore and the live operating period remain unqualified.
