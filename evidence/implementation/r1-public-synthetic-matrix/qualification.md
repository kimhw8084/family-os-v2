# R1 public synthetic verification

Date: 2026-12-01
Application source under test: public `main` code checkpoint `0daf1a51c1846e395a78badcbc06b6f1fc099b3c`.
Data mode: generated synthetic household, mailbox, purchase, issuer, and source fixtures only.

## Verified at this checkpoint

| Check | Result |
| --- | ---: |
| Household overview persistence and failure/unknown states | Included in the production browser suite |
| Orders automatic-intake empty state, backfill fallback, source-period unknowns, and retryable error | Included in the production browser suite |
| Required route shells | 45 routes × Chromium/WebKit desktop/mobile = 180 synthetic captures |
| Focused production browser suite | 264 passed (66 per profile), 0 failed, 0 skipped |
| Unit suite | 416 passed, 0 failed, 0 skipped |
| TypeScript | `npm run typecheck` passed |
| Production build | `npm run build` passed |
| Production dependency audit | `npm run audit:prod`; 0 vulnerabilities |
| Immutable bundle integrity | `python3 tools/check_bundle.py` passed; 638 wallet IDs, manifest/checksums, and 971 requirement IDs preserved |
| Release scope map | `npm run release:scope:check` passed; R1=794, R2=142, R3=35 |
| Evidence ledger | Validated exact 971-ID denominator |
| R1 scoped verifier | `BLOCKED` (exit 1): 794 IDs, 585 `NOT_STARTED`, 209 `IMPLEMENTED_UNVERIFIED`, six engineering gates open, no exact release commit, 801 failures |
| Full verifier | `BLOCKED` (exit 1): 971 IDs, 758 `NOT_STARTED`, 213 `IMPLEMENTED_UNVERIFIED`, 981 failures |

The browser output is `evidence/logs/ui-refinement-0daf1a5.log`; unit/build/typecheck/audit and verification logs are under `evidence/logs/`. All 180 route captures are in `evidence/screenshots/`, with SHA-256 entries in `evidence/screenshots/SHA256SUMS`. Focused Orders empty/error captures and their hash list are under `evidence/implementation/design-refinement/`.

The full production browser matrix previously passed 516/516 with no skips at `259a3cc`; see `evidence/logs/full-e2e-production-259a3cc.log`. The current focused production rerun covers the changed source-empty UI, all route shells, navigation, responsive/accessibility/offline contracts, and failed-load behavior.

## Release decision: blocked

R1 is not qualified for household use. Q1 through Q6 remain `NOT_STARTED`; the exact R1 verifier has 801 failures. The passing synthetic flows do not establish connected Gmail, Outlook, Plaid, Amazon, retailer-return, issuer, bank, or statement coverage; private HTTPS deployment; physical-device notification delivery; encrypted backup recovery; migration/update rollback; owner reconciliation; or seven-day observation.

No source coverage or real household readiness is claimed. Keep the 177 R2/R3 requirements open. Continue the exact R1 scoped failures and the original full verifier; do not waive IDs or gates.
