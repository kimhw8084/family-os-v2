import { chmodSync, mkdirSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const nodeModules = join(repoRoot, 'node_modules');
const dataDirectory = resolve(process.env.FAMILY_OS_DATA_DIR || '');
const temporaryRoot = realpathSync(tmpdir());
const fromTemporaryRoot = relative(temporaryRoot, dataDirectory);
const fromRepo = relative(repoRoot, dataDirectory);
const port = Number(process.argv[2]);
if (!isAbsolute(dataDirectory) || fromTemporaryRoot === '' || fromTemporaryRoot === '..' || fromTemporaryRoot.startsWith(`..${sep}`) ||
    fromRepo === '' || (!fromRepo.startsWith(`..${sep}`) && !isAbsolute(fromRepo)) ||
    !Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error('Development browser server requires an isolated temporary data directory and valid port');
}

mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
chmodSync(dataDirectory, 0o700);
const lockDirectory = join(dataDirectory, '.family-os-running.lock');
mkdirSync(lockDirectory, { mode: 0o700 });
chmodSync(lockDirectory, 0o700);
const pidFile = join(lockDirectory, 'pid');
writeFileSync(pidFile, `${process.pid}\n`, { mode: 0o600, flag: 'wx' });
chmodSync(pidFile, 0o600);

const environment = {
  ...process.env,
  FAMILY_OS_PRIVATE_RUNTIME: '1',
  FAMILY_OS_RUNTIME_LOCK_DIR: lockDirectory,
  NEXT_TELEMETRY_DISABLED: '1',
};
const web = spawn(process.execPath, [join(nodeModules, 'next/dist/bin/next'), 'dev', 'apps/web', '--hostname', '127.0.0.1', '--port', String(port)], {
  cwd: repoRoot, env: environment, stdio: 'inherit',
});
let worker = null;
let stopping = false;

async function waitForRuntime() {
  const url = `http://127.0.0.1:${port}/api/v1/session`;
  for (let attempt = 0; attempt < 1200; attempt += 1) {
    if (web.exitCode !== null) throw new Error('Development web server exited before its API runtime was ready');
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (response.status < 500) return;
    } catch { /* Next is still starting. */ }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 50));
  }
  throw new Error('Development web server did not become ready for the private worker');
}

async function stop(exitCode) {
  if (stopping) return;
  stopping = true;
  for (const child of [web, worker].filter(Boolean)) if (child.exitCode === null && !child.killed) child.kill('SIGTERM');
  const children = [web, worker].filter(Boolean);
  const exited = Promise.all(children.map((child) => child.exitCode !== null ? Promise.resolve() : new Promise((resolveExit) => child.once('close', resolveExit))));
  const forceKill = setTimeout(() => {
    for (const child of children) if (child.exitCode === null) child.kill('SIGKILL');
  }, 5000);
  forceKill.unref();
  await exited;
  clearTimeout(forceKill);
  try { unlinkSync(pidFile); } catch { /* The test profile is disposable. */ }
  try { rmdirSync(lockDirectory); } catch { /* A non-empty lock remains a visible cleanup failure. */ }
  process.exitCode = exitCode;
}

process.once('SIGINT', () => { void stop(0); });
process.once('SIGTERM', () => { void stop(0); });
web.once('error', () => { void stop(1); });
web.once('close', (code) => { if (!stopping) void stop(code ?? 1); });

try {
  await waitForRuntime();
  worker = spawn(process.execPath, ['apps/worker/index.mjs'], { cwd: repoRoot, env: environment, stdio: 'inherit' });
  worker.once('error', () => { void stop(1); });
  worker.once('close', (code) => { if (!stopping) void stop(code ?? 1); });
} catch {
  await stop(1);
}
