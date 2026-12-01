import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import {
  closeSync, fchmodSync, fsyncSync, fstatSync, lstatSync, mkdirSync, openSync,
  readFileSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { constants as fsConstants } from 'node:fs';
import { dirname, isAbsolute, join, parse, resolve, sep } from 'node:path';

const ENVELOPE_VERSION = 1;
const ALGORITHM = 'A256GCM';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const MAX_PLAINTEXT_BYTES = 64 * 1024 * 1024;
const MAX_BINARY_BYTES = 32 * 1024 * 1024;
const MAX_KEY_FILE_BYTES = 4096;
const KEY_DIRECTORY_MODE = 0o700;
const KEY_FILE_MODE = 0o600;
const KEY_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const CONTEXT_ID = /^(?!.*(?:@|:\/\/|\s))[A-Za-z0-9][A-Za-z0-9._:-]{0,179}$/;
const PURPOSE = /^[a-z][a-z0-9_.-]{1,63}$/;
const resolverState = new WeakMap();

const ENVELOPE_FIELDS = ['version', 'algorithm', 'keyId', 'nonce', 'ciphertext', 'tag'];
const CONTEXT_FIELDS = ['purpose', 'householdId', 'ownerId', 'recordRef', 'schemaVersion'];

export class PayloadConfigurationError extends Error {
  constructor(code = 'payload_configuration_invalid') {
    super('Encrypted payload configuration is invalid.');
    this.name = 'PayloadConfigurationError';
    this.code = code;
  }
}

export class PayloadFormatError extends Error {
  constructor() {
    super('Encrypted payload envelope is malformed or unsupported.');
    this.name = 'PayloadFormatError';
    this.code = 'payload_envelope_invalid';
  }
}

export class PayloadOpenError extends Error {
  constructor() {
    super('Encrypted payload could not be opened.');
    this.name = 'PayloadOpenError';
    this.code = 'payload_open_failed';
  }
}

export class KeyFileError extends Error {
  constructor(code = 'key_file_invalid') {
    super('The local encryption key file is unavailable or unsafe.');
    this.name = 'KeyFileError';
    this.code = code;
  }
}

function isPlainRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function assertExactDataRecord(value, expectedFields) {
  if (!isPlainRecord(value)) throw new PayloadFormatError();
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(value).some((key) => typeof key !== 'string')) throw new PayloadFormatError();
  const actualFields = Object.keys(descriptors).sort();
  const expected = [...expectedFields].sort();
  if (actualFields.length !== expected.length || actualFields.some((field, index) => field !== expected[index])) {
    throw new PayloadFormatError();
  }
  if (Object.values(descriptors).some((descriptor) => !Object.hasOwn(descriptor, 'value'))) throw new PayloadFormatError();
}

function validateKeyId(keyId) {
  if (typeof keyId !== 'string' || !KEY_ID.test(keyId)) throw new PayloadConfigurationError('key_id_invalid');
  return keyId;
}

function validateKey(key) {
  if (!(Buffer.isBuffer(key) || key instanceof Uint8Array) || key.byteLength !== KEY_BYTES) {
    throw new PayloadConfigurationError('key_length_invalid');
  }
  return Buffer.from(key);
}

function validateContext(context) {
  if (!isPlainRecord(context) || Reflect.ownKeys(context).length !== CONTEXT_FIELDS.length || CONTEXT_FIELDS.some((key) => !Object.hasOwn(context, key))) {
    throw new PayloadConfigurationError('payload_context_invalid');
  }
  const descriptors = Object.getOwnPropertyDescriptors(context);
  if (Object.values(descriptors).some((descriptor) => !Object.hasOwn(descriptor, 'value'))) throw new PayloadConfigurationError('payload_context_invalid');
  if (!CONTEXT_ID.test(context.householdId ?? '') || !CONTEXT_ID.test(context.ownerId ?? '') || !CONTEXT_ID.test(context.recordRef ?? '') ||
      !PURPOSE.test(context.purpose ?? '') || !Number.isSafeInteger(context.schemaVersion) || context.schemaVersion < 1) {
    throw new PayloadConfigurationError('payload_context_invalid');
  }
  return Object.freeze({
    householdId: context.householdId,
    ownerId: context.ownerId,
    recordRef: context.recordRef,
    purpose: context.purpose,
    schemaVersion: context.schemaVersion,
  });
}

function aadFor(envelope, context) {
  return Buffer.from(JSON.stringify({
    version: envelope.version,
    algorithm: envelope.algorithm,
    keyId: envelope.keyId,
    householdId: context.householdId,
    ownerId: context.ownerId,
    recordRef: context.recordRef,
    purpose: context.purpose,
    schemaVersion: context.schemaVersion,
  }), 'utf8');
}

function encodeBase64Url(bytes) {
  return Buffer.from(bytes).toString('base64url');
}

function decodeBase64Url(value, { exactLength = undefined, maxLength = MAX_PLAINTEXT_BYTES } = {}) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]*$/.test(value)) throw new PayloadFormatError();
  let bytes;
  try { bytes = Buffer.from(value, 'base64url'); } catch { throw new PayloadFormatError(); }
  if (bytes.toString('base64url') !== value || (exactLength !== undefined && bytes.byteLength !== exactLength) || bytes.byteLength > maxLength) {
    throw new PayloadFormatError();
  }
  return bytes;
}

function validateEnvelope(envelope) {
  assertExactDataRecord(envelope, ENVELOPE_FIELDS);
  if (envelope.version !== ENVELOPE_VERSION || envelope.algorithm !== ALGORITHM) throw new PayloadFormatError();
  if (typeof envelope.keyId !== 'string' || !KEY_ID.test(envelope.keyId)) throw new PayloadFormatError();
  let nonce;
  let ciphertext;
  let tag;
  try {
    nonce = decodeBase64Url(envelope.nonce, { exactLength: IV_BYTES, maxLength: IV_BYTES });
    ciphertext = decodeBase64Url(envelope.ciphertext, { maxLength: MAX_PLAINTEXT_BYTES });
    tag = decodeBase64Url(envelope.tag, { exactLength: TAG_BYTES, maxLength: TAG_BYTES });
    return { version: envelope.version, algorithm: envelope.algorithm, keyId: envelope.keyId, nonce, ciphertext, tag };
  } catch (error) {
    nonce?.fill(0);
    ciphertext?.fill(0);
    tag?.fill(0);
    throw error;
  }
}

function keyFromResolver(resolver, keyId) {
  const state = resolverState.get(resolver);
  if (!state || state.destroyed) throw new PayloadConfigurationError('key_resolver_unavailable');
  if (state.keys) {
    const key = state.keys.get(keyId);
    if (!key) throw new PayloadConfigurationError('key_id_unavailable');
    return Buffer.from(key);
  }
  if (!state.resolveKey) throw new PayloadConfigurationError('key_id_unavailable');
  let supplied;
  try {
    supplied = state.resolveKey(keyId);
    if (!supplied) throw new PayloadConfigurationError('key_id_unavailable');
    return validateKey(supplied);
  } catch (error) {
    if (error instanceof PayloadConfigurationError) throw error;
    throw new PayloadConfigurationError('key_id_unavailable');
  } finally {
    // Key-provider callbacks return a disposable Buffer copy. Wipe the callback
    // result after making the cryptor's own short-lived key copy.
    if (Buffer.isBuffer(supplied) || supplied instanceof Uint8Array) supplied.fill(0);
  }
}

function requireResolver(resolver) {
  if (!resolverState.has(resolver)) throw new PayloadConfigurationError('key_resolver_unavailable');
  return resolver;
}

export function createKeyResolver({ activeKeyId, keys } = {}) {
  validateKeyId(activeKeyId);
  let entries = null;
  if (keys instanceof Map) entries = [...keys.entries()];
  else if (isPlainRecord(keys)) {
    const descriptors = Object.getOwnPropertyDescriptors(keys);
    if (Reflect.ownKeys(keys).some((id) => typeof id !== 'string') || Object.values(descriptors).some((descriptor) => !Object.hasOwn(descriptor, 'value'))) {
      throw new PayloadConfigurationError('keyring_invalid');
    }
    entries = Object.keys(descriptors).map((id) => [id, descriptors[id].value]);
  }
  if (!entries?.length) throw new PayloadConfigurationError('keyring_empty');

  const keyMap = new Map();
  try {
    for (const [rawId, rawKey] of entries) {
      const keyId = validateKeyId(rawId);
      if (keyMap.has(keyId)) throw new PayloadConfigurationError('key_id_duplicate');
      keyMap.set(keyId, validateKey(rawKey));
    }
    if (!keyMap.has(activeKeyId)) throw new PayloadConfigurationError('active_key_missing');
  } catch (error) {
    for (const key of keyMap.values()) key.fill(0);
    if (error instanceof PayloadConfigurationError) throw error;
    throw new PayloadConfigurationError();
  }
  let resolver;
  resolver = Object.freeze({
    activeKeyId,
    keyIds: Object.freeze([...keyMap.keys()].sort()),
    // Keep this provider in the startup/infrastructure layer. Repositories
    // should receive only createPayloadCryptor's four seal/open closures.
    resolveKey(keyId) { return keyFromResolver(resolver, keyId); },
  });
  resolverState.set(resolver, { keys: keyMap, destroyed: false });
  return resolver;
}

/**
 * Create the deliberately narrow API passed to repositories. `resolveKey` is
 * an infrastructure callback that must return the 32-byte key for the exact
 * requested key ID (including retained IDs during rotation). Returned keys
 * are copied into a temporary buffer and that copy is zeroed after each use.
 */
export function createPayloadCryptor({ activeKeyId, resolveKey } = {}) {
  validateKeyId(activeKeyId);
  if (typeof resolveKey !== 'function') throw new PayloadConfigurationError('key_resolver_invalid');
  const resolver = Object.freeze({ activeKeyId });
  resolverState.set(resolver, { resolveKey, destroyed: false });
  return Object.freeze({
    sealJson(value, context) { return encryptJsonPayload(value, resolver, context); },
    openJson(envelope, context) { return decryptJsonPayload(envelope, resolver, context); },
    sealBytes(bytes, context) {
      if (!Buffer.isBuffer(bytes) && !(bytes instanceof Uint8Array)) throw new TypeError('Binary payload must be a Buffer or Uint8Array.');
      if (bytes.byteLength > MAX_BINARY_BYTES) throw new RangeError('Binary payload exceeds the size limit.');
      return encryptPayload(bytes, resolver, context);
    },
    openBytes(envelope, context) { return decryptPayloadInternal(envelope, resolver, context, MAX_BINARY_BYTES); },
  });
}

export function destroyKeyResolver(resolver) {
  const state = resolverState.get(resolver);
  if (!state || state.destroyed) return false;
  if (state.keys) {
    for (const key of state.keys.values()) key.fill(0);
    state.keys.clear();
  }
  state.destroyed = true;
  return true;
}

export function encryptPayload(plaintext, resolverInput, contextInput) {
  const resolver = requireResolver(resolverInput);
  const context = validateContext(contextInput);
  let bytes;
  if (typeof plaintext === 'string') bytes = Buffer.from(plaintext, 'utf8');
  else if (Buffer.isBuffer(plaintext) || plaintext instanceof Uint8Array) bytes = Buffer.from(plaintext);
  else throw new TypeError('Payload plaintext must be bytes or a UTF-8 string.');
  if (bytes.byteLength > MAX_PLAINTEXT_BYTES) {
    bytes.fill(0);
    throw new RangeError('Payload plaintext exceeds the size limit.');
  }
  const keyId = resolver.activeKeyId;
  let key;
  try {
    key = keyFromResolver(resolver, keyId);
    const nonce = randomBytes(IV_BYTES);
    const header = { version: ENVELOPE_VERSION, algorithm: ALGORITHM, keyId };
    const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES });
    cipher.setAAD(aadFor(header, context));
    const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
    return Object.freeze({
      ...header,
      nonce: encodeBase64Url(nonce),
      ciphertext: encodeBase64Url(ciphertext),
      tag: encodeBase64Url(cipher.getAuthTag()),
    });
  } finally {
    key?.fill(0);
    bytes.fill(0);
  }
}

function decryptPayloadInternal(envelopeInput, resolverInput, contextInput, maxBytes) {
  const resolver = requireResolver(resolverInput);
  const context = validateContext(contextInput);
  const envelope = typeof envelopeInput === 'string' ? parseEnvelope(envelopeInput) : envelopeInput;
  const fields = validateEnvelope(envelope);
  let key;
  try {
    if (fields.ciphertext.byteLength > maxBytes) throw new PayloadFormatError();
    key = keyFromResolver(resolver, fields.keyId);
    const decipher = createDecipheriv('aes-256-gcm', key, fields.nonce, { authTagLength: TAG_BYTES });
    decipher.setAAD(aadFor(envelope, context));
    decipher.setAuthTag(fields.tag);
    return Buffer.concat([decipher.update(fields.ciphertext), decipher.final()]);
  } catch {
    throw new PayloadOpenError();
  } finally {
    key?.fill(0);
    fields.nonce.fill(0);
    fields.tag.fill(0);
    fields.ciphertext.fill(0);
  }
}

export function decryptPayload(envelopeInput, resolverInput, contextInput) {
  return decryptPayloadInternal(envelopeInput, resolverInput, contextInput, MAX_PLAINTEXT_BYTES);
}

export function encryptJsonPayload(value, resolver, context) {
  let serialized;
  try { serialized = JSON.stringify(value); } catch { throw new TypeError('Payload must be JSON serializable.'); }
  if (typeof serialized !== 'string') throw new TypeError('Payload must be JSON serializable.');
  return encryptPayload(serialized, resolver, context);
}

export function decryptJsonPayload(envelope, resolver, context) {
  const plaintext = decryptPayload(envelope, resolver, context);
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plaintext));
  } catch {
    throw new PayloadOpenError();
  } finally {
    plaintext.fill(0);
  }
}

export function serializeEnvelope(envelope) {
  const validated = validateEnvelope(envelope);
  try {
    return JSON.stringify({
      version: ENVELOPE_VERSION,
      algorithm: ALGORITHM,
      keyId: envelope.keyId,
      nonce: encodeBase64Url(validated.nonce),
      ciphertext: encodeBase64Url(validated.ciphertext),
      tag: encodeBase64Url(validated.tag),
    });
  } finally {
    validated.nonce.fill(0);
    validated.ciphertext.fill(0);
    validated.tag.fill(0);
  }
}

export function parseEnvelope(serialized) {
  if (typeof serialized !== 'string' || serialized.length > MAX_PLAINTEXT_BYTES * 2) throw new PayloadFormatError();
  let value;
  try { value = JSON.parse(serialized); } catch { throw new PayloadFormatError(); }
  const validated = validateEnvelope(value);
  try {
    return Object.freeze({
      version: value.version,
      algorithm: value.algorithm,
      keyId: value.keyId,
      nonce: value.nonce,
      ciphertext: value.ciphertext,
      tag: value.tag,
    });
  } finally {
    validated.nonce.fill(0);
    validated.ciphertext.fill(0);
    validated.tag.fill(0);
  }
}

function currentUid() {
  if (typeof process.getuid !== 'function') throw new KeyFileError('posix_key_files_unsupported');
  return process.getuid();
}

function requireAbsolutePath(path) {
  if (typeof path !== 'string' || path.length === 0 || !isAbsolute(path)) throw new KeyFileError('key_path_must_be_absolute');
  return resolve(path);
}

function rejectSymlinkComponents(path) {
  const absolute = requireAbsolutePath(path);
  const root = parse(absolute).root;
  let cursor = root;
  for (const component of absolute.slice(root.length).split(sep).filter(Boolean)) {
    cursor = join(cursor, component);
    try {
      if (lstatSync(cursor).isSymbolicLink()) throw new KeyFileError('key_path_symlink_rejected');
    } catch (error) {
      if (error instanceof KeyFileError) throw error;
      if (error.code === 'ENOENT') return absolute;
      throw new KeyFileError('key_path_unavailable');
    }
  }
  return absolute;
}

function assertPrivateDirectory(path) {
  let stat;
  try { stat = lstatSync(path); } catch { throw new KeyFileError('key_directory_unavailable'); }
  if (stat.isSymbolicLink() || !stat.isDirectory() || stat.uid !== currentUid()) throw new KeyFileError('key_directory_unsafe');
  const checked = lstatSync(path);
  if ((checked.mode & 0o777) !== KEY_DIRECTORY_MODE) throw new KeyFileError('key_directory_mode_invalid');
}

function decodeKeyFile(serialized) {
  if (typeof serialized !== 'string' || Buffer.byteLength(serialized, 'utf8') > MAX_KEY_FILE_BYTES) throw new KeyFileError('key_file_invalid');
  let value;
  try { value = JSON.parse(serialized); } catch { throw new KeyFileError('key_file_invalid'); }
  if (!isPlainRecord(value) || Object.keys(value).sort().join(',') !== 'keyBase64,keyId,v' || value.v !== 1) throw new KeyFileError('key_file_invalid');
  if (typeof value.keyId !== 'string' || !KEY_ID.test(value.keyId) || typeof value.keyBase64 !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value.keyBase64)) {
    throw new KeyFileError('key_file_invalid');
  }
  const key = Buffer.from(value.keyBase64, 'base64url');
  if (key.byteLength !== KEY_BYTES || key.toString('base64url') !== value.keyBase64) {
    key.fill(0);
    throw new KeyFileError('key_file_invalid');
  }
  return { keyId: value.keyId, key };
}

export function createKeyFile(pathInput, { keyId } = {}) {
  const path = requireAbsolutePath(pathInput);
  validateKeyId(keyId);
  if (typeof fsConstants.O_NOFOLLOW !== 'number') throw new KeyFileError('nofollow_unavailable');
  const directory = dirname(path);
  rejectSymlinkComponents(directory);
  try { mkdirSync(directory, { recursive: true, mode: KEY_DIRECTORY_MODE }); } catch { throw new KeyFileError('key_directory_unavailable'); }
  rejectSymlinkComponents(directory);
  assertPrivateDirectory(directory);

  const key = randomBytes(KEY_BYTES);
  let descriptor;
  let createdStat;
  try {
    descriptor = openSync(path, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW, KEY_FILE_MODE);
    fchmodSync(descriptor, KEY_FILE_MODE);
    createdStat = fstatSync(descriptor);
    if (!createdStat.isFile() || createdStat.nlink !== 1 || createdStat.uid !== currentUid() || (createdStat.mode & 0o777) !== KEY_FILE_MODE) {
      throw new KeyFileError('key_file_mode_invalid');
    }
    const serialized = JSON.stringify({ v: 1, keyId, keyBase64: key.toString('base64url') });
    writeFileSync(descriptor, serialized, { encoding: 'utf8' });
    fsyncSync(descriptor);
    closeSync(descriptor);
    descriptor = undefined;
    const directoryDescriptor = openSync(directory, fsConstants.O_RDONLY);
    try { fsyncSync(directoryDescriptor); } finally { closeSync(directoryDescriptor); }
    return Object.freeze({ keyId, path });
  } catch (error) {
    if (descriptor !== undefined) {
      try { closeSync(descriptor); } catch {}
    }
    if (createdStat) {
      try {
        const current = lstatSync(path);
        if (!current.isSymbolicLink() && current.dev === createdStat.dev && current.ino === createdStat.ino) unlinkSync(path);
      } catch {}
    }
    if (error instanceof KeyFileError) throw error;
    throw new KeyFileError('key_file_create_failed');
  } finally {
    key.fill(0);
  }
}

export function loadKeyFile(pathInput) {
  const path = requireAbsolutePath(pathInput);
  if (typeof fsConstants.O_NOFOLLOW !== 'number') throw new KeyFileError('nofollow_unavailable');
  rejectSymlinkComponents(path);
  const directory = dirname(path);
  assertPrivateDirectory(directory);
  let descriptor;
  try {
    descriptor = openSync(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
    const opened = fstatSync(descriptor);
    if (!opened.isFile() || opened.nlink !== 1 || opened.uid !== currentUid() || (opened.mode & 0o777) !== KEY_FILE_MODE || opened.size > MAX_KEY_FILE_BYTES) {
      throw new KeyFileError('key_file_mode_invalid');
    }
    const onPath = lstatSync(path);
    if (onPath.isSymbolicLink() || onPath.dev !== opened.dev || onPath.ino !== opened.ino) throw new KeyFileError('key_file_replaced');
    const decoded = decodeKeyFile(readFileSync(descriptor, { encoding: 'utf8' }));
    return Object.freeze(decoded);
  } catch (error) {
    if (error instanceof KeyFileError) throw error;
    throw new KeyFileError('key_file_load_failed');
  } finally {
    if (descriptor !== undefined) {
      try { closeSync(descriptor); } catch {}
    }
  }
}

export function loadKeyResolver({ directory, activeKeyId, keyIds } = {}) {
  validateKeyId(activeKeyId);
  if (!Array.isArray(keyIds) || keyIds.length === 0 || keyIds.some((id) => typeof id !== 'string' || !KEY_ID.test(id)) || new Set(keyIds).size !== keyIds.length || !keyIds.includes(activeKeyId)) {
    throw new PayloadConfigurationError('key_ids_invalid');
  }
  if (typeof directory !== 'string' || !isAbsolute(directory)) throw new KeyFileError('key_directory_must_be_absolute');
  const keys = new Map();
  try {
    for (const keyId of keyIds) {
      const loaded = loadKeyFile(join(directory, `${keyId}.key.json`));
      if (loaded.keyId !== keyId) {
        loaded.key.fill(0);
        throw new KeyFileError('key_id_mismatch');
      }
      keys.set(loaded.keyId, loaded.key);
    }
    return createKeyResolver({ activeKeyId, keys });
  } finally {
    for (const key of keys.values()) key.fill(0);
  }
}
