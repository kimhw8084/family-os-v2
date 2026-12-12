import { createHash } from "node:crypto";
import PostalMime from "postal-mime";
import { parse as parseCsv } from "csv-parse/sync";
import { parseStrict as parseOfx } from "ofx-js";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export const IMPORT_LIMITS = Object.freeze({
  maxBytes: 25 * 1024 * 1024,
  maxCsvRows: 50_000,
  maxCsvColumns: 128,
  maxCsvRecordBytes: 64 * 1024,
  maxOfxTransactions: 50_000,
  maxPdfPages: 100,
  maxPdfCharacters: 1_000_000,
  maxEmailAttachmentFingerprints: 100,
  maxEmailMessageIdentifiers: 50,
  maxFieldCharacters: 512,
});
const MAX_RETURN_EVIDENCE_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_RETURN_QR_IMAGE_PIXELS = 8_000_000;
const MAX_RETURN_QR_IMAGE_SIDE = 4096;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);

const VERSION = "0.1.0";
const ZERO_DECIMAL = new Set(["BIF", "CLP", "DJF", "GNF", "ISK", "JPY", "KMF", "KRW", "PYG", "RWF", "UGX", "UYI", "VND", "VUV", "XAF", "XOF", "XPF"]);
const THREE_DECIMAL = new Set(["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"]);
const DATE_FORMATS = new Set(["ISO_DATE", "US_MDY"]);
const CURRENCY_CODES = new Set(`
  AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD
  CAD CDF CHF CLP CNY COP CRC CUC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP
  GMD GNF GTQ GYD HKD HNL HRK HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD
  KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO
  NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SLL
  SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND VUV WST
  XAF XCD XCG XDR XOF XPF XSU YER ZAR ZMW ZWG ZWL
`.trim().split(/\s+/));

export class ImportError extends Error {
  constructor(code, status = 422) {
    super(code);
    this.name = "ImportError";
    this.code = code;
    this.status = status;
  }
}

function safeIdentifier(value) {
  return typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(value);
}

function validInstant(value) {
  if (typeof value !== "string") return false;
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|([+-])(\d{2}):(\d{2}))$/.exec(value);
  if (!match || !dateOnly(match[1], "ISO_DATE")) return false;
  if (Number(match[2]) > 23 || Number(match[3]) > 59 || Number(match[4]) > 59) return false;
  if (match[6] && (Number(match[6]) > 23 || Number(match[7]) > 59)) return false;
  return Number.isFinite(Date.parse(value));
}

function inputBytes(value) {
  if (!(value instanceof Uint8Array)) throw new ImportError("input_bytes_required");
  if (value.byteLength === 0) throw new ImportError("input_empty");
  if (value.byteLength > IMPORT_LIMITS.maxBytes) throw new ImportError("input_too_large", 413);
  return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
}

function inputContext(input, parserId) {
  const bytes = inputBytes(input?.bytes);
  const source = input?.source;
  if (!source || !safeIdentifier(source.sourceId) || !safeIdentifier(source.evidenceId) || !validInstant(source.capturedAt)) {
    throw new ImportError("source_evidence_required");
  }
  const digest = createHash("sha256").update(bytes).digest("hex");
  const envelope = {
    parserId,
    parserVersion: VERSION,
    status: "preview",
    source: {
      sourceId: source.sourceId,
      evidenceId: source.evidenceId,
      capturedAt: source.capturedAt,
      contentSha256: digest,
      byteLength: bytes.byteLength,
      trust: "unverified",
    },
    coverage: {
      status: "unknown",
      expectedInventoryAvailable: false,
      observedRecordCount: 0,
      observedRange: { start: null, end: null },
      reason: "An imported file does not provide an expected source inventory or prove complete account history.",
    },
    observations: [],
    warnings: [],
  };
  return { bytes, source, envelope };
}

function locatorSource(context, locator, extraction) {
  return {
    sourceId: context.source.sourceId,
    evidenceId: context.source.evidenceId,
    capturedAt: context.source.capturedAt,
    contentSha256: context.envelope.source.contentSha256,
    locator,
    extraction,
  };
}

function fact(context, value, locator, extraction = "text_or_record_value", unknownReason = "field_missing_or_unrecognized") {
  if (value === null || value === undefined || value === "") {
    return { value: null, status: "unknown", reason: unknownReason, provenance: locatorSource(context, locator, extraction) };
  }
  return { value, status: "unverified", reason: null, provenance: locatorSource(context, locator, extraction) };
}

function ownerMappedFact(context, value, locator, setting) {
  if (value === null || value === undefined || value === "") {
    return { value: null, status: "unknown", reason: "owner_mapping_missing", provenance: locatorSource(context, locator, "owner_mapping") };
  }
  return { value, status: "unverified", reason: null, provenance: locatorSource(context, { ...locator, setting }, "owner_mapping") };
}

function cleanText(value, max = IMPORT_LIMITS.maxFieldCharacters) {
  if (typeof value !== "string") return null;
  const cleaned = value.normalize("NFKC").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").replace(/\s+/g, " ").trim();
  return cleaned ? cleaned.slice(0, max) : null;
}

function fingerprintEmailAttachments(context, attachments) {
  const total = attachments.length;
  const retained = attachments.slice(0, IMPORT_LIMITS.maxEmailAttachmentFingerprints);
  const fingerprints = retained.map((attachment, index) => {
    const ordinal = index + 1;
    const content = attachment?.content;
    let bytes = null;
    if (content instanceof Uint8Array) bytes = content;
    else if (content instanceof ArrayBuffer) bytes = new Uint8Array(content);
    if (!bytes) {
      return {
        ordinal,
        status: "unknown",
        reason: "attachment_bytes_unavailable",
        provenance: locatorSource(context, { partOrdinal: ordinal }, "mime_attachment_sha256"),
      };
    }
    const byteLength = bytes.byteLength;
    const digest = createHash("sha256").update(bytes).digest("hex");
    // The preview retains fingerprints only. Clear PostalMime's decoded attachment
    // buffer as soon as the digest is computed; names, MIME headers and bytes do
    // not leave this function.
    bytes.fill(0);
    return {
      ordinal,
      status: "unverified",
      sha256: digest,
      byteLength,
      provenance: locatorSource(context, { partOrdinal: ordinal }, "mime_attachment_sha256"),
    };
  });
  const fingerprintedCount = fingerprints.filter((item) => item.status === "unverified").length;
  const unavailableCount = fingerprints.length - fingerprintedCount;
  const omittedCount = total - fingerprints.length;
  return {
    status: omittedCount > 0 || unavailableCount > 0 ? "partial" : "complete",
    observedCount: total,
    fingerprintedCount,
    unavailableCount,
    omittedCount,
    fingerprints,
  };
}

function scaleForCurrency(currency) {
  if (!CURRENCY_CODES.has(currency ?? "")) return null;
  if (ZERO_DECIMAL.has(currency)) return 0;
  if (THREE_DECIMAL.has(currency)) return 3;
  return 2;
}

function currencyCode(value) {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(normalized) ? normalized : null;
}

const EMAIL_DATE_SOURCE = String.raw`(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2},?\s+\d{4})`;

function emailDateFormat(value) {
  if (/^\d{4}-/.test(value)) return "ISO_DATE";
  if (/^\d{1,2}\//.test(value)) return "US_MDY";
  return "ENGLISH_MDY";
}

function dateOnly(value, format) {
  if (typeof value !== "string") return null;
  let normalized;
  if (format === "ISO_DATE") {
    normalized = value.trim();
  } else if (format === "US_MDY") {
    const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value.trim());
    if (!match) return null;
    normalized = `${match[3]}-${match[1].padStart(2, "0")}-${match[2].padStart(2, "0")}`;
  } else if (format === "ENGLISH_MDY") {
    const match = /^(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2}),?\s+(\d{4})$/i.exec(value.trim());
    if (!match) return null;
    const month = match[1].slice(0, 3).toLowerCase();
    const monthNumber = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 }[month];
    normalized = `${match[3]}-${String(monthNumber).padStart(2, "0")}-${match[2].padStart(2, "0")}`;
  } else {
    return null;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return null;
  const parsed = new Date(`${normalized}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === normalized ? normalized : null;
}

function decimalToMinor(value, currency) {
  const scale = scaleForCurrency(currency);
  if (scale === null) return { value: null, reason: "currency_missing_or_invalid" };
  if (typeof value !== "string") return { value: null, reason: "amount_missing" };
  const match = /^\s*(-?)(0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)(?:\.(\d+))?\s*$/.exec(value);
  if (!match) return { value: null, reason: "amount_format_unrecognized" };
  const fraction = match[3] ?? "";
  if (fraction.length > scale) return { value: null, reason: "amount_scale_exceeded" };
  const factor = 10n ** BigInt(scale);
  const major = BigInt(match[2].replaceAll(",", ""));
  const minor = major * factor + BigInt((fraction + "0".repeat(scale)).slice(0, scale) || "0");
  const signed = match[1] === "-" ? -minor : minor;
  const number = Number(signed);
  if (!Number.isSafeInteger(number)) return { value: null, reason: "amount_out_of_range" };
  return { value: { minor: number, currency }, reason: null };
}

function observationKey(sourceId, identity) {
  return `txn-${createHash("sha256").update(`${sourceId}\u0000${identity}`).digest("hex").slice(0, 32)}`;
}

function observedRange(observations) {
  const dates = observations.map((row) => row.postedOn?.value).filter((value) => value && /^\d{4}-\d{2}-\d{2}$/.test(value)).sort();
  return { start: dates[0] ?? null, end: dates.at(-1) ?? null };
}

function addTransaction(context, fields, identity) {
  const key = observationKey(context.source.sourceId, identity);
  context.envelope.observations.push({
    observationId: key,
    kind: "financial_transaction",
    state: "unverified_preview",
    sourceTransactionKey: key,
    postedOn: fields.postedOn,
    amount: fields.amount,
    description: fields.description,
    direction: fields.direction,
    transactionType: fields.transactionType ?? fact(context, null, fields.locator),
  });
}

function finishStatement(context) {
  context.envelope.coverage.observedRecordCount = context.envelope.observations.length;
  context.envelope.coverage.observedRange = observedRange(context.envelope.observations);
  if (context.envelope.observations.length === 0) context.envelope.warnings.push("no_structured_transactions_recognized_owner_review_required");
  context.envelope.warnings.push("coverage_is_unknown_until_reconciled_with_an_authorized_source_inventory");
  return context.envelope;
}

export function parseCsvStatement(input) {
  const context = inputContext(input, "csv-statement");
  let rows;
  try {
    rows = parseCsv(context.bytes, {
      bom: true,
      columns: false,
      skip_empty_lines: true,
      max_record_size: IMPORT_LIMITS.maxCsvRecordBytes,
      relax_column_count: false,
      relax_quotes: false,
      trim: false,
    });
  } catch {
    throw new ImportError("csv_parse_failed");
  }
  if (rows.length === 0) throw new ImportError("csv_header_missing");
  const headers = rows[0].map((value) => cleanText(String(value ?? ""), 256) ?? "");
  if (headers.length > IMPORT_LIMITS.maxCsvColumns) throw new ImportError("csv_column_limit_exceeded", 413);
  if (new Set(headers).size !== headers.length) throw new ImportError("csv_duplicate_headers_review_required");
  const mapping = input.mapping ?? {};
  const headerIndex = new Map(headers.map((header, index) => [header, index]));
  const selected = {};
  for (const field of ["date", "amount", "currency", "description", "transactionId"]) {
    const name = mapping[field];
    selected[field] = typeof name === "string" && headerIndex.has(name) ? headerIndex.get(name) : null;
  }
  const dateFormat = mapping.dateFormat ?? "ISO_DATE";
  if (!DATE_FORMATS.has(dateFormat)) throw new ImportError("csv_date_format_not_supported");
  const dataRows = rows.slice(1);
  if (dataRows.length > IMPORT_LIMITS.maxCsvRows) throw new ImportError("csv_row_limit_exceeded", 413);
  for (let index = 0; index < dataRows.length; index += 1) {
    const row = dataRows[index];
    if (row.length !== headers.length) {
      context.envelope.warnings.push(`row_${index + 2}_column_count_mismatch`);
      continue;
    }
    const raw = (field) => selected[field] === null ? null : String(row[selected[field]] ?? "");
    const rowNumber = index + 2;
    const date = dateOnly(raw("date"), dateFormat);
    const currency = currencyCode(raw("currency"));
    const amount = decimalToMinor(raw("amount"), currency);
    const description = cleanText(raw("description"));
    const suppliedId = cleanText(raw("transactionId"), 256);
    const identity = suppliedId ? `source-tx:${suppliedId}` : `file:${context.envelope.source.contentSha256}:row:${rowNumber}`;
    const locator = { row: rowNumber };
    addTransaction(context, {
      locator,
      postedOn: date ? fact(context, date, { ...locator, column: headers[selected.date] }, `csv_${dateFormat.toLowerCase()}`)
        : fact(context, null, { ...locator, column: selected.date === null ? null : headers[selected.date] }, "csv_date_parse"),
      amount: amount.value ? fact(context, amount.value, { ...locator, columns: { amount: headers[selected.amount], currency: selected.currency === null ? null : headers[selected.currency] } }, "csv_decimal_minor_units")
        : fact(context, null, { ...locator, columns: { amount: selected.amount === null ? null : headers[selected.amount], currency: selected.currency === null ? null : headers[selected.currency] } }, "csv_decimal_minor_units", amount.reason),
      description: description ? fact(context, description, { ...locator, column: selected.description === null ? null : headers[selected.description] }, "csv_cell")
        : fact(context, null, { ...locator, column: selected.description === null ? null : headers[selected.description] }, "csv_description"),
      direction: amount.value ? fact(context, amount.value.minor < 0 ? "debit" : amount.value.minor > 0 ? "credit" : "zero", { ...locator, column: selected.amount === null ? null : headers[selected.amount] }, "signed_statement_amount")
        : fact(context, null, { ...locator, column: selected.amount === null ? null : headers[selected.amount] }, amount.reason),
      transactionType: fact(context, null, locator, "csv_does_not_establish_transaction_semantics"),
    }, identity);
  }
  if (dataRows.length === 0) context.envelope.warnings.push("csv_contains_header_only");
  context.envelope.warnings.push("owner_column_mapping_required_for_each_import");
  return finishStatement(context);
}

function asArray(value) {
  if (value === null || value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

function ofxDate(value) {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})(\d{2})(\d{2})(?:\d{6})?(?:\[[^\]]*\])?(?:\[.*\])?$/.exec(value.trim());
  if (!match) return null;
  return dateOnly(`${match[1]}-${match[2]}-${match[3]}`, "ISO_DATE");
}

function ofxStatements(ofx) {
  const bank = asArray(ofx?.BANKMSGSRSV1?.STMTTRNRS).map((entry) => entry?.STMTRS).filter(Boolean);
  const credit = asArray(ofx?.CREDITCARDMSGSRSV1?.CCSTMTTRNRS).map((entry) => entry?.CCSTMTRS).filter(Boolean);
  return [...bank, ...credit];
}

export function parseOfxStatement(input) {
  const context = inputContext(input, "ofx-qfx-statement");
  const header = context.bytes.subarray(0, 1024).toString("latin1");
  if (!/\bOFXHEADER\s*:/i.test(header) && !/<\s*OFX\b/i.test(header)) throw new ImportError("ofx_signature_missing");
  const tags = context.bytes.toString("latin1").match(/<\s*STMTTRN\s*>?/gi) ?? [];
  if (tags.length > IMPORT_LIMITS.maxOfxTransactions) throw new ImportError("ofx_transaction_limit_exceeded", 413);
  let parsed;
  try {
    parsed = parseOfx(context.bytes.toString("utf8"));
  } catch {
    throw new ImportError("ofx_parse_failed");
  }
  const statements = ofxStatements(parsed?.OFX);
  if (statements.length === 0) context.envelope.warnings.push("ofx_statement_not_recognized");
  let recordNumber = 0;
  const seen = new Map();
  for (const statement of statements) {
    const currency = currencyCode(statement.CURDEF);
    const transactions = asArray(statement.BANKTRANLIST?.STMTTRN);
    for (const transaction of transactions) {
      recordNumber += 1;
      if (recordNumber > IMPORT_LIMITS.maxOfxTransactions) throw new ImportError("ofx_transaction_limit_exceeded", 413);
      const locator = { statement: statements.indexOf(statement) + 1, record: recordNumber };
      const posted = ofxDate(transaction.DTPOSTED);
      const amount = decimalToMinor(typeof transaction.TRNAMT === "string" ? transaction.TRNAMT.trim() : null, currency);
      const fitId = cleanText(transaction.FITID, 256);
      const identity = fitId ? `fitid:${fitId}` : `file:${context.envelope.source.contentSha256}:record:${recordNumber}`;
      const key = observationKey(context.source.sourceId, identity);
      const fingerprint = JSON.stringify({ posted, amount: amount.value, name: cleanText(transaction.NAME), memo: cleanText(transaction.MEMO) });
      if (seen.has(key)) {
        if (seen.get(key) !== fingerprint) context.envelope.warnings.push(`record_${recordNumber}_duplicate_fitid_conflict_review_required`);
        else context.envelope.warnings.push(`record_${recordNumber}_duplicate_fitid_ignored`);
        continue;
      }
      seen.set(key, fingerprint);
      addTransaction(context, {
        locator,
        postedOn: posted ? fact(context, posted, { ...locator, field: "DTPOSTED" }, "ofx_date")
          : fact(context, null, { ...locator, field: "DTPOSTED" }, "ofx_date_unrecognized"),
        amount: amount.value ? fact(context, amount.value, { ...locator, fields: ["TRNAMT", "CURDEF"] }, "ofx_decimal_minor_units")
          : fact(context, null, { ...locator, fields: ["TRNAMT", "CURDEF"] }, "ofx_decimal_minor_units", amount.reason),
        description: cleanText(transaction.NAME ?? transaction.MEMO) ? fact(context, cleanText(transaction.NAME ?? transaction.MEMO), { ...locator, field: transaction.NAME ? "NAME" : "MEMO" }, "ofx_statement_text")
          : fact(context, null, { ...locator, field: "NAME_OR_MEMO" }, "ofx_description"),
        direction: amount.value ? fact(context, amount.value.minor < 0 ? "debit" : amount.value.minor > 0 ? "credit" : "zero", { ...locator, field: "TRNAMT" }, "signed_statement_amount")
          : fact(context, null, { ...locator, field: "TRNAMT" }, amount.reason),
        transactionType: fact(context, cleanText(transaction.TRNTYPE, 80), { ...locator, field: "TRNTYPE" }, "ofx_record_type"),
      }, identity);
    }
  }
  return finishStatement(context);
}

function htmlToText(html) {
  return html
    .replace(/<\s*(script|style|template|iframe|object|svg|noscript)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, " ")
    .replace(/<!--[^]*?-->/g, " ")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\s*\/(?:p|div|li|tr|h[1-6])\s*>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    // HTML serializers often indent text nodes after a block boundary. Keep
    // those presentation spaces from looking like RFC 5322 folded headers to
    // emailBodyLines, which would otherwise collapse every extracted field.
    .replace(/[ \t]*\n[ \t]*/g, "\n");
}

function luhnValid(value) {
  let sum = 0;
  let double = false;
  for (let index = value.length - 1; index >= 0; index -= 1) {
    let digit = Number(value[index]);
    if (double) { digit *= 2; if (digit > 9) digit -= 9; }
    sum += digit;
    double = !double;
  }
  return value.length >= 13 && value.length <= 19 && sum % 10 === 0;
}

function authenticatedAmazonOrderHeader(text) {
  const rawHeaders = text.split(/\r?\n\r?\n/, 1)[0] ?? "";
  const headers = rawHeaders.replace(/\r?\n[ \t]+/g, " ");
  const fromHeaders = [...headers.matchAll(/^from:\s*(.*)$/gim)];
  const authHeaders = [...headers.matchAll(/^authentication-results:\s*(.*)$/gim)];
  if (fromHeaders.length !== 1 || authHeaders.length !== 1) return false;
  const senderAddresses = [...fromHeaders[0][1].matchAll(/(?:^|[<\s,])([A-Z0-9._%+-]+@(?:[A-Z0-9-]+\.)*amazon\.com)(?=[>\s,]|$)/gi)];
  if (senderAddresses.length !== 1) return false;
  const auth = authHeaders[0][1];
  const googleAuthResults = /^mx\.google\.com\s*;/i.test(auth);
  const amazonDkimPass = /\bdkim=pass\b[^;]*\bheader\.d\s*=\s*amazon\.com\b/i.test(auth);
  const amazonDmarcPass = /\bdmarc=pass\b[^;]*\bheader\.from\s*=\s*amazon\.com\b/i.test(auth);
  return googleAuthResults && (amazonDkimPass || amazonDmarcPass);
}

function sensitiveEmailContent(text, sourceHeaders = '') {
  if (/\b(?:password|passcode|passphrase|credential|secret|one[\s-]?time(?:\s+(?:password|code))?|otp|verification\s+code|authentication\s+code|login\s+code|security\s+code|cvv|cvc|card\s+security\s+code|pin)\b/i.test(text)) {
    return 'email_sensitive_credential_or_payment_field';
  }
  const orderReferencePattern = /\border(?:[ \t]+(?:number|id))?[ \t]*(?:#|number)?[ \t]*:?[ \t]*([0-9]{3}-[0-9]{7}-[0-9]{7})\b/gi;
  const orderReferences = [...text.matchAll(orderReferencePattern)].map((match) => match[1]);
  const canExcludeOrderReference = authenticatedAmazonOrderHeader(sourceHeaders) &&
    /\bamazon(?:\.com)?\b/i.test(text) && new Set(orderReferences).size === 1;
  const panScanText = canExcludeOrderReference
    ? text.replace(/\border(?:[ \t]+(?:number|id))?[ \t]*(?:#|number)?[ \t]*:?[ \t]*([0-9]{3}-[0-9]{7}-[0-9]{7})\b/gi,
      (match, orderReference) => match.replace(orderReference, ' '.repeat(orderReference.length)))
    : text;
  for (const match of panScanText.matchAll(/(?<!\d)(?:\d[ -]?){13,19}(?!\d)/g)) {
    const digits = match[0].replace(/\D/g, '');
    if (luhnValid(digits)) return 'email_full_payment_card_number';
  }
  return null;
}

/** Reject original Gmail artifacts that contain credentials, full PANs, or attachments we cannot inspect for private values. */
export async function inspectEmailArtifactRetention(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) throw new ImportError('input_bytes_required');
  if (bytes.byteLength > IMPORT_LIMITS.maxBytes) throw new ImportError('input_too_large', 413);
  let message;
  try { message = await PostalMime.parse(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)); }
  catch { throw new ImportError('eml_parse_failed'); }
  if (Array.isArray(message.attachments) && message.attachments.length > 0) {
    return { retainable: false, detailCode: 'email_attachments_not_inspected_for_private_values' };
  }
  const rawText = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('utf8');
  const rawHeaders = rawText.split(/\r?\n\r?\n/, 1)[0] ?? '';
  const body = [
    typeof message.subject === 'string' ? message.subject : '',
    typeof message.text === 'string' ? message.text : '',
    typeof message.html === 'string' ? message.html : '',
    rawText,
  ].join('\n').slice(0, IMPORT_LIMITS.maxBytes * 2);
  const detailCode = sensitiveEmailContent(body, rawHeaders);
  return detailCode
    ? { retainable: false, detailCode }
    : { retainable: true, detailCode: null };
}

/**
 * Extract one original, explicitly named Amazon return label/QR attachment for
 * an authorized mailbox event. The result stays unverified; callers must scan
 * and encrypt it before exposing it as selectable return evidence.
 */
export async function inspectReturnEvidenceAttachment(bytes, candidate) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) throw new ImportError('input_bytes_required');
  if (bytes.byteLength > IMPORT_LIMITS.maxBytes) throw new ImportError('input_too_large', 413);
  if (candidate?.kind !== 'amazon_message_event_candidate' || candidate.sourceTrust !== 'unverified' ||
      candidate.coverageStatus !== 'unknown' || candidate.canonicalEffects?.value !== false ||
      candidate.eventType?.value !== 'return' || candidate.eventType?.status !== 'unverified' ||
      candidate.orderReference?.status !== 'unverified' || !/^\d{3}-\d{7}-\d{7}$/.test(candidate.orderReference?.value ?? '')) {
    return { retainable: false, detailCode: 'return_attachment_requires_exact_unverified_order_event' };
  }

  let message;
  try { message = await PostalMime.parse(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)); }
  catch { throw new ImportError('eml_parse_failed'); }
  const attachments = Array.isArray(message.attachments) ? message.attachments : [];
  const rawText = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('utf8');
  const rawHeaders = rawText.split(/\r?\n\r?\n/, 1)[0] ?? '';
  const body = [
    typeof message.subject === 'string' ? message.subject : '',
    typeof message.text === 'string' ? message.text : '',
    typeof message.html === 'string' ? htmlToText(message.html) : '',
    rawHeaders,
  ].join('\n').slice(0, IMPORT_LIMITS.maxBytes * 2);
  const sensitiveCode = sensitiveEmailContent(body, rawHeaders);
  if (sensitiveCode) {
    for (const attachment of attachments) attachment?.content?.fill?.(0);
    return { retainable: false, detailCode: sensitiveCode };
  }
  if (!/\bamazon\.com\b/i.test(body) || !/\breturn\b/i.test(body)) {
    for (const attachment of attachments) attachment?.content?.fill?.(0);
    return { retainable: false, detailCode: 'return_attachment_event_text_not_supported' };
  }
  if (!body.includes(candidate.orderReference.value)) {
    for (const attachment of attachments) attachment?.content?.fill?.(0);
    return { retainable: false, detailCode: 'return_attachment_order_reference_mismatch' };
  }
  if (attachments.length !== 1) {
    for (const attachment of attachments) attachment?.content?.fill?.(0);
    return { retainable: false, detailCode: attachments.length > 1 ? 'return_attachment_count_ambiguous' : 'return_attachment_missing' };
  }

  const attachment = attachments[0];
  const filename = typeof attachment.filename === 'string' ? attachment.filename.replace(/\\/g, '/').split('/').at(-1) : '';
  if (!/(return|label|qr|code)/i.test(filename)) {
    attachment.content?.fill?.(0);
    return { retainable: false, detailCode: 'return_attachment_name_not_supported' };
  }
  const content = attachment.content instanceof Uint8Array
    ? attachment.content
    : attachment.content instanceof ArrayBuffer ? new Uint8Array(attachment.content) : null;
  if (!content || content.byteLength < 1 || content.byteLength > MAX_RETURN_EVIDENCE_ATTACHMENT_BYTES) {
    content?.fill?.(0);
    return { retainable: false, detailCode: content ? 'return_attachment_size_not_supported' : 'return_attachment_bytes_unavailable' };
  }
  const signature = content.subarray(0, 8);
  const mime = String(attachment.mimeType ?? '').split(';', 1)[0].trim().toLowerCase();
  const isPdf = Buffer.from(content.subarray(0, 1024)).toString('latin1').includes('%PDF-');
  const isPng = signature.byteLength === PNG_SIGNATURE.byteLength && Buffer.from(signature).equals(PNG_SIGNATURE);
  const isJpeg = content.byteLength >= JPEG_SIGNATURE.byteLength && Buffer.from(content.subarray(0, JPEG_SIGNATURE.byteLength)).equals(JPEG_SIGNATURE);
  const supportedPdf = mime === 'application/pdf' && /\.pdf$/i.test(filename) && isPdf;
  const supportedPng = mime === 'image/png' && /\.png$/i.test(filename) && isPng;
  const supportedJpeg = mime === 'image/jpeg' && /\.jpe?g$/i.test(filename) && isJpeg;
  const supported = supportedPdf || supportedPng || supportedJpeg;
  if (!supported) {
    content.fill(0);
    return { retainable: false, detailCode: 'return_attachment_type_or_signature_mismatch' };
  }

  const extracted = Buffer.from(content);
  content.fill(0);
  return {
    retainable: true,
    bytes: extracted,
    mimeType: mime,
    evidenceKind: supportedPdf ? 'pdf' : supportedPng ? 'png' : 'jpeg',
    byteLength: extracted.byteLength,
    sha256: createHash('sha256').update(extracted).digest('hex'),
    partOrdinal: 1,
  };
}

/**
 * Decode a bounded PNG return attachment inside the permission-limited parser.
 * Only QR presence is returned; decoded text is never returned, persisted, or
 * included in an error. The original remains an owner-private encrypted file.
 */
export async function inspectReturnLabelPngContent(bytes) {
  const image = inputBytes(bytes);
  if (image.byteLength > MAX_RETURN_EVIDENCE_ATTACHMENT_BYTES) {
    throw new ImportError('return_qr_image_too_large', 413);
  }
  if (image.byteLength < 33 || !image.subarray(0, 8).equals(PNG_SIGNATURE) || image.toString('ascii', 12, 16) !== 'IHDR') {
    throw new ImportError('return_qr_image_invalid');
  }
  const width = image.readUInt32BE(16);
  const height = image.readUInt32BE(20);
  const interlaceMethod = image[28];
  if (!width || !height || width > MAX_RETURN_QR_IMAGE_SIDE || height > MAX_RETURN_QR_IMAGE_SIDE ||
      width * height > MAX_RETURN_QR_IMAGE_PIXELS || interlaceMethod !== 0) {
    throw new ImportError('return_qr_image_dimensions_not_supported');
  }

  let raster = null;
  let luminance = null;
  try {
    const [pngModule, zxingModule] = await Promise.all([import('pngjs'), import('@zxing/library')]);
    const { PNG } = pngModule;
    const zxing = zxingModule.default ?? zxingModule;
    raster = PNG.sync.read(image, { checkCRC: true });
    if (raster.width !== width || raster.height !== height || raster.data.byteLength !== width * height * 4) {
      throw new ImportError('return_qr_image_invalid');
    }
    luminance = new Uint8ClampedArray(width * height);
    for (let source = 0, target = 0; source < raster.data.byteLength; source += 4, target += 1) {
      const alpha = raster.data[source + 3] / 255;
      const red = raster.data[source] * alpha + 255 * (1 - alpha);
      const green = raster.data[source + 1] * alpha + 255 * (1 - alpha);
      const blue = raster.data[source + 2] * alpha + 255 * (1 - alpha);
      luminance[target] = (red * 299 + green * 587 + blue * 114) / 1000;
    }
    const bitmap = new zxing.BinaryBitmap(new zxing.HybridBinarizer(new zxing.RGBLuminanceSource(luminance, width, height)));
    const decoded = new zxing.QRCodeReader().decode(bitmap);
    return { qrDetected: decoded.getBarcodeFormat() === zxing.BarcodeFormat.QR_CODE };
  } catch (error) {
    if (error instanceof ImportError) throw error;
    if (error?.name === 'NotFoundException' || error?.name === 'ChecksumException' || error?.name === 'FormatException') {
      return { qrDetected: false };
    }
    throw new ImportError('return_qr_image_screen_failed');
  } finally {
    luminance?.fill(0);
    raster?.data?.fill(0);
  }
}

/**
 * Decode a bounded JPEG return attachment inside the permission-limited parser.
 * Only QR presence is returned; decoded text is never returned, persisted, or
 * included in an error. The original remains an owner-private encrypted file.
 */
export async function inspectReturnLabelJpegContent(bytes) {
  const image = inputBytes(bytes);
  if (image.byteLength > MAX_RETURN_EVIDENCE_ATTACHMENT_BYTES) {
    throw new ImportError('return_qr_image_too_large', 413);
  }
  if (image.byteLength < 4 || !image.subarray(0, JPEG_SIGNATURE.byteLength).equals(JPEG_SIGNATURE)) {
    throw new ImportError('return_qr_image_invalid');
  }

  let raster = null;
  let luminance = null;
  try {
    const [jpegModule, zxingModule] = await Promise.all([import('jpeg-js'), import('@zxing/library')]);
    const jpeg = jpegModule.default ?? jpegModule;
    const zxing = zxingModule.default ?? zxingModule;
    raster = jpeg.decode(image, {
      useTArray: true,
      formatAsRGBA: true,
      tolerantDecoding: false,
      maxResolutionInMP: 8,
      maxMemoryUsageInMB: 64,
    });
    const { width, height, data } = raster;
    if (!width || !height || width > MAX_RETURN_QR_IMAGE_SIDE || height > MAX_RETURN_QR_IMAGE_SIDE ||
        width * height > MAX_RETURN_QR_IMAGE_PIXELS || data.byteLength !== width * height * 4) {
      throw new ImportError('return_qr_image_dimensions_not_supported');
    }
    luminance = new Uint8ClampedArray(width * height);
    for (let source = 0, target = 0; source < data.byteLength; source += 4, target += 1) {
      const alpha = data[source + 3] / 255;
      const red = data[source] * alpha + 255 * (1 - alpha);
      const green = data[source + 1] * alpha + 255 * (1 - alpha);
      const blue = data[source + 2] * alpha + 255 * (1 - alpha);
      luminance[target] = (red * 299 + green * 587 + blue * 114) / 1000;
    }
    const bitmap = new zxing.BinaryBitmap(new zxing.HybridBinarizer(new zxing.RGBLuminanceSource(luminance, width, height)));
    const decoded = new zxing.QRCodeReader().decode(bitmap);
    return { qrDetected: decoded.getBarcodeFormat() === zxing.BarcodeFormat.QR_CODE };
  } catch (error) {
    if (error instanceof ImportError) throw error;
    if (error?.name === 'NotFoundException' || error?.name === 'ChecksumException' || error?.name === 'FormatException') {
      return { qrDetected: false };
    }
    throw new ImportError('return_qr_image_screen_failed');
  } finally {
    luminance?.fill(0);
    raster?.data?.fill(0);
  }
}

const ORDER_CANCELLATION_PATTERN = /\b(?:order\s+cancell?ation|(?:your\s+(?:amazon\.com\s+)?)?order\s+(?:(?:was|has\s+been)\s+)?cancell?ed|cancell?ed\s+(?:your\s+(?:amazon\.com\s+)?)?order)\b/i;

function emailClassification(subject, text, attachments) {
  const combined = `${subject}\n${text}`.toLowerCase();
  if (/\b(refund|refund(ed)?|credit issued)\b/.test(combined)) return "refund";
  if (/\b(return authorization|return label|return approved|return started)\b/.test(combined)) return "return";
  if (ORDER_CANCELLATION_PATTERN.test(combined)) return "order";
  const subjectSignalsShipment = /\b(shipped|out for delivery|delivered|tracking number)\b/i.test(subject);
  if (!subjectSignalsShipment && /\b(order confirmation|confirmation of your order|thanks for your order|order confirmed)\b/.test(combined)) return "order";
  if (/\b(shipped|out for delivery|delivered|tracking number)\b/.test(combined)) return "shipping";
  if (/\b(statement|statement period|minimum payment due)\b/.test(combined) || attachments.some((item) => /\.pdf$/i.test(item.filename ?? ""))) return "statement";
  if (/\b(order confirmation|order confirmed|order number|order placed)\b/.test(combined) || /\b\d{3}-\d{7}-\d{7}\b/.test(combined)) return "order";
  if (/\b(offer|promotion|welcome bonus)\b/.test(combined)) return "offer";
  if (/\b(receipt|purchase complete)\b/.test(combined)) return "receipt";
  return "unknown";
}

function extractEmailFacts(context, subject, body) {
  const orderId = /\b\d{3}-\d{7}-\d{7}\b/.exec(body)?.[0] ?? /\b\d{3}-\d{7}-\d{7}\b/.exec(subject)?.[0] ?? null;
  const orderDateLine = new RegExp(String.raw`\b(?:order\s+date|ordered\s+on)\s*[:：]?\s*(${EMAIL_DATE_SOURCE})`, "i").exec(body);
  const dateValue = orderDateLine
    ? dateOnly(orderDateLine[1], emailDateFormat(orderDateLine[1]))
    : null;
  const totalLine = /\b(?:order\s+)?total\s*[:：]\s*([A-Z]{3})\s+(-?(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d+)?)\b/i.exec(body);
  const money = totalLine ? decimalToMinor(totalLine[2], totalLine[1].toUpperCase()) : { value: null, reason: "explicit_currency_total_not_found" };
  const orderIdFact = orderId ? fact(context, cleanText(orderId, 32), { field: "order_reference" }, "rfc822_body_pattern")
    : fact(context, null, { field: "order_reference" }, "rfc822_body_pattern");
  const orderDateFact = dateValue ? fact(context, dateValue, { field: "order_date" }, "explicit_order_date_pattern")
    : fact(context, null, { field: "order_date" }, orderDateLine ? "order_date_invalid" : "email_date_is_not_order_date");
  const totalFact = money.value ? fact(context, money.value, { field: "order_total" }, "explicit_currency_total_pattern")
    : fact(context, null, { field: "order_total" }, money.reason);
  return { orderIdFact, orderDateFact, totalFact };
}

const AMAZON_ORDER_ADAPTER_VERSION = "1.2.6";
const MAX_EMAIL_IDENTIFIER_FIELD_CHARACTERS = 65_536;

function uniqueMatch(text, pattern) {
  const matches = [...text.matchAll(pattern)];
  return matches.length === 1 ? { value: matches[0][1], values: matches[0].slice(1), ambiguous: false }
    : { value: null, values: [], ambiguous: matches.length > 1 };
}

function emailBodyLines(bodyText) {
  const normalized = bodyText.normalize("NFKC")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .slice(0, 100_000);
  // RFC 5322 folds long headers onto a following line beginning with whitespace.
  // Unfold before trimming so a continuation remains part of its original field.
  return normalized.replace(/\r\n[ \t]+|\n[ \t]+|\r[ \t]+/g, " ")
    .split(/\r\n?|\n/)
    .map((line) => line.replace(/\s+/g, " ").trim());
}

function validRfcMessageId(value) {
  if (typeof value !== "string" || value.length > IMPORT_LIMITS.maxFieldCharacters || /[\u0000-\u0020\u007f]/.test(value)) return null;
  const normalized = value.trim();
  const match = /^<([^<>@\s]{1,240})@([^<>@\s]{1,253})>$/.exec(normalized);
  if (!match) return null;
  const [, left, domain] = match;
  const atom = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+$/;
  if (!left.split(".").every((part) => part.length <= 63 && atom.test(part))) return null;
  const labels = domain.split(".");
  if (labels.length < 2 || labels.some((label) => label.length > 63 ||
      !/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label))) return null;
  return normalized;
}

function headerValues(message, key, fallback) {
  const values = Array.isArray(message.headers)
    ? message.headers.filter((header) => header?.key === key).map((header) => header.value).filter((value) => typeof value === "string")
    : [];
  return values.length ? values : (typeof fallback === "string" && fallback ? [fallback] : []);
}

function headerIdentifierFact(context, message, key, fallback, locatorField) {
  const values = headerValues(message, key, fallback);
  const locator = { field: locatorField, header: key };
  if (values.length === 0) return fact(context, null, locator, "rfc822_header_message_identifier", "message_identifier_not_present");
  if (values.length !== 1) return fact(context, null, { ...locator, observedCount: values.length }, "rfc822_header_message_identifier", "multiple_message_identifier_headers");
  const parsed = validRfcMessageId(values[0]);
  return parsed
    ? fact(context, parsed, locator, "rfc822_header_message_identifier_unverified")
    : fact(context, null, locator, "rfc822_header_message_identifier", "message_identifier_invalid_or_over_limit");
}

function messageIdListFact(context, rawValue, locator, extraction) {
  if (typeof rawValue !== "string" || rawValue.trim() === "") {
    return { value: [], status: "unknown", reason: "message_identifiers_not_present",
      provenance: locatorSource(context, locator, extraction), observedCount: 0, omittedCount: 0 };
  }
  const fieldTruncated = rawValue.length > MAX_EMAIL_IDENTIFIER_FIELD_CHARACTERS;
  const boundedRawValue = rawValue.slice(0, MAX_EMAIL_IDENTIFIER_FIELD_CHARACTERS);
  const tokens = boundedRawValue.trim().split(/\s+/);
  const ids = [];
  let invalidCount = 0;
  for (const token of tokens) {
    const parsed = validRfcMessageId(token);
    if (parsed) ids.push(parsed);
    else invalidCount += 1;
  }
  const omittedCount = Math.max(0, ids.length - IMPORT_LIMITS.maxEmailMessageIdentifiers);
  const bounded = ids.slice(0, IMPORT_LIMITS.maxEmailMessageIdentifiers);
  const status = fieldTruncated || invalidCount > 0 || omittedCount > 0 ? "partial" : "unverified";
  return {
    value: bounded,
    status,
    ...(fieldTruncated ? { reason: "message_identifier_field_over_limit" }
      : invalidCount ? { reason: "invalid_message_identifiers_omitted" } : {}),
    ...(invalidCount ? { invalidCount } : {}),
    ...(fieldTruncated ? { truncated: true } : {}),
    provenance: locatorSource(context, locator, extraction),
    observedCount: ids.length,
    omittedCount,
  };
}

function forwardedMessageIdentifiers(context, bodyLines) {
  const isForwardBoundary = (line) => /^(?:begin\s+forwarded\s+message|[-_]{2,}\s*forwarded\s+message\s*[-_]{2,}|[-_]{2,}\s*original\s+message\s*[-_]{2,})\s*:?[\s._-]*$/i.test(line);
  const allowedHeader = /^(?:from|date|sent|subject|to|cc|reply-to|message-id|in-reply-to|references)\s*:/i;
  const results = [];
  let omittedCount = 0;
  let invalidCount = 0;
  let fieldTruncated = false;
  for (let index = 0; index < bodyLines.length; index += 1) {
    if (!isForwardBoundary(bodyLines[index])) continue;
    const boundaryLine = index + 1;
    let cursor = index + 1;
    while (cursor < bodyLines.length && bodyLines[cursor] === "") cursor += 1;
    let sawHeader = false;
    let sawSenderOrSubject = false;
    let messageIdValues = [];
    let forwardedReferences = [];
    let linesRead = 0;
    for (; cursor < bodyLines.length && linesRead < 40; cursor += 1, linesRead += 1) {
      const line = bodyLines[cursor];
      if (line === "") break;
      if (!allowedHeader.test(line)) break;
      sawHeader = true;
      if (/^(?:from|subject)\s*:/i.test(line)) sawSenderOrSubject = true;
      const id = /^message-id\s*:\s*(.+)$/i.exec(line);
      if (id) messageIdValues.push({ raw: id[1].trim(), line: cursor + 1 });
      const refs = /^(?:in-reply-to|references)\s*:\s*(.+)$/i.exec(line);
      if (refs) forwardedReferences.push({ raw: refs[1].trim(), line: cursor + 1 });
    }
    if (!sawHeader || !sawSenderOrSubject) continue;
    for (const identified of messageIdValues) {
      const messageId = validRfcMessageId(identified.raw);
      if (!messageId) { invalidCount += 1; continue; }
      if (results.length >= IMPORT_LIMITS.maxEmailMessageIdentifiers) {
        omittedCount += 1;
        continue;
      }
      results.push({ messageId: fact(context, messageId,
        { field: "forwarded_original_message_id", bodyLine: identified.line, forwardedBlockLine: boundaryLine },
        "recognized_forwarded_header_block_message_id_unverified") });
    }
    for (const reference of forwardedReferences) {
      const list = messageIdListFact(context, reference.raw,
        { field: "forwarded_original_references", bodyLine: reference.line, forwardedBlockLine: boundaryLine },
        "recognized_forwarded_header_block_reference_ids_unverified");
      invalidCount += list.invalidCount ?? 0;
      fieldTruncated ||= list.truncated === true;
      for (const id of list.value) {
        if (results.length >= IMPORT_LIMITS.maxEmailMessageIdentifiers) {
          omittedCount += 1;
          continue;
        }
        results.push({ messageId: fact(context, id,
          { field: "forwarded_original_reference_id", bodyLine: reference.line, forwardedBlockLine: boundaryLine },
          "recognized_forwarded_header_block_reference_id_unverified") });
      }
      omittedCount += list.omittedCount;
    }
    index = Math.max(index, cursor - 1);
  }
  return {
    value: results,
    status: invalidCount > 0 || fieldTruncated || omittedCount > 0 ? "partial" : results.length === 0 ? "unknown" : "unverified",
    ...(results.length === 0 ? { reason: invalidCount > 0 || fieldTruncated
      ? "forwarded_original_message_identifiers_present_but_unusable"
      : "forwarded_original_message_identifiers_not_found_in_recognized_header_block" } : {}),
    ...(invalidCount ? { invalidCount } : {}),
    ...(fieldTruncated ? { truncated: true } : {}),
    provenance: locatorSource(context, { field: "forwarded_header_block" }, "recognized_forwarded_header_block_unverified"),
    observedCount: results.length + omittedCount + invalidCount,
    omittedCount,
  };
}

function emailMessageIdentity(context, message, bodyLines) {
  const messageId = headerIdentifierFact(context, message, "message-id", message.messageId, "message_id");
  const replyHeaders = headerValues(message, "in-reply-to", message.inReplyTo);
  const inReplyTo = replyHeaders.length > 1
    ? { value: [], status: "unknown", reason: "multiple_in_reply_to_headers", provenance: locatorSource(context, { field: "in_reply_to", header: "in-reply-to", observedCount: replyHeaders.length }, "rfc822_header_message_identifiers") }
    : messageIdListFact(context, replyHeaders[0] ?? null, { field: "in_reply_to", header: "in-reply-to" }, "rfc822_header_message_identifiers_unverified");
  const referenceHeaders = headerValues(message, "references", message.references);
  const references = referenceHeaders.length > 1
    ? { value: [], status: "unknown", reason: "multiple_references_headers", provenance: locatorSource(context, { field: "references", header: "references", observedCount: referenceHeaders.length }, "rfc822_header_message_identifiers") }
    : messageIdListFact(context, referenceHeaders[0] ?? null, { field: "references", header: "references" }, "rfc822_header_message_identifiers_unverified");
  return {
    sourceTrust: "unverified",
    messageId,
    inReplyTo,
    references,
    forwardedOriginalMessageIdentifiers: forwardedMessageIdentifiers(context, bodyLines),
  };
}

function parseAmazonItemRows(context, lines) {
  const startPattern = /^(?:item(?:\s+(?:name|title))?|product(?:\s+(?:name|title))?)\s*[:：]\s*(.*)$/i;
  const fieldPatterns = {
    quantity: /^(?:quantity|qty)\s*[:：]\s*(.*)$/i,
    lineTotal: /^(?:line\s+total|item\s+total|item\s+subtotal)\s*[:：]\s*([A-Z]{3})\s+(.+)$/i,
    asin: /^asin\s*[:：]\s*(.*)$/i,
    deliveredOn: /^(?:delivered\s+on|delivery\s+date)\s*[:：]\s*(.*)$/i,
    returnBy: /^(?:return\s+by|return\s+deadline)\s*[:：]\s*(.*)$/i,
    seller: /^(?:seller|sold\s+by)\s*[:：]\s*(.*)$/i,
    fulfillmentMethod: /^(?:fulfillment(?:\s+method)?|fulfilled\s+by)\s*[:：]\s*(.*)$/i,
    condition: /^(?:item\s+)?condition\s*[:：]\s*(.*)$/i,
  };
  const starts = [];
  for (const [index, line] of lines.entries()) {
    const match = startPattern.exec(line);
    if (match) starts.push({ index, name: match[1] });
  }
  const rows = [];
  for (const [ordinal, start] of starts.entries()) {
    const blockLines = [];
    let end = starts[ordinal + 1]?.index ?? lines.length;
    for (let index = start.index + 1; index < end; index += 1) {
      const line = lines[index];
      if (!line) { end = index; break; }
      if (Object.values(fieldPatterns).some((pattern) => pattern.test(line))) blockLines.push({ text: line, line: index + 1 });
      else break;
    }
    const rowSource = { field: "item", template: "amazon-order-confirmation-v1", itemOrdinal: ordinal + 1, line: start.index + 1 };
    const itemFact = (field, value, sourceLine, extraction = "amazon_email_item_label") =>
      fact(context, value, { ...rowSource, field, line: sourceLine }, extraction);
    const unknown = (field, reason, sourceLine = start.index + 1) => fact(context, null,
      { ...rowSource, field, line: sourceLine }, "amazon_email_item_label_v1", reason);
    const itemName = start.name
      ? itemFact("item_name", cleanText(start.name, 512), start.index + 1)
      : unknown("item_name", "explicit_item_name_missing");

    const fieldMatches = (pattern) => blockLines.flatMap(({ text, line }) => {
      const match = pattern.exec(text);
      return match ? [{ values: match.slice(1), line }] : [];
    });
    const oneField = (pattern, missingReason, multipleReason) => {
      const matches = fieldMatches(pattern);
      return matches.length === 1 ? matches[0]
        : { values: [], line: start.index + 1, reason: matches.length ? multipleReason : missingReason };
    };
    const quantityMatch = oneField(fieldPatterns.quantity, "explicit_item_quantity_not_found", "multiple_item_quantity_fields");
    const rawQuantity = quantityMatch.values[0] ?? "";
    const quantityNumber = /^[1-9]\d{0,2}$/.test(rawQuantity) ? Number(rawQuantity) : null;
    const quantity = quantityNumber !== null && quantityMatch.values.length
      ? itemFact("quantity", quantityNumber, quantityMatch.line)
      : unknown("quantity", quantityMatch.reason ?? "item_quantity_invalid", quantityMatch.line);

    const totalMatch = oneField(fieldPatterns.lineTotal, "explicit_item_line_total_not_found", "multiple_item_line_totals");
    const totalCurrency = totalMatch.values[0]?.toUpperCase() ?? null;
    const lineAmount = totalMatch.values.length === 2 ? decimalToMinor(totalMatch.values[1], totalCurrency)
      : { value: null, reason: totalMatch.reason ?? "item_line_total_invalid" };
    const lineTotal = lineAmount.value && lineAmount.value.minor >= 0
      ? itemFact("line_total", lineAmount.value, totalMatch.line)
      : unknown("line_total", lineAmount.reason ?? "item_line_total_negative", totalMatch.line);

    const labeledText = (pattern, field, missingReason) => {
      const matched = oneField(pattern, missingReason, `multiple_item_${field}_fields`);
      if (matched.values.length !== 1) return unknown(field, matched.reason, matched.line);
      const value = cleanText(matched.values[0], 256);
      return value ? itemFact(field, value, matched.line) : unknown(field, `${field}_empty`, matched.line);
    };
    const seller = labeledText(fieldPatterns.seller, "seller", "item_seller_not_supplied_by_supported_email");
    const fulfillmentMethod = labeledText(fieldPatterns.fulfillmentMethod, "fulfillment_method", "item_fulfillment_method_not_supplied_by_supported_email");
    const condition = labeledText(fieldPatterns.condition, "condition", "item_condition_not_supplied_by_supported_email");
    const asinMatch = oneField(fieldPatterns.asin, "asin_not_supplied_by_supported_email", "multiple_item_asin_fields");
    const rawAsin = asinMatch.values[0]?.trim().toUpperCase() ?? "";
    const asin = /^[A-Z0-9]{10}$/.test(rawAsin)
      ? itemFact("asin", rawAsin, asinMatch.line, "amazon_email_explicit_item_asin")
      : unknown("asin", asinMatch.reason ?? "item_asin_invalid", asinMatch.line);

    const itemDate = (field, pattern, missingReason) => {
      const matched = oneField(pattern, missingReason, `multiple_item_${field}_fields`);
      if (matched.values.length !== 1) return unknown(field, matched.reason, matched.line);
      const raw = matched.values[0];
      const parsed = dateOnly(raw, emailDateFormat(raw));
      return parsed ? itemFact(field, parsed, matched.line)
        : unknown(field, `${field}_invalid_or_unsupported`, matched.line);
    };
    rows.push({
      ordinal: ordinal + 1,
      itemName,
      seller,
      fulfillmentMethod,
      condition,
      asin,
      quantity,
      lineTotal,
      deliveredOn: itemDate("delivered_on", fieldPatterns.deliveredOn, "item_specific_delivered_date_not_found"),
      returnBy: itemDate("return_by", fieldPatterns.returnBy, "item_specific_return_by_date_not_found"),
      returnEligibility: unknown("return_eligibility", "merchant_item_eligibility_not_established_by_email"),
      eligibleReturnMethods: unknown("eligible_return_methods", "merchant_return_method_not_established_by_email"),
    });
  }
  return rows;
}

function normalizedAmazonProductTitle(value) {
  return cleanText(value, 512)?.toLocaleLowerCase("en-US")
    .replace(/[®™©]/g, "").replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ") ?? "";
}

function amazonProductLinkFacts(context, html) {
  if (typeof html !== "string" || html.length > 1_000_000) return [];
  const safeHtml = html
    .replace(/<!--[^]*?-->/g, " ")
    .replace(/<\s*(script|style|template|iframe|object|svg|noscript)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, " ");
  const results = [];
  for (const [ordinal, match] of [...safeHtml.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)].entries()) {
    const hrefMatch = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(match[1]);
    const rawHref = (hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? "").replace(/&amp;/gi, "&").trim();
    let url;
    // An email link has no dependable base URL. Require a fully qualified
    // Amazon URL instead of assuming that a relative href points to Amazon.
    try { url = new URL(rawHref); } catch { continue; }
    if (url.protocol !== "https:" || !new Set(["amazon.com", "www.amazon.com", "smile.amazon.com"]).has(url.hostname.toLowerCase()) ||
        url.username || url.password || url.port) continue;
    let path;
    try { path = decodeURIComponent(url.pathname); } catch { continue; }
    const asinMatch = /\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?:\/|$)/i.exec(path);
    if (!asinMatch) continue;
    const title = htmlToText(match[2]).replace(/\s+/g, " ").trim();
    const titleKey = normalizedAmazonProductTitle(title);
    if (titleKey.length < 4 || /^(?:view|see|track|manage|cancel|return|review)\s+(?:your\s+)?(?:order|purchase|item|package|delivery|return)\b/i.test(titleKey)) continue;
    results.push({
      titleKey,
      asin: fact(context, asinMatch[1].toUpperCase(),
        { field: "asin", htmlAnchorOrdinal: ordinal + 1 }, "amazon_html_product_link_path"),
    });
  }
  return results;
}

function amazonOrderCandidate(context, subject, body, bodyLines, html = "") {
  // These body/subject strings are only template clues. MIME sender and other
  // headers are deliberately excluded: neither a Gmail message ID nor a From
  // value authenticates Amazon or proves that an order exists.
  const visibleText = `${subject}\n${body}`;
  const hasAmazonMarker = /\bamazon\.com\b/i.test(visibleText);
  const hasOrderConfirmation = /\b(?:order\s+confirmation|confirmation\s+of\s+your\s+order|thanks\s+for\s+your\s+order)\b/i.test(visibleText);
  if (!hasAmazonMarker || !hasOrderConfirmation) return null;

  const reference = uniqueMatch(body, /\border\s*(?:number|no\.?|id|#)\s*[:#]?\s*(\d{3}-\d{7}-\d{7})\b/gi);
  const date = uniqueMatch(body, new RegExp(String.raw`\b(?:order\s+date|ordered\s+on|order\s+placed\s+on)\s*[:：]?\s*(${EMAIL_DATE_SOURCE})\b`, "gi"));
  const total = uniqueMatch(body, /\border\s+total\s*[:：]?\s*([A-Z]{3})\s+(-?(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d+)?)/gi);
  const itemRows = parseAmazonItemRows(context, bodyLines);
  const linkedProducts = amazonProductLinkFacts(context, html);
  for (const row of itemRows) {
    const titleKey = normalizedAmazonProductTitle(row.itemName.value);
    if (!titleKey) continue;
    const linked = [...new Set(linkedProducts.filter((item) => item.titleKey === titleKey).map((item) => item.asin.value))];
    if (linked.length === 0) continue;
    const current = row.asin.value;
    if (linked.length === 1 && (current === null || current === linked[0])) {
      if (current === null) row.asin = linkedProducts.find((item) => item.titleKey === titleKey).asin;
      continue;
    }
    row.asin = fact(context, null,
      { field: "asin", itemOrdinal: row.ordinal, htmlCandidateCount: linked.length },
      "amazon_html_product_link_conflict", "conflicting_item_asin_evidence");
  }
  // Explicit negative purchase language distinguishes a quoted support
  // example from a sparse real confirmation. Keep the latter in review so a
  // missing reference or total cannot silently hide a genuine order.
  const noPurchaseClaim = /\b(?:no\s+(?:amazon\s+)?(?:purchase|order)\s+(?:was\s+)?(?:made|placed)|not\s+(?:an?\s+)?(?:amazon\s+)?(?:purchase|order)|does\s+not\s+refer\s+to\s+(?:an?\s+)?(?:purchase|order))\b/i.test(visibleText);
  if (reference.values.length === 0 && date.values.length === 0 && total.values.length === 0 && itemRows.length === 0 && noPurchaseClaim) return null;
  const unknownField = (field, reason) => fact(context, null,
    { field, template: "amazon-order-confirmation-v1" }, "amazon_email_body_pattern_v1", reason);
  // Postal parsers can join or reflow body text. Match the already normalized
  // line list so only an explicit, complete masked payment line is accepted.
  const paymentPattern = /^\s*(?:payment\s+method|payment\s+card|charged\s+to)\s*[:：]\s*(american\s+express|amex|mastercard|visa|discover|diners\s+club|jcb)\s*(?:ending\s+(?:in|with)|ends?\s+(?:in|with)|(?:•{4}|\*{4}))\s*(\d{4})\s*$/i;
  const paymentReferences = bodyLines.flatMap((line) => {
    const match = paymentPattern.exec(line);
    return match ? [match] : [];
  });
  const paymentBrand = paymentReferences.length === 1
    ? ({ "american express": "American Express", amex: "American Express", mastercard: "Mastercard", visa: "Visa", discover: "Discover", "diners club": "Diners Club", jcb: "JCB" })[paymentReferences[0][1].toLowerCase().replace(/\s+/g, " ")]
    : null;
  const paymentReference = paymentReferences.length === 1 && paymentBrand
    ? fact(context, `${paymentBrand} •••• ${paymentReferences[0][2]}`,
      { field: "payment_reference", template: "amazon-order-confirmation-v1" }, "amazon_email_explicit_masked_payment_reference")
    : unknownField("payment_reference", paymentReferences.length > 1
      ? "multiple_masked_payment_references" : "explicit_masked_payment_method_not_found");
  const orderReference = reference.value
    ? fact(context, reference.value, { field: "order_reference", template: "amazon-order-confirmation-v1" }, "amazon_email_body_order_label")
    : unknownField("order_reference", reference.ambiguous ? "multiple_order_references" : "explicit_order_reference_not_found");
  let orderDateValue = null;
  let dateReason = date.ambiguous ? "multiple_order_dates" : "explicit_order_date_not_found";
  if (date.value) {
    const raw = date.value;
    orderDateValue = dateOnly(raw, emailDateFormat(raw));
    dateReason = orderDateValue ? null : "order_date_invalid";
  }
  const orderDate = orderDateValue
    ? fact(context, orderDateValue, { field: "order_date", template: "amazon-order-confirmation-v1" }, "amazon_email_body_order_date_label")
    : unknownField("order_date", dateReason);
  const amount = total.value && !total.ambiguous
    ? decimalToMinor(total.values[1], total.values[0].toUpperCase())
    : { value: null, reason: total.ambiguous ? "multiple_order_totals" : "explicit_currency_order_total_not_found" };
  const orderTotal = amount.value
    ? fact(context, amount.value, { field: "order_total", template: "amazon-order-confirmation-v1" }, "amazon_email_body_order_total_label")
    : unknownField("order_total", amount.reason);
  const unknown = (field, reason) => fact(context, null, { field, template: "amazon-order-confirmation-v1" }, "amazon_adapter_v1_unknown", reason);
  const items = itemRows.length
    ? fact(context, itemRows, { field: "item_rows", template: "amazon-order-confirmation-v1", observedCount: itemRows.length }, "amazon_explicit_item_blocks")
    : unknown("items", "supported_item_rows_not_found");
  return {
    kind: "amazon_order_confirmation_candidate",
    adapterVersion: AMAZON_ORDER_ADAPTER_VERSION,
    state: "owner_review_required",
    sourceTrust: "unverified",
    coverageStatus: "unknown",
    merchantMarker: fact(context, "Amazon.com", { field: "merchant_marker", template: "amazon-order-confirmation-v1" }, "amazon_body_or_subject_text_not_authentication"),
    orderReference,
    orderDate,
    orderTotal,
    paymentReference,
    items,
    itemsCoverage: unknown("items_coverage", "email_message_does_not_prove_complete_order_item_inventory"),
    deliveryStatus: unknown("delivery_status", "not_inferred_from_order_confirmation"),
    returnDeadline: unknown("return_deadline", "never_inferred_from_email_template"),
    eligibleReturnMethods: unknown("eligible_return_methods", "merchant_eligibility_not_established_by_email"),
  };
}

const AMAZON_EVENT_ADAPTER_VERSION = "1.0.6";
const MERCHANT_OMITTED_EVENT_PATTERNS = Object.freeze({
  cancellation: ORDER_CANCELLATION_PATTERN,
  delivery_exception: /\b(?:delivery\s+exception|delivery\s+attempt(?:ed)?|unable\s+to\s+deliver|could\s+not\s+be\s+delivered|recipient\s+unavailable|carrier\s+exception)\b/i,
  delivery: /\b(?:delivered\s+on|delivery\s+confirmed|was\s+delivered|has\s+been\s+delivered|package\s+delivered|left\s+(?:at|with)\s+(?:your|the)|handed\s+to\s+(?:resident|customer))\b/i,
  shipment: /\b(?:shipped|on\s+its\s+way|on\s+the\s+way|out\s+for\s+delivery)\b/i,
  return: /\b(?:return\s+(?:started|requested|authorized|authorization|label|received|shipped)|item\s+returned|we\s+received\s+your\s+return)\b/i,
  refund: /\b(?:refund\s+(?:issued|processed|completed|sent|credited)|refunded\s+to|credit\s+issued|your\s+refund)\b/i,
});

/**
 * Extract a deliberately narrow, unverified observation from an authorized
 * Gmail message. This never proves that Amazon sent the message and never
 * changes a purchase, return, refund, deadline, Wallet, or merchant state.
 */
function amazonEventCandidate(context, subject, body, bodyLines, html = "") {
  const visibleText = `${subject}\n${body}`;
  const hasAmazonMarker = /\bamazon\.com\b/i.test(visibleText);

  const signals = [
    ["order_confirmation", /\b(?:order\s+confirmation|confirmation\s+of\s+your\s+order|thanks\s+for\s+your\s+order|order\s+confirmed)\b/i],
    ["cancellation", ORDER_CANCELLATION_PATTERN],
    ["delivery_exception", /\b(?:delivery\s+exception|delivery\s+attempt(?:ed)?|unable\s+to\s+deliver|could\s+not\s+be\s+delivered|recipient\s+unavailable|carrier\s+exception)\b/i],
    ["delivery", /\b(?:delivered\s+on|delivery\s+confirmed|was\s+delivered|has\s+been\s+delivered|package\s+delivered|left\s+(?:at|with)\s+(?:your|the)|handed\s+to\s+(?:resident|customer))\b/i],
    ["shipment", /\b(?:shipped|on\s+its\s+way|on\s+the\s+way|out\s+for\s+delivery|tracking\s+(?:number|#|id))\b/i],
    ["return", /\b(?:return\s+(?:started|requested|authorized|authorization|label|received|shipped)|item\s+returned|we\s+received\s+your\s+return)\b/i],
    ["refund", /\b(?:refund\s+(?:issued|processed|completed|sent|credited)|refunded\s+to|credit\s+issued|your\s+refund)\b/i],
  ];
  const eventTypesIn = (text) => signals.filter(([, pattern]) => pattern.test(text)).map(([type]) => type);
  const rawMatchedTypes = eventTypesIn(visibleText);
  // Tracking IDs are often included in a delivery-exception notice. Their
  // generic shipment signal must not make that specific event ambiguous.
  const matchedTypes = rawMatchedTypes.includes("delivery_exception")
    ? rawMatchedTypes.filter((type) => type !== "shipment")
    : rawMatchedTypes;
  if (matchedTypes.length === 0) return null;
  // A single message can include its original order confirmation plus a later
  // lifecycle update. Preserve every match, but classify the more specific
  // lifecycle event independently instead of letting the subject override it.
  const lifecycleTypes = matchedTypes.filter((type) => type !== "order_confirmation");
  const classifiedTypes = lifecycleTypes.length ? lifecycleTypes : matchedTypes;

  const referenceMatches = [...visibleText.matchAll(/(\d{3}-\d{7}-\d{7})/g)].map((match) => match[1]);
  const uniqueReferences = [...new Set(referenceMatches)];
  // Some authorized mailbox lifecycle notices omit the merchant name. They
  // are useful only when one explicit Amazon-format order reference and one
  // unambiguous lifecycle type are present; repository matching later still
  // requires the owner's exact Amazon-account mapping. Never broaden generic
  // order confirmation detection on this path.
  if (!hasAmazonMarker && (lifecycleTypes.length !== 1 || uniqueReferences.length !== 1 ||
      !MERCHANT_OMITTED_EVENT_PATTERNS[lifecycleTypes[0]]?.test(visibleText))) return null;
  const noPurchaseClaim = /\b(?:no\s+(?:amazon\s+)?(?:purchase|order)\s+(?:was\s+)?(?:made|placed)|not\s+(?:an?\s+)?(?:amazon\s+)?(?:purchase|order)|does\s+not\s+refer\s+to\s+(?:an?\s+)?(?:purchase|order))\b/i.test(visibleText);
  if (classifiedTypes.length === 1 && classifiedTypes[0] === "order_confirmation" && uniqueReferences.length === 0 &&
      !/^\s*item(?:\s+name)?\s*[:：]/im.test(body) && !/\b(?:order\s+date|ordered\s+on|order\s+total)\b/i.test(body) && noPurchaseClaim) return null;
  const reference = uniqueReferences.length === 1
    ? { value: uniqueReferences[0], ambiguous: false }
    : { value: null, ambiguous: uniqueReferences.length > 1 };
  const eventType = classifiedTypes.length === 1 ? classifiedTypes[0] : null;
  const unknown = (field, reason, locator = { field, template: "amazon-message-event-v1" }) =>
    fact(context, null, locator, "amazon_email_event_pattern_v1", reason);
  const value = (field, fieldValue, extraction, locator = { field, template: "amazon-message-event-v1" }) =>
    fact(context, fieldValue, locator, extraction);
  const orderReference = reference.value
    ? value("order_reference", reference.value, "amazon_email_order_reference")
    : unknown("order_reference", reference.ambiguous ? "multiple_order_references" : "explicit_order_reference_not_found");
  const asinLabels = bodyLines.flatMap((line, index) => {
    return [...line.matchAll(/\basin\s*[:：]\s*([^\s;,]+)/gi)]
      .map((match) => ({ raw: match[1], line: index + 1 }));
  });
  const lifecycleAsinLine = eventType === "delivery"
    ? /\b(?:delivered\s+on|delivery\s+date)\b.*\basin\s*[:：]/i
    : eventType === "return"
      ? /\b(?:return\s+(?:authorization(?:\s+date)?|authorized\s+on|approved\s+on|started\s+on|requested\s+on|received\s+on|shipped\s+on|(?:completion\s+)?deadline|by))\b.*\basin\s*[:：]/i
      : null;
  const explicitlyEventBoundAsins = lifecycleAsinLine
    ? asinLabels.filter(({ line }) => lifecycleAsinLine.test(bodyLines[line - 1] ?? ""))
    : [];
  const hasOrderItemContext = matchedTypes.includes("order_confirmation") || bodyLines.some((line) =>
    /^\s*(?:item(?:\s+name)?|product(?:\s+name)?|qty|quantity|line\s+total|item\s+subtotal)\s*[:：]/i.test(line));
  // An ASIN somewhere in a multi-item order email does not identify which of
  // its lifecycle dates belongs to that item. Require same-line event binding
  // when the message also contains an order or item listing; a lifecycle-only
  // message with one explicit ASIN remains a useful unverified candidate.
  const eventBoundAsins = explicitlyEventBoundAsins.length > 0
    ? explicitlyEventBoundAsins
    : hasOrderItemContext ? [] : asinLabels;
  const itemNameMatches = bodyLines.flatMap((line) => {
    const match = /^\s*(?:item(?:\s+(?:name|title))?|product(?:\s+(?:name|title))?)\s*[:：]\s*(.+?)\s*$/i.exec(line);
    const name = match ? cleanText(match[1], 512) : null;
    return name ? [name] : [];
  });
  const linkedProducts = eventType === "delivery" || eventType === "return" ? amazonProductLinkFacts(context, html) : [];
  const linkedForExactItemName = itemNameMatches.length === 1
    ? linkedProducts.filter((item) => item.titleKey === normalizedAmazonProductTitle(itemNameMatches[0]))
    : [];
  const normalizedAsins = eventBoundAsins.map(({ raw }) => raw.trim().toUpperCase());
  const distinctAsins = [...new Set(normalizedAsins)];
  const linkedAsins = [...new Set(linkedForExactItemName.map((item) => item.asin.value))];
  const invalidAsin = normalizedAsins.some((asin) => !/^[A-Z0-9]{10}$/.test(asin));
  const bodyLinkConflict = distinctAsins.length === 1 && linkedAsins.length > 0 &&
    (linkedAsins.length !== 1 || linkedAsins[0] !== distinctAsins[0]);
  const linkedConflict = linkedAsins.length > 1;
  const htmlItemReference = eventBoundAsins.length === 0 && itemNameMatches.length === 1 && linkedAsins.length === 1
    ? linkedForExactItemName.find((item) => item.asin.value === linkedAsins[0])?.asin ?? null
    : null;
  const selectedEventAsin = eventBoundAsins.length > 0 && !bodyLinkConflict ? distinctAsins[0] : htmlItemReference?.value ?? null;
  const eventItemReference = selectedEventAsin === null || invalidAsin || distinctAsins.length > 1 || bodyLinkConflict || linkedConflict
    ? {
      kind: "asin",
      value: null,
      status: "unknown",
      reason: bodyLinkConflict || linkedConflict ? "conflicting_item_asin_evidence"
        : eventBoundAsins.length === 0 ? itemNameMatches.length > 1 ? "multiple_explicit_item_names"
          : asinLabels.length === 0 ? "explicit_item_asin_not_found" : "event_asin_not_explicitly_associated"
        : invalidAsin ? "explicit_item_asin_invalid" : "multiple_item_asins",
      provenance: locatorSource(context,
        { field: "item_reference_asin", template: "amazon-message-event-v1", observedCount: eventBoundAsins.length || linkedForExactItemName.length || asinLabels.length },
        bodyLinkConflict || linkedConflict ? "amazon_html_product_link_conflict" : "amazon_email_explicit_event_item_asin"),
    }
    : {
      kind: "asin",
      value: selectedEventAsin,
      status: "unverified",
      provenance: htmlItemReference
        ? htmlItemReference.provenance
        : locatorSource(context, { field: "item_reference_asin", template: "amazon-message-event-v1", bodyLine: eventBoundAsins[0].line, observedCount: eventBoundAsins.length }, "amazon_email_explicit_event_item_asin"),
    };
  const labeledReturnDate = (field, pattern, extraction) => {
    if (!classifiedTypes.includes("return")) return unknown(field, "not_a_return_event", { field, template: "amazon-return-date-v1" });
    const matches = [...visibleText.matchAll(pattern)];
    if (matches.length !== 1) {
      return unknown(field, matches.length > 1 ? `multiple_${field}_labels` : `explicit_${field}_label_not_found`,
        { field, template: "amazon-return-date-v1", observedCount: matches.length });
    }
    const raw = matches[0][1];
    const parsed = dateOnly(raw, emailDateFormat(raw));
    return parsed
      ? value(field, parsed, extraction, { field, template: "amazon-return-date-v1" })
      : unknown(field, `${field}_invalid`, { field, template: "amazon-return-date-v1" });
  };
  const returnAuthorizedOn = labeledReturnDate("return_authorized_on",
    new RegExp(String.raw`\b(?:return\s+authorization(?:\s+date)?|return\s+authorized\s+on|return\s+approved\s+on)\s*[:：]?\s*(${EMAIL_DATE_SOURCE})\b`, "gi"),
    "amazon_email_explicit_return_authorization_date");
  const returnCompletionDeadline = labeledReturnDate("return_completion_deadline",
    new RegExp(String.raw`\b(?:return\s+(?:completion\s+)?deadline|return\s+by|deadline\s+to\s+return|return\s+must\s+be\s+completed\s+by|must\s+return\s+by|items?\s+must\s+be\s+returned\s+by)\s*[:：]?\s*(${EMAIL_DATE_SOURCE})\b`, "gi"),
    "amazon_email_explicit_return_completion_deadline");

  const dateLabelsByType = {
    order_confirmation: new RegExp(String.raw`\b(?:order\s+date|ordered\s+on)\s*[:：]?\s*(${EMAIL_DATE_SOURCE})\b`, "gi"),
    shipment: new RegExp(String.raw`\b(?:shipped\s+on|shipment\s+date)\s*[:：]?\s*(${EMAIL_DATE_SOURCE})\b`, "gi"),
    delivery: new RegExp(String.raw`\b(?:delivered\s+on|delivery\s+date)\s*[:：]?\s*(${EMAIL_DATE_SOURCE})\b`, "gi"),
    delivery_exception: new RegExp(String.raw`\b(?:delivery\s+exception(?:\s+date)?|delivery\s+attempt(?:\s+date)?|exception\s+recorded\s+on)\s*[:：]?\s*(${EMAIL_DATE_SOURCE})\b`, "gi"),
    cancellation: new RegExp(String.raw`\b(?:cancell?ed\s+on|cancell?ation\s+date)\s*[:：]?\s*(${EMAIL_DATE_SOURCE})\b`, "gi"),
    return: new RegExp(String.raw`\breturn\s+(?:started|requested|received|shipped)\s+on\s*[:：]?\s*(${EMAIL_DATE_SOURCE})\b`, "gi"),
    refund: new RegExp(String.raw`\b(?:refund\s+(?:issued|processed|date)(?:\s+on)?|processed\s+on)\s*[:：]?\s*(${EMAIL_DATE_SOURCE})\b`, "gi"),
  };
  const eventDateLabel = eventType ? dateLabelsByType[eventType]
    : new RegExp(String.raw`\b(?:shipped\s+on|shipment\s+date|delivered\s+on|delivery\s+date|cancell?ed\s+on|cancell?ation\s+date|return\s+(?:started|requested|received|shipped)\s+on|refund\s+(?:issued|processed|date)|processed\s+on)\s*[:：]?\s*(${EMAIL_DATE_SOURCE})\b`, "gi");
  const dates = [...visibleText.matchAll(eventDateLabel)];
  let eventDate;
  if (dates.length !== 1) {
    eventDate = unknown("event_date", dates.length > 1 ? "multiple_event_dates" : "explicit_event_date_not_found");
  } else {
    const raw = dates[0][1];
    const parsedDate = dateOnly(raw, emailDateFormat(raw));
    eventDate = parsedDate
      ? value("event_date", parsedDate, "amazon_email_explicit_event_date", { field: "event_date", template: "amazon-message-event-v1" })
      : unknown("event_date", "event_date_invalid");
  }

  const refundAmountPattern = /\brefund(?:\s+amount)?\s*(?:of|was|is|:)?\s*([A-Z]{3})\s+(-?(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d+)?)/gi;
  const refundAmounts = [...visibleText.matchAll(refundAmountPattern)];
  let refundAmount;
  if (refundAmounts.length !== 1) {
    refundAmount = unknown("refund_amount", refundAmounts.length > 1 ? "multiple_refund_amounts" : "explicit_currency_refund_amount_not_found");
  } else {
    const money = decimalToMinor(refundAmounts[0][2], refundAmounts[0][1].toUpperCase());
    refundAmount = money.value && money.value.minor >= 0
      ? value("refund_amount", money.value, "amazon_email_explicit_refund_amount")
      : unknown("refund_amount", money.reason ?? "refund_amount_negative");
  }

  const trackingMatches = [...visibleText.matchAll(/\btracking\s+(?:number|#|id)\s*[:：#]?\s*([A-Z0-9-]{6,40})\b/gi)];
  const trackingIdentifier = trackingMatches.length === 1
    ? value("tracking_identifier", cleanText(trackingMatches[0][1], 40), "amazon_email_explicit_tracking_label")
    : unknown("tracking_identifier", trackingMatches.length > 1 ? "multiple_tracking_identifiers" : "explicit_tracking_identifier_not_found");
  const carrierMatches = [...visibleText.matchAll(/\bcarrier\s*[:：]\s*(USPS|UPS|FedEx|DHL|OnTrac|Amazon\s+Logistics)\b/gi)];
  const carrier = carrierMatches.length === 1
    ? value("carrier", cleanText(carrierMatches[0][1], 40), "amazon_email_explicit_carrier_label")
    : unknown("carrier", carrierMatches.length > 1 ? "multiple_carrier_labels" : "explicit_carrier_not_found");

  return {
    kind: "amazon_message_event_candidate",
    adapterVersion: AMAZON_EVENT_ADAPTER_VERSION,
    ...(!hasAmazonMarker ? { requiresExactOrderMatch: true } : {}),
    state: "owner_review_required",
    sourceTrust: "unverified",
    coverageStatus: "unknown",
    eventType: eventType
      ? value("event_type", eventType, "amazon_email_subject_body_pattern")
      : unknown("event_type", "multiple_event_types_in_one_message"),
    matchedEventTypes: matchedTypes,
    orderReference,
    ...(eventType === "delivery" || eventType === "return" ? { itemReference: eventItemReference } : {}),
    eventDate,
    returnAuthorizedOn,
    returnCompletionDeadline,
    refundAmount,
    carrier,
    trackingIdentifier,
    canonicalEffects: value("canonical_effects", false, "adapter_safety_contract"),
    returnEligibility: unknown("return_eligibility", "merchant_return_eligibility_not_established_by_email"),
    eligibleReturnMethods: unknown("eligible_return_methods", "merchant_return_methods_not_established_by_email"),
  };
}

const RETURN_RECEIPT_ADAPTER_VERSION = "1.0.0";

/**
 * Extract a narrow return drop-off receipt hint from an explicitly authorized
 * Gmail message. Text patterns are not sender authentication or carrier proof;
 * every value stays unverified and has no canonical state effect.
 */
function returnReceiptCandidate(context, subject, body) {
  const visibleText = `${subject}\n${body}`;
  const acceptancePatterns = [
    /\breturn\s+drop[- ]?off\s+(?:receipt|confirmation|confirmed)\b/gi,
    /\breturn\s+(?:package|parcel)\s+(?:was\s+)?dropped\s+off\b/gi,
    /\b(?:package|parcel)\s+(?:was\s+)?accepted\s+(?:at|by)\s+(?:the\s+)?(?:carrier|location|store|drop[- ]?off)\b/gi,
    /\b(?:we\s+)?accepted\s+your\s+return\b/gi,
    /\breturn\s+(?:package|parcel)\s+(?:was\s+)?accepted\b/gi,
  ];
  const acceptanceMatches = acceptancePatterns.flatMap((pattern) => [...body.matchAll(pattern)].map((match) => cleanText(match[0], 120)));
  const uniqueAcceptance = [...new Set(acceptanceMatches.filter(Boolean))];
  if (uniqueAcceptance.length === 0) return null;

  const unknown = (field, reason, locator = { field, template: "return-carrier-receipt-v1" }) =>
    fact(context, null, locator, "authorized_gmail_return_receipt_pattern_v1", reason);
  const value = (field, fieldValue, locator = { field, template: "return-carrier-receipt-v1" }) =>
    fact(context, fieldValue, locator, "authorized_gmail_explicit_return_receipt_label_v1");

  const labeledValue = (pattern, field, maxLength = 120) => {
    const matches = [...visibleText.matchAll(pattern)].map((match) => cleanText(match[1], maxLength)).filter(Boolean);
    const distinct = [...new Set(matches)];
    if (distinct.length !== 1) return unknown(field, distinct.length > 1 ? `multiple_${field}_labels` : `explicit_${field}_label_not_found`);
    return value(field, distinct[0]);
  };

  const trackingIdentifier = labeledValue(/\b(?:return\s+)?tracking\s+(?:number|#|id)\s*[:：#]?\s*([A-Z0-9-]{6,40})\b/gi, "tracking_identifier", 40);
  const carrier = labeledValue(/\bcarrier\s*[:：]\s*(USPS|UPS|FedEx|DHL|OnTrac|Amazon\s+Logistics)\b/gi, "carrier", 40);
  const receiptLocation = labeledValue(/\b(?:drop[- ]?off\s+location|receipt\s+location|location)\s*[:：]\s*([^\r\n]{2,120})/gi, "receipt_location", 120);

  // Accept timestamps only with a timezone offset. A local time without its
  // zone is not safe to normalize and the Gmail received time is not a receipt.
  const timestampMatches = [...visibleText.matchAll(/\b(?:receipt\s+timestamp|accepted\s+timestamp|drop[- ]?off\s+timestamp)\s*[:：]\s*(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2}))\b/gi)];
  const timestamps = [...new Set(timestampMatches.map((match) => match[1]))];
  let receiptTimestamp;
  if (timestamps.length !== 1) {
    receiptTimestamp = unknown("receipt_timestamp", timestamps.length > 1 ? "multiple_receipt_timestamps" : "explicit_timezone_qualified_receipt_timestamp_not_found");
  } else if (validInstant(timestamps[0])) {
    receiptTimestamp = value("receipt_timestamp", new Date(Date.parse(timestamps[0])).toISOString());
  } else {
    receiptTimestamp = unknown("receipt_timestamp", "receipt_timestamp_invalid");
  }

  const orderReferences = [...new Set([...visibleText.matchAll(/\b(\d{3}-\d{7}-\d{7})\b/g)].map((match) => match[1]))];
  const orderReference = orderReferences.length === 1
    ? value("order_reference", orderReferences[0])
    : unknown("order_reference", orderReferences.length > 1 ? "multiple_order_references" : "explicit_order_reference_not_found");

  return {
    kind: "carrier_return_receipt_candidate",
    adapterVersion: RETURN_RECEIPT_ADAPTER_VERSION,
    state: "owner_review_required",
    sourceTrust: "unverified",
    coverageStatus: "unknown",
    eventType: value("event_type", "drop_off_receipt"),
    acceptanceEvidence: uniqueAcceptance.length === 1
      ? value("acceptance_evidence", uniqueAcceptance[0])
      : unknown("acceptance_evidence", "multiple_acceptance_phrases"),
    receiptTimestamp,
    receiptLocation,
    trackingIdentifier,
    carrier,
    orderReference,
    acceptedStatus: value("accepted_status", "message_claims_return_package_acceptance"),
    returnPackageMatch: unknown("return_package_match", "automatic_package_matching_not_established"),
    canonicalEffects: value("canonical_effects", false),
  };
}

export async function parseEml(input, options = {}) {
  const context = inputContext(input, "rfc822-eml");
  let message;
  try {
    message = await PostalMime.parse(context.bytes);
  } catch {
    throw new ImportError("eml_parse_failed");
  }
  const plainText = typeof message.text === "string" ? message.text : "";
  const rawBody = plainText || htmlToText(typeof message.html === "string" ? message.html : "");
  const body = cleanText(rawBody, 100_000) ?? "";
  const bodyLines = emailBodyLines(rawBody);
  const subject = cleanText(message.subject ?? "", 512) ?? "";
  const classification = emailClassification(subject, body, Array.isArray(message.attachments) ? message.attachments : []);
  const extracted = extractEmailFacts(context, subject, body);
  const messageIdentity = emailMessageIdentity(context, message, bodyLines);
  const attachments = Array.isArray(message.attachments) ? message.attachments : [];
  const attachmentEvidence = fingerprintEmailAttachments(context, attachments);
  // Only a persisted, owner-authorized read-only mail worker can enable these
  // source-specific hints. Generic EML/file imports remain generic previews.
  const authorizedMailbox = [
    "owner-authorized-gmail-readonly",
    "owner-authorized-microsoft-graph-readonly",
  ].includes(options?.authorizedSource);
  const amazonCandidate = authorizedMailbox
    ? amazonOrderCandidate(context, subject, body, bodyLines, typeof message.html === "string" ? message.html : "")
    : null;
  const parsedAmazonEvent = authorizedMailbox
    ? amazonEventCandidate(context, subject, body, bodyLines, typeof message.html === "string" ? message.html : "")
    : null;
  const returnReceipt = authorizedMailbox
    ? returnReceiptCandidate(context, subject, bodyLines.join("\n"))
    : null;
  // A generic carrier receipt can mention that a package is travelling. Keep
  // a markerless delivery update from taking precedence over the more
  // specific acceptance receipt evidence from that same message.
  const amazonEvent = parsedAmazonEvent?.requiresExactOrderMatch && returnReceipt
    ? null
    : parsedAmazonEvent;
  context.envelope.observations.push({
    observationId: observationKey(context.source.sourceId, `email:${context.envelope.source.contentSha256}`),
    kind: "email_message",
    state: "unverified_preview",
    classification: fact(context, classification, { field: "message_classification" }, "rule_based_subject_body_label"),
    messageIdentity,
    orderId: extracted.orderIdFact,
    orderDate: extracted.orderDateFact,
    orderTotal: extracted.totalFact,
    ...(amazonCandidate ? { amazonOrderCandidate: amazonCandidate } : {}),
    ...(amazonEvent ? { amazonEventCandidate: amazonEvent } : {}),
    ...(returnReceipt ? { returnReceiptCandidate: returnReceipt } : {}),
    attachmentCount: fact(context, attachments.length, { field: "attachment_count" }, "mime_structure"),
    attachmentEvidence,
  });
  context.envelope.coverage.observedRecordCount = 1;
  context.envelope.warnings.push("rfc822_sender_and_message_headers_are_unverified_until_authorized_mailbox_evidence_is_checked");
  context.envelope.warnings.push("message_classification_is_a_review_hint_not_a_verified_merchant_or_financial_event");
  if (amazonCandidate) {
    context.envelope.warnings.push("amazon_order_candidate_is_owner_private_review_only_and_does_not_create_a_canonical_purchase_order");
    context.envelope.warnings.push("amazon_body_or_subject_marker_is_not_sender_authentication_or_source_coverage");
  }
  if (amazonEvent) {
    context.envelope.warnings.push("amazon_email_event_is_an_unverified_owner_private_observation_with_no_canonical_purchase_wallet_or_merchant_effect");
    context.envelope.warnings.push("amazon_event_source_coverage_and_sender_authentication_are_unknown");
  }
  if (returnReceipt) {
    context.envelope.warnings.push("carrier_return_receipt_is_an_unverified_message_hint_with_no_package_or_canonical_state_effect");
    context.envelope.warnings.push("carrier_sender_authentication_acceptance_and_source_coverage_are_unknown");
  }
  return context.envelope;
}

/** Convert an explicitly authorized mailbox Amazon hint into unverified purchase review rows.
 * The caller supplies an artifact ID only after the exact source message is encrypted and
 * a local malware scan passes. This function never promotes source facts or coverage.
 */
export function normalizeAmazonMailboxCandidate(preview, { sourceId, evidenceId, contentSha256, capturedAt, mailboxProvider = 'gmail' } = {}) {
  const mailbox = mailboxProvider === 'gmail'
    ? { parserId: 'amazon-gmail-review', sourceTrust: 'owner_authorized_gmail_message_unverified', linePrefix: 'gmail-line' }
    : mailboxProvider === 'outlook'
      ? { parserId: 'amazon-outlook-review', sourceTrust: 'owner_authorized_microsoft_graph_message_unverified', linePrefix: 'outlook-line' }
      : null;
  if (!mailbox) throw new ImportError('mailbox_provider_unsupported');
  if (!safeIdentifier(sourceId) || !safeIdentifier(evidenceId) || !/^[a-f0-9]{64}$/i.test(contentSha256 ?? '') || !validInstant(capturedAt)) {
    throw new ImportError('source_evidence_required');
  }
  const observations = preview?.observations;
  if (!Array.isArray(observations) || observations.length !== 1) throw new ImportError('mailbox_candidate_unavailable');
  const candidate = observations[0]?.amazonOrderCandidate;
  if (!candidate || candidate.kind !== 'amazon_order_confirmation_candidate' || candidate.state !== 'owner_review_required' ||
      !['1.1.0', '1.2.0', '1.2.1', '1.2.2', '1.2.3', '1.2.4', '1.2.5', '1.2.6'].includes(candidate.adapterVersion) || !['unverified', 'unknown'].includes(candidate.sourceTrust) ||
      candidate.coverageStatus !== 'unknown') throw new ImportError('mailbox_candidate_unsupported');

  const sourceHash = contentSha256.toLowerCase();
  const provenanceFor = (factValue, locatorFallback) => {
    const original = factValue?.provenance && typeof factValue.provenance === 'object' ? factValue.provenance : {};
    return {
      sourceId,
      evidenceId,
      capturedAt,
      contentSha256: sourceHash,
      locator: original.locator ?? locatorFallback,
      extraction: typeof original.extraction === 'string' ? original.extraction : `${mailboxProvider}_amazon_review_hint`,
    };
  };
  const rebind = (factValue, locatorFallback, missingReason) => {
    const value = factValue && Object.hasOwn(factValue, 'value') ? factValue.value : null;
    const status = ['unverified', 'unknown', 'stale', 'disputed'].includes(factValue?.status) ? factValue.status : 'unknown';
    const reason = value === null || status === 'unknown' || status === 'stale' || status === 'disputed'
      ? (typeof factValue?.reason === 'string' && factValue.reason ? factValue.reason : missingReason)
      : null;
    return { value: value ?? null, status: value === null && status === 'unverified' ? 'unknown' : status,
      ...(reason ? { reason } : {}), provenance: provenanceFor(factValue, locatorFallback) };
  };
  const unknown = (reason, locator) => ({ value: null, status: 'unknown', reason,
    provenance: { sourceId, evidenceId, capturedAt, contentSha256: sourceHash, locator, extraction: `${mailboxProvider}_amazon_review_unknown` } });
  const orderId = rebind(candidate.orderReference, { field: 'order_reference' }, 'explicit_order_reference_not_found');
  if (orderId.value !== null && !/^\d{3}-\d{7}-\d{7}$/.test(orderId.value)) throw new ImportError('mailbox_order_reference_invalid');
  const orderDate = rebind(candidate.orderDate, { field: 'order_date' }, 'explicit_order_date_not_found');
  const total = rebind(candidate.orderTotal, { field: 'order_total' }, 'explicit_currency_order_total_not_found');
  const totalValue = total.value && typeof total.value === 'object' ? total.value : null;
  const itemRows = candidate.items?.value === null && candidate.items?.status === 'unknown'
    ? [] : candidate.items?.value;
  if (!Array.isArray(itemRows) || itemRows.length > 10_000) throw new ImportError('mailbox_item_rows_unavailable');

  let unitRecords = 0;
  const items = [];
  for (const [rowIndex, row] of itemRows.entries()) {
    const name = rebind(row?.itemName, { field: 'item_name', itemOrdinal: row?.ordinal }, 'explicit_item_name_missing');
    if (name.value === null || typeof name.value !== 'string') throw new ImportError('mailbox_item_name_required');
    const quantity = rebind(row?.quantity, { field: 'quantity', itemOrdinal: row?.ordinal }, 'explicit_item_quantity_not_found');
    const quantityValue = Number.isSafeInteger(quantity.value) && quantity.value > 0 && quantity.value <= 999 ? quantity.value : null;
    const lineTotal = rebind(row?.lineTotal, { field: 'line_total', itemOrdinal: row?.ordinal }, 'explicit_item_line_total_not_found');
    const lineAmount = lineTotal.value && typeof lineTotal.value === 'object' &&
      Number.isSafeInteger(lineTotal.value.minor) && lineTotal.value.minor >= 0 && CURRENCY_CODES.has(lineTotal.value.currency)
      ? lineTotal.value : null;
    const unitCount = quantityValue ?? 1;
    unitRecords += unitCount;
    if (unitRecords > 50_000) throw new ImportError('purchase_unit_limit_exceeded', 413);
    for (let unitIndex = 0; unitIndex < unitCount; unitIndex += 1) {
      const share = lineAmount && quantityValue !== null
        ? Math.floor(lineAmount.minor / quantityValue) + (unitIndex < (lineAmount.minor % quantityValue) ? 1 : 0)
        : null;
      const unitLocator = { itemOrdinal: row.ordinal, unitOrdinal: unitIndex + 1 };
      const sourceLineOrdinal = Number.isSafeInteger(row?.ordinal) && row.ordinal > 0 ? row.ordinal : rowIndex + 1;
      const sourceLineId = `${mailbox.linePrefix}:${sourceHash.slice(0, 24)}:${sourceLineOrdinal}`;
      const amountMinor = share === null
        ? unknown(quantityValue === null ? 'per_unit_amount_unavailable_quantity_unknown' : 'item_amount_unavailable', { ...unitLocator, field: 'amount_minor' })
        : { value: share, status: 'unverified', provenance: provenanceFor(lineTotal, { ...unitLocator, field: 'line_total' }) };
      items.push({ payload: {
        sourceLineId: { value: sourceLineId, status: 'unverified', provenance: provenanceFor(name, { ...unitLocator, field: 'source_line_id' }) },
        sourceLineOrdinal: { value: sourceLineOrdinal, status: 'unverified', provenance: provenanceFor(name, { ...unitLocator, field: 'source_line_ordinal' }) },
        itemName: name,
        seller: rebind(row?.seller, { ...unitLocator, field: 'seller' }, 'item_seller_not_supplied_by_supported_email'),
        fulfillmentMethod: rebind(row?.fulfillmentMethod, { ...unitLocator, field: 'fulfillment_method' }, 'item_fulfillment_method_not_supplied_by_supported_email'),
        condition: rebind(row?.condition, { ...unitLocator, field: 'condition' }, 'item_condition_not_supplied_by_supported_email'),
        variant: rebind(row?.variant, { ...unitLocator, field: 'variant' }, 'variant_not_supplied_by_supported_email'),
        sku: rebind(row?.sku, { ...unitLocator, field: 'sku' }, 'sku_not_supplied_by_supported_email'),
        asin: rebind(row?.asin, { ...unitLocator, field: 'asin' }, 'asin_not_supplied_by_supported_email'),
        seller: rebind(row?.seller, { ...unitLocator, field: 'seller' }, 'seller_not_supplied_by_supported_email'),
        amountMinor,
        lineTotal: rebind(lineTotal, { ...unitLocator, field: 'line_total' }, 'explicit_item_line_total_not_found'),
        currency: lineAmount
          ? { value: lineAmount.currency, status: 'unverified', provenance: provenanceFor(lineTotal, { ...unitLocator, field: 'currency' }) }
          : unknown('item_currency_unavailable', { ...unitLocator, field: 'currency' }),
        sourceQuantity: quantityValue === null
          ? unknown('explicit_item_quantity_not_found_or_ambiguous', { ...unitLocator, field: 'quantity' })
          : { value: quantityValue, status: 'unverified', provenance: provenanceFor(quantity, { ...unitLocator, field: 'quantity' }) },
        unitOrdinal: quantityValue === null
          ? unknown('unit_count_unknown_line_observation_only', { ...unitLocator, field: 'unit_ordinal' })
          : { value: unitIndex + 1, status: 'unverified', provenance: provenanceFor(quantity, { ...unitLocator, field: 'unit_ordinal' }) },
        deliveryDate: rebind(row?.deliveredOn, { ...unitLocator, field: 'delivered_on' }, 'item_specific_delivered_date_not_found'),
        returnDeadline: rebind(row?.returnBy, { ...unitLocator, field: 'return_by' }, 'item_specific_return_by_date_not_found'),
        returnEligibility: rebind(row?.returnEligibility, { ...unitLocator, field: 'return_eligibility' }, 'merchant_item_eligibility_not_established_by_email'),
        eligibleReturnMethods: rebind(row?.eligibleReturnMethods, { ...unitLocator, field: 'eligible_return_methods' }, 'merchant_return_method_not_established_by_email'),
        dropOffEligibility: unknown('merchant_drop_off_eligibility_not_established_by_email', { ...unitLocator, field: 'drop_off_eligibility' }),
      } });
    }
  }

  const orderPayload = {
    sourceOrderId: orderId,
    merchantOrderId: rebind(orderId, { field: 'merchant_order_id' }, 'explicit_order_reference_not_found'),
    orderDate,
    orderTotalMinor: totalValue
      ? { value: totalValue.minor, status: 'unverified', provenance: provenanceFor(total, { field: 'order_total_minor' }) }
      : unknown('explicit_currency_order_total_not_found', { field: 'order_total_minor' }),
    currency: totalValue
      ? { value: totalValue.currency, status: 'unverified', provenance: provenanceFor(total, { field: 'order_currency' }) }
      : unknown('explicit_currency_order_total_not_found', { field: 'order_currency' }),
    merchant: rebind(candidate.merchantMarker, { field: 'merchant_marker' }, 'merchant_identity_not_authenticated'),
    purchaser: unknown('mailbox_owner_does_not_establish_who_placed_the_order', { field: 'purchaser' }),
    seller: unknown('supported_order_email_does_not_establish_order_seller', { field: 'seller' }),
    paymentReference: rebind(candidate.paymentReference, { field: 'payment_reference' }, 'explicit_masked_payment_method_not_found'),
    carrierTrackingReference: unknown('carrier_tracking_reference_is_a_separate_lifecycle_fact', { field: 'carrier_tracking_reference' }),
    retailerAccount: unknown(`${mailboxProvider}_source_identity_is_not_verified_as_a_retailer_account`, { field: 'retailer_account' }),
    sourceCoverage: unknown(`${mailboxProvider}_message_does_not_prove_complete_order_inventory`, { field: 'source_coverage' }),
    evidence: { evidenceId, contentSha256: sourceHash, capturedAt, sourceAccountId: sourceId },
  };
  const normalizedObservations = {
    parserId: mailbox.parserId, parserVersion: candidate.adapterVersion,
    source: { sourceId, evidenceId, contentSha256: sourceHash, capturedAt, trust: mailbox.sourceTrust },
    coverage: { status: 'unknown', reason: 'One message does not establish complete mailbox or order item inventory.' },
    classification: 'amazon_order_confirmation_candidate',
    originalPreviewSourceHash: preview.source?.contentSha256 ?? sourceHash,
    observedOrderRows: 1,
    observedItemRows: itemRows.length,
    persistedUnitObservations: items.length,
  };
  return {
    normalizedObservations,
    orders: [{ payload: orderPayload, items }],
    counts: { orders: 1, itemRows: itemRows.length, units: items.length, coverage: 'unknown' },
  };
}

export function normalizeAmazonGmailCandidate(preview, options = {}) {
  return normalizeAmazonMailboxCandidate(preview, { ...options, mailboxProvider: 'gmail' });
}

export function normalizeAmazonMicrosoftGraphCandidate(preview, options = {}) {
  return normalizeAmazonMailboxCandidate(preview, { ...options, mailboxProvider: 'outlook' });
}

function parsePdfRows(lines, context, settings) {
  const dateFormat = settings.dateFormat ?? null;
  const currency = typeof settings.currency === "string" ? settings.currency.toUpperCase() : null;
  const records = [];
  let skipped = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const line = cleanText(lines[index], 1200);
    if (!line) continue;
    const match = /^(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})\s+(.+?)\s+(-?(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d+)?)$/.exec(line);
    if (!match) continue;
    const detectedDateFormat = /^\d{4}-/.test(match[1]) ? "ISO_DATE" : dateFormat;
    if (!DATE_FORMATS.has(detectedDateFormat)) {
      skipped += 1;
      continue;
    }
    const date = dateOnly(match[1], detectedDateFormat);
    const amount = decimalToMinor(match[3], currency);
    const row = index + 1;
    const locator = { page: Math.floor(index / 100) + 1, textRow: row };
    const identity = `pdf:${context.envelope.source.contentSha256}:row:${row}`;
    addTransaction(context, {
      locator,
      postedOn: date ? fact(context, date, locator, `pdf_text_${detectedDateFormat.toLowerCase()}`)
        : fact(context, null, locator, "pdf_date_invalid"),
      amount: amount.value ? fact(context, amount.value, { ...locator, setting: "currency", currency }, "pdf_text_amount_with_owner_currency_mapping")
        : fact(context, null, { ...locator, setting: "currency", currency }, "pdf_text_amount_with_owner_currency_mapping", amount.reason),
      description: fact(context, cleanText(match[2]), locator, "pdf_text_row"),
      direction: amount.value ? fact(context, amount.value.minor < 0 ? "debit" : amount.value.minor > 0 ? "credit" : "zero", locator, "signed_pdf_text_amount")
        : fact(context, null, locator, amount.reason),
      transactionType: fact(context, null, locator, "pdf_statement_text_does_not_establish_transaction_semantics"),
    }, identity);
  }
  if (skipped > 0) context.envelope.warnings.push(`pdf_rows_skipped_without_explicit_date_format:${skipped}`);
}

function issuerPdfPageLines(grouped, pageWidth) {
  const rows = [...grouped.entries()].sort((left, right) => right[0] - left[0])
    .map(([y, items]) => ({ y, items: items.sort((left, right) => left.x - right.x) }));
  const gapThreshold = Math.max(48, pageWidth * 0.1);
  const gaps = rows.flatMap((row) => row.items.slice(1).flatMap((item, index) => {
    const previous = row.items[index];
    const gap = item.x - previous.x;
    return gap > gapThreshold ? [{ y: row.y, leftStart: previous.x, rightStart: item.x }] : [];
  }));
  const starts = new Map();
  for (const gap of gaps) {
    const bin = Math.round(gap.rightStart / 18);
    const group = starts.get(bin) ?? [];
    group.push(gap);
    starts.set(bin, group);
  }
  const column = [...starts.values()].sort((left, right) => right.length - left.length)[0];
  if (!column || new Set(column.map((item) => item.y)).size < 2) {
    return rows.map((row) => row.items.map((item) => item.text).join(" ").trim());
  }
  const splitX = column.map((item) => (item.leftStart + item.rightStart) / 2)
    .sort((left, right) => left - right)[Math.floor(column.length / 2)];
  const fullWidthMargin = Math.max(20, pageWidth * 0.035);
  const body = [];
  const output = [];
  const flushColumns = () => {
    if (body.length === 0) return;
    const left = [];
    const right = [];
    for (const row of body) {
      const leftText = row.items.filter((item) => item.x <= splitX)
        .map((item) => item.text).join(" ").trim();
      const rightText = row.items.filter((item) => item.x > splitX)
        .map((item) => item.text).join(" ").trim();
      if (leftText) left.push(leftText);
      if (rightText) right.push(rightText);
    }
    output.push(...left);
    if (left.length && right.length) output.push("");
    output.push(...right);
    body.length = 0;
  };
  for (const row of rows) {
    const minX = Math.min(...row.items.map((item) => item.x));
    const maxX = Math.max(...row.items.map((item) => item.x + Math.max(0, item.width ?? 0)));
    const hasColumnGap = row.items.slice(1).some((item, index) =>
      item.x - row.items[index].x > gapThreshold);
    if (!hasColumnGap && minX < splitX - fullWidthMargin && maxX > splitX + fullWidthMargin) {
      flushColumns();
      output.push(row.items.map((item) => item.text).join(" ").trim());
      continue;
    }
    body.push(row);
  }
  flushColumns();
  return output;
}

async function extractPdfLines(context, { issuerLayout = false } = {}) {
  const prefix = context.bytes.subarray(0, 1024).toString("latin1");
  if (!prefix.includes("%PDF-")) throw new ImportError("pdf_signature_missing");
  let task;
  try {
    task = getDocument({
      data: new Uint8Array(context.bytes),
      isEvalSupported: false,
      enableXfa: false,
      useSystemFonts: false,
      useWorkerFetch: false,
      disableAutoFetch: true,
      disableFontFace: true,
      stopAtErrors: true,
      verbosity: 0,
    });
    const document = await task.promise;
    if (document.numPages > IMPORT_LIMITS.maxPdfPages) throw new ImportError("pdf_page_limit_exceeded", 413);
    const lines = [];
    let characters = 0;
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent({ includeMarkedContent: false });
      const grouped = new Map();
      for (const item of content.items) {
        if (!item || typeof item.str !== "string") continue;
        characters += item.str.length;
        if (characters > IMPORT_LIMITS.maxPdfCharacters) throw new ImportError("pdf_text_limit_exceeded", 413);
        const y = Math.round(item.transform?.[5] ?? 0);
        const x = item.transform?.[4] ?? 0;
        const line = grouped.get(y) ?? [];
        line.push({ x, width: Number.isFinite(item.width) ? item.width : 0, text: item.str });
        grouped.set(y, line);
      }
      if (issuerLayout) {
        if (pageNumber > 1) lines.push("");
        lines.push(...issuerPdfPageLines(grouped, page.view[2] - page.view[0]));
      } else {
        for (const [, items] of [...grouped.entries()].sort((left, right) => right[0] - left[0])) {
          lines.push(items.sort((left, right) => left.x - right.x).map((item) => item.text).join(" ").trim());
        }
      }
      page.cleanup();
    }
    await task.destroy();
    return lines;
  } catch (error) {
    try { await task?.destroy(); } catch { /* cleanup only */ }
    if (error instanceof ImportError) throw error;
    throw new ImportError("pdf_text_extraction_failed");
  }
}

/** Extract bounded, text-based PDF content for other allowlisted local import pipelines. */
export async function extractPublicPdfText(input) {
  const bytes = inputBytes(input);
  return (await extractPdfLines({ bytes }, { issuerLayout: true })).join("\n");
}

export async function parsePdfStatement(input) {
  const context = inputContext(input, "pdf-statement-text");
  const settings = input.mapping ?? {};
  if (settings.dateFormat != null && !DATE_FORMATS.has(settings.dateFormat)) throw new ImportError("pdf_date_format_not_supported");
  if (settings.currency != null && !/^[A-Z]{3}$/i.test(settings.currency)) throw new ImportError("pdf_currency_mapping_invalid");
  const lines = await extractPdfLines(context);
  parsePdfRows(lines, context, settings);
  if (context.envelope.observations.length === 0) {
    context.envelope.warnings.push(lines.length ? "pdf_layout_not_supported_owner_review_required" : "pdf_has_no_extractable_text_ocr_not_configured");
  }
  context.envelope.warnings.push("pdf_text_parser_supports_only_explicit_rows_and_does_not_verify_statement_completeness");
  return finishStatement(context);
}

/** Screen extractable PDF text for private credentials before any source artifact is retained. */
export async function inspectReturnLabelPdfContent(bytes) {
  const pdfBytes = inputBytes(bytes);
  const lines = await extractPdfLines({ bytes: pdfBytes });
  const text = lines.join('\n');
  return { readableText: text.trim().length > 0, containsSensitiveContent: Boolean(sensitiveEmailContent(text)) };
}

function classifyFormat(bytes, selectedFormat) {
  if (selectedFormat && ["eml", "csv", "ofx", "qfx", "pdf"].includes(selectedFormat)) return selectedFormat;
  const prefix = bytes.subarray(0, 1024).toString("latin1");
  if (prefix.includes("%PDF-")) return "pdf";
  if (/\bOFXHEADER\s*:/i.test(prefix) || /<\s*OFX\b/i.test(prefix)) return "ofx";
  if (/^(?:From|Date|To|Subject|MIME-Version):/im.test(prefix)) return "eml";
  return "unknown";
}

export async function previewImport(input) {
  const bytes = inputBytes(input?.bytes);
  const selected = classifyFormat(bytes, input?.format);
  if (selected === "eml") return parseEml(input);
  if (selected === "csv") return parseCsvStatement(input);
  if (selected === "ofx" || selected === "qfx") return parseOfxStatement(input);
  if (selected === "pdf") return parsePdfStatement(input);
  const context = inputContext({ ...input, bytes }, "unknown-format");
  context.envelope.status = "review_required";
  context.envelope.warnings.push("unsupported_or_unrecognized_format_original_must_be_preserved_by_authorized_import_service");
  context.envelope.observations.push({
    observationId: observationKey(context.source.sourceId, `unknown:${context.envelope.source.contentSha256}`),
    kind: "unknown_input",
    state: "review_required",
    classification: fact(context, "unknown", { field: "classification" }, "no_safe_parser_match"),
  });
  return context.envelope;
}

