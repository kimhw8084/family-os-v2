# Gmail Amazon event observations

Date: 2026-11-28 (America/Chicago)

## Shipped in this slice

- The authorized Gmail poller now parses six narrow Amazon message event types into the existing owner-private preview: order confirmation, shipment, delivery, cancellation, return, and refund.
- Each extracted value carries source, evidence, capture time, content hash, and extraction provenance. Order references repeated in subject and body are counted once; conflicting references, event types, dates, or refund amounts stay unknown.
- Shipment and delivery are separate event types. Explicit carrier and tracking labels are retained as unverified facts. A shipment message never sets a delivery fact or return eligibility.
- Gmail's existing message-ID idempotency persists the event inside its encrypted preview. Replaying a message does not create another import batch or action. The parser is unavailable to generic EML/file import without the internal authorized-Gmail capability.
- Under a distinct versioned owner opt-in, the persistent poll now also screens, encrypts and locally scans supported lifecycle emails, then records a deduplicated owner-private `captured_unverified` evidence state. Blocked and consent-race outcomes retain only safe reason codes. The UI surfaces captured lifecycle evidence on the corresponding imported message, including when one email also contains an order candidate.
- The Integrations screen now presents an order event and order summary together, uses a compact responsive fact grid, and removes duplicate order facts and repeated warnings. Unknown reasons remain available through the accessible label and title. Mobile header actions stack to avoid narrow wrapping.

## Safety and scope boundary

The sender is not authenticated, event facts remain unverified, and source coverage remains unknown. Email observations do not update Purchases, returns, refunds, deadlines, eligibility, Wallet, bonuses, or merchant state. A purchase draft still requires an owner action, exact-source re-fetch, encrypted artifact retention, and a fresh local safety scan. The new event table stores processing state and a clean source-artifact reference, not duplicate cleartext event facts; candidate values remain in the encrypted Gmail preview. There is no live Gmail configuration or Amazon source coverage in this environment.

## Evidence

- `automatic-event-full-unit.log`: the complete unit suite passed 292/292, zero failed or skipped. The opt-in test proves event retention stays off by default; the capture test proves clean encrypted evidence, item-unknown state, source scoping and message replay idempotency; sensitive credentials, OTPs and PANs are rejected before scanner/artifact writes.
- `automatic-event-browser-matrix-final.log`: Gmail disclosure and imported lifecycle+order review journeys passed twice each in Chromium desktop, WebKit desktop, Chromium mobile emulation, and WebKit mobile emulation (8/8, zero skips). The browser asserts visible default search, separate consent choices, event classification, retained-evidence state, unknown return method, and no canonical record effect.
- `automatic-event-typecheck.log`, `automatic-event-build.log`, `automatic-event-bundle-check.log`, and `automatic-event-diff-check.log`: all commands exited 0.
- `automatic-event-exact-release-audit.log`: release remains blocked with 0/971 `PASS_ENGINEERING`, 182 `IMPLEMENTED_UNVERIFIED`, 789 `NOT_STARTED`, 981 failures, incomplete Q0–Q8, Q9 blocked, and no release commit. The binding bundle check passed.
- Screens: lifecycle signal and order candidate at `evidence/screens/gmail-import-lifecycle-{chromium,webkit}-{desktop,mobile}.png`; order detail at `evidence/screens/gmail-import-review-detail-{chromium,webkit}-{desktop,mobile}.png`; the two-consent disclosure at `evidence/screens/gmail-disclosure-top-{chromium,webkit}-{desktop,mobile}.png`; full-page browser captures at `evidence/screens/gmail-import-review-{chromium,webkit}-{desktop,mobile}.png`.

## Qualification limits

These are synthetic engineering fixtures, not household qualification. The browser run used mobile emulation, not physical iPhone or Android hardware. Node `26.13.0` was installed locally and the complete unit suite, typecheck, build, Gmail four-profile browser matrix, and release audit ran on the declared runtime. Exact-release qualification remains blocked: 0/971 engineering passes, Q0–Q8 incomplete, Q9 blocked, and no release commit named. Pattern coverage, source completeness, live OAuth, cross-source deduplication, carrier-specific formats, and canonical event reconciliation remain unqualified.
