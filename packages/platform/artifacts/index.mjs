import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync, fchmodSync, fsyncSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { constants as fsConstants } from 'node:fs';
import { isAbsolute, join, parse, resolve, sep } from 'node:path';
import { createArtifactMetadata, getArtifactBlobRef } from '../sources/index.mjs';
import { getScopedEntity, NotFoundError, resolvePrincipal } from '../authz/index.mjs';
import { serializeEnvelope, parseEnvelope } from '../crypto/index.mjs';

const MAX_ARTIFACT_BYTES = 25 * 1024 * 1024;
const MAX_ENVELOPE_BYTES = 36 * 1024 * 1024;
const SCHEMA_VERSION = 1;
const BLOB_REF = /^blob:([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,128}$/;

export class ArtifactStoreError extends Error {
  constructor(code = 'artifact_unavailable') {
    super('The encrypted source artifact is unavailable.');
    this.name = 'ArtifactStoreError';
    this.code = code;
  }
}

function assertCrypto(cryptor) {
  if (typeof cryptor?.sealBytes !== 'function' || typeof cryptor?.openBytes !== 'function') {
    throw new TypeError('Artifact storage requires an injected sealBytes/openBytes cryptor');
  }
}

function checkPathComponents(path) {
  const root = parse(path).root;
  let cursor = root;
  for (const component of path.slice(root.length).split(sep).filter(Boolean)) {
    cursor = join(cursor, component);
    try {
      if (lstatSync(cursor).isSymbolicLink()) throw new ArtifactStoreError('artifact_path_symlink_rejected');
    } catch (error) {
      if (error instanceof ArtifactStoreError) throw error;
      if (error.code === 'ENOENT') continue;
      throw new ArtifactStoreError('artifact_directory_unavailable');
    }
  }
}

function verifyDirectory(directory) {
  checkPathComponents(directory);
  try {
    const current = lstatSync(directory);
    if (current.isSymbolicLink() || !current.isDirectory() || current.uid !== process.getuid() || (current.mode & 0o777) !== 0o700) {
      throw new ArtifactStoreError('artifact_directory_unsafe');
    }
  } catch (error) {
    if (error instanceof ArtifactStoreError) throw error;
    throw new ArtifactStoreError('artifact_directory_unavailable');
  }
}

function ensurePrivateDirectory(input) {
  if (typeof input !== 'string' || !isAbsolute(input)) throw new TypeError('Artifact directory must be an absolute path');
  if (typeof process.getuid !== 'function' || typeof fsConstants.O_NOFOLLOW !== 'number') throw new ArtifactStoreError('secure_filesystem_unsupported');
  const directory = resolve(input);
  checkPathComponents(directory);
  try { mkdirSync(directory, { recursive: true, mode: 0o700 }); } catch { throw new ArtifactStoreError('artifact_directory_unavailable'); }
  checkPathComponents(directory);
  verifyDirectory(directory);
  return directory;
}

function principalFor(db, principal) {
  return resolvePrincipal(db, {
    userId: principal?.userId,
    householdId: principal?.householdId,
    sessionEpoch: principal?.sessionEpoch,
  });
}

function contextFor(principal, artifactId) {
  return {
    purpose: 'source_artifact.binary', householdId: principal.householdId, ownerId: principal.userId,
    recordRef: artifactId, schemaVersion: SCHEMA_VERSION,
  };
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function fileFor(directory, fileName) {
  if (typeof fileName !== 'string' || !/^blob-[0-9a-f-]{36}\.json$/i.test(fileName) || fileName.includes('..') || fileName.includes('/')) {
    throw new ArtifactStoreError('artifact_reference_invalid');
  }
  return join(directory, fileName);
}

function removeOwnedFile(path, expectedStat = undefined) {
  try {
    const current = lstatSync(path);
    if (current.isSymbolicLink() || !current.isFile() || current.nlink !== 1 ||
        (expectedStat && (current.dev !== expectedStat.dev || current.ino !== expectedStat.ino))) return false;
    unlinkSync(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw new ArtifactStoreError('artifact_cleanup_failed');
  }
}

function removeArtifactFile(directory, fileName) {
  verifyDirectory(directory);
  const path = fileFor(directory, fileName);
  let descriptor;
  try {
    const before = lstatSync(path);
    if (before.isSymbolicLink() || !before.isFile() || before.nlink !== 1 || before.uid !== process.getuid() || (before.mode & 0o777) !== 0o600) {
      throw new ArtifactStoreError('artifact_file_unsafe');
    }
    descriptor = openSync(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
    const opened = fstatSync(descriptor);
    const current = lstatSync(path);
    if (!opened.isFile() || opened.nlink !== 1 || opened.uid !== process.getuid() ||
        opened.dev !== before.dev || opened.ino !== before.ino || current.isSymbolicLink() ||
        current.dev !== opened.dev || current.ino !== opened.ino || current.nlink !== 1) {
      throw new ArtifactStoreError('artifact_file_replaced');
    }
    unlinkSync(path);
    return 'removed';
  } catch (error) {
    if (error.code === 'ENOENT') return 'missing';
    if (error instanceof ArtifactStoreError) throw error;
    throw new ArtifactStoreError('artifact_cleanup_failed');
  } finally {
    if (descriptor !== undefined) {
      try { closeSync(descriptor); } catch {}
    }
  }
}

function retentionTimestamp(value) {
  const parsed = Date.parse(value);
  if (typeof value !== 'string' || !Number.isFinite(parsed)) throw new TypeError('Retention time must be a valid timestamp');
  return new Date(parsed).toISOString();
}

function retryAt(now, attempts) {
  const seconds = Math.min(60 * (2 ** Math.min(attempts, 10)), 86_400);
  return new Date(Date.parse(now) + seconds * 1000).toISOString();
}

function writeEnvelopeFile(directory, fileName, serialized) {
  verifyDirectory(directory);
  const path = fileFor(directory, fileName);
  let descriptor;
  let createdStat;
  try {
    descriptor = openSync(path, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW, 0o600);
    fchmodSync(descriptor, 0o600);
    createdStat = fstatSync(descriptor);
    if (!createdStat.isFile() || createdStat.nlink !== 1 || createdStat.uid !== process.getuid() || (createdStat.mode & 0o777) !== 0o600) {
      throw new ArtifactStoreError('artifact_file_unsafe');
    }
    writeFileSync(descriptor, serialized, 'utf8');
    fsyncSync(descriptor);
    const finalStat = fstatSync(descriptor);
    if (finalStat.size > MAX_ENVELOPE_BYTES) throw new ArtifactStoreError('artifact_envelope_too_large');
    closeSync(descriptor);
    descriptor = undefined;
    const onPath = lstatSync(path);
    if (onPath.isSymbolicLink() || onPath.dev !== finalStat.dev || onPath.ino !== finalStat.ino || onPath.nlink !== 1) {
      throw new ArtifactStoreError('artifact_file_replaced');
    }
    return { path, stat: finalStat };
  } catch (error) {
    if (descriptor !== undefined) {
      try { closeSync(descriptor); } catch {}
    }
    if (createdStat) removeOwnedFile(path, createdStat);
    if (error instanceof ArtifactStoreError) throw error;
    throw new ArtifactStoreError('artifact_write_failed');
  }
}

function existingIdempotent(db, principal, idempotencyKey) {
  return db.prepare(`SELECT b.artifact_id, b.byte_size, a.content_sha256, a.mime_type, a.malware_scan_status
    FROM encrypted_artifact_blobs b JOIN source_artifacts a ON a.artifact_id = b.artifact_id
    WHERE b.household_id = ? AND b.owner_id = ? AND b.idempotency_key = ?`).get(principal.householdId, principal.userId, idempotencyKey);
}

function samePayload(existing, { contentHash, mimeType, byteSize }) {
  return existing.content_sha256 === contentHash && existing.mime_type === mimeType && existing.byte_size === byteSize;
}

function returnDuplicate(existing) {
  const status = ({ pending: 'pending_scan', clean: 'clean', quarantined: 'quarantined', unsupported: 'unsupported_format', failed: 'scan_failed' })[existing.malware_scan_status] ?? 'pending_scan';
  return { artifactId: existing.artifact_id, status, bytes: existing.byte_size, contentHash: existing.content_sha256, duplicate: true };
}

/** New source artifacts remain pending/unsupported until a separate scanner records evidence. */
export function createEncryptedArtifactStore(db, { directory, cryptor } = {}) {
  if (!db?.prepare) throw new TypeError('An initialized SQLite database is required');
  assertCrypto(cryptor);
  const dataDirectory = ensurePrivateDirectory(directory);

  async function store(principalInput, {
    bytes, idempotencyKey, sourceAccountId = null, importBatchId = null, sourceMessageId = null,
    sniffedMimeType, declaredMimeType = null, receivedAt = new Date().toISOString(), capturedAt = receivedAt,
    originRef = null, now = new Date().toISOString(),
  }) {
    const principal = principalFor(db, principalInput);
    if (typeof idempotencyKey !== 'string' || !IDEMPOTENCY_KEY.test(idempotencyKey)) throw new TypeError('A stable opaque artifact idempotency key is required');
    if (!Buffer.isBuffer(bytes) && !(bytes instanceof Uint8Array)) throw new TypeError('Artifact input must be a Buffer or Uint8Array');
    if (bytes.byteLength > MAX_ARTIFACT_BYTES) throw new RangeError('Artifact exceeds the 25 MiB limit');
    if (!sourceAccountId && !importBatchId) throw new TypeError('An artifact must belong to an authorized source account or import batch');
    const byteSize = bytes.byteLength;
    const contentHash = sha256(bytes);
    if (sourceAccountId) {
      const row = db.prepare('SELECT entity_ref FROM source_accounts WHERE source_account_id = ?').get(sourceAccountId);
      if (!row) throw new NotFoundError();
      const scoped = getScopedEntity(db, principal, row.entity_ref, { access: 'full' });
      if (scoped.entity.owner_id !== principal.userId || scoped.entity.share_scope !== 'private') throw new NotFoundError();
    }
    if (importBatchId) {
      const row = db.prepare('SELECT entity_ref FROM import_batches WHERE import_batch_id = ? AND household_id = ?').get(importBatchId, principal.householdId);
      if (!row) throw new NotFoundError();
      const scoped = getScopedEntity(db, principal, row.entity_ref, { access: 'full' });
      if (scoped.entity.owner_id !== principal.userId || scoped.entity.share_scope !== 'private') throw new NotFoundError();
    }
    const prior = existingIdempotent(db, principal, idempotencyKey);
    if (prior) {
      if (!samePayload(prior, { contentHash, mimeType: sniffedMimeType, byteSize })) throw new Error('Artifact idempotency key was reused for different content');
      return returnDuplicate(prior);
    }

    const artifactId = randomUUID();
    const blobId = randomUUID();
    const blobRef = `blob:${blobId}`;
    const fileName = `blob-${blobId}.json`;
    const envelope = await cryptor.sealBytes(bytes, contextFor(principal, artifactId));
    const serialized = serializeEnvelope(envelope);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_ENVELOPE_BYTES) throw new RangeError('Encrypted artifact envelope exceeds the storage limit');
    const createdFile = writeEnvelopeFile(dataDirectory, fileName, serialized);
    try {
      const create = db.transaction(() => {
        const metadata = createArtifactMetadata(db, principal, {
          artifactId, sourceAccountId, importBatchId, sourceMessageId, contentSha256: contentHash,
          sniffedMimeType, declaredMimeType, byteSize, receivedAt, capturedAt,
          encryptedBlobRef: blobRef, originRef, now,
        });
        db.prepare(`INSERT INTO encrypted_artifact_blobs
          (blob_ref, artifact_id, household_id, owner_id, idempotency_key, byte_size, file_name, storage_state, stored_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'present', ?)`).run(blobRef, artifactId, principal.householdId, principal.userId, idempotencyKey, byteSize, fileName, now);
        return metadata;
      });
      return { ...create.immediate(), duplicate: false };
    } catch (error) {
      removeOwnedFile(createdFile.path, createdFile.stat);
      const duplicate = existingIdempotent(db, principal, idempotencyKey);
      if (duplicate) {
        if (!samePayload(duplicate, { contentHash, mimeType: sniffedMimeType, byteSize })) throw new Error('Artifact idempotency key was reused for different content');
        return returnDuplicate(duplicate);
      }
      throw error;
    }
  }

  async function openArtifact(principalInput, artifactId, { allowPending = false } = {}) {
    const principal = principalFor(db, principalInput);
    const row = db.prepare(`SELECT a.artifact_id, a.content_sha256, a.mime_type, a.byte_size, a.retention_state, a.malware_scan_status,
      a.encrypted_blob_ref, a.entity_ref, e.owner_id, e.share_scope, b.file_name, b.storage_state,
      b.household_id, b.owner_id AS blob_owner_id
      FROM source_artifacts a JOIN entity_registry e ON e.entity_ref = a.entity_ref
      LEFT JOIN encrypted_artifact_blobs b ON b.artifact_id = a.artifact_id
      WHERE a.artifact_id = ? AND e.household_id = ? AND e.deleted_at IS NULL`).get(artifactId, principal.householdId);
    if (!row || row.owner_id !== principal.userId || row.share_scope !== 'private' || row.blob_owner_id !== principal.userId ||
        row.household_id !== principal.householdId || row.storage_state !== 'present' || !['active', 'retained'].includes(row.retention_state)) throw new NotFoundError();
    getScopedEntity(db, principal, row.entity_ref, { access: 'full' });
    if (allowPending) {
      if (!['pending', 'failed'].includes(row.malware_scan_status)) throw new ArtifactStoreError('artifact_scan_state_not_scannable');
    } else getArtifactBlobRef(db, principal, artifactId); // clean scan required before any file read
    if (!BLOB_REF.test(row.encrypted_blob_ref ?? '')) throw new ArtifactStoreError('artifact_reference_invalid');
    const filePath = fileFor(dataDirectory, row.file_name);
    verifyDirectory(dataDirectory);
    let descriptor;
    let serialized;
    try {
      descriptor = openSync(/*turbopackIgnore: true*/ filePath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
      const opened = fstatSync(descriptor);
      if (!opened.isFile() || opened.nlink !== 1 || opened.uid !== process.getuid() || (opened.mode & 0o777) !== 0o600 || opened.size > MAX_ENVELOPE_BYTES) {
        throw new ArtifactStoreError('artifact_file_unsafe');
      }
      const onPath = lstatSync(filePath);
      if (onPath.isSymbolicLink() || onPath.dev !== opened.dev || onPath.ino !== opened.ino) throw new ArtifactStoreError('artifact_file_replaced');
      serialized = readFileSync(descriptor, 'utf8');
    } catch (error) {
      if (error instanceof ArtifactStoreError) throw error;
      throw new ArtifactStoreError('artifact_read_failed');
    } finally {
      if (descriptor !== undefined) {
        try { closeSync(descriptor); } catch {}
      }
    }
    if (Buffer.byteLength(serialized, 'utf8') > MAX_ENVELOPE_BYTES) throw new ArtifactStoreError('artifact_envelope_too_large');
    let plaintext;
    try {
      plaintext = await cryptor.openBytes(parseEnvelope(serialized), contextFor(principal, artifactId));
      if (plaintext.byteLength !== row.byte_size || sha256(plaintext) !== row.content_sha256) {
        plaintext.fill(0);
        throw new ArtifactStoreError('artifact_integrity_check_failed');
      }
      return { bytes: plaintext, mimeType: row.mime_type, byteSize: row.byte_size, contentHash: row.content_sha256, scanStatus: row.malware_scan_status };
    } catch (error) {
      plaintext?.fill(0);
      if (error instanceof ArtifactStoreError) throw error;
      throw new ArtifactStoreError('artifact_decryption_failed');
    }
  }

  async function read(principalInput, artifactId) {
    return openArtifact(principalInput, artifactId);
  }

  async function scan(principalInput, artifactId, scanner) {
    if (typeof scanner !== 'function') throw new TypeError('An explicit local malware scanner is required');
    const principal = principalFor(db, principalInput);
    const opened = await openArtifact(principal, artifactId, { allowPending: true });
    const scannedAt = new Date().toISOString();
    let result;
    try {
      result = await scanner(opened.bytes, { artifactId, contentHash: opened.contentHash, mimeType: opened.mimeType, byteSize: opened.byteSize });
    } catch {
      result = { engineId: 'local', engineVersion: 'unavailable', signatureVersion: 'unavailable', verdict: 'failed', detailCode: 'scanner_error' };
    } finally {
      opened.bytes.fill(0);
    }
    const engineId = result?.engineId;
    const engineVersion = result?.engineVersion;
    const signatureVersion = result?.signatureVersion;
    const verdict = result?.verdict;
    const detailCode = result?.detailCode ?? (verdict === 'clean' ? 'no_detection' : verdict === 'quarantined' ? 'threat_detected' : verdict === 'unsupported' ? 'unsupported_content' : 'scanner_failed');
    if (!/^[a-z][a-z0-9_-]{1,31}$/.test(engineId ?? '') || !/^[A-Za-z0-9.+_:/-]{1,128}$/.test(engineVersion ?? '') ||
        !/^[A-Za-z0-9.+_:/-]{1,128}$/.test(signatureVersion ?? '') || !['clean', 'quarantined', 'unsupported', 'failed'].includes(verdict) ||
        !/^[a-z0-9_]{1,64}$/.test(detailCode)) throw new TypeError('The local scanner returned invalid bounded evidence');
    const scanId = randomUUID();
    const commit = db.transaction(() => {
      const current = db.prepare(`SELECT a.content_sha256, a.malware_scan_status, e.household_id, e.owner_id
        FROM source_artifacts a JOIN entity_registry e ON e.entity_ref = a.entity_ref
        WHERE a.artifact_id = ? AND e.household_id = ? AND e.owner_id = ? AND e.deleted_at IS NULL`)
        .get(artifactId, principal.householdId, principal.userId);
      if (!current || current.content_sha256 !== opened.contentHash || !['pending', 'failed'].includes(current.malware_scan_status)) throw new ArtifactStoreError('artifact_scan_state_changed');
      db.prepare(`INSERT INTO artifact_scan_evidence
        (scan_id, artifact_id, household_id, owner_id, content_sha256, engine_id, engine_version, signature_version, verdict, detail_code, scanned_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(scanId, artifactId, principal.householdId, principal.userId, opened.contentHash, engineId, engineVersion, signatureVersion, verdict, detailCode, scannedAt);
      db.prepare('UPDATE source_artifacts SET malware_scan_status = ? WHERE artifact_id = ?').run(verdict, artifactId);
    });
    commit.immediate();
    return { scanId, artifactId, status: verdict, detailCode, engineId, engineVersion, signatureVersion, scannedAt };
  }

  function changeRetention(principalInput, artifactId, action, now = new Date().toISOString()) {
    const principal = principalFor(db, principalInput);
    const occurredAt = retentionTimestamp(now);
    const targetState = ({ retain: 'retained', activate: 'active', delete: 'owner_deleted' })[action];
    if (!targetState) throw new TypeError('Unknown source retention action');
    const current = db.prepare(`SELECT a.retention_state, a.retention_version, a.entity_ref, e.owner_id, e.share_scope,
      b.storage_state FROM source_artifacts a JOIN entity_registry e ON e.entity_ref = a.entity_ref
      LEFT JOIN encrypted_artifact_blobs b ON b.artifact_id = a.artifact_id
      WHERE a.artifact_id = ? AND e.household_id = ? AND e.deleted_at IS NULL`).get(artifactId, principal.householdId);
    if (!current || current.owner_id !== principal.userId || current.share_scope !== 'private') throw new NotFoundError();
    getScopedEntity(db, principal, current.entity_ref, { access: 'full' });
    if (current.retention_state === 'owner_deleted') {
      if (action === 'delete') return { artifactId, retentionState: 'owner_deleted', storageState: current.storage_state ?? 'deleted', duplicate: true };
      throw new ArtifactStoreError('deleted_source_cannot_be_restored');
    }
    if (current.retention_state === targetState) return { artifactId, retentionState: targetState, storageState: current.storage_state, duplicate: true };

    const retentionEventId = randomUUID();
    const commit = db.transaction(() => {
      const fresh = db.prepare(`SELECT a.retention_state, a.retention_version FROM source_artifacts a
        JOIN entity_registry e ON e.entity_ref = a.entity_ref WHERE a.artifact_id = ? AND e.household_id = ?
          AND e.owner_id = ? AND e.share_scope = 'private' AND e.deleted_at IS NULL`)
        .get(artifactId, principal.householdId, principal.userId);
      if (!fresh || fresh.retention_state !== current.retention_state || fresh.retention_version !== current.retention_version) {
        throw new ArtifactStoreError('source_retention_state_changed');
      }
      db.prepare(`INSERT INTO artifact_retention_events
        (retention_event_id, artifact_id, household_id, owner_id, sequence, from_state, to_state, occurred_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(retentionEventId, artifactId, principal.householdId, principal.userId, fresh.retention_version + 1,
          fresh.retention_state, targetState, occurredAt);
    });
    commit.immediate();
    const purged = targetState === 'owner_deleted' ? purgeDeletedSources({ artifactId, now: occurredAt, limit: 1 }) : null;
    const row = db.prepare('SELECT storage_state FROM encrypted_artifact_blobs WHERE artifact_id = ?').get(artifactId);
    return { artifactId, retentionState: targetState, storageState: row?.storage_state ?? null, purge: purged, duplicate: false };
  }

  function purgeDeletedSources({ artifactId = null, limit = 100, now = new Date().toISOString() } = {}) {
    const timestamp = retentionTimestamp(now);
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new RangeError('Invalid source cleanup batch size');
    if (artifactId !== null && (typeof artifactId !== 'string' || !/^[0-9a-f-]{36}$/i.test(artifactId))) throw new TypeError('Invalid source artifact reference');
    let completed = 0;
    let failed = 0;
    for (let index = 0; index < limit; index += 1) {
      const claimed = db.transaction(() => {
        const candidate = artifactId
          ? db.prepare(`SELECT b.artifact_id, b.file_name, b.purge_attempts FROM encrypted_artifact_blobs b
              JOIN source_artifacts a ON a.artifact_id = b.artifact_id
              WHERE b.artifact_id = ? AND a.retention_state = 'owner_deleted'
                AND b.storage_state IN ('present', 'unavailable') AND (b.purge_after IS NULL OR b.purge_after <= ?)`)
            .get(artifactId, timestamp)
          : db.prepare(`SELECT b.artifact_id, b.file_name, b.purge_attempts FROM encrypted_artifact_blobs b
              JOIN source_artifacts a ON a.artifact_id = b.artifact_id
              WHERE a.retention_state = 'owner_deleted' AND b.storage_state IN ('present', 'unavailable')
                AND (b.purge_after IS NULL OR b.purge_after <= ?)
              ORDER BY COALESCE(b.purge_after, b.stored_at), b.artifact_id LIMIT 1`).get(timestamp);
        if (!candidate) return null;
        const leaseUntil = new Date(Date.parse(timestamp) + 5 * 60 * 1000).toISOString();
        const updated = db.prepare(`UPDATE encrypted_artifact_blobs SET purge_after = ?
          WHERE artifact_id = ? AND storage_state IN ('present', 'unavailable') AND (purge_after IS NULL OR purge_after <= ?)`)
          .run(leaseUntil, candidate.artifact_id, timestamp);
        return updated.changes === 1 ? candidate : null;
      }).immediate();
      if (!claimed) break;
      try {
        removeArtifactFile(dataDirectory, claimed.file_name);
        db.prepare(`UPDATE encrypted_artifact_blobs SET storage_state = 'deleted', purge_after = NULL,
          purge_error_code = NULL WHERE artifact_id = ? AND storage_state IN ('present', 'unavailable')`)
          .run(claimed.artifact_id);
        completed += 1;
      } catch (error) {
        const code = error instanceof ArtifactStoreError && /^[a-z0-9_]{1,64}$/.test(error.code ?? '') ? error.code : 'artifact_cleanup_failed';
        const attempts = claimed.purge_attempts + 1;
        db.prepare(`UPDATE encrypted_artifact_blobs SET storage_state = 'unavailable', purge_attempts = ?,
          purge_after = ?, purge_error_code = ? WHERE artifact_id = ? AND storage_state IN ('present', 'unavailable')`)
          .run(attempts, retryAt(timestamp, attempts), code, claimed.artifact_id);
        failed += 1;
      }
    }
    return { completed, failed };
  }

  return Object.freeze({ store, read, scan, changeRetention, purgeDeletedSources });
}
