import test from 'node:test';
import assert from 'node:assert/strict';
import { scanWithClamAV } from '../../packages/platform/artifacts/clamav.mjs';

function stubProcess(now, scanResult) {
  const calls = [];
  const version = `ClamAV 1.4.3/27842/${new Date(now).toDateString()}`;
  const spawn = (binary, args, options) => {
    calls.push({ binary, args, options });
    return calls.length === 1 ? { status: 0, stdout: version, stderr: '' } : scanResult;
  };
  return { calls, spawn };
}

test('PL086: ClamAV scans stdin with no shell or plaintext file and accepts only explicit clean output', () => {
  const now = Date.UTC(2026, 10, 26, 12);
  const bytes = Buffer.from('synthetic private receipt bytes');
  const fake = stubProcess(now, { status: 0, stdout: 'stdin: OK\n', stderr: '' });
  const result = scanWithClamAV(bytes, { environment: { FAMILY_OS_CLAMSCAN_PATH: '/usr/local/bin/clamscan', PATH: '/usr/bin' }, spawn: fake.spawn, now: () => now });
  assert.deepEqual(result, { engineId: 'clamav', engineVersion: '1.4.3', signatureVersion: '27842', verdict: 'clean', detailCode: 'no_detection' });
  assert.equal(fake.calls.length, 2);
  assert.deepEqual(fake.calls[0].args, ['--version']);
  assert.deepEqual(fake.calls[1].args, ['--no-summary', '--official-db-only=yes', '-']);
  assert.equal(fake.calls[1].options.shell, false);
  assert.deepEqual(fake.calls[1].options.input, bytes);
  assert.deepEqual(fake.calls[1].options.env, { PATH: '/usr/bin' });
});

test('PL086: detection, stale signatures, missing scanner, and ambiguous success never become clean', () => {
  const now = Date.UTC(2026, 10, 26, 12);
  const bytes = Buffer.from('synthetic file');
  const infected = stubProcess(now, { status: 1, stdout: 'stdin: Eicar-Test-Signature FOUND\n', stderr: '' });
  assert.equal(scanWithClamAV(bytes, { spawn: infected.spawn, now: () => now }).verdict, 'quarantined');
  const ambiguous = stubProcess(now, { status: 0, stdout: 'scan complete\n', stderr: '' });
  assert.equal(scanWithClamAV(bytes, { spawn: ambiguous.spawn, now: () => now }).verdict, 'failed');

  let scanCalls = 0;
  const staleSpawn = (binary, args) => {
    scanCalls += 1;
    return { status: 0, stdout: 'ClamAV 1.4.3/27842/Mon Jan  1 00:00:00 2020', stderr: '' };
  };
  assert.equal(scanWithClamAV(bytes, { spawn: staleSpawn, now: () => now }).detailCode, 'signature_database_stale_or_unrecognized');
  assert.equal(scanCalls, 1, 'stale signatures block before source bytes are passed to the engine');
  assert.equal(scanWithClamAV(bytes, { spawn: () => ({ status: null, error: Object.assign(new Error('missing'), { code: 'ENOENT' }) }), now: () => now }).detailCode, 'scanner_unavailable');
  assert.equal(scanWithClamAV(Buffer.alloc(0), { now: () => now }).detailCode, 'invalid_scan_input');
});
