import { createHash } from 'node:crypto';
import { readFileSync, lstatSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'csv-parse/sync';

const SCRIPT_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIRECTORY, '..');
const REQUIRED_GATES = Array.from({ length: 9 }, (_, index) => `Q${index}`);
const STATUSES = new Set(['NOT_STARTED', 'IMPLEMENTED_UNVERIFIED', 'PASS_ENGINEERING', 'FAIL', 'BLOCKED_EXTERNAL']);
const LIVE_STATUSES = new Set(['NOT_CONNECTED', 'PARTIAL', 'VERIFIED', 'STALE', 'REVOKED', 'BLOCKED']);
const AUTOMATION_STATUSES = new Set(['A0', 'A1', 'A2', 'A3', 'A4', 'UNASSESSED']);

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function safeArtifact(root, relativePath) {
  if (!relativePath || path.isAbsolute(relativePath) || relativePath.includes('\\')) return null;
  const resolved = path.resolve(root, relativePath);
  const relative = path.relative(root, resolved);
  if (!relative || relative.startsWith(`..${path.sep}`) || relative === '..') return null;
  try {
    const info = lstatSync(resolved);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) return null;
    return { resolved, bytes: readFileSync(resolved) };
  } catch {
    return null;
  }
}

function safeImplementationPath(root, relativePath) {
  if (!relativePath || path.isAbsolute(relativePath) || relativePath.includes('\\')) return false;
  const resolved = path.resolve(root, relativePath);
  const relative = path.relative(root, resolved);
  if (!relative || relative.startsWith(`..${path.sep}`) || relative === '..') return false;
  try {
    const info = lstatSync(resolved);
    return !info.isSymbolicLink() && (info.isFile() || info.isDirectory()) && (!info.isFile() || info.nlink === 1);
  } catch {
    return false;
  }
}

export function verifyRelease(root = ROOT, { checkBundle = root === ROOT, enforceFullCount = root === ROOT } = {}) {
  const failures = [];
  let requirements;
  let rows;
  let gateStatus;
  try {
    requirements = JSON.parse(readFileSync(path.join(root, 'master/requirements.json'), 'utf8')).requirements;
    rows = parse(readFileSync(path.join(root, 'evidence/requirement-status.csv'), 'utf8'), { columns: true, bom: true, skip_empty_lines: true });
    gateStatus = JSON.parse(readFileSync(path.join(root, 'qualification/gate-status.json'), 'utf8'));
    if (!Array.isArray(requirements) || !Array.isArray(rows) || !Array.isArray(gateStatus.gates)) throw new Error('Release registers have invalid top-level shapes');
  } catch (error) {
    return { failures: [`Required release register could not be read: ${error.message}`], summary: null };
  }

  const requirementIds = new Set(requirements.map((item) => item.id));
  if (enforceFullCount && (requirements.length !== 971 || requirementIds.size !== 971)) failures.push(`Expected exactly 971 distinct requirements; found ${requirements.length} rows and ${requirementIds.size} IDs.`);
  const moduleCounts = requirements.reduce((counts, item) => ({ ...counts, [item.module]: (counts[item.module] ?? 0) + 1 }), {});
  if (enforceFullCount) {
    for (const [module, expected] of Object.entries({ wallet: 638, platform: 116, purchases: 177, 'cross-module': 40 })) {
      if (moduleCounts[module] !== expected) failures.push(`Expected ${expected} ${module} requirements; found ${moduleCounts[module] ?? 0}.`);
    }
  }
  if (checkBundle) {
    try {
      execFileSync('python3', [path.join(root, 'tools/check_bundle.py')], { cwd: root, encoding: 'utf8', stdio: 'pipe' });
    } catch (error) {
      failures.push(`Binding bundle verification failed: ${String(error.stdout || error.stderr || error.message).trim()}`);
    }
  }
  const rowById = new Map();
  for (const row of rows) {
    if (rowById.has(row.requirement_id)) failures.push(`Duplicate requirement ledger row: ${row.requirement_id}`);
    rowById.set(row.requirement_id, row);
    if (!STATUSES.has(row.implementation_status)) failures.push(`Invalid engineering status for ${row.requirement_id}: ${row.implementation_status}`);
  }
  for (const id of requirementIds) {
    if (!rowById.has(id)) failures.push(`Missing requirement ledger row: ${id}`);
  }
  for (const id of rowById.keys()) {
    if (!requirementIds.has(id)) failures.push(`Unexpected requirement ledger row: ${id}`);
  }

  const releaseCommit = gateStatus.releaseCommit;
  if (typeof releaseCommit !== 'string' || !/^[0-9a-f]{40}$/.test(releaseCommit)) {
    failures.push('qualification/gate-status.json must name the exact 40-character release commit.');
  }

  const gateIds = new Set();
  for (const gate of gateStatus.gates ?? []) {
    if (gateIds.has(gate.id)) failures.push(`Duplicate release gate ${gate.id}.`);
    gateIds.add(gate.id);
  }
  for (const gateId of REQUIRED_GATES) {
    const gate = gateStatus.gates?.find((item) => item.id === gateId);
    if (!gate) failures.push(`Missing engineering gate ${gateId}.`);
    else if (gate.engineering_status !== 'PASS_ENGINEERING') failures.push(`${gateId} is ${gate.engineering_status}, not PASS_ENGINEERING.`);
    if (gate && (typeof gate.evidence !== 'string' || gate.evidence.trim().length < 8)) failures.push(`${gateId} has no substantive evidence reference.`);
    if (gate?.engineering_status === 'PASS_ENGINEERING') {
      for (const field of ['artifact_path', 'artifact_sha256', 'commit', 'exit_code', 'skipped_count']) {
        if (typeof gate[field] !== 'string' || gate[field].trim() === '') failures.push(`${gateId} is missing ${field}.`);
      }
      if (releaseCommit && gate.commit !== releaseCommit) failures.push(`${gateId} evidence is for ${gate.commit}, not release ${releaseCommit}.`);
      if (gate.exit_code !== '0') failures.push(`${gateId} has exit code ${gate.exit_code}; expected 0.`);
      if (gate.skipped_count !== '0') failures.push(`${gateId} has skipped count ${gate.skipped_count}; expected 0.`);
      if (!/^[0-9a-f]{64}$/.test(gate.artifact_sha256 ?? '')) failures.push(`${gateId} has an invalid artifact SHA-256.`);
      const artifact = safeArtifact(root, gate.artifact_path);
      if (!artifact) failures.push(`${gateId} artifact is missing, unsafe, or outside the repository: ${gate.artifact_path}.`);
      else if (sha256(artifact.bytes) !== gate.artifact_sha256) failures.push(`${gateId} artifact hash does not match ${gate.artifact_path}.`);
    }
  }
  const liveGate = gateStatus.live_gate;
  if (!liveGate || liveGate.id !== 'Q9') failures.push('Missing live qualification gate Q9.');
  else if (!new Set(['NOT_CONNECTED', 'PARTIAL', 'VERIFIED', 'STALE', 'REVOKED', 'BLOCKED']).has(liveGate.live_status)) failures.push(`Invalid Q9 live state: ${liveGate.live_status}.`);
  else if (typeof liveGate.evidence !== 'string' || liveGate.evidence.trim().length < 8) failures.push('Q9 has no substantive owner qualification status/evidence.');

  let passCount = 0;
  const statusCounts = {};
  for (const requirement of requirements) {
    const row = rowById.get(requirement.id);
    if (!row) continue;
    if (row.test_id !== requirement.test_id) failures.push(`${requirement.id} has test ID ${row.test_id}; expected ${requirement.test_id}.`);
    const status = row.implementation_status;
    statusCounts[status] = (statusCounts[status] ?? 0) + 1;
    if (!LIVE_STATUSES.has(row.live_status)) failures.push(`${requirement.id} has invalid live status ${row.live_status}.`);
    if (!AUTOMATION_STATUSES.has(row.automation)) failures.push(`${requirement.id} has invalid automation status ${row.automation}.`);
    if (status !== 'PASS_ENGINEERING') {
      failures.push(`${requirement.id} is ${status}.`);
      continue;
    }
    passCount += 1;
    for (const field of ['implementation_paths', 'assertion_ref', 'command', 'expected', 'actual', 'environment', 'timestamp', 'artifact_path', 'artifact_sha256', 'commit']) {
      if (typeof row[field] !== 'string' || row[field].trim() === '') failures.push(`${requirement.id} is missing ${field}.`);
    }
    if (row.timestamp && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(row.timestamp) || !Number.isFinite(Date.parse(row.timestamp)))) failures.push(`${requirement.id} has an invalid UTC evidence timestamp.`);
    if (row.exit_code !== '0') failures.push(`${requirement.id} has exit code ${row.exit_code}; expected 0.`);
    if (row.skipped_count !== '0') failures.push(`${requirement.id} has skipped count ${row.skipped_count}; expected 0.`);
    if (releaseCommit && row.commit !== releaseCommit) failures.push(`${requirement.id} evidence is for ${row.commit}, not release ${releaseCommit}.`);
    const assertionPath = row.assertion_ref.split('#', 1)[0].trim();
    if (!safeArtifact(root, assertionPath)) failures.push(`${requirement.id} assertion file is missing or unsafe: ${assertionPath}.`);
    if (!/^[0-9a-f]{64}$/.test(row.artifact_sha256 ?? '')) failures.push(`${requirement.id} has an invalid artifact SHA-256.`);
    const artifact = safeArtifact(root, row.artifact_path);
    if (!artifact) failures.push(`${requirement.id} artifact is missing, unsafe, or outside the repository: ${row.artifact_path}.`);
    else if (sha256(artifact.bytes) !== row.artifact_sha256) failures.push(`${requirement.id} artifact hash does not match ${row.artifact_path}.`);
    for (const implementationPath of row.implementation_paths.split(';').map((value) => value.trim()).filter(Boolean)) {
      const normalized = implementationPath.replaceAll('\\', '/');
      if (!safeImplementationPath(root, normalized)) failures.push(`${requirement.id} implementation path is missing or unsafe: ${implementationPath}.`);
    }
  }

  return {
    failures,
    summary: {
      requirementCount: requirements.length,
      ledgerRowCount: rows.length,
      passCount,
      statusCounts,
      bundleChecked: checkBundle,
      engineeringGates: gateStatus.gates?.filter((gate) => REQUIRED_GATES.includes(gate.id)).map(({ id, engineering_status }) => ({ id, engineering_status })) ?? [],
      liveStatus: liveGate?.live_status ?? 'MISSING',
      releaseCommit: releaseCommit ?? null,
    },
  };
}

function main() {
  const result = verifyRelease();
  console.log(JSON.stringify({ release: result.failures.length === 0 ? 'ENGINEERING_QUALIFIED' : 'BLOCKED', ...result.summary, failureCount: result.failures.length, failures: result.failures.slice(0, 60) }, null, 2));
  if (result.failures.length > 0) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
