# Isolated JPEG return QR evidence — 2026-12-06

## Scope

The existing Gmail evidence pipeline recognized readable-text PDF labels and PNG QR images, but not common JPG/JPEG QR attachments. This isolated candidate adds exact MIME, filename, and JPEG signature matching, bounded QR-presence screening in the existing permission-limited parser process, a separately versioned owner consent, and clean-scan encrypted retention of the original attachment. The production checkout and live household data were not changed.

JPEG consent is independent of PNG consent. It can be enabled only with the existing lifecycle-evidence consent, is append-only under disclosure version `gmail-return-jpeg-qr-retention-v1`, and is checked again before artifact retention. If it is absent or revoked, the worker does not decode, scan, or retain the JPEG. Event replays remain idempotent.

The parser accepts only one exact-order named `.jpg`/`.jpeg` attachment with `image/jpeg` MIME and a JPEG signature, within the existing 10 MiB attachment cap. The isolated parser decodes at most 8 megapixels and 64 MiB, rejects sides above 4096 pixels, passes a temporary luminance buffer to the existing ZXing QR reader, and returns only `{ qrDetected: boolean }`. It zeroes its decoded buffers on completion. The caller stores the original image only after the local malware scan returns clean. No QR payload, image text, or decoded label fields are persisted. The original message body remains governed by existing capture consent and screening.

## Synthetic qualification

- Importer: **1/1** valid exact-order JPEG QR detected; **1/1** blank JPEG returned no QR; **2/2** malformed-signature and over-dimension inputs rejected with safe codes. MIME/filename/signature mismatch remains non-retainable.
- Gmail integration: **1/1** separately consented JPEG reached the scanner once, retained one clean-scanned encrypted artifact, appeared in Return Mode using original bytes, exposed no QR payload in persisted event/metadata/encrypted preview, created no order or return package, and replayed as a duplicate without rescanning. **1/1** PNG-only consent case blocked the JPEG before scanning or artifact creation.
- The QR screen itself never reports decoded text, and the integration checks a distinctive synthetic payload is absent from event, artifact metadata, and retained preview JSON. These assertions establish bounded behavior on these fixtures; they are not a general QR accuracy, capture-rate, or household-coverage estimate.
- The browser disclosure exercise adds a separately labeled JPEG option. It verifies independent opt-in, event-consent dependency and reset, API rejection of a non-boolean preference, and a 44 px minimum touch target across Chromium/WebKit desktop/mobile. Screenshot baselines and actual rendered captures are retained with the E2E log.
- Owner workflow actions: zero per attachment when the source is already authorized and both JPEG plus lifecycle consent are active. Initial source authorization and consent remain owner actions; no live owner source is connected.

## Dependency and boundaries

`jpeg-js@0.4.4` is pinned in `package.json` and `package-lock.json`. Its npm metadata declares BSD-3-Clause and no runtime dependencies. It is a pure-JavaScript decoder so the parser can continue to run without native add-ons under Node's permission isolation. The 2022 release age is recorded as a maintenance limitation; local audit reports no known advisories at qualification time. It runs only after a strict operation/MIME allowlist and bounded byte check. The existing version-pinned SPDX SBOM must include it.

JPEG QR detection does not validate QR contents, bind the QR payload to the Amazon account, establish a merchant authorization or deadline, make a keep/return decision, select a carrier/drop-off method, prove a return was accepted, or reconcile a posted refund. Image-only PDFs, PDF-embedded images/QR, visible text outside the QR, unsupported attachment types, Outlook attachments, and broader MIME coverage remain unsupported or owner-assisted. Real capture volume, household source coverage, false-positive/negative rate, exception rate, deadline precision, refund accuracy, and time saved remain **unknown** until authorized household sources are reconciled.

## Evidence

- `tests/importers/importers.test.mjs`
- `tests/platform/gmail-oauth.test.mjs` (`A1-RETURN-GMAIL-JPEG-QR-01/02`)
- `tests/e2e/gmail-disclosure.spec.ts`
- `evidence/logs/a1-return-jpeg-disclosure-e2e-four-profile-2026-12-06.log`
- `evidence/screens/gmail-disclosure-expanded-{chromium-desktop,chromium-mobile,webkit-desktop,webkit-mobile}.png`
- `evidence/screens/gmail-order-auto-consent-{chromium-desktop,chromium-mobile,webkit-desktop,webkit-mobile}.png`
- `evidence/implementation/amazon-automation-measurement/return-qr-jpeg-screenshots.sha256`
