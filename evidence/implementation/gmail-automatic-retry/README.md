# Gmail automatic order-review retry

## Implemented behavior

When an owner has enabled automatic pending purchase reviews, a narrow set of transient provider, local storage, or scanner failures is recorded with a retry count and due time. The persistent worker re-fetches the same authorized Gmail message, checks that the bytes still match the original SHA-256, and retries the already-retained encrypted normalized preview. Writes are idempotent. Retry work is bounded to six queued retries and two retries per worker tick.

Sensitive or credential-bearing mail, scanner rejection, changed or missing messages, oversized content, parser gaps, permanent authorization failures, consent changes, source disablement, and retry exhaustion do not proceed. Revoking the source or changing the active disclosure pauses due work. Recovery produces only an owner-private, unverified pending review; it does not establish merchant authenticity, line-item facts, return eligibility, source completeness, or a financial effect.

## Design review

The imported-message area uses a single divider-led list instead of nesting preview cards inside a section card. Privacy, verification, and coverage appear once at the section level. Retry count and due time fit into one compact status line. Inbox and preview actions remain at least 44 CSS pixels tall on phone profiles; opening the preview is progressive and does not expose a routine re-entry action while retry is queued. When automation has already created a private pending purchase review, its direct “Review order” link is available from the summary without opening the preview; unverified status stays beside that action.

## Engineering evidence

- `gmail-unit.log`: focused Gmail provider, retry recovery, content-change, revocation, and attempt-boundary assertions.
- `full-unit.log`: complete Node unit suite.
- `gmail-browser-matrix.log`: real rendered Gmail review flow in Chromium and WebKit desktop and phone profiles; each profile runs three interactions with zero skips.
- `gmail-automatic-review-direct-link-e2e.log` and `tests/e2e/gmail-import-review.spec.mjs-snapshots/gmail-automatic-retry-summary-*.png`: deterministic, unmasked pixel baselines for the retry summary across all four browser/viewport profiles. The test freezes the synthetic clock and still separately asserts the retry time and 44px phone targets.
- Four `evidence/screens/gmail-automatic-retry-*.png` captures show the rendered recovery state. E2E data and provider routes are synthetic and local.
- `T-PL038-GMAIL-AUTO-07` asserts the direct summary link for an automatically created pending review; the UI fixture is synthetic and does not claim a live mailbox test.
- `typecheck.log`, `build.log`, `bundle-check.log`, `diff-check.log`, and `ledger-validation.log` record the corresponding exact commands and results when present.

This evidence qualifies only the local engineering path. Gmail OAuth is not configured, no household mailbox was read, provider/scanner availability is not proven, and household source coverage remains unknown. Do not treat the synthetic route state or screenshots as live-source evidence.
