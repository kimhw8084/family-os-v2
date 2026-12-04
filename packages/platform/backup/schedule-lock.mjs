import { spawnSync } from 'node:child_process';
import {
  closeSync, existsSync, fchmodSync, fsyncSync, lstatSync, mkdirSync, openSync,
  readFileSync, readdirSync, rmdirSync, unlinkSync, writeSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FAMILY_OS_BACKUP_LOCK_NAME = '.family-os-backup-running.lock';
export const FAMILY_OS_BACKUP_CONFIGURATION_LOCK_NAME = '.family-os-backup-config.lock';
export const FAMILY_OS_BACKUP_STARTUP_WAIT_MS = 4 * 60 * 60 * 1000;
const EXPECTED_SCRIPT = resolve(fileURLToPath(new URL('../../../tools/scheduled-backup.mjs', import.meta.url)));

function safeDirectory(path) {
  const absolute = resolve(path);
  const info = lstatSync(absolute);
  if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid() || (info.mode & 0o777) !== 0o700) {
    throw new Error('backup_lock_directory_unsafe');
  }
  return absolute;
}

function processState(pid, scriptPath) {
  try { process.kill(pid, 0); }
  catch (error) {
    if (error.code === 'ESRCH') return 'dead';
    if (error.code !== 'EPERM') throw error;
  }
  const probe = spawnSync('/bin/ps', ['-p', String(pid), '-o', 'command='], {
    encoding: 'utf8',
    env: { HOME: homedir(), PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (probe.status !== 0 || typeof probe.stdout !== 'string' || probe.stdout.trim() === '') return 'unknown';
  return probe.stdout.includes(scriptPath) ? 'active' : 'other';
}

function processAlive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) {
    if (error.code === 'ESRCH') return false;
    if (error.code === 'EPERM') return true;
    throw error;
  }
}

/** Fail closed when any launchd or backup-run operation already owns configuration. */
export function assertNoBackupConfigurationLock(dataDirectory) {
  const data = safeDirectory(dataDirectory);
  const path = join(data, FAMILY_OS_BACKUP_CONFIGURATION_LOCK_NAME);
  let stat;
  try { stat = lstatSync(path); }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o600 || stat.size > 24) {
    throw new Error('backup_configuration_lock_unsafe');
  }
  const text = readFileSync(path, 'utf8').trim();
  if (!/^\d{1,10}$/.test(text)) throw new Error('backup_configuration_lock_invalid');
  if (processAlive(Number(text))) {
    const error = new Error('A backup run or LaunchAgent change is in progress; retry after it completes.');
    error.code = 'backup_configuration_lock_active';
    throw error;
  }
  const error = new Error('A stale backup configuration lock requires operator recovery; see RUNBOOK.md.');
  error.code = 'backup_configuration_lock_stale';
  throw error;
}

/** Serialize schedule install/removal against a scheduled backup run. */
export function acquireBackupConfigurationLock(dataDirectory) {
  const data = safeDirectory(dataDirectory);
  assertNoBackupConfigurationLock(data);
  const path = join(data, FAMILY_OS_BACKUP_CONFIGURATION_LOCK_NAME);
  let descriptor;
  try { descriptor = openSync(path, 'wx', 0o600); }
  catch (error) {
    if (error.code === 'EEXIST') {
      const conflict = new Error('A backup run or LaunchAgent change is in progress; retry after it completes.');
      conflict.code = 'backup_configuration_lock_active';
      throw conflict;
    }
    throw error;
  }
  try {
    fchmodSync(descriptor, 0o600);
    const bytes = Buffer.from(`${process.pid}\n`);
    let offset = 0;
    while (offset < bytes.length) offset += writeSync(descriptor, bytes, offset, bytes.length - offset);
    fsyncSync(descriptor);
    closeSync(descriptor);
    descriptor = undefined;
  } catch (error) {
    if (descriptor !== undefined) closeSync(descriptor);
    try { unlinkSync(path); } catch {}
    throw error;
  }
  let released = false;
  return {
    path,
    release() {
      if (released) return;
      const stat = lstatSync(path);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.uid !== process.getuid() ||
          (stat.mode & 0o777) !== 0o600 || readFileSync(path, 'utf8').trim() !== String(process.pid)) {
        throw new Error('backup_configuration_lock_owner_mismatch');
      }
      unlinkSync(path);
      released = true;
    },
  };
}

function readLock(dataDirectory, scriptPath, probe = processState) {
  const data = safeDirectory(dataDirectory);
  const lock = join(data, FAMILY_OS_BACKUP_LOCK_NAME);
  let directory;
  try { directory = lstatSync(lock); }
  catch (error) { if (error.code === 'ENOENT') return { state: 'missing', lock }; throw error; }
  if (!directory.isDirectory() || directory.isSymbolicLink() || directory.uid !== process.getuid() || (directory.mode & 0o777) !== 0o700) {
    throw new Error('backup_lock_directory_unsafe');
  }
  const entries = readdirSync(lock);
  if (entries.length === 0) return { state: 'stale', lock, owner: null };
  if (entries.length !== 1 || entries[0] !== 'owner.json') throw new Error('backup_lock_contents_unsafe');
  const ownerPath = join(lock, 'owner.json');
  const ownerStat = lstatSync(ownerPath);
  if (!ownerStat.isFile() || ownerStat.isSymbolicLink() || ownerStat.nlink !== 1 || ownerStat.uid !== process.getuid() ||
      (ownerStat.mode & 0o777) !== 0o600 || ownerStat.size > 512) throw new Error('backup_lock_owner_unsafe');
  let owner;
  try { owner = JSON.parse(readFileSync(ownerPath, 'utf8')); }
  catch { throw new Error('backup_lock_owner_invalid'); }
  if (!owner || Object.keys(owner).sort().join(',') !== 'pid,script,version' || owner.version !== 1 ||
      !Number.isSafeInteger(owner.pid) || owner.pid < 1 || owner.script !== scriptPath) throw new Error('backup_lock_owner_invalid');
  const state = probe(owner.pid, owner.script);
  if (state === 'active') return { state, lock, owner };
  if (state === 'dead') return { state: 'stale', lock, owner };
  throw new Error(state === 'other' ? 'backup_lock_pid_reused' : 'backup_lock_process_unknown');
}

/** Refuse launchd changes when a backup run is active or its run lock needs recovery. */
export function assertNoScheduledBackupRun(dataDirectory) {
  const state = readLock(dataDirectory, EXPECTED_SCRIPT);
  if (state.state === 'missing') return false;
  const error = state.state === 'active'
    ? new Error('A scheduled encrypted backup is active; retry after its verified completion.')
    : new Error('The scheduled backup run lock requires operator recovery; see RUNBOOK.md.');
  error.code = state.state === 'active' ? 'backup_run_active' : 'backup_run_stale';
  throw error;
}

function removeStale(state) {
  if (state.state !== 'stale') throw new Error('backup_lock_not_stale');
  if (state.owner) unlinkSync(join(state.lock, 'owner.json'));
  rmdirSync(state.lock);
}

/** Wait until the scheduled offline snapshot releases its lock; a dead owner is safely cleaned up. */
export async function waitForScheduledBackup(dataDirectory, {
  scriptPath = EXPECTED_SCRIPT,
  processProbe = processState,
  sleep = (ms) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms)),
  pollMs = 250,
  timeoutMs = FAMILY_OS_BACKUP_STARTUP_WAIT_MS,
  now = () => Date.now(),
} = {}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || !Number.isSafeInteger(pollMs) || pollMs < 1) throw new RangeError('Backup lock wait settings are invalid');
  const deadline = now() + timeoutMs;
  while (true) {
    const state = readLock(dataDirectory, scriptPath, processProbe);
    if (state.state === 'missing') return;
    if (state.state === 'stale') {
      removeStale(state);
      continue;
    }
    const remaining = deadline - now();
    if (remaining <= 0) {
      const error = new Error('backup_lock_wait_timeout');
      error.code = 'backup_lock_wait_timeout';
      throw error;
    }
    await sleep(Math.min(pollMs, remaining));
  }
}

/** Acquire a private owner-only lock before pausing the supervised web and worker processes. */
export async function acquireScheduledBackupLock(dataDirectory, {
  scriptPath = EXPECTED_SCRIPT,
  processProbe = processState,
  sleep = (ms) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms)),
  pollMs = 250,
} = {}) {
  const data = safeDirectory(dataDirectory);
  const lock = join(data, FAMILY_OS_BACKUP_LOCK_NAME);
  while (true) {
    try { mkdirSync(lock, { mode: 0o700 }); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      await waitForScheduledBackup(data, { scriptPath, processProbe, sleep, pollMs });
      continue;
    }
    let descriptor;
    try {
      descriptor = openSync(join(lock, 'owner.json'), 'wx', 0o600);
      fchmodSync(descriptor, 0o600);
      const bytes = Buffer.from(`${JSON.stringify({ version: 1, pid: process.pid, script: scriptPath })}\n`);
      let offset = 0;
      while (offset < bytes.length) offset += writeSync(descriptor, bytes, offset, bytes.length - offset);
      fsyncSync(descriptor);
      closeSync(descriptor);
      descriptor = undefined;
    } catch (error) {
      if (descriptor !== undefined) closeSync(descriptor);
      try { unlinkSync(join(lock, 'owner.json')); } catch {}
      try { rmdirSync(lock); } catch {}
      throw error;
    }
    const stat = lstatSync(lock);
    if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o700) {
      try { unlinkSync(join(lock, 'owner.json')); rmdirSync(lock); } catch {}
      throw new Error('backup_lock_directory_unsafe');
    }
    let released = false;
    return {
      path: lock,
      release() {
        if (released) return;
        const state = readLock(data, scriptPath, (pid, expected) => pid === process.pid && expected === scriptPath ? 'active' : 'dead');
        if (state.state !== 'active' || state.owner?.pid !== process.pid) throw new Error('backup_lock_owner_mismatch');
        unlinkSync(join(lock, 'owner.json'));
        rmdirSync(lock);
        released = true;
      },
    };
  }
}
