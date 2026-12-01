# Gmail automatic purchase review

Engineering slice only. Tests use synthetic Gmail messages, an encrypted SQLite fixture, and an injected deterministic scanner. No Google account, Gmail API, Amazon account, merchant action, paid source, or real household record was used.

## Behavior

- Gmail disclosure v3 keeps an unchecked-by-default owner consent for automatic pending purchase reviews and adds a separate unchecked-by-default consent for lifecycle-message evidence retention.
- With consent, the bounded worker recognizes only the supported Amazon order-confirmation candidate. It checks sensitive-content retention rules, encrypts the exact message as private evidence, requires a fresh clean local malware scan, and persists an idempotent purchase review.
- The review remains `pending_review`; order and item facts remain unverified. Coverage, missing dates, return eligibility, eligible methods, and drop-off eligibility remain unknown. No issuer/merchant/financial action is sent.
- Sensitive, unscannable, unsupported, unauthorized, or unavailable cases do not create a purchase review. A private status row records only a bounded state and safe detail code. Owner-assisted review remains available when applicable.
- With lifecycle consent, supported order/shipment/delivery/cancellation/return/refund messages are also retained only after content screening and fresh clean scanning. The encrypted facts remain inside the Gmail preview; a separate private table stores the safe processing state and clean artifact reference. Neither event parsing nor retention changes canonical order, item, refund or Wallet facts.
- Existing v1/v2 disclosure receipts default to the newly added lifecycle option off and do not pass the v3 current-disclosure worker gate. Current-version consent, active owner membership, private record scope, enabled connector, and source consent are rechecked during processing.

## Verification

The focused test IDs are `T-PL038-GMAIL-AUTO-01` (automatic creation, provenance, unknown facts, idempotency and owner isolation) and `T-PL038-GMAIL-AUTO-02` (credential/OTP/PAN source rejected before scan, artifact or purchase persistence). Gmail disclosure and imported-message UI journeys run on Chromium and WebKit desktop and mobile emulation.

Latest engineering evidence on Node 26.13.0:

- Root unit suite: 292/292 passed, 0 failures or skips (`../gmail-events/automatic-event-full-unit.log`). It includes automatic event evidence capture, event opt-out-by-default, source/owner scoping, and independent delivery classification.
- Typecheck and optimized production build passed (`../gmail-events/automatic-event-typecheck.log`, `../gmail-events/automatic-event-build.log`).
- Frozen-bundle verification passed with 638 preserved wallet IDs, 971 unique requirements/tests, and 45 registered screen contracts (`../gmail-events/automatic-event-bundle-check.log`); `git diff --check` passed (`../gmail-events/automatic-event-diff-check.log`).
- Gmail disclosure and lifecycle+order import/review journeys: 2 tests in each of Chromium desktop, WebKit desktop, Chromium mobile emulation, and WebKit mobile emulation (8 total, 0 skips; `../gmail-events/automatic-event-browser-matrix-final.log`).
- Product UI route/action/calendar/benefits matrix: 56 tests passed in each of those four profiles (224 total, 0 skips; `product-ui-browser-matrix-layout-fix.log`). This includes all 45 screen shells, real navigation and Return Mode back-flow checks, source/unknown-state assertions, a full-width generic empty-state assertion, WCAG axe checks, PWA shell/cache checks, and rendered screenshots.
- Visual inspection of all-route contact sheets exposed and fixed a one-column desktop empty-state layout defect. Representative desktop and mobile captures were re-opened after the correction. Contact sheets are in `../../screenshots/review-contact-sheets/`; the individual 45-route captures for all four profiles are in `../../screenshots/`.

Focused Gmail screenshots are under `../../screens/`, including the new lifecycle and order composition captures.

## Limits

This does not establish Gmail query completeness or Amazon order coverage. Order imports remain unverified pending reviews; lifecycle emails are retained as unverified source evidence and are not item-level reconciliations. The application still does not make return/keep decisions or resolve issuer/merchant effects automatically. OAuth is unconfigured; the workstation has no ClamAV executable, so production runtime scanning will fail closed until a locally maintained scanner is installed. Google restricted-scope approval/security assessment, actual owner consent, phone installation, live source reconciliation, alerts, private deployment, backup restoration, and observation remain unqualified. This slice is not evidence that the family can use the application safely today.
