import { createHash } from 'node:crypto';
import {
  closeSync, fchmodSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync,
  rmSync, linkSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { spawnSync, execFileSync } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)));
const SECRET_NAME = /(^|\/)\.env(?:\..*)?$/i;
const SENSITIVE_SUFFIX = /\.(?:sqlite\d*|db\d*|fosb|key(?:\.json)?|pem|p12|pfx|p8)$/i;
const SENSITIVE_DIRECTORY = /(^|\/)(?:node_modules|\.next|private-data|secrets|backups)(\/|$)/i;

class PackageError extends Error {}

function fail() { throw new PackageError('The private source release could not be packaged safely.'); }

function within(parent, child) {
  const path = relative(resolve(parent), resolve(child));
  return path === '' || (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path));
}

function checkedPath(path) {
  const absolute = resolve(path);
  let cursor = parse(absolute).root;
  for (const component of absolute.slice(cursor.length).split(sep).filter(Boolean)) {
    cursor = join(cursor, component);
    try { if (lstatSync(cursor).isSymbolicLink()) fail(); }
    catch (error) { if (error instanceof PackageError) throw error; if (error.code !== 'ENOENT') fail(); }
  }
  return absolute;
}

function privateDirectory(path) {
  const absolute = checkedPath(path);
  let stat;
  try { stat = lstatSync(absolute); } catch { fail(); }
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o700) fail();
  return absolute;
}

function externalPath(path, environment) {
  if (within(APP_ROOT, path) || [environment.FAMILY_OS_DATA_DIR, environment.FAMILY_OS_KEY_DIRECTORY,
    environment.FAMILY_OS_ENV_FILE].some((root) => root && within(root, path))) fail();
}

function runGit(args, options = {}) {
  try { return execFileSync('git', args, { cwd: APP_ROOT, ...options }); }
  catch { fail(); }
}

function trackedFiles(commit) {
  const paths = runGit(['ls-tree', '-r', '-z', '--name-only', commit], { encoding: 'buffer' })
    .toString('utf8').split('\0').filter(Boolean);
  for (const path of paths) {
    if ((SECRET_NAME.test(path) && !/(^|\/)\.env\.example$/i.test(path)) ||
        SENSITIVE_SUFFIX.test(path) || SENSITIVE_DIRECTORY.test(path)) fail();
  }
  return paths;
}

function hashFile(path) {
  return new Promise((resolveHash, reject) => {
    const hash = createHash('sha256');
    const input = createReadStream(path);
    input.on('data', (chunk) => hash.update(chunk));
    input.on('error', reject);
    input.on('end', () => resolveHash(hash.digest('hex')));
  });
}

function closeOutput(fd) {
  try { fsyncSync(fd); fchmodSync(fd, 0o600); } finally { closeSync(fd); }
}

async function packageRelease(destination, environment = process.env) {
  if (typeof destination !== 'string' || !isAbsolute(destination) || !destination.endsWith('.zip')) fail();
  const output = checkedPath(destination);
  const outputDirectory = privateDirectory(dirname(output));
  externalPath(output, environment);
  const checksumPath = `${output}.sha256`;
  externalPath(checksumPath, environment);
  if (output === checksumPath || readdirSync(outputDirectory).includes(output.slice(outputDirectory.length + 1)) ||
      readdirSync(outputDirectory).includes(checksumPath.slice(outputDirectory.length + 1))) fail();

  const commit = runGit(['rev-parse', '--verify', 'HEAD'], { encoding: 'utf8' }).trim();
  if (!/^[0-9a-f]{40,64}$/.test(commit)) fail();
  trackedFiles(commit);

  const staging = join(outputDirectory, `.family-os-release-${process.pid}-${createHash('sha256').update(String(Date.now())).digest('hex').slice(0, 12)}`);
  mkdirSync(staging, { mode: 0o700 });
  const archiveTemp = join(staging, 'source.zip');
  const checksumTemp = join(staging, 'source.zip.sha256');
  try {
    const archiveFd = openSync(archiveTemp, 'wx', 0o600);
    try {
      const result = spawnSync('git', ['archive', '--format=zip', `--prefix=family-os-v2-${commit.slice(0, 12)}/`, commit, '--', '.', ':(exclude)evidence'], {
        cwd: APP_ROOT, stdio: ['ignore', archiveFd, 'ignore'],
      });
      if (result.error || result.status !== 0) fail();
      closeOutput(archiveFd);
    } catch (error) {
      try { closeSync(archiveFd); } catch {}
      throw error;
    }
    const digest = await hashFile(archiveTemp);
    const sidecar = `${digest}  ${output.slice(outputDirectory.length + 1)}\n`;
    writeFileSync(checksumTemp, sidecar, { flag: 'wx', mode: 0o600 });
    const sidecarFd = openSync(checksumTemp, 'r+');
    closeOutput(sidecarFd);
    linkSync(archiveTemp, output);
    try { linkSync(checksumTemp, checksumPath); }
    catch (error) { unlinkSync(output); throw error; }
    unlinkSync(archiveTemp);
    unlinkSync(checksumTemp);
    return { commit, bytes: lstatSync(output).size, sha256: digest, archivePath: output, checksumPath };
  } finally { rmSync(staging, { recursive: true, force: true }); }
}

const destination = process.argv[2];
if (!destination || process.argv.length !== 3) {
  process.stderr.write('usage: npm run package:private-release -- /absolute/private/path/family-os-source.zip\n');
  process.exitCode = 2;
} else {
  try {
    const result = await packageRelease(destination);
    process.stdout.write(`source_release_packaged commit=${result.commit} bytes=${result.bytes} sha256=${result.sha256}\n`);
  } catch {
    process.stderr.write('source_release_package_failed_check_private_destination_and_tracked_files\n');
    process.exitCode = 1;
  }
}
