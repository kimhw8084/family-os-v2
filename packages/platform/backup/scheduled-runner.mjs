import { spawnSync } from 'node:child_process';
import {
  closeSync, constants as fsConstants, existsSync, fstatSync, lstatSync, mkdtempSync, openSync,
  readFileSync, readdirSync, rmSync, unlinkSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeDatabase, openDatabase } from '../db/index.mjs';
import { createPayloadCryptoFromEnvironment } from '../runtime/payload-crypto.mjs';
import { restoreEncryptedBackup, createEncryptedBackup } from './index.mjs';
import { acquireBackupConfigurationLock, acquireScheduledBackupLock } from './schedule-lock.mjs';
import { FAMILY_OS_LAUNCH_AGENT_LABEL } from '../deploy/macos-launch-agent.mjs';

export const FAMILY_OS_SCHEDULED_BACKUP_RETENTION = 30;
const APP_ROOT = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const APP_SERVICE_PLIST = join(homedir(), 'Library', 'LaunchAgents', `${FAMILY_OS_LAUNCH_AGENT_LABEL}.plist`);
const BACKUP_FILE = /^family-os-\d{8}T\d{6}Z\.fosb$/;
const SERVICE_LOCK = '.family-os-running.lock';
const SCHEDULED_TEMPORARY = /^\.family-os-\d{8}T\d{6}Z\.fosb\.(\d+)\.[0-9a-f]{16}\.tmp$/;

function within(parent, child) {
  const value = relative(resolve(parent), resolve(child));
  return value === '' || (!value.startsWith(`..${sep}`) && value !== '..' && !isAbsolute(value));
}

function checkNoSymlinkComponents(path) {
  const absolute = resolve(path);
  const root = parse(absolute).root;
  let cursor = root;
  for (const part of absolute.slice(root.length).split(sep).filter(Boolean)) {
    cursor = join(cursor, part);
    try { if (lstatSync(cursor).isSymbolicLink()) throw new Error('backup_destination_symlink'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return absolute;
}

function secureDirectory(path) {
  const absolute = checkNoSymlinkComponents(path);
  const stat = lstatSync(absolute);
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o700) {
    throw new Error('backup_destination_unsafe');
  }
  return { path: absolute, stat };
}

function holdBackupDestination(path) {
  const initial = secureDirectory(path);
  const descriptor = openSync(initial.path, fsConstants.O_RDONLY);
  try {
    const opened = fstatSync(descriptor);
    const current = secureDirectory(initial.path).stat;
    if (!opened.isDirectory() || opened.uid !== process.getuid() || (opened.mode & 0o777) !== 0o700 ||
        opened.dev !== initial.stat.dev || opened.ino !== initial.stat.ino || current.dev !== opened.dev || current.ino !== opened.ino) {
      const error = new Error('backup_destination_identity_changed');
      error.code = 'backup_destination_identity_changed';
      throw error;
    }
    return {
      path: initial.path,
      assertCurrent() {
        const held = fstatSync(descriptor);
        const visible = secureDirectory(initial.path).stat;
        if (held.dev !== opened.dev || held.ino !== opened.ino || visible.dev !== opened.dev || visible.ino !== opened.ino) {
          const error = new Error('backup_destination_identity_changed');
          error.code = 'backup_destination_identity_changed';
          throw error;
        }
      },
      close() { closeSync(descriptor); },
    };
  } catch (error) {
    closeSync(descriptor);
    throw error;
  }
}

function securePassphraseFile(path) {
  const absolute = checkNoSymlinkComponents(path);
  const stat = lstatSync(absolute);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o600) {
    throw new Error('backup_passphrase_unsafe');
  }
  return absolute;
}

function processAlive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) {
    if (error.code === 'ESRCH') return false;
    if (error.code === 'EPERM') return true;
    throw error;
  }
}

/** Require a private directory on a different mounted filesystem from the live database. */
export function validateScheduledBackupDestination({ dataDirectory, backupDirectory, keyDirectory, passphraseFile }) {
  const data = secureDirectory(dataDirectory);
  const backup = secureDirectory(backupDirectory);
  const keys = secureDirectory(keyDirectory);
  const passphrase = securePassphraseFile(passphraseFile);
  if (within(APP_ROOT, backup.path) || within(backup.path, APP_ROOT) || within(data.path, backup.path) || within(backup.path, data.path) ||
      within(keys.path, backup.path) || within(backup.path, keys.path) || within(backup.path, passphrase) ||
      within(data.path, passphrase) || within(keys.path, passphrase) || within(APP_ROOT, passphrase)) {
    throw new Error('backup_destination_must_be_external');
  }
  if (data.stat.dev === backup.stat.dev) throw new Error('backup_destination_must_be_separate_volume');
  return backup.path;
}

function launchctl(args) {
  const result = spawnSync('/bin/launchctl', args, {
    encoding: 'utf8',
    env: { HOME: homedir(), PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  return result.status === 0;
}

function serviceLockInfo(dataDirectory) {
  const lockPath = join(dataDirectory, SERVICE_LOCK);
  let directory;
  try { directory = lstatSync(lockPath); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (!directory.isDirectory() || directory.isSymbolicLink() || directory.uid !== process.getuid() || (directory.mode & 0o777) !== 0o700) {
    throw new Error('backup_service_lock_unsafe');
  }
  const pidPath = join(lockPath, 'pid');
  const pidStat = lstatSync(pidPath);
  if (!pidStat.isFile() || pidStat.isSymbolicLink() || pidStat.nlink !== 1 || pidStat.uid !== process.getuid() ||
      (pidStat.mode & 0o777) !== 0o600 || pidStat.size > 24) throw new Error('backup_service_pid_unsafe');
  const pidText = readFileSync(pidPath, 'utf8').trim();
  if (!/^\d{1,10}$/.test(pidText)) throw new Error('backup_service_pid_invalid');
  const readyPath = join(lockPath, 'ready');
  let ready = false;
  try {
    const readyStat = lstatSync(readyPath);
    if (!readyStat.isFile() || readyStat.isSymbolicLink() || readyStat.nlink !== 1 || readyStat.uid !== process.getuid() ||
        (readyStat.mode & 0o777) !== 0o600 || readyStat.size > 24 || readFileSync(readyPath, 'utf8').trim() !== pidText) {
      throw new Error('backup_service_ready_unsafe');
    }
    ready = true;
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  return { path: lockPath, pid: Number(pidText), ready };
}

function processCommand(pid) {
  try { process.kill(pid, 0); }
  catch (error) { if (error.code === 'ESRCH') return null; if (error.code !== 'EPERM') throw error; }
  const result = spawnSync('/bin/ps', ['-p', String(pid), '-o', 'command='], {
    encoding: 'utf8', env: { HOME: homedir(), PATH: '/usr/bin:/bin:/usr/sbin:/sbin' }, stdio: ['ignore', 'pipe', 'ignore'],
  });
  return result.status === 0 && result.stdout.trim() ? result.stdout.trim() : null;
}

function databaseWorkerHealthy(dataDirectory, environment) {
  let cryptor;
  let key;
  let db;
  try {
    cryptor = createPayloadCryptoFromEnvironment(environment);
    key = cryptor.databaseKey();
    db = openDatabase(join(dataDirectory, 'family-os.sqlite3'), { migrate: false, encryptionKey: key });
    const row = db.prepare("SELECT state, last_heartbeat_at FROM service_health WHERE service_id = 'family-os-worker'").get();
    const age = row?.last_heartbeat_at ? Date.now() - Date.parse(row.last_heartbeat_at) : Infinity;
    return row?.state === 'healthy' && age >= -30_000 && age <= 30_000;
  } catch { return false; }
  finally { closeDatabase(db); key?.fill(0); cryptor?.close(); }
}

async function waitForRuntime(dataDirectory, environment, port, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/login`, { signal: AbortSignal.timeout(1_000) });
      if (response.status === 200 && databaseWorkerHealthy(dataDirectory, environment)) return true;
    } catch { /* Retry until the supervised service and worker are both ready. */ }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 500));
  }
  return false;
}

async function waitForServiceLockToClear(dataDirectory, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!existsSync(join(dataDirectory, SERVICE_LOCK))) return true;
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  return false;
}

export async function waitForServiceLauncherReady(dataDirectory, {
  timeoutMs = 15_000,
  pollMs = 50,
  now = () => Date.now(),
  sleep = (ms) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms)),
  inspect = serviceLockInfo,
} = {}) {
  const deadline = now() + timeoutMs;
  while (true) {
    const locked = inspect(dataDirectory);
    if (!locked || locked.ready) return locked;
    const remaining = deadline - now();
    if (remaining <= 0) {
      const error = new Error('backup_service_start_timeout');
      error.code = 'backup_service_start_timeout';
      throw error;
    }
    await sleep(Math.min(pollMs, remaining));
  }
}

async function stopSupervisedService(dataDirectory) {
  const domain = `gui/${process.getuid()}`;
  const serviceLoaded = launchctl(['print', `${domain}/${FAMILY_OS_LAUNCH_AGENT_LABEL}`]);
  let locked = serviceLockInfo(dataDirectory);
  if (!serviceLoaded) {
    if (locked) throw new Error('backup_service_running_without_supervisor');
    return false;
  }
  if (!existsSync(APP_SERVICE_PLIST)) throw new Error('backup_service_plist_missing');
  if (locked && !locked.ready) locked = await waitForServiceLauncherReady(dataDirectory);
  if (!locked) return true;
  const command = processCommand(locked.pid);
  const expectedLauncher = resolve(APP_ROOT, 'scripts', 'start-private.sh');
  if (!command || !command.includes(expectedLauncher)) throw new Error('backup_service_process_unverified');
  if (!launchctl(['kill', 'TERM', `${domain}/${FAMILY_OS_LAUNCH_AGENT_LABEL}`])) throw new Error('backup_service_stop_failed');
  return true;
}

function scheduledPath(backupDirectory, now) {
  const time = now();
  if (!(time instanceof Date) || !Number.isFinite(time.valueOf())) throw new Error('backup_clock_invalid');
  const stamp = time.toISOString().replaceAll('-', '').replaceAll(':', '').replace(/\.\d{3}Z$/, 'Z');
  return join(backupDirectory, `family-os-${stamp}.fosb`);
}

export function pruneScheduledBackups(backupDirectory, { keep = FAMILY_OS_SCHEDULED_BACKUP_RETENTION, assertCurrent = () => {} } = {}) {
  if (!Number.isInteger(keep) || keep < 2 || keep > 365) throw new RangeError('Backup retention must be between 2 and 365 files');
  const entries = readdirSync(backupDirectory).filter((name) => BACKUP_FILE.test(name)).sort().reverse();
  const remove = entries.slice(keep);
  const removable = remove.map((name) => ({ name, path: join(backupDirectory, name) }));
  for (const { path } of removable) {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o600) {
      throw new Error('backup_retention_file_unsafe');
    }
  }
  for (const { path } of removable) {
    assertCurrent();
    unlinkSync(path);
  }
  assertCurrent();
  return remove.length;
}

export function cleanupInterruptedBackupArchives(backupDirectory, { pidIsAlive = processAlive, assertCurrent = () => {} } = {}) {
  const destination = secureDirectory(backupDirectory).path;
  assertCurrent();
  let removed = 0;
  for (const name of readdirSync(destination)) {
    const match = SCHEDULED_TEMPORARY.exec(name);
    if (!match || pidIsAlive(Number(match[1]))) continue;
    const path = join(destination, name);
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o600) {
      throw new Error('backup_temporary_file_unsafe');
    }
    assertCurrent();
    unlinkSync(path);
    removed += 1;
  }
  assertCurrent();
  return removed;
}

function removeUnverifiedArchive(path) {
  try {
    const stat = lstatSync(path);
    if (stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.uid === process.getuid() && (stat.mode & 0o777) === 0o600) unlinkSync(path);
  } catch { /* Only remove a verified owner-only file created by this run. */ }
}

async function verifyBackupByRestore(backupPath, passphraseFile, environment) {
  const data = secureDirectory(environment.FAMILY_OS_DATA_DIR);
  const parent = mkdtempSync(join(data.path, `.family-os-backup-verify-${process.pid}-`));
  try {
    const stat = lstatSync(parent);
    if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0) throw new Error('backup_verify_directory_unsafe');
    const destination = join(parent, 'restored-data');
    return await restoreEncryptedBackup({ backupPath, dataDirectory: destination, passphraseFile, environment });
  } finally { rmSync(parent, { recursive: true, force: true }); }
}

function safeCode(error) {
  const code = typeof error?.code === 'string' ? error.code : '';
  return /^[a-z][a-z0-9_]{0,63}$/.test(code) ? code : 'backup_scheduled_failed';
}

/**
 * Stop only the supervised Family OS launcher, create and restore-verify an encrypted snapshot,
 * release the startup gate, then verify that launchd recovered the web and worker processes.
 */
export async function runScheduledBackup({
  environment = process.env,
  dataDirectory = environment.FAMILY_OS_DATA_DIR,
  backupDirectory = environment.FAMILY_OS_BACKUP_DIRECTORY,
  passphraseFile = environment.FAMILY_OS_BACKUP_PASSPHRASE_FILE,
  now = () => new Date(),
  log = () => {},
  acquireLock = acquireScheduledBackupLock,
  makeBackup = createEncryptedBackup,
  verifyBackup = verifyBackupByRestore,
  prune = pruneScheduledBackups,
  validateDestination = validateScheduledBackupDestination,
  serviceLoaded = () => launchctl(['print', `gui/${process.getuid()}/${FAMILY_OS_LAUNCH_AGENT_LABEL}`]),
  stopService = stopSupervisedService,
  waitForServiceLock = waitForServiceLockToClear,
  waitForService = waitForRuntime,
} = {}) {
  const configurationLock = acquireBackupConfigurationLock(dataDirectory);
  let destination;
  let lock;
  try {
    destination = validateDestination({
      dataDirectory, backupDirectory, keyDirectory: environment.FAMILY_OS_KEY_DIRECTORY, passphraseFile,
    });
    lock = await acquireLock(dataDirectory);
  } catch (error) {
    configurationLock.release();
    throw error;
  }
  let destinationHandle;
  let backupPath;
  let result;
  let backupVerified = false;
  const safeLog = (...args) => { try { log(...args); } catch { /* Logging must never retain a service lock. */ } };
  let loadedBefore = false;
  let serviceWasLoaded = false;
  let failure;
  safeLog('backup_started');
  try {
    destinationHandle = holdBackupDestination(destination);
    cleanupInterruptedBackupArchives(destinationHandle.path, { assertCurrent: destinationHandle.assertCurrent });
    loadedBefore = serviceLoaded();
    serviceWasLoaded = await stopService(dataDirectory);
    if (loadedBefore && !serviceWasLoaded) throw new Error('backup_service_state_changed');
    loadedBefore = loadedBefore || serviceWasLoaded;
    if (serviceWasLoaded && !await waitForServiceLock(dataDirectory)) throw new Error('backup_service_stop_timeout');
    if (existsSync(join(dataDirectory, SERVICE_LOCK))) throw new Error('backup_services_running');
    backupPath = scheduledPath(destinationHandle.path, now);
    destinationHandle.assertCurrent();
    result = await makeBackup({ dataDirectory, backupPath, passphraseFile, environment });
    destinationHandle.assertCurrent();
    await verifyBackup(backupPath, passphraseFile, environment);
    destinationHandle.assertCurrent();
    backupVerified = true;
    const pruned = prune(destinationHandle.path, { assertCurrent: destinationHandle.assertCurrent });
    destinationHandle.assertCurrent();
    safeLog('backup_verified', { bytes: result.bytes, files: result.fileCount, pruned });
  } catch (error) {
    if (result?.path && !backupVerified) removeUnverifiedArchive(result.path);
    failure = new Error(safeCode(error));
    failure.code = safeCode(error);
    safeLog('backup_failed', { code: failure.code });
  } finally {
    try { destinationHandle?.close(); }
    catch {
      failure = new Error('backup_destination_release_failed');
      failure.code = 'backup_destination_release_failed';
      safeLog('backup_failed', { code: failure.code });
    }
    try { lock.release(); }
    catch {
      failure = new Error('backup_lock_release_failed');
      failure.code = 'backup_lock_release_failed';
      safeLog('backup_failed', { code: failure.code });
    }
    try {
      if (loadedBefore) {
        let recovered = await waitForService(dataDirectory, environment, Number(environment.FAMILY_OS_PORT || '3000'));
        if (!recovered) {
          launchctl(['kickstart', '-k', `gui/${process.getuid()}/${FAMILY_OS_LAUNCH_AGENT_LABEL}`]);
          recovered = await waitForService(dataDirectory, environment, Number(environment.FAMILY_OS_PORT || '3000'));
        }
        if (!recovered) {
          failure = new Error('backup_service_restart_failed');
          failure.code = 'backup_service_restart_failed';
          safeLog('service_restart_failed');
        } else safeLog('service_restarted');
      }
    } finally {
      configurationLock.release();
    }
  }
  if (failure) throw failure;
  return result;
}
