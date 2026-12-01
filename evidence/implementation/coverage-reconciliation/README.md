# Amazon order archive reconciliation

## What is implemented

The owner-private reconciliation compares a clean, imported Amazon order-history ZIP against exact order references observed in the selected, connected, owner-authorized Gmail mailbox. The server parses the archive, derives its observed date span, reads eligible Gmail records, and persists an immutable encrypted difference report. The browser sends only the selected Amazon account mapping, archive reference, an explicit same-account confirmation, and a stable action ID. It never asks the household to key in order IDs or a date range.

The report shows expected orders missing from Gmail, Gmail orders outside the archive, and records whose date or identity cannot be resolved. Replays are idempotent; changed input with the same action ID is rejected. Report lists and decrypted differences are owner-private. Database guards prevent edits and deletion. Cross-origin submissions, non-owner access, revoked mappings, unclean artifacts, and unsupported archives fail closed.

The archive is an optional, one-time backfill check. Gmail polling is the continuing automatic feed after explicit Google authorization and opt-in. This feature does not prove that Amazon's archive is complete, that the selected Gmail query contains every order, or that another Amazon account or household member is covered. `sourceCoverage` is therefore always `unknown`, even for exact list matches.

## Rendered workflow and design review

- The no-source state removes dependent selectors and presents direct Gmail setup and one-time archive import links.
- When both sources exist, account/archive selection is followed by a same-account confirmation and then the primary compare action. The browser cannot submit expected IDs or dates.
- The result is a compact divider-led row; exact identifiers are disclosed only when the owner opens differences.
- Chromium and WebKit runs exercise desktop and phone profiles. Real viewport captures are separate from component pixel baselines to avoid treating sticky navigation as panel content.

## Qualification limits

All data in tests is synthetic. The repository integration test uses a real temporary encrypted SQLite database, the actual cryptor, artifact store, migration, Gmail repository and worker parser, with a stubbed Gmail transport and local scanner result. The Playwright run uses routed synthetic APIs. Neither run accesses a household account or establishes live source coverage. No Gmail OAuth client is configured in this checkout.

## Evidence

- `T-PL054-COVERAGE-01`: persisted synthetic integration; exact missing/unresolved classification, unknown coverage, encrypted identifiers at rest, owner isolation, idempotency, immutability, and mapping revocation.
- `T-PL054-COVERAGE-02`: Eight Chromium/WebKit desktop and mobile UI cases (two journeys across four profiles); empty state, direct setup paths, no routine ID/date entry, account confirmation, result disclosure, viewport bounds and same-origin rejection.
- `T-PL035-SOURCE-REGISTER-01/02`: connector source facts and member isolation at the service layer, plus rendered owner disclosure across Chromium/WebKit desktop/mobile (8 total browser cases).
- `focused-tests.log`, `gmail-oauth-integration.log`, `full-unit.log`, `typecheck.log`, `build.log`, `npm-audit.log`, `bundle-check.log`, `browser-matrix.log` and `browser-matrix-update.log` contain the final 8/8 browser runs; `diff-check.log` records whitespace validation. Ledger and exact-release audits are kept beside this manifest and are not included in it to avoid circular hashes.
- `evidence/screens/purchase-source-coverage-*.png`, `evidence/screens/purchase-source-coverage-differences-*.png`, and `evidence/screens/gmail-source-register-*.png` contain the final four-profile browser/viewport captures.
- `tests/e2e/gmail-import-review.spec.mjs-snapshots/` contains separate Chromium/WebKit desktop/mobile component baselines.
