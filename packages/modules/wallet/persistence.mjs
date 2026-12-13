import { applyVersionedCommand } from '../../platform/commands/index.mjs';
import {
  ConflictError,
  getScopedEntity,
  NotFoundError,
  registerEntity,
  resolvePrincipal,
} from '../../platform/authz/index.mjs';
import { isCatalogSourceIdForProduct, isPinnedPublicIdentifierCatalogUrl, PINNED_PUBLIC_CATALOG_VERSION } from './catalog-public-source-allowlist.mjs';

const PURPOSE = 'family-os.wallet.record.v1';
const RECORD_SCHEMA_VERSION = 1;
const MAX_RECORD_BYTES = 1_048_576;
const MAX_RECORD_DEPTH = 32;
const MAX_COLLECTION_ITEMS = 10_000;
const SAFE_REFERENCE = /^(?!.*(?:@|:\/\/|\?\?|\.\.|\\|\s))[A-Za-z0-9][A-Za-z0-9._:/-]{0,179}$/;
const PAGE_CURSOR_VERSION = 1;
const CLIENT_ACTION_ID = /^[A-Za-z0-9_-]{8,128}$/;
const OPAQUE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISSUER_OBSERVATION_REFERENCE = /^familyos:\/\/issuer-observation\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const INTERNAL_ACCOUNT_REFERENCE = /^(?:wallet-[A-Za-z0-9][A-Za-z0-9._:-]{0,127}|[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;
const SAFE_KEY_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const UTC_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const ENVELOPE_KEYS = ['algorithm', 'ciphertext', 'keyId', 'nonce', 'tag', 'version'];
const RECORD_TYPES = new Set([
  'account', 'account_party', 'application', 'bank_account', 'bank_bonus',
  'benefit', 'benefit_use', 'benefit_window', 'bonus_contract', 'bonus_posting',
  'bonus_stage', 'card_account', 'certificate', 'claim', 'closure_check',
  'deadline', 'eligibility_assessment', 'gift_balance_lot', 'gift_event',
  'gift_wallet', 'inquiry', 'ledger_entry', 'offer_enrollment', 'payment',
  'physical_card', 'promotion_claim', 'qualifying_activity', 'refund_link',
  'renewal_review', 'reservation', 'reward_account', 'reward_balance', 'reward_event',
  'reward_transfer', 'spend_allocation', 'statement', 'subscription',
  'transaction', 'transaction_revision', 'valuation',
]);
const RECORD_STATUSES = new Set(['active', 'archived', 'superseded']);
const SENSITIVE_KEY_PARTS = [
  'accesskey', 'accesstoken', 'accountidentifier', 'accountnumber',
  'accountno', 'bankaccount', 'banktoken', 'cardnumber', 'cardsecuritycode',
  'credential', 'iban', 'password', 'passwd', 'primaryaccountnumber',
  'refreshkey', 'refreshtoken', 'routingnumber', 'secret', 'securitycode',
  'sourceaccountid', 'sourceaccountnumber', 'token',
];

export class WalletRecordIntegrityError extends Error {
  constructor(code = 'wallet_record_integrity_failed') {
    super('The encrypted wallet record could not be verified.');
    this.name = 'WalletRecordIntegrityError';
    this.code = code;
    this.status = 500;
  }
}

function safeReference(value, name) {
  if (typeof value !== 'string' || !SAFE_REFERENCE.test(value)) throw new TypeError(`Invalid ${name}`);
  return value;
}

function validInstant(value) {
  return typeof value === 'string' && UTC_INSTANT.test(value) && Number.isFinite(Date.parse(value));
}

function assertExactKeys(value, allowed, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`Invalid ${name}`);
  const keys = Object.keys(value);
  if (keys.some((key) => !allowed.includes(key))) throw new TypeError(`Unexpected ${name} field`);
}

function hasSensitiveKey(key) {
  const normalized = key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const segments = normalized.split('_').filter(Boolean);
  const exact = new Set(['pan', 'cvv', 'cvc', 'password', 'passwd', 'credential', 'secret', 'token']);
  const compact = normalized.replaceAll('_', '');
  return segments.some((segment) => exact.has(segment)) || SENSITIVE_KEY_PARTS.some((part) => compact.includes(part));
}

function isInternalAccountReferenceKey(key) {
  const compact = key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9]/g, '');
  return compact === 'accountid' || compact === 'accountref';
}

function isIssuerAccountReferenceKey(key) {
  const compact = key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9]/g, '');
  return compact === 'issueraccountref';
}

function isMaskedIdentifierKey(key) {
  const compact = key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9]/g, '');
  return ['last4', 'lastfour', 'maskedlastfour'].includes(compact);
}

function isIdentifierKey(key) {
  const compact = key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9]/g, '');
  return compact === 'id' || /(?:id|number|identifier)$/.test(compact);
}

function luhnValid(digits) {
  let sum = 0;
  let doubleDigit = false;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let digit = Number(digits[index]);
    if (doubleDigit) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    doubleDigit = !doubleDigit;
  }
  return sum % 10 === 0;
}

function containsLongNumericIdentifier(value) {
  const withoutIsoDates = value.replace(/\b\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?\b/g, ' ');
  return (withoutIsoDates.match(/(?:\d[ -]?){8,34}/g) ?? []).some((candidate) => candidate.replace(/\D/g, '').length >= 8);
}

function isPinnedCatalogSourceUrl(value, root, path) {
  const topLevelCatalogUrl = root?.catalogSnapshotVersion === PINNED_PUBLIC_CATALOG_VERSION &&
    isPinnedPublicIdentifierCatalogUrl(root?.catalogProductId, value) &&
    (path[0] === 'catalogOfficialUrl' || path[0] === 'catalogSources');
  const benefitCatalogUrl = isCatalogSourceIdForProduct(root?.catalogHint?.productId, root?.catalogHint?.version) &&
    isPinnedPublicIdentifierCatalogUrl(root?.catalogHint?.productId, value) && path[0] === 'catalogHint' &&
    (path[1] === 'officialUrl' || path[1] === 'sourceUrls');
  return topLevelCatalogUrl || benefitCatalogUrl;
}

function issuerTermSnapshotUrls(db, data) {
  const productId = data?.catalogHint?.productId;
  const termSources = data?.catalogHint?.issuerTerms?.sources;
  const offerSources = data?.catalogHint?.issuerOffers?.sources;
  if (typeof productId !== 'string' || (!Array.isArray(termSources) && !Array.isArray(offerSources))) return new Set();
  const urls = new Set();
  for (const source of [...(Array.isArray(termSources) ? termSources : []), ...(Array.isArray(offerSources) ? offerSources : [])]) {
    const snapshotRef = source?.snapshotRef;
    if (!OPAQUE_UUID.test(snapshotRef ?? '')) continue;
    const row = db?.prepare(`SELECT source_url AS sourceUrl FROM issuer_benefit_term_snapshots
      WHERE snapshot_id = ? AND product_id = ?`).get(snapshotRef, productId);
    if (typeof row?.sourceUrl === 'string') urls.add(row.sourceUrl);
  }
  return urls;
}

function isIssuerTermSnapshotUrl(value, path, sourceUrls) {
  return path[0] === 'catalogHint' && (path[1] === 'issuerTerms' || path[1] === 'issuerOffers') && sourceUrls.has(value);
}

function isCurrencyCode(value) {
  return typeof value === 'string' && /^[A-Z]{3}$/.test(value);
}

function issuerMoneyMinor(value, key, path, root, parent, sourcedMoney) {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,15})$/.test(value) || BigInt(value) > BigInt(Number.MAX_SAFE_INTEGER)) return false;
  const termsIndex = path.lastIndexOf('terms');
  if (termsIndex < 2 || path[termsIndex - 1] !== 'issuerTerms' || path[termsIndex - 2] !== 'catalogHint') return false;
  const issuerTerms = root?.catalogHint?.issuerTerms;
  const terms = issuerTerms?.terms;
  const evidenceRefs = (fieldName) => new Set((Array.isArray(terms?.[fieldName]?.evidence) ? terms[fieldName].evidence : [])
    .map((item) => item?.snapshotRef).filter((snapshotRef) => OPAQUE_UUID.test(snapshotRef ?? '')));

  const remainder = path.slice(termsIndex + 1).filter(Boolean);
  const fieldName = ['amountSchedule', 'coverageLimits', 'deductibles'].find((field) => remainder.includes(field));
  if (fieldName && key === 'amountMinor' && isCurrencyCode(parent?.currency)) {
    return [...evidenceRefs(fieldName)].some((snapshotRef) => sourcedMoney.get(`${fieldName}:${snapshotRef}`)?.has(value));
  }

  if (remainder[0] === 'amountMinor' && ['value', 'candidates'].includes(remainder[1])) {
    const currency = terms.currency?.value;
    return isCurrencyCode(currency) && [...evidenceRefs('amountMinor')]
      .some((snapshotRef) => sourcedMoney.get(`amountMinor:${snapshotRef}`)?.has(value));
  }
  return false;
}

function issuerSourcedMoney(db, data) {
  const hint = data?.catalogHint;
  const issuerTerms = hint?.issuerTerms;
  const benefitId = hint?.benefitId;
  const productId = hint?.productId;
  if (typeof benefitId !== 'string' || typeof productId !== 'string' || !Array.isArray(issuerTerms?.sources)) return new Map();
  const sourced = new Map();
  for (const source of issuerTerms.sources) {
    const snapshotRef = source?.snapshotRef;
    if (!OPAQUE_UUID.test(snapshotRef ?? '')) continue;
    // A wallet payload cannot self-assert that a number is source evidence.
    // Confirm the immutable snapshot exists for this exact catalog product,
    // then allow only amounts in its matching benefit candidate.
    const row = db?.prepare(`SELECT structured_terms_json FROM issuer_benefit_term_snapshots
      WHERE snapshot_id = ? AND product_id = ?`).get(snapshotRef, productId);
    if (!row) continue;
    let snapshot;
    try { snapshot = JSON.parse(row.structured_terms_json); } catch { continue; }
    const candidate = Array.isArray(snapshot?.candidates)
      ? snapshot.candidates.find((item) => item?.benefitId === benefitId) : null;
    if (!candidate?.terms || typeof candidate.terms !== 'object') continue;
    for (const fieldName of ['amountMinor', 'amountSchedule', 'coverageLimits', 'deductibles']) {
      const field = candidate.terms[fieldName];
      const values = field && typeof field === 'object'
        ? (Array.isArray(field.candidates) ? field.candidates : field.value)
        : field;
      const components = Array.isArray(values) ? values : [values];
      const amounts = components.map((item) => typeof item === 'string' ? item : item?.amountMinor)
        .filter((item) => typeof item === 'string' && /^(?:0|[1-9]\d{0,15})$/.test(item) && BigInt(item) <= BigInt(Number.MAX_SAFE_INTEGER));
      if (amounts.length === 0) continue;
      const key = `${fieldName}:${snapshotRef}`;
      const valuesForSource = sourced.get(key) ?? new Set();
      for (const amount of amounts) valuesForSource.add(amount);
      sourced.set(key, valuesForSource);
    }
  }
  return sourced;
}

function assertNoSensitiveValue(value, key = '', state = { bytes: 0, seen: new WeakSet() }, depth = 0, path = [], root = value, parent = null, sourcedMoney = new Map(), issuerSourceUrls = new Set()) {
  if (depth > MAX_RECORD_DEPTH) throw new RangeError('Wallet record nesting is too deep');
  if (hasSensitiveKey(key)) throw new TypeError('Sensitive wallet fields are forbidden');
  const internalAccountReference = isInternalAccountReferenceKey(key);
  const issuerAccountReference = isIssuerAccountReferenceKey(key);
  const maskedIdentifier = isMaskedIdentifierKey(key);
  if (maskedIdentifier && value !== null && (typeof value !== 'string' || !/^\d{4}$/.test(value))) {
    throw new TypeError('Only a four-digit masked identifier may be stored');
  }
  if (typeof value === 'string') {
    if (issuerAccountReference) {
      if (!/^[a-f0-9]{64}$/.test(value)) throw new TypeError('Issuer account references must be opaque SHA-256 values');
      state.bytes += Buffer.byteLength(key, 'utf8') + Buffer.byteLength(value, 'utf8');
      if (state.bytes > MAX_RECORD_BYTES) throw new RangeError('Wallet record exceeds the storage limit');
      return;
    }
    if (internalAccountReference && (!SAFE_REFERENCE.test(value) || !INTERNAL_ACCOUNT_REFERENCE.test(value))) {
      throw new TypeError('Internal account references must be opaque references');
    }
    if (OPAQUE_UUID.test(value)) {
      state.bytes += Buffer.byteLength(key, 'utf8') + Buffer.byteLength(value, 'utf8');
      if (state.bytes > MAX_RECORD_BYTES) throw new RangeError('Wallet record exceeds the storage limit');
      return;
    }
    if (ISSUER_OBSERVATION_REFERENCE.test(value)) {
      state.bytes += Buffer.byteLength(key, 'utf8') + Buffer.byteLength(value, 'utf8');
      if (state.bytes > MAX_RECORD_BYTES) throw new RangeError('Wallet record exceeds the storage limit');
      return;
    }
    if (containsLongNumericIdentifier(value) && !issuerMoneyMinor(value, key, path, root, parent, sourcedMoney) &&
        !isPinnedCatalogSourceUrl(value, root, path) && !isIssuerTermSnapshotUrl(value, path, issuerSourceUrls)) {
      throw new TypeError('Full account identifiers are forbidden');
    }
    const cardCandidates = value.match(/(?:\d[ -]?){12,19}/g) ?? [];
    if (cardCandidates.some((candidate) => {
      const digits = candidate.replace(/\D/g, '');
      return digits.length >= 12 && digits.length <= 19 && luhnValid(digits);
    })) throw new TypeError('Payment card numbers are forbidden');
    state.bytes += Buffer.byteLength(key, 'utf8') + Buffer.byteLength(value, 'utf8');
    if (state.bytes > MAX_RECORD_BYTES) throw new RangeError('Wallet record exceeds the storage limit');
    return;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) throw new TypeError('Invalid numeric wallet field');
    if (issuerAccountReference) throw new TypeError('Issuer account references must be opaque SHA-256 values');
    if (internalAccountReference) throw new TypeError('Internal account references must be opaque strings');
    if (Number.isSafeInteger(value) && isIdentifierKey(key) && Math.abs(value) >= 10_000_000) {
      throw new TypeError('Full account identifiers are forbidden');
    }
    if (Number.isSafeInteger(value) && Math.abs(value) >= 1_000_000_000_000) {
      const digits = String(Math.abs(value));
      if (digits.length >= 12 && digits.length <= 19 && luhnValid(digits)) throw new TypeError('Payment card numbers are forbidden');
    }
    return;
  }
  if (value === null || typeof value === 'boolean') return;
  if (Array.isArray(value)) {
    if (value.length > MAX_COLLECTION_ITEMS) throw new RangeError('Wallet collection is too large');
    if (state.seen.has(value)) throw new TypeError('Wallet records must not contain cycles');
    state.seen.add(value);
    for (const child of value) assertNoSensitiveValue(child, '', state, depth + 1, [...path, ''], root, value, sourcedMoney, issuerSourceUrls);
    state.seen.delete(value);
    return;
  }
  if (!value || typeof value !== 'object') throw new TypeError('Wallet records must contain JSON values');
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
    throw new TypeError('Wallet records must contain plain JSON objects');
  }
  if (state.seen.has(value)) throw new TypeError('Wallet records must not contain cycles');
  state.seen.add(value);
  const ownKeys = Reflect.ownKeys(value);
  if (ownKeys.some((childKey) => typeof childKey !== 'string')) throw new TypeError('Wallet records must not contain symbol fields');
  const entries = Object.entries(Object.getOwnPropertyDescriptors(value));
  if (entries.length > MAX_COLLECTION_ITEMS) throw new RangeError('Wallet object is too large');
  for (const [childKey, descriptor] of entries) {
    if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) throw new TypeError('Wallet records must contain plain JSON values');
    assertNoSensitiveValue(descriptor.value, childKey, state, depth + 1, [...path, childKey], root, value, sourcedMoney, issuerSourceUrls);
  }
  state.seen.delete(value);
}

function validateRecord({ recordType, schemaVersion = RECORD_SCHEMA_VERSION, status = 'active', data }, binding = null) {
  if (!RECORD_TYPES.has(recordType)) throw new TypeError('Unsupported wallet record type');
  if (schemaVersion !== RECORD_SCHEMA_VERSION) throw new TypeError('Unsupported wallet record schema version');
  if (!RECORD_STATUSES.has(status)) throw new TypeError('Unsupported wallet record status');
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('Wallet record data must be an object');
  const sourcedMoney = issuerSourcedMoney(binding?.db, data);
  const issuerSourceUrls = issuerTermSnapshotUrls(binding?.db, data);
  assertNoSensitiveValue(data, '', { bytes: 0, seen: new WeakSet() }, 0, [], data, null, sourcedMoney, issuerSourceUrls);
  let serialized;
  try { serialized = JSON.stringify(data); } catch { throw new TypeError('Wallet record data must be JSON serializable'); }
  if (typeof serialized !== 'string' || Buffer.byteLength(serialized, 'utf8') > MAX_RECORD_BYTES) {
    throw new RangeError('Wallet record exceeds the storage limit');
  }
  const normalizedData = JSON.parse(serialized);
  for (const [field, boundValue] of Object.entries({
    householdId: binding?.householdId,
    ownerId: binding?.ownerId,
    recordRef: binding?.recordRef,
  })) {
    if (boundValue === undefined) continue;
    for (const key of [field, field.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)]) {
      if (Object.hasOwn(normalizedData, key) && normalizedData[key] !== boundValue) throw new TypeError(`Wallet record ${field} does not match its authenticated scope`);
    }
  }
  return { recordType, schemaVersion, status, data: normalizedData };
}

function validateEnvelope(envelope) {
  assertExactKeys(envelope, ENVELOPE_KEYS, 'encrypted envelope');
  if (Object.getPrototypeOf(envelope) !== Object.prototype && Object.getPrototypeOf(envelope) !== null) {
    throw new TypeError('Invalid encrypted envelope');
  }
  const keys = Object.keys(envelope).sort();
  if (JSON.stringify(keys) !== JSON.stringify([...ENVELOPE_KEYS].sort())) throw new TypeError('Invalid encrypted envelope');
  if (envelope.version !== 1 || envelope.algorithm !== 'A256GCM' || typeof envelope.keyId !== 'string' || !SAFE_KEY_ID.test(envelope.keyId)) {
    throw new TypeError('Invalid encrypted envelope');
  }
  const b64url = (value, expectedLength = null) => typeof value === 'string' && BASE64URL.test(value) &&
    Buffer.from(value, 'base64url').toString('base64url') === value && (expectedLength === null || value.length === expectedLength);
  if (!b64url(envelope.nonce, 16) || !b64url(envelope.tag, 22) || !b64url(envelope.ciphertext) || envelope.ciphertext.length > 1_400_000) {
    throw new TypeError('Invalid encrypted envelope');
  }
  return {
    version: 1,
    algorithm: 'A256GCM',
    keyId: envelope.keyId,
    nonce: envelope.nonce,
    ciphertext: envelope.ciphertext,
    tag: envelope.tag,
  };
}

function cryptoContext({ householdId, ownerId, recordRef, schemaVersion }) {
  return Object.freeze({ purpose: PURPOSE, householdId, ownerId, recordRef, schemaVersion });
}

function safeCryptoCall(call, code) {
  try { return call(); } catch { throw new WalletRecordIntegrityError(code); }
}

function assertWalletEntity(entity, recordRef) {
  if (!entity || entity.module_id !== 'wallet' || entity.entity_type !== 'wallet_record' || entity.entity_ref !== recordRef) {
    throw new NotFoundError();
  }
}

function loadStoredRecord(db, { householdId, ownerId, recordRef }) {
  const row = db.prepare(`
    SELECT r.record_ref, r.household_id, r.owner_id, r.record_type, r.schema_version,
           r.status, r.revision, v.encrypted_payload_json, r.created_at, r.updated_at
    FROM wallet_records r
    JOIN wallet_record_revisions v
      ON v.household_id = r.household_id AND v.owner_id = r.owner_id
      AND v.record_ref = r.record_ref AND v.revision = r.revision
      AND v.record_type = r.record_type AND v.schema_version = r.schema_version
      AND v.status = r.status
    WHERE r.household_id = ? AND r.owner_id = ? AND r.record_ref = ?
  `).get(householdId, ownerId, recordRef);
  if (!row) throw new WalletRecordIntegrityError('wallet_record_payload_missing');
  return row;
}

function rowContext(row) {
  return cryptoContext({
    householdId: row.household_id,
    ownerId: row.owner_id,
    recordRef: row.record_ref,
    schemaVersion: row.schema_version,
  });
}

function restoreReplayVersion(db, result, expectedEventType, recordRef) {
  if (!result?.replayed) return result;
  const event = db.prepare('SELECT event_type, payload_json FROM event_outbox WHERE event_id = ?').get(result.eventId);
  if (event?.event_type !== expectedEventType) {
    const current = db.prepare('SELECT version FROM entity_registry WHERE entity_ref = ?').get(recordRef)?.version ?? 1;
    throw new ConflictError(current);
  }
  let version;
  try { version = JSON.parse(event?.payload_json ?? 'null')?.version; } catch { version = null; }
  if (!Number.isSafeInteger(version) || version < 1) throw new WalletRecordIntegrityError('wallet_command_receipt_version_missing');
  if (Number.isInteger(result.version) && result.version !== version) throw new WalletRecordIntegrityError('wallet_command_receipt_version_mismatch');
  return { ...result, version };
}

function decryptRow(openJson, row, db) {
  let envelope;
  try { envelope = validateEnvelope(JSON.parse(row.encrypted_payload_json)); }
  catch { throw new WalletRecordIntegrityError('wallet_record_envelope_invalid'); }
  const opened = safeCryptoCall(() => openJson(envelope, rowContext(row)), 'wallet_record_context_or_authentication_failed');
  try {
    const validated = validateRecord({ recordType: row.record_type, schemaVersion: row.schema_version, status: row.status, data: opened }, {
      householdId: row.household_id,
      ownerId: row.owner_id,
      recordRef: row.record_ref,
      db,
    });
    return validated.data;
  } catch {
    throw new WalletRecordIntegrityError('wallet_record_plaintext_invalid');
  }
}

function createOrReplay(db, principal, {
  recordRef,
  recordType,
  schemaVersion,
  status,
  data,
  clientActionId,
  now,
}, sealJson) {
  const transaction = db.transaction(() => {
    const existing = db.prepare(`
      SELECT e.entity_ref, e.household_id, e.owner_id, e.module_id, e.entity_type
      FROM entity_registry e WHERE e.entity_ref = ?
    `).get(recordRef);
    if (existing) {
      if (existing.household_id !== principal.householdId || existing.owner_id !== principal.userId || existing.module_id !== 'wallet' || existing.entity_type !== 'wallet_record') {
        throw new NotFoundError();
      }
      const stored = db.prepare('SELECT record_type, schema_version, status FROM wallet_records WHERE household_id = ? AND owner_id = ? AND record_ref = ?')
        .get(principal.householdId, principal.userId, recordRef);
      if (!stored) throw new NotFoundError();
      return applyVersionedCommand(db, principal, {
        entityRef: recordRef,
        expectedVersion: 1,
        clientActionId,
        actionType: 'wallet.record_created',
        eventType: 'wallet.record_created',
        eventVersion: 1,
        eventPayload: {
          record_ref: recordRef,
          record_kind: stored.record_type,
          record_schema_version: stored.schema_version,
          record_status: stored.status,
        },
        now,
      }, () => { throw new ConflictError(1); });
    }
    registerEntity(db, principal, {
      entityRef: recordRef,
      moduleId: 'wallet',
      entityType: 'wallet_record',
      status: 'active',
      now,
    });
    return applyVersionedCommand(db, principal, {
      entityRef: recordRef,
      expectedVersion: 1,
      clientActionId,
      actionType: 'wallet.record_created',
      eventType: 'wallet.record_created',
      eventVersion: 1,
      eventPayload: {
        record_ref: recordRef,
        record_kind: recordType,
        record_schema_version: schemaVersion,
        record_status: status,
      },
      now,
    }, ({ db: tx, entity }) => {
      assertWalletEntity(entity, recordRef);
      const envelope = validateEnvelope(safeCryptoCall(() => sealJson(data, cryptoContext({
        householdId: entity.household_id,
        ownerId: entity.owner_id,
        recordRef,
        schemaVersion,
      })), 'wallet_record_encryption_failed'));
      tx.prepare(`
        INSERT INTO wallet_records
          (record_ref, household_id, owner_id, record_type, schema_version, status, revision, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
      `).run(recordRef, entity.household_id, entity.owner_id, recordType, schemaVersion, status, now, now);
      tx.prepare(`
        INSERT INTO wallet_record_revisions
          (record_ref, household_id, owner_id, revision, record_type, schema_version, status, encrypted_payload_json, created_at)
        VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?)
      `).run(recordRef, entity.household_id, entity.owner_id, recordType, schemaVersion, status, JSON.stringify(envelope), now);
      return { result: { recordRef, recordType, schemaVersion, status } };
    });
  });
  return restoreReplayVersion(db, transaction.immediate(), 'wallet.record_created', recordRef);
}

/**
 * Construct a wallet repository with the platform's JSON cryptor closures.
 * The repository never receives or stores raw key material.
 */
export function createWalletRepository(db, { sealJson, openJson } = {}) {
  if (!db || typeof db.prepare !== 'function' || typeof db.transaction !== 'function') throw new TypeError('A platform database is required');
  if (typeof sealJson !== 'function' || typeof openJson !== 'function') throw new TypeError('Platform sealJson and openJson closures are required');

  function createWalletRecord(principalInput, input) {
    assertExactKeys(input, ['recordRef', 'recordType', 'schemaVersion', 'status', 'data', 'clientActionId', 'now'], 'create command');
    const principal = resolvePrincipal(db, principalInput);
    const recordRef = safeReference(input.recordRef, 'record reference');
    const clientActionId = safeReference(input.clientActionId, 'client action reference');
    if (!CLIENT_ACTION_ID.test(clientActionId)) throw new TypeError('Invalid client action ID');
    const now = input.now ?? new Date().toISOString();
    if (!validInstant(now)) throw new TypeError('Invalid command timestamp');
    const record = validateRecord(input, { householdId: principal.householdId, ownerId: principal.userId, recordRef, db });
    return createOrReplay(db, principal, { ...record, recordRef, clientActionId, now }, sealJson);
  }

  function readWalletRecord(principalInput, recordRefInput, { access = 'full' } = {}) {
    const principal = resolvePrincipal(db, principalInput);
    const recordRef = safeReference(recordRefInput, 'record reference');
    if (!['full', 'summary'].includes(access)) throw new TypeError('Unsupported wallet record access level');
    const scoped = getScopedEntity(db, principal, recordRef, { access });
    if (scoped.access === 'summary') {
      if (scoped.moduleId !== 'wallet' || scoped.entityType !== 'wallet_record') throw new NotFoundError();
      return { access: 'summary', recordRef, version: scoped.version, summary: scoped.summary };
    }
    assertWalletEntity(scoped.entity, recordRef);
    const row = loadStoredRecord(db, {
      householdId: scoped.entity.household_id,
      ownerId: scoped.entity.owner_id,
      recordRef,
    });
    const data = decryptRow(openJson, row, db);
    return {
      access: 'full',
      recordRef,
      recordType: row.record_type,
      schemaVersion: row.schema_version,
      status: row.status,
      version: scoped.entity.version,
      data,
    };
  }

  function listWalletRecords(principalInput, { recordType = null, limit = 250 } = {}) {
    const principal = resolvePrincipal(db, principalInput);
    if (recordType !== null && !RECORD_TYPES.has(recordType)) throw new TypeError('Unsupported wallet record type');
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new RangeError('Wallet record page limit must be between 1 and 1000');
    const rows = recordType === null
      ? db.prepare(`SELECT record_ref FROM wallet_records WHERE household_id = ? AND owner_id = ? ORDER BY updated_at DESC, record_ref DESC LIMIT ?`).all(principal.householdId, principal.userId, limit)
      : db.prepare(`SELECT record_ref FROM wallet_records WHERE household_id = ? AND owner_id = ? AND record_type = ? ORDER BY updated_at DESC, record_ref DESC LIMIT ?`).all(principal.householdId, principal.userId, recordType, limit);
    return rows.map(({ record_ref }) => readWalletRecord(principal, record_ref));
  }

  function listWalletRecordsPage(principalInput, { recordType = null, limit = 100, cursor = null } = {}) {
    const principal = resolvePrincipal(db, principalInput);
    if (recordType !== null && !RECORD_TYPES.has(recordType)) throw new TypeError('Unsupported wallet record type');
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new RangeError('Wallet record page limit must be between 1 and 200');
    let boundary = null;
    if (cursor !== null) {
      if (typeof cursor !== 'string' || cursor.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(cursor)) throw new TypeError('Invalid wallet page cursor');
      try {
        const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
        if (!value || value.v !== PAGE_CURSOR_VERSION || !validInstant(value.createdAt) ||
            !safeReference(value.recordRef, 'record reference')) throw new Error('invalid');
        boundary = { createdAt: value.createdAt, recordRef: value.recordRef };
      } catch {
        throw new TypeError('Invalid wallet page cursor');
      }
    }

    const params = [principal.householdId, principal.userId];
    let filter = '';
    if (recordType !== null) { filter += ' AND record_type = ?'; params.push(recordType); }
    if (boundary) {
      filter += ' AND (created_at < ? OR (created_at = ? AND record_ref < ?))';
      params.push(boundary.createdAt, boundary.createdAt, boundary.recordRef);
    }
    params.push(limit + 1);
    const rows = db.prepare(`SELECT record_ref, created_at FROM wallet_records
      WHERE household_id = ? AND owner_id = ?${filter}
      ORDER BY created_at DESC, record_ref DESC LIMIT ?`).all(...params);
    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const records = pageRows.map(({ record_ref }) => readWalletRecord(principal, record_ref));
    const last = pageRows.at(-1);
    const nextCursor = hasMore && last ? Buffer.from(JSON.stringify({
      v: PAGE_CURSOR_VERSION,
      createdAt: last.created_at,
      recordRef: last.record_ref,
    })).toString('base64url') : null;
    return { records, nextCursor };
  }

  function updateWalletRecord(principalInput, recordRefInput, input) {
    assertExactKeys(input, ['expectedVersion', 'clientActionId', 'data', 'status', 'now'], 'update command');
    const principal = resolvePrincipal(db, principalInput);
    const recordRef = safeReference(recordRefInput, 'record reference');
    const clientActionId = safeReference(input.clientActionId, 'client action reference');
    if (!CLIENT_ACTION_ID.test(clientActionId)) throw new TypeError('Invalid client action ID');
    const now = input.now ?? new Date().toISOString();
    if (!validInstant(now)) throw new TypeError('Invalid command timestamp');
    if (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 1) throw new TypeError('Expected wallet record version is required');
    const entity = getScopedEntity(db, principal, recordRef, { access: 'full' });
    assertWalletEntity(entity.entity, recordRef);
    const current = loadStoredRecord(db, {
      householdId: entity.entity.household_id,
      ownerId: entity.entity.owner_id,
      recordRef,
    });
    const record = validateRecord({
      recordType: current.record_type,
      schemaVersion: current.schema_version,
      status: input.status ?? current.status,
      data: input.data,
    }, { householdId: entity.entity.household_id, ownerId: entity.entity.owner_id, recordRef, db });
    const result = applyVersionedCommand(db, principal, {
      entityRef: recordRef,
      expectedVersion: input.expectedVersion,
      clientActionId,
      actionType: 'wallet.record_updated',
      eventType: 'wallet.record_updated',
      eventVersion: 1,
      eventPayload: {
        record_ref: recordRef,
        record_kind: record.recordType,
        record_schema_version: record.schemaVersion,
        record_status: record.status,
      },
      now,
    }, ({ db: tx, entity: currentEntity }) => {
      assertWalletEntity(currentEntity, recordRef);
      const row = loadStoredRecord(tx, {
        householdId: currentEntity.household_id,
        ownerId: currentEntity.owner_id,
        recordRef,
      });
      if (row.record_type !== record.recordType || row.schema_version !== record.schemaVersion) throw new WalletRecordIntegrityError();
      decryptRow(openJson, row, tx);
      const envelope = validateEnvelope(safeCryptoCall(() => sealJson(record.data, rowContext(row)), 'wallet_record_encryption_failed'));
      const nextRevision = row.revision + 1;
      tx.prepare(`
        INSERT INTO wallet_record_revisions
          (record_ref, household_id, owner_id, revision, record_type, schema_version, status, encrypted_payload_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(recordRef, currentEntity.household_id, currentEntity.owner_id, nextRevision, record.recordType, record.schemaVersion, record.status, JSON.stringify(envelope), now);
      const updated = tx.prepare(`
        UPDATE wallet_records SET status = ?, revision = ?, updated_at = ?
        WHERE record_ref = ? AND household_id = ? AND owner_id = ? AND schema_version = ? AND revision = ?
      `).run(record.status, nextRevision, now, recordRef, currentEntity.household_id, currentEntity.owner_id, record.schemaVersion, row.revision);
      if (updated.changes !== 1) throw new WalletRecordIntegrityError('wallet_record_update_failed');
      return { result: { recordRef, recordType: record.recordType, schemaVersion: record.schemaVersion, status: record.status } };
    });
    return restoreReplayVersion(db, result, 'wallet.record_updated', recordRef);
  }

  return Object.freeze({ createWalletRecord, readWalletRecord, listWalletRecords, listWalletRecordsPage, updateWalletRecord });
}

