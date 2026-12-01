# Outlook lifecycle event capture qualification

Scope: automatic capture of parser-produced Amazon order/shipping/return/refund event candidates and carrier return-receipt candidates from an owner-authorized Microsoft Graph Inbox. Lifecycle evidence is optional and separately consented. Captures require local malware scanning and remain `unverified`; source coverage remains `unknown`; canonical effects are fixed to false. Purchase and return records are never changed by event correlation. An Outlook receipt can link to a Gmail order only when both active account-holder-owned source mappings carry the same owner-entered Amazon account label and the event has the exact order reference. The label is an unverified grouping hint; it does not authenticate the Amazon identity or either sender.

## Latest requalification — 2026-12-01

- Focused Gmail/Graph integration: 48/48 passed, 0 failed/skipped. Full unit suite: 375/375 passed, 0 failed/skipped. Logs: `evidence/logs/cross-mailbox-ui-focused-integration-final.log` and `evidence/logs/cross-mailbox-ui-unit-final.log`.
- Seven source/lifecycle browser flows: 28/28 development and 28/28 production-build interactions passed across Chromium/WebKit desktop and phone, 0 skips. They cover grouped duplicate receipt presentation, both provenance records, unverified/unknown values, source revocation, coverage, consent and privacy negatives. Logs: `evidence/logs/cross-mailbox-ui-grouped-receipts-four-surface-dev-final2.log` and `evidence/logs/cross-mailbox-ui-grouped-receipts-four-surface-production-final2.log`.
- Production build and TypeScript check pass in `evidence/logs/cross-mailbox-ui-grouped-receipts-build-final.log` and `evidence/logs/cross-mailbox-ui-grouped-receipts-typecheck-final.log`.
- Actual production screenshots are under `evidence/screens/`; current checksums are indexed in `evidence/implementation/microsoft-graph/screenshots.sha256`.
- This is synthetic engineering evidence only. The Outlook OAuth app remains unconfigured, no real mailbox was contacted, and source coverage is unknown.

## Engineering evidence

- Service test command: `rtk env PATH=/opt/homebrew/opt/node@26/bin:$PATH node --experimental-strip-types --test tests/platform/microsoft-graph-oauth.test.mjs`
- Result: 11 tests passed, 0 failed, 0 skipped. Includes event consent default-off; separate order-review/event consent; clean-scan capture and delta replay idempotency; owner-scoped mailbox label; cross-member preview/correlation denial; exact same-source order link; missing return package; scanner failure with no clean retained evidence; ambiguous diagnostic outcome; connector revoke pauses evidence and detaches links; and worker idle after revoke.
- TypeScript command: `rtk env PATH=/opt/homebrew/opt/node@26/bin:$PATH node node_modules/typescript/bin/tsc --noEmit -p apps/web/tsconfig.json`
- Result: passed.
- Browser command: `rtk env PATH=/opt/homebrew/opt/node@26/bin:$PATH node tools/run-e2e.mjs --grep "Outlook consent" --project=chromium-desktop --project=chromium-mobile --update-snapshots`
- Result: Chromium desktop 1 passed; Chromium mobile 1 passed. The test checks authenticated API status, anonymous denial, same-origin rejection, default-off independent consent controls, no network request to Microsoft without OAuth configuration, and mobile touch target sizes.
- Independent four-profile recheck: `rtk env PATH=/opt/homebrew/opt/node@26/bin:$PATH node tools/run-e2e.mjs --grep 'Outlook consent'` passed Chromium and WebKit at desktop and phone sizes, 4/4 with strict screenshots. Log: `evidence/logs/outlook-consent-four-profile-e2e.log`.
- Independent service recheck: 11/11, zero skips; log: `evidence/logs/outlook-event-independent-unit.log`. Direct Node 26 TypeScript check and `git diff --check` also passed in the authoritative checkout.
- Historical cross-provider checks passed 47/47, and the previous browser slice passed 24/24; the 2026-12-01 latest requalification above supersedes those counts and logs.

## Screenshots

- Desktop default: `evidence/screens/outlook-connector-default-chromium-desktop.png`
- Desktop consent state: `evidence/screens/outlook-connector-edited-chromium-desktop.png`
- Mobile default: `evidence/screens/outlook-connector-default-chromium-mobile.png`
- Mobile consent state: `evidence/screens/outlook-connector-edited-chromium-mobile.png`
- Chromium/WebKit desktop and mobile captures plus dev and production snapshot baselines are indexed in `evidence/implementation/microsoft-graph/screenshots.sha256`; all 40 hashes verify.
- Matching Playwright baselines are under `tests/e2e/outlook-connector.spec.mjs-snapshots/` with the development project suffix.

## Qualification limits

All provider responses, message contents, scanner outcomes, account labels and owner identities in the service/browser tests are synthetic. This verifies the local consent, persistence, worker, authorization, private cross-provider candidate linking and state-neutrality paths only. No Microsoft OAuth client is configured and no household owner has authorized Outlook; live message coverage, production scanner behavior, provider revocation, notification delivery, and household qualification remain unverified. Microsoft mail read scope continues to include Inbox messages broadly for sender/time filtering; only MIME retrieval is restricted to owner-configured sender rules.

`pnpm typecheck` did not run: the package-manager wrapper attempted an install under Node 24.22.3 and stopped because the repository requires Node >=26.13 and its native database build was gated. The direct Node 26.13 TypeScript command above passed.
