import { waitForScheduledBackup } from '../packages/platform/backup/schedule-lock.mjs';

const dataDirectory = process.argv[2];
if (typeof dataDirectory !== 'string' || !dataDirectory.startsWith('/') || process.argv.length !== 3) {
  process.stderr.write('scheduled_backup_state_invalid\n');
  process.exitCode = 2;
} else {
  try { await waitForScheduledBackup(dataDirectory); }
  catch {
    process.stderr.write('scheduled_backup_state_unsafe\n');
    process.exitCode = 1;
  }
}
