# Gmail event correlation and mobile consent evidence

This engineering slice reduces duplicate lookup work for supported order lifecycle mail while keeping the source boundary explicit.

## Behavior

- Amazon-format order references are indexed only as SHA-256. The full parsed reference remains inside the encrypted owner-private source preview.
- The worker retries only bounded, retained, clean observations from the same authorized Gmail mailbox. A candidate must belong to the same owner and household and point to an active pending or confirmed review. The repository reopens and decrypts each bounded candidate before exact reference comparison.
- Exactly one exact candidate becomes `matched_unverified`; zero or multiple candidates remain unmatched or ambiguous and can be retried. A match opens the corresponding pending order review. It does not confirm the order or change delivery, return, refund, deadline, eligibility, Wallet, bonus, or merchant state.
- Gmail access is read-only and mailbox-wide at Google's OAuth scope. The current screen presents the complete access, retention, and action disclosure before enabling the authorization choice. Narrow import options remain separate and unchecked by default.
- Return Mode states the external action boundary before presenting owner-imported return material: no merchant or carrier action is submitted, and any authorization reported by the owner remains an assertion.
- Refund capture replaces empty, disabled forms with the exact prerequisite and a direct route: Orders to start an item return, Returns to finish a merchant-presented method, then refund expectation, event, and evidence-backed allocation in order. Future step panels stay out of the way until an expectation exists; the empty state shows one next action and the remaining short sequence. This does not create a return, infer a refund, or submit an action.
- Refunds now use owner-facing coverage language instead of a raw enum, and the empty-state copy is reduced to the actual next decision. The mobile capture is a viewport screenshot (not a stitched full-page image that can place the fixed navigation bar over content). The test taps “Review orders” and verifies the destination heading.

## Verification

The artifacts in this directory are synthetic engineering evidence only. They do not establish live source coverage, Google restricted-scope approval, or household qualification.

- `full-unit.log`: full Node test suite, with exact pass/fail/skip totals at end of file.
- `targeted-browser.log`: Gmail consent, automatic order-review, exact event-to-order review link, and purchase/return workflows across Chromium and WebKit desktop and mobile emulation. The first run exposed a stale Return Mode safety-copy assertion; `targeted-browser-initial-failure.log` retains that failure, and the later full rerun is the accepted result.
- `disclosure-browser.log`: current four-profile consent interaction and separate screenshots for default unchecked, full disclosure, selected, and collapsed states.
- `refund-prerequisite-browser.log`: four-profile empty-state and persisted refund-to-bonus journeys after removing blocked blank forms. The empty-state test also performs the Orders navigation. All 8 tests pass in each Chromium/WebKit desktop and mobile profile (32 total, zero skips). `refund-prerequisite-browser-initial-order-failure.log` and `refund-prerequisite-browser-missing-step-failure.log` retain earlier test-order and missing-prerequisite failures. `refund-prerequisite-browser-rerun.log` records an unsuccessful attempt started under Node 20; the accepted matrix was rerun under Node 26.13.0.
- `refund-prerequisite-mobile.log`: focused 1/1 Chromium mobile interaction rerun under Node 26.13.0.
- `refund-visual-baseline-generation.log`: created four platform-specific Playwright visual baselines for the empty refund prerequisite under Chromium/WebKit desktop/mobile. The subsequent full 32-case matrix passes against those baselines.
- `all-screen-captures.log`: one settled screenshot journey captures all 45 required screens in each of the four browser/viewport profiles (180 actual captures). The refreshed desktop and phone contact sheets are under `evidence/screenshots/review-contact-sheets/`.
- The four `refund-prerequisite-empty-*-darwin.png` snapshots under `tests/e2e/purchase-returns.spec.mjs-snapshots/` are visual regression baselines. The E2E also asserts the mobile navigation is visible, does not overlap the primary CTA, and the CTA opens the Orders heading.
- `node-runtime-guard.log`: verifies the browser runner stops before startup when invoked with Node 20.19.4; `.nvmrc` pins Node 26.13.0 and the accepted browser runs use that runtime.
- `full-unit.log`: 293/293 unit tests pass, zero skips. `typecheck.log`, `build.log`, `bundle-check.log`, and `diff-check.log`: strict TypeScript, production build, frozen bundle validation, and patch whitespace checks; all pass under Node 26.13.0.
- `gmail-browser-matrix.log`: the earlier focused Gmail-only four-profile run.
- `evidence/screens/gmail-disclosure-initial-*.png` captures the unchecked, disabled-consent state; `gmail-disclosure-expanded-*.png` captures the full disclosure before selection; `gmail-consent-selected-*.png` captures the owner-selected state; `gmail-disclosure-collapsed-after-consent-*.png` captures the collapsed follow-up state. `gmail-event-order-match-*.png` and `gmail-event-linked-order-*.png` capture the rendered event-to-review link and destination. `refund-prerequisite-*.png` captures the actual viewport, readable coverage state, single actionable prerequisite, and direct next step. Desktop and phone captures were visually inspected after the latest four-profile run. These are actual browser captures in the repository's `evidence/screens/` directory.

## Limits

Google OAuth is not configured in the test environment; no household account or live Gmail endpoint was contacted. Gmail source coverage remains unknown. Amazon's customer account was not accessed. Sender headers and email wording are not treated as merchant authentication. Receipt of a matching event only offers an owner review; all source-derived facts remain unverified until separately reviewed and supported.

## Automatic order timeline

The Orders review now reads matched lifecycle observations alongside the exact purchase. The read rechecks owner/household privacy, current connector and disclosure consent, active source-account mapping, source cleanliness/retention, same-mailbox order evidence, and the exact decrypted order reference. It returns only selected parsed facts plus capture metadata; raw email content is not exposed. Revoking the Amazon account label detaches the event and removes it from the timeline on the next read.

The display is read-only: it labels exact-reference correlation separately from sender and claim verification, shows explicit event facts and unknown return eligibility/method, and does not update canonical order, item, return, refund, Wallet, bonus, or merchant state. `T-PR004-GMAIL-CORRELATION-01` verifies persistence, exact source matching, owner isolation, and revocation. `T-PR004-GMAIL-CORRELATION-02` verifies the rendered message, keyboard/touch disclosure behavior, revocation removal, and screenshots on desktop and iPhone-sized Chromium/WebKit profiles.

Accepted synthetic engineering evidence for this extension:

- `timeline-unit.log`: Gmail connector/repository suite 26/26, zero skips. `timeline-full-unit.log`: the full repository suite 311/311, zero skips.
- `timeline-browser-matrix.log`: the owner path passed 4/4 across Chromium/WebKit desktop/mobile emulation; the captured interaction opens source details and verifies revocation removal.
- `timeline-typecheck.log`, `timeline-build.log`, `timeline-bundle-check.log`, and `timeline-diff-check.log`: strict TypeScript, optimized production build, frozen bundle check, and clean patch whitespace.
- `evidence/screens/gmail-event-lifecycle-timeline-{chromium,webkit}-{desktop,mobile}.png`: actual viewport captures. Chromium desktop, Chromium mobile, and WebKit mobile were visually inspected after the successful interactions.

These fixtures do not prove live Gmail/Amazon authenticity, complete mailbox or source coverage, item identity, current merchant eligibility, or family readiness. No real mailbox, Amazon account, issuer, or merchant was contacted.

`timeline-exact-release-audit.log` is the independent exact-denominator verifier result after this checkpoint. It remains `BLOCKED`: 0/971 engineering passes, 190 `IMPLEMENTED_UNVERIFIED`, 781 `NOT_STARTED`, and 981 failures. This UI/source-read slice does not satisfy Q0–Q8 or the independent release gates.
