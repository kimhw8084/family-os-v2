import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'csv-parse/sync';
import { verifyRelease as verifyFullRelease } from './verify-release.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENGINEERING_STATUSES = new Set(['NOT_STARTED', 'IMPLEMENTED_UNVERIFIED', 'PASS_ENGINEERING', 'FAIL', 'BLOCKED_EXTERNAL']);
const LIVE_STATUSES = new Set(['NOT_CONNECTED', 'PARTIAL', 'VERIFIED', 'STALE', 'REVOKED', 'BLOCKED']);
const AUTOMATION_STATUSES = new Set(['UNASSESSED', 'A0', 'A1', 'A2', 'A3', 'A4']);

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function readJson(relative) {
  return JSON.parse(readFileSync(path.join(ROOT, relative), 'utf8'));
}

function safeFile(relative) {
  if (typeof relative !== 'string' || !relative || path.isAbsolute(relative) || relative.includes('\\')) return null;
  const resolved = path.resolve(ROOT, relative);
  const childPath = path.relative(ROOT, resolved);
  if (!childPath || childPath.startsWith(`..${path.sep}`) || childPath === '..') return null;
  try {
    const stat = lstatSync(resolved);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) return null;
    return { bytes: readFileSync(resolved) };
  } catch {
    return null;
  }
}

function safeImplementationPath(relative) {
  if (typeof relative !== 'string' || !relative || path.isAbsolute(relative) || relative.includes('\\')) return false;
  const resolved = path.resolve(ROOT, relative);
  const childPath = path.relative(ROOT, resolved);
  if (!childPath || childPath.startsWith(`..${path.sep}`) || childPath === '..') return false;
  try {
    const stat = lstatSync(resolved);
    return !stat.isSymbolicLink() && (stat.isFile() || stat.isDirectory()) && (!stat.isFile() || stat.nlink === 1);
  } catch {
    return false;
  }
}

function verifyEvidenceArtifact(failures, label, fields, expectedCommit) {
  if (typeof fields.evidence !== 'string' || fields.evidence.trim().length < 8) failures.push(`${label} has no substantive evidence reference.`);
  for (const field of ['artifact_path', 'artifact_sha256', 'commit', 'exit_code', 'skipped_count']) {
    if (typeof fields[field] !== 'string' || !fields[field].trim()) failures.push(`${label} is missing ${field}.`);
  }
  if (fields.commit !== expectedCommit) failures.push(`${label} evidence is for ${fields.commit}, not release ${expectedCommit}.`);
  if (fields.exit_code !== '0') failures.push(`${label} has exit code ${fields.exit_code}; expected 0.`);
  if (fields.skipped_count !== '0') failures.push(`${label} has skipped count ${fields.skipped_count}; expected 0.`);
  if (!/^[0-9a-f]{64}$/.test(fields.artifact_sha256 ?? '')) failures.push(`${label} has an invalid artifact SHA-256.`);
  const artifact = safeFile(fields.artifact_path);
  if (!artifact) failures.push(`${label} artifact is missing or unsafe: ${fields.artifact_path}.`);
  else if (sha256(artifact.bytes) !== fields.artifact_sha256) failures.push(`${label} artifact hash does not match ${fields.artifact_path}.`);
}

export function readReleaseState() {
  try {
    const requirementsDoc = readJson('master/requirements.json');
    const definitions = readJson('qualification/release-gates.json');
    const state = readJson('qualification/scoped-gate-status.json');
    const scopeRows = parse(readFileSync(path.join(ROOT, 'qualification/release-scope.csv'), 'utf8'), {
      columns: true, bom: true, skip_empty_lines: true,
    });
    const requirementRows = parse(readFileSync(path.join(ROOT, 'evidence/requirement-status.csv'), 'utf8'), {
      columns: true, bom: true, skip_empty_lines: true,
    });
    if (requirementsDoc.count !== 971 || requirementsDoc.requirements?.length !== 971) throw new Error('Frozen requirement register is not exactly 971 IDs');
    if (definitions.schemaVersion !== 1 || state.schemaVersion !== 1 || !definitions.releases || !state.releases) throw new Error('Scoped release register has invalid schema');
    for (const [label, releases] of [['definitions', definitions.releases], ['status', state.releases]]) {
      if (JSON.stringify(Object.keys(releases).sort()) !== JSON.stringify(['R1', 'R2', 'R3'])) throw new Error(`${label} must define exactly R1, R2 and R3`);
    }
    return { requirements: requirementsDoc.requirements, definitions, state, scopeRows, requirementRows };
  } catch (error) {
    return { loadError: error.message };
  }
}

export function validateScope(failures, requirements, scopeRows, { checkPolicy = true } = {}) {
  const sourceById = new Map(requirements.map((item) => [item.id, item]));
  const scopeById = new Map();
  for (const row of scopeRows) {
    if (scopeById.has(row.requirement_id)) failures.push(`Duplicate release-scope mapping: ${row.requirement_id}.`);
    scopeById.set(row.requirement_id, row);
    const source = sourceById.get(row.requirement_id);
    if (!source) failures.push(`Release scope contains unknown requirement ${row.requirement_id}.`);
    else {
      if (row.module !== source.module) failures.push(`${row.requirement_id} scope module differs from the frozen register.`);
      if (row.category !== source.category) failures.push(`${row.requirement_id} scope category differs from the frozen register.`);
    }
    if (!['R1', 'R2', 'R3'].includes(row.release)) failures.push(`${row.requirement_id} has invalid release ${row.release}.`);
    const expectedDependencies = row.release === 'R1' ? '' : row.release === 'R2' ? 'R1' : 'R1;R2';
    if (row.depends_on_release !== expectedDependencies) failures.push(`${row.requirement_id} has invalid release dependency list.`);
    if (!row.dependency_group?.trim() || !row.scope_reason?.trim()) failures.push(`${row.requirement_id} lacks a dependency group or rationale.`);
  }
  for (const id of sourceById.keys()) if (!scopeById.has(id)) failures.push(`Requirement ${id} is missing from release scope.`);
  if (checkPolicy) {
    try {
      execFileSync('python3', [path.join(ROOT, 'tools/generate-release-scope.py'), '--check'], { cwd: ROOT, stdio: 'pipe' });
    } catch (error) {
      failures.push(`Deterministic release-scope policy validation failed: ${String(error.stdout || error.stderr || error.message).trim()}`);
    }
  }
  return scopeById;
}

function verifyRelease(releaseId, mode, data, failures, stack = new Set()) {
  const { requirements, definitions, state, scopeRows, requirementRows } = data;
  const definition = definitions.releases[releaseId];
  const releaseState = state.releases[releaseId];
  if (!definition || !releaseState) {
    failures.push(`Release ${releaseId} is not defined in both scoped release registers.`);
    return { requirementCount: 0, statusCounts: {}, deferredCount: 971, releaseCommit: null, engineeringStatus: 'BLOCKED', householdStatus: 'BLOCKED' };
  }
  if (stack.has(releaseId)) {
    failures.push(`Release dependency cycle detected at ${releaseId}.`);
    return { requirementCount: 0, statusCounts: {}, deferredCount: 971, releaseCommit: null, engineeringStatus: 'BLOCKED', householdStatus: 'BLOCKED' };
  }
  stack.add(releaseId);

  validateScope(failures, requirements, scopeRows);
  const selectedRows = scopeRows.filter((row) => row.release === releaseId);
  const statusById = new Map();
  for (const row of requirementRows) {
    if (statusById.has(row.requirement_id)) failures.push(`Duplicate requirement ledger row: ${row.requirement_id}.`);
    statusById.set(row.requirement_id, row);
    if (!ENGINEERING_STATUSES.has(row.implementation_status)) failures.push(`Invalid engineering status for ${row.requirement_id}: ${row.implementation_status}.`);
  }
  for (const requirement of requirements) if (!statusById.has(requirement.id)) failures.push(`Missing requirement ledger row: ${requirement.id}.`);
  for (const id of statusById.keys()) if (!requirements.some((item) => item.id === id)) failures.push(`Unexpected requirement ledger row: ${id}.`);

  const expectedDependencies = definition.dependsOn ?? [];
  const dependencyStatuses = [];
  for (const dependency of expectedDependencies) {
    const dependencyFailures = [];
    const upstream = verifyRelease(dependency, 'engineering', data, dependencyFailures, stack);
    dependencyStatuses.push({ release: dependency, engineeringStatus: upstream.engineeringStatus });
    if (upstream.engineeringStatus !== 'ENGINEERING_QUALIFIED') failures.push(`${releaseId} is blocked by unqualified dependency ${dependency} (${dependencyFailures.length} scoped issues).`);
  }

  const requiredGateIds = (definition.engineeringGates ?? []).map((gate) => gate.id);
  const gateRows = releaseState.engineeringGates;
  if (!Array.isArray(gateRows)) failures.push(`${releaseId} has no engineering gate records.`);
  const gateById = new Map();
  for (const gate of gateRows ?? []) {
    if (gateById.has(gate.id)) failures.push(`Duplicate scoped engineering gate ${gate.id}.`);
    gateById.set(gate.id, gate);
    if (!requiredGateIds.includes(gate.id)) failures.push(`Unexpected scoped engineering gate ${gate.id}.`);
  }
  for (const gateId of requiredGateIds) {
    const gate = gateById.get(gateId);
    if (!gate) failures.push(`Missing scoped engineering gate ${gateId}.`);
    else if (gate.engineering_status !== 'PASS_ENGINEERING') failures.push(`${gateId} is ${gate.engineering_status}, not PASS_ENGINEERING.`);
  }

  const releaseCommit = releaseState.releaseCommit;
  if (typeof releaseCommit !== 'string' || !/^[0-9a-f]{40}$/.test(releaseCommit)) failures.push(`${releaseId} scoped status must name an exact 40-character release commit.`);
  for (const gate of gateById.values()) {
    if (gate.engineering_status === 'PASS_ENGINEERING') verifyEvidenceArtifact(failures, gate.id, gate, releaseCommit);
  }

  const statusCounts = {};
  for (const scope of selectedRows) {
    const requirement = requirements.find((item) => item.id === scope.requirement_id);
    const row = statusById.get(scope.requirement_id);
    if (!row) continue;
    if (row.test_id !== requirement.test_id) failures.push(`${scope.requirement_id} has test ID ${row.test_id}; expected ${requirement.test_id}.`);
    if (!LIVE_STATUSES.has(row.live_status)) failures.push(`${scope.requirement_id} has invalid live status ${row.live_status}.`);
    if (!AUTOMATION_STATUSES.has(row.automation)) failures.push(`${scope.requirement_id} has invalid automation status ${row.automation}.`);
    statusCounts[row.implementation_status] = (statusCounts[row.implementation_status] ?? 0) + 1;
    if (row.implementation_status !== 'PASS_ENGINEERING') {
      failures.push(`${scope.requirement_id} is ${row.implementation_status} in ${releaseId}.`);
      continue;
    }
    for (const field of ['implementation_paths', 'assertion_ref', 'command', 'expected', 'actual', 'environment', 'timestamp', 'artifact_path', 'artifact_sha256', 'commit']) {
      if (typeof row[field] !== 'string' || !row[field].trim()) failures.push(`${scope.requirement_id} is missing ${field}.`);
    }
    if (row.commit !== releaseCommit) failures.push(`${scope.requirement_id} evidence is for ${row.commit}, not release ${releaseCommit}.`);
    if (row.exit_code !== '0') failures.push(`${scope.requirement_id} has exit code ${row.exit_code}; expected 0.`);
    if (row.skipped_count !== '0') failures.push(`${scope.requirement_id} has skipped count ${row.skipped_count}; expected 0.`);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(row.timestamp ?? '') || !Number.isFinite(Date.parse(row.timestamp))) failures.push(`${scope.requirement_id} has an invalid UTC evidence timestamp.`);
    if (!/^[0-9a-f]{64}$/.test(row.artifact_sha256 ?? '')) failures.push(`${scope.requirement_id} has an invalid artifact SHA-256.`);
    const artifact = safeFile(row.artifact_path);
    if (!artifact) failures.push(`${scope.requirement_id} artifact is missing or unsafe: ${row.artifact_path}.`);
    else if (sha256(artifact.bytes) !== row.artifact_sha256) failures.push(`${scope.requirement_id} artifact hash does not match ${row.artifact_path}.`);
    const assertionFile = row.assertion_ref.split('#', 1)[0].trim();
    if (!safeFile(assertionFile)) failures.push(`${scope.requirement_id} assertion file is missing or unsafe: ${assertionFile}.`);
    for (const implementationPath of row.implementation_paths.split(';').map((value) => value.trim()).filter(Boolean)) {
      if (!safeImplementationPath(implementationPath)) failures.push(`${scope.requirement_id} implementation path is missing or unsafe: ${implementationPath}.`);
    }
  }

  const engineeringFailures = failures.length;
  let liveGateStatus = 'BLOCKED';
  const liveGate = releaseState.liveGate;
  if (liveGate && liveGate.id !== definition.liveGate?.id) failures.push(`${releaseId} live gate ID differs from its definition.`);
  if (liveGate && !LIVE_STATUSES.has(liveGate.live_status)) failures.push(`${releaseId} has invalid live status ${liveGate.live_status}.`);
  if (liveGate) {
    liveGateStatus = liveGate.live_status;
    if (mode === 'household' && liveGate.live_status !== 'VERIFIED') failures.push(`${liveGate.id} is ${liveGate.live_status}, not VERIFIED for household operation.`);
    if (liveGate.live_status === 'VERIFIED') verifyEvidenceArtifact(failures, liveGate.id, liveGate, releaseCommit);
  } else if (mode === 'household') failures.push(`${releaseId} has no live qualification gate.`);

  stack.delete(releaseId);
  const selectedStatusCounts = Object.values(statusCounts).reduce((sum, count) => sum + count, 0);
  const requiredEngineeringCount = requiredGateIds.length + selectedRows.length;
  return {
    requirementCount: selectedRows.length,
    statusCounts,
    deferredCount: 971 - selectedRows.length,
    releaseCommit: releaseCommit ?? null,
    requiredEngineeringGateCount: requiredGateIds.length,
    selectedLedgerCount: selectedStatusCounts,
    requiredEngineeringEvidenceCount: requiredEngineeringCount,
    dependencyStatuses,
    liveStatus: liveGateStatus,
    engineeringStatus: engineeringFailures > 0 ? 'BLOCKED' : 'ENGINEERING_QUALIFIED',
    householdStatus: liveGateStatus === 'VERIFIED' && failures.length === 0 ? 'HOUSEHOLD_QUALIFIED' : 'BLOCKED',
  };
}

export function verifyScopedRelease(releaseId, { mode = 'engineering', data = readReleaseState() } = {}) {
  if (data.loadError) return { summary: null, failures: [`Scoped release registers could not be read: ${data.loadError}`] };
  const failures = [];
  const summary = verifyRelease(releaseId, mode, data, failures);
  if (releaseId === 'R3') {
    const fullAudit = verifyFullRelease();
    if (fullAudit.failures.length) failures.push(`R3 requires the unchanged original full-release verifier; it reports ${fullAudit.failures.length} blockers.`);
    const q9Matches = fullAudit.summary?.liveStatus === summary.liveStatus;
    if (!q9Matches) failures.push('R3 scoped Q9 state differs from the original full-release Q9 live gate.');
    if (fullAudit.failures.length || summary.engineeringStatus !== 'ENGINEERING_QUALIFIED') summary.engineeringStatus = 'BLOCKED';
    summary.householdStatus = summary.engineeringStatus === 'ENGINEERING_QUALIFIED' && summary.liveStatus === 'VERIFIED' && q9Matches
      ? 'HOUSEHOLD_QUALIFIED'
      : 'BLOCKED';
  }
  return { summary, failures };
}

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--release') args.release = argv[++index];
    else if (value.startsWith('--release=')) args.release = value.slice('--release='.length);
    else if (value === '--mode') args.mode = argv[++index];
    else if (value.startsWith('--mode=')) args.mode = value.slice('--mode='.length);
    else throw new Error(`Unknown argument: ${value}`);
  }
  if (!['R1', 'R2', 'R3'].includes(args.release)) throw new Error('Use --release R1, R2, or R3.');
  if (args.mode === undefined) args.mode = 'engineering';
  if (!['engineering', 'household'].includes(args.mode)) throw new Error('Use --mode engineering or household.');
  return args;
}

function main() {
  try {
    const args = parseArgs(process.argv.slice(2));
    const { summary, failures } = verifyScopedRelease(args.release, { mode: args.mode });
    if (!summary) throw new Error(failures.join('; '));
    console.log(JSON.stringify({
      release: args.release,
      mode: args.mode,
      engineeringStatus: summary.engineeringStatus,
      householdStatus: summary.householdStatus,
      requirementCount: summary.requirementCount,
      deferredCount: summary.deferredCount,
      statusCounts: summary.statusCounts,
      requiredEngineeringGateCount: summary.requiredEngineeringGateCount,
      releaseCommit: summary.releaseCommit,
      liveStatus: summary.liveStatus,
      failureCount: failures.length,
      failures: failures.slice(0, 80),
    }, null, 2));
    if (failures.length > 0) process.exitCode = 1;
  } catch (error) {
    console.error(`scoped release verifier error: ${error.message}`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
