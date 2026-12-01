import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { verifyRelease } from '../../tools/verify-release.mjs';

const commit = 'a'.repeat(40);
const headers = [
  'requirement_id', 'test_id', 'implementation_status', 'implementation_paths', 'assertion_ref', 'command',
  'expected', 'actual', 'exit_code', 'skipped_count', 'commit', 'timestamp', 'environment', 'artifact_path', 'artifact_sha256', 'live_status', 'automation',
];
const artifactText = 'synthetic release evidence\n';

function quoteCsv(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

async function fixture({ requirements = [{ id: 'W001', test_id: 'W-T-TEST01' }], rowOverrides = {}, gateOverrides = {} } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'family-os-release-check-'));
  await mkdir(path.join(root, 'master'), { recursive: true });
  await mkdir(path.join(root, 'qualification'), { recursive: true });
  await mkdir(path.join(root, 'evidence'), { recursive: true });
  await mkdir(path.join(root, 'src'), { recursive: true });
  await mkdir(path.join(root, 'tests'), { recursive: true });
  await writeFile(path.join(root, 'master/requirements.json'), JSON.stringify({ requirements }));
  await writeFile(path.join(root, 'evidence/test.log'), artifactText);
  await writeFile(path.join(root, 'src/feature.mjs'), 'export const implemented = true;\n');
  await writeFile(path.join(root, 'tests/example.test.mjs'), 'assert.equal(implemented, true);\n');
  const artifactSha = createHash('sha256').update(artifactText).digest('hex');
  const defaultRow = {
    requirement_id: 'W001',
    test_id: 'W-T-TEST01',
    implementation_status: 'PASS_ENGINEERING',
    implementation_paths: 'src/feature.mjs',
    assertion_ref: 'tests/example.test.mjs#T-01',
    command: 'npm run test:unit',
    expected: 'exact expected synthetic result',
    actual: 'PASS exact synthetic result',
    exit_code: '0',
    skipped_count: '0',
    commit,
    timestamp: '2026-11-26T21:00:00Z',
    environment: 'Node 26, fixture only',
    artifact_path: 'evidence/test.log',
    artifact_sha256: artifactSha,
    live_status: 'NOT_CONNECTED',
    automation: 'A0',
    ...rowOverrides,
  };
  const lines = [headers.join(','), headers.map((key) => quoteCsv(defaultRow[key])).join(',')];
  await writeFile(path.join(root, 'evidence/requirement-status.csv'), `${lines.join('\r\n')}\r\n`);
  const gates = [];
  for (let index = 0; index < 9; index += 1) {
    const artifactText = `synthetic Q${index} evidence\n`;
    const artifactPath = `evidence/Q${index}.log`;
    await writeFile(path.join(root, artifactPath), artifactText);
    gates.push({
      id: `Q${index}`,
      engineering_status: 'PASS_ENGINEERING',
      evidence: artifactPath,
      artifact_path: artifactPath,
      artifact_sha256: createHash('sha256').update(artifactText).digest('hex'),
      commit,
      exit_code: '0',
      skipped_count: '0',
      ...gateOverrides[`Q${index}`],
    });
  }
  const live_gate = { id: 'Q9', live_status: 'BLOCKED', evidence: 'Owner consent and seven-day observation pending.' };
  await writeFile(path.join(root, 'qualification/gate-status.json'), JSON.stringify({ releaseCommit: commit, gates, live_gate }));
  return { root, dispose: () => rm(root, { recursive: true, force: true }) };
}

test('release verifier accepts exact engineering evidence while keeping Q9 visibly blocked', async () => {
  const temp = await fixture();
  try {
    const result = verifyRelease(temp.root);
    assert.deepEqual(result.failures, []);
    assert.equal(result.summary.passCount, 1);
    assert.equal(result.summary.liveStatus, 'BLOCKED');
  } finally { await temp.dispose(); }
});

test('release verifier rejects a changed evidence artifact hash', async () => {
  const temp = await fixture({ rowOverrides: { artifact_sha256: '0'.repeat(64) } });
  try {
    const result = verifyRelease(temp.root);
    assert.ok(result.failures.some((failure) => failure.includes('artifact hash does not match')));
  } finally { await temp.dispose(); }
});

test('release verifier rejects an omitted requirement and any unqualified engineering gate', async () => {
  const temp = await fixture({
    requirements: [{ id: 'W001', test_id: 'W-T-TEST01' }, { id: 'W002', test_id: 'W-T-TEST02' }],
    gateOverrides: { Q4: { engineering_status: 'NOT_STARTED' } },
  });
  try {
    const result = verifyRelease(temp.root);
    assert.ok(result.failures.some((failure) => failure.includes('Missing requirement ledger row: W002')));
    assert.ok(result.failures.some((failure) => failure.includes('Q4 is NOT_STARTED')));
  } finally { await temp.dispose(); }
});

test('release verifier rejects nonzero or skipped tests and evidence from a different commit', async () => {
  const temp = await fixture({ rowOverrides: { exit_code: '1', skipped_count: '2', commit: 'b'.repeat(40) } });
  try {
    const result = verifyRelease(temp.root);
    assert.ok(result.failures.some((failure) => failure.includes('exit code 1')));
    assert.ok(result.failures.some((failure) => failure.includes('skipped count 2')));
    assert.ok(result.failures.some((failure) => failure.includes('not release')));
  } finally { await temp.dispose(); }
});
