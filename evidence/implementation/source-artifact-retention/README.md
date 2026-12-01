# PL041 — immutable source snapshots and owner retention

## What changed

Imported source bytes and their identity are now immutable. The private owner can keep a source in retained state, return it to active retention, or remove it from this installation. Every retention change appends a sequenced event; SQLite rejects direct metadata edits, direct retention-state changes, event edits, and source-row deletion.

Removal becomes terminal in the database first, which blocks artifact reads immediately. The encrypted file is then removed from active storage. If the local directory is unavailable or unsafe, a safe error code and retry time are stored; the persistent worker retries with bounded exponential backoff. Hash, import link, timestamps, and origin pointer remain for audit, while downstream uses requiring clean current evidence fail closed.

The Inbox exposes the lifecycle in a keyboard-operable disclosure with a two-step remove interaction. Feedback is adjacent to the control, removal-pending stays distinct from completed unlink, and scan/preview actions disappear when source bytes are gone. The confirmation explains that older encrypted backups can restore the source; the owner must separately delete those copies or reapply removal after restoring an older backup.

## Evidence

- Requirement: `PL041`; scenario: `PL-INGEST`.
- `T-PL041-SNAPSHOT-01`: immutable hash/origin/timestamps/blob pointer, rejected direct SQL bypass, member denial, retain/active transitions, terminal delete, unchanged provenance, append-only history, inaccessible read after removal, and idempotent deletion.
- `T-PL041-SNAPSHOT-02`: filesystem failure leaves reads blocked, stores a safe code, and a later cleanup tick removes the file.
- `T-PL041-WORKER-01`: persistent worker invokes cleanup and records a durable safe backlog status.
- `T-PL041-SECURITY` and `T-PL041/PL-INGEST-E2E`: unauthenticated and cross-origin denials plus upload, retention, deletion, local feedback, and restored-source protection across Chromium/WebKit desktop/mobile.
- `full-unit.log`: 309/309 integrated unit tests, zero failures/skips.
- `e2e.log`: 8/8 browser-profile cases, zero failures/skips (2 per Chromium/WebKit desktop/mobile profile).
- `typecheck.log`, `build.log`, `bundle-check.log`, `diff-check.log`, and `ledger-validation.log`: all passed. The 12 file/screenshot hashes recorded in the PL041 ledger row were independently checked.
- The four `evidence/screens/source-retention-*.png` captures were inspected; the review removed an invalid post-delete scan action, reduced repeated coverage copy, and moved status feedback beside the retention controls.

## Scope and qualification boundary

All inputs and interactions in these tests are synthetic. This qualifies retention behavior for the tested source artifact path; it does not prove household source completeness, connected Amazon ingestion, Gmail authorization, issuer coverage, or live production operation. Local filesystem unlink does not erase encrypted copies on older offline backups or promise forensic media erasure. PL041 remains `IMPLEMENTED_UNVERIFIED`; the exact release audit is blocked across the 971-ID gate (`exact-release-audit.log`). No household live qualification is claimed.
