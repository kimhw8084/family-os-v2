import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateScheduledBackupDestination } from '../packages/platform/backup/scheduled-runner.mjs';
import {
  acquireBackupConfigurationLock, assertNoScheduledBackupRun, waitForScheduledBackup,
} from '../packages/platform/backup/schedule-lock.mjs';
import { FAMILY_OS_LAUNCH_AGENT_LABEL } from '../packages/platform/deploy/macos-launch-agent.mjs';
import { FAMILY_OS_BACKUP_AGENT_LABEL, renderFamilyOSBackupLaunchAgentPlist } from '../packages/platform/deploy/macos-backup-agent.mjs';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const [action] = process.argv.slice(2);
const launchAgentDirectory = join(homedir(), 'Library', 'LaunchAgents');
const backupPlistPath = join(launchAgentDirectory, `${FAMILY_OS_BACKUP_AGENT_LABEL}.plist`);
const servicePlistPath = join(launchAgentDirectory, `${FAMILY_OS_LAUNCH_AGENT_LABEL}.plist`);

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}

function runLaunchctl(args) {
  const result = spawnSync('/bin/launchctl', args, {
    encoding: 'utf8', env: { HOME: homedir(), PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  return result.status === 0;
}

function secureOwnerFile(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.includes('\0')) throw new Error('FAMILY_OS_ENV_FILE must be an absolute owner-only path');
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.uid !== process.getuid() || (info.mode & 0o777) !== 0o600) {
    throw new Error('Owner environment file must be a single-link regular file with mode 0600');
  }
}

function validateLaunchAgentDirectory() {
  const home = homedir();
  const parts = launchAgentDirectory.slice(home.length + 1).split(sep);
  let cursor = home;
  for (const part of parts) {
    cursor = join(cursor, part);
    try {
      const info = lstatSync(cursor);
      if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid()) throw new Error('LaunchAgent directory has an unsafe owner or path');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      mkdirSync(cursor, { mode: 0o700 });
    }
  }
}

function validateProductionCheckout() {
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8' });
  const branch = spawnSync('git', ['branch', '--show-current'], { cwd: root, encoding: 'utf8' });
  const status = spawnSync('git', ['status', '--porcelain', '--untracked-files=normal'], { cwd: root, encoding: 'utf8' });
  const parts = root.split(sep).filter(Boolean);
  if (parts.includes('.codex') || parts.includes('worktrees') || parts.includes('tmp') || top.status !== 0 || resolve(top.stdout.trim()) !== root ||
      branch.status !== 0 || branch.stdout.trim() !== 'main' || status.status !== 0 || status.stdout.trim() !== '') {
    throw new Error('Backup scheduling must be installed from a clean stable main checkout');
  }
  if (!existsSync(join(root, 'apps', 'web', '.next', 'BUILD_ID'))) throw new Error('Build the private production app before installing backup scheduling');
}

function validScheduleValue(raw, fallback, maximum, name) {
  if (raw === undefined || raw === '') return fallback;
  if (!/^\d{1,2}$/.test(raw)) throw new Error(`${name} must be an integer in range`);
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > maximum) throw new Error(`${name} must be an integer in range`);
  return value;
}

function install() {
  if (process.platform !== 'darwin' || typeof process.getuid !== 'function') throw new Error('Scheduled backup supervision is supported on macOS only');
  secureOwnerFile(process.env.FAMILY_OS_ENV_FILE);
  const dataDirectory = process.env.FAMILY_OS_DATA_DIR;
  if (typeof dataDirectory !== 'string' || !dataDirectory.startsWith('/') || dataDirectory.includes('\0')) {
    throw new Error('FAMILY_OS_DATA_DIR must be loaded from the owner-only environment file before changing backup scheduling');
  }
  const configurationLock = acquireBackupConfigurationLock(dataDirectory);
  try {
    assertNoScheduledBackupRun(dataDirectory);
    validateProductionCheckout();
    validateLaunchAgentDirectory();
    if (!existsSync(servicePlistPath) || !runLaunchctl(['print', `gui/${process.getuid()}/${FAMILY_OS_LAUNCH_AGENT_LABEL}`])) {
      throw new Error('Install and verify the supervised Family OS service before scheduling offline backups');
    }
    if (existsSync(backupPlistPath) || runLaunchctl(['print', `gui/${process.getuid()}/${FAMILY_OS_BACKUP_AGENT_LABEL}`])) {
      throw new Error('The Family OS backup LaunchAgent already exists; inspect it before changing the schedule');
    }
    validateScheduledBackupDestination({
      dataDirectory: process.env.FAMILY_OS_DATA_DIR,
      backupDirectory: process.env.FAMILY_OS_BACKUP_DIRECTORY,
      keyDirectory: process.env.FAMILY_OS_KEY_DIRECTORY,
      passphraseFile: process.env.FAMILY_OS_BACKUP_PASSPHRASE_FILE,
    });
    const hour = validScheduleValue(process.env.FAMILY_OS_BACKUP_HOUR, 3, 23, 'FAMILY_OS_BACKUP_HOUR');
    const minute = validScheduleValue(process.env.FAMILY_OS_BACKUP_MINUTE, 15, 59, 'FAMILY_OS_BACKUP_MINUTE');
    const xml = renderFamilyOSBackupLaunchAgentPlist({
      repoRoot: root, environmentFile: process.env.FAMILY_OS_ENV_FILE, nodePath: process.execPath, hour, minute,
    });
    writeFileSync(backupPlistPath, xml, { flag: 'wx', mode: 0o600 });
    chmodSync(backupPlistPath, 0o600);
    const lint = spawnSync('/usr/bin/plutil', ['-lint', backupPlistPath], { encoding: 'utf8', stdio: ['ignore', 'ignore', 'ignore'] });
    if (lint.status !== 0) {
      unlinkSync(backupPlistPath);
      throw new Error('The scheduled backup LaunchAgent plist did not validate');
    }
    if (!runLaunchctl(['bootstrap', `gui/${process.getuid()}`, backupPlistPath])) {
      unlinkSync(backupPlistPath);
      throw new Error('launchd rejected the scheduled backup LaunchAgent');
    }
    process.stdout.write(`Family OS encrypted backup is scheduled daily at ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} local time.\n`);
    process.stdout.write('The job pauses only the supervised app and worker, verifies a restore, then releases them.\n');
  } finally {
    configurationLock.release();
  }
}

async function remove() {
  if (process.platform !== 'darwin' || typeof process.getuid !== 'function') throw new Error('Scheduled backup supervision is supported on macOS only');
  const dataDirectory = process.env.FAMILY_OS_DATA_DIR;
  if (typeof dataDirectory !== 'string' || !dataDirectory.startsWith('/') || dataDirectory.includes('\0')) {
    throw new Error('FAMILY_OS_DATA_DIR must be loaded from the owner-only environment file before removing backup scheduling');
  }
  const configurationLock = acquireBackupConfigurationLock(dataDirectory);
  try {
    assertNoScheduledBackupRun(dataDirectory);
    if (!existsSync(backupPlistPath)) {
      process.stdout.write('No scheduled backup LaunchAgent is installed. Existing backups were not changed.\n');
      return;
    }
    const info = lstatSync(backupPlistPath);
    if (!info.isFile() || info.isSymbolicLink() || info.uid !== process.getuid() || (info.mode & 0o077) !== 0) {
      throw new Error('Existing backup LaunchAgent file has unsafe type, owner, or permissions');
    }
    const contents = readFileSync(backupPlistPath, 'utf8');
    if (!contents.includes(`<string>${FAMILY_OS_BACKUP_AGENT_LABEL}</string>`)) throw new Error('Existing plist does not belong to the Family OS backup agent');
    const domain = `gui/${process.getuid()}`;
    if (runLaunchctl(['print', `${domain}/${FAMILY_OS_BACKUP_AGENT_LABEL}`]) && !runLaunchctl(['bootout', domain, backupPlistPath])) {
      throw new Error('launchd could not unload the scheduled backup job; the plist was kept');
    }
    await waitForScheduledBackup(dataDirectory);
    unlinkSync(backupPlistPath);
  } finally {
    configurationLock.release();
  }
  process.stdout.write('Scheduled backup LaunchAgent removed. Existing backups and Family OS data were not changed.\n');
}

function status() {
  if (process.platform !== 'darwin' || typeof process.getuid !== 'function') throw new Error('Scheduled backup supervision is supported on macOS only');
  const loaded = runLaunchctl(['print', `gui/${process.getuid()}/${FAMILY_OS_BACKUP_AGENT_LABEL}`]);
  process.stdout.write(loaded ? 'Family OS scheduled backup LaunchAgent is loaded.\n' : 'Family OS scheduled backup LaunchAgent is not loaded.\n');
  if (!loaded) process.exitCode = 1;
}

try {
  if (action === 'install') install();
  else if (action === 'remove') await remove();
  else if (action === 'status') status();
  else fail('Usage: node tools/manage-backup-agent.mjs install|remove|status');
} catch (error) {
  fail(error instanceof Error ? error.message : 'Family OS backup LaunchAgent operation failed');
}
