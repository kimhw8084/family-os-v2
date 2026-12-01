import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, linkSync, lstatSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  createKeyFile, createKeyResolver, createPayloadCryptor, decryptPayload, destroyKeyResolver,
  encryptPayload, KeyFileError, loadKeyFile, loadKeyResolver,
  parseEnvelope, PayloadConfigurationError, PayloadFormatError, PayloadOpenError, serializeEnvelope,
} from '../../packages/platform/crypto/index.mjs';

const CONTEXT = Object.freeze({
  householdId: 'household-synthetic-001',
  ownerId: 'owner-synthetic-001',
  recordRef: 'purchase-synthetic-001',
  purpose: 'purchase.private_record',
  schemaVersion: 3,
});

function tempDirectory() {
  return mkdtempSync(join(resolve('tests/platform'), '.crypto-test-'));
}

function cleanup(path) {
  if (!path) return;
  try { chmodSync(path, 0o700); } catch {}
  rmSync(path, { recursive: true, force: true });
}

test('PL086: repository cryptor seals AES-256-GCM JSON with context-bound AAD and ciphertext contains no plaintext', () => {
  const keys = new Map([['key-v1', Buffer.alloc(32, 0x21)]]);
  const cryptor = createPayloadCryptor({ activeKeyId: 'key-v1', resolveKey: (keyId) => Buffer.from(keys.get(keyId) ?? []) });
  const secretMarker = 'synthetic-private-purchase-description-482917';
  const envelope = cryptor.sealJson({ note: secretMarker, amountMinor: 1234 }, CONTEXT);
  const serialized = serializeEnvelope(envelope);

  assert.deepEqual(Object.keys(envelope).sort(), ['algorithm', 'ciphertext', 'keyId', 'nonce', 'tag', 'version']);
  assert.deepEqual(envelope.version, 1);
  assert.equal(envelope.algorithm, 'A256GCM');
  assert.equal(envelope.keyId, 'key-v1');
  assert.equal(envelope.nonce.length, 16);
  assert.equal(envelope.tag.length, 22);
  assert.equal(serialized.includes(secretMarker), false);
  assert.equal(serialized.includes('purchase-synthetic-001'), false);
  assert.deepEqual(cryptor.openJson(parseEnvelope(serialized), CONTEXT), { note: secretMarker, amountMinor: 1234 });
});

test('PL086: wrong key and any authenticated context mismatch fail closed with one generic open error', () => {
  const first = createPayloadCryptor({ activeKeyId: 'key-v1', resolveKey: () => Buffer.alloc(32, 0x11) });
  const second = createPayloadCryptor({ activeKeyId: 'key-v1', resolveKey: () => Buffer.alloc(32, 0x22) });
  const envelope = first.sealJson({ value: 'synthetic protected payload' }, CONTEXT);

  assert.throws(() => second.openJson(envelope, CONTEXT), (error) => error instanceof PayloadOpenError && error.message === 'Encrypted payload could not be opened.');
  for (const context of [
    { ...CONTEXT, householdId: 'household-other-001' },
    { ...CONTEXT, ownerId: 'owner-other-001' },
    { ...CONTEXT, recordRef: 'purchase-other-001' },
    { ...CONTEXT, purpose: 'purchase.other_record' },
    { ...CONTEXT, schemaVersion: 4 },
  ]) {
    assert.throws(() => first.openJson(envelope, context), PayloadOpenError);
  }
});

test('PL086: cryptor resolves envelope key IDs for rotation and seals only with the active key ID', () => {
  const keys = new Map([
    ['key-v1', Buffer.alloc(32, 0x15)],
    ['key-v2', Buffer.alloc(32, 0x25)],
  ]);
  const resolvedIds = [];
  const cryptor = createPayloadCryptor({ activeKeyId: 'key-v2', resolveKey: (keyId) => {
    resolvedIds.push(keyId);
    return Buffer.from(keys.get(keyId) ?? []);
  } });
  const oldCryptor = createPayloadCryptor({ activeKeyId: 'key-v1', resolveKey: (keyId) => Buffer.from(keys.get(keyId) ?? []) });
  const oldEnvelope = oldCryptor.sealJson({ stage: 'before rotation' }, CONTEXT);
  const nextEnvelope = cryptor.sealJson({ stage: 'after rotation' }, CONTEXT);
  assert.equal(nextEnvelope.keyId, 'key-v2');
  assert.deepEqual(cryptor.openJson(oldEnvelope, CONTEXT), { stage: 'before rotation' });
  assert.ok(resolvedIds.includes('key-v1'), 'openJson asks the resolver for the envelope key ID');
  assert.deepEqual(cryptor.openJson(nextEnvelope, CONTEXT), { stage: 'after rotation' });
});

test('PL086: binary evidence is encrypted byte-for-byte, context-bound, and tamper evident', () => {
  const key = Buffer.alloc(32, 0x59);
  const cryptor = createPayloadCryptor({ activeKeyId: 'evidence-v1', resolveKey: () => Buffer.from(key) });
  const marker = Buffer.from('synthetic receipt image bytes 7ff32c');
  const envelope = cryptor.sealBytes(marker, CONTEXT);
  assert.equal(envelope.ciphertext.includes(marker.toString('utf8')), false);
  assert.deepEqual(cryptor.openBytes(envelope, CONTEXT), marker);
  const typedEnvelope = cryptor.sealBytes(new Uint8Array([0, 17, 255]), CONTEXT);
  assert.deepEqual(cryptor.openBytes(typedEnvelope, CONTEXT), Buffer.from([0, 17, 255]));
  assert.throws(() => cryptor.sealBytes(new DataView(new ArrayBuffer(4)), CONTEXT), TypeError);
  assert.throws(() => cryptor.openBytes(envelope, { ...CONTEXT, purpose: 'evidence.another_record' }), PayloadOpenError);
  const changedTag = { ...envelope, tag: `${envelope.tag[0] === 'A' ? 'B' : 'A'}${envelope.tag.slice(1)}` };
  assert.throws(() => cryptor.openBytes(changedTag, CONTEXT), PayloadOpenError);
});

test('PL086: binary imports accept 25 MiB and enforce a strict 32 MiB byte-only cap', () => {
  const key = Buffer.alloc(32, 0x65);
  const cryptor = createPayloadCryptor({ activeKeyId: 'evidence-v1', resolveKey: () => Buffer.from(key) });
  const source = Buffer.alloc(25 * 1024 * 1024, 0x7a);
  const envelope = cryptor.sealBytes(source, CONTEXT);
  const opened = cryptor.openBytes(envelope, CONTEXT);
  assert.equal(opened.byteLength, source.byteLength);
  assert.equal(opened[0], 0x7a);
  assert.equal(opened.at(-1), 0x7a);
  opened.fill(0);
  source.fill(0);
  assert.throws(() => cryptor.sealBytes('not bytes', CONTEXT), TypeError);
  assert.throws(() => cryptor.sealBytes(Buffer.alloc(32 * 1024 * 1024 + 1), CONTEXT), RangeError);
});

test('PL086: modified ciphertext and authentication tag are rejected', () => {
  const resolver = createKeyResolver({ activeKeyId: 'key-v1', keys: { 'key-v1': Buffer.alloc(32, 0x31) } });
  const envelope = encryptPayload('a long synthetic private payload that has authenticated bytes', resolver, CONTEXT);
  const changedCiphertext = { ...envelope, ciphertext: `${envelope.ciphertext[0] === 'A' ? 'B' : 'A'}${envelope.ciphertext.slice(1)}` };
  const changedTag = { ...envelope, tag: `${envelope.tag[0] === 'A' ? 'B' : 'A'}${envelope.tag.slice(1)}` };
  assert.throws(() => decryptPayload(changedCiphertext, resolver, CONTEXT), PayloadOpenError);
  assert.throws(() => decryptPayload(changedTag, resolver, CONTEXT), PayloadOpenError);
  destroyKeyResolver(resolver);
});

test('PL086: malformed versions fields encodings and tags are rejected before decryption', () => {
  const resolver = createKeyResolver({ activeKeyId: 'key-v1', keys: { 'key-v1': Buffer.alloc(32, 0x41) } });
  const valid = encryptPayload('fixture', resolver, CONTEXT);
  assert.throws(() => parseEnvelope('{broken'), PayloadFormatError);
  assert.throws(() => decryptPayload({ ...valid, version: 2 }, resolver, CONTEXT), PayloadFormatError);
  assert.throws(() => decryptPayload({ ...valid, algorithm: 'A128GCM' }, resolver, CONTEXT), PayloadFormatError);
  assert.throws(() => decryptPayload({ ...valid, extra: 'field' }, resolver, CONTEXT), PayloadFormatError);
  assert.throws(() => decryptPayload({ ...valid, nonce: 'not*base64url*' }, resolver, CONTEXT), PayloadFormatError);
  assert.throws(() => decryptPayload({ ...valid, tag: 'short' }, resolver, CONTEXT), PayloadFormatError);
  assert.throws(() => decryptPayload({ ...valid, keyId: '../other-key' }, resolver, CONTEXT), PayloadFormatError);
  destroyKeyResolver(resolver);
});

test('PL086: rotation loads only the explicitly named key IDs and never creates missing keys while loading', () => {
  const root = tempDirectory();
  const directory = join(root, 'key-ring');
  let oldResolver;
  let rotatedResolver;
  try {
    createKeyFile(join(directory, 'key-v1.key.json'), { keyId: 'key-v1' });
    const oldKey = loadKeyFile(join(directory, 'key-v1.key.json'));
    oldResolver = createKeyResolver({ activeKeyId: oldKey.keyId, keys: { [oldKey.keyId]: oldKey.key } });
    oldKey.key.fill(0);
    const oldEnvelope = encryptPayload('before rotation', oldResolver, CONTEXT);

    createKeyFile(join(directory, 'key-v2.key.json'), { keyId: 'key-v2' });
    rotatedResolver = loadKeyResolver({ directory, activeKeyId: 'key-v2', keyIds: ['key-v1', 'key-v2'] });
    const newEnvelope = encryptPayload('after rotation', rotatedResolver, CONTEXT);
    assert.equal(newEnvelope.keyId, 'key-v2');
    assert.equal(decryptPayload(oldEnvelope, rotatedResolver, CONTEXT).toString('utf8'), 'before rotation');
    assert.equal(decryptPayload(newEnvelope, rotatedResolver, CONTEXT).toString('utf8'), 'after rotation');
    assert.throws(() => loadKeyResolver({ directory, activeKeyId: 'missing-key', keyIds: ['missing-key'] }), KeyFileError);
    assert.throws(() => createKeyResolver({ activeKeyId: 'key-v3', keys: { 'key-v1': Buffer.alloc(32, 0) } }), PayloadConfigurationError);
    assert.throws(() => createKeyResolver({ activeKeyId: 'key-v1', keys: { 'key-v1': Buffer.alloc(31, 0) } }), PayloadConfigurationError);
    assert.throws(() => createKeyFile(join(directory, 'key-v1.key.json'), { keyId: 'key-v1' }), KeyFileError);
  } finally {
    if (oldResolver) destroyKeyResolver(oldResolver);
    if (rotatedResolver) destroyKeyResolver(rotatedResolver);
    cleanup(root);
  }
});

test('PL086: loading rejects symlink parents files hard links and non-private modes', () => {
  const root = tempDirectory();
  const directory = join(root, 'key-ring');
  const path = join(directory, 'key-v1.key.json');
  try {
    createKeyFile(path, { keyId: 'key-v1' });
    assert.equal(lstatSync(directory).mode & 0o777, 0o700);
    assert.equal(lstatSync(path).mode & 0o777, 0o600);
    const loaded = loadKeyFile(path);
    assert.equal(loaded.key.byteLength, 32);
    loaded.key.fill(0);

    const keyAlias = join(directory, 'symlink.key.json');
    symlinkSync(path, keyAlias);
    assert.throws(() => loadKeyFile(keyAlias), KeyFileError);
    const directoryAlias = join(root, 'ring-alias');
    symlinkSync(directory, directoryAlias);
    assert.throws(() => loadKeyFile(join(directoryAlias, 'key-v1.key.json')), KeyFileError);
    assert.throws(() => createKeyFile(join(directoryAlias, 'new.key.json'), { keyId: 'key-new' }), KeyFileError);

    const hardlink = join(directory, 'hardlink.key.json');
    linkSync(path, hardlink);
    assert.throws(() => loadKeyFile(path), KeyFileError);
    assert.throws(() => createKeyFile(hardlink, { keyId: 'key-link' }), KeyFileError);
    rmSync(hardlink);

    chmodSync(path, 0o644);
    assert.throws(() => loadKeyFile(path), KeyFileError);
    chmodSync(path, 0o600);
    chmodSync(directory, 0o755);
    assert.throws(() => loadKeyFile(path), KeyFileError);
    assert.throws(() => createKeyFile(join(directory, 'unsafe-dir.key.json'), { keyId: 'key-unsafe' }), KeyFileError);
    chmodSync(directory, 0o700);

    const raw = readFileSync(path, 'utf8');
    assert.equal(raw.includes('synthetic-private-purchase-description'), false);
  } finally { cleanup(root); }
});

test('PL086: an absent keyring fails closed instead of generating or falling back to another secret', () => {
  const root = tempDirectory();
  const missingDirectory = join(root, 'missing-key-ring');
  try {
    assert.throws(() => loadKeyResolver({ directory: missingDirectory, activeKeyId: 'key-v1', keyIds: ['key-v1'] }), KeyFileError);
    assert.equal(existsSync(missingDirectory), false);
    assert.throws(() => encryptPayload('never persisted', null, CONTEXT), PayloadConfigurationError);
    assert.throws(() => createKeyResolver({ activeKeyId: 'key-v1', keys: {} }), PayloadConfigurationError);
  } finally { cleanup(root); }
});
