# Product UI refinement checkpoint

This checkpoint implements the independent rendered UI review findings in the active Family OS worktree. All records and routes used during browser testing are synthetic.

## Changes

- Purchase item decisions expose `Unit n of m` only when the imported observation supplies both the exact unit ordinal and source quantity. Repeated identical units remain independently actionable; no display-row index is presented as a source fact.
- Renewal and closure review no longer render dependent forms before a private card account exists. The empty state links to Cards. If owner-scoped data cannot load, the form stays hidden and a retry is available.
- Bonus thresholds use one currency marker. The money formatter already includes `USD`; the duplicated prefix was removed.
- The compact phone header retains a truncated household name and removes the hidden breadcrumb prefix and separator together.
- The More sheet now moves focus into the dialog, traps Tab and Shift+Tab, handles Escape, makes background navigation inert, returns focus to its trigger on dismissal, and focuses the destination heading after navigation.
- The required Gmail access/retention/effects disclosure now has an explicit closed/open chevron and a 44px summary target. The control retains native details/summary keyboard behavior; Gmail authorization remains disabled until the disclosure is opened.
- The compact phone header now prioritizes the current route and visible household name. Theme and sign-out remain available in the More sheet instead of forcing long wallet titles off-screen.
- Mobile wallet review links stack below their summaries and retain single-line labels. Issuer eligibility evidence forms switch to one column on phones so long source/coverage labels do not compete with narrow controls.
- Eligibility statuses and applicant roles use readable labels while API enum values remain unchanged.
- Return Mode's synthetic QR fixture is a decodable 384×384 image. The test decodes it before import, hashes the exact returned private endpoint bytes, decodes those bytes back to the explicit `FAMILY OS SYNTHETIC TEST CODE — NOT A MERCHANT RETURN AUTHORIZATION` payload, checks the displayed image dimensions, and captures the true phone viewport. This exercises encrypted artifact display and scanning scale; it is not an authentic merchant label or authorization.
- Wallet bonus entry forms use one column on phone widths. Keep long source and minimum-spend labels with their controls, rather than compressing owner entry into narrow side-by-side fields.
- Return Mode recovery deep-links to the exact package evidence record and focuses that record after its owner-scoped data loads. Recovery never opens, replaces, or fabricates a missing artifact.
- Issuer follow-up history shows the newest ten entries first. “Load earlier updates” adds twenty cursor-bounded entries at a time, announces the result to assistive technology, and leaves the append-only event store intact.

## Durable interaction patterns

- Forms with long provenance, date, amount, or eligibility labels switch to one column below 768 CSS pixels; verify field fit and horizontal overflow at a phone viewport.
- An unavailable private artifact state routes back to its exact parent record. If that record loads asynchronously, focus and scroll to its stable package anchor only after the record is present.
- Long append-only histories start with a bounded newest-first page. A native, touch-sized “Load earlier” button uses the returned cursor, announces progress/result, and keeps all earlier rows reachable without rendering or decrypting them up front.

## Verification evidence

- `independent-review.md`: read-only review scope, the confirmed Gmail-disclosure P2, the correction, and the independent no-further-P1/P2 re-review.

- `../gmail-event-correlation/design-review-findings-final-browser.log`: focused cross-browser UI contracts for mobile identity, dialog keyboard behavior, prerequisite empty/error states, and readable eligibility labels.
- `../gmail-event-correlation/unit-identity-and-synthetic-qr-browser.log`: repeated-unit decisions and private synthetic QR retrieval in Chromium and WebKit, desktop and mobile.
- `../gmail-event-correlation/bonus-currency-browser.log`: bonus progress and single-currency display in four browser profiles.
- `all-screen-refinement-final.log`: final all-route, responsive-width, navigation, accessibility, error-state, and screenshot matrix (60 tests per profile, four profiles). The prior `../gmail-event-correlation/screen-contracts-final.log` retains the first full rerun that found and drove the phone header correction.
- `phone-wallet-layout.log`: focused Chromium and WebKit phone assertions for one-line page actions, viewport containment, and the single-column eligibility form.
- `eligibility-visual-baseline-create.log` and `eligibility-visual-baseline-verify.log`: create then verify read-only Chromium and WebKit phone screenshot baselines for the entire eligibility route, including the mobile header, page action, field rhythm, and fixed navigation (2/2 pass). Baselines are `phone-wallet-eligibility-{chromium-mobile,webkit-mobile}-darwin.png` under `tests/e2e/screen-contracts.spec.ts-snapshots/`.
- `gmail-disclosure-visual-create.log` and `gmail-disclosure-visual-verify.log`: verify the consent interaction and open/closed chevron state in all four browser profiles, plus eight browser-specific collapsed/expanded visual baselines in `tests/e2e/gmail-disclosure.spec.ts-snapshots/`.
- `gmail-disclosure-screen-refresh.log`: route and full 45-screen capture rerun (2 tests per profile) after the final disclosure affordance change.
- `gmail-disclosure-axe-final.log`: reruns the serious/critical accessibility scan for overview, purchase action, Gmail authorization, and Return Mode screens in all four profiles (4/4 pass).
- `build-final-disclosure.log`, `typecheck-final-disclosure.log`, `bundle-check-final-disclosure.log`, `ledger-validation-final-disclosure.log`, and `audit-final.log`: sequential release-tree checks after the final UI/CSS edits; the audit reports zero vulnerabilities. The SPDX SBOM is refreshed at `evidence/SBOM.spdx.json`.
- `typecheck-concurrent-build-race.log`: preserves a resolved TS6053 generated-type race from overlapping the build and typecheck; the serial typecheck after the completed build passes.
- `final-visual-captures.log`: after shortening eligibility copy, reruns the eligibility route/layout assertions and recaptures all 45 route screens in each browser profile (3 tests per profile).
- `../../screenshots/review-contact-sheets/`: final route captures reviewed in labeled groups of 15 by desktop/mobile browser profile; individual full viewport captures remain next to them.
- `route-screenshots-production.log` and `production-route-screenshots.sha256`: latest production-build route capture, with 45 screens in each of Chromium desktop/phone and WebKit desktop/phone (180 hashed screenshots, all verified). Contact sheets were visually reviewed, followed by full-resolution Inbox/Overview desktop and Orders/Integrations phone review. See `independent-review.md` for the exact scope and limits.
- `../../logs/ui-ux-three-fixes-e2e-pass.log`: focused interaction run for phone bonus forms, package-specific Return Mode recovery, and 53-entry append-only issuer history; three flows pass in each Chromium/WebKit desktop/phone profile. `../../logs/ui-ux-snapshot-update.log` records the intentional newest-first history snapshot update.
- `../../screens/wallet-bonus-form-{chromium,webkit}-{desktop,mobile}.png`, `../../screens/purchase-return-mode-{chromium,webkit}-{desktop,mobile}.png`, and `../../screens/pr139-long-history-loaded-{chromium,webkit}-{desktop,mobile}.png` show the current focused states. `../../screens/purchase-return-package-recovery-chromium-desktop.png` captures the package-specific recovery destination after navigation; the exact-target viewport assertion passes in all four profiles. The test run uses synthetic data and a local Next.js dev server; it is not a production or live-household qualification.
- `orders-empty-production-e2e.log`: automatic Gmail intake is the primary Orders empty-state action, archive import stays available as backfill, and a failed order-store request remains an error until retry. Two flows pass in all four browser profiles (8/8); screenshots and `orders-empty-screenshots.sha256` include the empty and error states. `orders-empty-route-captures.log` refreshes the full 45-route matrix after the composition change.
- `../gmail-event-correlation/synthetic-qr-viewport-capture-create.log`: first exact-byte/decoder run and creation of the four Return Mode screenshot baselines. A no-update rerun is required to qualify those new baselines.
- `../gmail-event-correlation/mobile-household-snapshot-create-retry.log`: creation of the four household-header snapshots after the initial expected missing-baseline run.
- Screenshot baselines are under `tests/e2e/screen-contracts.spec.ts-snapshots/` and `tests/e2e/purchase-returns.spec.mjs-snapshots/`.
- Four synthetic QR captures are under `evidence/screens/purchase-return-synthetic-qr-*.png`; the screen review was performed on desktop and mobile captures. The baseline should also pass with snapshots read-only (see `synthetic-qr-final-browser.log`).

## Test-only QR libraries

- `qrcode@1.5.4` (MIT) encodes the local synthetic fixture; upstream package documentation and license: [soldair/node-qrcode](https://github.com/soldair/node-qrcode).
- `jsqr@1.4.0` (Apache-2.0) decodes the fixture and exact endpoint bytes; upstream package and license: [cozmo/jsQR](https://github.com/cozmo/jsQR).
- `pngjs@7.0.0` (MIT) reads PNG pixels for local decoding; exact pins are recorded in `package.json` and `package-lock.json`.

The generators and decoder are development dependencies only. The application does not generate, transform, or replace imported return artifacts.

## Production route review — 2026-12-01

The current production build passed 61 route, layout, accessibility, navigation, and offline-shell contracts per Chromium/WebKit desktop/phone profile (244/244, zero skips). The suite captured 45 routes per profile (180 screenshots), and all 12 labeled contact sheets were visually inspected. Hashed captures are verified by `ui-refinement-route-screenshots.sha256`; the isolated test log is `ui-refinement-production-route-matrix-unique.log`.

The screenshots mainly show honest empty states because this synthetic review workspace has no connected household sources. They support responsive shell and empty-state review; they do not qualify populated household data, actual merchant/issuer flows, or live source coverage. The focused interaction suite separately passed 12/12 across the four profiles for phone bonus entry, package-specific Return Mode recovery, and long closure-history pagination. The production Gmail preview flow passed 4/4 after adding explicit `Return eligibility: Unknown` and `Carrier acceptance: Unverified` states. I visually inspected the current desktop and phone receipt-preview screenshots; both states and the boundary copy are legible at those sizes. See `../../logs/ui-ux-three-fixes-e2e-pass.log`, `../gmail-return-receipts/production-final-e2e.log`, and `../../screens/gmail-return-receipt-{chromium-desktop,webkit-mobile}.png`.

## Source-empty copy refinement — 2026-12-01

- The overview empty state now points directly to connected sources and confirmed records.
- Orders makes automatic Gmail/Outlook ingestion the primary action and keeps one-time backfill as the secondary path. It states that source coverage remains unknown until each inbox period is reconciled and that return eligibility needs item-level evidence.
- Benefits keeps the issuer feed coverage state compact while leaving the owner-assisted exact-terms fallback available.
- This refinement retains the Nova monochrome tokens and existing responsive components. It changes copy and empty-state emphasis without asserting live data coverage.
- Current captures for all 45 required screen shells are stored in `evidence/screenshots/` for Chromium/WebKit desktop and mobile; the readme describes their synthetic fixture provenance. The matching browser checks are in the household overview, purchase empty-state, and screen-contract suites.
