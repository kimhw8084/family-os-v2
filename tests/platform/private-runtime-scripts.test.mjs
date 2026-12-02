import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const INSTALL_SCRIPT = join(ROOT, 'scripts/install-private.sh');
const START_SCRIPT = join(ROOT, 'scripts/start-private.sh');

function privateRoot(prefix) {
  const path = mkdtempSync(join(realpathSync(tmpdir()), prefix));
  chmodSync(path, 0o700);
  return path;
}

function writeOwnerEnvironment(path, values) {
  writeFileSync(path, Object.entries(values).map(([key, value]) => `${key}=${value}`).join('\n') + '\n', { mode: 0o600, flag: 'wx' });
  chmodSync(path, 0o600);
}

function runScript(script, envFile) {
  return spawnSync('bash', [script], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, FAMILY_OS_ENV_FILE: envFile },
  });
}

test('private installer refuses symlinked owner environment and data paths before package commands', () => {
  const root = privateRoot('family-os-install-safety-');
  const data = join(root, 'data');
  const envFile = join(root, 'family-os.env');
  const envLink = join(root, 'family-os-env-link');
  const dataLink = join(root, 'data-link');
  try {
    mkdirSync(data, { mode: 0o700 });
    chmodSync(data, 0o700);
    writeOwnerEnvironment(envFile, { FAMILY_OS_DATA_DIR: join(dataLink, 'new-data') });
    symlinkSync(envFile, envLink);
    symlinkSync(data, dataLink, 'dir');

    const symlinkedEnvironment = runScript(INSTALL_SCRIPT, envLink);
    assert.equal(symlinkedEnvironment.status, 2);
    assert.equal(symlinkedEnvironment.stdout, '');

    const symlinkedData = runScript(INSTALL_SCRIPT, envFile);
    assert.equal(symlinkedData.status, 2);
    assert.equal(symlinkedData.stdout, '', 'npm is not invoked when a data path crosses a symlink');
    assert.equal(lstatSync(join(data, 'new-data'), { throwIfNoEntry: false }), undefined);

    const traversalEnv = join(root, 'traversal.env');
    const traversalTarget = `${ROOT}/../family-os-r1q6-traversal-${process.pid}`;
    writeOwnerEnvironment(traversalEnv, { FAMILY_OS_DATA_DIR: traversalTarget });
    const traversal = runScript(INSTALL_SCRIPT, traversalEnv);
    assert.equal(traversal.status, 2);
    assert.equal(traversal.stdout, '', 'lexical checkout traversal is rejected before npm runs');
    assert.equal(lstatSync(traversalTarget, { throwIfNoEntry: false }), undefined);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('private launcher rejects a public bind and removes its lock on validation failure', () => {
  const root = privateRoot('family-os-start-safety-');
  const data = join(root, 'data');
  const keys = join(root, 'keys');
  const envFile = join(root, 'family-os.env');
  try {
    mkdirSync(data, { mode: 0o700 });
    mkdirSync(keys, { mode: 0o700 });
    chmodSync(data, 0o700);
    chmodSync(keys, 0o700);
    writeOwnerEnvironment(envFile, {
      FAMILY_OS_DATA_DIR: data,
      FAMILY_OS_KEY_DIRECTORY: keys,
      FAMILY_OS_BIND_HOST: '0.0.0.0',
      FAMILY_OS_PORT: '43219',
    });

    const result = runScript(START_SCRIPT, envFile);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.equal(lstatSync(join(data, '.family-os-running.lock'), { throwIfNoEntry: false }), undefined,
      'failed private-bind validation cleans the acquired service lock');

    const portEnv = join(root, 'invalid-port.env');
    writeOwnerEnvironment(portEnv, {
      FAMILY_OS_DATA_DIR: data,
      FAMILY_OS_KEY_DIRECTORY: keys,
      FAMILY_OS_BIND_HOST: '127.0.0.1',
      FAMILY_OS_PORT: '70000',
    });
    const invalidPort = runScript(START_SCRIPT, portEnv);
    assert.equal(invalidPort.status, 2);
    assert.equal(invalidPort.stdout, '');
    assert.equal(lstatSync(join(data, '.family-os-running.lock'), { throwIfNoEntry: false }), undefined,
      'failed port validation cleans the acquired service lock');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
