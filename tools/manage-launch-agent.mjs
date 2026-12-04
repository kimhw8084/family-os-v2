import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeDatabase, openDatabase } from '../packages/platform/db/index.mjs';
import { createPayloadCryptoFromEnvironment } from '../packages/platform/runtime/payload-crypto.mjs';
import { FAMILY_OS_BACKUP_AGENT_LABEL } from '../packages/platform/deploy/macos-backup-agent.mjs';
import { acquireBackupConfigurationLock, assertNoScheduledBackupRun } from '../packages/platform/backup/schedule-lock.mjs';
import { FAMILY_OS_LAUNCH_AGENT_LABEL, isFamilyOSProductionCheckout, renderFamilyOSLaunchAgentPlist } from '../packages/platform/deploy/macos-launch-agent.mjs';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const label = FAMILY_OS_LAUNCH_AGENT_LABEL;
const launchAgentDirectory = join(homedir(), 'Library', 'LaunchAgents');
const plistPath = join(launchAgentDirectory, `${label}.plist`);
const backupPlistPath = join(launchAgentDirectory, `${FAMILY_OS_BACKUP_AGENT_LABEL}.plist`);
const [action] = process.argv.slice(2);

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}

function runLaunchctl(args) {
  const result = spawnSync('/bin/launchctl', args, {
    encoding: 'utf8',
    env: { HOME: homedir(), PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  return result.status === 0;
}

function validateLaunchAgentDirectory() {
  const home = homedir();
  const parts = launchAgentDirectory.slice(home.length + 1).split(sep);
  let cursor = home;
  for (const part of parts) {
    cursor = join(cursor, part);
    try {
      const info = lstatSync(cursor);
      if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid()) {
        throw new Error('LaunchAgent directory has an unsafe owner or path');
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      mkdirSync(cursor, { mode: 0o700 });
    }
  }
}

function validateProductionCheckout() {
  if (!isFamilyOSProductionCheckout(root)) throw new Error('Run service installation from a stable production checkout outside temporary or Codex worktree paths');
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8' });
  const branch = spawnSync('git', ['branch', '--show-current'], { cwd: root, encoding: 'utf8' });
  const status = spawnSync('git', ['status', '--porcelain', '--untracked-files=normal'], { cwd: root, encoding: 'utf8' });
  if (top.status !== 0 || resolve(top.stdout.trim()) !== root || branch.status !== 0 || branch.stdout.trim() !== 'main' ||
      status.status !== 0 || status.stdout.trim() !== '') {
    throw new Error('Production checkout must be a clean main branch');
  }
  if (!existsSync(join(root, 'apps', 'web', '.next', 'BUILD_ID'))) throw new Error('Build the private production app before installing the service');
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 26 || (major === 26 && minor < 13)) throw new Error('Family OS service requires Node 26.13.0 or newer');
}

function workerHeartbeat() {
  const directory = process.env.FAMILY_OS_DATA_DIR;
  if (typeof directory !== 'string' || !directory.startsWith('/')) return false;
  let crypto;
  let db;
  let key;
  try {
    crypto = createPayloadCryptoFromEnvironment(process.env);
    key = crypto.databaseKey();
    db = openDatabase(join(directory, 'family-os.sqlite3'), { migrate: false, encryptionKey: key });
    const row = db.prepare("SELECT state, last_heartbeat_at FROM service_health WHERE service_id = 'family-os-worker'").get();
    const age = row?.last_heartbeat_at ? Date.now() - Date.parse(row.last_heartbeat_at) : Infinity;
    return row?.state === 'healthy' && age >= -30_000 && age <= 30_000;
  } catch {
    return false;
  } finally {
    closeDatabase(db);
    key?.fill(0);
    crypto?.close();
  }
}

async function waitForPrivateRuntime(port, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/login`, { signal: AbortSignal.timeout(1_000) });
      if (response.status === 200 && workerHeartbeat()) return true;
    } catch { /* Retry while launchd starts the private web and worker processes. */ }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 500));
  }
  return false;
}

async function install() {
  if (process.platform !== 'darwin' || typeof process.getuid !== 'function') throw new Error('The supervised LaunchAgent is supported on macOS only');
  const envFile = process.env.FAMILY_OS_ENV_FILE;
  if (typeof envFile !== 'string' || !envFile.startsWith('/') || envFile.includes('\0')) throw new Error('FAMILY_OS_ENV_FILE must point to the validated owner-only environment file');
  const envInfo = lstatSync(envFile);
  if (!envInfo.isFile() || envInfo.isSymbolicLink() || envInfo.nlink !== 1 || envInfo.uid !== process.getuid() || (envInfo.mode & 0o777) !== 0o600) {
    throw new Error('Owner environment file must be a single-link regular file with mode 0600');
  }
  const dataDirectory = process.env.FAMILY_OS_DATA_DIR;
  if (typeof dataDirectory !== 'string' || !dataDirectory.startsWith('/') || dataDirectory.includes('\0') ||
      resolve(dataDirectory) === root || resolve(dataDirectory).startsWith(`${root}${sep}`)) {
    throw new Error('FAMILY_OS_DATA_DIR must be an absolute private path outside the production checkout');
  }
  const configurationLock = acquireBackupConfigurationLock(dataDirectory);
  try {
    assertNoScheduledBackupRun(dataDirectory);
    validateProductionCheckout();
    validateLaunchAgentDirectory();
    if (existsSync(plistPath) || runLaunchctl(['print', `gui/${process.getuid()}/${label}`])) {
      throw new Error('Family OS LaunchAgent already exists; inspect it before changing service state');
    }
    const port = Number(process.env.FAMILY_OS_PORT || '3000');
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('FAMILY_OS_PORT must be a valid TCP port');
    const xml = renderFamilyOSLaunchAgentPlist({ repoRoot: root, environmentFile: envFile, nodePath: process.execPath });
    writeFileSync(plistPath, xml, { flag: 'wx', mode: 0o600 });
    chmodSync(plistPath, 0o600);
    if (!runLaunchctl(['bootstrap', `gui/${process.getuid()}`, plistPath])) {
      unlinkSync(plistPath);
      throw new Error('launchd rejected the Family OS service. The owner environment and data remain unchanged.');
    }
    if (!await waitForPrivateRuntime(port)) {
      const unloaded = runLaunchctl(['bootout', `gui/${process.getuid()}`, plistPath]);
      if (!unloaded) throw new Error('The private web and worker did not both become healthy, and launchd could not unload the service. The LaunchAgent file was kept for inspection.');
      const lockPath = join(process.env.FAMILY_OS_DATA_DIR, '.family-os-running.lock');
      const stopDeadline = Date.now() + 15_000;
      while (existsSync(lockPath) && Date.now() < stopDeadline) await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
      if (existsSync(lockPath)) throw new Error('The private web and worker did not both become healthy. launchd unloaded the job, but the runtime lock remains; inspect running processes before removing the LaunchAgent file.');
      unlinkSync(plistPath);
      throw new Error('The private web and worker did not both become healthy. Service was unloaded; inspect the owner environment before retrying.');
    }
    process.stdout.write('Family OS LaunchAgent is installed; the private web and worker reported healthy.\n');
    process.stdout.write('The service starts at login and restarts after a process failure. It does not configure Tailscale Serve.\n');
  } finally {
    configurationLock.release();
  }
}

async function remove() {
  if (process.platform !== 'darwin' || typeof process.getuid !== 'function') throw new Error('The supervised LaunchAgent is supported on macOS only');
  const dataDirectory = process.env.FAMILY_OS_DATA_DIR;
  if (typeof dataDirectory !== 'string' || !dataDirectory.startsWith('/') || dataDirectory.includes('\0')) {
    throw new Error('FAMILY_OS_DATA_DIR must be loaded from the owner-only environment file before removing the service');
  }
  const configurationLock = acquireBackupConfigurationLock(dataDirectory);
  try {
    assertNoScheduledBackupRun(dataDirectory);
    if (!existsSync(plistPath)) {
      process.stdout.write('No Family OS LaunchAgent file is installed. Application data and backups were not changed.\n');
      return;
    }
    const info = lstatSync(plistPath);
    if (!info.isFile() || info.isSymbolicLink() || info.uid !== process.getuid() || (info.mode & 0o077) !== 0) {
      throw new Error('Existing LaunchAgent file has unsafe type, owner, or permissions');
    }
    const contents = readFileSync(plistPath, 'utf8');
    if (!contents.includes(`<string>${label}</string>`)) throw new Error('Existing LaunchAgent file does not belong to Family OS');
    if (existsSync(join(dataDirectory, '.family-os-backup-running.lock'))) {
      throw new Error('A scheduled offline backup is running. Retry service removal after it completes.');
    }
    const domain = `gui/${process.getuid()}`;
    if (existsSync(backupPlistPath) || runLaunchctl(['print', `${domain}/${FAMILY_OS_BACKUP_AGENT_LABEL}`])) {
      throw new Error('Remove the scheduled backup LaunchAgent before removing the Family OS service.');
    }
    if (runLaunchctl(['print', `${domain}/${label}`]) && !runLaunchctl(['bootout', domain, plistPath])) {
      throw new Error('launchd could not stop the Family OS service; the LaunchAgent file was kept');
    }
    const dataInfo = lstatSync(dataDirectory);
    if (!dataInfo.isDirectory() || dataInfo.isSymbolicLink() || dataInfo.uid !== process.getuid() || (dataInfo.mode & 0o077) !== 0) {
      throw new Error('Service data directory has unsafe type, owner, or permissions; the LaunchAgent file was kept');
    }
    const lockPath = join(dataDirectory, '.family-os-running.lock');
    const deadline = Date.now() + 15_000;
    while (existsSync(lockPath) && Date.now() < deadline) await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
    if (existsSync(lockPath)) throw new Error('Service lock still exists after unload. Inspect running processes before removing the LaunchAgent file.');
    unlinkSync(plistPath);
    process.stdout.write('Family OS LaunchAgent removed. Application data, keys, and backups were not deleted.\n');
  } finally {
    configurationLock.release();
  }
}

function status() {
  if (process.platform !== 'darwin' || typeof process.getuid !== 'function') throw new Error('The supervised LaunchAgent is supported on macOS only');
  if (!runLaunchctl(['print', `gui/${process.getuid()}/${label}`])) {
    process.stdout.write('Family OS LaunchAgent is not loaded.\n');
    process.exitCode = 1;
    return;
  }
  process.stdout.write('Family OS LaunchAgent is loaded. Check Integrations → Household automation for worker heartbeat and source health.\n');
}

try {
  if (action === 'install') await install();
  else if (action === 'remove') await remove();
  else if (action === 'status') status();
  else fail('Usage: node tools/manage-launch-agent.mjs install|remove|status');
} catch (error) {
  fail(error instanceof Error ? error.message : 'Family OS LaunchAgent operation failed');
}
