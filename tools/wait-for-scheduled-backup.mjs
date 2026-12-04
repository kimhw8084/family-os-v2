import { waitForScheduledBackup } from '../packages/platform/backup/schedule-lock.mjs';

const dataDirectory = process.argv[2];
if (typeof dataDirectory !== 'string' || !dataDirectory.startsWith('/') || process.argv.length !== 3) {
  process.stderr.write('scheduled_backup_state_invalid\n');
  process.exitCode = 2;
} else {
  try { await waitForScheduledBackup(dataDirectory); }
  catch (error) {
    const code = error?.code === 'backup_lock_wait_timeout' ? error.code : 'scheduled_backup_state_unsafe';
    process.stderr.write(`${code}\n`);
    process.exitCode = 1;
  }
}
