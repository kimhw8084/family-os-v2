import test from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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
const BACKUP_MAGIC = Buffer.from('FOSB0001');
const DATA_MAGIC = Buffer.from('FOSDATA1');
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

function authenticatedBackupWithInvalidFileChecksum(backupBytes) {
  const headerBytes = 8 + 16 + 12;
  const tagBytes = 16;
  assert.deepEqual(backupBytes.subarray(0, BACKUP_MAGIC.length), BACKUP_MAGIC);
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(PASSPHRASE, backupBytes.subarray(8, 24), 32, { N: 32_768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  let archive;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, backupBytes.subarray(24, 36));
    decipher.setAuthTag(backupBytes.subarray(-tagBytes));
    archive = Buffer.concat([
      decipher.update(backupBytes.subarray(headerBytes, -tagBytes)),
      decipher.final(),
    ]);
  } finally { key.fill(0); }

  try {
    assert.deepEqual(archive.subarray(0, DATA_MAGIC.length), DATA_MAGIC);
    const manifestLength = archive.readUInt32BE(DATA_MAGIC.length);
    const manifestStart = DATA_MAGIC.length + 4;
    const payloadStart = manifestStart + manifestLength;
    const manifest = JSON.parse(archive.subarray(manifestStart, payloadStart).toString('utf8'));
    assert.ok(manifest.files.length > 0);
    manifest.files[0].sha256 = '0'.repeat(64);
    const manifestBytes = Buffer.from(JSON.stringify(manifest));
    const length = Buffer.alloc(4);
    length.writeUInt32BE(manifestBytes.length);
    const changedArchive = Buffer.concat([DATA_MAGIC, length, manifestBytes, archive.subarray(payloadStart)]);

    const changedKey = scryptSync(PASSPHRASE, salt, 32, { N: 32_768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
    try {
      const cipher = createCipheriv('aes-256-gcm', changedKey, iv);
      const ciphertext = Buffer.concat([cipher.update(changedArchive), cipher.final()]);
      return Buffer.concat([BACKUP_MAGIC, salt, iv, ciphertext, cipher.getAuthTag()]);
    } finally { changedKey.fill(0); changedArchive.fill(0); }
  } finally {
    archive.fill(0);
    salt.fill(0);
    iv.fill(0);
  }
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
    const backupBytes = readFileSync(backupPath);
    assert.deepEqual(backupBytes.subarray(0, BACKUP_MAGIC.length), BACKUP_MAGIC);
    assert.equal(backupBytes.includes(Buffer.from('synthetic authorized order receipt')), false,
      'outer-encrypted backup contains no plaintext source artifact');
    assert.equal(backupBytes.includes(Buffer.from('backup-payload-v1')), false,
      'manifest and owner key IDs are encrypted with the archive');

    const wrongPassphraseFile = join(root, 'wrong-passphrase.txt');
    writeFileSync(wrongPassphraseFile, 'wrong synthetic passphrase with enough bytes\n', { mode: 0o600, flag: 'wx' });
    const wrongDestination = join(root, 'wrong-restore');
    await assert.rejects(restoreEncryptedBackup({ backupPath, dataDirectory: wrongDestination, passphraseFile: wrongPassphraseFile, environment: source.environment }),
      (error) => error instanceof BackupError && error.code === 'backup_authentication_failed');
    assert.equal(lstatSync(wrongDestination, { throwIfNoEntry: false }), undefined);
    assert.deepEqual(readdirSync(root).filter((name) => name.startsWith('.family-os-restore-')), [],
      'wrong passphrase leaves no partial restore directory');

    const tamperedPath = join(root, 'tampered.fosb');
    const tampered = readFileSync(backupPath);
    tampered[45] ^= 0x01;
    writeFileSync(tamperedPath, tampered, { mode: 0o600, flag: 'wx' });
    chmodSync(tamperedPath, 0o600);
    await assert.rejects(restoreEncryptedBackup({ backupPath: tamperedPath, dataDirectory: join(root, 'tampered-restore'), passphraseFile: source.passphraseFile, environment: source.environment }),
      (error) => error instanceof BackupError && error.code === 'backup_authentication_failed');
    assert.equal(lstatSync(join(root, 'tampered-restore'), { throwIfNoEntry: false }), undefined);

    const invalidChecksumPath = join(root, 'invalid-checksum.fosb');
    writeFileSync(invalidChecksumPath, authenticatedBackupWithInvalidFileChecksum(backupBytes), { mode: 0o600, flag: 'wx' });
    chmodSync(invalidChecksumPath, 0o600);
    const invalidChecksumDestination = join(root, 'invalid-checksum-restore');
    await assert.rejects(restoreEncryptedBackup({ backupPath: invalidChecksumPath, dataDirectory: invalidChecksumDestination,
      passphraseFile: source.passphraseFile, environment: source.environment }),
    (error) => error instanceof BackupError && error.code === 'backup_file_checksum_failed');
    assert.equal(lstatSync(invalidChecksumDestination, { throwIfNoEntry: false }), undefined,
      'checksum failure after authenticated extraction never publishes a destination');
    assert.deepEqual(readdirSync(root).filter((name) => name.startsWith('.family-os-restore-')), [],
      'failed extraction cleans its sibling staging directory');

    const sourceCrypto = createPayloadCryptoFromEnvironment(source.environment);
    const sourceDatabaseKey = sourceCrypto.databaseKey();
    let sourceDb;
    try {
      sourceDb = openDatabase(join(source.dataDirectory, 'family-os.sqlite3'), { migrate: false, encryptionKey: sourceDatabaseKey });
      sourceDb.prepare('UPDATE households SET display_name = ? WHERE household_id = ?').run('Changed after snapshot', fixture.householdId);
      assert.equal(sourceDb.prepare('SELECT display_name FROM households WHERE household_id = ?').get(fixture.householdId).display_name,
        'Changed after snapshot');
    } finally {
      closeDatabase(sourceDb);
      sourceDatabaseKey.fill(0);
      sourceCrypto.close();
    }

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
    const wrongDatabaseKey = Buffer.alloc(32, 0x19);
    let db;
    try {
      const restoredDatabasePath = join(restored.dataDirectory, 'family-os.sqlite3');
      assert.throws(() => openDatabase(restoredDatabasePath, { migrate: false, encryptionKey: wrongDatabaseKey }), /key may be incorrect/,
        'the restored SQLite snapshot remains encrypted under its backed-up database key');
      db = openDatabase(restoredDatabasePath, { migrate: false, encryptionKey: databaseKey });
      const principal = resolvePrincipal(db, { userId: fixture.ownerUserId, householdId: fixture.householdId });
      assert.equal(db.prepare('SELECT display_name FROM households WHERE household_id = ?').get(fixture.householdId).display_name,
        'Synthetic Home', 'restore rolls back to the exact pre-change database snapshot');
      const store = createEncryptedArtifactStore(db, { directory: join(restored.dataDirectory, 'artifacts'), cryptor: crypto.cryptor });
      const opened = await store.read(principal, fixture.artifactId);
      assert.deepEqual(opened.bytes, fixture.bytes);
      opened.bytes.fill(0);
    } finally {
      closeDatabase(db);
      databaseKey.fill(0);
      wrongDatabaseKey.fill(0);
      crypto.close();
      fixture.bytes.fill(0);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
