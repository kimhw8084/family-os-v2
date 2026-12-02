import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import yauzl from 'yauzl';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const PACKAGE_SCRIPT = join(ROOT, 'tools/package-private-release.mjs');

function zipNames(path) {
  return new Promise((resolveNames, reject) => {
    yauzl.open(path, { lazyEntries: true }, (error, zip) => {
      if (error) return reject(error);
      const names = [];
      zip.once('error', reject);
      zip.once('end', () => resolveNames(names));
      zip.on('entry', (entry) => { names.push(entry.fileName); zip.readEntry(); });
      zip.readEntry();
    });
  });
}

test('R1-Q6 private source package hashes the committed tree and excludes local secrets', async () => {
  const outputRoot = mkdtempSync(join(realpathSync(tmpdir()), 'family-os-release-test-'));
  chmodSync(outputRoot, 0o700);
  const suffix = randomUUID();
  const output = join(outputRoot, 'family-os-source.zip');
  const localSecret = join(ROOT, `.env.r1q6-test-${suffix}`);
  const secretMarker = `synthetic-local-secret-${suffix}`;
  writeFileSync(localSecret, secretMarker, { mode: 0o600, flag: 'wx' });
  try {
    const result = execFileSync(process.execPath, [PACKAGE_SCRIPT, output], { cwd: ROOT, encoding: 'utf8' });
    const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
    const archive = readFileSync(output);
    const digest = createHash('sha256').update(archive).digest('hex');
    const checksumText = readFileSync(`${output}.sha256`, 'utf8');
    const names = await zipNames(output);
    const prefix = `family-os-v2-${commit.slice(0, 12)}/`;

    assert.match(result, new RegExp(`commit=${commit}.*sha256=${digest}`));
    assert.match(checksumText, new RegExp(`^${digest}  family-os-source\\.zip\\n$`));
    assert.equal(lstatSync(output).mode & 0o777, 0o600);
    assert.equal(lstatSync(`${output}.sha256`).mode & 0o777, 0o600);
    assert.ok(names.includes(`${prefix}package.json`));
    assert.ok(names.includes(`${prefix}package-lock.json`));
    assert.ok(names.includes(`${prefix}scripts/install-private.sh`));
    assert.ok(names.includes(`${prefix}scripts/start-private.sh`));
    assert.ok(names.includes(`${prefix}tools/package-private-release.mjs`));
    assert.ok(names.includes(`${prefix}tests/platform/private-release.test.mjs`));
    assert.ok(names.some((name) => name.startsWith(`${prefix}packages/platform/`)));
    assert.equal(names.some((name) => name.includes('/evidence/')), false, 'private run evidence and screenshots are not bundled');
    assert.equal(names.some((name) => name.includes('node_modules/') || name.includes('/.next/')), false);
    assert.equal(names.some((name) => /(^|\/)\.env(?:\.|$)|\.(?:sqlite\d*|db\d*|fosb|key(?:\.json)?|pem|p12|pfx|p8)$/i.test(name.slice(prefix.length))), false);
    assert.equal(archive.includes(Buffer.from(secretMarker)), false, 'the local untracked environment secret never enters the archive');
  } finally {
    rmSync(localSecret, { force: true });
    rmSync(outputRoot, { recursive: true, force: true });
  }
});

test('R1-Q6 release packaging rejects checkout destinations and symlink traversal without writing files', () => {
  const linkedParent = join(realpathSync(tmpdir()), `family-os-release-link-${randomUUID()}`);
  const safeParent = mkdtempSync(join(realpathSync(tmpdir()), 'family-os-release-safe-'));
  chmodSync(safeParent, 0o700);
  symlinkSync(safeParent, linkedParent, 'dir');
  try {
    const inside = spawnSync(process.execPath, [PACKAGE_SCRIPT, join(ROOT, 'private-source.zip')], { cwd: ROOT, encoding: 'utf8' });
    assert.notEqual(inside.status, 0);
    assert.match(inside.stderr, /source_release_package_failed/);

    const throughLink = spawnSync(process.execPath, [PACKAGE_SCRIPT, join(linkedParent, 'private-source.zip')], { cwd: ROOT, encoding: 'utf8' });
    assert.notEqual(throughLink.status, 0);
    assert.match(throughLink.stderr, /source_release_package_failed/);
    assert.equal(lstatSync(join(safeParent, 'private-source.zip'), { throwIfNoEntry: false }), undefined);
  } finally {
    rmSync(linkedParent, { force: true });
    rmSync(safeParent, { recursive: true, force: true });
  }
});
