import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const launcher = join(root, 'scripts', 'start-private.sh');

function rejectedLaunch(environment) {
  const privateRoot = mkdtempSync(join(tmpdir(), 'family-os-launch-test-'));
  try {
    const dataDirectory = join(privateRoot, 'data');
    const keyDirectory = join(privateRoot, 'keys');
    const environmentFile = join(privateRoot, 'family-os.env');
    writeFileSync(environmentFile, `FAMILY_OS_DATA_DIR=${dataDirectory}\nFAMILY_OS_KEY_DIRECTORY=${keyDirectory}\n`, { mode: 0o600 });
    chmodSync(environmentFile, 0o600);
    const result = spawnSync('bash', [launcher], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: [dirname(process.execPath), process.env.PATH ?? ''].filter(Boolean).join(':'),
        FAMILY_OS_ENV_FILE: environmentFile,
        ...environment,
      },
      timeout: 10_000,
    });
    assert.equal(result.error, undefined, result.error?.message);
    assert.equal(result.signal, null);
    assert.equal(result.status, 2, `${result.stdout}\n${result.stderr}`);
    assert.equal(existsSync(join(dataDirectory, '.family-os-running.lock')), false,
      'a rejected configuration must not leave a service lock that blocks recovery');
  } finally {
    rmSync(privateRoot, { recursive: true, force: true });
  }
}

test('private launcher rejects public bind addresses before creating a service lock', () => {
  rejectedLaunch({ FAMILY_OS_BIND_HOST: '0.0.0.0', FAMILY_OS_PORT: '3000' });
});

test('private launcher rejects invalid ports before creating a service lock', () => {
  rejectedLaunch({ FAMILY_OS_BIND_HOST: '127.0.0.1', FAMILY_OS_PORT: '70000' });
});
