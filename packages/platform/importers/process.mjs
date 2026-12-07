import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const execFileAsync = promisify(execFile);
const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const REPOSITORY_ROOT = resolve(MODULE_DIR, '../../..');
const CHILD_SCRIPT = resolve(MODULE_DIR, 'parser-child.mjs');
const DEFAULT_LIMITS = Object.freeze({
  maxInputBytes: 25 * 1024 * 1024,
  maxHeaderBytes: 16 * 1024,
  maxOutputBytes: 256 * 1024 * 1024,
  maxRssBytes: 1024 * 1024 * 1024,
  maxOldSpaceMb: 640,
  maxRuntimeMs: 30_000,
  queueTimeoutMs: 5_000,
  maxActiveChildren: 2,
  maxQueuedChildren: 8,
  rssCheckIntervalMs: 500,
});

const ALLOWED_MIME = Object.freeze({
  'amazon-archive': new Set(['application/zip']),
  'owner-order-csv-inspect': new Set(['text/csv']),
  'owner-order-csv-normalize': new Set(['text/csv']),
  'gmail-message': new Set(['message/rfc822']),
  'microsoft-graph-message': new Set(['message/rfc822']),
  'return-label-pdf-screen': new Set(['application/pdf']),
  'return-label-png-screen': new Set(['image/png']),
  'return-label-jpeg-screen': new Set(['image/jpeg']),
  'statement-preview': new Set(['text/csv', 'application/x-ofx', 'application/pdf', 'message/rfc822']),
});

export class ParserProcessError extends Error {
  constructor(code, status = 422, remoteName = null) {
    super(code);
    this.name = 'ParserProcessError';
    this.code = code;
    this.status = status;
    this.remoteName = remoteName;
  }
}

async function readResidentBytes(pid) {
  const { stdout } = await execFileAsync('/bin/ps', ['-o', 'rss=', '-p', String(pid)], {
    encoding: 'utf8', timeout: 1_000, maxBuffer: 1024,
  });
  const kilobytes = Number(stdout.trim());
  if (!Number.isFinite(kilobytes)) return null;
  return kilobytes * 1024;
}

function boundedEnvironment() {
  return {
    PATH: process.env.PATH || '/usr/bin:/bin',
    LANG: process.env.LANG || 'C',
    TZ: process.env.TZ || 'UTC',
  };
}

function childArguments(maxOldSpaceMb) {
  const readRoots = [
    resolve(REPOSITORY_ROOT, 'package.json'),
    `${resolve(REPOSITORY_ROOT, 'node_modules')}/`,
    `${resolve(REPOSITORY_ROOT, 'packages/platform/importers')}/`,
    `${resolve(REPOSITORY_ROOT, 'packages/modules/purchases')}/`,
  ];
  return [
    '--permission',
    ...readRoots.map((root) => `--allow-fs-read=${root}`),
    `--max-old-space-size=${maxOldSpaceMb}`,
    '--max-semi-space-size=8',
    CHILD_SCRIPT,
  ];
}

function failureFromRemote(error) {
  const code = typeof error?.code === 'string' && /^[a-z0-9_:-]{1,128}$/i.test(error.code) ? error.code : 'parser_process_failed';
  const status = [400, 413, 415, 422].includes(error?.status) ? error.status : 422;
  const remoteName = typeof error?.name === 'string' && /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(error.name) ? error.name : null;
  return new ParserProcessError(code, status, remoteName);
}

function createCapacityGate(limits) {
  let activeChildren = 0;
  const waiters = [];
  const releaseSlot = () => {
    const next = waiters.shift();
    if (next) next.grant();
    else activeChildren = Math.max(0, activeChildren - 1);
  };
  const acquireSlot = () => {
    if (activeChildren < limits.maxActiveChildren) {
      activeChildren += 1;
      return Promise.resolve(releaseSlot);
    }
    if (waiters.length >= limits.maxQueuedChildren) return Promise.reject(new ParserProcessError('parser_capacity_reached', 503));
    return new Promise((resolvePromise, rejectPromise) => {
      const waiter = { grant: null, timer: null };
      waiter.grant = () => {
        clearTimeout(waiter.timer);
        resolvePromise(releaseSlot);
      };
      waiter.timer = setTimeout(() => {
        const index = waiters.indexOf(waiter);
        if (index >= 0) waiters.splice(index, 1);
        rejectPromise(new ParserProcessError('parser_queue_timeout', 503));
      }, limits.queueTimeoutMs);
      waiters.push(waiter);
    });
  };
  return acquireSlot;
}

/** Injectable runner used to verify parser failure, resource and overload handling. */
export function createIsolatedParserRunner({ spawnChild = spawn, readRss = readResidentBytes, limits = DEFAULT_LIMITS } = {}) {
  const acquireSlot = createCapacityGate(limits);
  return async function runIsolatedParser({ operation, mimeType, bytes, source = undefined, mapping = undefined } = {}) {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > limits.maxInputBytes) {
      throw new ParserProcessError(bytes?.byteLength > limits.maxInputBytes ? 'parser_input_too_large' : 'parser_input_size_invalid', bytes?.byteLength > limits.maxInputBytes ? 413 : 422);
    }
    if (!ALLOWED_MIME[operation]?.has(mimeType)) throw new ParserProcessError('parser_mime_or_operation_not_allowed', 415);
    const header = Buffer.from(`${JSON.stringify({ operation, mimeType, source, mapping })}\n`, 'utf8');
    if (header.byteLength > limits.maxHeaderBytes) throw new ParserProcessError('parser_request_metadata_too_large', 413);
    const release = await acquireSlot();

    try {
      return await new Promise((resolvePromise, rejectPromise) => {
        const child = spawnChild(process.execPath, childArguments(limits.maxOldSpaceMb), {
          env: boundedEnvironment(),
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
        });
        const stdout = [];
        let stdoutSize = 0;
        let failure = null;
        let closed = false;
        let checkingRss = false;

        const failAndStop = (error) => {
          if (!failure) failure = error;
          if (!closed) child.kill('SIGKILL');
        };
        const timeout = setTimeout(() => failAndStop(new ParserProcessError('parser_timeout', 503)), limits.maxRuntimeMs);
        const rssMonitor = setInterval(async () => {
          if (checkingRss || closed || child.pid === undefined) return;
          checkingRss = true;
          try {
            const rss = await readRss(child.pid);
            if (rss !== null && rss > limits.maxRssBytes) failAndStop(new ParserProcessError('parser_memory_limit_exceeded', 413));
          } catch {
            if (!closed) failAndStop(new ParserProcessError('parser_resource_monitor_failed', 503));
          } finally { checkingRss = false; }
        }, limits.rssCheckIntervalMs);
        rssMonitor.unref?.();
        timeout.unref?.();

        child.on('error', () => failAndStop(new ParserProcessError('parser_process_start_failed', 503)));
        child.stdout.on('data', (chunk) => {
          stdoutSize += chunk.byteLength;
          if (stdoutSize > limits.maxOutputBytes) {
            failAndStop(new ParserProcessError('parser_output_limit_exceeded', 413));
            return;
          }
          stdout.push(chunk);
        });
        child.stderr.on('data', () => {});
        child.on('close', (code) => {
          closed = true;
          clearTimeout(timeout);
          clearInterval(rssMonitor);
          if (failure) return rejectPromise(failure);
          let envelope;
          try { envelope = JSON.parse(Buffer.concat(stdout, stdoutSize).toString('utf8')); }
          catch { return rejectPromise(new ParserProcessError(code === 0 ? 'parser_output_invalid' : 'parser_process_failed', 422)); }
          if (!envelope || envelope.ok !== true) return rejectPromise(failureFromRemote(envelope?.error));
          if (code !== 0) return rejectPromise(new ParserProcessError('parser_process_failed', 422));
          const sandbox = envelope.sandbox;
          if (!sandbox || sandbox.network !== false || sandbox.filesystemWrite !== false || sandbox.childProcess !== false ||
              sandbox.workerThread !== false || sandbox.repositoryRootReadable !== false) {
            return rejectPromise(new ParserProcessError('parser_sandbox_contract_failed', 503));
          }
          resolvePromise(envelope.result);
        });

        child.stdin.on('error', () => failAndStop(new ParserProcessError('parser_input_write_failed', 422)));
        const packet = Buffer.concat([header, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)]);
        const clearPacket = () => packet.fill(0);
        child.stdin.once('finish', clearPacket);
        child.stdin.once('close', clearPacket);
        child.stdin.end(packet);
      });
    } finally {
      release();
    }
  };
}

const defaultParserRunner = createIsolatedParserRunner();
export const runIsolatedParser = (options) => defaultParserRunner(options);

export function inspectOwnerOrderCsvIsolated(bytes) {
  return runIsolatedParser({ operation: 'owner-order-csv-inspect', mimeType: 'text/csv', bytes });
}

export function normalizeOwnerOrderCsvIsolated(bytes, { mapping, source }) {
  return runIsolatedParser({ operation: 'owner-order-csv-normalize', mimeType: 'text/csv', bytes, mapping, source });
}

export function normalizeAmazonArchiveIsolated(bytes, { source }) {
  return runIsolatedParser({ operation: 'amazon-archive', mimeType: 'application/zip', bytes, source });
}

export function parseAuthorizedGmailMessageIsolated(input) {
  return runIsolatedParser({ operation: 'gmail-message', mimeType: 'message/rfc822', bytes: input?.bytes, source: input?.source });
}

export function parseAuthorizedMicrosoftGraphMessageIsolated(input) {
  return runIsolatedParser({ operation: 'microsoft-graph-message', mimeType: 'message/rfc822', bytes: input?.bytes, source: input?.source });
}

export function inspectReturnLabelPdfIsolated(bytes) {
  return runIsolatedParser({ operation: 'return-label-pdf-screen', mimeType: 'application/pdf', bytes });
}

export function inspectReturnLabelPngIsolated(bytes) {
  return runIsolatedParser({ operation: 'return-label-png-screen', mimeType: 'image/png', bytes });
}

export function inspectReturnLabelJpegIsolated(bytes) {
  return runIsolatedParser({ operation: 'return-label-jpeg-screen', mimeType: 'image/jpeg', bytes });
}

export function previewStatementIsolated({ bytes, mimeType, source, mapping }) {
  return runIsolatedParser({ operation: 'statement-preview', mimeType, bytes, source, mapping });
}
