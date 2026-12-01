# Parser-slice evidence

This slice supplies deterministic, owner-previewed parsers for RFC 822 `.eml`, mapped CSV statements, OFX/QFX statements, and text-based PDF statement rows. It emits normalized observations with field-level provenance, extraction method, a SHA-256 of the imported bytes, unverified preview state, and unknown source coverage. Identifiers from imported records are hashed before they are returned. Parser errors expose fixed codes rather than input excerpts.

Everything in tests and captured evidence is synthetic. These functions do not connect to a mailbox, bank, card issuer, Amazon, or other merchant; they do not persist data, verify a sender, authorize a source, decide returns/refunds/eligibility, or submit an external action. The caller must provide opaque source/evidence identifiers and a capture timestamp. The caller must show the parsed result for owner review and preserve the original evidence in its separately authorized storage layer.

The API is `packages/platform/importers/index.mjs`: `parseEml`, `parseCsvStatement`, `parseOfxStatement`, `parsePdfStatement`, and the safe-dispatch `previewImport`. Input limits and accepted shapes are exported as `IMPORT_LIMITS`. Monetary values use integer minor units and explicit supported currency codes; unknown currency, date format, or amount stays unknown.

## Verification

Run the focused parser tests with:

```sh
node --experimental-strip-types --test tests/importers/*.test.mjs
```

`importer-tests.log` records the focused and repository unit-test output. The JSON audit snapshots record the full dependency tree and production dependency tree at implementation time. npm reported zero advisories in both scans; this is point-in-time package advisory evidence, not a security certification.

## Known limits

- PDF support is text extraction for a narrow explicit transaction-row format. Scanned/image-only PDFs and unfamiliar layouts remain owner-review items; OCR is not bundled.
- Imported EML header strings are untrusted. The parser does not prove mailbox authorization or merchant authenticity. Attachments are counted only; they are not extracted, stored, or treated as evidence.
- CSV requires explicit column mapping and date format. OFX/QFX support covers parsed bank and card statement transaction lists. Neither adapter proves source-history completeness.
- The parser has byte, row, field, page, and extracted-text caps, but this slice is not running in a separate OS process. The platform requirement for process isolation, persistence, permissions, coverage reconciliation, and an application review queue remains open.
- “Unknown” coverage is always retained until a separate authorized source-inventory reconciliation proves a defined interval complete.

