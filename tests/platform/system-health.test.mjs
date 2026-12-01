import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { registerConnector, createSourceAccount, createImportBatch, createArtifactMetadata } from '../../packages/platform/sources/index.mjs';
import { readHouseholdSystemHealth } from '../../packages/platform/runtime/system-health.mjs';
import { createHousehold } from '../../packages/platform/household/index.mjs';
import { resolvePrincipal } from '../../packages/platform/authz/index.mjs';
import { fixture, NOW } from './helpers.mjs';

const LATER = '2026-11-26T12:00:30.001Z';

function insertJob(db, principal, { state, suffix }) {
  const now = NOW;
  const jobId = randomUUID();
  db.prepare(`INSERT INTO jobs (job_id, household_id, owner_id, requested_by_user_id, subject_ref, job_key, job_type,
      effect_class, state, run_after, created_at, updated_at)
    VALUES (?, ?, ?, ?, NULL, ?, 'platform.health_check', 'internal', ?, ?, ?, ?)`)
    .run(jobId, principal.householdId, principal.userId, principal.userId, `health-job-${suffix}`, state, now, now, now);
  return jobId;
}

function insertGoogleSource(db, owner) {
  const connector = registerConnector(db, owner, {
    provider: 'google-gmail', displayName: 'Synthetic Gmail', authorizationKind: 'owner_oauth',
    capabilities: ['email.order'], permittedUseRef: 'gmail_readonly_import', costMinor: 0, confirmed: true, now: NOW,
  });
  const source = createSourceAccount(db, owner, { connectorId: connector.connectorId, sourceIdentity: 'src_synthetic_001', displayHint: 'Synthetic inbox', now: NOW });
  db.prepare(`INSERT INTO gmail_connector_credentials
    (connector_id, source_account_id, household_id, owner_id, encrypted_token_bundle_json, status,
      last_poll_at, last_attempt_at, last_successful_read_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, '{"synthetic":"fixture-only"}', 'connected', ?, ?, ?, ?, ?)`)
    .run(connector.connectorId, source.sourceAccountId, owner.householdId, owner.userId, NOW, NOW, NOW, NOW, NOW);
}

function insertStoredEvidence(db, owner) {
  const connector = registerConnector(db, owner, {
    provider: 'amazon-order-export', displayName: 'Synthetic archive', authorizationKind: 'manual_upload',
    capabilities: ['purchase.order'], permittedUseRef: 'synthetic_fixture', costMinor: 0, confirmed: true, now: NOW,
  });
  const source = createSourceAccount(db, owner, { connectorId: connector.connectorId, sourceIdentity: 'src_archive_001', displayHint: 'Synthetic archive', now: NOW });
  const batch = createImportBatch(db, owner, {
    sourceAccountId: source.sourceAccountId, idempotencyKey: 'health-evidence-import', contentSha256: 'a'.repeat(64),
    inputMime: 'text/csv', inputSizeBytes: 1024, periodStart: null, periodEnd: null, now: NOW,
  });
  const blobRef = `blob:${randomUUID()}`;
  const artifact = createArtifactMetadata(db, owner, {
    sourceAccountId: source.sourceAccountId, importBatchId: batch.importBatchId,
    sourceMessageId: 'source-item-0001', contentSha256: 'b'.repeat(64), sniffedMimeType: 'text/csv',
    declaredMimeType: 'text/csv', byteSize: 1024, encryptedBlobRef: blobRef,
    originRef: 'source-origin-0001', receivedAt: NOW, capturedAt: NOW, now: NOW,
  });
  const fileName = `blob-${blobRef.slice('blob:'.length)}.json`;
  db.prepare(`INSERT INTO encrypted_artifact_blobs
    (blob_ref, artifact_id, household_id, owner_id, idempotency_key, byte_size, file_name, storage_state, stored_at)
    VALUES (?, ?, ?, ?, ?, 1024, ?, 'present', ?)`)
    .run(blobRef, artifact.artifactId, owner.householdId, owner.userId, 'health-evidence-blob', fileName, NOW);
}

test('T-PL100: owner health independently scopes worker queue, source freshness, encrypted evidence and disk capacity', () => {
  const { db, household, principal, close } = fixture();
  try {
    const owner = principal();
    const member = principal('user_member_001');
    const foreignHousehold = createHousehold(db, { ownerUserId: 'foreign_owner_001', displayName: 'Foreign Synthetic Home', now: NOW });
    const foreignOwner = resolvePrincipal(db, { userId: 'foreign_owner_001', householdId: foreignHousehold.householdId });
    insertJob(db, owner, { state: 'queued', suffix: 'owner-queue' });
    const failedJob = insertJob(db, owner, { state: 'failed', suffix: 'owner-failed' });
    insertJob(db, member, { state: 'queued', suffix: 'member-queue' });
    insertJob(db, foreignOwner, { state: 'queued', suffix: 'foreign-queue' });
    db.prepare(`INSERT INTO job_attempts (attempt_id, job_id, worker_id, started_at, finished_at, outcome)
      VALUES (?, ?, 'fixture-worker', ?, ?, 'succeeded')`).run(randomUUID(), failedJob, NOW, NOW);
    db.prepare(`INSERT INTO service_health (service_id, state, last_heartbeat_at, last_success_at, detail_code, updated_at)
      VALUES ('family-os-worker', 'healthy', ?, ?, NULL, ?)`).run(NOW, NOW, NOW);
    insertGoogleSource(db, owner);
    insertGoogleSource(db, member);
    insertStoredEvidence(db, owner);

    const actual = readHouseholdSystemHealth(db, owner, {
      now: NOW,
      filesystem: { bsize: 4096n, bavail: 100n, blocks: 250n },
    });
    assert.deepEqual(actual.worker, {
      state: 'healthy', reportedState: 'healthy', lastHeartbeatAt: NOW, lastSuccessfulAt: NOW,
      queuedJobs: 1, leasedJobs: 0, jobsNeedingAttention: 1, hasOperationalIssue: false,
    });
    assert.deepEqual(actual.sources, [
      { provider: 'amazon-order-export', status: 'consented', lastAttemptAt: null, lastSuccessAt: null, enabledAccounts: 1, coverage: 'unknown' },
      { provider: 'google-gmail', status: 'connected', lastAttemptAt: NOW, lastSuccessAt: NOW, enabledAccounts: 1, coverage: 'unknown' },
    ]);
    assert.deepEqual(actual.storage, {
      storedEvidenceCount: 1, storedEvidenceBytes: '1024',
      filesystem: { availableBytes: '409600', totalBytes: '1024000' },
    });
    const serialized = JSON.stringify(actual);
    for (const privateId of ['src_synthetic_001', 'src_archive_001', 'source-item-0001', 'health-job-owner-queue', household.householdId]) {
      assert.equal(serialized.includes(privateId), false, `health summary must omit ${privateId}`);
    }
    assert.equal(actual.sources[0].coverage, 'unknown', 'successful reads never imply complete source coverage');
  } finally { close(); }
});

test('T-PL100: missing, stopped and stale worker states stay explicit at the freshness boundary', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const filesystem = { bsize: 4096n, bavail: 0n, blocks: 10n };
    assert.equal(readHouseholdSystemHealth(db, owner, { now: NOW, filesystem }).worker.state, 'unobserved');
    db.prepare(`INSERT INTO service_health (service_id, state, last_heartbeat_at, updated_at)
      VALUES ('family-os-worker', 'healthy', ?, ?)`).run(NOW, NOW);
    assert.equal(readHouseholdSystemHealth(db, owner, { now: '2026-11-26T12:00:30.000Z', filesystem }).worker.state, 'healthy');
    assert.equal(readHouseholdSystemHealth(db, owner, { now: LATER, filesystem }).worker.state, 'stale');
    db.prepare(`UPDATE service_health SET state = 'stopped' WHERE service_id = 'family-os-worker'`).run();
    assert.equal(readHouseholdSystemHealth(db, owner, { now: LATER, filesystem }).worker.state, 'stopped');
    assert.deepEqual(readHouseholdSystemHealth(db, owner, { now: NOW, filesystem }).storage.filesystem,
      { availableBytes: '0', totalBytes: '40960' });
    assert.equal(readHouseholdSystemHealth(db, owner, { now: NOW, filesystem: { bsize: -1, bavail: 2, blocks: 10 } }).storage.filesystem, null);
    assert.throws(() => readHouseholdSystemHealth(db, principal('user_member_001'), { now: NOW }), { code: 'owner_access_required' });
  } finally { close(); }
});

