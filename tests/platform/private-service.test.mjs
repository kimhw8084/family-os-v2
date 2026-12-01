import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { requirePrivateServiceLock } from '../../packages/platform/runtime/private-service.mjs';

test('PL086, PL099: production services require a private live launcher lock', () => {
  const root = mkdtempSync(join(tmpdir(), 'family-os-lock-test-'));
  const data = join(root, 'data');
  const lock = join(data, '.family-os-running.lock');
  mkdirSync(data, { mode: 0o700 });
  mkdirSync(lock, { mode: 0o700 });
  writeFileSync(join(lock, 'pid'), `${process.pid}\n`, { mode: 0o600, flag: 'wx' });
  chmodSync(join(lock, 'pid'), 0o600);
  try {
    assert.throws(() => requirePrivateServiceLock(data, {}), /private Family OS start script/);
    assert.throws(() => requirePrivateServiceLock(data, { FAMILY_OS_PRIVATE_RUNTIME: '1', FAMILY_OS_RUNTIME_LOCK_DIR: join(root, 'other') }), /private Family OS start script/);
    assert.doesNotThrow(() => requirePrivateServiceLock(data, { FAMILY_OS_PRIVATE_RUNTIME: '1', FAMILY_OS_RUNTIME_LOCK_DIR: lock }));
    writeFileSync(join(lock, 'pid'), '999999999\n', { mode: 0o600 });
    assert.throws(() => requirePrivateServiceLock(data, { FAMILY_OS_PRIVATE_RUNTIME: '1', FAMILY_OS_RUNTIME_LOCK_DIR: lock }), /launcher is not running/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
