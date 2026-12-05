import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, realpathSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createKeyFile } from '../packages/platform/crypto/index.mjs';

const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);
if (nodeMajor < 26 || (nodeMajor === 26 && nodeMinor < 13)) {
  process.stderr.write(`Family OS browser qualification requires Node 26.13.0 or newer; current runtime is ${process.versions.node}.\n`);
  process.exit(2);
}

const projectNames = ['chromium-desktop', 'webkit-desktop', 'chromium-mobile', 'webkit-mobile'];
const args = process.argv.slice(2);
const requestedProjects = [];
const testArgs = [];
for (let index = 0; index < args.length; index += 1) {
  const argument = args[index];
  if (argument === '--project') {
    if (!args[index + 1]) throw new Error('--project requires a browser project name');
    requestedProjects.push(args[index + 1]);
    index += 1;
  } else if (argument.startsWith('--project=')) {
    requestedProjects.push(argument.slice('--project='.length));
  } else {
    testArgs.push(argument);
  }
}

const projects = requestedProjects.length === 0 ? projectNames : [...new Set(requestedProjects)];
for (const project of projects) {
  if (!projectNames.includes(project)) throw new Error(`Unknown Playwright project: ${project}`);
}

const baseTestPort = Number(process.env.FAMILY_OS_TEST_PORT || '3100');
if (!Number.isInteger(baseTestPort) || baseTestPort < 1024 || baseTestPort > 65495) {
  throw new Error('FAMILY_OS_TEST_PORT must be an integer between 1024 and 65495');
}
const temporaryRoot = realpathSync(tmpdir());
const requestedDataDirectory = resolve(process.env.FAMILY_OS_E2E_DATA_DIR || join(temporaryRoot, 'family-os-v2-playwright'));
const canonicalParent = realpathSync(dirname(requestedDataDirectory));
if (canonicalParent !== temporaryRoot && !canonicalParent.startsWith(`${temporaryRoot}${sep}`)) {
  throw new Error('FAMILY_OS_E2E_DATA_DIR must be inside the system temporary directory');
}
const dataDirectoryPrefix = basename(requestedDataDirectory);
const cli = resolve('node_modules/@playwright/test/cli.js');
function collectSpecFiles(directory = 'tests/e2e', relativeDirectory = '') {
  const entries = readdirSync(join(directory, relativeDirectory), { withFileTypes: true })
    .sort((left, right) => left.name.localeCompare(right.name));
  return entries.flatMap((entry) => {
    const relativePath = join(relativeDirectory, entry.name);
    if (entry.isDirectory()) return collectSpecFiles(directory, relativePath);
    return /\.(?:spec|test)\.[cm]?[jt]sx?$/.test(entry.name) ? [join(directory, relativePath)] : [];
  });
}
const explicitSpecs = testArgs.filter((argument) =>
  !argument.startsWith('-') && /\.(?:spec|test)\.[cm]?[jt]sx?$/.test(argument));
const extraArgs = testArgs.filter((argument) => !explicitSpecs.includes(argument));
const testGroups = (explicitSpecs.length ? explicitSpecs : collectSpecFiles())
  .map((specFile) => [specFile, ...extraArgs]);
let exitCode = 0;

for (const [index, project] of projects.entries()) {
  const testPort = baseTestPort + index * 10;
  const origin = `http://127.0.0.1:${testPort}`;
  for (const [groupIndex, group] of testGroups.entries()) {
    const groupName = group[0].replace(/^tests\/e2e\//, '').replace(/\.[^.]+$/, '');
    const safeGroupName = groupName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 72);
    const artifactTag = `${project}-${safeGroupName || `spec-${groupIndex + 1}`}`;
    const dataDirectory = join(canonicalParent, `${dataDirectoryPrefix}-${artifactTag}`);
    const storageStatePath = join(dataDirectory, 'storage-state.json');
    const keyDirectory = join(dataDirectory, 'key-ring');
    rmSync(dataDirectory, { recursive: true, force: true });
    mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
    chmodSync(dataDirectory, 0o700);
    createKeyFile(join(keyDirectory, 'e2e-v1.key.json'), { keyId: 'e2e-v1' });
    createKeyFile(join(keyDirectory, 'e2e-db-v1.key.json'), { keyId: 'e2e-db-v1' });

    const environment = {
      ...process.env,
      // Playwright's webServer starts Next through npm. Make sure npm's
      // `/usr/bin/env node` resolves to the same supported runtime that runs
      // this runner, even when the invoking shell PATH begins with an older Node.
      PATH: [dirname(process.execPath), process.env.PATH].filter(Boolean).join(delimiter),
      FAMILY_OS_TEST_PORT: String(testPort),
      FAMILY_OS_DATA_DIR: dataDirectory,
      FAMILY_OS_E2E_DATA_DIR: dataDirectory,
      FAMILY_OS_E2E_STORAGE_STATE: storageStatePath,
      FAMILY_OS_E2E_ARTIFACT_TAG: artifactTag,
      FAMILY_OS_ORIGIN: origin,
      FAMILY_OS_AUTH_SECRET: randomBytes(32).toString('base64url'),
      FAMILY_OS_KEY_DIRECTORY: keyDirectory,
      FAMILY_OS_ACTIVE_KEY_ID: 'e2e-v1',
      FAMILY_OS_DATABASE_KEY_ID: 'e2e-db-v1',
      FAMILY_OS_KEY_IDS: 'e2e-v1,e2e-db-v1',
    };
    if (safeGroupName === 'oauth-cross-site-callback-spec') {
      environment.FAMILY_OS_GOOGLE_OAUTH_CLIENT_ID = 'synthetic-e2e-client-1234567890.apps.googleusercontent.com';
      environment.FAMILY_OS_GOOGLE_OAUTH_CLIENT_SECRET = 'synthetic-e2e-only-oauth-client-secret';
      environment.FAMILY_OS_GOOGLE_OAUTH_REDIRECT_URI = `${origin}/api/connectors/google-gmail/callback`;
    }

    console.log(`\n=== Playwright ${project} / ${safeGroupName} with isolated synthetic data ===`);
    let result;
    try {
      result = spawnSync(process.execPath, [cli, 'test', ...group, `--project=${project}`], {
        cwd: process.cwd(),
        env: environment,
        stdio: 'inherit',
      });
    } finally {
      rmSync(dataDirectory, { recursive: true, force: true });
    }
    if (result.error) throw result.error;
    if ((result.status ?? 1) !== 0) exitCode = result.status ?? 1;
  }
}

process.exitCode = exitCode;
