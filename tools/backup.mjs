import { createEncryptedBackup } from '../packages/platform/backup/index.mjs';

const destination = process.argv[2];
if (!destination || process.argv.length !== 3) {
  process.stderr.write('usage: npm run backup -- /absolute/private/path/family-os.fosb\n');
  process.exitCode = 2;
} else {
  try {
    const result = await createEncryptedBackup({
      dataDirectory: process.env.FAMILY_OS_DATA_DIR,
      backupPath: destination,
      passphraseFile: process.env.FAMILY_OS_BACKUP_PASSPHRASE_FILE,
    });
    process.stdout.write(`backup_created bytes=${result.bytes} files=${result.fileCount} keys=${result.keyIds.join(',')}\n`);
  } catch {
    process.stderr.write('backup_failed_check_private_runbook\n');
    process.exitCode = 1;
  }
}
