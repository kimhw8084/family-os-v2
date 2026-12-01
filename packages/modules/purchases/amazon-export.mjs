import { createHash } from 'node:crypto';
import yauzl from 'yauzl';
import { parse as parseCsv } from 'csv-parse/sync';

export const AMAZON_EXPORT_LIMITS = Object.freeze({
  maxArchiveBytes: 25 * 1024 * 1024,
  maxEntries: 2_000,
  maxExpandedBytes: 64 * 1024 * 1024,
  maxStructuredMemberBytes: 16 * 1024 * 1024,
  maxRows: 50_000,
  maxUnits: 50_000,
  maxDepth: 96,
  maxNodes: 500_000,
});

const ORDER_ID = /^\d{3}-\d{7}-\d{7}$/;
const CURRENCIES = new Set('AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP CNY COP CRC CUC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HRK HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SLL SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND VUV WST XAF XCD XCG XDR XOF XPF YER ZAR ZMW ZWG ZWL'.split(' '));
const ZERO_DECIMAL = new Set('BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF'.split(' '));
const THREE_DECIMAL = new Set('BHD IQD JOD KWD LYD OMR TND'.split(' '));

const ORDER_ID_KEYS = new Set(['amazonorderid', 'orderid', 'orderidentifier', 'ordernumber', 'orderreference']);
const ITEM_LIST_KEYS = new Set(['items', 'orderitems', 'orderlines', 'orderlineitems', 'products', 'lineitems']);
const ITEM_NAME_KEYS = new Set(['itemname', 'productname', 'producttitle', 'title', 'itemtitle', 'description']);
const QUANTITY_KEYS = new Set(['quantity', 'itemquantity', 'orderedquantity']);
const CURRENCY_KEYS = new Set(['currency', 'currencycode', 'ordercurrency', 'itemcurrency']);
const LINE_TOTAL_KEYS = new Set(['itemtotal', 'linetotal', 'itemamount', 'extendedprice', 'totalitemprice']);
const UNIT_PRICE_KEYS = new Set(['unitprice', 'priceperunit']);
const ITEM_ID_KEYS = new Set(['asin', 'sku', 'orderitemid', 'lineitemid', 'itemid']);
const ORDER_DATE_KEYS = new Set(['orderdate', 'dateordered', 'orderedon', 'orderplaceddate']);
const DELIVERED_DATE_KEYS = new Set(['deliveredon', 'delivereddate', 'deliverydate']);
const RETURN_DATE_KEYS = new Set(['returnby', 'returndeadline', 'returnbydate']);
const MERCHANT_TOTAL_KEYS = new Set(['ordertotal', 'orderamount', 'grandtotal', 'totalorderamount', 'totalowed']);

export class AmazonExportError extends Error {
  constructor(code, status = 422) {
    super(code);
    this.name = 'AmazonExportError';
    this.code = code;
    this.status = status;
  }
}

function normalizedKey(key) {
  return String(key).normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function safeText(value, maximum = 512) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const cleaned = String(value).normalize('NFKC')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ').trim();
  return cleaned ? cleaned.slice(0, maximum) : null;
}

function decimalMinor(raw, currency) {
  if (!CURRENCIES.has(currency ?? '')) return null;
  const value = safeText(raw, 64);
  if (!value) return null;
  const scale = ZERO_DECIMAL.has(currency) ? 0 : THREE_DECIMAL.has(currency) ? 3 : 2;
  const match = /^(-?)(0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)(?:\.(\d+))?$/.exec(value);
  if (!match || (match[3] ?? '').length > scale) return null;
  const major = BigInt(match[2].replaceAll(',', ''));
  const factor = 10n ** BigInt(scale);
  const fraction = BigInt(((match[3] ?? '') + '0'.repeat(scale)).slice(0, scale) || '0');
  const signed = (major * factor + fraction) * (match[1] ? -1n : 1n);
  return signed <= BigInt(Number.MAX_SAFE_INTEGER) && signed >= BigInt(Number.MIN_SAFE_INTEGER) ? Number(signed) : null;
}

function dateOnly(value) {
  const raw = safeText(value, 128);
  if (!raw) return null;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw :
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})$/.test(raw) ? raw.slice(0, 10) : null;
  if (!date) return null;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === date ? date : null;
}

function sourceFact(value, status, source, locator, reason = null, extraction = 'amazon_owner_archive_field') {
  return {
    value: value ?? null,
    status,
    ...(reason ? { reason } : {}),
    provenance: {
      sourceId: 'owner-amazon-export',
      evidenceId: source.evidenceId,
      contentSha256: source.contentSha256,
      capturedAt: source.capturedAt,
      locator,
      extraction,
    },
  };
}

function unknown(source, locator, reason) {
  return sourceFact(null, 'unknown', source, locator, reason);
}

function readProperty(record, keys) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
  for (const [key, value] of Object.entries(record)) {
    if (keys.has(normalizedKey(key))) return { key, value };
  }
  return null;
}

function unwrapScalar(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const found = readProperty(value, new Set(['value', 'amount', 'code', 'text', 'name', 'date']));
    return found ? unwrapScalar(found.value) : null;
  }
  return value;
}

function recordOrderId(record) {
  const field = readProperty(record, ORDER_ID_KEYS);
  const value = safeText(unwrapScalar(field?.value), 64);
  return value && ORDER_ID.test(value) ? { value, field: field.key } : null;
}

function choose(record, keys) {
  const field = readProperty(record, keys);
  return field ? { key: field.key, value: unwrapScalar(field.value) } : null;
}

function amountFrom(record, quantity) {
  const currencyField = choose(record, CURRENCY_KEYS);
  const currency = typeof currencyField?.value === 'string' && CURRENCIES.has(currencyField.value.trim().toUpperCase())
    ? currencyField.value.trim().toUpperCase() : null;
  const totalField = choose(record, LINE_TOTAL_KEYS);
  if (totalField && currency) {
    const minor = decimalMinor(totalField.value, currency);
    if (minor !== null && minor >= 0) return { minor, currency, field: totalField.key, kind: 'line_total' };
  }
  const unitField = choose(record, UNIT_PRICE_KEYS);
  if (unitField && currency && Number.isSafeInteger(quantity) && quantity > 0) {
    const unitMinor = decimalMinor(unitField.value, currency);
    if (unitMinor !== null && unitMinor >= 0 && Number.isSafeInteger(unitMinor * quantity)) {
      return { minor: unitMinor * quantity, currency, field: unitField.key, kind: 'unit_price_times_quantity' };
    }
  }
  return null;
}

function itemFrom(record, source, locator, fallbackName = null) {
  const nameField = choose(record, ITEM_NAME_KEYS);
  const itemName = safeText(nameField?.value, 512) ?? fallbackName;
  const quantityField = choose(record, QUANTITY_KEYS);
  const quantityValue = unwrapScalar(quantityField?.value);
  const quantity = typeof quantityValue === 'number' ? quantityValue : typeof quantityValue === 'string' && /^\d{1,3}$/.test(quantityValue) ? Number(quantityValue) : null;
  const validQuantity = Number.isSafeInteger(quantity) && quantity > 0 && quantity <= 999 ? quantity : null;
  const amount = amountFrom(record, validQuantity);
  const currencyField = choose(record, CURRENCY_KEYS);
  const itemCurrency = typeof currencyField?.value === 'string' && CURRENCIES.has(currencyField.value.trim().toUpperCase())
    ? currencyField.value.trim().toUpperCase() : null;
  const itemKey = choose(record, ITEM_ID_KEYS);
  const itemIdentity = safeText(itemKey?.value, 128);
  const deliveryField = choose(record, DELIVERED_DATE_KEYS);
  const deadlineField = choose(record, RETURN_DATE_KEYS);
  const delivered = dateOnly(deliveryField?.value);
  const deadline = dateOnly(deadlineField?.value);
  const units = validQuantity ?? 1;
  const items = [];
  for (let unitIndex = 0; unitIndex < units; unitIndex += 1) {
    const unitLocator = { ...locator, unitOrdinal: unitIndex + 1, itemIdentity: itemIdentity ?? null };
    items.push({ payload: {
      itemName: itemName
        ? sourceFact(itemName, 'unverified', source, { ...unitLocator, field: nameField?.key ?? 'item_name' })
        : unknown(source, { ...unitLocator, field: 'item_name' }, 'item_name_not_supplied_in_archive'),
      amountMinor: amount && validQuantity !== null
        ? sourceFact(Math.floor(amount.minor / validQuantity) + (unitIndex < amount.minor % validQuantity ? 1 : 0), 'unverified', source, { ...unitLocator, field: amount.field }, null, amount.kind)
        : unknown(source, { ...unitLocator, field: 'amount_minor' }, validQuantity === null ? 'item_quantity_not_supplied_for_per_unit_amount' : 'currency_or_item_amount_not_supplied'),
      currency: itemCurrency
        ? sourceFact(itemCurrency, 'unverified', source, { ...unitLocator, field: currencyField.key })
        : unknown(source, { ...unitLocator, field: 'currency' }, 'currency_not_supplied'),
      sourceQuantity: validQuantity !== null
        ? sourceFact(validQuantity, 'unverified', source, { ...locator, field: quantityField?.key ?? 'quantity' })
        : unknown(source, { ...locator, field: 'quantity' }, 'explicit_positive_quantity_not_supplied'),
      unitOrdinal: validQuantity !== null
        ? sourceFact(unitIndex + 1, 'unverified', source, { ...unitLocator, field: 'quantity' })
        : unknown(source, { ...unitLocator, field: 'unit_ordinal' }, 'unit_count_unknown_line_observation_only'),
      deliveryDate: delivered
        ? sourceFact(delivered, 'unverified', source, { ...unitLocator, field: deliveryField.key })
        : unknown(source, { ...unitLocator, field: 'delivery_date' }, 'item_delivery_date_not_supplied'),
      returnDeadline: deadline
        ? sourceFact(deadline, 'unverified', source, { ...unitLocator, field: deadlineField.key })
        : unknown(source, { ...unitLocator, field: 'return_deadline' }, 'item_return_deadline_not_supplied'),
      returnEligibility: unknown(source, { ...unitLocator, field: 'return_eligibility' }, 'export_does_not_establish_current_item_return_eligibility'),
      eligibleReturnMethods: unknown(source, { ...unitLocator, field: 'eligible_return_methods' }, 'export_does_not_establish_current_authorized_return_methods'),
      dropOffEligibility: unknown(source, { ...unitLocator, field: 'drop_off_eligibility' }, 'export_does_not_establish_drop_off_acceptance'),
    } });
  }
  return items;
}

function oneArchiveValue(records, keys, parseValue) {
  const values = new Map();
  let invalid = false;
  let field = null;
  for (const record of records) {
    const candidate = choose(record, keys);
    if (!candidate) continue;
    field ??= candidate.key;
    const value = parseValue(candidate.value, record);
    if (value === null || value === undefined) invalid = true;
    else values.set(JSON.stringify(value), value);
  }
  if (invalid || values.size > 1) return { value: null, field, conflict: true };
  return { value: values.size === 1 ? values.values().next().value : null, field, conflict: false };
}

function orderRow(orderId, orderRecords, itemRecords, source, locator) {
  const orderDate = oneArchiveValue(orderRecords, ORDER_DATE_KEYS, (value) => dateOnly(value));
  const currency = oneArchiveValue(orderRecords, CURRENCY_KEYS, (value) => {
    const normalized = typeof value === 'string' ? value.trim().toUpperCase() : '';
    return CURRENCIES.has(normalized) ? normalized : null;
  });
  const total = oneArchiveValue(orderRecords, MERCHANT_TOTAL_KEYS, (value, record) => {
    const currencyValue = choose(record, CURRENCY_KEYS)?.value;
    const currencyCode = typeof currencyValue === 'string' ? currencyValue.trim().toUpperCase() : '';
    if (!CURRENCIES.has(currencyCode)) return null;
    const minor = decimalMinor(value, currencyCode);
    return Number.isSafeInteger(minor) && minor >= 0 ? { minor, currency: currencyCode } : null;
  });
  const website = oneArchiveValue(orderRecords, new Set(['website', 'marketplacewebsite', 'amazondomain']), (value) => {
    const raw = safeText(value, 255);
    if (!raw) return null;
    try {
      const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
      return /^(?:www\.)?amazon\.[a-z.]+$/i.test(url.hostname) && !url.username && !url.password && !url.port && url.pathname === '/'
        ? url.hostname.toLowerCase().replace(/^www\./, '') : null;
    } catch { return null; }
  });
  const orderLocator = { ...locator, observedOrderRecordCount: orderRecords.length };
  const merchant = website.value ?? 'Amazon (owner-selected export)';
  const payload = {
    sourceOrderId: sourceFact(orderId, 'unverified', source, { ...orderLocator, field: recordOrderId(orderRecords[0])?.field ?? 'order_id' }),
    orderDate: orderDate.value
      ? sourceFact(orderDate.value, 'unverified', source, { ...orderLocator, field: orderDate.field ?? 'order_date' })
      : unknown(source, { ...orderLocator, field: 'order_date' }, orderDate.conflict ? 'conflicting_or_invalid_order_dates_in_archive' : 'explicit_order_date_not_supplied'),
    orderTotalMinor: total.value
      ? sourceFact(total.value.minor, 'unverified', source, { ...orderLocator, field: total.field ?? 'order_total' }, null, 'amazon_order_total_decimal_to_minor_units')
      : unknown(source, { ...orderLocator, field: 'order_total_minor' }, total.conflict ? 'conflicting_or_invalid_order_totals_in_archive' : 'explicit_order_total_or_currency_not_supplied'),
    currency: currency.value
      ? sourceFact(currency.value, 'unverified', source, { ...orderLocator, field: currency.field ?? 'currency' })
      : unknown(source, { ...orderLocator, field: 'currency' }, currency.conflict ? 'conflicting_or_invalid_order_currencies_in_archive' : 'order_currency_not_supplied'),
    merchant: website.conflict
      ? unknown(source, { ...orderLocator, field: 'website' }, 'conflicting_or_invalid_marketplace_domains_in_archive')
      : sourceFact(merchant, 'unverified', source, { ...orderLocator, field: website.field ?? 'selected_export_source' }, null, 'owner_selected_amazon_export_not_cryptographically_authenticated'),
    sourceCoverage: unknown(source, { ...locator, field: 'source_coverage' }, 'archive_does_not_prove_household_expected_order_inventory'),
    evidence: { evidenceId: source.evidenceId, contentSha256: source.contentSha256, capturedAt: source.capturedAt, sourceAccountId: null },
  };
  const items = itemRecords.length
    ? itemRecords.flatMap((item, index) => itemFrom(item.record, source, { ...item.locator, orderId, rowOrdinal: index + 1 }))
    : [itemFrom({}, source, { ...locator, orderId, rowOrdinal: 1 })[0]];
  return { payload, items };
}

function rowsFromCsv(bytes, memberPath) {
  let rows;
  try {
    rows = parseCsv(bytes, { bom: true, columns: false, skip_empty_lines: true, max_record_size: 64 * 1024, relax_column_count: false, relax_quotes: false, trim: false });
  } catch {
    throw new AmazonExportError('amazon_export_csv_invalid');
  }
  if (!rows.length || rows.length - 1 > AMAZON_EXPORT_LIMITS.maxRows) throw new AmazonExportError('amazon_export_rows_invalid');
  const headers = rows[0].map((value) => safeText(value, 256) ?? '');
  if (headers.length < 2 || headers.length > 128 || headers.some((key) => !key) || new Set(headers).size !== headers.length) throw new AmazonExportError('amazon_export_headers_invalid');
  const indexes = new Map(headers.map((header, index) => [normalizedKey(header), index]));
  const headerFor = (keys) => headers.find((header) => keys.has(normalizedKey(header))) ?? null;
  const orderHeader = headerFor(ORDER_ID_KEYS);
  const nameHeader = headerFor(ITEM_NAME_KEYS);
  if (!orderHeader || !nameHeader) throw new AmazonExportError('amazon_export_schema_unsupported');
  const indexFor = (header) => header === null ? null : indexes.get(normalizedKey(header));
  const get = (row, header) => header === null ? null : row[indexFor(header)];
  const records = [];
  for (const [rowIndex, row] of rows.slice(1).entries()) {
    if (row.length !== headers.length) throw new AmazonExportError('amazon_export_csv_column_count_mismatch');
    const orderId = safeText(get(row, orderHeader), 64);
    if (!orderId || !ORDER_ID.test(orderId)) continue;
    const record = {};
    for (const header of headers) record[header] = row[indexFor(header)];
    records.push({ orderId, record, locator: { memberPath, row: rowIndex + 2 } });
  }
  return records;
}

function rowsFromJson(buffer, memberPath) {
  let json;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    json = JSON.parse(text);
  } catch {
    throw new AmazonExportError('amazon_export_json_invalid');
  }
  const records = [];
  let nodeCount = 0;
  const stack = [{ value: json, path: '$', depth: 0 }];
  while (stack.length) {
    const current = stack.pop();
    nodeCount += 1;
    if (nodeCount > AMAZON_EXPORT_LIMITS.maxNodes || current.depth > AMAZON_EXPORT_LIMITS.maxDepth) throw new AmazonExportError('amazon_export_json_structure_limit', 413);
    const value = current.value;
    if (Array.isArray(value)) {
      if (value.length + nodeCount + stack.length > AMAZON_EXPORT_LIMITS.maxNodes) throw new AmazonExportError('amazon_export_json_structure_limit', 413);
      for (let index = value.length - 1; index >= 0; index -= 1) stack.push({ value: value[index], path: `${current.path}[${index}]`, depth: current.depth + 1 });
      continue;
    }
    if (!value || typeof value !== 'object') continue;
    const identity = recordOrderId(value);
    if (identity) {
      const itemList = readProperty(value, ITEM_LIST_KEYS);
      if (itemList && Array.isArray(itemList.value)) {
        if (itemList.value.length > AMAZON_EXPORT_LIMITS.maxRows) throw new AmazonExportError('amazon_export_rows_invalid', 413);
        records.push({ orderId: identity.value, record: value, items: itemList.value, locator: { memberPath, jsonPath: current.path } });
        continue;
      }
      if (choose(value, ITEM_NAME_KEYS)) {
        records.push({ orderId: identity.value, record: value, items: null, locator: { memberPath, jsonPath: current.path } });
        continue;
      }
    }
    const entries = Object.entries(value);
    if (entries.length + nodeCount + stack.length > AMAZON_EXPORT_LIMITS.maxNodes) throw new AmazonExportError('amazon_export_json_structure_limit', 413);
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const [key, child] = entries[index];
      stack.push({ value: child, path: `${current.path}.${safeText(key, 80) ?? 'field'}`, depth: current.depth + 1 });
    }
  }
  return records;
}

function archiveMemberIsSafe(fileName) {
  return typeof fileName === 'string' && fileName.length > 0 && fileName.length <= 512 &&
    !fileName.includes('\\') && !fileName.includes('\0') && !fileName.startsWith('/') &&
    !/^[A-Za-z]:/.test(fileName) && !fileName.split('/').some((part) => part === '..' || part === '.');
}

async function readZipMember(zipFile, entry) {
  const stream = await zipFile.openReadStreamPromise(entry);
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of stream) {
      size += chunk.byteLength;
      if (size > AMAZON_EXPORT_LIMITS.maxStructuredMemberBytes) throw new AmazonExportError('amazon_export_member_too_large', 413);
      chunks.push(Buffer.from(chunk));
    }
    if (size !== entry.uncompressedSize) throw new AmazonExportError('amazon_export_member_size_mismatch');
    return Buffer.concat(chunks, size);
  } catch (error) {
    for (const chunk of chunks) chunk.fill(0);
    stream.destroy();
    throw error instanceof AmazonExportError ? error : new AmazonExportError('amazon_export_member_unreadable');
  }
}

async function structuredArchiveRows(input) {
  if (!(input instanceof Uint8Array) || input.byteLength < 22 || input.byteLength > AMAZON_EXPORT_LIMITS.maxArchiveBytes) throw new AmazonExportError('amazon_export_archive_size_invalid', input?.byteLength > AMAZON_EXPORT_LIMITS.maxArchiveBytes ? 413 : 422);
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (bytes.readUInt32LE(0) !== 0x04034b50 && bytes.readUInt32LE(0) !== 0x06054b50) throw new AmazonExportError('amazon_export_zip_signature_invalid');
  let zipFile;
  try {
    zipFile = await yauzl.fromBufferPromise(bytes, { validateEntrySizes: true, strictFileNames: true, decodeStrings: true });
  } catch {
    throw new AmazonExportError('amazon_export_zip_invalid');
  }
  const names = new Set();
  const rows = [];
  let entryCount = 0;
  let expandedBytes = 0;
  let recognizedFiles = 0;
  let ignoredFiles = 0;
  try {
    for await (const entry of zipFile.eachEntry()) {
      entryCount += 1;
      if (entryCount > AMAZON_EXPORT_LIMITS.maxEntries) throw new AmazonExportError('amazon_export_entry_limit_exceeded', 413);
      if (!archiveMemberIsSafe(entry.fileName)) throw new AmazonExportError('amazon_export_member_path_unsafe');
      const pathKey = entry.fileName.normalize('NFKC').toLowerCase();
      if (names.has(pathKey)) throw new AmazonExportError('amazon_export_duplicate_member_path');
      names.add(pathKey);
      if ((entry.generalPurposeBitFlag & 1) !== 0) throw new AmazonExportError('amazon_export_encrypted_member_unsupported');
      const mode = ((entry.externalFileAttributes ?? 0) >>> 16) & 0xffff;
      const fileType = mode & 0o170000;
      if (fileType === 0o120000 || (fileType !== 0 && fileType !== 0o100000 && !entry.fileName.endsWith('/'))) throw new AmazonExportError('amazon_export_member_type_unsupported');
      expandedBytes += entry.uncompressedSize;
      if (!Number.isSafeInteger(expandedBytes) || expandedBytes > AMAZON_EXPORT_LIMITS.maxExpandedBytes) throw new AmazonExportError('amazon_export_expanded_limit_exceeded', 413);
      if (entry.fileName.endsWith('/')) continue;
      const extension = entry.fileName.toLowerCase().split('.').at(-1);
      const lowerPath = entry.fileName.toLowerCase();
      const candidatePath = /(?:order|shopping|retail|purchas)/i.test(entry.fileName) && !/(?:return|refund|cancel|cart|subscription|replacement)/i.test(lowerPath);
      if (!candidatePath || !['json', 'csv'].includes(extension)) { ignoredFiles += 1; continue; }
      if (entry.uncompressedSize > AMAZON_EXPORT_LIMITS.maxStructuredMemberBytes) throw new AmazonExportError('amazon_export_member_too_large', 413);
      const memberBytes = await readZipMember(zipFile, entry);
      try {
        const memberRows = extension === 'json' ? rowsFromJson(memberBytes, entry.fileName) : rowsFromCsv(memberBytes, entry.fileName);
        rows.push(...memberRows);
        recognizedFiles += 1;
        if (rows.length > AMAZON_EXPORT_LIMITS.maxRows) throw new AmazonExportError('amazon_export_rows_invalid', 413);
      } finally { memberBytes.fill(0); }
    }
  } catch (error) {
    if (error instanceof AmazonExportError) throw error;
    throw new AmazonExportError('amazon_export_zip_invalid');
  } finally { zipFile.close(); }
  if (recognizedFiles === 0) throw new AmazonExportError('amazon_export_order_file_not_found');
  if (rows.length === 0) throw new AmazonExportError('amazon_export_orders_unrecognized');
  return { rows, entryCount, expandedBytes, recognizedFiles, ignoredFiles };
}

export async function normalizeAmazonOrderExportArchive(input, { source } = {}) {
  if (!(input instanceof Uint8Array)) throw new AmazonExportError('amazon_export_archive_bytes_required');
  if (!source || typeof source.evidenceId !== 'string' || typeof source.contentSha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(source.contentSha256) || typeof source.capturedAt !== 'string' || !Number.isFinite(Date.parse(source.capturedAt))) {
    throw new AmazonExportError('amazon_export_source_provenance_required');
  }
  const contentSha256 = createHash('sha256').update(input).digest('hex');
  if (contentSha256 !== source.contentSha256.toLowerCase()) throw new AmazonExportError('amazon_export_source_hash_mismatch');
  const { rows, entryCount, expandedBytes, recognizedFiles, ignoredFiles } = await structuredArchiveRows(input);
  const grouped = new Map();
  let unitCount = 0;
  for (const row of rows) {
    const existing = grouped.get(row.orderId) ?? { orderRecords: [], itemRows: [], rowLocators: [] };
    existing.orderRecords.push(row.record);
    existing.rowLocators.push(row.locator);
    if (row.items) {
      for (const [index, item] of row.items.entries()) existing.itemRows.push({ record: item, locator: { ...row.locator, rowOrdinal: index + 1 } });
    } else {
      existing.itemRows.push({ record: row.record, locator: row.locator });
    }
    grouped.set(row.orderId, existing);
  }
  const orders = [];
  const preview = [];
  let unknownFacts = 0;
  for (const [orderId, group] of grouped) {
    const normalized = orderRow(orderId, group.orderRecords, group.itemRows, { ...source, contentSha256 }, group.rowLocators[0]);
    unitCount += normalized.items.length;
    if (unitCount > AMAZON_EXPORT_LIMITS.maxUnits) throw new AmazonExportError('amazon_export_unit_limit_exceeded', 413);
    const order = normalized;
    unknownFacts += (JSON.stringify(order).match(/"status":"unknown"/g) ?? []).length;
    for (const item of order.items) {
      preview.push({
        orderId,
        itemName: item.payload.itemName.value ?? 'Item details unavailable',
        amountMinor: item.payload.amountMinor.value,
        currency: item.payload.currency.value,
        deliveryDate: item.payload.deliveryDate.value,
        returnDeadline: item.payload.returnDeadline.value,
        unitOrdinal: item.payload.unitOrdinal.value,
        sourceQuantity: item.payload.sourceQuantity.value,
      });
    }
    orders.push(order);
  }
  return {
    normalizedObservations: {
      parserId: 'amazon-shopping-history-archive',
      parserVersion: '1.0.0',
      source: { sourceId: 'owner-amazon-export', ...source, trust: 'owner_uploaded_unverified' },
      coverage: { status: 'unknown', reason: 'An owner-selected archive does not prove complete retailer accounts, requested date range, household membership, or expected order inventory.' },
      archive: { entryCount, expandedBytes, recognizedFiles, ignoredFiles, observedOrderRows: rows.length, uniqueOrderCount: grouped.size, itemUnitObservations: unitCount },
    },
    orders,
    preview: preview.slice(0, 100),
    counts: { archiveEntries: entryCount, recognizedFiles, ignoredFiles, rows: rows.length, orders: grouped.size, units: unitCount, unknownFacts, staleFacts: 0, coverage: 'unknown' },
  };
}
