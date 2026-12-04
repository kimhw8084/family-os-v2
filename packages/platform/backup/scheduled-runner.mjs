import { spawnSync } from 'node:child_process';
import {
  existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, unlinkSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeDatabase, openDatabase } from '../db/index.mjs';
import { createPayloadCryptoFromEnvironment } from '../runtime/payload-crypto.mjs';
import { restoreEncryptedBackup, createEncryptedBackup } from './index.mjs';
import { acquireScheduledBackupLock } from './schedule-lock.mjs';
import { FAMILY_OS_LAUNCH_AGENT_LABEL } from '../deploy/macos-launch-agent.mjs';

export const FAMILY_OS_SCHEDULED_BACKUP_RETENTION = 30;
const APP_ROOT = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const APP_SERVICE_PLIST = join(homedir(), 'Library', 'LaunchAgents', `${FAMILY_OS_LAUNCH_AGENT_LABEL}.plist`);
const BACKUP_FILE = /^family-os-\d{8}T\d{6}Z\.fosb$/;
const SERVICE_LOCK = '.family-os-running.lock';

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

function securePassphraseFile(path) {
  const absolute = checkNoSymlinkComponents(path);
  const stat = lstatSync(absolute);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o600) {
    throw new Error('backup_passphrase_unsafe');
  }
  return absolute;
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
  return { path: lockPath, pid: Number(pidText) };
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

function stopSupervisedService(dataDirectory) {
  const domain = `gui/${process.getuid()}`;
  const serviceLoaded = launchctl(['print', `${domain}/${FAMILY_OS_LAUNCH_AGENT_LABEL}`]);
  const locked = serviceLockInfo(dataDirectory);
  if (!serviceLoaded) {
    if (locked) throw new Error('backup_service_running_without_supervisor');
    return false;
  }
  if (!existsSync(APP_SERVICE_PLIST)) throw new Error('backup_service_plist_missing');
  if (!locked) return true;
  const command = processCommand(locked.pid);
  const expectedLauncher = resolve(APP_ROOT, 'scripts', 'start-private.sh');
  if (!command || !command.includes(expectedLauncher)) throw new Error('backup_service_process_unverified');
  try { process.kill(locked.pid, 'SIGTERM'); }
  catch (error) { if (error.code !== 'ESRCH') throw new Error('backup_service_stop_failed'); }
  return true;
}

function scheduledPath(backupDirectory, now) {
  const time = now();
  if (!(time instanceof Date) || !Number.isFinite(time.valueOf())) throw new Error('backup_clock_invalid');
  const stamp = time.toISOString().replaceAll('-', '').replaceAll(':', '').replace(/\.\d{3}Z$/, 'Z');
  return join(backupDirectory, `family-os-${stamp}.fosb`);
}

export function pruneScheduledBackups(backupDirectory, { keep = FAMILY_OS_SCHEDULED_BACKUP_RETENTION } = {}) {
  if (!Number.isInteger(keep) || keep < 2 || keep > 365) throw new RangeError('Backup retention must be between 2 and 365 files');
  const entries = readdirSync(backupDirectory).filter((name) => BACKUP_FILE.test(name)).sort().reverse();
  const remove = entries.slice(keep);
  for (const name of remove) {
    const path = join(backupDirectory, name);
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o600) {
      throw new Error('backup_retention_file_unsafe');
    }
    unlinkSync(path);
  }
  return remove.length;
}

async function verifyBackupByRestore(backupPath, passphraseFile, environment) {
  const parent = mkdtempSync(join(realpathSync(tmpdir()), 'family-os-backup-verify-'));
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
  const destination = validateDestination({
    dataDirectory, backupDirectory, keyDirectory: environment.FAMILY_OS_KEY_DIRECTORY, passphraseFile,
  });
  const lock = await acquireLock(dataDirectory);
  const safeLog = (...args) => { try { log(...args); } catch { /* Logging must never retain a service lock. */ } };
  let loadedBefore = false;
  let serviceWasLoaded = false;
  let result;
  let failure;
  safeLog('backup_started');
  try {
    loadedBefore = serviceLoaded();
    serviceWasLoaded = stopService(dataDirectory);
    if (loadedBefore && !serviceWasLoaded) throw new Error('backup_service_state_changed');
    loadedBefore = loadedBefore || serviceWasLoaded;
    if (serviceWasLoaded && !await waitForServiceLock(dataDirectory)) throw new Error('backup_service_stop_timeout');
    if (existsSync(join(dataDirectory, SERVICE_LOCK))) throw new Error('backup_services_running');
    const backupPath = scheduledPath(destination, now);
    result = await makeBackup({ dataDirectory, backupPath, passphraseFile, environment });
    await verifyBackup(backupPath, passphraseFile, environment);
    const pruned = prune(destination);
    safeLog('backup_verified', { bytes: result.bytes, files: result.fileCount, pruned });
  } catch (error) {
    failure = new Error(safeCode(error));
    failure.code = safeCode(error);
    safeLog('backup_failed', { code: failure.code });
  } finally {
    try { lock.release(); }
    catch {
      failure = new Error('backup_lock_release_failed');
      failure.code = 'backup_lock_release_failed';
      safeLog('backup_failed', { code: failure.code });
    }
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
  }
  if (failure) throw failure;
  return result;
}
