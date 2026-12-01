import { join, resolve } from 'node:path';
import { createKeyFile } from '../packages/platform/crypto/index.mjs';

const directory = process.env.FAMILY_OS_KEY_DIRECTORY;
const keyId = process.env.FAMILY_OS_KEY_ID || process.env.FAMILY_OS_ACTIVE_KEY_ID;
if (!directory || !keyId || !directory.startsWith('/')) {
  process.stderr.write('Set FAMILY_OS_KEY_DIRECTORY to an absolute private directory and FAMILY_OS_KEY_ID to a new key ID.\n');
  process.exitCode = 2;
} else {
  try {
    const result = createKeyFile(join(resolve(directory), `${keyId}.key.json`), { keyId });
    process.stdout.write(`Created encryption key ${result.keyId} in the configured private key directory.\n`);
  } catch {
    process.stderr.write('Encryption key creation failed; no key was overwritten. Check the private directory and key ID.\n');
    process.exitCode = 1;
  }
}
