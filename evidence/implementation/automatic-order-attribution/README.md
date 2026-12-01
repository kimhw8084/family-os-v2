# Automatic order attribution

## Product behavior

The supported Gmail worker can turn an authorized, narrowly matched Amazon order message into a private pending order review. The owner does not key in routine order IDs or item rows. A mailbox event can provide a source account and merchant order identifier, but it does not establish who placed the order, which retailer account was used, the seller, payment transaction, carrier tracking number, source completeness, or a return deadline/eligibility/method unless the message explicitly contains that fact. These remain `Unknown` with source reason and provenance. Quantity units retain a stable source-line identity and a separate unit ordinal.

Amazon archive import remains an optional one-time inventory cross-check. It is not a continuing Amazon connection. No Amazon password is stored and no Amazon or issuer action is submitted. Gmail authorization is currently unset in this checkout; all evidence here uses synthetic message bytes and a local encrypted test database.

## Rendered interaction and design changes

- Reduced the order identity explanation to concise `Unknown` values; the extraction reason remains available in accessible labeling and title text.
- Changed the nested import outline to a divider-led review row inside the main purchase workspace.
- Preserved separate merchant/payment/carrier identifiers and native progressive disclosures for account attribution and source-line item identifiers.
- The owner still confirms an imported order and chooses keep/return/exchange where the source cannot establish intent. This is a decision point, not a manual order log. Exact deadline facts remain optional, evidence-linked, owner-reported, and unverified until a qualified source confirms them.
- Real viewport screens were captured after opening the attribution and item-identifier disclosures; browser interaction tests continue through per-unit decisions and deadline assertions.

## Evidence

- `gmail-order-attribution.log`: `T-PR007/PR008/PR009-GMAIL-01`, 1/1 pass, 0 skipped. Exercises authorized synthetic Gmail capture, separate order identity fields, explicit unknowns and reasons, stable line IDs across quantity units, distinct source rows, provenance, encrypted persistence, duplicate replay, and owner isolation.
- `browser-matrix.log`: `T-PR007/PR008/PR009-UI-01` in Chromium/WebKit desktop and mobile emulation, zero skips. Exercises the rendered disclosures, concise unknown values, 44px mobile disclosure targets, imported order confirmation, per-unit choices, and exact owner-reported deadline evidence.
- `full-unit.log`: full root unit/integration suite, 319/319 passed, zero skips. `typecheck.log`, `build.log`, `bundle-check.log`, and `diff-check.log` record local release checks for the changed product surface.
- Screens: `evidence/screens/purchase-order-attribution-{chromium,webkit}-{desktop,mobile}.png` and `evidence/screens/purchase-item-identifiers-{chromium,webkit}-{desktop,mobile}.png`.

## Qualification boundary

This slice does not claim complete purchase automation or family readiness. Gmail OAuth is not configured; the route fixtures do not access a household mailbox. Actual Amazon coverage, complete retailer/account and issuer feeds, live return eligibility/methods, physical devices, deployment, alert delivery, and observed recovery remain unqualified. Requirement rows stay `IMPLEMENTED_UNVERIFIED`, never `PASS_ENGINEERING`.

## Final inbox and screen review — 2026-11-29

- Import Inbox now makes scheduled, owner-authorized Gmail intake the primary path and places the Amazon ZIP/CSV parser under `One-time archive backfill`. Copy keeps source coverage and return eligibility unknown and links to the source status screen. This changes presentation only; it does not configure OAuth or establish live source coverage.
- `private-imports-after-disclosure.log`: 5/5 archive/review flows in each Chromium/WebKit desktop and mobile profile.
- `inbox-automatic-intake-all-profiles-final.log`: automation CTA, hidden backfill control, contextual empty state, and browser console/page-error checks pass in all four profiles.
- `all-route-contracts-final.log`: all 45 route contracts pass per profile, including phone touch targets and browser error assertions.
- `route-screenshots-after-divider-final.log` captures all 45 routes in Chromium/WebKit desktop and phone profiles after the final composition. `evidence/screenshots/review-contact-sheets/` contains 12 refreshed contact sheets. The captures show synthetic fixture UI, not household source data.
- Independent design review found an oversized empty archive-history card. The final inbox uses a content-sized, divider-led history section with one short empty-state line. `inbox-empty-state-refinement-final.log` records the earlier content-bound check; the final four-profile full route run is the post-layout contract and visual evidence. The initial assertion-only mismatch is retained in `inbox-empty-state-refinement-initial-failed-assertion.log` and was corrected to test visible geometry rather than browser-specific CSS serialization.
- `local-clamav-e2e-final.log` verifies the actual local ClamAV path against a synthetic clean Amazon archive and EICAR quarantine case in Chromium/WebKit desktop and phone profiles. The initial disclosure mismatch log is retained separately; the test now opens the intentional one-time archive disclosure before upload.
- Final local checks: unit 319/319 with zero skips; strict typecheck and optimized build pass; `npm audit --omit=dev` reports zero vulnerabilities; bundle and all 971 ledger rows validate. `release-audit-final.log` remains blocked with 195 unverified implementations, 776 not started, zero engineering passes, and 981 release failures.

## Final cross-browser requalification — 2026-11-29

- `full-e2e-import-history-dedup-final.log`: 105/105 passed in each of Chromium desktop, WebKit desktop, Chromium mobile emulation, and WebKit mobile emulation (420/420 total). This includes the 45-route contracts, mobile focus/touch flows, privacy-denial cases, and all wallet/purchase integration journeys.
- The browser suite found that joined evidence could duplicate an import-batch React key. The API now presents exactly one deterministic, owner-scoped summary per batch. `import-history-dedup-focused-final.log` and `import-history-dedup-regression-final.log` record the regression that attaches a second encrypted artifact to a batch, checks single-row API behavior, and verifies the inbox has no console error.
- Final checks: `evidence/logs/unit-after-import-history-dedup-final.log` (319/319, zero skips), `typecheck-after-import-history-dedup-final.log`, `build-after-import-history-dedup-final.log`, `audit-prod-after-import-history-dedup-final.log` (zero vulnerabilities), the frozen bundle check, exact ledger validation, and `git diff --check` all pass. Current release audit: `release-audit-import-history-dedup-final.log`.
- Engineering status is unchanged: 195/971 `IMPLEMENTED_UNVERIFIED`, 776 `NOT_STARTED`, zero `PASS_ENGINEERING`; the audit remains blocked with 981 failures. No live Gmail, Amazon, issuer, or merchant source is configured, and no source coverage, real-device installation, deployment, alert delivery, or observed recovery is qualified. Do not treat synthetic E2E as household readiness.
