# Active-checkout engineering verification — 2026-12-02

## Scope and boundary

This report describes the active development checkout at base `c8737c1731c47a73015aade8d3cda986fc79d986`. The active tree contains uncommitted work and is not the source code currently on public GitHub `main`. It was run with synthetic fixtures only. No household records, real mailbox, merchant/issuer account, or live source data were used.

## Results

- Full unit suite: 408 passed, 0 failed, 0 skipped. Log: `evidence/logs/full-unit-20261202.log`; SHA-256 `cbf1d3889fe0bc2c6af16d24e711263a22564723205f96e4bde06f9be7e60dab`.
- Focused Gmail, Amazon extraction, persistent worker, and purchase persistence suite: 99 passed, 0 failed, 0 skipped. Log: `evidence/logs/amazon-gmail-worker-unit-20261202.log`; SHA-256 `e9878c5cc6fd9dc3c518105b831a9d0c3fb704ff8aa6d598aac4ff31cf0ecff4`.
- Rendered Gmail/Amazon review and source coverage E2E: 7 tests in each of Chromium desktop, WebKit desktop, Chromium mobile, and WebKit mobile; 28 passed, 0 failed, 0 skipped. Log: `evidence/logs/gmail-amazon-e2e-20261202.log`; SHA-256 `71d073db6d9c0b814efe40400cc8121291061c454fdc63b2e51d0d3b39bb3b02`.
- TypeScript check and production build passed. Logs: `evidence/logs/typecheck-20261202.log`, `evidence/logs/build-20261202.log` (SHA-256 `9313595e60cac305867de7b05dadec527ef97b53857229ba43da910859a97d88`).
- `tools/check_bundle.py` passed, preserving all 638 wallet requirements; release scope check passed with exactly 971 mappings (R1 794, R2 142, R3 35); `tools/evidence_ledger.py validate` passed with exactly 971 rows.
- `npm audit --omit=dev`: 0 vulnerabilities. Log SHA-256 `6d8c5c8f3d7684adb070417bd608d01ae90aa3dc26a65af03ffda4955f38d9a3`.
- Gitleaks 8.30.1 found no findings in 601 source/config/test/documentation artifacts after excluding archived logs and dependency installations, and no findings in the six current-run logs. Summary: `evidence/logs/source-secret-scan-summary-20261202.txt`.
- 439 rendered synthetic screen captures are present under `evidence/screens/`; this run visually inspected the Gmail import/review, source-coverage, action-inbox, and return-mode examples.

## Exact release audit

The exact audit remains blocked. R1: 794 IDs, 210 `IMPLEMENTED_UNVERIFIED`, 584 `NOT_STARTED`, six gates open, 801 failures, and no exact release commit. Full scope: 971 IDs, 214 `IMPLEMENTED_UNVERIFIED`, 757 `NOT_STARTED`, zero engineering passes, 981 failures, and live status `BLOCKED`. Audit logs: `evidence/logs/current-active-r1-scoped-audit-20261202.log` and `evidence/logs/current-active-full-audit-20261202.log`.

PL021 now has an ID-specific same-version reassignment assertion and is mapped `IMPLEMENTED_UNVERIFIED`; the focused 4-test action suite passes with zero skips. Evidence: `evidence/implementation/platform/action-assignment-concurrency-2026-12-02.md` and `evidence/logs/action-assignment-concurrency-20261202.log` (SHA-256 `d458867dba70e69e669c79770e720eed280b910ae9220efb78ac684b0ff062e5`).

The browser and unit results are synthetic engineering evidence. The local OAuth provider is unconfigured. Owner consent and source/date reconciliation, real Gmail/Outlook/Plaid/Amazon/issuer/merchant coverage, private deployment, physical iPhone/Android installation, delivered notifications, witnessed backup recovery, and seven-day operation remain outstanding. Do not enter family data or infer household readiness from these results.


## PL021 public integration checkpoint — 2026-12-02

The PL021 same-version reassignment regression and its per-ID evidence record were pushed to GitHub main at 1fcced8fe5ec61d3db4e41bfd8b197d802f00e73; remote SHA matched. Public exact status after this update is R1 211 implemented-unverified / 583 not started, 801 failures, six gates open; full scope 215 / 756, 982 failures, zero engineering passes. Broader active source changes remain local and are not represented by that public commit.
