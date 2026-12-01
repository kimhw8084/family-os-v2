import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'csv-parse/sync';
import { validateScope, verifyScopedRelease } from '../../tools/verify-scoped-release.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function currentState() {
  const requirementDoc = JSON.parse(readFileSync(path.join(ROOT, 'master/requirements.json'), 'utf8'));
  return {
    requirements: requirementDoc.requirements,
    definitions: JSON.parse(readFileSync(path.join(ROOT, 'qualification/release-gates.json'), 'utf8')),
    state: JSON.parse(readFileSync(path.join(ROOT, 'qualification/scoped-gate-status.json'), 'utf8')),
    scopeRows: parse(readFileSync(path.join(ROOT, 'qualification/release-scope.csv'), 'utf8'), { columns: true, bom: true, skip_empty_lines: true }),
    requirementRows: requirementDoc.requirements.map((requirement) => ({
      requirement_id: requirement.id,
      test_id: requirement.test_id,
      implementation_status: 'NOT_STARTED',
      live_status: 'NOT_CONNECTED',
      automation: 'UNASSESSED',
    })),
  };
}

test('release map preserves every original ID and the 638 wallet baseline', () => {
  const data = currentState();
  const ids = data.scopeRows.map((row) => row.requirement_id);
  const walletIds = data.scopeRows.filter((row) => row.module === 'wallet').map((row) => row.requirement_id);
  assert.equal(ids.length, 971);
  assert.equal(new Set(ids).size, 971);
  assert.equal(walletIds.length, 638);
  assert.deepEqual(
    Object.fromEntries(['R1', 'R2', 'R3'].map((release) => [release, data.scopeRows.filter((row) => row.release === release).length])),
    { R1: 794, R2: 142, R3: 35 },
  );
});

test('scope validator fails closed on duplicate, missing and source-mismatched IDs', () => {
  const data = currentState();
  const dropped = data.scopeRows.slice(1);
  const missingErrors = [];
  validateScope(missingErrors, data.requirements, dropped, { checkPolicy: false });
  assert.ok(missingErrors.some((message) => message.includes('missing from release scope')));

  const duplicated = [...data.scopeRows, data.scopeRows[0]];
  const duplicateErrors = [];
  validateScope(duplicateErrors, data.requirements, duplicated, { checkPolicy: false });
  assert.ok(duplicateErrors.some((message) => message.includes('Duplicate release-scope mapping')));

  const categoryMismatch = data.scopeRows.map((row) => row.requirement_id === 'PR028' ? { ...row, category: 'Future-only' } : row);
  const mismatchErrors = [];
  validateScope(mismatchErrors, data.requirements, categoryMismatch, { checkPolicy: false });
  assert.ok(mismatchErrors.some((message) => message.includes('PR028 scope category differs')));
});

test('R1 reports its own gaps while deferred R2/R3 requirements stay out of the R1 failure list', () => {
  const result = verifyScopedRelease('R1', { data: currentState() });
  assert.equal(result.summary.requirementCount, 794);
  assert.equal(result.summary.deferredCount, 177);
  assert.deepEqual(result.summary.statusCounts, { NOT_STARTED: 794 });
  assert.equal(result.summary.engineeringStatus, 'BLOCKED');
  assert.ok(result.failures.some((message) => message.startsWith('R1-Q1 is NOT_STARTED')));
  assert.ok(!result.failures.some((message) => message.startsWith('R376 is ')), 'R2 bank-bonus work must not block the R1 readiness report');
});

test('R2 requires an independently qualified R1 dependency', () => {
  const result = verifyScopedRelease('R2', { data: currentState() });
  assert.equal(result.summary.requirementCount, 142);
  assert.deepEqual(result.summary.dependencyStatuses, [{ release: 'R1', engineeringStatus: 'BLOCKED' }]);
  assert.ok(result.failures.some((message) => message.startsWith('R2 is blocked by unqualified dependency R1')));
});
