# Wallet transaction workspace

## Implemented slice

`/wallet/transactions` now reads the authenticated, encrypted wallet ledger through `GET /api/v1/wallet/ledger`. It shows each entry's date (including unknown dates), amount and currency, posting state, household member, account-link state, evidence state, and source label. Search, posting/evidence filters, member filter, refresh, and cursor paging are interactive. Manual statement transcription remains on Wallet analytics and is not presented as routine transaction intake here.

The page states that issuer sync is not connected and that the displayed records are private ledger entries with owner-entered-only coverage. It does not present ledger entries as bank observations, imply account coverage, or elevate estimated/pending events. Search is explicitly scoped to loaded activity; older pages remain behind “Load older activity”.

## Evidence

- `tests/e2e/wallet-transactions.spec.mjs` first checks the true empty state, then creates three synthetic ledger entries through the authenticated write route, reads them back from the persisted API, and refreshes the rendered page. It exercises search, posting-state and member filters, unknown dates, provenance, keyboard/touch refresh activation, mobile viewport bounds, and Axe accessibility checks.
- Development E2E: 4/4 projects passed (Chromium and WebKit, desktop and iPhone emulation), 0 failures and 0 skips: [`wallet-transactions-focused.log`](../../../logs/wallet-transactions-focused.log).
- Production E2E: 4/4 projects passed, 0 failures and 0 skips: [`wallet-transactions-production-e2e.log`](../../../logs/wallet-transactions-production-e2e.log).
- Strict TypeScript check: [`wallet-transactions-typecheck.log`](../../../logs/wallet-transactions-typecheck.log). Production build: [`wallet-transactions-build.log`](../../../logs/wallet-transactions-build.log).
- Actual production-rendered empty-state, initial and loaded-activity viewports are in [`evidence/screens`](../../../screens/): `wallet-transactions-empty-{chromium,webkit}-{desktop,mobile}.png`, `wallet-transactions-{chromium,webkit}-{desktop,mobile}.png`, and `wallet-transactions-activity-{chromium,webkit}-{desktop,mobile}.png`. Desktop and mobile captures were inspected after the empty-state correction.
- Screenshot SHA-256 manifest: [`screenshots.sha256`](screenshots.sha256).

All data is synthetic and local. These tests do not connect an issuer, bank, mailbox, or real household. There is no automatic issuer feed, statement reconciliation, complete transaction history, reward/bonus projection from issuer transactions, live source-coverage proof, or family-use qualification. This increment maps only the interactive explorer requirement R450 and remains `IMPLEMENTED_UNVERIFIED`.
