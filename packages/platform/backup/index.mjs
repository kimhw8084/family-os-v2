import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import {
  chmodSync, closeSync, copyFileSync, createReadStream, createWriteStream, existsSync, fchmodSync,
  fstatSync, fsyncSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync,
  linkSync, readdirSync, renameSync, rmSync, unlinkSync, writeSync,
} from 'node:fs';
import { createReadStream as createPromiseReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeDatabase, databaseHealth, openDatabase } from '../db/index.mjs';
import { createPayloadCryptoFromEnvironment } from '../runtime/payload-crypto.mjs';

const BACKUP_MAGIC = Buffer.from('FOSB0001');
const DATA_MAGIC = Buffer.from('FOSDATA1');
const HEADER_BYTES = 8 + 16 + 12;
const TAG_BYTES = 16;
const KDF = Object.freeze({ N: 32_768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const MAX_PASSPHRASE_BYTES = 1024;
const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;
const MAX_FILE_COUNT = 250_000;
const MAX_BACKUP_CONTENT_BYTES = 100 * 1024 * 1024 * 1024;
const MAX_BACKUP_FILE_BYTES = 100 * 1024 * 1024 * 1024;
const ARTIFACT_NAME = /^blob-[0-9a-f-]{36}\.json$/i;
const KEY_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const APP_ROOT = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const SERVICE_LOCK_NAME = '.family-os-running.lock';
const SERVICE_MARKERS = [SERVICE_LOCK_NAME, '.family-os-web.lock', '.family-os-worker.lock'];

export class BackupError extends Error {
  constructor(code = 'backup_failed') {
    super('The private backup operation could not be completed.');
    this.name = 'BackupError';
    this.code = code;
  }
}

function fail(code) { throw new BackupError(code); }

function within(parent, child) {
  const value = relative(resolve(parent), resolve(child));
  return value === '' || (!value.startsWith(`..${sep}`) && value !== '..' && !isAbsolute(value));
}

function checkComponents(path) {
  const absolute = resolve(path);
  const root = parse(absolute).root;
  let cursor = root;
  for (const component of absolute.slice(root.length).split(sep).filter(Boolean)) {
    cursor = join(cursor, component);
    try { if (lstatSync(cursor).isSymbolicLink()) fail('backup_symlink_path'); }
    catch (error) { if (error instanceof BackupError) throw error; if (error.code !== 'ENOENT') fail('backup_path_unavailable'); }
  }
  return absolute;
}

function secureDirectory(path, { exactMode = null, create = false } = {}) {
  const absolute = checkComponents(path);
  if (create) mkdirSync(absolute, { recursive: true, mode: 0o700 });
  let stat;
  try { stat = lstatSync(absolute); } catch { fail('backup_directory_unavailable'); }
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid() ||
      (exactMode !== null ? (stat.mode & 0o777) !== exactMode : (stat.mode & 0o022) !== 0)) fail('backup_directory_unsafe');
  return absolute;
}

function secureFile(path, { exactMode = 0o600 } = {}) {
  const absolute = checkComponents(path);
  let stat;
  try { stat = lstatSync(absolute); } catch { fail('backup_file_unavailable'); }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.uid !== process.getuid() || (stat.mode & 0o777) !== exactMode) fail('backup_file_unsafe');
  return { path: absolute, stat };
}

function requiredAbsolute(value, code) {
  if (typeof value !== 'string' || !isAbsolute(value)) fail(code);
  return resolve(value);
}

function assertOutsidePrivateRoots(path, dataDirectory, extra = []) {
  if (within(APP_ROOT, path) || within(dataDirectory, path) || extra.some((root) => root && within(root, path))) fail('backup_path_must_be_external');
}

function readPassphrase(path, dataDirectory) {
  const { path: file } = secureFile(requiredAbsolute(path, 'backup_passphrase_required'));
  assertOutsidePrivateRoots(file, dataDirectory);
  const bytes = readFileSync(file);
  let length = bytes.length;
  if (length > 0 && bytes[length - 1] === 10) length -= 1;
  if (length > 0 && bytes[length - 1] === 13) length -= 1;
  if (length < 32 || length > MAX_PASSPHRASE_BYTES || bytes.subarray(0, length).includes(0) || bytes.subarray(0, length).includes(10) || bytes.subarray(0, length).includes(13)) {
    bytes.fill(0);
    fail('backup_passphrase_invalid');
  }
  const passphrase = Buffer.from(bytes.subarray(0, length));
  bytes.fill(0);
  return passphrase;
}

function deriveKey(passphrase, salt) {
  try { return scryptSync(passphrase, salt, 32, KDF); }
  catch { fail('backup_key_derivation_failed'); }
}

function sha256File(path) {
  return new Promise((resolveHash, reject) => {
    const hash = createHash('sha256');
    const input = createReadStream(path);
    input.on('data', (chunk) => hash.update(chunk));
    input.on('error', reject);
    input.on('end', () => resolveHash(hash.digest('hex')));
  });
}

function copyOwnedRegularFile(source, destination) {
  secureFile(source);
  try { copyFileSync(source, destination, 1); } catch { fail('backup_copy_failed'); }
  const fd = openSync(destination, 'r+');
  try {
    fchmodSync(fd, 0o600);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o600) fail('backup_staged_file_unsafe');
    fsyncSync(fd);
  } finally { closeSync(fd); }
}

function copyArtifactDirectory(source, destination) {
  mkdirSync(destination, { mode: 0o700 });
  if (!existsSync(source)) return;
  secureDirectory(source, { exactMode: 0o700 });
  for (const name of readdirSync(source).sort()) {
    if (!ARTIFACT_NAME.test(name)) fail('backup_artifact_name_invalid');
    copyOwnedRegularFile(join(source, name), join(destination, name));
  }
}

function verifyArtifactInventory(db, directory) {
  const expected = db.prepare(`SELECT file_name FROM encrypted_artifact_blobs WHERE storage_state = 'present' ORDER BY file_name`).all().map((row) => row.file_name);
  const actual = existsSync(directory) ? readdirSync(directory).sort() : [];
  if (actual.some((name) => !ARTIFACT_NAME.test(name)) || JSON.stringify(expected) !== JSON.stringify(actual)) fail('backup_artifact_inventory_mismatch');
}

function processIsAlive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) {
    if (error.code === 'ESRCH') return false;
    if (error.code === 'EPERM') return true;
    throw error;
  }
}

/** Remove only well-formed private backup staging directories whose recorded PID is no longer running. */
export function cleanupInterruptedBackupStaging(dataDirectory, { pidIsAlive = processIsAlive } = {}) {
  const data = secureDirectory(requiredAbsolute(dataDirectory, 'backup_data_directory_required'), { exactMode: 0o700 });
  let removed = 0;
  for (const name of readdirSync(data)) {
    const match = /^\.family-os-(?:backup-stage|backup-verify|restore)-(\d+)-[A-Za-z0-9_-]{1,32}$/.exec(name);
    if (!match) continue;
    const pid = Number(match[1]);
    if (!Number.isSafeInteger(pid) || pid < 1 || pidIsAlive(pid)) continue;
    const path = join(data, name);
    const stat = lstatSync(path);
    if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o700) {
      fail('backup_staged_directory_unsafe');
    }
    rmSync(path, { recursive: true, force: false });
    removed += 1;
  }
  return removed;
}

function validateManifest(value) {
  const exact = ['version', 'createdAt', 'activeKeyId', 'databaseKeyId', 'keyIds', 'files'];
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join(',') !== exact.sort().join(',')) fail('backup_manifest_invalid');
  if (value.version !== 1 || typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt)) ||
      typeof value.activeKeyId !== 'string' || !KEY_ID.test(value.activeKeyId) || typeof value.databaseKeyId !== 'string' || !KEY_ID.test(value.databaseKeyId) ||
      !Array.isArray(value.keyIds) || value.keyIds.length < 2 || value.keyIds.length > 32 || new Set(value.keyIds).size !== value.keyIds.length ||
      value.keyIds.some((id) => typeof id !== 'string' || !KEY_ID.test(id)) || !value.keyIds.includes(value.activeKeyId) || !value.keyIds.includes(value.databaseKeyId) ||
      value.activeKeyId === value.databaseKeyId || !Array.isArray(value.files) || value.files.length < value.keyIds.length + 1 || value.files.length > MAX_FILE_COUNT) fail('backup_manifest_invalid');
  let total = 0;
  const names = new Set();
  for (const file of value.files) {
    if (!file || typeof file !== 'object' || Array.isArray(file) || Object.keys(file).sort().join(',') !== 'path,sha256,size' ||
        typeof file.path !== 'string' || names.has(file.path) || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > MAX_BACKUP_FILE_BYTES ||
        typeof file.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(file.sha256)) fail('backup_manifest_invalid');
    const allowedPath = file.path === 'family-os.sqlite3' ||
      (file.path.startsWith('artifacts/') && ARTIFACT_NAME.test(file.path.slice('artifacts/'.length))) ||
      (file.path.startsWith('keyring/') && KEY_ID.test(file.path.slice('keyring/'.length, -'.key.json'.length)) && file.path.endsWith('.key.json'));
    if (!allowedPath || (file.path.startsWith('keyring/') && !value.keyIds.includes(file.path.slice('keyring/'.length, -'.key.json'.length)))) fail('backup_manifest_path_invalid');
    names.add(file.path);
    total += file.size;
    if (!Number.isSafeInteger(total) || total > MAX_BACKUP_CONTENT_BYTES) fail('backup_manifest_too_large');
  }
  if (!names.has('family-os.sqlite3') || value.keyIds.some((id) => !names.has(`keyring/${id}.key.json`))) fail('backup_manifest_incomplete');
  return { ...value, totalBytes: total };
}

function listStagedFiles(staging) {
  const files = [];
  const walk = (directory, prefix) => {
    for (const name of readdirSync(directory).sort()) {
      const path = join(directory, name);
      const relativeName = prefix ? `${prefix}/${name}` : name;
      const stat = lstatSync(path);
      if (stat.isSymbolicLink() || stat.uid !== process.getuid()) fail('backup_staged_file_unsafe');
      if (stat.isDirectory()) walk(path, relativeName);
      else if (stat.isFile() && stat.nlink === 1 && (stat.mode & 0o777) === 0o600) files.push({ path: relativeName, absolutePath: path, size: stat.size });
      else fail('backup_staged_file_unsafe');
    }
  };
  walk(staging, '');
  if (files.length > MAX_FILE_COUNT) fail('backup_too_many_files');
  let total = 0;
  for (const file of files) {
    total += file.size;
    if (!Number.isSafeInteger(total) || total > MAX_BACKUP_CONTENT_BYTES) fail('backup_too_large');
    file.sha256 = undefined;
  }
  return files;
}

async function archiveStream(staging, manifest) {
  async function* chunks() {
    const manifestBytes = Buffer.from(JSON.stringify(manifest), 'utf8');
    if (manifestBytes.length > MAX_MANIFEST_BYTES) fail('backup_manifest_too_large');
    const length = Buffer.alloc(4);
    length.writeUInt32BE(manifestBytes.length);
    yield DATA_MAGIC;
    yield length;
    yield manifestBytes;
    for (const item of manifest.files) {
      for await (const chunk of createPromiseReadStream(join(staging, item.path))) yield chunk;
    }
  }
  return Readable.from(chunks());
}

function outputTemporaryPath(destination) {
  const folder = secureDirectory(dirname(destination));
  const temporary = join(folder, `.${destination.split(sep).at(-1)}.${process.pid}.${randomBytes(8).toString('hex')}.tmp`);
  const descriptor = openSync(temporary, 'wx', 0o600);
  try { fchmodSync(descriptor, 0o600); fsyncSync(descriptor); } finally { closeSync(descriptor); }
  return temporary;
}

async function encryptArchive(staging, manifest, destination, passphrase) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = deriveKey(passphrase, salt);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const temporary = outputTemporaryPath(destination);
  try {
    const headerFd = openSync(temporary, 'r+');
    try { writeSync(headerFd, Buffer.concat([BACKUP_MAGIC, salt, iv]), 0, HEADER_BYTES, 0); fsyncSync(headerFd); } finally { closeSync(headerFd); }
    await pipeline(await archiveStream(staging, manifest), cipher, createWriteStream(temporary, { flags: 'a', mode: 0o600 }));
    const tagFd = openSync(temporary, 'a');
    try { writeSync(tagFd, cipher.getAuthTag()); fsyncSync(tagFd); } finally { closeSync(tagFd); }
    try { linkSync(temporary, destination); unlinkSync(temporary); }
    catch (error) { if (error.code === 'EEXIST') fail('backup_destination_exists'); throw error; }
    const final = secureFile(destination);
    return { path: final.path, bytes: final.stat.size, fileCount: manifest.files.length, createdAt: manifest.createdAt, keyIds: manifest.keyIds };
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw new BackupError('backup_encryption_failed');
  } finally {
    key.fill(0);
    try { rmSync(temporary, { force: true }); } catch {}
  }
}

/** Create a passphrase-encrypted offline snapshot. The supported private start script holds a lock while services run. */
export async function createEncryptedBackup({ dataDirectory, backupPath, passphraseFile, environment = process.env, now = () => new Date().toISOString() }) {
  const data = secureDirectory(requiredAbsolute(dataDirectory, 'backup_data_directory_required'), { exactMode: 0o700 });
  if (SERVICE_MARKERS.some((name) => existsSync(join(data, name)))) fail('backup_services_running');
  const destination = requiredAbsolute(backupPath, 'backup_destination_required');
  assertOutsidePrivateRoots(destination, data, [environment.FAMILY_OS_KEY_DIRECTORY, passphraseFile]);
  secureDirectory(dirname(destination));
  if (existsSync(destination)) fail('backup_destination_exists');
  const passphrase = readPassphrase(passphraseFile, data);
  let settings;
  let staging;
  try {
    cleanupInterruptedBackupStaging(data);
    settings = createPayloadCryptoFromEnvironment(environment);
    // Staging includes raw keyring files, so keep it on the owner-protected data volume rather than a generic OS temp volume.
    staging = mkdtempSync(join(data, `.family-os-backup-stage-${process.pid}-`));
    chmodSync(staging, 0o700);
    const databasePath = join(data, 'family-os.sqlite3');
    const databaseStat = secureFile(databasePath);
    const databaseKey = settings.databaseKey();
    let db;
    try {
      db = openDatabase(databasePath, { migrate: false, encryptionKey: databaseKey });
      const check = db.pragma('wal_checkpoint(TRUNCATE)')[0];
      if (!check || check.busy !== 0) fail('backup_checkpoint_busy');
      const snapshot = db.transaction(() => {
        verifyArtifactInventory(db, join(data, 'artifacts'));
        copyOwnedRegularFile(databasePath, join(staging, 'family-os.sqlite3'));
        copyArtifactDirectory(join(data, 'artifacts'), join(staging, 'artifacts'));
      });
      snapshot.exclusive();
      const health = databaseHealth(db);
      if (!health.ok) fail('backup_database_check_failed');
    } finally {
      closeDatabase(db);
      databaseKey.fill(0);
    }
    if (databaseStat.stat.size < 4096) fail('backup_database_invalid');
    const snapshotKey = settings.databaseKey();
    let snapshotDb;
    try {
      snapshotDb = openDatabase(join(staging, 'family-os.sqlite3'), { migrate: false, encryptionKey: snapshotKey });
      if (!databaseHealth(snapshotDb).ok || snapshotDb.prepare('PRAGMA foreign_key_check').all().length > 0) fail('backup_snapshot_check_failed');
    } finally { closeDatabase(snapshotDb); snapshotKey.fill(0); }

    mkdirSync(join(staging, 'keyring'), { mode: 0o700 });
    secureDirectory(environment.FAMILY_OS_KEY_DIRECTORY, { exactMode: 0o700 });
    for (const keyId of settings.settings.keyIds) {
      copyOwnedRegularFile(join(settings.settings.directory, `${keyId}.key.json`), join(staging, 'keyring', `${keyId}.key.json`));
    }
    const stagedFiles = listStagedFiles(staging);
    const files = [];
    for (const item of stagedFiles) files.push({ path: item.path, size: item.size, sha256: await sha256File(item.absolutePath) });
    const manifest = {
      version: 1, createdAt: now(), activeKeyId: settings.settings.activeKeyId,
      databaseKeyId: settings.settings.databaseKeyId, keyIds: [...settings.settings.keyIds], files,
    };
    validateManifest(manifest);
    return await encryptArchive(staging, manifest, destination, passphrase);
  } finally {
    settings?.close();
    passphrase.fill(0);
    if (staging) rmSync(staging, { recursive: true, force: true });
  }
}

function readFully(fd, buffer, position) {
  let offset = 0;
  while (offset < buffer.length) {
    const count = readSync(fd, buffer, offset, buffer.length - offset, position + offset);
    if (count === 0) fail('backup_archive_truncated');
    offset += count;
  }
  return buffer;
}

function readExact(fd, positionState, length) {
  const value = Buffer.alloc(length);
  readFully(fd, value, positionState.position);
  positionState.position += length;
  return value;
}

function writeAll(fd, bytes) {
  let offset = 0;
  while (offset < bytes.length) offset += writeSync(fd, bytes, offset, bytes.length - offset);
}

function extractArchive(archivePath, staging) {
  const fd = openSync(archivePath, 'r');
  let position = 0;
  try {
    const state = { position };
    const magic = readExact(fd, state, DATA_MAGIC.length);
    if (!magic.equals(DATA_MAGIC)) fail('backup_archive_invalid');
    const manifestLength = readExact(fd, state, 4).readUInt32BE(0);
    if (manifestLength < 2 || manifestLength > MAX_MANIFEST_BYTES) fail('backup_manifest_invalid');
    let manifest;
    try { manifest = validateManifest(JSON.parse(readExact(fd, state, manifestLength).toString('utf8'))); }
    catch (error) { if (error instanceof BackupError) throw error; fail('backup_manifest_invalid'); }

    mkdirSync(join(staging, 'artifacts'), { mode: 0o700 });
    mkdirSync(join(staging, 'keyring'), { mode: 0o700 });
    for (const item of manifest.files) {
      const target = join(staging, item.path);
      const expectedPrefix = `${staging}${sep}`;
      if (!target.startsWith(expectedPrefix)) fail('backup_manifest_path_invalid');
      const targetFd = openSync(target, 'wx', 0o600);
      const hash = createHash('sha256');
      try {
        fchmodSync(targetFd, 0o600);
        let remaining = item.size;
        while (remaining > 0) {
          const length = Math.min(1024 * 1024, remaining);
          const chunk = readExact(fd, state, length);
          hash.update(chunk);
          writeAll(targetFd, chunk);
          remaining -= length;
        }
        fsyncSync(targetFd);
      } finally { closeSync(targetFd); }
      if (hash.digest('hex') !== item.sha256) fail('backup_file_checksum_failed');
    }
    const extra = Buffer.alloc(1);
    if (readSync(fd, extra, 0, 1, state.position) !== 0) fail('backup_archive_trailing_data');
    return manifest;
  } finally { closeSync(fd); }
}

async function decryptBackup(backup, staging, passphrase) {
  const opened = secureFile(backup);
  if (opened.stat.size < HEADER_BYTES + TAG_BYTES + DATA_MAGIC.length + 5 || opened.stat.size > MAX_BACKUP_CONTENT_BYTES + MAX_MANIFEST_BYTES + HEADER_BYTES + TAG_BYTES + 64) fail('backup_size_invalid');
  const fd = openSync(backup, 'r');
  let descriptor;
  const salt = Buffer.alloc(16);
  const iv = Buffer.alloc(12);
  try {
    const stat = fstatSync(fd);
    if (stat.dev !== opened.stat.dev || stat.ino !== opened.stat.ino || stat.nlink !== 1) fail('backup_file_replaced');
    const magic = Buffer.alloc(BACKUP_MAGIC.length);
    readFully(fd, magic, 0);
    if (!magic.equals(BACKUP_MAGIC)) fail('backup_format_unsupported');
    readFully(fd, salt, BACKUP_MAGIC.length);
    readFully(fd, iv, BACKUP_MAGIC.length + salt.length);
    const tag = Buffer.alloc(TAG_BYTES);
    readFully(fd, tag, stat.size - TAG_BYTES);
    const key = deriveKey(passphrase, salt);
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    key.fill(0);
    const archivePath = join(staging, 'payload.bin');
    descriptor = openSync(archivePath, 'wx', 0o600);
    fchmodSync(descriptor, 0o600);
    closeSync(descriptor);
    descriptor = undefined;
    const input = createReadStream(backup, { fd, autoClose: false, start: HEADER_BYTES, end: stat.size - TAG_BYTES - 1 });
    await pipeline(input, decipher, createWriteStream(archivePath, { flags: 'w', mode: 0o600 }));
    return archivePath;
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw new BackupError('backup_authentication_failed');
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
    closeSync(fd);
    salt.fill(0);
    iv.fill(0);
  }
}

function verifyRestoredDatabase(staging, manifest, environment) {
  const keyDirectory = join(staging, 'keyring');
  for (const keyId of manifest.keyIds) secureFile(join(keyDirectory, `${keyId}.key.json`));
  const runtimeEnvironment = {
    ...environment,
    FAMILY_OS_KEY_DIRECTORY: keyDirectory,
    FAMILY_OS_ACTIVE_KEY_ID: manifest.activeKeyId,
    FAMILY_OS_DATABASE_KEY_ID: manifest.databaseKeyId,
    FAMILY_OS_KEY_IDS: manifest.keyIds.join(','),
  };
  const payloadCrypto = createPayloadCryptoFromEnvironment(runtimeEnvironment);
  const databaseKey = payloadCrypto.databaseKey();
  let db;
  try {
    db = openDatabase(join(staging, 'family-os.sqlite3'), { migrate: false, encryptionKey: databaseKey });
    if (!databaseHealth(db).ok) fail('restore_database_check_failed');
    if (db.prepare('PRAGMA foreign_key_check').all().length > 0) fail('restore_foreign_key_check_failed');
    const blobs = db.prepare(`SELECT file_name FROM encrypted_artifact_blobs WHERE storage_state = 'present' ORDER BY file_name`).all().map((row) => row.file_name);
    const actual = readdirSync(join(staging, 'artifacts')).sort();
    if (JSON.stringify(blobs) !== JSON.stringify(actual)) fail('restore_artifact_inventory_mismatch');
    if (actual.some((name) => !ARTIFACT_NAME.test(name))) fail('restore_artifact_inventory_invalid');
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw new BackupError('restore_database_check_failed');
  } finally {
    closeDatabase(db);
    databaseKey.fill(0);
    payloadCrypto.close();
  }
}

/** Restore to a new, empty data directory and verify keyring, encrypted SQLite, foreign keys, and artifact inventory. */
export async function restoreEncryptedBackup({ backupPath, dataDirectory, passphraseFile, environment = process.env }) {
  const backup = requiredAbsolute(backupPath, 'backup_file_required');
  secureFile(backup);
  const destination = requiredAbsolute(dataDirectory, 'restore_directory_required');
  if (within(APP_ROOT, destination) || within(backup, destination) || (environment.FAMILY_OS_KEY_DIRECTORY && within(environment.FAMILY_OS_KEY_DIRECTORY, destination))) fail('restore_path_must_be_external');
  const parent = secureDirectory(dirname(destination));
  if (existsSync(destination)) fail('restore_destination_exists');
  const passphrase = readPassphrase(passphraseFile, destination);
  const staging = join(parent, `.family-os-restore-${process.pid}-${randomBytes(8).toString('hex')}`);
  mkdirSync(staging, { mode: 0o700 });
  chmodSync(staging, 0o700);
  try {
    const archivePath = await decryptBackup(backup, staging, passphrase);
    const manifest = extractArchive(archivePath, staging);
    rmSync(archivePath, { force: true });
    verifyRestoredDatabase(staging, manifest, environment);
    for (const path of ['artifacts', 'keyring']) secureDirectory(join(staging, path), { exactMode: 0o700 });
    for (const item of manifest.files) secureFile(join(staging, item.path));
    renameSync(staging, destination);
    return { dataDirectory: destination, restoredAt: new Date().toISOString(), fileCount: manifest.files.length, keyIds: manifest.keyIds };
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw new BackupError('restore_failed');
  } finally {
    passphrase.fill(0);
    rmSync(staging, { recursive: true, force: true });
  }
}

