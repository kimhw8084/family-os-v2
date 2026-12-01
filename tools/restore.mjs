import { restoreEncryptedBackup } from '../packages/platform/backup/index.mjs';

const [backupPath, dataDirectory] = process.argv.slice(2);
if (!backupPath || !dataDirectory || process.argv.length !== 4) {
  process.stderr.write('usage: npm run restore -- /absolute/private/path/family-os.fosb /absolute/new/private/data-dir\n');
  process.exitCode = 2;
} else {
  try {
    const result = await restoreEncryptedBackup({
      backupPath,
      dataDirectory,
      passphraseFile: process.env.FAMILY_OS_BACKUP_PASSPHRASE_FILE,
    });
    process.stdout.write(`restore_verified files=${result.fileCount} keys=${result.keyIds.join(',')}\n`);
  } catch {
    process.stderr.write('restore_failed_check_private_runbook\n');
    process.exitCode = 1;
  }
}
