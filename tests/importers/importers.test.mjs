import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import QRCode from "qrcode";
import JPEG from "jpeg-js";
import { PNG } from "pngjs";
import {
  IMPORT_LIMITS,
  ImportError,
  parseCsvStatement,
  parseEml,
  parseOfxStatement,
  parsePdfStatement,
  extractPublicPdfText,
  normalizeAmazonGmailCandidate,
  normalizeAmazonMicrosoftGraphCandidate,
  inspectEmailArtifactRetention,
  inspectReturnEvidenceAttachment,
  inspectReturnLabelJpegContent,
  inspectReturnLabelPngContent,
  previewImport,
} from "../../packages/platform/importers/index.mjs";
import { qualifiesForAutomaticAmazonOrderObservation } from "../../packages/modules/purchases/repository.mjs";

const source = {
  sourceId: "owner-1:synthetic-mailbox",
  evidenceId: "artifact-synthetic-01",
  capturedAt: "2026-11-26T12:00:00Z",
};

function bytes(value) { return Buffer.from(value, "utf8"); }

function jpegFromPng(pngBytes, quality = 96) {
  const raster = PNG.sync.read(pngBytes);
  try { return JPEG.encode({ width: raster.width, height: raster.height, data: raster.data }, quality).data; }
  finally { raster.data.fill(0); }
}

function pdfWithPositionedLines(lines) {
  const operations = lines.map(({ text, x, y }) => `BT /F1 12 Tf ${x} ${y} Td (${text}) Tj ET`).join("\n");
  const stream = Buffer.from(operations, "ascii");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.byteLength} >>\nstream\n${operations}\nendstream`,
  ];
  let document = "%PDF-1.4\n";
  const offsets = [0];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(Buffer.byteLength(document, "ascii"));
    document += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(document, "ascii");
  document += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) document += `${String(offset).padStart(10, "0")} 00000 n \n`;
  document += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return bytes(document);
}

function pdfWithLines(lines) {
  return pdfWithPositionedLines(lines.map((text, index) => ({ text, x: 72, y: 720 - index * 18 })));
}

test("T-PL-FI-001: CSV rows use explicit column mappings, exact minor units, row provenance, and unknown coverage", () => {
  const result = parseCsvStatement({
    bytes: bytes("\uFEFFDate,Amount,Currency,Description,Transaction ID\n2026-11-21,-12.34,USD,\"Coffee, local\",bank-transaction-secret\n2026-11-22,8.99,USD,Possible refund,bank-transaction-2\n"),
    source,
    mapping: { date: "Date", amount: "Amount", currency: "Currency", description: "Description", transactionId: "Transaction ID", dateFormat: "ISO_DATE" },
  });
  assert.equal(result.status, "preview");
  assert.equal(result.source.trust, "unverified");
  assert.equal(result.coverage.status, "unknown");
  assert.equal(result.coverage.observedRecordCount, 2);
  assert.deepEqual(result.coverage.observedRange, { start: "2026-11-21", end: "2026-11-22" });
  assert.equal(result.observations[0].postedOn.value, "2026-11-21");
  assert.deepEqual(result.observations[0].amount.value, { minor: -1234, currency: "USD" });
  assert.equal(result.observations[0].description.value, "Coffee, local");
  assert.equal(result.observations[0].amount.status, "unverified");
  assert.equal(result.observations[0].amount.provenance.locator.row, 2);
  assert.doesNotMatch(JSON.stringify(result), /bank-transaction-secret/);
  assert.equal(result.observations[1].transactionType.value, null, "positive amounts are not assumed to be refunds");
});

test("T-PL-FI-002: missing or malformed CSV evidence remains unknown and unsupported locale dates are rejected", () => {
  const result = parseCsvStatement({
    bytes: bytes("Date,Amount,Description\n13/02/2026,10.00,Unknown date convention\n"),
    source,
    mapping: { date: "Date", amount: "Amount", description: "Description", dateFormat: "ISO_DATE" },
  });
  assert.equal(result.observations[0].postedOn.value, null);
  assert.equal(result.observations[0].postedOn.status, "unknown");
  assert.equal(result.observations[0].amount.value, null, "currency cannot be inferred from the row");
  assert.equal(result.observations[0].amount.reason, "currency_missing_or_invalid");
  assert.equal(result.coverage.status, "unknown");
});

test("T-PL-FI-003: malformed, duplicate-header, and excessive CSV inputs fail with safe codes", () => {
  assert.throws(() => parseCsvStatement({ bytes: bytes("Date,Amount\n2026-11-01,\"unfinished\n"), source }), (error) => error.code === "csv_parse_failed");
  assert.throws(() => parseCsvStatement({ bytes: bytes("Date,Date\n2026-11-01,2026-11-02\n"), source }), (error) => error.code === "csv_duplicate_headers_review_required");
  const rows = ["D,A", ...Array.from({ length: IMPORT_LIMITS.maxCsvRows + 1 }, () => "2026-11-01,1")].join("\n");
  assert.throws(() => parseCsvStatement({ bytes: bytes(rows), source }), (error) => error.code === "csv_row_limit_exceeded");
  assert.throws(() => parseCsvStatement({ bytes: Buffer.alloc(IMPORT_LIMITS.maxBytes + 1), source }), (error) => error.code === "input_too_large");
});

test("T-PL-FI-004: OFX and QFX parsing preserves exact signed amounts and hashes source transaction IDs", async () => {
  const data = `OFXHEADER:100\nDATA:OFXSGML\nVERSION:103\nSECURITY:NONE\nENCODING:USASCII\nCHARSET:1252\nCOMPRESSION:NONE\nOLDFILEUID:NONE\nNEWFILEUID:NONE\n\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD<BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261125000000<TRNAMT>-12.34<FITID>private-fitid-77<NAME>Desk lamp</STMTTRN><STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261126000000<TRNAMT>8.99<FITID>private-fitid-78<MEMO>Merchant credit</STMTTRN></BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
  const result = parseOfxStatement({ bytes: bytes(data), source });
  assert.equal(result.observations.length, 2);
  assert.equal(result.observations[0].postedOn.value, "2026-11-25");
  assert.deepEqual(result.observations[0].amount.value, { minor: -1234, currency: "USD" });
  assert.deepEqual(result.observations[1].amount.value, { minor: 899, currency: "USD" });
  assert.equal(result.observations[1].description.value, "Merchant credit");
  assert.equal(result.observations[0].state, "unverified_preview");
  assert.doesNotMatch(JSON.stringify(result), /private-fitid-77/);
  assert.equal(result.coverage.status, "unknown");
  const qfxData = data.replace("OFXHEADER:100", "OFXHEADER:100\nINTU.BID:3000");
  const qfxPreview = await previewImport({ bytes: bytes(qfxData), source, format: "qfx" });
  assert.equal(qfxPreview.parserId, "ofx-qfx-statement");
  assert.deepEqual(qfxPreview.observations[0].amount.value, { minor: -1234, currency: "USD" });
});

test("T-PL-FI-005: OFX with unrecognized dates or absent currency never substitutes a date or zero amount", () => {
  const data = `OFXHEADER:100\nDATA:OFXSGML\nVERSION:103\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST><STMTTRN><DTPOSTED>20260230000000<TRNAMT>14.20<NAME>Unknown currency</STMTTRN></BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
  const result = parseOfxStatement({ bytes: bytes(data), source });
  assert.equal(result.observations[0].postedOn.value, null);
  assert.equal(result.observations[0].amount.value, null);
  assert.equal(result.observations[0].amount.reason, "currency_missing_or_invalid");
});

test("T-PL-FI-006: duplicated OFX FITID within one file is not counted twice and conflicts stay visible", () => {
  const record = "<STMTTRN><DTPOSTED>20261125000000<TRNAMT>-5.00<FITID>same-id<NAME>Test purchase</STMTTRN>";
  const data = `OFXHEADER:100\nDATA:OFXSGML\nVERSION:103\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD<BANKTRANLIST>${record}${record}</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
  const result = parseOfxStatement({ bytes: bytes(data), source });
  assert.equal(result.observations.length, 1);
  assert.ok(result.warnings.includes("record_2_duplicate_fitid_ignored"));
});

test("T-PL-FI-007: EML extracts only narrow preview facts and never authenticates sender headers", async () => {
  const eml = [
    "From: orders@amazon.com",
    "To: household@example.test",
    "Subject: Order confirmation 123-1234567-1234567",
    "Date: Wed, 25 Nov 2026 10:00:00 -0600",
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "",
    "Order Date: 2026-11-25",
    "Order Total: USD 31.78",
  ].join("\r\n");
  const result = await parseEml({ bytes: bytes(eml), source });
  const observation = result.observations[0];
  assert.equal(observation.classification.value, "order");
  assert.equal(observation.orderId.value, "123-1234567-1234567");
  assert.equal(observation.orderDate.value, "2026-11-25");
  assert.deepEqual(observation.orderTotal.value, { minor: 3178, currency: "USD" });
  assert.equal(result.source.trust, "unverified");
  assert.ok(result.warnings.some((warning) => warning.includes("sender_and_message_headers_are_unverified")));
  assert.doesNotMatch(JSON.stringify(result), /orders@amazon\.com|household@example\.test/);
});

test("T-PR006: EML preserves direct RFC message identifiers as unverified, sourced preview evidence", async () => {
  const eml = [
    "From: orders@amazon.com",
    "To: household@example.test",
    "Message-ID: <order-confirmation-01@amazon.example>",
    "In-Reply-To: <prior-thread-01@amazon.example>",
    "References: <root-thread-01@amazon.example> <prior-thread-01@amazon.example>",
    "Subject: Order confirmation",
    "",
    "Amazon.com order confirmation",
  ].join("\r\n");
  const result = await parseEml({ bytes: bytes(eml), source });
  const identity = result.observations[0].messageIdentity;
  assert.equal(identity.sourceTrust, "unverified", "RFC headers never authenticate the sender");
  assert.equal(identity.messageId.value, "<order-confirmation-01@amazon.example>");
  assert.equal(identity.messageId.provenance.locator.header, "message-id");
  assert.equal(identity.messageId.provenance.sourceId, source.sourceId);
  assert.equal(identity.inReplyTo.value[0], "<prior-thread-01@amazon.example>");
  assert.deepEqual(identity.references.value, ["<root-thread-01@amazon.example>", "<prior-thread-01@amazon.example>"]);
  assert.equal(identity.references.provenance.evidenceId, source.evidenceId);
  assert.equal(result.coverage.status, "unknown");
  assert.ok(result.warnings.some((warning) => warning.includes("sender_and_message_headers_are_unverified")));
  assert.doesNotMatch(JSON.stringify(result), /orders@amazon\.com|household@example\.test/);
});

test("T-PR006: forwarded original identifiers are read only from a bounded recognized forwarded-header block", async () => {
  const eml = [
    "From: household@example.test",
    "Subject: Fwd: Order confirmation",
    "",
    "Begin forwarded message:",
    "",
    "From: orders@amazon.example",
    "Date: Wed, 25 Nov 2026 10:00:00 -0600",
    "Subject: Amazon.com order confirmation",
    "Message-ID: <forwarded-order-01@amazon.example>",
    "References: <forwarded-root-01@amazon.example>",
    "",
    "Order # 123-1234567-1234567",
    "Message-ID: <body-spoof@example.test>",
  ].join("\r\n");
  const result = await parseEml({ bytes: bytes(eml), source });
  const forwarded = result.observations[0].messageIdentity.forwardedOriginalMessageIdentifiers;
  assert.equal(forwarded.status, "unverified");
  assert.equal(forwarded.value.length, 2);
  assert.equal(forwarded.value[0].messageId.value, "<forwarded-order-01@amazon.example>");
  assert.equal(forwarded.value[0].messageId.provenance.extraction, "recognized_forwarded_header_block_message_id_unverified");
  assert.equal(forwarded.value[1].messageId.value, "<forwarded-root-01@amazon.example>");
  assert.equal(forwarded.value[0].messageId.provenance.locator.forwardedBlockLine, 1,
    "the locator is relative to the decoded MIME body rather than the RFC822 header block");
  assert.equal(forwarded.omittedCount, 0);

  const folded = await parseEml({ bytes: bytes([
    "From: household@example.test", "Subject: Fwd: Order confirmation", "", "Begin forwarded message:", "",
    "From: orders@amazon.example", "Subject: Amazon.com order confirmation",
    "References: <folded-root@amazon.example>", "  <folded-parent@amazon.example>",
    "Message-ID: <folded-order@amazon.example>", "  <continuation@example.test>", "", "Order # 123-1234567-1234567",
  ].join("\r\n")), source });
  const foldedIdentity = folded.observations[0].messageIdentity;
  assert.equal(foldedIdentity.forwardedOriginalMessageIdentifiers.status, "partial");
  assert.deepEqual(foldedIdentity.forwardedOriginalMessageIdentifiers.value.map((row) => row.messageId.value), [
    "<folded-root@amazon.example>", "<folded-parent@amazon.example>",
  ], "folded References values are unfolded while an indented Message-ID continuation remains part of the prior field");
  assert.equal(foldedIdentity.forwardedOriginalMessageIdentifiers.invalidCount, 1,
    "the malformed folded Message-ID value stays visible as an issue, not a second header");

  const spoof = await parseEml({ bytes: bytes([
    "From: household@example.test", "Subject: Fwd: receipt", "", "Receipt text", "Message-ID: <body-only@example.test>",
  ].join("\r\n")), source });
  assert.equal(spoof.observations[0].messageIdentity.forwardedOriginalMessageIdentifiers.status, "unknown");
  assert.equal(spoof.observations[0].messageIdentity.forwardedOriginalMessageIdentifiers.value.length, 0,
    "body text outside a recognized forwarded header block is not promoted to an identifier");
});

test("T-PR006: duplicate, malformed, missing, and over-limit message identifiers stay explicit", async () => {
  const duplicates = await parseEml({ bytes: bytes([
    "Message-ID: <first@example.test>", "Message-ID: <second@example.test>", "In-Reply-To: malformed-id", "", "Body",
  ].join("\r\n")), source });
  const duplicateIdentity = duplicates.observations[0].messageIdentity;
  assert.equal(duplicateIdentity.messageId.value, null);
  assert.equal(duplicateIdentity.messageId.reason, "multiple_message_identifier_headers");
  assert.equal(duplicateIdentity.inReplyTo.value.length, 0);
  assert.equal(duplicateIdentity.inReplyTo.status, "partial");

  const invalidAtoms = await parseEml({ bytes: bytes([
    "Message-ID: <a..b@example.test>", "References: <root@example..test>", "", "Body",
  ].join("\r\n")), source });
  const invalidIdentity = invalidAtoms.observations[0].messageIdentity;
  assert.equal(invalidIdentity.messageId.value, null);
  assert.equal(invalidIdentity.messageId.reason, "message_identifier_invalid_or_over_limit");
  assert.equal(invalidIdentity.references.status, "partial");
  assert.equal(invalidIdentity.references.invalidCount, 1);

  const ids = Array.from({ length: 52 }, (_, index) => `<reference-${index}@example.test>`).join(" ");
  const bounded = await parseEml({ bytes: bytes([`References: ${ids}`, "", "Body"].join("\r\n")), source });
  const references = bounded.observations[0].messageIdentity.references;
  assert.equal(references.value.length, 50);
  assert.equal(references.value[0], "<reference-0@example.test>");
  assert.equal(references.value.at(-1), "<reference-49@example.test>");
  assert.equal(references.observedCount, 52);
  assert.equal(references.omittedCount, 2);
  assert.equal(references.status, "partial");

  const veryLargeReferences = Array.from({ length: 3_000 }, (_, index) => `<large-${index}@example.test>`).join(" ");
  assert.ok(veryLargeReferences.length > 65_536);
  const boundedField = await parseEml({ bytes: bytes([`References: ${veryLargeReferences}`, "", "Body"].join("\r\n")), source });
  const boundedFieldReferences = boundedField.observations[0].messageIdentity.references;
  assert.equal(boundedFieldReferences.value.length, 50);
  assert.equal(boundedFieldReferences.status, "partial");
  assert.equal(boundedFieldReferences.truncated, true);
  assert.equal(boundedFieldReferences.reason, "message_identifier_field_over_limit");
  assert.ok(boundedFieldReferences.observedCount < 3_000, "parsing work stops at the explicit header field bound");

  const absent = await parseEml({ bytes: bytes(["Subject: No identifier", "", "Body"].join("\r\n")), source });
  assert.equal(absent.observations[0].messageIdentity.messageId.reason, "message_identifier_not_present");
  assert.equal(absent.observations[0].messageIdentity.forwardedOriginalMessageIdentifiers.status, "unknown");
});

test("T-PL040-MIME-ATTACHMENT-01: bounded attachment fingerprints retain only hash, size, ordinal, and parent origin", async () => {
  const eml = [
    "From: synthetic@example.test",
    "Subject: Synthetic receipt with private attachments",
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="family-os-private-boundary"',
    "",
    "--family-os-private-boundary",
    "Content-Type: text/plain; charset=utf-8",
    "",
    "Receipt attached",
    "--family-os-private-boundary",
    "Content-Type: application/octet-stream",
    'Content-Disposition: attachment; filename="synthetic-private-label.txt"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from("synthetic-label-bytes-01").toString("base64"),
    "--family-os-private-boundary",
    "Content-Type: application/pdf",
    'Content-Disposition: attachment; filename="synthetic-private-receipt.pdf"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from("synthetic-receipt-pdf-fixture").toString("base64"),
    "--family-os-private-boundary--",
  ].join("\r\n");
  const result = await parseEml({ bytes: bytes(eml), source });
  const evidence = result.observations[0].attachmentEvidence;
  assert.deepEqual({ status: evidence.status, observedCount: evidence.observedCount,
    fingerprintedCount: evidence.fingerprintedCount, unavailableCount: evidence.unavailableCount, omittedCount: evidence.omittedCount }, {
    status: "complete", observedCount: 2, fingerprintedCount: 2, unavailableCount: 0, omittedCount: 0,
  });
  assert.deepEqual(evidence.fingerprints.map(({ ordinal, sha256, byteLength, status }) => ({ ordinal, sha256, byteLength, status })), [
    { ordinal: 1, sha256: "43c65c60d9ebb4425a691a259156ae5442685d705e645a276c7fc920c45b6f63", byteLength: 24, status: "unverified" },
    { ordinal: 2, sha256: "c33700e54b680573e223c4f60beb997cb208e31fc73f35dea0645149c2934aca", byteLength: 29, status: "unverified" },
  ], "expected digests were independently calculated from the fixture bytes");
  for (const fingerprint of evidence.fingerprints) {
    assert.deepEqual(fingerprint.provenance, {
      sourceId: source.sourceId,
      evidenceId: source.evidenceId,
      capturedAt: source.capturedAt,
      contentSha256: result.source.contentSha256,
      locator: { partOrdinal: fingerprint.ordinal },
      extraction: "mime_attachment_sha256",
    });
  }
  const serialized = JSON.stringify(result);
  assert.doesNotMatch(serialized, /synthetic-private-label|synthetic-private-receipt|synthetic-label-bytes-01|synthetic-receipt-pdf-fixture/,
    "filenames and attachment bytes are discarded before returning the preview");

  const tooMany = [
    "From: synthetic@example.test", "Subject: Bounded attachments", "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="bound"', "",
    ...Array.from({ length: IMPORT_LIMITS.maxEmailAttachmentFingerprints + 1 }, (_, index) => [
      "--bound", "Content-Type: application/octet-stream", 'Content-Disposition: attachment; filename="must-not-persist.bin"',
      "Content-Transfer-Encoding: base64", "", Buffer.from(`part-${index}`).toString("base64"),
    ]).flat(),
    "--bound--",
  ].join("\r\n");
  const bounded = (await parseEml({ bytes: bytes(tooMany), source })).observations[0].attachmentEvidence;
  assert.equal(bounded.status, "partial");
  assert.equal(bounded.observedCount, 101);
  assert.equal(bounded.fingerprintedCount, 100);
  assert.equal(bounded.omittedCount, 1);
  assert.equal(bounded.fingerprints.length, IMPORT_LIMITS.maxEmailAttachmentFingerprints);
});

test("T-PL-AMZ-ITEMS-01 / T-PR011-ITEM-DETAILS-01 PR011, PR002, PR022, PR028: authorized Amazon order confirmation rows keep item facts sourced and return gaps unknown", async () => {
  const eml = [
    "From: spoofed@amazon.com",
    "Subject: Amazon.com order confirmation",
    "Content-Type: text/plain; charset=utf-8",
    "",
    "Amazon.com",
    "Thanks for your order.",
    "Order # 123-1234567-1234567",
    "Order Date: 11/25/2026",
    "Order Total: USD 31.78",
    "Payment method: Visa ending in 1234",
    "Item: Synthetic desk lamp",
    "Quantity: 2",
    "Sold by: Synthetic Home Goods",
    "Fulfilled by: Amazon",
    "Condition: New",
    "Line total: USD 20.00",
    "Delivered on: 2026-11-26",
    "Return by: 2026-12-04",
    "Item: Synthetic power cable",
    "Quantity: 1",
    "Line total: USD 11.78",
    "Arriving by: 2026-11-30",
  ].join("\r\n");
  const authorizedGmail = { authorizedSource: "owner-authorized-gmail-readonly" };
  const first = await parseEml({ bytes: bytes(eml), source }, authorizedGmail);
  const second = await parseEml({ bytes: bytes(eml), source }, authorizedGmail);
  const candidate = first.observations[0].amazonOrderCandidate;
  assert.equal(first.observations[0].classification.value, "order", "item-level delivered dates do not relabel an order confirmation as a shipping notice");
  assert.deepEqual(candidate, second.observations[0].amazonOrderCandidate, "same evidence is processed deterministically");
  assert.equal(candidate.kind, "amazon_order_confirmation_candidate");
  assert.equal(candidate.adapterVersion, "1.2.6");
  assert.equal(candidate.state, "owner_review_required");
  assert.equal(candidate.sourceTrust, "unverified", "From is not trusted, even when it ends in amazon.com");
  assert.equal(candidate.coverageStatus, "unknown");
  assert.equal(candidate.orderReference.value, "123-1234567-1234567");
  assert.equal(candidate.orderDate.value, "2026-11-25");
  assert.deepEqual(candidate.orderTotal.value, { minor: 3178, currency: "USD" });
  assert.equal(candidate.paymentReference.value, "Visa •••• 1234");
  assert.equal(candidate.paymentReference.status, "unverified");
  assert.equal(candidate.paymentReference.provenance.extraction, "amazon_email_explicit_masked_payment_reference");
  for (const field of ["merchantMarker", "orderReference", "orderDate", "orderTotal", "paymentReference", "items", "deliveryStatus", "returnDeadline", "eligibleReturnMethods"]) {
    assert.equal(typeof candidate[field].provenance.sourceId, "string", `${field} keeps source provenance`);
    assert.equal(candidate[field].provenance.extraction !== "", true);
  }
  assert.equal(candidate.items.value.length, 2);
  assert.equal(candidate.items.value[0].itemName.value, "Synthetic desk lamp");
  assert.equal(candidate.items.value[0].seller.value, "Synthetic Home Goods");
  assert.equal(candidate.items.value[0].fulfillmentMethod.value, "Amazon");
  assert.equal(candidate.items.value[0].condition.value, "New");
  assert.equal(candidate.items.value[0].quantity.value, 2);
  assert.deepEqual(candidate.items.value[0].lineTotal.value, { minor: 2000, currency: "USD" });
  assert.equal(candidate.items.value[0].deliveredOn.value, "2026-11-26");
  assert.equal(candidate.items.value[0].returnBy.value, "2026-12-04");
  assert.equal(candidate.items.value[0].itemName.provenance.locator.itemOrdinal, 1);
  assert.equal(candidate.items.value[1].deliveredOn.value, null, "arrival estimates do not become item delivery dates");
  assert.equal(candidate.items.value[1].returnBy.value, null);
  for (const row of candidate.items.value) {
    for (const field of ["itemName", "seller", "fulfillmentMethod", "condition", "quantity", "lineTotal", "deliveredOn", "returnBy", "returnEligibility", "eligibleReturnMethods"]) {
      assert.equal(row[field].provenance.sourceId, source.sourceId, `${field} provenance remains tied to the source message`);
      assert.equal(row[field].provenance.locator.itemOrdinal, row.ordinal);
    }
  }
  assert.equal(candidate.items.value[1].seller.value, null);
  assert.equal(candidate.items.value[1].seller.reason, "item_seller_not_supplied_by_supported_email");
  assert.equal(candidate.items.value[1].fulfillmentMethod.reason, "item_fulfillment_method_not_supplied_by_supported_email");
  assert.equal(candidate.items.value[1].condition.reason, "item_condition_not_supplied_by_supported_email");
  assert.equal(candidate.itemsCoverage.status, "unknown");
  assert.equal(candidate.deliveryStatus.reason, "not_inferred_from_order_confirmation");
  assert.equal(candidate.returnDeadline.reason, "never_inferred_from_email_template");
  assert.equal(candidate.eligibleReturnMethods.value, null);
  assert.ok(first.warnings.includes("amazon_order_candidate_is_owner_private_review_only_and_does_not_create_a_canonical_purchase_order"));
  assert.doesNotMatch(JSON.stringify(first), /spoofed@amazon\.com/);
  const genericFilePreview = await previewImport({ bytes: bytes(eml), source, format: "eml" });
  assert.equal(genericFilePreview.observations[0].amazonOrderCandidate, undefined,
    "generic EML/file preview cannot invoke the Amazon adapter without the internal authorized-mail context");
});

test("T-PL-AMZ-PAYMENT-REFERENCE-01: only one exact masked payment label is extracted", async () => {
  const parse = async (paymentLines) => parseEml({ bytes: bytes([
    "From: orders@amazon.com", "Subject: Amazon.com order confirmation", "",
    "Amazon.com order confirmation", "Order # 123-9191919-1919191", "Item: Synthetic item", "Quantity: 1",
    ...paymentLines,
  ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  const exact = (await parse(["Payment method: American Express ending with 4821"])).observations[0].amazonOrderCandidate.paymentReference;
  assert.deepEqual(exact.value, "American Express •••• 4821");
  assert.equal(exact.status, "unverified");
  assert.equal(exact.provenance.extraction, "amazon_email_explicit_masked_payment_reference");

  const ambiguous = (await parse(["Payment method: Visa •••• 4821", "Payment method: Mastercard •••• 3300"]))
    .observations[0].amazonOrderCandidate.paymentReference;
  assert.equal(ambiguous.value, null);
  assert.equal(ambiguous.reason, "multiple_masked_payment_references");

  const unmasked = (await parse(["Payment method: Visa 1234"]))
    .observations[0].amazonOrderCandidate.paymentReference;
  assert.equal(unmasked.value, null);
  assert.equal(unmasked.reason, "explicit_masked_payment_method_not_found");
  assert.doesNotMatch(JSON.stringify(unmasked), /1234/);
});

test("T-PL-AMZ-OUTLOOK-01: the authorized Microsoft mail source reuses unverified Amazon extraction only", async () => {
  const eml = [
    "From: orders@amazon.com",
    "Subject: Amazon.com order confirmation",
    "Message-ID: <outlook-synthetic-order-01@example.invalid>",
    "",
    "Amazon.com order confirmation",
    "Order # 123-1234567-1234567",
    "Order Date: 11/25/2026",
    "Order Total: USD 12.00",
    "Item: Synthetic cable",
    "Quantity: 1",
  ].join(String.fromCharCode(13, 10));
  const preview = await parseEml({ bytes: bytes(eml), source }, {
    authorizedSource: "owner-authorized-microsoft-graph-readonly",
  });
  const candidate = preview.observations[0].amazonOrderCandidate;
  assert.equal(candidate.kind, "amazon_order_confirmation_candidate");
  assert.equal(candidate.state, "owner_review_required");
  assert.equal(candidate.sourceTrust, "unverified");
  assert.equal(candidate.coverageStatus, "unknown");
  assert.equal(candidate.returnDeadline.reason, "never_inferred_from_email_template");
  assert.equal(candidate.eligibleReturnMethods.value, null);
  const normalized = normalizeAmazonMicrosoftGraphCandidate(preview, {
    sourceId: source.sourceId,
    evidenceId: "artifact-synthetic-outlook-01",
    contentSha256: preview.source.contentSha256,
    capturedAt: source.capturedAt,
  });
  assert.equal(normalized.normalizedObservations.parserId, "amazon-outlook-review");
  assert.equal(normalized.normalizedObservations.source.trust, "owner_authorized_microsoft_graph_message_unverified");
  assert.equal(normalized.orders[0].payload.orderTotalMinor.status, "unverified");
  assert.equal(normalized.orders[0].payload.sourceCoverage.value, null);
  assert.match(normalized.orders[0].payload.sourceCoverage.provenance.extraction, /^outlook_amazon_review_unknown$/);
  assert.match(normalized.orders[0].items[0].payload.sourceLineId.value, /^outlook-line:/);
  const generic = await parseEml({ bytes: bytes(eml), source });
  assert.equal(generic.observations[0].amazonOrderCandidate, undefined,
    "message text alone cannot enable a provider-specific Amazon adapter");
});

test("T-PL-AMZ-HTML-01: HTML block whitespace preserves labeled Amazon order items through normalization", async () => {
  const fixtures = JSON.parse(await readFile(new URL("../fixtures/amazon-automation-evaluation.json", import.meta.url), "utf8"));
  const fixtureCase = fixtures.cases.find((item) => item.id === "html-order-explicit-items");
  assert.ok(fixtureCase, "the independent HTML fixture is part of the measurement set");
  const preview = await parseEml({ bytes: bytes(fixtureCase.eml), source }, {
    authorizedSource: "owner-authorized-gmail-readonly",
  });
  const candidate = preview.observations[0].amazonOrderCandidate;
  assert.equal(candidate.items.value.length, 1);
  assert.equal(candidate.items.value[0].itemName.value, "Synthetic HTML cable");
  assert.equal(candidate.items.value[0].quantity.value, 1);
  assert.deepEqual(candidate.items.value[0].lineTotal.value, { minor: 849, currency: "USD" });
  const normalized = normalizeAmazonGmailCandidate(preview, {
    sourceId: source.sourceId,
    evidenceId: "artifact-synthetic-html-01",
    contentSha256: preview.source.contentSha256,
    capturedAt: source.capturedAt,
  });
  assert.equal(normalized.orders[0].items.length, 1);
  assert.equal(normalized.orders[0].items[0].payload.itemName.value, "Synthetic HTML cable");
  assert.equal(normalized.orders[0].items[0].payload.itemName.status, "unverified");
  assert.equal(candidate.coverageStatus, "unknown");
});

test("A1-AMAZON-TEMPLATE-EXPANSION-01: explicit product-label variants persist while conflicts and estimates stay unresolved", async (t) => {
  const fixtures = JSON.parse(await readFile(new URL("../fixtures/amazon-email-template-expansion-v1.json", import.meta.url), "utf8"));
  assert.equal(fixtures.dataClass, "synthetic");
  assert.equal(fixtures.sourceCoverage, "unknown");
  assert.equal(fixtures.cases.length, 5);
  const readPath = (value, path) => path.split(".").reduce((current, key) => current?.[key], value);
  let automaticCount = 0;
  let expectedAutomaticCount = 0;
  let safeConflictRejections = 0;
  let checkedFacts = 0;

  for (const fixtureCase of fixtures.cases) {
    const preview = await parseEml({ bytes: bytes(fixtureCase.eml), source }, {
      authorizedSource: "owner-authorized-gmail-readonly",
    });
    assert.equal(fixtureCase.expectedCandidate, "amazonOrderCandidate");
    const candidate = preview.observations[0]?.amazonOrderCandidate;
    assert.ok(candidate, `${fixtureCase.id} remains visible as an order candidate`);
    for (const [path, expected] of Object.entries(fixtureCase.expectedFacts)) {
      const candidatePath = path.replace(/^amazonOrderCandidate\./, "");
      assert.deepEqual(readPath(candidate, candidatePath), expected, `${fixtureCase.id}: ${path}`);
      checkedFacts += 1;
    }

    const evidenceId = `artifact-a1-${fixtureCase.id}`;
    const normalized = normalizeAmazonGmailCandidate(preview, {
      sourceId: source.sourceId,
      evidenceId,
      contentSha256: preview.source.contentSha256,
      capturedAt: source.capturedAt,
    });
    const eligible = qualifiesForAutomaticAmazonOrderObservation({
      automaticSourceKind: "gmail_amazon_order_confirmation_v1",
      normalizedObservations: normalized.normalizedObservations,
      orders: normalized.orders,
      sourceArtifactId: evidenceId,
      sourceSha256: preview.source.contentSha256,
    });
    assert.equal(eligible, fixtureCase.automaticOrderPersistence, `${fixtureCase.id}: automatic review eligibility`);
    if (eligible) automaticCount += 1;
    if (fixtureCase.automaticOrderPersistence) expectedAutomaticCount += 1;
    if (fixtureCase.id === "conflicting-alias-quantity-and-subtotal") assert.equal(eligible, false);
    if (fixtureCase.id === "estimated-arrival-is-not-item-delivery-or-return-deadline") {
      assert.equal(candidate.items.value[0].deliveredOn.value, null);
      assert.equal(candidate.items.value[0].returnBy.value, null);
    }
  }

  safeConflictRejections = fixtures.cases.filter((item) => !item.automaticOrderPersistence).length;
  assert.equal(automaticCount, expectedAutomaticCount);
  assert.equal(automaticCount, 4);
  assert.equal(safeConflictRejections, 1);
  assert.equal(checkedFacts, 39);
  t.diagnostic(`synthetic alias fixtures: ${automaticCount}/${expectedAutomaticCount} eligible order reviews; ${safeConflictRejections}/1 ambiguous case withheld; ${checkedFacts} source fields/reasons exact; source coverage unknown`);
});

test("A1-AMAZON-ASIN-LINK-01: exact Amazon product links enrich matching item rows and conflicting links stay unknown", async () => {
  const htmlWithConflictingLinks = [
    '<html><body><p>Amazon.com order confirmation</p><p>Order # 123-1212121-2121212</p>',
    '<table><tr><td>Product title: <a href="https://www.amazon.com/dp/B012345678?ref_=order_detail">Synthetic linked adapter</a></td></tr>',
    '<tr><td>Quantity: 1</td></tr><tr><td>Item total: USD 12.00</td></tr>',
    '<tr><td><a href="https://www.amazon.com/dp/B087654321">Synthetic linked adapter</a></td></tr></table></body></html>',
  ].join("");
  const conflicting = await parseEml({ bytes: bytes([
    "Subject: Amazon.com order confirmation", "Content-Type: text/html; charset=utf-8", "", htmlWithConflictingLinks,
  ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  const conflictAsin = conflicting.observations[0].amazonOrderCandidate.items.value[0].asin;
  assert.equal(conflictAsin.value, null);
  assert.equal(conflictAsin.status, "unknown");
  assert.equal(conflictAsin.reason, "conflicting_item_asin_evidence");

  const externalLink = await parseEml({ bytes: bytes([
    "Subject: Amazon.com order confirmation", "Content-Type: text/html; charset=utf-8", "",
    '<html><body><p>Amazon.com order confirmation</p><p>Order # 123-3434343-4343434</p>',
    '<p>Product title: <a href="https://shop.example.test/dp/B012345678">Synthetic external adapter</a></p>',
    "<p>Quantity: 1</p><p>Item total: USD 12.00</p></body></html>",
  ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  assert.equal(externalLink.observations[0].amazonOrderCandidate.items.value[0].asin.value, null,
    "a product-shaped URL on an unrelated host is not treated as an Amazon identifier");

  const relativeLink = await parseEml({ bytes: bytes([
    "Subject: Amazon.com order confirmation", "Content-Type: text/html; charset=utf-8", "",
    '<html><body><p>Amazon.com order confirmation</p><p>Order # 123-4545454-5454545</p>',
    '<p>Product title: <a href="/dp/B012345678">Synthetic relative adapter</a></p>',
    "<p>Quantity: 1</p><p>Item total: USD 12.00</p></body></html>",
  ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  assert.equal(relativeLink.observations[0].amazonOrderCandidate.items.value[0].asin.value, null,
    "relative email links do not inherit a fabricated Amazon origin");
});

test("T-PL-AMZ-ITEMS-02 PR002, PR028: spoofed sender, template drift, malformed rows and arrival estimates stay unknown", async () => {
  const senderOnly = await parseEml({ bytes: bytes([
    "From: orders@amazon.com", "Subject: Your receipt", "", "A generic receipt with no Amazon marker or order confirmation.",
  ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  assert.equal(senderOnly.observations[0].amazonOrderCandidate, undefined, "sender headers never select the Amazon adapter");

  const drift = await parseEml({ bytes: bytes([
    "From: attacker.invalid", "Subject: Amazon.com shipping update", "", "Amazon.com", "Your order shipped today.",
  ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  assert.equal(drift.observations[0].amazonOrderCandidate, undefined, "shipping notice wording is outside the supported order-confirmation adapter");
  assert.equal(drift.observations[0].classification.value, "shipping");

  const merchantOmittedLifecycle = await parseEml({ bytes: bytes([
    "From: attacker.invalid", "Subject: Your package shipped", "",
    "Your package shipped on: 2026-11-27.", "Order # 123-4545454-5454545",
  ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  const merchantOmittedEvent = merchantOmittedLifecycle.observations[0].amazonEventCandidate;
  assert.equal(merchantOmittedLifecycle.observations[0].amazonOrderCandidate, undefined,
    "merchant-omitted lifecycle text is never promoted to an order confirmation");
  assert.equal(merchantOmittedEvent.eventType.value, "shipment");
  assert.equal(merchantOmittedEvent.orderReference.value, "123-4545454-5454545");
  assert.equal(merchantOmittedEvent.eventDate.value, "2026-11-27");
  assert.equal(merchantOmittedEvent.requiresExactOrderMatch, true,
    "the worker must use the exact reference and owner-mapped account before linking this unverified hint");
  assert.equal(merchantOmittedEvent.sourceTrust, "unverified");
  assert.equal(merchantOmittedEvent.coverageStatus, "unknown");
  assert.equal(merchantOmittedEvent.canonicalEffects.value, false);

  const genericWithoutReference = await parseEml({ bytes: bytes([
    "Subject: Your package shipped", "", "Your package shipped on: 2026-11-27.",
  ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  assert.equal(genericWithoutReference.observations[0].amazonEventCandidate, undefined,
    "merchant-omitted lifecycle messages without an exact order reference are not retained as Amazon updates");

  const genericAmbiguousReference = await parseEml({ bytes: bytes([
    "Subject: Your package shipped", "", "Your package shipped on: 2026-11-27.",
    "Order # 123-4545454-5454545", "Related order # 123-5656565-6565656",
  ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  assert.equal(genericAmbiguousReference.observations[0].amazonEventCandidate, undefined,
    "multiple exact-looking references remain an exception rather than a guess");

  const genericConflictingSignals = await parseEml({ bytes: bytes([
    "Subject: Your package shipped and was delivered", "", "Your package shipped on: 2026-11-26.",
    "Your package was delivered on: 2026-11-27.", "Order # 123-4545454-5454545",
  ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  assert.equal(genericConflictingSignals.observations[0].amazonEventCandidate, undefined,
    "multiple lifecycle types remain withheld until their message timeline is unambiguous");

  const genericCarrierReceipt = await parseEml({ bytes: bytes([
    "From: returns@ups.com", "Subject: UPS return drop-off receipt", "",
    "Your return package was on its way to the carrier.", "Your return package was dropped off.",
    "Receipt timestamp: 2026-11-27T10:15:00-06:00",
    "Carrier: UPS", "Tracking number: 1Z999AA10123456784", "Order # 123-4545454-5454545",
  ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  assert.equal(genericCarrierReceipt.observations[0].amazonEventCandidate, undefined,
    "a carrier tracking label alone is not a shipment event and cannot steal a return receipt");
  assert.equal(genericCarrierReceipt.observations[0].returnReceiptCandidate?.kind, "carrier_return_receipt_candidate");

  const unauthorisedGeneric = await parseEml({ bytes: bytes([
    "Subject: Your package shipped", "", "Your package shipped on: 2026-11-27.",
    "Order # 123-4545454-5454545",
  ].join("\r\n")), source });
  assert.equal(unauthorisedGeneric.observations[0].amazonEventCandidate, undefined,
    "local file imports cannot enable mailbox-only lifecycle extraction");

  const quotedExample = await parseEml({ bytes: bytes([
    "From: attacker.invalid", "Subject: Question about Amazon", "",
    "The Amazon.com order confirmation was pasted into support chat as an example. No purchase was made and no order reference or total is present.",
  ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  assert.equal(quotedExample.observations[0].amazonOrderCandidate, undefined,
    "a quoted phrase without any structured order evidence is not an order candidate");
  assert.equal(quotedExample.observations[0].amazonEventCandidate, undefined,
    "a quoted order-confirmation phrase without an identifier or labeled fact is not a lifecycle event");

  const sparseConfirmation = await parseEml({ bytes: bytes([
    "From: orders@example.test", "Subject: Amazon.com order confirmation", "",
    "Amazon.com order confirmation",
  ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  assert.equal(sparseConfirmation.observations[0].amazonOrderCandidate?.orderReference.value, null,
    "a sparse confirmation remains an owner-review exception rather than disappearing");
  assert.equal(sparseConfirmation.observations[0].amazonOrderCandidate?.orderDate.value, null);
  assert.equal(sparseConfirmation.observations[0].amazonOrderCandidate?.orderTotal.value, null);
  assert.equal(sparseConfirmation.observations[0].amazonEventCandidate?.eventType.value, "order_confirmation");
  assert.equal(sparseConfirmation.observations[0].amazonEventCandidate?.orderReference.value, null);

  const ambiguous = await parseEml({ bytes: bytes([
    "From: attacker.invalid", "Subject: Amazon.com order confirmation", "", "Amazon.com order confirmation",
    "Order # 123-1234567-1234567", "Order number: 123-9876543-9876543", "Order Date: 2026-02-30",
    "Order Total: USD 12.34", "Order Total: USD 56.78", "Item price: USD 99.99",
    "Item: Malformed item row", "Quantity: 0", "Seller: First synthetic seller", "Seller: Conflicting synthetic seller",
    "Line total: USD 12.345", "Arriving by: 2026-11-27",
  ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  const candidate = ambiguous.observations[0].amazonOrderCandidate;
  assert.equal(candidate.sourceTrust, "unverified", "body text and a spoofable subject remain hints");
  assert.equal(candidate.orderReference.value, null);
  assert.equal(candidate.orderReference.reason, "multiple_order_references");
  assert.equal(candidate.orderDate.value, null);
  assert.equal(candidate.orderDate.reason, "order_date_invalid");
  assert.equal(candidate.orderTotal.value, null);
  assert.equal(candidate.orderTotal.reason, "multiple_order_totals");
  assert.equal(candidate.items.value[0].quantity.value, null);
  assert.equal(candidate.items.value[0].quantity.reason, "item_quantity_invalid");
  assert.equal(candidate.items.value[0].lineTotal.value, null);
  assert.equal(candidate.items.value[0].seller.value, null, "conflicting seller labels remain unknown");
  assert.equal(candidate.items.value[0].seller.reason, "multiple_item_seller_fields");
  assert.equal(candidate.items.value[0].deliveredOn.value, null, "arrival estimate cannot populate deliveredOn");
  assert.equal(candidate.items.value[0].returnBy.value, null);
  assert.equal(candidate.returnDeadline.value, null, "no generic return window is inferred");
  assert.doesNotMatch(JSON.stringify(ambiguous), /99\.99/, "unlabeled item price is not repurposed as order total");
});

test("PR029: an item ASIN is retained only from one explicit label inside that order item block", async () => {
  const explicit = await parseEml({ bytes: bytes([
    "From: spoofed@amazon.com", "Subject: Amazon.com order confirmation", "Content-Type: text/plain; charset=utf-8", "",
    "Amazon.com order confirmation", "Order # 123-1234567-1234567", "Order Date: 2026-11-25", "Order Total: USD 9.99",
    "Item: Synthetic cable", "Quantity: 1", "ASIN: B012345678", "Line total: USD 9.99",
  ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  const row = explicit.observations[0].amazonOrderCandidate.items.value[0];
  assert.equal(row.asin.value, "B012345678");
  assert.equal(row.asin.status, "unverified");
  assert.equal(row.asin.provenance.extraction, "amazon_email_explicit_item_asin");
  const normalized = normalizeAmazonGmailCandidate(explicit, {
    sourceId: source.sourceId, evidenceId: source.evidenceId, contentSha256: "a".repeat(64), capturedAt: source.capturedAt,
  });
  assert.equal(normalized.orders[0].items[0].payload.asin.value, "B012345678");
  assert.equal(normalized.orders[0].items[0].payload.asin.status, "unverified");

  const titleAndUrl = await parseEml({ bytes: bytes([
    "From: spoofed@amazon.com", "Subject: Amazon.com order confirmation", "Content-Type: text/plain; charset=utf-8", "",
    "Amazon.com order confirmation", "Order # 123-1234567-1234567", "Order Date: 2026-11-25", "Order Total: USD 9.99",
    "Item: Synthetic cable B012345678", "https://amazon.example/dp/B012345678", "Quantity: 1", "Line total: USD 9.99",
  ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  assert.equal(titleAndUrl.observations[0].amazonOrderCandidate.items.value[0].asin.value, null,
    "title and product URL text cannot impersonate an explicit ASIN label");
});

test("PR029: delivery item references require one explicit, valid ASIN and remain unverified", async () => {
  const parseDelivery = (body) => parseEml({ bytes: bytes([
    "From: spoofed@amazon.com", "Subject: Amazon.com delivered", "Content-Type: text/plain; charset=utf-8", "", body,
  ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  const one = await parseDelivery([
    "Amazon.com", "Delivered on: 2026-11-26", "Order # 123-1234567-1234567", "ASIN: B012345678",
  ].join("\r\n"));
  const candidate = one.observations[0].amazonEventCandidate;
  assert.equal(candidate.eventType.value, "delivery");
  assert.deepEqual({ kind: candidate.itemReference.kind, value: candidate.itemReference.value, status: candidate.itemReference.status }, {
    kind: "asin", value: "B012345678", status: "unverified",
  });
  assert.equal(candidate.itemReference.provenance.extraction, "amazon_email_explicit_event_item_asin");
  assert.equal(candidate.sourceTrust, "unverified");
  assert.equal(candidate.coverageStatus, "unknown");
  assert.equal(candidate.canonicalEffects.value, false);

  const multiple = await parseDelivery([
    "Amazon.com", "Delivered on: 2026-11-26", "Order # 123-1234567-1234567",
    "ASIN: B012345678", "ASIN: B087654321",
  ].join("\r\n"));
  assert.equal(multiple.observations[0].amazonEventCandidate.itemReference.value, null,
    "a message mentioning more than one item identifier stays unmatched");
  assert.equal(multiple.observations[0].amazonEventCandidate.itemReference.status, "unknown");

  const urlOnly = await parseDelivery([
    "Amazon.com", "Delivered on: 2026-11-26", "Order # 123-1234567-1234567", "https://amazon.example/dp/B012345678",
  ].join("\r\n"));
  assert.equal(urlOnly.observations[0].amazonEventCandidate.itemReference.value, null,
    "ASIN-like URL text is never an item reference");

  const orderListing = await parseEml({ bytes: bytes([
    "From: spoofed@amazon.com", "Subject: Amazon.com order confirmation", "Content-Type: text/plain; charset=utf-8", "",
    "Amazon.com order confirmation", "Order # 123-1234567-1234567", "Item: Synthetic cable", "ASIN: B012345678",
    "Delivered on: 2026-11-26",
  ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  const orderListingEvent = orderListing.observations[0].amazonEventCandidate;
  assert.equal(orderListingEvent.eventType.value, "delivery");
  assert.equal(orderListingEvent.itemReference.value, null,
    "an order-level delivery date cannot inherit the only ASIN from a separate item-list line");
  assert.equal(orderListingEvent.itemReference.reason, "event_asin_not_explicitly_associated");

  const eventBound = await parseDelivery([
    "Amazon.com", "Delivered on: 2026-11-26 ASIN: B012345678", "Order # 123-1234567-1234567",
  ].join("\r\n"));
  assert.equal(eventBound.observations[0].amazonEventCandidate.itemReference.value, "B012345678",
    "same-line event-to-ASIN evidence can identify one unverified item candidate");
});

test("T-PR027 / T-PR004-AMAZON-EVENTS-01: authorized order, shipment, exception, delivery and cancellation observations remain sourced and unverified", async () => {
  const fixtures = [
    ["order_confirmation", "Amazon.com order confirmation", "Amazon.com order confirmation\r\nOrder # 123-1234567-1234567", null],
    ["shipment", "Amazon.com your order has shipped", "Amazon.com\r\nYour order shipped on: 2026-11-25\r\nTracking number: TBA123456789\r\nCarrier: UPS\r\nOrder # 123-1234567-1234567", "2026-11-25"],
    ["delivery_exception", "Amazon.com delivery exception", "Amazon.com\r\nDelivery exception date: 2026-11-26\r\nCarrier: UPS\r\nOrder # 123-1234567-1234567", "2026-11-26"],
    ["delivery", "Amazon.com delivered", "Amazon.com\r\nDelivered on: 2026-11-26\r\nOrder # 123-1234567-1234567", "2026-11-26"],
    ["cancellation", "Amazon.com order cancellation", "Amazon.com\r\nYour order was canceled on: 2026-11-27\r\nOrder # 123-1234567-1234567", "2026-11-27"],
    ["cancellation", "Your Amazon.com order was cancelled", "Your Amazon.com order was cancelled on: 2026-11-28\r\nOrder # 123-1234567-1234567", "2026-11-28"],
    ["cancellation", "Amazon.com Order has been canceled", "Amazon.com\r\nThe order has been canceled on: 2026-11-29\r\nOrder # 123-1234567-1234567", "2026-11-29"],
    ["return", "Amazon.com return started", "Amazon.com\r\nReturn started on: 2026-11-28\r\nOrder # 123-1234567-1234567", "2026-11-28"],
    ["refund", "Amazon.com refund issued", "Amazon.com\r\nRefund issued on: 2026-11-28\r\nRefund amount: USD 12.34\r\nOrder # 123-1234567-1234567", "2026-11-28"],
  ];
  for (const [expectedType, subject, body, expectedDate] of fixtures) {
    const preview = await parseEml({ bytes: bytes([
      "From: spoofed@amazon.com", `Subject: ${subject}`, "Content-Type: text/plain; charset=utf-8", "", body,
    ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
    const event = preview.observations[0].amazonEventCandidate;
    assert.equal(event.kind, "amazon_message_event_candidate", expectedType);
    assert.equal(event.adapterVersion, "1.0.6", expectedType);
    assert.equal(event.state, "owner_review_required", expectedType);
    assert.equal(event.sourceTrust, "unverified", "sender header never authenticates the message");
    assert.equal(event.coverageStatus, "unknown");
    assert.equal(event.eventType.value, expectedType);
    if (expectedType === "delivery_exception") assert.deepEqual(event.matchedEventTypes, ["delivery_exception"]);
    assert.equal(event.eventType.status, "unverified");
    assert.equal(event.eventDate.value, expectedDate, `${expectedType} uses only its own explicit date label`);
    assert.equal(event.eventType.provenance.sourceId, source.sourceId);
    assert.equal(event.eventType.provenance.contentSha256, preview.source.contentSha256);
    assert.equal(event.orderReference.value, "123-1234567-1234567");
    assert.equal(event.returnEligibility.value, null);
    assert.equal(event.eligibleReturnMethods.value, null);
    assert.equal(event.canonicalEffects.value, false);
    if (expectedType === "shipment") {
      assert.equal(event.carrier.value, "UPS");
      assert.equal(event.trackingIdentifier.value, "TBA123456789");
      assert.equal(event.eventType.value, "shipment", "shipment notice does not become a delivery event");
    }
    if (expectedType === "delivery") assert.equal(event.eventType.value, "delivery");
    assert.doesNotMatch(JSON.stringify(preview), /spoofed@amazon\.com/);
  }

  const authorizedReturn = await parseEml({ bytes: bytes([
    "From: spoofed@amazon.com", "Subject: Amazon.com return authorized", "Content-Type: text/plain; charset=utf-8", "",
    "Amazon.com Return authorized", "Return authorization date: 2026-11-25", "Return by: 12/10/2026",
    "Order # 123-1234567-1234567", "ASIN: B012345678",
  ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  const authorizationCandidate = authorizedReturn.observations[0].amazonEventCandidate;
  assert.equal(authorizationCandidate.returnAuthorizedOn.value, "2026-11-25");
  assert.equal(authorizationCandidate.returnCompletionDeadline.value, "2026-12-10");
  assert.equal(authorizationCandidate.returnAuthorizedOn.status, "unverified");
  assert.equal(authorizationCandidate.returnCompletionDeadline.status, "unverified");
  assert.equal(authorizationCandidate.itemReference.value, "B012345678");
  assert.equal(authorizationCandidate.itemReference.status, "unverified");
  assert.equal(authorizationCandidate.canonicalEffects.value, false);
  assert.equal(authorizationCandidate.eventDate.value, null, "the authorization date is not conflated with the lifecycle event date");

  const htmlReturnBoundary = "family-os-return-product";
  const htmlReturn = await parseEml({ bytes: bytes([
    "From: spoofed@amazon.com", "Subject: Amazon.com return authorized",
    `Content-Type: multipart/alternative; boundary=\"${htmlReturnBoundary}\"`, "",
    `--${htmlReturnBoundary}`, "Content-Type: text/plain; charset=utf-8", "",
    "Amazon.com return authorized", "Return authorization date: 2026-11-25", "Return by: 12/10/2026",
    "Order # 123-1234567-1234567", "Item: Synthetic HDMI adapter",
    `--${htmlReturnBoundary}`, "Content-Type: text/html; charset=utf-8", "",
    "<html><body><p>Amazon.com return authorized</p><p>Order # 123-1234567-1234567</p>",
    "<p>Return authorization date: 2026-11-25</p><p>Return by: 12/10/2026</p>",
    "<p>Item: <a href=\"https://www.amazon.com/gp/product/B012345678?ref_=return_detail\">Synthetic HDMI adapter</a></p>",
    "</body></html>", `--${htmlReturnBoundary}--`, "",
  ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  const htmlReturnCandidate = htmlReturn.observations[0].amazonEventCandidate;
  assert.equal(htmlReturnCandidate.itemReference.value, "B012345678");
  assert.equal(htmlReturnCandidate.itemReference.status, "unverified");
  assert.equal(htmlReturnCandidate.itemReference.provenance.extraction, "amazon_html_product_link_path");

  const conflictingHtmlReturn = await parseEml({ bytes: bytes([
    "From: spoofed@amazon.com", "Subject: Amazon.com return started",
    "Content-Type: multipart/alternative; boundary=\"family-os-return-conflict\"", "",
    "--family-os-return-conflict", "Content-Type: text/plain; charset=utf-8", "",
    "Amazon.com return started", "Return started on: 2026-11-28", "Order # 123-1234567-1234567", "Item: Synthetic HDMI adapter",
    "--family-os-return-conflict", "Content-Type: text/html; charset=utf-8", "",
    "<p>Amazon.com return started</p><p>Order # 123-1234567-1234567</p>",
    "<p>Item: <a href=\"https://www.amazon.com/dp/B012345678\">Synthetic HDMI adapter</a></p>",
    "<p>Item: <a href=\"https://www.amazon.com/dp/B087654321\">Synthetic HDMI adapter</a></p>",
    "--family-os-return-conflict--", "",
  ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  assert.equal(conflictingHtmlReturn.observations[0].amazonEventCandidate.itemReference.value, null);
  assert.equal(conflictingHtmlReturn.observations[0].amazonEventCandidate.itemReference.reason, "conflicting_item_asin_evidence");

  const duplicateReturnDeadlines = await parseEml({ bytes: bytes([
    "From: spoofed@amazon.com", "Subject: Amazon.com return label", "", "Amazon.com return label",
    "Return by: 2026-12-10", "Return by: 2026-12-11", "Order # 123-1234567-1234567",
  ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  assert.equal(duplicateReturnDeadlines.observations[0].amazonEventCandidate.returnCompletionDeadline.value, null);
  assert.equal(duplicateReturnDeadlines.observations[0].amazonEventCandidate.returnCompletionDeadline.reason, "multiple_return_completion_deadline_labels");

  const combined = await parseEml({ bytes: bytes([
    "From: attacker.invalid", "Subject: Amazon.com order confirmation", "", "Amazon.com order confirmation",
    "Order # 123-1234567-1234567", "Delivered on: 2026-11-26",
  ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  assert.equal(combined.observations[0].amazonEventCandidate.eventType.value, "delivery",
    "a specific later lifecycle line is classified independently from its order-confirmation context");
  assert.equal(combined.observations[0].amazonEventCandidate.eventDate.value, "2026-11-26");
  assert.deepEqual(combined.observations[0].amazonEventCandidate.matchedEventTypes, ["order_confirmation", "delivery"]);

  const refund = await parseEml({ bytes: bytes([
    "From: attacker.invalid", "Subject: Amazon.com refund issued", "", "Amazon.com refund issued",
    "Refund amount: USD 12.34", "Refund amount: USD 15.67", "Order # 123-1234567-1234567",
  ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  assert.equal(refund.observations[0].amazonEventCandidate.refundAmount.value, null);
  assert.equal(refund.observations[0].amazonEventCandidate.refundAmount.reason, "multiple_refund_amounts");

  const conflicting = await parseEml({ bytes: bytes([
    "From: attacker.invalid", "Subject: Amazon.com order shipped and refund issued", "", "Amazon.com",
    "Order shipped today. A refund was issued.",
  ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  assert.equal(conflicting.observations[0].amazonEventCandidate.eventType.value, null);
  assert.equal(conflicting.observations[0].amazonEventCandidate.eventType.reason, "multiple_event_types_in_one_message");
  assert.deepEqual(conflicting.observations[0].amazonEventCandidate.matchedEventTypes, ["shipment", "refund"]);

  const generic = await parseEml({ bytes: bytes([
    "From: orders@amazon.com", "Subject: Amazon.com refund issued", "", "Amazon.com Refund amount: USD 1.00",
  ].join("\r\n")), source });
  assert.equal(generic.observations[0].amazonEventCandidate, undefined,
    "a file import cannot use the Gmail-only Amazon event adapter capability");
});

test("T-PR112-RETURN-RECEIPT-01 PR112, PR114, PR115: authorized Gmail return receipts extract only explicit, provenance-bound facts", async () => {
  const eml = [
    "From: receipt@ups.com", "Subject: UPS return drop-off receipt", "Content-Type: text/plain; charset=utf-8", "",
    "Your return package was dropped off.", "Receipt timestamp: 2026-11-28T14:03:12-06:00",
    "Drop-off location: UPS Store #412", "Carrier: UPS", "Tracking number: 1Z999AA10123456784",
    "Order # 123-1234567-1234567",
  ].join("\r\n");
  const authorized = await parseEml({ bytes: bytes(eml), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  const candidate = authorized.observations[0].returnReceiptCandidate;
  assert.equal(candidate.kind, "carrier_return_receipt_candidate");
  assert.equal(candidate.adapterVersion, "1.0.0");
  assert.equal(candidate.sourceTrust, "unverified", "From is not sender authentication");
  assert.equal(candidate.coverageStatus, "unknown");
  assert.equal(candidate.eventType.value, "drop_off_receipt");
  assert.equal(candidate.acceptanceEvidence.value, "return package was dropped off");
  assert.equal(candidate.receiptTimestamp.value, "2026-11-28T20:03:12.000Z", "timezone is normalized only from an explicit offset");
  assert.equal(candidate.receiptLocation.value, "UPS Store #412");
  assert.equal(candidate.trackingIdentifier.value, "1Z999AA10123456784");
  assert.equal(candidate.carrier.value, "UPS");
  assert.equal(candidate.orderReference.value, "123-1234567-1234567");
  assert.equal(candidate.returnPackageMatch.value, null, "no package linkage is fabricated");
  assert.equal(candidate.canonicalEffects.value, false);
  assert.equal(candidate.receiptTimestamp.provenance.sourceId, source.sourceId);
  assert.equal(candidate.trackingIdentifier.provenance.contentSha256, authorized.source.contentSha256);

  const ambiguous = await parseEml({ bytes: bytes([
    "From: receipt@ups.com", "Subject: Return drop-off receipt", "", "Return package dropped off",
    "Receipt timestamp: 2026-11-28T14:03:12", "Tracking number: 1Z999AA10123456784",
    "Tracking number: 1Z999AA10999999999", "Location: UPS Store #412", "Location: UPS Store #813",
  ].join("\r\n")), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  const ambiguousCandidate = ambiguous.observations[0].returnReceiptCandidate;
  assert.equal(ambiguousCandidate.receiptTimestamp.value, null, "time without a zone is not normalized");
  assert.equal(ambiguousCandidate.receiptTimestamp.reason, "explicit_timezone_qualified_receipt_timestamp_not_found");
  assert.equal(ambiguousCandidate.trackingIdentifier.value, null);
  assert.equal(ambiguousCandidate.trackingIdentifier.reason, "multiple_tracking_identifier_labels");
  assert.equal(ambiguousCandidate.receiptLocation.value, null);
  assert.equal(ambiguousCandidate.receiptLocation.reason, "multiple_receipt_location_labels");

  const generic = await parseEml({ bytes: bytes(eml), source });
  assert.equal(generic.observations[0].returnReceiptCandidate, undefined, "generic EML imports cannot invoke authorized Gmail event adapters");
});

test("A1-RETURN-ATTACHMENT-01: one exact-order return label is extracted as unverified private evidence", async () => {
  const labelBytes = pdfWithLines(["Synthetic Amazon return label"]);
  const boundary = "family-os-return-label";
  const eml = Buffer.from([
    "From: synthetic@amazon.example",
    "Subject: Amazon.com return label for your item",
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary=\"${boundary}\"`, "",
    `--${boundary}`, "Content-Type: text/plain; charset=utf-8", "",
    "Amazon.com Return label is ready.", "Order # 123-1234567-1234567",
    `--${boundary}`, "Content-Type: application/pdf; name=\"amazon-return-label.pdf\"",
    "Content-Disposition: attachment; filename=\"amazon-return-label.pdf\"", "Content-Transfer-Encoding: base64", "",
    labelBytes.toString("base64"), `--${boundary}--`, "",
  ].join("\r\n"), "utf8");
  const preview = await parseEml({ bytes: eml, source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  const candidate = preview.observations[0].amazonEventCandidate;
  assert.equal(candidate.eventType.value, "return");
  assert.equal(candidate.orderReference.value, "123-1234567-1234567");
  const extracted = await inspectReturnEvidenceAttachment(eml, candidate);
  assert.equal(extracted.retainable, true);
  assert.equal(extracted.mimeType, "application/pdf");
  assert.equal(extracted.byteLength, labelBytes.byteLength);
  assert.equal(extracted.sha256.length, 64);
  assert.deepEqual(extracted.bytes, labelBytes);
  assert.equal(Object.hasOwn(extracted, "filename"), false);
  assert.equal(Object.hasOwn(extracted, "orderReference"), false);
  extracted.bytes.fill(0);
});

test("A1-RETURN-QR-PNG-01: bounded exact-order PNG QR screening returns no decoded payload", async () => {
  const payload = "SYNTHETIC-RETURN-CODE-NEVER-PERSIST-OR-LOG";
  const labelPng = await QRCode.toBuffer(payload, { type: "png", width: 384, margin: 4 });
  const boundary = "family-os-return-qr-png";
  const eml = Buffer.from([
    "From: synthetic@amazon.example", "Subject: Amazon.com return label with QR code",
    "MIME-Version: 1.0", `Content-Type: multipart/mixed; boundary=\"${boundary}\"`, "",
    `--${boundary}`, "Content-Type: text/plain; charset=utf-8", "",
    "Amazon.com Return label with QR code is ready. Order # 123-1234567-1234567",
    `--${boundary}`, "Content-Type: image/png; name=\"amazon-return-qr.png\"",
    "Content-Disposition: attachment; filename=\"amazon-return-qr.png\"", "Content-Transfer-Encoding: base64", "",
    labelPng.toString("base64"), `--${boundary}--`, "",
  ].join("\r\n"), "utf8");
  const preview = await parseEml({ bytes: eml, source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  const evidence = await inspectReturnEvidenceAttachment(eml, preview.observations[0].amazonEventCandidate);
  assert.equal(evidence.retainable, true);
  assert.equal(evidence.evidenceKind, "png");
  assert.equal(evidence.mimeType, "image/png");
  assert.deepEqual(evidence.bytes, labelPng);

  const screen = await inspectReturnLabelPngContent(evidence.bytes);
  assert.deepEqual(screen, { qrDetected: true });
  assert.equal(JSON.stringify(screen).includes(payload), false);
  evidence.bytes.fill(0);

  const labelJpeg = jpegFromPng(labelPng);
  const jpegBoundary = "family-os-return-qr-jpeg";
  const jpegEml = Buffer.from([
    "From: synthetic@amazon.example", "Subject: Amazon.com return label with QR code",
    "MIME-Version: 1.0", `Content-Type: multipart/mixed; boundary=\"${jpegBoundary}\"`, "",
    `--${jpegBoundary}`, "Content-Type: text/plain; charset=utf-8", "",
    "Amazon.com Return label with QR code is ready. Order # 123-1234567-1234567",
    `--${jpegBoundary}`, "Content-Type: image/jpeg; name=\"amazon-return-qr.jpg\"",
    "Content-Disposition: attachment; filename=\"amazon-return-qr.jpg\"", "Content-Transfer-Encoding: base64", "",
    labelJpeg.toString("base64"), `--${jpegBoundary}--`, "",
  ].join("\r\n"), "utf8");
  const jpegPreview = await parseEml({ bytes: jpegEml, source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  const jpegEvidence = await inspectReturnEvidenceAttachment(jpegEml, jpegPreview.observations[0].amazonEventCandidate);
  assert.equal(jpegEvidence.retainable, true);
  assert.equal(jpegEvidence.evidenceKind, "jpeg");
  assert.equal(jpegEvidence.mimeType, "image/jpeg");
  assert.deepEqual(jpegEvidence.bytes, labelJpeg);
  const jpegScreen = await inspectReturnLabelJpegContent(jpegEvidence.bytes);
  assert.deepEqual(jpegScreen, { qrDetected: true });
  assert.equal(JSON.stringify(jpegScreen).includes(payload), false);
  jpegEvidence.bytes.fill(0);

  const noQrJpeg = JPEG.encode({ width: 80, height: 80, data: Buffer.alloc(80 * 80 * 4, 255) }, 90).data;
  assert.deepEqual(await inspectReturnLabelJpegContent(noQrJpeg), { qrDetected: false });
  const tooWideJpeg = JPEG.encode({ width: 4097, height: 1, data: Buffer.alloc(4097 * 4, 255) }, 90).data;
  await assert.rejects(() => inspectReturnLabelJpegContent(tooWideJpeg), (error) => error.code === "return_qr_image_dimensions_not_supported");
  await assert.rejects(() => inspectReturnLabelJpegContent(Buffer.from("not a JPEG")), (error) => error.code === "return_qr_image_invalid");

  const noQr = PNG.sync.write({ width: 80, height: 80, data: Buffer.alloc(80 * 80 * 4, 255) });
  assert.deepEqual(await inspectReturnLabelPngContent(noQr), { qrDetected: false });
  const oversizedDimensions = Buffer.from(labelPng);
  oversizedDimensions.writeUInt32BE(5000, 16);
  await assert.rejects(() => inspectReturnLabelPngContent(oversizedDimensions), (error) => error.code === "return_qr_image_dimensions_not_supported");
  await assert.rejects(() => inspectReturnLabelPngContent(Buffer.from("not a PNG")), (error) => error.code === "return_qr_image_invalid");
});

test("A1-RETURN-ATTACHMENT-02: ambiguous, sensitive, forged, oversized, or mismatched evidence is not retained", async () => {
  const labelBytes = pdfWithLines(["Synthetic Amazon return label"]);
  const makeEmail = ({ filename = "return-label.pdf", content = labelBytes, mime = "application/pdf", body = "Amazon.com Return label. Order # 123-1234567-1234567", headers = [], extra = [] } = {}) => {
    const boundary = "family-os-return-label";
    const parts = [
      "From: synthetic@amazon.example", "Subject: Amazon.com return label", ...headers, "MIME-Version: 1.0",
      `Content-Type: multipart/mixed; boundary=\"${boundary}\"`, "", `--${boundary}`,
      "Content-Type: text/plain; charset=utf-8", "", body,
      `--${boundary}`, `Content-Type: ${mime}; name=\"${filename}\"`,
      `Content-Disposition: attachment; filename=\"${filename}\"`, "Content-Transfer-Encoding: base64", "", content.toString("base64"),
      ...extra.flatMap((attachment, index) => [
        `--${boundary}`, `Content-Type: ${attachment.mime}; name=\"other-${index}.pdf\"`,
        `Content-Disposition: attachment; filename=\"other-${index}.pdf\"`, "Content-Transfer-Encoding: base64", "", attachment.content.toString("base64"),
      ]),
      `--${boundary}--`, "",
    ];
    return Buffer.from(parts.join("\r\n"), "utf8");
  };
  const parseCandidate = async (eml) => (await parseEml({ bytes: eml, source }, { authorizedSource: "owner-authorized-gmail-readonly" })).observations[0].amazonEventCandidate;

  const ambiguous = makeEmail({ extra: [{ mime: "application/pdf", content: labelBytes }] });
  const ambiguousResult = await inspectReturnEvidenceAttachment(ambiguous, await parseCandidate(ambiguous));
  assert.deepEqual(ambiguousResult, { retainable: false, detailCode: "return_attachment_count_ambiguous" });

  const sensitive = makeEmail({ body: "Amazon.com Return label. Order # 123-1234567-1234567. Enter your password to view." });
  const sensitiveResult = await inspectReturnEvidenceAttachment(sensitive, await parseCandidate(sensitive));
  assert.equal(sensitiveResult.retainable, false);
  assert.equal(sensitiveResult.detailCode, "email_sensitive_credential_or_payment_field");

  const sensitiveHeader = makeEmail({ headers: ["X-Mailbox-Password: SyntheticHeaderSecret"] });
  const sensitiveHeaderResult = await inspectReturnEvidenceAttachment(sensitiveHeader, await parseCandidate(sensitiveHeader));
  assert.equal(sensitiveHeaderResult.retainable, false);
  assert.equal(sensitiveHeaderResult.detailCode, "email_sensitive_credential_or_payment_field");

  const mismatched = makeEmail({ filename: "return-label.pdf", content: bytes("not a pdf") });
  const mismatchResult = await inspectReturnEvidenceAttachment(mismatched, await parseCandidate(mismatched));
  assert.equal(mismatchResult.retainable, false);
  assert.equal(mismatchResult.detailCode, "return_attachment_type_or_signature_mismatch");

  const wrongName = makeEmail({ filename: "invoice.pdf" });
  const nameResult = await inspectReturnEvidenceAttachment(wrongName, await parseCandidate(wrongName));
  assert.equal(nameResult.retainable, false);
  assert.equal(nameResult.detailCode, "return_attachment_name_not_supported");

  const opaqueImage = makeEmail({ filename: "return-qr.png", content: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), mime: "image/png" });
  const imageResult = await inspectReturnEvidenceAttachment(opaqueImage, await parseCandidate(opaqueImage));
  assert.equal(imageResult.retainable, true, "the exact-order PNG is only an extraction candidate until isolated QR screening succeeds");
  assert.equal(imageResult.evidenceKind, "png");
  await assert.rejects(() => inspectReturnLabelPngContent(imageResult.bytes), (error) => error.code === "return_qr_image_invalid");
  imageResult.bytes.fill(0);

  const wrongOrder = makeEmail({ body: "Amazon.com Return label. Order # 999-9999999-9999999" });
  const orderResult = await inspectReturnEvidenceAttachment(wrongOrder, await parseCandidate(makeEmail()));
  assert.equal(orderResult.retainable, false);
  assert.equal(orderResult.detailCode, "return_attachment_order_reference_mismatch");

  const oversized = makeEmail({ content: Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(10 * 1024 * 1024)]) });
  const oversizedResult = await inspectReturnEvidenceAttachment(oversized, await parseCandidate(makeEmail()));
  assert.equal(oversizedResult.retainable, false);
  assert.equal(oversizedResult.detailCode, "return_attachment_size_not_supported");

  const forged = await inspectReturnEvidenceAttachment(makeEmail(), {
    kind: "amazon_message_event_candidate", sourceTrust: "unverified", coverageStatus: "unknown",
    canonicalEffects: { value: false }, eventType: { value: "return", status: "unverified" },
    orderReference: { value: null, status: "unknown" },
  });
  assert.equal(forged.retainable, false);
  assert.equal(forged.detailCode, "return_attachment_requires_exact_unverified_order_event");
});

test("T-PL-AMZ-HANDOFF-01 / T-PR011-ITEM-DETAILS-02 PR011, PR002, PR022, PR028: Gmail review conversion rebinds provenance and allocates exact cents without inventing quantity", async () => {
  const eml = [
    "From: spoofed@amazon.com", "Subject: Amazon.com order confirmation", "Content-Type: text/plain; charset=utf-8", "",
    "Amazon.com order confirmation", "Order # 123-1234567-1234567", "Order Date: 2026-11-25", "Order Total: USD 10.01",
    "Item: Three synthetic pens", "Quantity: 3", "Seller: Synthetic Goods", "Fulfillment method: Seller fulfilled", "Condition: New",
    "Line total: USD 10.01", "Delivered on: 2026-11-26", "Return by: 2026-12-04",
    "Item: Quantity-unknown synthetic notebook", "Quantity: invalid", "Line total: USD 4.00",
  ].join("\r\n");
  const preview = await parseEml({ bytes: bytes(eml), source }, { authorizedSource: "owner-authorized-gmail-readonly" });
  const converted = normalizeAmazonGmailCandidate(preview, {
    sourceId: "synthetic-source-account-001",
    evidenceId: "artifact-synthetic-handoff-001",
    contentSha256: preview.source.contentSha256,
    capturedAt: "2026-11-27T12:30:00Z",
  });
  assert.equal(converted.normalizedObservations.coverage.status, "unknown");
  assert.equal(converted.orders.length, 1);
  assert.equal(converted.orders[0].items.length, 4, "three known units plus one explicitly quantity-unknown line observation");
  const penUnits = converted.orders[0].items.slice(0, 3).map((item) => item.payload.amountMinor.value);
  assert.deepEqual(penUnits, [334, 334, 333], "line total uses deterministic exact minor-unit allocation");
  assert.equal(converted.orders[0].items[0].payload.deliveryDate.value, "2026-11-26");
  assert.equal(converted.orders[0].items[0].payload.deliveryDate.status, "unverified");
  assert.equal(converted.orders[0].items[0].payload.returnDeadline.value, "2026-12-04");
  assert.equal(converted.orders[0].items[0].payload.returnDeadline.status, "unverified");
  assert.equal(converted.orders[0].items[0].payload.seller.value, "Synthetic Goods");
  assert.equal(converted.orders[0].items[0].payload.seller.status, "unverified");
  assert.equal(converted.orders[0].items[0].payload.fulfillmentMethod.value, "Seller fulfilled");
  assert.equal(converted.orders[0].items[0].payload.condition.value, "New");
  assert.equal(converted.orders[0].items[0].payload.returnEligibility.value, null);
  assert.equal(converted.orders[0].items[0].payload.eligibleReturnMethods.value, null);
  const unknownQuantityItem = converted.orders[0].items[3].payload;
  assert.equal(unknownQuantityItem.sourceQuantity.value, null);
  assert.equal(unknownQuantityItem.unitOrdinal.value, null);
  assert.equal(unknownQuantityItem.lineTotal.value.minor, 400);
  assert.equal(unknownQuantityItem.amountMinor.value, null, "cannot derive a per-unit amount without a known quantity");
  assert.equal(unknownQuantityItem.seller.value, null);
  assert.equal(unknownQuantityItem.fulfillmentMethod.value, null);
  assert.equal(unknownQuantityItem.condition.value, null);
  assert.ok(converted.orders[0].items.every((item) => item.payload.itemName.provenance.evidenceId === "artifact-synthetic-handoff-001"));
  assert.ok(converted.orders[0].items.every((item) => item.payload.returnDeadline.provenance.contentSha256 === preview.source.contentSha256));
  const legacyPreview = structuredClone(preview);
  const legacyCandidate = legacyPreview.observations[0].amazonOrderCandidate;
  legacyCandidate.adapterVersion = "1.1.0";
  for (const row of legacyCandidate.items.value) {
    delete row.seller;
    delete row.fulfillmentMethod;
    delete row.condition;
  }
  const legacyConverted = normalizeAmazonGmailCandidate(legacyPreview, {
    sourceId: "synthetic-source-account-001", evidenceId: "artifact-synthetic-handoff-001",
    contentSha256: preview.source.contentSha256, capturedAt: "2026-11-27T12:30:00Z",
  });
  assert.equal(legacyConverted.orders[0].items[0].payload.seller.value, null, "old persisted previews remain retryable and keep newly supported fields unknown");
  assert.equal(legacyConverted.orders[0].items[0].payload.fulfillmentMethod.value, null);
  assert.equal(legacyConverted.orders[0].items[0].payload.condition.value, null);
  assert.throws(() => normalizeAmazonGmailCandidate(preview, { ...source, evidenceId: "bad evidence id" }), { code: "source_evidence_required" });
});

test("T-PL092-AMZ-RETENTION-01: credential/payment fields, full PAN, and uninspected attachments cannot be retained", async () => {
  const clean = bytes([
    "From: order-update@amazon.com", "Subject: Amazon.com order confirmation", "Content-Type: text/plain; charset=utf-8", "",
    "Amazon.com order confirmation", "Order # 123-1234567-1234567", "Order Date: 2026-11-25", "Order Total: USD 10.01",
    "Item: Synthetic pens", "Quantity: 3", "Line total: USD 10.01",
  ].join("\r\n"));
  assert.deepEqual(await inspectEmailArtifactRetention(clean), { retainable: true, detailCode: null });

  const credential = bytes([
    "From: order-update@amazon.com", "Subject: Amazon.com order confirmation", "Content-Type: text/plain; charset=utf-8", "",
    "Order # 123-1234567-1234567", "Retailer password: synthetic-password-value", "One time code: 902184", "CVV: 321",
  ].join("\r\n"));
  assert.deepEqual(await inspectEmailArtifactRetention(credential), { retainable: false, detailCode: "email_sensitive_credential_or_payment_field" });

  const fullPan = bytes([
    "From: order-update@amazon.com", "Subject: Order confirmation", "Content-Type: text/plain; charset=utf-8", "",
    "4111111111111111",
  ].join("\r\n"));
  assert.deepEqual(await inspectEmailArtifactRetention(fullPan), { retainable: false, detailCode: "email_full_payment_card_number" });

  const luhnValidOrderReference = bytes([
    "From: order-update@amazon.com", "Authentication-Results: mx.google.com; dkim=pass header.d=amazon.com; dmarc=pass header.from=amazon.com",
    "Subject: Amazon.com order confirmation", "Content-Type: text/plain; charset=utf-8", "",
    "Amazon.com order confirmation", "Order # 123-8989898-9898989", "Item: Synthetic charger",
  ].join("\r\n"));
  assert.deepEqual(await inspectEmailArtifactRetention(luhnValidOrderReference), { retainable: true, detailCode: null },
    "a Gmail-authenticated Amazon 3-7-7 order reference is not rejected just because its digits pass Luhn");

  const unauthenticatedLuhnValidOrderReference = bytes([
    "From: attacker.invalid", "Subject: Amazon.com order confirmation", "Content-Type: text/plain; charset=utf-8", "",
    "Amazon.com order confirmation", "Order # 123-8989898-9898989", "Item: Synthetic charger",
  ].join("\r\n"));
  assert.deepEqual(await inspectEmailArtifactRetention(unauthenticatedLuhnValidOrderReference),
    { retainable: false, detailCode: "email_full_payment_card_number" },
    "an unauthenticated message cannot bypass the full-PAN guard by labeling a Luhn-valid sequence as an order reference");

  const orderReferenceWithPan = bytes([
    "From: order-update@amazon.com", "Subject: Amazon.com order confirmation", "Content-Type: text/plain; charset=utf-8", "",
    "Amazon.com order confirmation", "Order # 123-8989898-9898989", "Card 4111111111111111",
  ].join("\r\n"));
  assert.deepEqual(await inspectEmailArtifactRetention(orderReferenceWithPan), { retainable: false, detailCode: "email_full_payment_card_number" },
    "exempting the exact order-reference span does not exempt a separate PAN in the same message");

  const ambiguousAmazonOrderReferences = bytes([
    "From: order-update@amazon.com", "Authentication-Results: mx.google.com; dkim=pass header.d=amazon.com; dmarc=pass header.from=amazon.com",
    "Subject: Amazon.com order confirmation", "Content-Type: text/plain; charset=utf-8", "",
    "Amazon.com order confirmation", "Order # 123-8989898-9898989", "Related order # 123-6767676-7676767",
  ].join("\r\n"));
  assert.deepEqual(await inspectEmailArtifactRetention(ambiguousAmazonOrderReferences),
    { retainable: false, detailCode: "email_full_payment_card_number" },
    "multiple distinct order references keep the Luhn guard enabled for the entire message");

  const attachment = bytes([
    "From: order-update@amazon.com", "Subject: Amazon.com order confirmation", "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="family-boundary"', "", "--family-boundary",
    "Content-Type: text/plain; charset=utf-8", "", "Order confirmation", "--family-boundary",
    'Content-Type: application/octet-stream; name="receipt.bin"',
    'Content-Disposition: attachment; filename="receipt.bin"', "Content-Transfer-Encoding: base64", "", "c2Vuc2l0aXZl",
    "--family-boundary--",
  ].join("\r\n"));
  assert.deepEqual(await inspectEmailArtifactRetention(attachment), { retainable: false, detailCode: "email_attachments_not_inspected_for_private_values" });
});

test("T-PL-FI-008: EML HTML scripts and remote resources are never executed or returned", async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = async () => { fetchCalled = true; throw new Error("network use is forbidden in a parser"); };
  try {
    const eml = [
      "From: spoofed@amazon.com",
      "Subject: Order confirmation",
      "MIME-Version: 1.0",
      "Content-Type: text/html; charset=utf-8",
      "",
      "<p>Order 123-1234567-1234567</p><script>Order Total: USD 99.99</script><img src=\"https://tracker.invalid/pixel\">",
    ].join("\r\n");
    const result = await parseEml({ bytes: bytes(eml), source });
    assert.equal(result.observations[0].classification.value, "order");
    assert.equal(result.observations[0].orderTotal.value, null, "script content is excluded from extracted facts");
    assert.doesNotMatch(JSON.stringify(result), /<script|tracker\.invalid|99\.99/);
    assert.equal(fetchCalled, false);
    assert.equal(result.source.trust, "unverified", "a sender string is not authentication");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("T-PL-FI-009: PDF text rows need explicit interpretation and produce sourced candidates only", async () => {
  const result = await parsePdfStatement({
    bytes: pdfWithLines(["11/25/2026 Grocery store -12.34", "11/26/2026 Merchant credit 8.99"]),
    source,
    mapping: { dateFormat: "US_MDY", currency: "USD" },
  });
  assert.equal(result.observations.length, 2);
  assert.equal(result.observations[0].postedOn.value, "2026-11-25");
  assert.deepEqual(result.observations[0].amount.value, { minor: -1234, currency: "USD" });
  assert.equal(result.observations[1].amount.value.minor, 899);
  assert.equal(result.observations[0].amount.provenance.extraction, "pdf_text_amount_with_owner_currency_mapping");
  assert.equal(result.coverage.status, "unknown");
  assert.ok(result.warnings.some((warning) => warning.includes("does_not_verify_statement_completeness")));
});

test("public issuer PDF extraction preserves independent column reading order", async () => {
  const sourceText = await extractPublicPdfText(pdfWithPositionedLines([
    { x: 72, y: 740, text: "Rewards Program Agreement" },
    { x: 72, y: 700, text: "LEFT first line." },
    { x: 340, y: 700, text: "RIGHT first line." },
    { x: 72, y: 682, text: "LEFT ends here." },
    { x: 340, y: 682, text: "RIGHT ends here." },
  ]));
  const columns = sourceText.split("\n\n");
  assert.equal(columns.length, 2, sourceText);
  assert.match(columns[0], /Rewards Program Agreement[\s\S]*LEFT first line[\s\S]*LEFT ends here/);
  assert.doesNotMatch(columns[0], /RIGHT first line|RIGHT ends here/);
  assert.match(columns[1], /RIGHT first line[\s\S]*RIGHT ends here/);
  assert.doesNotMatch(columns[1], /LEFT first line|LEFT ends here/);
});

test("T-PL-FI-010: scanned or unfamiliar PDFs remain review-only instead of becoming empty confirmed statements", async () => {
  const result = await parsePdfStatement({ bytes: pdfWithLines(["image-only content not available as text"]), source, mapping: {} });
  assert.equal(result.observations.length, 0);
  assert.equal(result.status, "preview");
  assert.ok(result.warnings.includes("no_structured_transactions_recognized_owner_review_required"));
  assert.ok(result.warnings.includes("pdf_layout_not_supported_owner_review_required"));
  await assert.rejects(() => parsePdfStatement({ bytes: bytes("%PDF-1.4 but not a PDF"), source }), (error) => error.code === "pdf_text_extraction_failed");
});

test("T-PL-FI-011: unsupported inputs are routed to owner review with no invented fields", async () => {
  const result = await previewImport({ bytes: bytes("secretly malformed random bytes"), source });
  assert.equal(result.status, "review_required");
  assert.equal(result.observations[0].kind, "unknown_input");
  assert.equal(result.observations[0].classification.value, "unknown");
  assert.equal(result.coverage.status, "unknown");
  assert.equal(result.observations[0].amount, undefined);
});

test("T-PL-FI-012: import functions require safe source evidence metadata and supported format selection", async () => {
  await assert.rejects(() => parseEml({ bytes: bytes("From: test@example.test\n\nBody"), source: { sourceId: "bad id", evidenceId: "e1", capturedAt: source.capturedAt } }), (error) => error.code === "source_evidence_required");
  await assert.rejects(() => parseEml({ bytes: bytes("From: test@example.test\n\nBody"), source: { ...source, capturedAt: "2026-02-30T12:00:00Z" } }), (error) => error.code === "source_evidence_required");
  assert.throws(() => parseCsvStatement({ bytes: Buffer.alloc(0), source }), (error) => error.code === "input_empty");
  await assert.rejects(() => parsePdfStatement({ bytes: pdfWithLines(["2026-11-25 Sample -1.00"]), source, mapping: { dateFormat: "DD/MM/YYYY" } }), (error) => error.code === "pdf_date_format_not_supported");
  const unsupportedCurrency = await parsePdfStatement({ bytes: pdfWithLines(["2026-11-25 Sample -1.00"]), source, mapping: { currency: "ABC" } });
  assert.equal(unsupportedCurrency.observations.length, 1);
  assert.equal(unsupportedCurrency.observations[0].amount.value, null);
  assert.equal(unsupportedCurrency.observations[0].amount.reason, "currency_missing_or_invalid");
  assert.ok(ImportError);
});

test("T-PL-FI-013: ISO currency minor-unit scales are deterministic and excess decimals remain unknown", async () => {
  const result = parseCsvStatement({
    bytes: bytes("Date,Amount,Currency\n2026-11-25,100,JPY\n2026-11-25,1.234,BHD\n2026-11-25,1.23,JPY\n2026-11-25,1.00,USDX\n"),
    source,
    mapping: { date: "Date", amount: "Amount", currency: "Currency", dateFormat: "ISO_DATE" },
  });
  assert.deepEqual(result.observations[0].amount.value, { minor: 100, currency: "JPY" });
  assert.deepEqual(result.observations[1].amount.value, { minor: 1234, currency: "BHD" });
  assert.equal(result.observations[2].amount.value, null);
  assert.equal(result.observations[2].amount.reason, "amount_scale_exceeded");
  assert.equal(result.observations[3].amount.value, null, "currency codes are never truncated to a supported prefix");
  assert.equal(result.observations[3].amount.reason, "currency_missing_or_invalid");
  const pdf = await parsePdfStatement({ bytes: pdfWithLines(["2026-11-25 Yen cash purchase 100"]), source, mapping: { currency: "JPY" } });
  assert.deepEqual(pdf.observations[0].amount.value, { minor: 100, currency: "JPY" });
});

