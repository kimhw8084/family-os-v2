# Private mailbox source register

The Integrations coverage view now aggregates persisted Gmail and Outlook connector state for the signed-in account holder. `GET /api/v1/purchases/coverage` joins that view to the existing owner-private Amazon archive comparison workspace. The aggregator reads local SQLite state only; it makes no provider or OAuth requests and returns no mailbox address, account identity, token, message body, or delta cursor.

Each configured provider shows its bounded source scope, connection/consent/worker state, last successful read, imported and failed message counts, purchase-review consent, and lifecycle-event observation consent. Outlook opt-in is recognized only for the current `microsoft-graph-mail-read-v2` disclosure. `coverage` and source coverage remain `unknown` for all states. Read-only household roles receive no provider register.

If no source exists, the page links to owner setup for that provider. It names unsupported automatic feeds and the relevant owner fallback: Amazon US order history has no qualified complete buyer feed (mail intake plus an optional one-time archive backfill); issuer activity/benefits have no implemented qualified feed; merchant return, carrier acceptance, and posted refund status have no authoritative live feed. These statements are limits, not source coverage claims.

## Evidence

- `tests/platform/source-coverage-view.test.mjs`: three SQLite-backed tests cover both providers, import inventory, fresh/stale/error/revoked/disabled/consent-revoked and unconfigured/disconnected states, current disclosure opt-ins, private role filtering, and absence of provider-service dependencies. Result: 3 passed, 0 skipped.
- `tests/e2e/source-coverage-view.spec.mjs`: Chromium and WebKit desktop/mobile runs cover the rendered two-provider state, stale and revoked sources, unknown coverage, unsupported feeds, unconfigured owner setup links, and account-holder-only privacy. The test observes no outbound Google or Microsoft requests. Result: 4 passed, 0 skipped.
- The production build was independently exercised by Outlook-consent and source-register E2E flows, 8/8 across Chromium/WebKit desktop and phone with strict screenshot baselines: `evidence/logs/outlook-coverage-production-e2e.log`.
- `evidence/implementation/coverage-reconciliation/source-coverage-e2e.log`: complete browser run log.
- `evidence/screens/source-coverage-providers-chromium-desktop.png`, `source-coverage-providers-webkit-desktop.png`, `source-coverage-providers-chromium-mobile.png`, and `source-coverage-providers-webkit-mobile.png`: rendered two-provider view.
- `evidence/screens/source-coverage-unconfigured-chromium-desktop.png`, `source-coverage-unconfigured-webkit-desktop.png`, `source-coverage-unconfigured-chromium-mobile.png`, and `source-coverage-unconfigured-webkit-mobile.png`: rendered setup and unsupported-source view.
- The screenshots were inspected at desktop and mobile sizes after the browser run. The owner status and setup link states are visible; mobile uses the single-column source register and retains the application navigation.

All browser response data is synthetic. No live Gmail/Outlook account, owner consent, provider data, deployment, or household observation was used. These tests qualify the local status view only; they do not establish live ingestion or completeness. The aggregate browser test uses synthetic endpoint fixtures; the separately exercised authenticated consent flow returns the real SQLite-backed, currently unconfigured coverage view. TypeScript and production build pass.
