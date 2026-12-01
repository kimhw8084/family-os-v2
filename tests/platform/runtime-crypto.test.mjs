import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createKeyFile } from '../../packages/platform/crypto/index.mjs';
import { createPayloadCryptoFromEnvironment, payloadCryptoSettingsFromEnvironment } from '../../packages/platform/runtime/payload-crypto.mjs';

function temporaryDirectory() {
  return mkdtempSync(join(realpathSync(tmpdir()), 'family-os-runtime-crypto-'));
}

function cleanup(path) {
  try { chmodSync(path, 0o700); } catch {}
  rmSync(path, { recursive: true, force: true });
}

test('PL086 — runtime loads only explicitly configured key files and destroys its resolver on close', () => {
  const root = temporaryDirectory();
  const directory = join(root, 'key-ring');
  try {
    createKeyFile(join(directory, 'runtime-v1.key.json'), { keyId: 'runtime-v1' });
    createKeyFile(join(directory, 'runtime-db-v1.key.json'), { keyId: 'runtime-db-v1' });
    const env = {
      FAMILY_OS_KEY_DIRECTORY: directory,
      FAMILY_OS_ACTIVE_KEY_ID: 'runtime-v1',
      FAMILY_OS_DATABASE_KEY_ID: 'runtime-db-v1',
      FAMILY_OS_KEY_IDS: 'runtime-v1,runtime-db-v1',
    };
    const runtime = createPayloadCryptoFromEnvironment(env);
    const context = { purpose: 'wallet.account_record', householdId: 'household-1', ownerId: 'owner-1', recordRef: 'account-1', schemaVersion: 1 };
    const envelope = runtime.cryptor.sealJson({ balanceMinor: 1200 }, context);
    assert.deepEqual(runtime.cryptor.openJson(envelope, context), { balanceMinor: 1200 });
    assert.equal(runtime.close(), true);
    assert.equal(runtime.close(), false);
    assert.throws(() => runtime.cryptor.openJson(envelope, context), /could not be opened/);
  } finally { cleanup(root); }
});

test('PL086 — runtime rejects absent, relative, duplicate, or incomplete key settings without generating keys', () => {
  assert.throws(() => payloadCryptoSettingsFromEnvironment({}), /FAMILY_OS_KEY_DIRECTORY is required/);
  assert.throws(() => payloadCryptoSettingsFromEnvironment({
    FAMILY_OS_KEY_DIRECTORY: 'relative/key-ring', FAMILY_OS_ACTIVE_KEY_ID: 'key-v1', FAMILY_OS_DATABASE_KEY_ID: 'db-v1', FAMILY_OS_KEY_IDS: 'key-v1,db-v1',
  }), /absolute path/);
  assert.throws(() => payloadCryptoSettingsFromEnvironment({
    FAMILY_OS_KEY_DIRECTORY: '/private/key-ring', FAMILY_OS_ACTIVE_KEY_ID: 'key-v1', FAMILY_OS_DATABASE_KEY_ID: 'db-v1', FAMILY_OS_KEY_IDS: 'key-v1,key-v1',
  }), /distinct payload and database key IDs/);
  const root = temporaryDirectory();
  const missing = join(root, 'no-keys');
  try {
    assert.throws(() => createPayloadCryptoFromEnvironment({
      FAMILY_OS_KEY_DIRECTORY: missing, FAMILY_OS_ACTIVE_KEY_ID: 'key-v1', FAMILY_OS_DATABASE_KEY_ID: 'db-v1', FAMILY_OS_KEY_IDS: 'key-v1,db-v1',
    }));
    assert.equal(existsSync(missing), false);
  } finally { cleanup(root); }
});
