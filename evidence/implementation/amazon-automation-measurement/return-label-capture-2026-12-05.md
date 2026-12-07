# Gmail return-label capture — 2026-12-05

## Status and boundary

This is an isolated development candidate on `codex/a1-w1-automation-foundation`; the running production `main` release was not changed. It uses synthetic email and label bytes. No household mailbox, Amazon account, real return label, device, or actual QR code was used. It does not qualify R0 or live household automation.

## Automatic path

When the owner has enabled the v6 Gmail event-evidence consent, an authorized message can create a private source artifact if all of these conditions hold: the parser found one exact unverified Amazon return event; the message body repeats that exact Amazon order number and explicitly identifies Amazon and a return; there is exactly one attachment; the basename indicates a return, label, QR, or code; it is a PDF with matching MIME, extension, and file signature; the file is no larger than 10 MiB; the message body and headers contain no recognized credential or payment-field marker; and the existing isolated PDF parser extracts readable text with no recognized password, one-time-code, PIN, CVV, or Luhn-valid full card-number pattern.

The app retains the original attachment bytes only. It discards the raw MIME message, records bounded file hash/type/size and existing source provenance, encrypts the file in the owner-private artifact store, and requires the local scanner to return `clean`. The artifact is available to the existing Return Mode evidence picker. Its source event remains `unverified`, exact-order matching remains unmatched until the existing owner mapping/correlation rules apply, and the file does not establish a deadline, QR payload, return method, eligibility, carrier acceptance, refund, Wallet effect, or merchant state. No action is sent to a merchant.

Multiple or missing attachments, other filenames, opaque PNG/JPEG/image files, unreadable/image-only PDFs, signature mismatches, oversize input, sensitive content in extracted PDF text or message body/headers, nonmatching order references, or a forged/non-exact candidate fail closed. Nothing is retained for those cases. Image OCR and QR decoding are not implemented, so image-only files remain owner-assisted. Only Gmail currently takes this attachment-specific path; Outlook attachment retention was not added. A PDF can contain image content that text extraction cannot inspect; such QR payloads remain opaque and unverified, and this narrow screen is not a claim that the parser semantically validates a merchant label.

## Synthetic measures

- Positive fixture: **1/1** exact-order single-PDF label candidate; the artifact's bytes, MIME, byte size, SHA-256, clean scan, private ownership, Return Mode picker presence, and replay idempotency match expected values.
- Fail-closed negative fixtures: **11/11** across importer and Gmail integration checks for ambiguous attachments, sensitive body, sensitive header, invalid signature, unsupported name, opaque image, order-reference mismatch, greater-than-10-MiB attachment, candidate missing the exact order reference, password text in extracted PDF content, and an unreadable PDF.
- Persisted fields filled automatically for that fixture: one artifact reference, content hash, MIME type, byte size, source-account/message/batch provenance, capture time, and scan result. QR contents are not decoded. No field-coverage or match-accuracy percentage is inferred from this synthetic set.
- Extra owner file-selection/upload action: avoided for a supported retained Gmail attachment; the user still reviews/selects evidence in Return Mode and makes the item/return choices. Time saved was not measured.
- Real household source coverage, return/refund reconciliation accuracy, exception rate, and automation-driven effort reduction: **not measurable** because no real mailbox or history is connected.

## Verification

- Parser and Gmail integration suite: 69 passed, 0 failed, 0 skipped. It proves isolated PDF text screening, encrypted-at-rest artifact persistence, clean-scan gating, owner-only readback, Return Mode evidence-picker visibility, no canonical order/package effects, no duplicate artifact on replay, and fail-closed parser cases. Log: `evidence/logs/a1-return-label-unit-2026-12-05.log`.
- TypeScript check: passed. Log: `evidence/logs/a1-return-label-typecheck-2026-12-05.log`.
- Next.js production build: passed. Log: `evidence/logs/a1-return-label-build-2026-12-05.log`.
- Gmail disclosure interaction: Chromium and WebKit desktop plus Chromium and WebKit iPhone-sized viewports passed (4/4). The test checks the v6 disclosure, authorization boundary, keyboard/touch consent interactions, and minimum mobile touch target. Log: `evidence/logs/a1-return-label-consent-e2e-2026-12-05.log`.
- Inspected rendered screenshots: `evidence/screens/gmail-order-auto-consent-chromium-desktop.png` and `evidence/screens/gmail-order-auto-consent-webkit-mobile.png`.

## Release blockers

The owner still needs a separate encrypted physical destination and successful non-sensitive restore before any real household records are staged. After controlled record staging, perform a second real-record restore. Gmail v6 consent and OAuth must be reviewed and explicitly authorized on the actual owner-controlled/sustainable configuration; Google restricted-scope eligibility remains unconfirmed. This candidate must pass scoped release and security review before it can replace the stable production release. Do not report real ingestion, source coverage, push delivery, or household effort savings until observed with authorized household sources and devices.
