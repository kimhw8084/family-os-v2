import assert from 'node:assert/strict';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  acquireBackupConfigurationLock, acquireScheduledBackupLock, assertNoBackupConfigurationLock,
  FAMILY_OS_BACKUP_CONFIGURATION_LOCK_NAME, FAMILY_OS_BACKUP_LOCK_NAME, waitForScheduledBackup,
} from '../../packages/platform/backup/schedule-lock.mjs';
import {
  cleanupInterruptedBackupArchives, pruneScheduledBackups, runScheduledBackup,
  validateScheduledBackupDestination, waitForServiceLauncherReady,
} from '../../packages/platform/backup/scheduled-runner.mjs';
import { cleanupInterruptedBackupStaging, createEncryptedBackup, restoreEncryptedBackup } from '../../packages/platform/backup/index.mjs';
import { createKeyFile } from '../../packages/platform/crypto/index.mjs';
import { createHousehold } from '../../packages/platform/household/index.mjs';
import { resolvePrincipal } from '../../packages/platform/authz/index.mjs';
import { closeDatabase, openDatabase } from '../../packages/platform/db/index.mjs';
import { createPayloadCryptoFromEnvironment } from '../../packages/platform/runtime/payload-crypto.mjs';

const SCRIPT = '/synthetic/scheduled-backup.mjs';
const OWNER_TIME = '2026-12-03T03:15:00.000Z';

function privateRoot() {
  const path = mkdtempSync(join(realpathSync(tmpdir()), 'family-os-scheduled-backup-test-'));
  chmodSync(path, 0o700);
  return path;
}

function directory(path) {
  mkdirSync(path, { mode: 0o700 });
  chmodSync(path, 0o700);
  return path;
}

test('backup lock creation is private and release is owned by the creating process', async () => {
  const root = privateRoot();
  const dataDirectory = directory(join(root, 'data'));
  const processProbe = (pid, script) => pid === process.pid && script === SCRIPT ? 'active' : 'dead';
  try {
    const lock = await acquireScheduledBackupLock(dataDirectory, { scriptPath: SCRIPT, processProbe });
    const stat = lstatSync(lock.path);
    const ownerStat = lstatSync(join(lock.path, 'owner.json'));
    const owner = JSON.parse(readFileSync(join(lock.path, 'owner.json'), 'utf8'));
    assert.equal(stat.mode & 0o777, 0o700);
    assert.equal(ownerStat.mode & 0o777, 0o600);
    assert.deepEqual(owner, { version: 1, pid: process.pid, script: SCRIPT });
    lock.release();
    assert.equal(existsSync(lock.path), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('backup configuration guard serializes schedule changes and blocks a new snapshot', async () => {
  const root = privateRoot();
  const dataDirectory = directory(join(root, 'data'));
  const guard = acquireBackupConfigurationLock(dataDirectory);
  try {
    assert.equal(guard.path, join(dataDirectory, FAMILY_OS_BACKUP_CONFIGURATION_LOCK_NAME));
    assert.equal(lstatSync(guard.path).mode & 0o777, 0o600);
    assert.throws(() => acquireBackupConfigurationLock(dataDirectory), (error) => error.code === 'backup_configuration_lock_active');
    await assert.rejects(runScheduledBackup({
      dataDirectory,
      environment: {},
      validateDestination: () => assert.fail('runner must stop before destination work during a configuration change'),
    }), (error) => error.code === 'backup_configuration_lock_active');
    assert.equal(existsSync(guard.path), true);
  } finally {
    guard.release();
    rmSync(root, { recursive: true, force: true });
  }
});

test('scheduled backup owns the configuration guard before destination validation', async () => {
  const root = privateRoot();
  const dataDirectory = directory(join(root, 'data'));
  try {
    await assert.rejects(runScheduledBackup({
      dataDirectory,
      environment: {},
      validateDestination: () => {
        assert.throws(() => acquireBackupConfigurationLock(dataDirectory), (error) => error.code === 'backup_configuration_lock_active');
        throw new Error('synthetic_destination_stop');
      },
    }), /synthetic_destination_stop/);
    assert.equal(existsSync(join(dataDirectory, FAMILY_OS_BACKUP_CONFIGURATION_LOCK_NAME)), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('stale backup configuration guards fail closed without unlinking a possible replacement', () => {
  const root = privateRoot();
  const dataDirectory = directory(join(root, 'data'));
  const guardPath = join(dataDirectory, FAMILY_OS_BACKUP_CONFIGURATION_LOCK_NAME);
  writeFileSync(guardPath, '2000000000\n', { mode: 0o600 });
  chmodSync(guardPath, 0o600);
  try {
    assert.throws(() => assertNoBackupConfigurationLock(dataDirectory), (error) => error.code === 'backup_configuration_lock_stale');
    assert.throws(() => acquireBackupConfigurationLock(dataDirectory), (error) => error.code === 'backup_configuration_lock_stale');
    assert.equal(existsSync(guardPath), true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('service startup waits for a live scheduled snapshot and removes only a dead-owner lock', async () => {
  const root = privateRoot();
  const dataDirectory = directory(join(root, 'data'));
  const lockDirectory = directory(join(dataDirectory, FAMILY_OS_BACKUP_LOCK_NAME));
  writeFileSync(join(lockDirectory, 'owner.json'), `${JSON.stringify({ version: 1, pid: 45123, script: SCRIPT })}\n`, { mode: 0o600 });
  chmodSync(join(lockDirectory, 'owner.json'), 0o600);
  let probes = 0;
  try {
    await waitForScheduledBackup(dataDirectory, {
      scriptPath: SCRIPT,
      processProbe: () => (++probes < 3 ? 'active' : 'dead'),
      sleep: async () => {},
    });
    assert.equal(probes, 3);
    assert.equal(existsSync(lockDirectory), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('service startup bounds its wait for a live but wedged backup process', async () => {
  const root = privateRoot();
  const dataDirectory = directory(join(root, 'data'));
  const lockDirectory = directory(join(dataDirectory, FAMILY_OS_BACKUP_LOCK_NAME));
  writeFileSync(join(lockDirectory, 'owner.json'), `${JSON.stringify({ version: 1, pid: 45123, script: SCRIPT })}\n`, { mode: 0o600 });
  chmodSync(join(lockDirectory, 'owner.json'), 0o600);
  let elapsed = 0;
  try {
    await assert.rejects(waitForScheduledBackup(dataDirectory, {
      scriptPath: SCRIPT,
      processProbe: () => 'active',
      pollMs: 10,
      timeoutMs: 25,
      now: () => elapsed,
      sleep: async (ms) => { elapsed += ms; },
    }), (error) => error.code === 'backup_lock_wait_timeout');
    assert.equal(existsSync(lockDirectory), true, 'an active or unknown owner lock remains fail-closed');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('unsafe backup locks fail closed instead of allowing a concurrent app start', async () => {
  const root = privateRoot();
  const dataDirectory = directory(join(root, 'data'));
  const lockDirectory = directory(join(dataDirectory, FAMILY_OS_BACKUP_LOCK_NAME));
  writeFileSync(join(lockDirectory, 'owner.json'), `${JSON.stringify({ version: 1, pid: 45123, script: SCRIPT })}\n`, { mode: 0o600 });
  chmodSync(join(lockDirectory, 'owner.json'), 0o600);
  try {
    await assert.rejects(waitForScheduledBackup(dataDirectory, {
      scriptPath: SCRIPT, processProbe: () => 'other', sleep: async () => {},
    }), /backup_lock_pid_reused/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('stale private backup staging is cleaned only when its owner PID is confirmed absent', () => {
  const root = privateRoot();
  const dataDirectory = directory(join(root, 'data'));
  const stale = directory(join(dataDirectory, '.family-os-backup-stage-45123-ABC123'));
  const active = directory(join(dataDirectory, '.family-os-backup-verify-45124-ABC123'));
  writeFileSync(join(stale, 'key.json'), 'synthetic key fixture', { mode: 0o600 });
  chmodSync(join(stale, 'key.json'), 0o600);
  try {
    assert.equal(cleanupInterruptedBackupStaging(dataDirectory, { pidIsAlive: (pid) => pid === 45124 }), 1);
    assert.equal(existsSync(stale), false);
    assert.equal(existsSync(active), true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('stale encrypted archive temporaries are removed only for confirmed dead owners', () => {
  const root = privateRoot();
  const backupDirectory = directory(join(root, 'backups'));
  const stale = join(backupDirectory, '.family-os-20261203T031542Z.fosb.45123.0123456789abcdef.tmp');
  const active = join(backupDirectory, '.family-os-20261203T031543Z.fosb.45124.0123456789abcdef.tmp');
  writeFileSync(stale, 'encrypted partial', { mode: 0o600 });
  chmodSync(stale, 0o600);
  writeFileSync(active, 'encrypted active', { mode: 0o600 });
  chmodSync(active, 0o600);
  try {
    assert.equal(cleanupInterruptedBackupArchives(backupDirectory, { pidIsAlive: (pid) => pid === 45124 }), 1);
    assert.equal(existsSync(stale), false);
    assert.equal(existsSync(active), true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('startup does not signal the supervised launcher until its cleanup trap is ready', async () => {
  let inspections = 0;
  const state = await waitForServiceLauncherReady('/synthetic/data', {
    timeoutMs: 100,
    pollMs: 10,
    inspect: () => ({ ready: ++inspections >= 3, pid: 45123 }),
    sleep: async () => {},
  });
  assert.equal(state.ready, true);
  assert.equal(inspections, 3);
});

test('startup fails safely when a launcher never installs its cleanup trap', async () => {
  let elapsed = 0;
  await assert.rejects(waitForServiceLauncherReady('/synthetic/data', {
    timeoutMs: 20,
    pollMs: 10,
    now: () => elapsed,
    inspect: () => ({ ready: false, pid: 45123 }),
    sleep: async (ms) => { elapsed += ms; },
  }), (error) => error.code === 'backup_service_start_timeout');
});

test('scheduled backup requires an owner-only destination on a separate mounted filesystem', () => {
  const root = privateRoot();
  const dataDirectory = directory(join(root, 'data'));
  const keyDirectory = directory(join(root, 'keys'));
  const backupDirectory = directory(join(root, 'backups'));
  const passphraseFile = join(root, 'passphrase.txt');
  writeFileSync(passphraseFile, 'synthetic backup passphrase with enough entropy\n', { mode: 0o600 });
  chmodSync(passphraseFile, 0o600);
  try {
    assert.throws(() => validateScheduledBackupDestination({ dataDirectory, keyDirectory, backupDirectory, passphraseFile }), /separate_volume/);
    assert.throws(() => validateScheduledBackupDestination({ dataDirectory, keyDirectory, backupDirectory: root, passphraseFile }), /must_be_external/);
    const link = join(root, 'backup-link');
    symlinkSync(backupDirectory, link);
    assert.throws(() => validateScheduledBackupDestination({ dataDirectory, keyDirectory, backupDirectory: link, passphraseFile }));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('scheduled orchestration holds the startup gate through snapshot verification and service recovery', async () => {
  const root = privateRoot();
  const dataDirectory = directory(join(root, 'data'));
  const backupDirectory = directory(join(root, 'backups'));
  const keyDirectory = directory(join(root, 'keys'));
  const passphraseFile = join(root, 'passphrase.txt');
  writeFileSync(passphraseFile, 'synthetic backup passphrase with enough entropy\n', { mode: 0o600 });
  chmodSync(passphraseFile, 0o600);
  const events = [];
  try {
    const result = await runScheduledBackup({
      dataDirectory, backupDirectory, passphraseFile,
      environment: { FAMILY_OS_KEY_DIRECTORY: keyDirectory, FAMILY_OS_PORT: '4321' },
      now: () => new Date(OWNER_TIME),
      validateDestination: () => backupDirectory,
      acquireLock: async () => ({ release: () => events.push('release') }),
      serviceLoaded: () => { events.push('loaded'); return true; },
      stopService: () => { events.push('stop'); return true; },
      waitForServiceLock: async () => { events.push('service-stopped'); return true; },
      makeBackup: async ({ backupPath }) => { events.push('backup'); return { path: backupPath, bytes: 100, fileCount: 4 }; },
      verifyBackup: async () => { events.push('restore-verify'); },
      prune: () => { events.push('prune'); return 0; },
      waitForService: async () => {
        events.push('service-healthy');
        assert.throws(() => acquireBackupConfigurationLock(dataDirectory), (error) => error.code === 'backup_configuration_lock_active');
        return true;
      },
      log: (event) => events.push(event),
    });
    assert.match(result.path, /family-os-20261203T031500Z\.fosb$/);
    assert.deepEqual(events, [
      'backup_started', 'loaded', 'stop', 'service-stopped', 'backup', 'restore-verify', 'prune',
      'backup_verified', 'release', 'service-healthy', 'service_restarted',
    ]);
    assert.equal(existsSync(join(dataDirectory, FAMILY_OS_BACKUP_CONFIGURATION_LOCK_NAME)), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('backup destination identity is rechecked and a fallback-path archive is removed before prune', async () => {
  const root = privateRoot();
  const dataDirectory = directory(join(root, 'data'));
  const backupDirectory = directory(join(root, 'backups'));
  const movedDirectory = join(root, 'backups-mounted-volume');
  const keyDirectory = directory(join(root, 'keys'));
  const passphraseFile = join(root, 'passphrase.txt');
  writeFileSync(passphraseFile, 'synthetic backup passphrase with enough entropy\n', { mode: 0o600 });
  chmodSync(passphraseFile, 0o600);
  try {
    writeFileSync(join(backupDirectory, 'family-os-20261201T000000Z.fosb'), 'older verified archive', { mode: 0o600 });
    chmodSync(join(backupDirectory, 'family-os-20261201T000000Z.fosb'), 0o600);
    await assert.rejects(runScheduledBackup({
      dataDirectory, backupDirectory, passphraseFile,
      environment: { FAMILY_OS_KEY_DIRECTORY: keyDirectory },
      now: () => new Date(OWNER_TIME),
      validateDestination: () => backupDirectory,
      acquireLock: async () => ({ release() {} }),
      serviceLoaded: () => false,
      stopService: () => false,
      makeBackup: async ({ backupPath }) => {
        renameSync(backupDirectory, movedDirectory);
        directory(backupDirectory);
        writeFileSync(backupPath, 'unverified fallback archive', { mode: 0o600 });
        chmodSync(backupPath, 0o600);
        return { path: backupPath, bytes: 26, fileCount: 1 };
      },
      verifyBackup: async () => assert.fail('restore verification must not read from a replaced mountpoint'),
      prune: () => assert.fail('retention must not run on a replaced mountpoint'),
    }), (error) => error.code === 'backup_destination_identity_changed');
    assert.equal(existsSync(join(backupDirectory, 'family-os-20261203T031500Z.fosb')), false);
    assert.equal(existsSync(join(movedDirectory, 'family-os-20261201T000000Z.fosb')), true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('scheduled archive timestamp is second-precise even when the clock has milliseconds', async () => {
  const root = privateRoot();
  const dataDirectory = directory(join(root, 'data'));
  const backupDirectory = directory(join(root, 'backups'));
  const keyDirectory = directory(join(root, 'keys'));
  const passphraseFile = join(root, 'passphrase.txt');
  writeFileSync(passphraseFile, 'synthetic backup passphrase with enough entropy\n', { mode: 0o600 });
  chmodSync(passphraseFile, 0o600);
  try {
    const result = await runScheduledBackup({
      dataDirectory, backupDirectory, passphraseFile,
      environment: { FAMILY_OS_KEY_DIRECTORY: keyDirectory, FAMILY_OS_PORT: '4321' },
      now: () => new Date('2026-12-03T03:15:42.437Z'),
      validateDestination: () => backupDirectory,
      acquireLock: async () => ({ release() {} }),
      serviceLoaded: () => false,
      stopService: () => false,
      makeBackup: async ({ backupPath }) => ({ path: backupPath, bytes: 0, fileCount: 0 }),
      verifyBackup: async () => {},
      prune: () => 0,
    });
    assert.match(result.path, /family-os-20261203T031542Z\.fosb$/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('backup failure still releases the startup gate and restarts the previously loaded service', async () => {
  const root = privateRoot();
  const dataDirectory = directory(join(root, 'data'));
  const backupDirectory = directory(join(root, 'backups'));
  const keyDirectory = directory(join(root, 'keys'));
  const passphraseFile = join(root, 'passphrase.txt');
  writeFileSync(passphraseFile, 'synthetic backup passphrase with enough entropy\n', { mode: 0o600 });
  chmodSync(passphraseFile, 0o600);
  const events = [];
  try {
    await assert.rejects(runScheduledBackup({
      dataDirectory, backupDirectory, passphraseFile,
      environment: { FAMILY_OS_KEY_DIRECTORY: keyDirectory, FAMILY_OS_PORT: '4321' },
      validateDestination: () => backupDirectory,
      acquireLock: async () => ({ release: () => events.push('release') }),
      serviceLoaded: () => true,
      stopService: () => true,
      waitForServiceLock: async () => true,
      makeBackup: async () => { throw Object.assign(new Error('synthetic failure'), { code: 'backup_test_failure' }); },
      verifyBackup: async () => assert.fail('verification must not run after backup failure'),
      prune: () => assert.fail('retention must not run after backup failure'),
      waitForService: async () => { events.push('service-healthy'); return true; },
      log: (event) => events.push(event),
    }), (error) => error.code === 'backup_test_failure');
    assert.deepEqual(events, ['backup_started', 'backup_failed', 'release', 'service-healthy', 'service_restarted']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('scheduled encrypted snapshot restore is an isolated rollback target and retention keeps the newest 30', async () => {
  const root = privateRoot();
  const dataDirectory = directory(join(root, 'data'));
  const keyDirectory = directory(join(root, 'keys'));
  const backupDirectory = directory(join(root, 'backups'));
  const passphraseFile = join(root, 'passphrase.txt');
  writeFileSync(passphraseFile, 'synthetic backup passphrase with enough entropy\n', { mode: 0o600 });
  chmodSync(passphraseFile, 0o600);
  createKeyFile(join(keyDirectory, 'payload-v1.key.json'), { keyId: 'payload-v1' });
  createKeyFile(join(keyDirectory, 'database-v1.key.json'), { keyId: 'database-v1' });
  const environment = {
    FAMILY_OS_DATA_DIR: dataDirectory,
    FAMILY_OS_KEY_DIRECTORY: keyDirectory,
    FAMILY_OS_ACTIVE_KEY_ID: 'payload-v1',
    FAMILY_OS_DATABASE_KEY_ID: 'database-v1',
    FAMILY_OS_KEY_IDS: 'payload-v1,database-v1',
    FAMILY_OS_BACKUP_PASSPHRASE_FILE: passphraseFile,
    FAMILY_OS_BACKUP_DIRECTORY: backupDirectory,
    FAMILY_OS_PORT: '4321',
  };
  const crypto = createPayloadCryptoFromEnvironment(environment);
  const databaseKey = crypto.databaseKey();
  let db;
  let household;
  try {
    db = openDatabase(join(dataDirectory, 'family-os.sqlite3'), { encryptionKey: databaseKey });
    household = createHousehold(db, { ownerUserId: 'synthetic-owner-rollback', displayName: 'Synthetic Rollback Home', now: OWNER_TIME });
  } finally {
    closeDatabase(db);
    databaseKey.fill(0);
    crypto.close();
  }
  const events = [];
  try {
    const backup = await runScheduledBackup({
      environment,
      now: () => new Date(OWNER_TIME),
      validateDestination: () => backupDirectory,
      acquireLock: () => acquireScheduledBackupLock(dataDirectory, {
        scriptPath: SCRIPT,
        processProbe: (pid, script) => pid === process.pid && script === SCRIPT ? 'active' : 'dead',
      }),
      serviceLoaded: () => false,
      stopService: () => false,
      log: (event) => events.push(event),
    });
    assert.equal(existsSync(backup.path), true);
    assert.equal(lstatSync(backup.path).mode & 0o777, 0o600);
    assert.equal(existsSync(join(dataDirectory, FAMILY_OS_BACKUP_LOCK_NAME)), false);
    assert.ok(events.includes('backup_verified'));

    const rollbackDirectory = join(root, 'rollback-data');
    const restored = await restoreEncryptedBackup({ backupPath: backup.path, dataDirectory: rollbackDirectory, passphraseFile, environment });
    const rollbackEnvironment = { ...environment, FAMILY_OS_DATA_DIR: rollbackDirectory, FAMILY_OS_KEY_DIRECTORY: join(rollbackDirectory, 'keyring') };
    const rollbackCrypto = createPayloadCryptoFromEnvironment(rollbackEnvironment);
    const rollbackKey = rollbackCrypto.databaseKey();
    let rollbackDb;
    try {
      rollbackDb = openDatabase(join(rollbackDirectory, 'family-os.sqlite3'), { migrate: false, encryptionKey: rollbackKey });
      const principal = resolvePrincipal(rollbackDb, { userId: household.ownerUserId, householdId: household.householdId });
      assert.equal(principal.role, 'owner');
      assert.notEqual(restored.dataDirectory, dataDirectory);
    assert.throws(() => resolvePrincipal(rollbackDb, { userId: 'synthetic-outsider', householdId: household.householdId }));
    } finally {
      closeDatabase(rollbackDb);
      rollbackKey.fill(0);
      rollbackCrypto.close();
    }

    for (let index = 0; index < 32; index += 1) {
      const day = new Date(Date.UTC(2026, 10, index + 1)).toISOString().slice(0, 10).replaceAll('-', '');
      const name = `family-os-${day}T000000Z.fosb`;
      writeFileSync(join(backupDirectory, name), 'synthetic archive', { mode: 0o600 });
      chmodSync(join(backupDirectory, name), 0o600);
    }
    writeFileSync(join(backupDirectory, 'owner-note.txt'), 'keep', { mode: 0o600 });
    chmodSync(join(backupDirectory, 'owner-note.txt'), 0o600);
    const removed = pruneScheduledBackups(backupDirectory);
    assert.equal(removed, 3);
    assert.equal(readdirSync(backupDirectory).filter((name) => name.endsWith('.fosb')).length, 30);
    assert.equal(existsSync(join(backupDirectory, 'owner-note.txt')), true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
