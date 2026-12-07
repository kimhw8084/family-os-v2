import { inspectReturnLabelJpegContent, inspectReturnLabelPdfContent, inspectReturnLabelPngContent, parseEml, previewImport } from './index.mjs';
import { inspectOrderCsv, normalizeOwnerOrderCsv } from '../../modules/purchases/csv-import.mjs';
import { normalizeAmazonOrderExportArchive } from '../../modules/purchases/amazon-export.mjs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_INPUT_BYTES = 25 * 1024 * 1024;
const MAX_HEADER_BYTES = 16 * 1024;
const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

function sandboxState() {
  return {
    network: process.permission.has('net'),
    filesystemWrite: process.permission.has('fs.write'),
    childProcess: process.permission.has('child'),
    workerThread: process.permission.has('worker'),
    repositoryRootReadable: process.permission.has('fs.read', REPOSITORY_ROOT),
  };
}

function emit(value) {
  process.stdout.write(JSON.stringify(value));
}

async function readRequest() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.byteLength;
    if (size > MAX_INPUT_BYTES + MAX_HEADER_BYTES + 1) throw Object.assign(new Error(), { code: 'parser_input_too_large', status: 413 });
    chunks.push(chunk);
  }
  const input = Buffer.concat(chunks, size);
  for (const chunk of chunks) chunk.fill(0);
  try {
    const boundary = input.indexOf(10);
    if (boundary < 2 || boundary > MAX_HEADER_BYTES) throw Object.assign(new Error(), { code: 'parser_request_invalid', status: 400 });
    let header;
    try { header = JSON.parse(input.toString('utf8', 0, boundary)); }
    catch { throw Object.assign(new Error(), { code: 'parser_request_invalid', status: 400 }); }
    const bytes = input.subarray(boundary + 1);
    if (bytes.byteLength < 1 || bytes.byteLength > MAX_INPUT_BYTES) throw Object.assign(new Error(), { code: 'parser_input_size_invalid', status: bytes.byteLength > MAX_INPUT_BYTES ? 413 : 422 });
    return { header, bytes };
  } catch (error) {
    input.fill(0);
    throw error;
  }
}

function allowed(header) {
  const types = {
    'amazon-archive': ['application/zip'],
    'owner-order-csv-inspect': ['text/csv'],
    'owner-order-csv-normalize': ['text/csv'],
    'gmail-message': ['message/rfc822'],
    'microsoft-graph-message': ['message/rfc822'],
    'return-label-pdf-screen': ['application/pdf'],
    'return-label-png-screen': ['image/png'],
    'return-label-jpeg-screen': ['image/jpeg'],
    'statement-preview': ['text/csv', 'application/x-ofx', 'application/pdf', 'message/rfc822'],
  };
  return Array.isArray(types[header?.operation]) && types[header.operation].includes(header?.mimeType);
}

async function parse(header, bytes) {
  if (!allowed(header)) throw Object.assign(new Error(), { code: 'parser_mime_or_operation_not_allowed', status: 415 });
  switch (header.operation) {
    case 'amazon-archive':
      return normalizeAmazonOrderExportArchive(bytes, { source: header.source });
    case 'owner-order-csv-inspect':
      return inspectOrderCsv(bytes);
    case 'owner-order-csv-normalize':
      return normalizeOwnerOrderCsv(bytes, { mapping: header.mapping, source: header.source });
    case 'gmail-message':
      return parseEml({ bytes, source: header.source }, { authorizedSource: 'owner-authorized-gmail-readonly' });
    case 'microsoft-graph-message':
      return parseEml({ bytes, source: header.source }, { authorizedSource: 'owner-authorized-microsoft-graph-readonly' });
    case 'return-label-pdf-screen':
      return inspectReturnLabelPdfContent(bytes);
    case 'return-label-png-screen':
      return inspectReturnLabelPngContent(bytes);
    case 'return-label-jpeg-screen':
      return inspectReturnLabelJpegContent(bytes);
    case 'statement-preview': {
      const format = ({ 'text/csv': 'csv', 'application/x-ofx': 'ofx', 'application/pdf': 'pdf', 'message/rfc822': 'eml' })[header.mimeType];
      return previewImport({ bytes, source: header.source, mapping: header.mapping, format });
    }
    default:
      throw Object.assign(new Error(), { code: 'parser_operation_not_allowed', status: 415 });
  }
}

let parserInput = null;
try {
  const { header, bytes } = await readRequest();
  parserInput = bytes;
  const sandbox = sandboxState();
  if (Object.values(sandbox).some(Boolean)) throw Object.assign(new Error(), { code: 'parser_sandbox_contract_failed', status: 503 });
  const result = await parse(header, bytes);
  bytes.fill(0);
  parserInput = null;
  emit({ ok: true, result, sandbox });
} catch (error) {
  parserInput?.fill(0);
  const code = typeof error?.code === 'string' && /^[a-z0-9_:-]{1,128}$/i.test(error.code) ? error.code : 'parser_process_failed';
  const status = [400, 413, 415, 422].includes(error?.status) ? error.status : 422;
  const name = typeof error?.name === 'string' && /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(error.name) ? error.name : 'ParserChildError';
  emit({ ok: false, error: { name, code, status } });
  process.exitCode = 1;
}
