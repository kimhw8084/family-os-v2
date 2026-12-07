# Exact-order return QR PNG retention — 2026-12-06

## Decision and boundary

This is an isolated A1 development-candidate change. The qualified `main` production release and household data are untouched. An owner may separately authorize one exact-order Amazon return-email PNG attachment for lifecycle evidence. The candidate requires a single attachment, Amazon-and-return message text, the exact order reference in the message, a `return` observation, a supported `return|label|qr|code` filename, matching `image/png` MIME and PNG signature, a file no larger than 10 MiB, and a separately stored current image-retention consent in addition to Gmail read-only and lifecycle-evidence consent.

The permission-limited parser rejects interlaced or malformed PNGs, image sides above 4096 pixels, and rasters above 8 megapixels before decoding. It decodes a QR in memory and returns only `{ qrDetected: boolean }`; the payload is neither returned nor logged. A no-code image is blocked. The original PNG is encrypted in the existing owner-private artifact store and must pass the existing local malware scanner with a fresh clean verdict before it appears in the Return Mode evidence picker. The existing database gate also rejects attaching a Gmail PNG event artifact without both current lifecycle consent and explicit QR-image consent.

The readable-text PDF path keeps its earlier versioned disclosure. QR-image retention has a separate append-only consent record and version (`gmail-return-qr-retention-v1`). Disabling lifecycle evidence clears the QR checkbox in the UI and blocks future use. Existing QR artifacts are retained as previously authorized private source records; turning off future capture does not silently delete previously saved evidence.

This is evidence retention, not merchant verification. A QR's decoded text is not interpreted, so the scan does not establish a valid return authorization, merchant provenance, expiry, eligibility, drop-off method, carrier acceptance, or refund. The original may contain other visible personal data; visible image text outside the QR is not OCR-screened, which is disclosed next to the distinct opt-in. JPEG, PDFs containing image-only QR codes, multiple attachments, messages without the exact order reference, and image-only labels without a decodable QR remain owner-assisted exceptions. No deadlines, package state, canonical purchase, Wallet event, or external merchant action is created.

## OSS selection

- `@zxing/library@0.23.0` is pinned as a production dependency, Apache-2.0. The upstream release carries a verified GitHub signature and the current upstream release notes include decoder error-robustness changes. The upstream project states that it is in maintenance mode, so use is restricted to this one QR-presence check. [Upstream release](https://github.com/zxing-js/library/releases/tag/v0.23.0), [license and project status](https://github.com/zxing-js/library).
- `pngjs@7.0.0` is pinned as a production dependency, MIT. It decodes only after a PNG signature, dimensions, side length, interlace method, compressed input size, and pixel-count preflight. [Package metadata](https://www.npmjs.com/package/pngjs), [upstream repository](https://github.com/pngjs/pngjs).
- Existing `jsqr@1.4.0` remains a dev-only fixture/visual-test utility; it is not promoted into the worker. The production decoder is the pinned ZXing package, not a browser-supplied QR library.
- `npm install` audit during the change reported **0 vulnerabilities** across 167 packages; the final exact-release audit is recorded separately. No service or paid API was added.

## Synthetic qualification

The independent fixture contains one synthetic QR payload, a blank PNG, invalid bytes, and an oversized-dimension PNG. The importer test confirms the exact-order candidate and original bytes, successful in-memory QR presence detection, negative no-code behavior, pre-decode bounds rejection, safe malformed-image rejection, and that the decoder response contains no payload field. The Gmail integration test confirms the isolated parser is called only after current explicit consent, a clean scan gates encrypted retention, the exact original bytes remain owner-private and selectable in the existing Return Mode evidence list, replay does not duplicate the artifact or scan, no purchase/package state is asserted, and plaintext event/metadata fields do not contain the synthetic QR string. A separate negative test confirms the feature is off without its own opt-in and no image reaches the malware scanner or artifact store.

These fixture results are not a merchant-format benchmark: **QR presence: 1/1 synthetic positive; no-code: 1/1 rejected; dimension/malformed: 2/2 rejected; QR extraction precision, real-label recall, source coverage, return reconciliation accuracy, exception frequency, and household time saved: unknown/unmeasured.** No actual email, label, QR, mailbox, phone, or household record was used.

## Verification

- Full repository unit suite: **466 passed, 0 failed, 0 skipped** — `evidence/logs/a1-w1-unit-2026-12-06.log`.
- Importer/Gmail coverage includes the synthetic exact-order PNG positive, no-code and malformed/bounds negatives, separately opted-in encrypted persistence, replay idempotency, and no-consent blocking.
- Rendered consent interaction: **4/4 passed** across Chromium and WebKit desktop and iPhone-sized viewports — `evidence/logs/a1-return-qr-consent-e2e-2026-12-06.log`. The interaction checks keyboard/touch activation, the separate permission, disabling/re-enabling the parent permission, mobile copy visibility above the fixed nav, and current empty/disabled OAuth state. Screenshots inspected: `evidence/screens/gmail-disclosure-expanded-{chromium-desktop,webkit-desktop,chromium-mobile,webkit-mobile}.png` and `evidence/screens/gmail-order-auto-consent-{chromium-desktop,webkit-desktop,chromium-mobile,webkit-mobile}.png`.
- `npm run typecheck`: passed — `evidence/logs/a1-w1-typecheck-2026-12-06.log`.
- `npm run build`: passed — `evidence/logs/a1-w1-build-2026-12-06.log`.
- `npm audit`: **0 vulnerabilities** — `evidence/logs/a1-w1-audit-full-2026-12-06.log`.
- `npm run release:scope:check`: verified all **971 requirement mappings** remain present (R1=794, R2=142, R3=35). Production files/services and household data were not changed.

The deployment boundary remains unchanged: this candidate is not installed or exposed in production. Real source format coverage, owner consent, return/package association, automatic deadline reconciliation, real device installation, household automation accuracy and time saved remain unqualified.
