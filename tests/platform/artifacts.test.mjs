import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, lstatSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEncryptedArtifactStore, ArtifactStoreError } from '../../packages/platform/artifacts/index.mjs';
import { createKeyResolver, createPayloadCryptor, destroyKeyResolver, parseEnvelope } from '../../packages/platform/crypto/index.mjs';
import { createImportBatch, getArtifactBlobRef } from '../../packages/platform/sources/index.mjs';
import { NotFoundError } from '../../packages/platform/authz/index.mjs';
import { fixture, NOW } from './helpers.mjs';

function privateTempDirectory() {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'family-os-artifacts-'));
  chmodSync(root, 0o700);
  return root;
}

function cleanup(path) {
  try { chmodSync(path, 0o700); } catch {}
  rmSync(path, { recursive: true, force: true });
}

function cryptoFixture() {
  const resolver = createKeyResolver({ activeKeyId: 'artifact-test-v1', keys: { 'artifact-test-v1': Buffer.alloc(32, 0x71) } });
  return { resolver, cryptor: createPayloadCryptor({ activeKeyId: resolver.activeKeyId, resolveKey: (keyId) => resolver.resolveKey(keyId) }) };
}

function batchFor(db, owner, bytes) {
  return createImportBatch(db, owner, {
    idempotencyKey: 'artifact-import-0001',
    contentSha256: createHashHex(bytes),
    inputMime: 'text/plain',
    inputSizeBytes: bytes.byteLength,
    parserId: 'test.artifact', parserVersion: '1', now: NOW,
  });
}

function createHashHex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

const PRIVATE_MARKER = 'synthetic private receipt and return label 9281-4430';

function storeInput(bytes, importBatchId, overrides = {}) {
  return {
    bytes, importBatchId, idempotencyKey: 'artifact-content-0001', sniffedMimeType: 'text/plain',
    declaredMimeType: 'text/plain', now: NOW, ...overrides,
  };
}

const testScanner = () => ({ engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' });

test('PL086, PL091, PR022: artifact bytes are stored only as AES-GCM ciphertext and release is gated on clean scan state', async () => {
  const f = fixture();
  const root = privateTempDirectory();
  const { resolver, cryptor } = cryptoFixture();
  try {
    const owner = f.principal();
    const bytes = Buffer.from(PRIVATE_MARKER, 'utf8');
    const batch = batchFor(f.db, owner, bytes);
    const directory = join(root, 'encrypted-artifacts');
    let decryptCalls = 0;
    const store = createEncryptedArtifactStore(f.db, { directory, cryptor: {
      ...cryptor, openBytes(envelope, context) { decryptCalls += 1; return cryptor.openBytes(envelope, context); },
    } });
    const created = await store.store(owner, storeInput(bytes, batch.importBatchId));
    assert.equal(created.status, 'pending_scan');
    assert.equal(created.duplicate, false);
    assert.equal(created.bytes, bytes.length);

    const files = readdirSync(directory);
    assert.equal(files.length, 1);
    const filePath = join(directory, files[0]);
    assert.equal(lstatSync(directory).mode & 0o777, 0o700);
    assert.equal(lstatSync(filePath).mode & 0o777, 0o600);
    const savedEnvelopeJson = readFileSync(filePath, 'utf8');
    assert.equal(savedEnvelopeJson.includes(PRIVATE_MARKER), false);
    assert.equal(JSON.stringify(f.db.prepare('SELECT * FROM source_artifacts').all()).includes(PRIVATE_MARKER), false);
    assert.equal(JSON.stringify(f.db.prepare('SELECT * FROM encrypted_artifact_blobs').all()).includes(PRIVATE_MARKER), false);
    assert.equal(parseEnvelope(savedEnvelopeJson).keyId, 'artifact-test-v1');
    assert.throws(() => cryptor.openBytes(parseEnvelope(savedEnvelopeJson), {
      purpose: 'source_artifact.binary', householdId: owner.householdId, ownerId: 'user_member_001',
      recordRef: created.artifactId, schemaVersion: 1,
    }), /could not be opened/);
    await assert.rejects(store.store(f.principal('user_member_001'), storeInput(bytes, batch.importBatchId)), (error) => error instanceof NotFoundError);
    await assert.rejects(store.read(owner, created.artifactId), (error) => error instanceof NotFoundError);
    assert.equal(decryptCalls, 0, 'pending scan denies before encrypted file decryption');

    const duplicate = await store.store(owner, storeInput(bytes, batch.importBatchId));
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.artifactId, created.artifactId);
    assert.equal(readdirSync(directory).length, 1);
    await assert.rejects(store.store(owner, storeInput(Buffer.from('different content'), batch.importBatchId)), /idempotency key was reused/);

    const scan = await store.scan(owner, created.artifactId, testScanner);
    assert.equal(scan.status, 'clean');
    assert.equal(f.db.prepare('SELECT verdict FROM artifact_scan_evidence WHERE scan_id = ?').get(scan.scanId).verdict, 'clean');
    await assert.rejects(store.read(f.principal('user_member_001'), created.artifactId), (error) => error instanceof NotFoundError);
    const opened = await store.read(owner, created.artifactId);
    assert.equal(opened.mimeType, 'text/plain');
    assert.equal(opened.byteSize, bytes.length);
    assert.deepEqual(opened.bytes, bytes);
    assert.equal(decryptCalls, 2, 'one decrypt for scanning and one after clean status');
    assert.throws(() => f.db.prepare('UPDATE artifact_scan_evidence SET verdict = ? WHERE scan_id = ?').run('failed', scan.scanId), /append-only/);
    assert.throws(() => f.db.prepare('DELETE FROM artifact_scan_evidence WHERE scan_id = ?').run(scan.scanId), /append-only/);
    opened.bytes.fill(0);
    bytes.fill(0);
  } finally {
    destroyKeyResolver(resolver);
    f.close();
    cleanup(root);
  }
});

test('PL086: tampered envelope, wrong context, unsafe path, and oversized source fail closed', async () => {
  const f = fixture();
  const root = privateTempDirectory();
  const { resolver, cryptor } = cryptoFixture();
  try {
    const owner = f.principal();
    const bytes = Buffer.from('synthetic evidence payload');
    const batch = batchFor(f.db, owner, bytes);
    const directory = join(root, 'encrypted-artifacts');
    const store = createEncryptedArtifactStore(f.db, { directory, cryptor });
    const created = await store.store(owner, storeInput(bytes, batch.importBatchId));
    await store.scan(owner, created.artifactId, testScanner);
    const fileName = readdirSync(directory)[0];
    const filePath = join(directory, fileName);
    const envelope = JSON.parse(readFileSync(filePath, 'utf8'));
    envelope.tag = `${envelope.tag[0] === 'A' ? 'B' : 'A'}${envelope.tag.slice(1)}`;
    writeFileSync(filePath, JSON.stringify(envelope), { mode: 0o600, flag: 'w' });
    chmodSync(filePath, 0o600);
    await assert.rejects(store.read(owner, created.artifactId), (error) => error instanceof ArtifactStoreError && error.code === 'artifact_decryption_failed');

    const other = join(root, 'path-alias');
    symlinkSync(directory, other);
    assert.throws(() => createEncryptedArtifactStore(f.db, { directory: other, cryptor }), ArtifactStoreError);
    await assert.rejects(store.store(owner, storeInput(Buffer.alloc(25 * 1024 * 1024 + 1), batch.importBatchId)), /25 MiB/);
  } finally {
    destroyKeyResolver(resolver);
    f.close();
    cleanup(root);
  }
});

test('T-PL041-SNAPSHOT-01: immutable provenance, owner-scoped retention history, and terminal deletion deny future reads', async () => {
  const f = fixture();
  const root = privateTempDirectory();
  const { resolver, cryptor } = cryptoFixture();
  try {
    const owner = f.principal();
    const bytes = Buffer.from('synthetic original order evidence');
    const batch = batchFor(f.db, owner, bytes);
    const store = createEncryptedArtifactStore(f.db, { directory: join(root, 'encrypted-artifacts'), cryptor });
    const artifact = await store.store(owner, storeInput(bytes, batch.importBatchId, { originRef: 'amazon:archive:orders-2026-11' }));
    await store.scan(owner, artifact.artifactId, testScanner);
    const identityBefore = f.db.prepare(`SELECT content_sha256, mime_type, byte_size, received_at, captured_at,
      encrypted_blob_ref, origin_ref FROM source_artifacts WHERE artifact_id = ?`).get(artifact.artifactId);

    assert.throws(() => f.db.prepare('UPDATE source_artifacts SET origin_ref = ? WHERE artifact_id = ?').run('repointed:source', artifact.artifactId), /identity is immutable/);
    assert.throws(() => f.db.prepare("UPDATE source_artifacts SET retention_state = 'owner_deleted' WHERE artifact_id = ?").run(artifact.artifactId), /append-only owner event/);
    assert.throws(() => store.changeRetention(f.principal('user_member_001'), artifact.artifactId, 'retain', NOW), (error) => error instanceof NotFoundError);

    const retained = store.changeRetention(owner, artifact.artifactId, 'retain', NOW);
    assert.equal(retained.retentionState, 'retained');
    const retainedBytes = await store.read(owner, artifact.artifactId);
    assert.deepEqual(retainedBytes.bytes, bytes, 'a retained snapshot remains available to its private owner');
    retainedBytes.bytes.fill(0);

    const activatedAt = new Date(Date.parse(NOW) + 1000).toISOString();
    assert.equal(store.changeRetention(owner, artifact.artifactId, 'activate', activatedAt).retentionState, 'active');
    const deletedAt = new Date(Date.parse(NOW) + 2000).toISOString();
    const deleted = store.changeRetention(owner, artifact.artifactId, 'delete', deletedAt);
    assert.equal(deleted.retentionState, 'owner_deleted');
    assert.equal(deleted.storageState, 'deleted');
    assert.deepEqual(f.db.prepare(`SELECT content_sha256, mime_type, byte_size, received_at, captured_at,
      encrypted_blob_ref, origin_ref FROM source_artifacts WHERE artifact_id = ?`).get(artifact.artifactId), identityBefore,
    'deleting the encrypted source leaves the original fingerprint and provenance pointer unchanged');
    assert.deepEqual(f.db.prepare(`SELECT sequence, from_state, to_state FROM artifact_retention_events
      WHERE artifact_id = ? ORDER BY sequence`).all(artifact.artifactId), [
      { sequence: 1, from_state: 'active', to_state: 'retained' },
      { sequence: 2, from_state: 'retained', to_state: 'active' },
      { sequence: 3, from_state: 'active', to_state: 'owner_deleted' },
    ]);
    assert.equal(readdirSync(join(root, 'encrypted-artifacts')).length, 0);
    await assert.rejects(store.read(owner, artifact.artifactId), (error) => error instanceof NotFoundError);
    assert.throws(() => getArtifactBlobRef(f.db, owner, artifact.artifactId), (error) => error instanceof NotFoundError);
    assert.equal(store.changeRetention(owner, artifact.artifactId, 'delete', deletedAt).duplicate, true);
    assert.throws(() => store.changeRetention(owner, artifact.artifactId, 'activate', deletedAt), (error) => error instanceof ArtifactStoreError && error.code === 'deleted_source_cannot_be_restored');
    assert.throws(() => f.db.prepare('DELETE FROM artifact_retention_events WHERE artifact_id = ?').run(artifact.artifactId), /append-only/);
  } finally {
    destroyKeyResolver(resolver);
    f.close();
    cleanup(root);
  }
});

test('T-PL041-SNAPSHOT-02: interrupted removal stays inaccessible and owner worker cleanup retries safely', async () => {
  const f = fixture();
  const root = privateTempDirectory();
  const { resolver, cryptor } = cryptoFixture();
  const directory = join(root, 'encrypted-artifacts');
  try {
    const owner = f.principal();
    const bytes = Buffer.from('synthetic evidence for removal retry');
    const batch = batchFor(f.db, owner, bytes);
    const store = createEncryptedArtifactStore(f.db, { directory, cryptor });
    const artifact = await store.store(owner, storeInput(bytes, batch.importBatchId));
    await store.scan(owner, artifact.artifactId, testScanner);

    chmodSync(directory, 0o500);
    const result = store.changeRetention(owner, artifact.artifactId, 'delete', NOW);
    assert.equal(result.retentionState, 'owner_deleted', 'logical deletion is committed before physical cleanup');
    assert.equal(result.storageState, 'unavailable', 'a failed unlink remains queued with a safe status');
    await assert.rejects(store.read(owner, artifact.artifactId), (error) => error instanceof NotFoundError);
    assert.equal(f.db.prepare('SELECT purge_error_code FROM encrypted_artifact_blobs WHERE artifact_id = ?').get(artifact.artifactId).purge_error_code,
      'artifact_directory_unsafe', 'logs retain only a safe failure code');

    chmodSync(directory, 0o700);
    const retryAt = new Date(Date.parse(NOW) + 5 * 60 * 1000).toISOString();
    assert.deepEqual(store.purgeDeletedSources({ artifactId: artifact.artifactId, now: retryAt, limit: 1 }), { completed: 1, failed: 0 });
    assert.equal(f.db.prepare('SELECT storage_state FROM encrypted_artifact_blobs WHERE artifact_id = ?').get(artifact.artifactId).storage_state, 'deleted');
    assert.equal(readdirSync(directory).length, 0);
  } finally {
    destroyKeyResolver(resolver);
    f.close();
    cleanup(root);
  }
});
