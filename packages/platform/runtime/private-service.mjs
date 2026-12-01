import { lstatSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const LOCK_NAME = '.family-os-running.lock';

/** Fail closed unless the owner-only launcher holds the private-service marker. */
export function requirePrivateServiceLock(dataDirectory, environment = process.env) {
  const data = resolve(dataDirectory);
  const expected = join(data, LOCK_NAME);
  if (environment.FAMILY_OS_PRIVATE_RUNTIME !== '1' || !environment.FAMILY_OS_RUNTIME_LOCK_DIR ||
      resolve(environment.FAMILY_OS_RUNTIME_LOCK_DIR) !== expected || basename(expected) !== LOCK_NAME || typeof process.getuid !== 'function') {
    throw new Error('The private Family OS start script must own the service lock');
  }
  try {
    const lock = lstatSync(expected);
    const pidFile = lstatSync(join(expected, 'pid'));
    if (!lock.isDirectory() || lock.isSymbolicLink() || lock.uid !== process.getuid() || (lock.mode & 0o777) !== 0o700 ||
        !pidFile.isFile() || pidFile.isSymbolicLink() || pidFile.nlink !== 1 || pidFile.uid !== process.getuid() || (pidFile.mode & 0o777) !== 0o600) {
      throw new Error('The private Family OS service lock is unsafe');
    }
    const rawPid = readFileSync(join(expected, 'pid'), 'utf8').trim();
    if (!/^\d{1,10}$/.test(rawPid)) throw new Error('The private Family OS service lock is invalid');
    try { process.kill(Number(rawPid), 0); }
    catch { throw new Error('The private Family OS service launcher is not running'); }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('The private Family OS')) throw error;
    throw new Error('The private Family OS service lock is unavailable');
  }
}
