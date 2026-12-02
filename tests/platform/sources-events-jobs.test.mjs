import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fixture, NOW } from './helpers.mjs';
import { registerEntity, grantRecordAccess, revokeRecordGrant, updateVisibility, NotFoundError } from '../../packages/platform/authz/index.mjs';
import { applyVersionedCommand } from '../../packages/platform/commands/index.mjs';
import {
  registerConnector, createSourceAccount, createImportBatch, createArtifactMetadata, getArtifactBlobRef,
  createCoverageRecord, recordObservation, startSourceSync, finishSourceSync, changeConnectorState, PRIVATE_ARTIFACT_HEADERS,
} from '../../packages/platform/sources/index.mjs';
import { claimOutboxEvent, markOutboxPublished, consumeEvent, insertOutboxEvent, listAuthorizedEvents } from '../../packages/platform/events/index.mjs';
import { enqueueJob, claimJob, runJobOnce } from '../../packages/platform/jobs/index.mjs';
import { listActions, transitionAction } from '../../packages/platform/actions/index.mjs';
import { createSourceWorkerHandlers } from '../../packages/platform/sources/worker.mjs';

function createSource(db, principal) {
  const connector = registerConnector(db, principal, {
    provider: 'amazon-email-export', displayName: 'Amazon order import', authorizationKind: 'manual_upload',
    capabilities: ['purchase.order', 'purchase.return'], permittedUseRef: 'consent:amazon-import-01',
    credentialKeyRef: null, costMinor: 0, confirmed: true, now: NOW,
  });
  const source = createSourceAccount(db, principal, { connectorId: connector.connectorId, sourceIdentity: 'src_owner_amazon_001', displayHint: 'Amazon export', now: NOW });
  return { ...connector, ...source };
}

function markSyntheticScanClean(db, principal, artifactId) {
  const artifact = db.prepare(`SELECT a.content_sha256, e.household_id, e.owner_id FROM source_artifacts a
    JOIN entity_registry e ON e.entity_ref = a.entity_ref WHERE a.artifact_id = ?`).get(artifactId);
  const scanId = randomUUID();
  db.prepare(`INSERT INTO artifact_scan_evidence
    (scan_id, artifact_id, household_id, owner_id, content_sha256, engine_id, engine_version, signature_version, verdict, detail_code, scanned_at)
    VALUES (?, ?, ?, ?, ?, 'test-av', '1.0', 'synthetic-1', 'clean', 'synthetic_test_fixture', ?)`)
    .run(scanId, artifactId, principal.householdId, principal.userId, artifact.content_sha256, NOW);
  db.prepare(`UPDATE source_artifacts SET malware_scan_status = 'clean' WHERE artifact_id = ?`).run(artifactId);
}

test('PL035, PL036, PL040, PL041, PL048, PL050, PL053, PL054: source coverage is evidence backed and imports are idempotent', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const source = createSource(db, owner);
    assert.equal(source.coverage, 'unknown');
    assert.equal(db.prepare('SELECT cost_minor FROM source_connectors WHERE connector_id = ?').get(source.connectorId).cost_minor, 0);
    const sha = 'a'.repeat(64);
    const batch = createImportBatch(db, owner, {
      sourceAccountId: source.sourceAccountId, idempotencyKey: 'amazon-export-0001', contentSha256: sha,
      inputMime: 'application/pdf', inputSizeBytes: 100, periodStart: '2026-11-01', periodEnd: '2026-11-25', now: NOW,
    });
    assert.equal(batch.duplicate, false);
    assert.deepEqual(createImportBatch(db, owner, {
      sourceAccountId: source.sourceAccountId, idempotencyKey: 'amazon-export-0001', contentSha256: sha,
      inputMime: 'application/pdf', inputSizeBytes: 100, periodStart: '2026-11-01', periodEnd: '2026-11-25', now: NOW,
    }), { ...batch, duplicate: true });
    assert.throws(() => createImportBatch(db, owner, { sourceAccountId: source.sourceAccountId, idempotencyKey: 'amazon-export-0001', contentSha256: 'b'.repeat(64), now: NOW }), /reused for different content/);

    const artifact = createArtifactMetadata(db, owner, {
      sourceAccountId: source.sourceAccountId, importBatchId: batch.importBatchId,
      sourceMessageId: 'message:opaque-0001', contentSha256: sha, sniffedMimeType: 'application/pdf',
      declaredMimeType: 'application/pdf', byteSize: 100, encryptedBlobRef: `blob:${randomUUID()}`,
      originRef: 'forward:mail-opaque-0001', receivedAt: NOW, capturedAt: NOW, now: NOW,
    });
    assert.equal(artifact.status, 'pending_scan');
    assert.throws(() => getArtifactBlobRef(db, owner, artifact.artifactId), NotFoundError);
    assert.deepEqual(PRIVATE_ARTIFACT_HEADERS, {
      'Cache-Control': 'private, no-store, max-age=0', Pragma: 'no-cache', Expires: '0',
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    markSyntheticScanClean(db, owner, artifact.artifactId);
    const blob = getArtifactBlobRef(db, owner, artifact.artifactId);
    assert.equal(blob.mimeType, 'application/pdf');
    assert.match(blob.encryptedBlobRef, /^blob:/);

    const artifactEntityRef = db.prepare('SELECT entity_ref FROM source_artifacts WHERE artifact_id = ?').get(artifact.artifactId).entity_ref;
    const verified = createCoverageRecord(db, owner, {
      sourceAccountId: source.sourceAccountId, fieldName: 'purchase.order', periodStart: '2026-11-01', periodEnd: '2026-11-25',
      expectedCount: 1, observedCount: 1, missingCount: 0, status: 'verified', evidenceRef: artifactEntityRef, now: NOW,
    });
    assert.equal(verified.status, 'verified');
    assert.throws(() => createCoverageRecord(db, owner, {
      sourceAccountId: source.sourceAccountId, fieldName: 'purchase.order', periodStart: '2026-11-01', periodEnd: '2026-11-25',
      expectedCount: 2, observedCount: 1, missingCount: 0, status: 'verified', evidenceRef: artifactEntityRef, now: NOW,
    }), /complete period/);

    registerEntity(db, owner, { entityRef: 'purchase-imported-record-001', moduleId: 'purchases', entityType: 'purchase', now: NOW });
    assert.throws(() => recordObservation(db, owner, {
      entityRef: 'purchase-imported-record-001', sourceArtifactId: artifact.artifactId, fieldName: 'purchase.password',
      value: 'never', confidence: 1, verificationStatus: 'source_verified', now: NOW,
    }), /Credential and payment-secret/);
    assert.throws(() => recordObservation(db, owner, {
      entityRef: 'purchase-imported-record-001', sourceArtifactId: artifact.artifactId, fieldName: 'purchase.order',
      value: { credentials: { password: 'never' } }, confidence: 1, verificationStatus: 'source_verified', now: NOW,
    }), /Credential and payment-secret/);
    const observed = recordObservation(db, owner, {
      entityRef: 'purchase-imported-record-001', sourceArtifactId: artifact.artifactId, fieldName: 'purchase.order',
      value: { order_id: 'ord_synthetic_001', amount_minor: 1234 }, confidence: 0.99,
      verificationStatus: 'source_verified', effectiveFrom: '2026-11-24', now: NOW,
    });
    assert.equal(observed.verificationStatus, 'source_verified');
  } finally { close(); }
});

test('PL035, PL053, PL054: connector health and last success can only come from reconciled source sync evidence', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const source = createSource(db, owner);
    assert.throws(() => changeConnectorState(db, owner, source.connectorId, {
      expectedVersion: 1, clientActionId: 'fake-healthy-0001', state: 'healthy', now: NOW,
    }), /completed source sync/);
    const batch = createImportBatch(db, owner, { sourceAccountId: source.sourceAccountId, idempotencyKey: 'sync-proof-0001', contentSha256: 'c'.repeat(64), now: NOW });
    const artifact = createArtifactMetadata(db, owner, {
      sourceAccountId: source.sourceAccountId, importBatchId: batch.importBatchId, contentSha256: 'c'.repeat(64),
      sniffedMimeType: 'application/json', byteSize: 20, encryptedBlobRef: `blob:${randomUUID()}`, now: NOW,
    });
    markSyntheticScanClean(db, owner, artifact.artifactId);
    const started = startSourceSync(db, owner, { sourceAccountId: source.sourceAccountId, syncKey: 'amazon-sync-0001', now: NOW });
    assert.equal(started.state, 'running');
    assert.equal(startSourceSync(db, owner, { sourceAccountId: source.sourceAccountId, syncKey: 'amazon-sync-0001', now: NOW }).duplicate, true);
    assert.throws(() => finishSourceSync(db, owner, started.syncRunId, {
      state: 'succeeded', recordsSeen: 1, recordsAccepted: 1, recordsAmbiguous: 0,
      coverageStart: '2026-11-01', coverageEnd: '2026-11-25', evidenceRef: 'missing_artifact', now: NOW,
    }), /clean artifact/);
    const finished = finishSourceSync(db, owner, started.syncRunId, {
      state: 'succeeded', recordsSeen: 2, recordsAccepted: 1, recordsAmbiguous: 1,
      coverageStart: '2026-11-01', coverageEnd: '2026-11-25', evidenceRef: artifact.artifactId, now: NOW,
    });
    assert.equal(finished.state, 'succeeded');
    const replay = finishSourceSync(db, owner, started.syncRunId, {
      state: 'succeeded', recordsSeen: 2, recordsAccepted: 1, recordsAmbiguous: 1,
      coverageStart: '2026-11-01', coverageEnd: '2026-11-25', evidenceRef: artifact.artifactId, now: NOW,
    });
    assert.equal(replay.replayed, true);
    const connector = db.prepare('SELECT status, last_success_at FROM source_connectors WHERE connector_id = ?').get(source.connectorId);
    assert.equal(connector.status, 'healthy');
    assert.equal(connector.last_success_at, NOW);
  } finally { close(); }
});

test('PL011, PL069, PL076: failed source syncs create one private owner action through an authorized persistent job', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const source = createSource(db, owner);
    const firstSync = startSourceSync(db, owner, { sourceAccountId: source.sourceAccountId, syncKey: 'health-sync-0001', now: NOW });
    finishSourceSync(db, owner, firstSync.syncRunId, {
      state: 'failed', recordsSeen: 0, recordsAccepted: 0, recordsAmbiguous: 0,
      safeErrorCode: 'source_unavailable', now: NOW,
    });
    const firstJob = db.prepare(`SELECT job_id, job_type, payload_json FROM jobs WHERE state = 'queued'`).get();
    assert.equal(firstJob.job_type, 'platform.source_health_review');
    assert.deepEqual(JSON.parse(firstJob.payload_json), {
      source_connector_ref: source.connectorId,
      observed_state: 'stale',
    });

    const handlers = createSourceWorkerHandlers();
    const processed = runJobOnce(db, 'source-health-worker-001', handlers, { now: NOW, clock: () => NOW });
    assert.equal(processed.completed, true);
    assert.equal(db.prepare('SELECT state FROM jobs WHERE job_id = ?').get(firstJob.job_id).state, 'succeeded');
    const actions = listActions(db, owner);
    assert.equal(actions.length, 1);
    assert.equal(actions[0].state, 'open');
    assert.equal(actions[0].assigneeUserId, owner.userId);
    const persistedAction = db.prepare(`SELECT a.obligation_key, e.share_scope, e.summary_json FROM actions a JOIN entity_registry e ON e.entity_ref = a.entity_ref WHERE a.action_id = ?`).get(actions[0].actionId);
    assert.match(persistedAction.obligation_key, new RegExp(`^source-health:${source.connectorId}:[0-9a-f-]{36}$`));
    assert.equal(persistedAction.share_scope, 'private');
    assert.deepEqual(JSON.parse(persistedAction.summary_json), { label: 'Review source connection', state: 'open', priority: 2 });
    assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM event_outbox WHERE event_type = 'action.changed' AND subject_ref = ?`).get(actions[0].actionId).count, 1);

    const later = new Date(Date.parse(NOW) + 1000).toISOString();
    const secondSync = startSourceSync(db, owner, { sourceAccountId: source.sourceAccountId, syncKey: 'health-sync-0002', now: later });
    finishSourceSync(db, owner, secondSync.syncRunId, {
      state: 'failed', recordsSeen: 0, recordsAccepted: 0, recordsAmbiguous: 0,
      safeErrorCode: 'source_unavailable', now: new Date(Date.parse(later) + 1000).toISOString(),
    });
    const retried = runJobOnce(db, 'source-health-worker-001', handlers, {
      now: new Date(Date.parse(later) + 1000).toISOString(),
      clock: () => new Date(Date.parse(later) + 1000).toISOString(),
    });
    assert.equal(retried.completed, true);
    assert.equal(listActions(db, owner).length, 1);
  } finally { close(); }
});

test('PL011, PL069: a later source failure opens a fresh private action after the prior episode is closed', () => {
  for (const command of ['dismiss', 'complete']) {
    const { db, principal, close } = fixture();
    try {
      const owner = principal();
      const source = createSource(db, owner);
      const sync = startSourceSync(db, owner, { sourceAccountId: source.sourceAccountId, syncKey: `episode-${command}-sync-01`, now: NOW });
      finishSourceSync(db, owner, sync.syncRunId, {
        state: 'failed', recordsSeen: 0, recordsAccepted: 0, recordsAmbiguous: 0,
        safeErrorCode: 'source_unavailable', now: NOW,
      });
      const firstJob = db.prepare(`SELECT job_id FROM jobs WHERE job_type = 'platform.source_health_review' AND state = 'queued'`).get();
      assert.ok(firstJob);
      const handlers = createSourceWorkerHandlers();
      assert.equal(runJobOnce(db, `episode-worker-${command}-01`, handlers, { now: NOW, clock: () => NOW }).completed, true);
      const [firstAction] = listActions(db, owner, { states: ['open'] });
      assert.ok(firstAction);

      const closeAt = '2026-11-26T12:01:00.000Z';
      const closed = transitionAction(db, owner, firstAction.actionId, {
        expectedVersion: firstAction.version,
        clientActionId: `source-health-${command}-close-001`,
        command,
        ...(command === 'dismiss' ? { reasonCode: 'needs_review' } : {}),
        now: closeAt,
      });
      assert.equal(closed.state, command === 'dismiss' ? 'dismissed' : 'human_asserted');

      const later = '2026-11-26T12:02:00.000Z';
      const connectorVersion = db.prepare('SELECT version FROM entity_registry WHERE entity_ref = ?').get(source.connectorId).version;
      changeConnectorState(db, owner, source.connectorId, {
        expectedVersion: connectorVersion,
        clientActionId: `source-health-${command}-episode-002`,
        state: 'stale', now: later,
      });
      const secondJob = db.prepare(`SELECT job_id FROM jobs WHERE job_type = 'platform.source_health_review'
        AND state = 'queued' ORDER BY created_at DESC LIMIT 1`).get();
      assert.ok(secondJob);
      assert.notEqual(secondJob.job_id, firstJob.job_id);
      assert.equal(runJobOnce(db, `episode-worker-${command}-02`, handlers, { now: later, clock: () => later }).completed, true);
      const openActions = listActions(db, owner, { states: ['open'] });
      assert.equal(openActions.length, 1);
      assert.notEqual(openActions[0].actionId, firstAction.actionId);
      assert.match(db.prepare('SELECT obligation_key FROM actions WHERE action_id = ?').get(openActions[0].actionId).obligation_key,
        new RegExp(`^source-health:${source.connectorId}:[0-9a-f-]{36}$`));
      assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM event_outbox WHERE event_type = 'action.changed' AND subject_ref = ?`)
        .get(openActions[0].actionId).count, 1);
    } finally { close(); }
  }
});

test('PL011, PL069: a source health job is blocked when its write grant is revoked before execution', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const member = principal('user_member_001');
    const source = createSource(db, owner);
    const grant = grantRecordAccess(db, owner, source.connectorId, { memberId: member.userId, permission: 'write', confirmed: true, now: NOW });
    changeConnectorState(db, member, source.connectorId, {
      expectedVersion: 2, clientActionId: 'member-source-stale-001', state: 'stale', now: NOW,
    });
    revokeRecordGrant(db, owner, source.connectorId, grant.grantId, { now: NOW });

    const result = runJobOnce(db, 'source-health-worker-revoked', createSourceWorkerHandlers(), { now: NOW, clock: () => NOW });
    assert.equal(result.blocked, true);
    const job = db.prepare(`SELECT state, last_error_code FROM jobs`).get();
    assert.deepEqual(job, { state: 'blocked', last_error_code: 'authorization_revoked' });
    assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM actions WHERE obligation_key = ?`).get(`source-health:${source.connectorId}`).count, 0);
  } finally { close(); }
});

test('PL076, PL077: leased outbox events expire safely, consumers are idempotent, and unknown versions dead-letter', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    registerEntity(db, owner, { entityRef: 'outbox-subject-001', moduleId: 'wallet', entityType: 'account', now: NOW });
    const command = applyVersionedCommand(db, owner, {
      entityRef: 'outbox-subject-001', expectedVersion: 1, clientActionId: 'outbox-action-0001',
      actionType: 'wallet.account_read', eventType: 'wallet.account_changed', eventPayload: { status: 'active' }, now: NOW,
    }, () => ({ result: { state: 'active' } }));
    const claim = claimOutboxEvent(db, 'publisher-one', { now: NOW, leaseMs: 1000 });
    assert.equal(claim.event_id, command.eventId);
    const afterExpiry = new Date(Date.parse(NOW) + 1001).toISOString();
    assert.equal(markOutboxPublished(db, claim.event_id, 'publisher-one', { now: afterExpiry }), false);
    const reclaimed = claimOutboxEvent(db, 'publisher-two', { now: afterExpiry, leaseMs: 1000 });
    assert.equal(reclaimed.event_id, claim.event_id);
    assert.equal(markOutboxPublished(db, reclaimed.event_id, 'publisher-two', { now: afterExpiry }), true);
    let applications = 0;
    const handlers = { 'wallet.account_changed': () => { applications += 1; } };
    assert.deepEqual(consumeEvent(db, 'wallet-projection', command.eventId, { supportedVersions: [1], handlers, now: afterExpiry }), { processed: true, applied: true });
    assert.deepEqual(consumeEvent(db, 'wallet-projection', command.eventId, { supportedVersions: [1], handlers, now: afterExpiry }), { processed: false, duplicate: true, resultCode: 'applied' });
    assert.equal(applications, 1);

    const unsupportedId = randomUUID();
    insertOutboxEvent(db, {
      eventId: unsupportedId, type: 'source.coverage_changed', schemaVersion: 99, householdId: owner.householdId,
      subjectRef: 'outbox-subject-001', ownerId: owner.userId, occurredAt: NOW, recordedAt: NOW,
      correlationId: randomUUID(), payload: { entity_ref: 'outbox-subject-001', status: 'stale' },
    });
    const deadLetter = consumeEvent(db, 'source-projection', unsupportedId, { supportedVersions: [1], handlers: {}, now: NOW });
    assert.equal(deadLetter.deadLetter, true);
    assert.equal(db.prepare('SELECT reason_code FROM event_dead_letters WHERE event_id = ?').get(unsupportedId).reason_code, 'unknown_event_type');
  } finally { close(); }
});

test('PL010, PL026: event catch-up filters private subjects and strips source refs from a full-access stream', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const member = principal('user_member_001');
    registerEntity(db, owner, { entityRef: 'stream-wallet-account-001', moduleId: 'wallet', entityType: 'account', now: NOW });
    registerEntity(db, owner, { entityRef: 'stream-private-source-001', moduleId: 'platform', entityType: 'source_artifact', now: NOW });
    applyVersionedCommand(db, owner, {
      entityRef: 'stream-wallet-account-001', expectedVersion: 1, clientActionId: 'stream-command-0001',
      actionType: 'wallet.account_changed', eventType: 'wallet.account_changed', sourceRef: 'stream-private-source-001',
      eventPayload: { status: 'active', source_ref: 'stream-private-source-001', version: 2 }, now: NOW,
    }, () => ({ result: { state: 'active' } }));
    const hidden = listAuthorizedEvents(db, member);
    assert.equal(hidden.events.length, 0);
    assert.ok(hidden.nextCursor);

    updateVisibility(db, owner, 'stream-wallet-account-001', { scope: 'household_summary', summary: { label: 'Shared account', state: 'active' }, confirmed: true, now: NOW });
    const summaryEvent = listAuthorizedEvents(db, member);
    assert.equal(summaryEvent.events[0].type, 'record.summary_changed');
    assert.deepEqual(summaryEvent.events[0].payload.summary, { label: 'Shared account', state: 'active' });
    assert.equal(Object.hasOwn(summaryEvent.events[0], 'ownerId'), false);

    updateVisibility(db, owner, 'stream-wallet-account-001', { scope: 'private', now: NOW });
    grantRecordAccess(db, owner, 'stream-wallet-account-001', { memberId: member.userId, permission: 'read_full', confirmed: true, now: NOW });
    const fullEvent = listAuthorizedEvents(db, member).events[0];
    assert.equal(fullEvent.type, 'wallet.account_changed');
    assert.equal(fullEvent.payload.status, 'active');
    assert.equal(Object.hasOwn(fullEvent.payload, 'entity_ref'), false);
    assert.equal(Object.hasOwn(fullEvent, 'sourceRef'), false);
    assert.equal(Object.hasOwn(fullEvent, 'ownerId'), false);
  } finally { close(); }
});

test('PL010, PL011, PL099: job keys deduplicate; expired leases recover; execution rechecks access before calling handlers', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const member = principal('user_member_001');
    registerEntity(db, owner, { entityRef: 'job-private-subject-001', moduleId: 'purchases', entityType: 'purchase', now: NOW });
    const grant = grantRecordAccess(db, owner, 'job-private-subject-001', { memberId: member.userId, permission: 'write', confirmed: true, now: NOW });
    const job = enqueueJob(db, member, { jobKey: 'test-job', jobType: 'purchase.reconcile', subjectRef: 'job-private-subject-001', payload: { import_batch_ref: 'batch_synthetic_001' }, runAfter: NOW, now: NOW });
    const duplicate = enqueueJob(db, member, { jobKey: 'test-job', jobType: 'purchase.reconcile', subjectRef: 'job-private-subject-001', payload: { import_batch_ref: 'batch_synthetic_001' }, runAfter: NOW, now: NOW });
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.jobId, job.jobId);
    assert.throws(() => enqueueJob(db, owner, { jobKey: 'job-secret-0001', jobType: 'purchase.reconcile', payload: { access_token: 'never' }, now: NOW }), /safe reference/);
    assert.throws(() => enqueueJob(db, owner, { jobKey: 'job-private-text-01', jobType: 'purchase.reconcile', payload: { status: 'someone@example.com' }, now: NOW }), /opaque reference/);

    const firstLease = claimJob(db, 'worker-expired', { now: NOW, leaseMs: 1000 });
    const next = new Date(Date.parse(NOW) + 1001).toISOString();
    const secondLease = claimJob(db, 'worker-next', { now: next, leaseMs: 1000 });
    assert.equal(secondLease.job_id, firstLease.job_id);
    assert.equal(db.prepare('SELECT outcome FROM job_attempts WHERE job_id = ? ORDER BY started_at LIMIT 1').get(job.jobId).outcome, 'retry');
    db.prepare(`UPDATE jobs SET state = 'queued', lease_owner = NULL, lease_expires_at = NULL WHERE job_id = ?`).run(job.jobId);
    db.prepare(`UPDATE job_attempts SET finished_at = ?, outcome = 'retry' WHERE job_id = ? AND worker_id = 'worker-next' AND outcome = 'started'`).run(next, job.jobId);
    revokeRecordGrant(db, owner, 'job-private-subject-001', grant.grantId, { now: next });

    let invoked = false;
    const result = runJobOnce(db, 'worker-after-revoke', { 'purchase.reconcile': () => { invoked = true; } }, { now: next, clock: () => next });
    assert.equal(result.blocked, true);
    assert.equal(invoked, false);
    assert.equal(db.prepare('SELECT state, last_error_code FROM jobs WHERE job_id = ?').get(job.jobId).last_error_code, 'authorization_revoked');
  } finally { close(); }
});

test('PL095, PL099: only internal synchronous jobs run, authorization is available at the commit point, and attempts settle once', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const job = enqueueJob(db, owner, {
      jobKey: 'platform-health-check-001', jobType: 'platform.health_check', payload: { health_check_ref: 'health_local_001' },
      runAfter: NOW, now: NOW,
    });
    const result = runJobOnce(db, 'worker-safe-001', {
      'platform.health_check': ({ db: tx, assertCurrentAuthorization }) => {
        assert.equal(assertCurrentAuthorization().userId, owner.userId);
        tx.prepare(`INSERT INTO service_health (service_id, state, last_heartbeat_at, updated_at) VALUES ('synthetic-check', 'healthy', ?, ?)`).run(NOW, NOW);
      },
    }, { now: NOW, clock: () => NOW });
    assert.equal(result.completed, true);
    assert.equal(db.prepare('SELECT state FROM jobs WHERE job_id = ?').get(job.jobId).state, 'succeeded');
    assert.equal(db.prepare(`SELECT outcome FROM job_attempts WHERE job_id = ?`).get(job.jobId).outcome, 'succeeded');
    assert.equal(db.prepare(`SELECT state FROM service_health WHERE service_id = 'synthetic-check'`).get().state, 'healthy');

    const asyncJob = enqueueJob(db, owner, {
      jobKey: 'platform-async-check-001', jobType: 'platform.async_check', runAfter: NOW, now: NOW,
    });
    const asyncResult = runJobOnce(db, 'worker-safe-002', { 'platform.async_check': async () => {} }, { now: NOW, clock: () => NOW });
    assert.equal(asyncResult.failed, true);
    assert.equal(db.prepare('SELECT state, last_error_code FROM jobs WHERE job_id = ?').get(asyncJob.jobId).last_error_code, 'async_handler_unsupported');
    assert.throws(() => db.prepare(`UPDATE jobs SET effect_class = 'external' WHERE job_id = ?`).run(asyncJob.jobId));
  } finally { close(); }
});

test('PL099: failed internal jobs use bounded exponential retry and stop at the configured attempt limit', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const job = enqueueJob(db, owner, {
      jobKey: 'platform-retry-check-001', jobType: 'platform.retry_check', runAfter: NOW, maxAttempts: 2, now: NOW,
    });
    const failure = () => { throw Object.assign(new Error('private detail stays out of the queue'), { code: 'source_unavailable' }); };
    const first = runJobOnce(db, 'worker-retry-001', { 'platform.retry_check': failure }, { now: NOW, clock: () => NOW });
    assert.equal(first.retry, true);
    const retryAt = new Date(Date.parse(NOW) + 1000).toISOString();
    assert.equal(db.prepare('SELECT run_after FROM jobs WHERE job_id = ?').get(job.jobId).run_after, retryAt);
    assert.equal(runJobOnce(db, 'worker-retry-001', { 'platform.retry_check': failure }, { now: NOW, clock: () => NOW }).claimed, false);
    const second = runJobOnce(db, 'worker-retry-001', { 'platform.retry_check': failure }, { now: retryAt, clock: () => retryAt });
    assert.equal(second.retry, false);
    const terminal = db.prepare('SELECT state, attempt_count, last_error_code FROM jobs WHERE job_id = ?').get(job.jobId);
    assert.deepEqual(terminal, { state: 'failed', attempt_count: 2, last_error_code: 'source_unavailable' });
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM job_attempts WHERE job_id = ?').get(job.jobId).count, 2);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM job_attempts WHERE error_code LIKE ?').get('%private detail%').count, 0);
  } finally { close(); }
});
