# Wallet implementation evidence

This evidence index covers the 638 preserved wallet requirement IDs. Family OS has a deterministic wallet domain and encrypted repository. This checkpoint adds a persisted owner-entered bonus tracker; it does not complete the wallet requirements. Only rows with mapped implementation evidence are marked `IMPLEMENTED_UNVERIFIED`. Live coverage stays `NOT_CONNECTED`.

## Persisted bonus slice

The signed-in member can record welcome, retention, referral, upgrade, or other offer terms at `/wallet/bonuses`. Terms and activity are written through the existing encrypted private wallet repository and re-read only within that member's authenticated household session. The route is `GET|POST /api/v1/wallet/bonus-progress`.

- Offer data includes a typed reward, exact minimum-spend threshold, owner-entered exact start/end dates, optional private card reference, source label/citation, source-as-of date, and an owner review assertion.
- If a source does not state a minimum spend, the owner may leave it blank; the stored threshold and progress remain unknown.
- Amounts in this workflow are deliberately USD-only and use integer minor units. Unknown currency precision, imprecise decimal text, invalid dates, unexpected fields, and malformed source references are rejected.
- A source URL is a member-provided citation; the app does not fetch or validate its contents. `artifact:<UUID>` must resolve to a clean retained owner-private artifact. An absent source date is shown as unknown and never replaced with the capture date.
- Only an owner-confirmed offer with dates and source facts can have a numeric threshold. Only dated, posted activity with owner-confirmed eligibility and a cited source adds to confirmed spend. Pending and unresolved amounts remain separate. Fees and cash advances do not qualify. A refund/reversal must link to a same-offer purchase and its cumulative amount cannot exceed that purchase.
- Source coverage always remains unknown, including when an owner cites an issuer URL. This workflow does not infer issuer eligibility, issuer rules, expected bonus approval, or completeness of transaction history.
- The app does not sign in to issuer accounts, store issuer passwords, submit financial actions, or encourage additional spending.

## Qualification evidence

- Full unit suite: `npm run test:unit` — 170 passed, 0 failed, 0 skipped; [`bonus-workflow-unit.log`](bonus-workflow-unit.log).
- Bonus workflow unit assertions: `node --experimental-strip-types --test tests/wallet/bonus-workflow.test.mjs` — 8 passed, 0 failed, 0 skipped.
- Focused browser integration: Playwright CLI with an isolated private test data directory/keyring and port 3107, `tests/e2e/wallet-bonuses.spec.ts` — Chromium desktop/mobile 2 passed. Synthetic records were persisted, read by the UI, and isolated by owner; the UI also saves unreviewed terms with an unknown threshold through its form. Anonymous read/write (401), cross-origin write (403), and cross-owner posting (404) were rejected. See [`bonus-workflow-e2e.log`](bonus-workflow-e2e.log) and Playwright result traces.
- App typecheck: `npm run typecheck` — exit 0; [`bonus-workflow-typecheck.log`](bonus-workflow-typecheck.log).
- Production build: `npm run build` — exit 0; [`bonus-workflow-build.log`](bonus-workflow-build.log).
- Requirement-level status and limitations: [`traceability.csv`](traceability.csv).

These runs qualify the synthetic engineering slice only. No real household source, device, alert, deployment, or observation has been configured, so they do not qualify live household operation. Comprehensive benefit catalog/change detection and automatic usage matching, renewals, account eligibility, issuer bonus accuracy, card/source coverage, transaction import/reconciliation, and cross-module closure/return effects remain open where not independently mapped in the traceability ledger.

## Persisted card benefits

The owner-only `/wallet/benefits` flow is integrated at `f803b3d`, with the confirmation control layout refined at `2b5190d`. Benefit terms and use events persist through the encrypted wallet record repository; the API derives remaining value from those private records on read. Supported USD cadence is monthly, quarterly, semiannual, calendar-year, or an owner-entered account anniversary. Unknown cadence, timezone, source provenance, enrollment, or party eligibility keeps value unknown. Pending and unresolved use is displayed separately from posted confirmed use. The account/eligible-party view is owner-scoped to active household members. It does not fetch issuer catalogs, enroll with issuers, match statement transactions, reverse persisted use, or prove source coverage.

- ID-specific tests `W-T-R127` and `W-T-R134` were added at `4029a1d` for owner-recorded enrollment evidence and exact multi-event aggregation with replay deduplication. Root unit suite: 222 passed, 0 failed, 0 skipped; [`p4-wallet-benefit-id-tests.log`](../../logs/p4-wallet-benefit-id-tests.log).
- Browser integration for benefit persistence and owner isolation passed in Chromium/WebKit desktop and iPhone emulation (4 benefit cases). The combined Gmail/benefit run is [`p4-commit-2b5190d-connectors-benefits-e2e.log`](../../logs/p4-commit-2b5190d-connectors-benefits-e2e.log); screen captures are under [`evidence/screens`](../../screens/).
- Root traceability rows for R101, R102, R122, R127, R130, R133 and R134 remain `IMPLEMENTED_UNVERIFIED`; see [`requirement-status.csv`](../../requirement-status.csv). They do not establish a complete catalog, current issuer terms, actual household eligibility, automatic statement matching, or live alerting.

## Owner-private closure review

The `/wallet/closure` screen provides an owner-entered, per-account checklist in encrypted versioned `closure_check` records. Account-specific terms and resolved manual obligations need dated sources and explicit owner confirmation. Unknown, stale, open, unmatched refund, unresolved bonus, or missing owner-attestation evidence keeps readiness blocked. A ready status means only that the owner can review the next steps manually.

System refund and bonus records remain visible; manual entries cannot dismiss them. Unmatched refund links block account readiness until their source purchase and account relationship are known. The route is owner-only and does not contact an issuer, request closure, change account lifecycle, or claim complete source coverage. There is no issuer connection, closure observation, or post-closure monitoring.

- Unit evidence: [`closure-review-unit.log`](closure-review-unit.log), 247 passed, 0 failed, 0 skipped on Node 26.13.0.
- Browser evidence: [`closure-review-e2e.log`](closure-review-e2e.log), 4 passed across Chromium/WebKit desktop and mobile emulation. Anonymous/member denial, same-origin checks, unsafe source rejection, idempotent replay, account-linked bonus progress and refund projection, unmatched-refund blocking, persistence, and layout were exercised. Screenshots are [`wallet-closure-chromium-desktop.png`](../../screens/wallet-closure-chromium-desktop.png), [`wallet-closure-webkit-desktop.png`](../../screens/wallet-closure-webkit-desktop.png), [`wallet-closure-chromium-mobile.png`](../../screens/wallet-closure-chromium-mobile.png), and [`wallet-closure-webkit-mobile.png`](../../screens/wallet-closure-webkit-mobile.png).
- Typecheck and production build: [`closure-review-typecheck.log`](closure-review-typecheck.log), [`closure-review-build.log`](closure-review-build.log).
- Post-merge integrated verification: [`closure-integrated-verification.md`](closure-integrated-verification.md) records 249 passing unit tests, all four closure browser profiles, strict typecheck, production build, exact bundle validation, and the 971-row ledger check.
- Scope and remaining limitations: [`closure-review-slice.md`](closure-review-slice.md).
