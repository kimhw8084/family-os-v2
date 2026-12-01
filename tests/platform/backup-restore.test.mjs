import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEncryptedBackup, restoreEncryptedBackup, BackupError } from '../../packages/platform/backup/index.mjs';
import { createEncryptedArtifactStore } from '../../packages/platform/artifacts/index.mjs';
import { createKeyFile } from '../../packages/platform/crypto/index.mjs';
import { createHousehold } from '../../packages/platform/household/index.mjs';
import { resolvePrincipal } from '../../packages/platform/authz/index.mjs';
import { createImportBatch } from '../../packages/platform/sources/index.mjs';
import { createPayloadCryptoFromEnvironment } from '../../packages/platform/runtime/payload-crypto.mjs';
import { closeDatabase, openDatabase } from '../../packages/platform/db/index.mjs';

const OWNER_TIME = '2026-11-26T12:00:00.000Z';
const PASSPHRASE = Buffer.from('synthetic backup passphrase with sufficient entropy');
const cleanScanner = async () => ({ engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' });

function privateRoot() {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'family-os-backup-test-'));
  chmodSync(root, 0o700);
  return root;
}

function setup(root, suffix = 'main') {
  const dataDirectory = join(root, `${suffix}-data`);
  const keyDirectory = join(root, `${suffix}-keys`);
  mkdirSync(dataDirectory, { mode: 0o700 });
  mkdirSync(keyDirectory, { mode: 0o700 });
  createKeyFile(join(keyDirectory, 'backup-payload-v1.key.json'), { keyId: 'backup-payload-v1' });
  createKeyFile(join(keyDirectory, 'backup-database-v1.key.json'), { keyId: 'backup-database-v1' });
  const passphraseFile = join(root, `${suffix}-passphrase.txt`);
  writeFileSync(passphraseFile, Buffer.concat([PASSPHRASE, Buffer.from('\n')]), { mode: 0o600, flag: 'wx' });
  chmodSync(passphraseFile, 0o600);
  return {
    dataDirectory, keyDirectory, passphraseFile,
    environment: {
      FAMILY_OS_DATA_DIR: dataDirectory,
      FAMILY_OS_KEY_DIRECTORY: keyDirectory,
      FAMILY_OS_ACTIVE_KEY_ID: 'backup-payload-v1',
      FAMILY_OS_DATABASE_KEY_ID: 'backup-database-v1',
      FAMILY_OS_KEY_IDS: 'backup-payload-v1,backup-database-v1',
      FAMILY_OS_BACKUP_PASSPHRASE_FILE: passphraseFile,
    },
  };
}

async function createSyntheticSource(config) {
  const crypto = createPayloadCryptoFromEnvironment(config.environment);
  const databaseKey = crypto.databaseKey();
  let db;
  try {
    db = openDatabase(join(config.dataDirectory, 'family-os.sqlite3'), { encryptionKey: databaseKey });
    const home = createHousehold(db, { ownerUserId: 'synthetic-owner', displayName: 'Synthetic Home', now: OWNER_TIME });
    const principal = resolvePrincipal(db, { userId: home.ownerUserId, householdId: home.householdId });
    const bytes = Buffer.from('synthetic authorized order receipt 0000');
    const batch = createImportBatch(db, principal, {
      idempotencyKey: `import-${randomUUID()}`,
      contentSha256: createHash('sha256').update(bytes).digest('hex'),
      inputMime: 'text/plain', inputSizeBytes: bytes.length,
      parserId: 'test.backup', parserVersion: '1', now: OWNER_TIME,
    });
    const artifacts = createEncryptedArtifactStore(db, { directory: join(config.dataDirectory, 'artifacts'), cryptor: crypto.cryptor });
    const created = await artifacts.store(principal, {
      bytes, importBatchId: batch.importBatchId, idempotencyKey: 'synthetic-artifact-0001',
      sniffedMimeType: 'text/plain', declaredMimeType: 'text/plain', now: OWNER_TIME,
    });
    await artifacts.scan(principal, created.artifactId, cleanScanner);
    return { householdId: home.householdId, artifactId: created.artifactId, ownerUserId: home.ownerUserId, bytes };
  } finally {
    closeDatabase(db);
    databaseKey.fill(0);
    crypto.close();
  }
}

test('PL092: encrypted backup restores SQLite, key files, and encrypted source evidence with authenticated recovery', async () => {
  const root = privateRoot();
  const source = setup(root);
  const backupPath = join(root, 'snapshot.fosb');
  try {
    const fixture = await createSyntheticSource(source);
    const runningLock = join(source.dataDirectory, '.family-os-running.lock');
    mkdirSync(runningLock, { mode: 0o700 });
    await assert.rejects(createEncryptedBackup({ dataDirectory: source.dataDirectory, backupPath, passphraseFile: source.passphraseFile, environment: source.environment }),
      (error) => error instanceof BackupError && error.code === 'backup_services_running');
    rmSync(runningLock, { recursive: true });

    const created = await createEncryptedBackup({ dataDirectory: source.dataDirectory, backupPath, passphraseFile: source.passphraseFile, environment: source.environment, now: () => OWNER_TIME });
    assert.ok(created.bytes > 1000);
    assert.equal(lstatSync(backupPath).mode & 0o777, 0o600);
    assert.equal(readFileSync(backupPath).includes(Buffer.from('synthetic authorized order receipt')), false);

    const wrongPassphraseFile = join(root, 'wrong-passphrase.txt');
    writeFileSync(wrongPassphraseFile, 'wrong synthetic passphrase with enough bytes\n', { mode: 0o600, flag: 'wx' });
    const wrongDestination = join(root, 'wrong-restore');
    await assert.rejects(restoreEncryptedBackup({ backupPath, dataDirectory: wrongDestination, passphraseFile: wrongPassphraseFile, environment: source.environment }),
      (error) => error instanceof BackupError && error.code === 'backup_authentication_failed');
    assert.equal(lstatSync(wrongDestination, { throwIfNoEntry: false }), undefined);

    const tamperedPath = join(root, 'tampered.fosb');
    const tampered = readFileSync(backupPath);
    tampered[45] ^= 0x01;
    writeFileSync(tamperedPath, tampered, { mode: 0o600, flag: 'wx' });
    chmodSync(tamperedPath, 0o600);
    await assert.rejects(restoreEncryptedBackup({ backupPath: tamperedPath, dataDirectory: join(root, 'tampered-restore'), passphraseFile: source.passphraseFile, environment: source.environment }),
      (error) => error instanceof BackupError && error.code === 'backup_authentication_failed');

    const restored = await restoreEncryptedBackup({ backupPath, dataDirectory: join(root, 'restored-data'), passphraseFile: source.passphraseFile, environment: source.environment });
    assert.equal(restored.keyIds.length, 2);
    assert.equal(lstatSync(restored.dataDirectory).mode & 0o777, 0o700);
    const restoredEnvironment = {
      ...source.environment,
      FAMILY_OS_DATA_DIR: restored.dataDirectory,
      FAMILY_OS_KEY_DIRECTORY: join(restored.dataDirectory, 'keyring'),
    };
    const crypto = createPayloadCryptoFromEnvironment(restoredEnvironment);
    const databaseKey = crypto.databaseKey();
    let db;
    try {
      db = openDatabase(join(restored.dataDirectory, 'family-os.sqlite3'), { migrate: false, encryptionKey: databaseKey });
      const principal = resolvePrincipal(db, { userId: fixture.ownerUserId, householdId: fixture.householdId });
      const store = createEncryptedArtifactStore(db, { directory: join(restored.dataDirectory, 'artifacts'), cryptor: crypto.cryptor });
      const opened = await store.read(principal, fixture.artifactId);
      assert.deepEqual(opened.bytes, fixture.bytes);
      opened.bytes.fill(0);
    } finally {
      closeDatabase(db);
      databaseKey.fill(0);
      crypto.close();
      fixture.bytes.fill(0);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
