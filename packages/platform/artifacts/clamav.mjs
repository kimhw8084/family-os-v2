import { spawnSync } from 'node:child_process';

const SIGNATURE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SCAN_MS = 90_000;

function failed(detailCode, engineVersion = 'unavailable', signatureVersion = 'unavailable') {
  return { engineId: 'clamav', engineVersion, signatureVersion, verdict: 'failed', detailCode };
}

function parseVersion(value, now = Date.now()) {
  if (typeof value !== 'string') return null;
  const match = /^ClamAV\s+([0-9]+(?:\.[0-9]+){1,3})\/(\d+)\/([^\r\n]+)$/m.exec(value.trim());
  if (!match) return null;
  const signatureDate = Date.parse(match[3].trim());
  if (!Number.isFinite(signatureDate) || signatureDate > now + 5 * 60_000 || now - signatureDate > SIGNATURE_MAX_AGE_MS) return null;
  return { engineVersion: match[1], signatureVersion: match[2] };
}

/** Scan source bytes locally with the official ClamAV signatures; never writes plaintext to disk. */
export function scanWithClamAV(bytes, { environment = process.env, spawn = spawnSync, now = Date.now } = {}) {
  if (!(Buffer.isBuffer(bytes) || bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > 25 * 1024 * 1024) {
    return failed('invalid_scan_input');
  }
  const binary = environment.FAMILY_OS_CLAMSCAN_PATH?.trim() || 'clamscan';
  const childEnvironment = { PATH: environment.PATH || process.env.PATH || '' };
  const versionRun = spawn(/*turbopackIgnore: true*/ binary, ['--version'], {
    encoding: 'utf8', timeout: 5_000, maxBuffer: 8_192, windowsHide: true, shell: false, env: childEnvironment,
  });
  if (versionRun.error || versionRun.status !== 0) return failed('scanner_unavailable');
  const versions = parseVersion(versionRun.stdout || versionRun.stderr, now());
  if (!versions) return failed('signature_database_stale_or_unrecognized');

  const scanRun = spawn(/*turbopackIgnore: true*/ binary, ['--no-summary', '--official-db-only=yes', '-'], {
    input: Buffer.from(bytes), encoding: 'utf8', timeout: MAX_SCAN_MS, maxBuffer: 65_536, windowsHide: true,
    shell: false, env: childEnvironment,
  });
  const output = `${scanRun.stdout || ''}\n${scanRun.stderr || ''}`;
  if (scanRun.error?.code === 'ETIMEDOUT') return failed('scanner_timeout', versions.engineVersion, versions.signatureVersion);
  if (scanRun.error || /(?:ERROR|size limit exceeded|skipped)/i.test(output)) return failed('scanner_incomplete', versions.engineVersion, versions.signatureVersion);
  if (scanRun.status === 1 && /\bFOUND\b/.test(output)) {
    return { engineId: 'clamav', ...versions, verdict: 'quarantined', detailCode: 'threat_detected' };
  }
  if (scanRun.status === 0 && /(?:stdin|-):\s*OK(?:\s|$)/m.test(output)) {
    return { engineId: 'clamav', ...versions, verdict: 'clean', detailCode: 'no_detection' };
  }
  return failed('scanner_incomplete', versions.engineVersion, versions.signatureVersion);
}

export const clamAvScannerLimits = Object.freeze({ maxBytes: 25 * 1024 * 1024, maxScanMs: MAX_SCAN_MS, signatureMaxAgeMs: SIGNATURE_MAX_AGE_MS });
