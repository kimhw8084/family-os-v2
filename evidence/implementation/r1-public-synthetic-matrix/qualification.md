# R1 public-source synthetic verification

Date: 2026-12-01
Source under test: clean clone of public `main` at `ab2ed92589004ea5088892a995d1a835a3c27a87`
Data mode: generated synthetic household, mailbox, purchase, and issuer fixtures only.

## Verified in this checkpoint

| Check | Result |
| --- | ---: |
| Gmail import review and item-level unknown-date/eligibility flow | 28/28 E2E tests, Chromium and WebKit desktop/mobile |
| Outlook connector | 4/4 E2E tests, Chromium and WebKit desktop/mobile |
| Source coverage view | 4/4 E2E tests, Chromium and WebKit desktop/mobile |
| Purchase order recovery | 8/8 E2E tests, Chromium and WebKit desktop/mobile |
| Issuer wallet transaction ledger | 12/12 E2E tests, Chromium and WebKit desktop/mobile |
| Unit suite | 399 passed, 0 failed, 0 skipped |
| TypeScript | `npm run typecheck` passed |
| Production dependency audit | `npm run audit:prod`; 0 reported vulnerabilities |
| Immutable bundle integrity | `python3 tools/check_bundle.py` passed; 638 wallet IDs and 971 unique requirements preserved |
| Release scope map | `npm run release:scope:check` passed; R1=794, R2=142, R3=35 |
| Evidence ledger schema/denominator | `python3 tools/evidence_ledger.py validate` passed; exact 971-ID denominator |

The successful browser matrix and per-profile test names are recorded in `evidence/logs/r1-public-synthetic-matrix.log`. Screenshots and visual regression baselines were captured from the rendered app using only synthetic fixtures.

## Release decision: blocked

The exact R1 scoped verifier was run against this source tree and returned `BLOCKED` (exit 1): 794 R1 requirements, 209 `IMPLEMENTED_UNVERIFIED`, 585 `NOT_STARTED`, 6 required engineering gates still open, no exact release commit, and 801 reported failures. R1-Q1 through R1-Q6 remain `NOT_STARTED`; household/live status is `BLOCKED`.

These checks establish a synthetic engineering checkpoint only. They do not establish connected Gmail, Outlook, Plaid, Amazon, retailer return, or bank coverage; private HTTPS deployment; physical-device notification behavior; encrypted backup recovery; owner reconciliation; or the required seven-day observation. No source coverage or household readiness is claimed.

## Remaining work

Continue the R1 scoped verifier failures and gates. Use owner consent for real integrations only after the app, deployment, rollback, and recovery path have passed local safety qualification. Keep R2/R3 requirements open until their own assertions and release gates pass; the full-release verifier remains authoritative for R3.
