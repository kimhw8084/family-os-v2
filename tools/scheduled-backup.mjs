import { appendFileSync, chmodSync, closeSync, existsSync, fchmodSync, fsyncSync, lstatSync, mkdirSync, openSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { runScheduledBackup } from '../packages/platform/backup/scheduled-runner.mjs';

const dataDirectory = process.env.FAMILY_OS_DATA_DIR;
const logDirectory = typeof dataDirectory === 'string' ? join(dataDirectory, 'maintenance') : '';
const logPath = logDirectory ? join(logDirectory, 'backup-scheduler.log') : '';

function ensureLogFile() {
  if (!logDirectory || !logPath) return false;
  try { mkdirSync(logDirectory, { mode: 0o700 }); } catch (error) { if (error.code !== 'EEXIST') return false; }
  const directory = lstatSync(logDirectory);
  if (!directory.isDirectory() || directory.isSymbolicLink() || directory.uid !== process.getuid() || (directory.mode & 0o777) !== 0o700) return false;
  if (existsSync(logPath)) {
    const file = lstatSync(logPath);
    if (!file.isFile() || file.isSymbolicLink() || file.nlink !== 1 || file.uid !== process.getuid() || (file.mode & 0o777) !== 0o600) return false;
    if (file.size > 1024 * 1024) {
      const previous = `${logPath}.1`;
      if (existsSync(previous)) {
        const old = lstatSync(previous);
        if (!old.isFile() || old.isSymbolicLink() || old.uid !== process.getuid() || (old.mode & 0o777) !== 0o600) return false;
        unlinkSync(previous);
      }
      renameSync(logPath, previous);
    }
  } else {
    const fd = openSync(logPath, 'wx', 0o600);
    try { fchmodSync(fd, 0o600); fsyncSync(fd); } finally { closeSync(fd); }
  }
  return true;
}

function log(event, fields = {}) {
  if (!ensureLogFile()) return;
  const allowed = Object.entries(fields).filter(([key, value]) =>
    ['bytes', 'files', 'pruned', 'code'].includes(key) &&
    (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 || typeof value === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(value)));
  const suffix = allowed.map(([key, value]) => `${key}=${value}`).join(' ');
  appendFileSync(logPath, `${new Date().toISOString()} event=${event}${suffix ? ` ${suffix}` : ''}\n`, { mode: 0o600 });
  chmodSync(logPath, 0o600);
}

let terminationRequested = false;
const deferTermination = () => { terminationRequested = true; };
process.on('SIGTERM', deferTermination);
process.on('SIGINT', deferTermination);

try {
  if (process.platform !== 'darwin') throw Object.assign(new Error('macos_only'), { code: 'macos_only' });
  await runScheduledBackup({ environment: process.env, log });
  if (terminationRequested) log('backup_completed_after_stop_request');
} catch (error) {
  log('backup_failed', { code: typeof error?.code === 'string' ? error.code : 'backup_scheduled_failed' });
  process.stderr.write('scheduled_backup_failed_check_private_runbook\n');
  process.exitCode = 1;
} finally {
  process.off('SIGTERM', deferTermination);
  process.off('SIGINT', deferTermination);
}
