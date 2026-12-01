import { createHash } from 'node:crypto';
import { parse as parseCsv } from 'csv-parse/sync';

const MAX_BYTES = 25 * 1024 * 1024;
const MAX_ROWS = 10_000;
const MAX_UNITS = 50_000;
const MAX_ORDERS = 10_000;
const CURRENCIES = new Set('AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP CNY COP CRC CUC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HRK HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SLL SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND VUV WST XAF XCD XCG XDR XOF XPF YER ZAR ZMW ZWG'.split(' '));
const ZERO_DECIMAL = new Set('BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF'.split(' '));
const THREE_DECIMAL = new Set('BHD IQD JOD KWD LYD OMR TND'.split(' '));
const MAPPING_FIELDS = new Set(['orderId', 'itemName', 'amount', 'currency', 'quantity', 'orderDate', 'deliveryDate', 'returnDeadline']);

export class PurchaseCsvImportError extends Error {
  constructor(code) { super(code); this.name = 'PurchaseCsvImportError'; this.code = code; }
}

function text(value, maximum = 512) {
  if (typeof value !== 'string') return null;
  const normalized = value.normalize('NFKC').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim();
  return normalized ? normalized.slice(0, maximum) : null;
}

function parseRows(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > MAX_BYTES) throw new PurchaseCsvImportError('input_size_invalid');
  let rows;
  try { rows = parseCsv(Buffer.from(bytes), { bom: true, columns: false, skip_empty_lines: true, max_record_size: 64 * 1024, relax_column_count: false, relax_quotes: false, trim: false }); }
  catch { throw new PurchaseCsvImportError('csv_parse_failed'); }
  if (!rows.length) throw new PurchaseCsvImportError('csv_header_missing');
  const headers = rows[0].map((value) => text(String(value ?? ''), 256) ?? '');
  if (!headers.length || headers.length > 128 || headers.some((header) => !header) || new Set(headers).size !== headers.length) throw new PurchaseCsvImportError('csv_headers_invalid');
  const dataRows = rows.slice(1);
  if (dataRows.length > MAX_ROWS) throw new PurchaseCsvImportError('csv_row_limit_exceeded');
  if (dataRows.some((row) => row.length !== headers.length)) throw new PurchaseCsvImportError('csv_column_count_mismatch');
  return { headers, dataRows };
}

export function inspectOrderCsv(bytes) {
  const { headers, dataRows } = parseRows(bytes);
  return { headers, rowCount: dataRows.length };
}

function parseDate(value, format) {
  const raw = text(value, 64);
  if (!raw) return null;
  let date = raw;
  if (format === 'US_MDY') {
    const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);
    if (!match) return null;
    date = `${match[3]}-${match[1].padStart(2, '0')}-${match[2].padStart(2, '0')}`;
  } else if (format !== 'ISO_DATE') return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null;
}

function moneyMinor(raw, currency) {
  const value = text(raw, 64);
  if (!value || !CURRENCIES.has(currency ?? '')) return null;
  const exponent = ZERO_DECIMAL.has(currency) ? 0 : THREE_DECIMAL.has(currency) ? 3 : 2;
  const match = /^(-?)(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?$/.exec(value);
  if (!match) return null;
  const fraction = match[3] ?? '';
  if (fraction.length > exponent) return null;
  const integer = BigInt(match[2].replaceAll(',', ''));
  const scale = 10n ** BigInt(exponent);
  const fractional = BigInt((fraction + '0'.repeat(exponent)).slice(0, exponent) || '0');
  const signed = (integer * scale + fractional) * (match[1] ? -1n : 1n);
  if (signed < 0n || signed > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(signed);
}

function fact(value, status, reason, sourceId, evidenceId, capturedAt, locator) {
  return { value, status, reason, provenance: { sourceId, evidenceId, capturedAt, locator, extraction: 'owner_column_mapping' } };
}

function unknown(reason, sourceId, evidenceId, capturedAt, locator) {
  return fact(null, 'unknown', reason, sourceId, evidenceId, capturedAt, locator);
}

function validateMapping(mapping, headers) {
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping) || Object.keys(mapping).some((key) => !MAPPING_FIELDS.has(key) && key !== 'dateFormat') ||
      !['ISO_DATE', 'US_MDY'].includes(mapping.dateFormat ?? 'ISO_DATE')) throw new PurchaseCsvImportError('mapping_invalid');
  const indexes = {};
  for (const field of MAPPING_FIELDS) {
    const name = mapping[field];
    if (name == null || name === '') { indexes[field] = null; continue; }
    if (typeof name !== 'string' || !headers.includes(name)) throw new PurchaseCsvImportError('mapping_column_unavailable');
    indexes[field] = headers.indexOf(name);
  }
  if (indexes.orderId === null || indexes.itemName === null) throw new PurchaseCsvImportError('order_id_and_item_name_mapping_required');
  return { indexes, dateFormat: mapping.dateFormat ?? 'ISO_DATE' };
}

export function normalizeOwnerOrderCsv(bytes, { mapping, source }) {
  const { headers, dataRows } = parseRows(bytes);
  if (dataRows.length === 0) throw new PurchaseCsvImportError('csv_rows_empty');
  const selected = validateMapping(mapping, headers);
  if (!source || typeof source.evidenceId !== 'string' || typeof source.contentSha256 !== 'string' || typeof source.capturedAt !== 'string') throw new PurchaseCsvImportError('source_provenance_required');
  const actualHash = createHash('sha256').update(bytes).digest('hex');
  if (actualHash !== source.contentSha256.toLowerCase()) throw new PurchaseCsvImportError('source_hash_mismatch');
  const sourceId = 'owner-file-import';
  const read = (row, field) => selected.indexes[field] === null ? null : text(String(row[selected.indexes[field]] ?? ''), 512);
  const grouped = new Map();
  let unitCount = 0;
  for (const [index, row] of dataRows.entries()) {
    const rowNumber = index + 2;
    const orderId = read(row, 'orderId');
    const name = read(row, 'itemName');
    if (!orderId || !name) throw new PurchaseCsvImportError(`required_mapping_value_missing_row_${rowNumber}`);
    const currencyRaw = read(row, 'currency');
    const currency = currencyRaw?.toUpperCase() ?? null;
    const currencyValid = Boolean(currency && CURRENCIES.has(currency));
    const amountRaw = read(row, 'amount');
    const amount = currencyValid && amountRaw ? moneyMinor(amountRaw, currency) : null;
    const quantityRaw = read(row, 'quantity');
    const quantityNumber = quantityRaw && /^\d{1,3}$/.test(quantityRaw) ? Number(quantityRaw) : 1;
    if (!Number.isSafeInteger(quantityNumber) || quantityNumber < 1 || quantityNumber > 999) throw new PurchaseCsvImportError(`quantity_invalid_row_${rowNumber}`);
    unitCount += quantityNumber;
    if (unitCount > MAX_UNITS) throw new PurchaseCsvImportError('purchase_unit_limit_exceeded');
    const dateLocator = (field) => selected.indexes[field] === null ? { row: rowNumber, column: null } : { row: rowNumber, column: headers[selected.indexes[field]] };
    const item = {
      sourceRow: rowNumber,
      unitCount: quantityNumber,
      itemName: fact(name, 'unverified', null, sourceId, source.evidenceId, source.capturedAt, { row: rowNumber, column: headers[selected.indexes.itemName] }),
      amountMinor: amount === null ? unknown('amount_or_currency_missing_or_unrecognized', sourceId, source.evidenceId, source.capturedAt, dateLocator('amount')) :
        fact(amount, 'unverified', null, sourceId, source.evidenceId, source.capturedAt, dateLocator('amount')),
      currency: currencyValid ? fact(currency, 'unverified', null, sourceId, source.evidenceId, source.capturedAt, dateLocator('currency')) :
        unknown('currency_missing_or_unrecognized', sourceId, source.evidenceId, source.capturedAt, dateLocator('currency')),
      deliveryDate: null,
      returnDeadline: null,
      returnEligibility: unknown('no_item_specific_merchant_return_authorization_imported', sourceId, source.evidenceId, source.capturedAt, { row: rowNumber, field: 'returnEligibility' }),
      dropOffEligibility: unknown('no_authorized_return_method_imported', sourceId, source.evidenceId, source.capturedAt, { row: rowNumber, field: 'dropOffEligibility' }),
    };
    const delivery = read(row, 'deliveryDate');
    const deliveryDate = delivery ? parseDate(delivery, selected.dateFormat) : null;
    item.deliveryDate = deliveryDate ? fact(deliveryDate, 'unverified', null, sourceId, source.evidenceId, source.capturedAt, dateLocator('deliveryDate')) :
      unknown('delivery_date_missing_or_unrecognized', sourceId, source.evidenceId, source.capturedAt, dateLocator('deliveryDate'));
    const deadline = read(row, 'returnDeadline');
    const returnDeadline = deadline ? parseDate(deadline, selected.dateFormat) : null;
    item.returnDeadline = returnDeadline ? fact(returnDeadline, 'unverified', null, sourceId, source.evidenceId, source.capturedAt, dateLocator('returnDeadline')) :
      unknown('item_return_deadline_missing_or_unrecognized', sourceId, source.evidenceId, source.capturedAt, dateLocator('returnDeadline'));
    const rowOrderDate = read(row, 'orderDate');
    const orderDate = rowOrderDate ? parseDate(rowOrderDate, selected.dateFormat) : null;
    const existing = grouped.get(orderId) ?? { payload: null, dates: new Set(), rows: [], items: [] };
    if (orderDate) existing.dates.add(orderDate);
    existing.rows.push(rowNumber);
    for (let unit = 0; unit < quantityNumber; unit += 1) {
      const amountBase = amount === null ? null : BigInt(amount) / BigInt(quantityNumber);
      const amountRemainder = amount === null ? 0n : BigInt(amount) % BigInt(quantityNumber);
      const unitAmount = amount === null ? null : Number(amountBase + (BigInt(unit) < (amountRemainder < 0n ? -amountRemainder : amountRemainder) ? BigInt(Math.sign(amount)) : 0n));
      existing.items.push({
        ...item,
        unitOrdinal: unit + 1,
        sourceQuantity: quantityNumber,
        amountMinor: amount === null ? item.amountMinor : fact(unitAmount, 'unverified', null, sourceId, source.evidenceId, source.capturedAt, dateLocator('amount')),
      });
    }
    grouped.set(orderId, existing);
  }
  if (grouped.size > MAX_ORDERS) throw new PurchaseCsvImportError('order_limit_exceeded');

  const orders = [...grouped.entries()].map(([orderId, data]) => {
    const sourceRef = { evidenceId: source.evidenceId, contentSha256: actualHash, capturedAt: source.capturedAt };
    const dates = [...data.dates];
    const orderDate = dates.length === 1 ? fact(dates[0], 'unverified', null, sourceId, source.evidenceId, source.capturedAt, { rows: data.rows, field: 'orderDate' }) :
      unknown(dates.length > 1 ? 'conflicting_order_dates_in_source_rows' : 'order_date_missing_or_unrecognized', sourceId, source.evidenceId, source.capturedAt, { rows: data.rows, field: 'orderDate' });
    return {
      payload: {
        sourceOrderId: fact(orderId, 'unverified', null, sourceId, source.evidenceId, source.capturedAt, { rows: data.rows, column: headers[selected.indexes.orderId] }),
        orderDate,
        merchant: unknown('merchant_identity_not_independently_verified', sourceId, source.evidenceId, source.capturedAt, { field: 'merchant' }),
        sourceCoverage: unknown('file_import_has_no_authorized_expected_order_inventory', sourceId, source.evidenceId, source.capturedAt, { field: 'sourceCoverage' }),
        evidence: sourceRef,
      },
      items: data.items.map(({ unitCount, ...payload }) => ({ payload })),
    };
  });
  const unknownCount = JSON.stringify(orders).match(/"status":"unknown"/g)?.length ?? 0;
  return {
    normalizedObservations: {
      parserId: 'owner-mapped-order-csv', parserVersion: '1',
      source: { ...source, sourceId, trust: 'owner_uploaded_unverified' },
      coverage: { status: 'unknown', reason: 'The file contains no complete expected order inventory.' },
      rowCount: dataRows.length, orderCount: orders.length, unitCount,
    },
    orders,
    preview: orders.slice(0, 20).flatMap((order) => order.items.slice(0, 20).map((item) => ({
      orderId: order.payload.sourceOrderId.value,
      itemName: item.payload.itemName.value,
      amountMinor: item.payload.amountMinor.value,
      currency: item.payload.currency.value,
      deliveryDate: item.payload.deliveryDate.value,
      returnDeadline: item.payload.returnDeadline.value,
      deliveryStatus: item.payload.deliveryDate.status,
      deadlineStatus: item.payload.returnDeadline.status,
    }))),
    counts: { rows: dataRows.length, orders: orders.length, units: unitCount, unknownFacts: unknownCount, staleFacts: 0, coverage: 'unknown' },
  };
}
