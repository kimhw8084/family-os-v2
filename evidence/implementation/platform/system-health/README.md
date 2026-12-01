# PL100 — owner scoped operational health

Status: implemented and locally exercised; release and household qualification remain open.

## Behavior

The owner-only `/api/v1/admin/system-health` read endpoint and the top of Integrations expose the private worker heartbeat/state, owner queue counts, source status and freshness, encrypted evidence inventory, and free/total capacity of the local data volume. A missing, stopped, stale, clock-skewed or healthy worker is represented separately. Staleness begins after 30 seconds without a heartbeat; timestamps at exactly 30 seconds remain current.

Queue and source/evidence summaries are filtered to the selected household and current owner. No account/source IDs, artifact references, filenames, payloads, credentials, or filesystem paths are returned. Responses are `no-store`, `nosniff`, and `no-referrer`. Non-owners receive the same not-found response; anonymous callers are rejected. Readable status does not imply complete source coverage: coverage is returned and displayed as `unknown` until an independent reconciliation is recorded.

## Verification

- `tests/platform/system-health.test.mjs`: 2 tests; exact queue/storage oracle, same-household member privacy, foreign-household isolation, connector status and freshness, unknown coverage, file-system capacity, missing/stopped/stale boundaries, invalid capacity and non-owner denial.
- `tests/e2e/system-health.spec.mjs`: production build interaction on Chromium and WebKit desktop and iPhone emulation (4/4). The real isolated worker is observed, the owner refreshes status, phone layout is checked at 320 CSS pixels with the heartbeat held to one line and storage facts brought above fixed navigation, and anonymous/member API requests are denied.
- Full unit/integration suite: 340 passed, 0 failed, 0 skipped.
- Strict typecheck and production build: pass.
- Rendered screenshots: four production captures in `system-health-*.png`; each hash is recorded in `screenshots.sha256`. Chromium desktop and both mobile engines were inspected at full resolution.
- Product route recapture: all 45 required screens were rerun in all four profiles after the Integrations health panel change (180 captures), with hashes in `evidence/implementation/design-refinement/production-route-screenshots.sha256` and refreshed review sheets in `evidence/screenshots/review-contact-sheets/`.

Logs: `full-unit.log`, `typecheck.log`, `build.log`, `production-e2e.log`, `route-captures.log`, and `contact-sheets.log`.

## Qualification limits

All records, sessions and OAuth settings in the browser run are synthetic. The production E2E worker is a local test worker, not the owner's deployment. No household source is connected. Gmail remains optional and unconfigured, Amazon import remains a one-time archive backfill, issuer/merchant feeds are absent, and source coverage remains unknown. Real provider status, host capacity, alert delivery, installed devices, private deployment, backup/restore observation and the exact-release audit are not qualified by this slice. No external financial or merchant action was taken.
