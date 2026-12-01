import { createHash, randomUUID } from 'node:crypto';
import { getScopedEntity, NotFoundError, registerEntity, requireEntityWrite } from '../authz/index.mjs';
import { applyVersionedCommand } from '../commands/index.mjs';
import { enqueueJob } from '../jobs/index.mjs';

const PROVIDER = /^[a-z][a-z0-9-]{1,48}$/;
const FIELD = /^[a-z][a-z0-9_.-]{1,96}$/;
const KEY_REF = /^(?:os-keychain|secret-ref):[A-Za-z0-9._/-]{1,180}$/;
const ALLOWED_MIME = new Set([
  'message/rfc822', 'application/pdf', 'text/csv', 'application/json', 'application/zip', 'text/plain',
  'image/jpeg', 'image/png', 'image/heic', 'application/x-ofx',
]);
const MAX_ARTIFACT_BYTES = 25 * 1024 * 1024;
const SAFE_REFERENCE = /^(?!.*(?:@|:\/\/|\?\?|\.\.|\\|\s))[A-Za-z0-9][A-Za-z0-9._:/-]{0,179}$/;
const SENSITIVE_FIELD = /password|passwd|secret|token|cookie|authorization|credential|cvv|otp|one_time_code|card_number|pan/i;

function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function safeSummary(value) {
  if (typeof value !== 'string' || value.length > 120 || /@|:\/\//.test(value)) throw new TypeError('Source label must be a short private hint without email addresses or URLs');
  return value.trim();
}

function activeMember(db, householdId, userId) {
  return db.prepare(`SELECT role FROM household_memberships WHERE household_id = ? AND user_id = ? AND status = 'active'`).get(householdId, userId);
}

function writeConsent(db, principal, { consentType, resourceRef = null, scope = {}, now }) {
  const consentId = randomUUID();
  db.prepare(`INSERT INTO consents (consent_id, household_id, user_id, consent_type, resource_ref, scope_json, granted_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(consentId, principal.householdId, principal.userId, consentType, resourceRef, JSON.stringify(scope), now, now);
  return consentId;
}

function enqueueSourceHealthReview(db, principal, { connectorId, connectorRef, status, eventKey, now }) {
  if (!['degraded', 'stale', 'revoked', 'blocked'].includes(status)) return null;
  return enqueueJob(db, principal, {
    jobKey: `source-health:${connectorId}:${eventKey}`,
    jobType: 'platform.source_health_review',
    subjectRef: connectorRef,
    payload: { source_connector_ref: connectorId, observed_state: status },
    runAfter: now,
    now,
  });
}

export function registerConnector(db, principal, {
  provider,
  displayName,
  authorizationKind,
  capabilities,
  permittedUseRef,
  credentialKeyRef = null,
  costMinor = 0,
  confirmed = false,
  now = new Date().toISOString(),
}) {
  if (!PROVIDER.test(provider ?? '')) throw new TypeError('Invalid source provider ID');
  if (!['manual_upload', 'owner_oauth', 'selective_forwarding', 'account_export'].includes(authorizationKind)) throw new TypeError('Unsupported authorization kind');
  if (confirmed !== true) throw new Error('Explicit owner consent is required before registering a source');
  if (costMinor !== 0) throw new Error('Mandatory or incurred paid source costs are not allowed');
  if (!Array.isArray(capabilities) || capabilities.length === 0 || capabilities.some((capability) => typeof capability !== 'string' || !FIELD.test(capability) || SENSITIVE_FIELD.test(capability))) throw new TypeError('Connector capabilities must be safe, explicit field identifiers');
  if (credentialKeyRef !== null && !KEY_REF.test(credentialKeyRef)) throw new TypeError('Store only an opaque OS keychain reference, never a token');
  if (permittedUseRef !== null && permittedUseRef !== undefined && !SAFE_REFERENCE.test(permittedUseRef)) throw new TypeError('Permitted-use consent must be an opaque reference');
  const connectorId = randomUUID();
  const entityRef = connectorId;
  const create = db.transaction(() => {
    registerEntity(db, principal, { entityRef, moduleId: 'platform', entityType: 'source_connector', now });
    writeConsent(db, principal, { consentType: 'source_connector', resourceRef: entityRef, scope: { provider, authorizationKind, capabilities }, now });
    db.prepare(`INSERT INTO source_connectors (connector_id, entity_ref, provider, authorization_kind, capabilities_json, credential_key_ref, permitted_use_ref, cost_minor, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'consented', ?, ?)`)
      .run(connectorId, entityRef, provider, authorizationKind, JSON.stringify([...new Set(capabilities)].sort()), credentialKeyRef, permittedUseRef ?? null, costMinor, now, now);
  });
  create.immediate();
  return { connectorId, status: 'consented', lastSuccessAt: null, capabilities: [...new Set(capabilities)].sort() };
}

export function createSourceAccount(db, principal, {
  connectorId,
  sourceIdentity,
  displayHint = null,
  now = new Date().toISOString(),
}) {
  const connector = db.prepare(`SELECT c.connector_id, c.provider, c.status, e.entity_ref FROM source_connectors c JOIN entity_registry e ON e.entity_ref = c.entity_ref WHERE c.connector_id = ? AND e.household_id = ? AND e.deleted_at IS NULL`)
    .get(connectorId, principal.householdId);
  if (!connector) throw new NotFoundError();
  getScopedEntity(db, principal, connector.entity_ref, { access: 'full' });
  requireEntityWrite(db, principal, connector.entity_ref);
  if (!['consented', 'healthy', 'degraded', 'stale'].includes(connector.status)) throw new Error('Source must be consented before adding an account');
  if (!/^src_[a-z0-9_-]{8,72}$/.test(sourceIdentity ?? '')) throw new TypeError('Use a private opaque source identity, not an email or login');
  const sourceAccountId = randomUUID();
  const create = db.transaction(() => {
    registerEntity(db, principal, { entityRef: sourceAccountId, moduleId: 'platform', entityType: 'source_account', now });
    db.prepare(`INSERT INTO source_accounts (source_account_id, entity_ref, connector_id, source_identity, display_hint, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(sourceAccountId, sourceAccountId, connectorId, sourceIdentity, displayHint === null ? null : safeSummary(displayHint), now, now);
  });
  create.immediate();
  return { sourceAccountId, provider: connector.provider, coverage: 'unknown' };
}

export function createImportBatch(db, principal, {
  sourceAccountId = null,
  idempotencyKey,
  contentSha256 = null,
  inputMime = null,
  inputSizeBytes = null,
  periodStart = null,
  periodEnd = null,
  parserId = null,
  parserVersion = null,
  now = new Date().toISOString(),
}) {
  if (typeof idempotencyKey !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey)) throw new TypeError('A stable import idempotency key is required');
  if (contentSha256 !== null && !/^[a-f0-9]{64}$/i.test(contentSha256)) throw new TypeError('Invalid source content digest');
  if (inputMime !== null && (typeof inputMime !== 'string' || inputMime.length > 128 || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(inputMime))) throw new TypeError('Invalid import MIME type');
  if (parserId !== null && (typeof parserId !== 'string' || !/^[a-z][a-z0-9_.-]{1,64}$/.test(parserId))) throw new TypeError('Invalid parser identifier');
  if (parserVersion !== null && (typeof parserVersion !== 'string' || !/^[A-Za-z0-9.+_-]{1,64}$/.test(parserVersion))) throw new TypeError('Invalid parser version');
  if (inputSizeBytes !== null && (!Number.isInteger(inputSizeBytes) || inputSizeBytes < 0 || inputSizeBytes > MAX_ARTIFACT_BYTES)) throw new RangeError('Import exceeds the maximum size');
  if ((periodStart !== null && !isDate(periodStart)) || (periodEnd !== null && !isDate(periodEnd)) || (periodStart && periodEnd && periodStart > periodEnd)) throw new TypeError('Invalid import coverage dates');
  if (sourceAccountId) {
    const source = db.prepare(`SELECT entity_ref FROM source_accounts WHERE source_account_id = ?`).get(sourceAccountId);
    if (!source) throw new NotFoundError();
    getScopedEntity(db, principal, source.entity_ref, { access: 'full' });
    requireEntityWrite(db, principal, source.entity_ref);
  }
  const batchId = randomUUID();
  const create = db.transaction(() => {
    const duplicate = db.prepare(`SELECT b.import_batch_id, b.status, b.content_sha256, b.source_account_id FROM import_batches b WHERE b.household_id = ? AND b.idempotency_key = ?`)
      .get(principal.householdId, idempotencyKey);
    if (duplicate) {
      if (duplicate.source_account_id !== sourceAccountId) throw new Error('Import idempotency key belongs to a different source account');
      if (duplicate.content_sha256 !== contentSha256) throw new Error('Import idempotency key was reused for different content');
      return { importBatchId: duplicate.import_batch_id, duplicate: true, status: duplicate.status };
    }
    registerEntity(db, principal, { entityRef: batchId, moduleId: 'platform', entityType: 'import_batch', now });
    db.prepare(`INSERT INTO import_batches (import_batch_id, entity_ref, household_id, source_account_id, idempotency_key, content_sha256, input_mime, input_size_bytes, period_start, period_end, status, parser_id, parser_version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'received', ?, ?, ?, ?)`)
      .run(batchId, batchId, principal.householdId, sourceAccountId, idempotencyKey, contentSha256, inputMime, inputSizeBytes, periodStart, periodEnd, parserId, parserVersion, now, now);
    return { importBatchId: batchId, duplicate: false, status: 'received' };
  });
  return create.immediate();
}

export function createArtifactMetadata(db, principal, {
  artifactId = randomUUID(),
  sourceAccountId = null,
  importBatchId = null,
  sourceMessageId = null,
  contentSha256,
  sniffedMimeType,
  declaredMimeType = null,
  byteSize,
  receivedAt = new Date().toISOString(),
  capturedAt = receivedAt,
  encryptedBlobRef,
  originRef = null,
  now = new Date().toISOString(),
}) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(artifactId)) throw new TypeError('Artifact ID must be a UUID');
  if (!/^[a-f0-9]{64}$/i.test(contentSha256 ?? '')) throw new TypeError('Artifact hash must be SHA-256');
  if (!Number.isInteger(byteSize) || byteSize < 0 || byteSize > MAX_ARTIFACT_BYTES) throw new RangeError('Artifact exceeds the 25 MiB limit');
  if (typeof sniffedMimeType !== 'string' || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(sniffedMimeType)) throw new TypeError('Content type must come from file sniffing');
  if (declaredMimeType && declaredMimeType !== sniffedMimeType) throw new Error('Declared and sniffed MIME types disagree; quarantine the upload');
  if (!/^blob:[0-9a-f-]{36}$/i.test(encryptedBlobRef ?? '')) throw new TypeError('Use an opaque encrypted blob reference, not a path or URL');
  if (!sourceAccountId && !importBatchId) throw new TypeError('An artifact must be attached to an authorized source or import batch');
  if (sourceMessageId !== null && !SAFE_REFERENCE.test(sourceMessageId)) throw new TypeError('Source message identity must be opaque and contain no private content');
  if (originRef !== null && !SAFE_REFERENCE.test(originRef)) throw new TypeError('Origin must be an opaque provenance reference');
  const supported = ALLOWED_MIME.has(sniffedMimeType);
  if (sourceAccountId) {
    const source = db.prepare('SELECT entity_ref FROM source_accounts WHERE source_account_id = ?').get(sourceAccountId);
    if (!source) throw new NotFoundError();
    getScopedEntity(db, principal, source.entity_ref, { access: 'full' });
    requireEntityWrite(db, principal, source.entity_ref);
  }
  if (importBatchId) {
    const batch = db.prepare('SELECT entity_ref, source_account_id FROM import_batches WHERE import_batch_id = ?').get(importBatchId);
    if (!batch) throw new NotFoundError();
    getScopedEntity(db, principal, batch.entity_ref, { access: 'full' });
    requireEntityWrite(db, principal, batch.entity_ref);
    if (sourceAccountId && batch.source_account_id && batch.source_account_id !== sourceAccountId) throw new Error('Artifact source account does not match its import batch');
  }
  const create = db.transaction(() => {
    registerEntity(db, principal, { entityRef: artifactId, moduleId: 'platform', entityType: 'source_artifact', now });
    db.prepare(`INSERT INTO source_artifacts (artifact_id, entity_ref, source_account_id, import_batch_id, source_message_id, content_sha256, mime_type, byte_size, received_at, captured_at, encrypted_blob_ref, malware_scan_status, retention_state, origin_ref, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`)
      .run(artifactId, artifactId, sourceAccountId, importBatchId, sourceMessageId, contentSha256.toLowerCase(), sniffedMimeType, byteSize, receivedAt, capturedAt, encryptedBlobRef, supported ? 'pending' : 'unsupported', originRef, now);
  });
  create.immediate();
  return { artifactId, entityRef: artifactId, status: supported ? 'pending_scan' : 'unsupported_format', bytes: byteSize, contentHash: contentSha256.toLowerCase() };
}

export function getArtifactBlobRef(db, principal, artifactId) {
  const artifact = db.prepare(`SELECT a.encrypted_blob_ref, a.mime_type, a.byte_size, a.malware_scan_status, a.retention_state, a.entity_ref FROM source_artifacts a JOIN entity_registry e ON e.entity_ref = a.entity_ref WHERE a.artifact_id = ? AND e.household_id = ? AND e.deleted_at IS NULL`)
    .get(artifactId, principal.householdId);
  if (!artifact) throw new NotFoundError();
  getScopedEntity(db, principal, artifact.entity_ref, { access: 'full' });
  if (artifact.malware_scan_status !== 'clean' || !['active', 'retained'].includes(artifact.retention_state)) throw new NotFoundError();
  return { encryptedBlobRef: artifact.encrypted_blob_ref, mimeType: artifact.mime_type, byteSize: artifact.byte_size };
}

export const PRIVATE_ARTIFACT_HEADERS = Object.freeze({
  'Cache-Control': 'private, no-store, max-age=0',
  'Pragma': 'no-cache',
  'Expires': '0',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; sandbox",
});

export function createCoverageRecord(db, principal, {
  sourceAccountId,
  fieldName,
  periodStart = null,
  periodEnd = null,
  expectedCount = null,
  observedCount = 0,
  missingCount = null,
  status = 'unknown',
  evidenceRef = null,
  now = new Date().toISOString(),
}) {
  if (!FIELD.test(fieldName ?? '')) throw new TypeError('Invalid coverage field');
  if (!['unknown', 'partial', 'verified', 'stale', 'conflicted', 'blocked'].includes(status)) throw new TypeError('Invalid coverage state');
  if (expectedCount !== null && (!Number.isInteger(expectedCount) || expectedCount < 0)) throw new TypeError('Invalid expected count');
  if (!Number.isInteger(observedCount) || observedCount < 0) throw new TypeError('Invalid observed count');
  if (missingCount !== null && (!Number.isInteger(missingCount) || missingCount < 0)) throw new TypeError('Invalid missing count');
  if ((periodStart && !isDate(periodStart)) || (periodEnd && !isDate(periodEnd)) || (periodStart && periodEnd && periodStart > periodEnd)) throw new TypeError('Invalid coverage period');
  if (status === 'verified' && (expectedCount === null || missingCount !== 0 || observedCount !== expectedCount || !evidenceRef || !periodStart || !periodEnd)) {
    throw new Error('Verified coverage requires a complete period, reconciled expected inventory, and evidence');
  }
  const source = db.prepare('SELECT entity_ref FROM source_accounts WHERE source_account_id = ?').get(sourceAccountId);
  if (!source) throw new NotFoundError();
  getScopedEntity(db, principal, source.entity_ref, { access: 'full' });
  requireEntityWrite(db, principal, source.entity_ref);
  if (evidenceRef) getScopedEntity(db, principal, evidenceRef, { access: 'full' });
  if (status === 'verified') {
    const artifact = db.prepare(`SELECT a.artifact_id FROM source_artifacts a WHERE a.entity_ref = ? AND a.source_account_id = ? AND a.malware_scan_status = 'clean'`)
      .get(evidenceRef, sourceAccountId);
    if (!artifact) throw new Error('Verified coverage requires a clean, retained source artifact');
  }
  const coverageId = randomUUID();
  const create = db.transaction(() => {
    registerEntity(db, principal, { entityRef: coverageId, moduleId: 'platform', entityType: 'coverage_period', now });
    db.prepare(`INSERT INTO coverage_periods (coverage_id, entity_ref, source_account_id, field_name, period_start, period_end, expected_count, observed_count, missing_count, status, last_attempt_at, last_success_at, evidence_ref, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(coverageId, coverageId, sourceAccountId, fieldName, periodStart, periodEnd, expectedCount, observedCount, missingCount, status, now, status === 'verified' ? now : null, evidenceRef, now, now);
  });
  create.immediate();
  return { coverageId, status, observedCount, expectedCount, missingCount };
}

export function recordObservation(db, principal, {
  entityRef,
  sourceArtifactId,
  fieldName,
  value,
  nullReason = null,
  confidence,
  verificationStatus = 'unverified',
  parserId = null,
  parserVersion = null,
  effectiveFrom = null,
  effectiveTo = null,
  now = new Date().toISOString(),
}) {
  if (!FIELD.test(fieldName ?? '')) throw new TypeError('Invalid observed field');
  if (SENSITIVE_FIELD.test(fieldName)) throw new TypeError('Credential and payment-secret fields are not permitted');
  if (typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) throw new TypeError('Confidence must be between zero and one');
  if (!['unverified', 'owner_confirmed', 'source_verified', 'estimated', 'stale', 'disputed', 'superseded'].includes(verificationStatus)) throw new TypeError('Invalid verification status');
  if ((value === undefined || value === null) !== (typeof nullReason === 'string' && nullReason.length > 0)) throw new TypeError('Unknown values require a reason; known values must omit nullReason');
  if ((effectiveFrom && !isDate(effectiveFrom)) || (effectiveTo && !isDate(effectiveTo)) || (effectiveFrom && effectiveTo && effectiveFrom > effectiveTo)) throw new TypeError('Invalid effective dates');
  requireEntityWrite(db, principal, entityRef);
  const artifact = db.prepare(`SELECT a.artifact_id, a.entity_ref, a.malware_scan_status FROM source_artifacts a JOIN entity_registry e ON e.entity_ref = a.entity_ref WHERE a.artifact_id = ? AND e.household_id = ? AND e.deleted_at IS NULL`)
    .get(sourceArtifactId, principal.householdId);
  if (!artifact) throw new NotFoundError();
  if (artifact.malware_scan_status !== 'clean') throw new Error('Only clean source artifacts may be parsed');
  getScopedEntity(db, principal, artifact.entity_ref, { access: 'full' });
  if (value !== undefined && value !== null) {
    const encoded = JSON.stringify(value);
    if (encoded.length > 16_384) throw new RangeError('Observation value is too large');
    const inspect = (node) => {
      if (!node || typeof node !== 'object') return;
      for (const [key, child] of Object.entries(node)) {
        if (SENSITIVE_FIELD.test(key)) throw new TypeError('Credential and payment-secret values are not permitted');
        inspect(child);
      }
    };
    inspect(value);
  }
  const result = applyVersionedCommand(db, principal, {
    entityRef,
    expectedVersion: db.prepare('SELECT version FROM entity_registry WHERE entity_ref = ? AND household_id = ?').get(entityRef, principal.householdId)?.version,
    clientActionId: `obs_${createHash('sha256').update(`${entityRef}:${sourceArtifactId}:${fieldName}:${effectiveFrom ?? ''}:${effectiveTo ?? ''}`).digest('hex').slice(0, 48)}`,
    actionType: 'source.observation_recorded',
    eventType: 'source.observation_recorded',
    sourceRef: sourceArtifactId,
    now,
    eventPayload: { field_name_ref: fieldName, source_ref: sourceArtifactId, verification_status: verificationStatus },
  }, ({ db: tx }) => {
    const observationId = randomUUID();
    tx.prepare(`INSERT INTO observations (observation_id, entity_ref, source_ref, field_name, value_json, null_reason, confidence, verification_status, parser_id, parser_version, observed_at, effective_from, effective_to, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(observationId, entityRef, sourceArtifactId, fieldName, value === undefined || value === null ? null : JSON.stringify(value), nullReason, confidence, verificationStatus, parserId, parserVersion, now, effectiveFrom, effectiveTo, now);
    return { result: { observationId, fieldName, verificationStatus, confidence } };
  });
  return result;
}

export function startSourceSync(db, principal, {
  sourceAccountId,
  syncKey,
  now = new Date().toISOString(),
}) {
  if (typeof syncKey !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(syncKey)) throw new TypeError('A stable source sync key is required');
  const source = db.prepare(`SELECT a.source_account_id, a.entity_ref AS account_ref, a.connector_id, c.entity_ref AS connector_ref, c.status FROM source_accounts a JOIN source_connectors c ON c.connector_id = a.connector_id WHERE a.source_account_id = ?`)
    .get(sourceAccountId);
  if (!source) throw new NotFoundError();
  getScopedEntity(db, principal, source.account_ref, { access: 'full' });
  requireEntityWrite(db, principal, source.account_ref);
  requireEntityWrite(db, principal, source.connector_ref);
  if (['revoked', 'blocked'].includes(source.status)) throw new Error('Revoked or blocked sources cannot be synchronized');
  const create = db.transaction(() => {
    const prior = db.prepare(`SELECT sync_run_id, state FROM source_sync_runs WHERE source_account_id = ? AND sync_key = ?`).get(sourceAccountId, syncKey);
    if (prior) return { syncRunId: prior.sync_run_id, state: prior.state, duplicate: true };
    const syncRunId = randomUUID();
    registerEntity(db, principal, { entityRef: syncRunId, moduleId: 'platform', entityType: 'source_sync_run', now });
    db.prepare(`INSERT INTO source_sync_runs (sync_run_id, entity_ref, source_account_id, sync_key, started_at, state, created_at) VALUES (?, ?, ?, ?, ?, 'running', ?)`)
      .run(syncRunId, syncRunId, sourceAccountId, syncKey, now, now);
    db.prepare(`UPDATE source_connectors SET status = 'syncing', last_attempt_at = ?, updated_at = ? WHERE connector_id = ?`).run(now, now, source.connector_id);
    const version = db.prepare(`UPDATE entity_registry SET version = version + 1, updated_at = ? WHERE entity_ref = ?`).run(now, source.connector_ref);
    if (version.changes !== 1) throw new NotFoundError();
    db.prepare(`INSERT INTO audit_events (audit_id, household_id, actor_user_id, action, entity_ref, details_json, created_at) VALUES (?, ?, ?, 'source.sync_started', ?, ?, ?)`)
      .run(randomUUID(), principal.householdId, principal.userId, syncRunId, JSON.stringify({ sourceAccountId }), now);
    return { syncRunId, state: 'running', duplicate: false };
  });
  return create.immediate();
}

export function finishSourceSync(db, principal, syncRunId, {
  clientActionId = `sync_finish_${syncRunId.replace(/-/g, '')}`,
  state,
  recordsSeen,
  recordsAccepted,
  recordsAmbiguous,
  coverageStart = null,
  coverageEnd = null,
  evidenceRef = null,
  safeErrorCode = null,
  now = new Date().toISOString(),
}) {
  if (!['succeeded', 'partial', 'failed', 'revoked'].includes(state)) throw new TypeError('Invalid sync result');
  for (const [name, count] of Object.entries({ recordsSeen, recordsAccepted, recordsAmbiguous })) {
    if (!Number.isSafeInteger(count) || count < 0) throw new TypeError(`Invalid ${name}`);
  }
  if (recordsAccepted + recordsAmbiguous > recordsSeen) throw new Error('Accepted and ambiguous records cannot exceed the source inventory');
  if ((coverageStart !== null && !isDate(coverageStart)) || (coverageEnd !== null && !isDate(coverageEnd)) || (coverageStart && coverageEnd && coverageStart > coverageEnd)) throw new TypeError('Invalid sync coverage period');
  if (safeErrorCode !== null && !/^[a-z0-9_]{1,64}$/i.test(safeErrorCode)) throw new TypeError('Use a safe connector error code');
  const sync = db.prepare(`SELECT r.sync_run_id, r.entity_ref, r.source_account_id, r.state AS run_state, a.connector_id, c.entity_ref AS connector_ref FROM source_sync_runs r JOIN source_accounts a ON a.source_account_id = r.source_account_id JOIN source_connectors c ON c.connector_id = a.connector_id WHERE r.sync_run_id = ?`)
    .get(syncRunId);
  if (!sync) throw new NotFoundError();
  getScopedEntity(db, principal, sync.entity_ref, { access: 'full' });
  requireEntityWrite(db, principal, sync.entity_ref);
  requireEntityWrite(db, principal, sync.connector_ref);
  if (state === 'succeeded') {
    if (recordsAccepted + recordsAmbiguous !== recordsSeen || !coverageStart || !coverageEnd || !evidenceRef) {
      throw new Error('A successful sync requires reconciled inventory, a complete date range, and source evidence');
    }
    const artifact = db.prepare(`SELECT artifact_id, entity_ref FROM source_artifacts WHERE artifact_id = ? AND source_account_id = ? AND malware_scan_status = 'clean'`)
      .get(evidenceRef, sync.source_account_id);
    if (!artifact) throw new Error('A successful sync requires a clean artifact from this source account');
    getScopedEntity(db, principal, artifact.entity_ref, { access: 'full' });
  }
  return applyVersionedCommand(db, principal, {
    entityRef: sync.entity_ref,
    expectedVersion: db.prepare(`SELECT version FROM entity_registry WHERE entity_ref = ?`).get(sync.entity_ref).version,
    clientActionId,
    actionType: 'source.sync_finished',
    eventType: 'source.sync_completed',
    sourceRef: evidenceRef,
    now,
    eventPayload: { source_ref: sync.source_account_id, status: state, records_seen: recordsSeen, records_accepted: recordsAccepted },
  }, ({ db: tx }) => {
    const finalized = tx.prepare(`UPDATE source_sync_runs SET finished_at = ?, state = ?, records_seen = ?, records_accepted = ?, records_ambiguous = ?, coverage_start = ?, coverage_end = ?, evidence_ref = ?, error_code = ? WHERE sync_run_id = ? AND state = 'running'`)
      .run(now, state, recordsSeen, recordsAccepted, recordsAmbiguous, coverageStart, coverageEnd, evidenceRef, safeErrorCode, syncRunId);
    if (finalized.changes !== 1) throw new Error('Only a running sync may be finalized');
    const connectorState = state === 'succeeded' ? 'healthy' : state === 'partial' ? 'degraded' : state === 'revoked' ? 'revoked' : 'stale';
    tx.prepare(`UPDATE source_connectors SET status = ?, last_attempt_at = ?, last_success_at = CASE WHEN ? = 'succeeded' THEN ? ELSE last_success_at END, updated_at = ? WHERE connector_id = ?`)
      .run(connectorState, now, state, now, now, sync.connector_id);
    const connectorVersion = tx.prepare(`UPDATE entity_registry SET version = version + 1, updated_at = ? WHERE entity_ref = ?`)
      .run(now, sync.connector_ref);
    if (connectorVersion.changes !== 1) throw new NotFoundError();
    tx.prepare(`INSERT INTO audit_events (audit_id, household_id, actor_user_id, action, entity_ref, evidence_ref, details_json, created_at) VALUES (?, ?, ?, 'source.sync_result', ?, ?, ?, ?)`)
      .run(randomUUID(), principal.householdId, principal.userId, sync.entity_ref, evidenceRef, JSON.stringify({ status: state, sourceAccountId: sync.source_account_id, recordsSeen, recordsAccepted, recordsAmbiguous }), now);
    enqueueSourceHealthReview(tx, principal, {
      connectorId: sync.connector_id, connectorRef: sync.connector_ref, status: connectorState,
      eventKey: syncRunId, now,
    });
    return { result: { syncRunId, state, recordsSeen, recordsAccepted, recordsAmbiguous, coverageStart, coverageEnd } };
  });
}

export function changeConnectorState(db, principal, connectorId, {
  expectedVersion,
  clientActionId,
  state,
  safeErrorCode = null,
  now = new Date().toISOString(),
}) {
  if (!['unconfigured', 'consented', 'syncing', 'degraded', 'stale', 'revoked', 'blocked'].includes(state)) throw new TypeError('Connector health is recorded only from a completed source sync');
  if (safeErrorCode && !/^[a-z0-9_]{1,64}$/i.test(safeErrorCode)) throw new TypeError('Invalid connector error code');
  const connector = db.prepare(`SELECT c.connector_id, c.entity_ref FROM source_connectors c JOIN entity_registry e ON e.entity_ref = c.entity_ref WHERE c.connector_id = ? AND e.household_id = ? AND e.deleted_at IS NULL`)
    .get(connectorId, principal.householdId);
  if (!connector) throw new NotFoundError();
  return applyVersionedCommand(db, principal, {
    entityRef: connector.entity_ref,
    expectedVersion,
    clientActionId,
    actionType: 'source.connector_state_changed',
    eventType: 'source.coverage_changed',
    now,
    eventPayload: { source_ref: connectorId, status: state },
  }, ({ db: tx }) => {
    const old = tx.prepare('SELECT status FROM source_connectors WHERE connector_id = ?').get(connectorId);
    if (!old) throw new NotFoundError();
    tx.prepare(`UPDATE source_connectors SET status = ?, last_attempt_at = ?, updated_at = ? WHERE connector_id = ?`)
      .run(state, now, now, connectorId);
    enqueueSourceHealthReview(tx, principal, {
      connectorId, connectorRef: connector.entity_ref, status: state, eventKey: clientActionId, now,
    });
    return { result: { connectorId, status: state, errorCode: safeErrorCode } };
  });
}

