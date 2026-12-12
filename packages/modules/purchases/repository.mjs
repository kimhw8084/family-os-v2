import { createHash, randomUUID } from 'node:crypto';
import {
  ConflictError,
  grantRecordAccess,
  getScopedEntity,
  NotFoundError,
  registerEntity,
  requireEntityWrite,
  revokeRecordGrant,
  resolvePrincipal,
} from '../../platform/authz/index.mjs';
import { applyVersionedCommand } from '../../platform/commands/index.mjs';
import { createActionInTransaction, transitionAction } from '../../platform/actions/index.mjs';
import { insertOutboxEvent } from '../../platform/events/index.mjs';
import { addCalendarDays, internalActionDate, isDateOnly } from './deadlines.ts';
import { confirmRefundAllocation, proposeRefundMatches, reconcileRefunds } from './refunds.ts';
import { planReturnTrip } from './trips.ts';
import { matchLifecycleItemReference, reconcileCoverage } from './ingestion.ts';
import { summarizeOrderPaymentReconciliation, validatePurchasePaymentAllocation, validateWalletPurchasePayment } from './payment-allocations.ts';
import { exactCandidateMatchKey, exactPurchasePaymentMatchKey, exactPurchasePaymentMatches, suggestExactPurchasePayment } from './payment-suggestion.mjs';
import { listWalletPurchasePaymentCandidates, walletPaymentCandidateFingerprint } from '../wallet/payment-candidates.mjs';

const SCHEMA_VERSION = 1;
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const MAX_IMPORT_JSON_BYTES = 256 * 1024 * 1024;
const MAX_IMPORT_ORDERS = 10_000;
const MAX_IMPORT_ITEMS = 50_000;
const MAX_ENVELOPE_JSON_BYTES = 4 * 1024 * 1024;
const SECRET_OR_RAW_KEY = /password|passwd|secret|token|cookie|credential|authorization|raw.?file|raw.?payload|file.?bytes|attachment.?bytes|image.?(?:bytes|data)|photo.?(?:bytes|data)|email.?body|html.?body|qr|label.?data|card.?number|account.?number|routing.?number|cvv|cvc|security.?code|one.?time.?password|otp/i;
const KEY_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256 = /^[a-f0-9]{64}$/;
const AMAZON_ORDER_REFERENCE = /^\d{3}-\d{7}-\d{7}$/;
const AUTOMATIC_MAIL_ORDER_SOURCES = new Map([
  ['gmail_amazon_order_confirmation_v1', {
    parserId: 'amazon-gmail-review', trust: 'owner_authorized_gmail_message_unverified',
  }],
  ['outlook_microsoft_graph_order_confirmation_v1', {
    parserId: 'amazon-outlook-review', trust: 'owner_authorized_microsoft_graph_message_unverified',
  }],
]);
const ACTIVE_MAPPED_AMAZON_ORDER_SOURCE = (artifactAlias) => `EXISTS (
  SELECT 1 FROM purchase_amazon_source_mappings account_mapping
  JOIN source_accounts mapped_account ON mapped_account.source_account_id = account_mapping.source_account_id
  JOIN source_connectors mapped_connector ON mapped_connector.connector_id = mapped_account.connector_id
  JOIN entity_registry connector_entity ON connector_entity.entity_ref = mapped_connector.entity_ref
  JOIN entity_registry account_entity ON account_entity.entity_ref = mapped_account.entity_ref
  JOIN entity_registry mapping_entity ON mapping_entity.entity_ref = account_mapping.mapping_ref
  WHERE account_mapping.source_account_id = ${artifactAlias}.source_account_id
    AND account_mapping.household_id = ? AND account_mapping.owner_id = ? AND account_mapping.state = 'active'
    AND account_mapping.account_key = lower(trim(?))
    AND mapped_account.enabled = 1 AND mapped_connector.status NOT IN ('revoked', 'blocked')
    AND connector_entity.household_id = ? AND connector_entity.owner_id = ?
    AND connector_entity.share_scope = 'private' AND connector_entity.deleted_at IS NULL
    AND account_entity.household_id = ? AND account_entity.owner_id = ?
    AND account_entity.share_scope = 'private' AND account_entity.deleted_at IS NULL
    AND mapping_entity.household_id = ? AND mapping_entity.owner_id = ?
    AND mapping_entity.share_scope = 'private' AND mapping_entity.deleted_at IS NULL
    AND EXISTS (SELECT 1 FROM consents source_consent WHERE source_consent.resource_ref = mapped_connector.entity_ref
      AND source_consent.household_id = ? AND source_consent.user_id = ?
      AND source_consent.consent_type = 'source_connector' AND source_consent.revoked_at IS NULL)
    AND (
      (account_mapping.provider = 'google-gmail' AND EXISTS (
        SELECT 1 FROM gmail_connector_credentials credential
        WHERE credential.source_account_id = mapped_account.source_account_id
          AND credential.connector_id = mapped_connector.connector_id AND credential.status = 'connected'
          AND EXISTS (SELECT 1 FROM gmail_disclosure_consents disclosure
            WHERE disclosure.connector_id = credential.connector_id AND disclosure.household_id = ?
              AND disclosure.owner_id = ? AND disclosure.disclosure_version = 'gmail-readonly-data-use-v6'
              AND disclosure.automatic_event_observations = 1
              AND disclosure.disclosure_consent_id = (SELECT latest.disclosure_consent_id
                FROM gmail_disclosure_consents latest WHERE latest.connector_id = disclosure.connector_id
                  AND latest.household_id = disclosure.household_id AND latest.owner_id = disclosure.owner_id
                ORDER BY latest.accepted_at DESC, latest.disclosure_consent_id DESC LIMIT 1))))
      OR (account_mapping.provider = 'microsoft-graph-outlook' AND EXISTS (
        SELECT 1 FROM outlook_connector_credentials credential
        WHERE credential.source_account_id = mapped_account.source_account_id
          AND credential.connector_id = mapped_connector.connector_id AND credential.status = 'connected'
          AND EXISTS (SELECT 1 FROM outlook_disclosure_consents disclosure
            WHERE disclosure.connector_id = credential.connector_id AND disclosure.household_id = ?
              AND disclosure.owner_id = ? AND disclosure.disclosure_version = 'microsoft-graph-mail-read-v2'
              AND disclosure.automatic_event_observations = 1
              AND disclosure.disclosure_consent_id = (SELECT latest.disclosure_consent_id
                FROM outlook_disclosure_consents latest WHERE latest.connector_id = disclosure.connector_id
                  AND latest.household_id = disclosure.household_id AND latest.owner_id = disclosure.owner_id
                ORDER BY latest.accepted_at DESC, latest.disclosure_consent_id DESC LIMIT 1))))
    )
)`;
function mappedAmazonOrderSourceParams(principal, accountLabel) {
  const householdId = principal.householdId;
  const userId = principal.userId;
  return [householdId, userId, accountLabel,
    householdId, userId, householdId, userId, householdId, userId,
    householdId, userId, householdId, userId, householdId, userId];
}
const SAFE_CLIENT_ACTION = /^[A-Za-z0-9_-]{8,128}$/;
const UNIT_STATES = new Set(['undecided', 'keep', 'return', 'exchange']);
const PURCHASE_DEADLINE_KINDS = new Set(['request_by', 'ship_by', 'drop_off_by', 'receive_by', 'pickup_at', 'refund_follow_up']);
const PURCHASE_DEADLINE_BASES = new Set(['purchase', 'delivery', 'authorization', 'merchant_commitment', 'other']);
const RETURN_DECISION_BUFFER_DAYS = 3;
const RETURN_DECISION_ACTION_DATE_KIND = 'return_decision_action_on';
const UTC_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const RETURN_METHOD_KINDS = new Set(['drop_off', 'pickup', 'store_counter', 'mail', 'other']);
const RETURN_CASE_STATES = new Set(['owner_reported', 'cancelled', 'expired', 'superseded']);
const PACKAGE_STATES = new Set(['unprepared', 'packed', 'loaded', 'handed_over_asserted', 'receipt_attached', 'exception', 'lost', 'damaged', 'returned_to_sender', 'superseded']);
const REFUND_TENDER_KINDS = new Set(['cash_card', 'cash', 'store_credit', 'gift_balance', 'promotional_balance', 'other_non_cash', 'unknown']);
const REFUND_OBSERVATION_KINDS = new Set(['merchant_issued', 'pending_financial', 'financial_posted', 'reversed', 'disputed']);
const REFUND_MATCH_BASES = new Set(['exact_source_reference', 'merchant_return_id', 'owner_confirmed']);
const SAFE_PRIVATE_REFERENCE = /^(?!.*(?:@|:\/\/|\?\?|\.\.|\\|\s))[A-Za-z0-9][A-Za-z0-9._:/-]{0,179}$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
class ConcurrentAmazonOrderIdentity extends Error {}
const PACKAGE_TRANSITIONS = Object.freeze({
  unprepared: new Set(['packed', 'exception']),
  packed: new Set(['loaded', 'exception']),
  loaded: new Set(['handed_over_asserted', 'exception']),
  handed_over_asserted: new Set(['receipt_attached', 'exception', 'lost', 'damaged', 'returned_to_sender']),
  receipt_attached: new Set(['exception', 'lost', 'damaged', 'returned_to_sender']),
  exception: new Set(['packed', 'loaded', 'handed_over_asserted', 'receipt_attached', 'lost', 'damaged', 'returned_to_sender']),
  lost: new Set(['exception']),
  damaged: new Set(['exception']),
  returned_to_sender: new Set(['exception', 'packed', 'loaded']),
});

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

function checkSafePayload(value, path = 'payload', seen = new WeakSet()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError(`${path} must contain finite numbers`);
    return;
  }
  if (!value || typeof value !== 'object') throw new TypeError(`${path} is not JSON data`);
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null && !Array.isArray(value)) {
    throw new TypeError(`${path} must use plain JSON objects`);
  }
  if (seen.has(value)) throw new TypeError(`${path} contains a circular reference`);
  seen.add(value);
  if (Array.isArray(value)) {
    try { for (const [index, child] of value.entries()) checkSafePayload(child, `${path}[${index}]`, seen); }
    finally { seen.delete(value); }
    return;
  }
  try {
    for (const [key, child] of Object.entries(value)) {
      const normalizedKey = key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
      if (SECRET_OR_RAW_KEY.test(key) || /(?:^|_)(?:pan|cvv|cvc|otp|iban|sort_code)(?:_|$)/.test(normalizedKey)) {
        throw new TypeError(`${path} contains a credential, financial account identifier, raw file, QR, or label field`);
      }
      checkSafePayload(child, `${path}.${key}`, seen);
    }
  } finally { seen.delete(value); }
}

function jsonBytes(value) {
  checkSafePayload(value);
  const encoded = new TextEncoder().encode(canonicalJson(value));
  if (encoded.byteLength > MAX_JSON_BYTES) throw new RangeError('Normalized purchase payload exceeds 2 MiB');
  return encoded;
}

function payloadByteLength(value) {
  const bytes = jsonBytes(value);
  const length = bytes.byteLength;
  bytes.fill(0);
  return length;
}

function validateUnknownStaleProvenance(value, path = 'payload', counts = { unknown: 0, stale: 0 }) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => validateUnknownStaleProvenance(item, `${path}[${index}]`, counts));
    return counts;
  }
  if (!value || typeof value !== 'object') return counts;
  if (Object.hasOwn(value, 'value') && ['unknown', 'stale'].includes(value.status)) {
    const provenance = value.provenance;
    if (typeof value.reason !== 'string' || !value.reason.trim() || !provenance ||
        typeof provenance.sourceId !== 'string' || !provenance.sourceId.trim() ||
        typeof provenance.evidenceId !== 'string' || !provenance.evidenceId.trim() ||
        typeof provenance.capturedAt !== 'string' || !UTC_INSTANT.test(provenance.capturedAt) || !Number.isFinite(Date.parse(provenance.capturedAt))) {
      throw new TypeError(`${path} must preserve a reason and source/evidence/captured-at provenance when unknown or stale`);
    }
    counts[value.status] += 1;
  }
  for (const [key, child] of Object.entries(value)) validateUnknownStaleProvenance(child, `${path}.${key}`, counts);
  return counts;
}

export function qualifiesForAutomaticAmazonOrderObservation({ automaticSourceKind, normalizedObservations, orders, sourceArtifactId, sourceSha256 }) {
  const sourcePolicy = AUTOMATIC_MAIL_ORDER_SOURCES.get(automaticSourceKind);
  if (!sourcePolicy ||
      normalizedObservations?.parserId !== sourcePolicy.parserId || normalizedObservations?.parserVersion !== '1.2.6' ||
      normalizedObservations?.classification !== 'amazon_order_confirmation_candidate' ||
      normalizedObservations?.source?.trust !== sourcePolicy.trust ||
      normalizedObservations?.coverage?.status !== 'unknown' || !Array.isArray(orders) || orders.length !== 1) return false;

  const expectedSha = String(sourceSha256 ?? '').toLowerCase();
  const expectedSource = normalizedObservations.source.sourceId;
  const expectedEvidence = sourceArtifactId;
  const factIsCurrent = (fact, predicate) => Boolean(fact && fact.status === 'unverified' && predicate(fact.value) &&
    fact.provenance?.sourceId === expectedSource && fact.provenance?.evidenceId === expectedEvidence &&
    fact.provenance?.contentSha256 === expectedSha);
  const unknownFactIsCurrent = (fact) => Boolean(fact && fact.status === 'unknown' && fact.value === null &&
    typeof fact.reason === 'string' && fact.reason.trim() && fact.provenance?.sourceId === expectedSource &&
    fact.provenance?.evidenceId === expectedEvidence && fact.provenance?.contentSha256 === expectedSha);
  const factIsObservedOrUnknown = (fact, predicate) => factIsCurrent(fact, predicate) || unknownFactIsCurrent(fact);
  const order = orders[0];
  const payload = order?.payload;
  const reference = payload?.sourceOrderId?.value;
  if (!AMAZON_ORDER_REFERENCE.test(reference ?? '') || payload?.merchantOrderId?.value !== reference ||
      !factIsCurrent(payload.sourceOrderId, (value) => typeof value === 'string' && AMAZON_ORDER_REFERENCE.test(value)) ||
      !factIsCurrent(payload.merchantOrderId, (value) => typeof value === 'string' && value === reference) ||
      !factIsObservedOrUnknown(payload.orderDate, isDateOnly) ||
      !factIsObservedOrUnknown(payload.orderTotalMinor, (value) => Number.isSafeInteger(value) && value >= 0) ||
      !factIsObservedOrUnknown(payload.currency, (value) => typeof value === 'string' && /^[A-Z]{3}$/.test(value)) ||
      (payload.orderTotalMinor.status === 'unverified' && payload.currency.status !== 'unverified')) return false;

  if (!Array.isArray(order.items) || order.items.length < 1 || order.items.length > 1_000) return false;
  const orderCurrency = payload.currency.value;
  const lines = new Map();
  const observedLineCurrencies = new Set();
  for (const item of order.items) {
    const row = item?.payload;
    const name = row?.itemName?.value;
    const lineId = row?.sourceLineId?.value;
    const quantity = row?.sourceQuantity?.value;
    const unitOrdinal = row?.unitOrdinal?.value;
    const unitAmount = row?.amountMinor?.value;
    const lineTotal = row?.lineTotal?.value;
    const currency = row?.currency?.value;
    if (!factIsCurrent(row?.itemName, (value) => typeof value === 'string' && value.trim().length > 0) ||
        !factIsCurrent(row?.sourceLineId, (value) => typeof value === 'string' && value.length > 0 && value.length <= 160) ||
        !factIsCurrent(row?.sourceQuantity, (value) => Number.isSafeInteger(value) && value > 0 && value <= 999) ||
        !factIsCurrent(row?.unitOrdinal, (value) => Number.isSafeInteger(value) && value > 0 && value <= quantity)) return false;
    const hasKnownMoney = factIsCurrent(row?.amountMinor, (value) => Number.isSafeInteger(value) && value >= 0) &&
      factIsCurrent(row?.lineTotal, (value) => value && Number.isSafeInteger(value.minor) && value.minor >= 0 &&
        typeof value.currency === 'string' && /^[A-Z]{3}$/.test(value.currency)) &&
      factIsCurrent(row?.currency, (value) => typeof value === 'string' && /^[A-Z]{3}$/.test(value));
    const hasUnknownMoney = unknownFactIsCurrent(row?.amountMinor) && unknownFactIsCurrent(row?.lineTotal) && unknownFactIsCurrent(row?.currency);
    if (!hasKnownMoney && !hasUnknownMoney) return false;
    if (hasKnownMoney && (lineTotal.currency !== currency || (orderCurrency && currency !== orderCurrency))) return false;
    if (hasKnownMoney) {
      if (observedLineCurrencies.size > 0 && !observedLineCurrencies.has(currency)) return false;
      observedLineCurrencies.add(currency);
    }
    const group = lines.get(lineId) ?? { quantity, ordinals: new Set(), unitSum: 0,
      lineTotalMinor: hasKnownMoney ? lineTotal.minor : null, currency: hasKnownMoney ? currency : null, moneyKnown: hasKnownMoney };
    if (group.quantity !== quantity || group.moneyKnown !== hasKnownMoney ||
        (hasKnownMoney && (group.lineTotalMinor !== lineTotal.minor || group.currency !== currency)) || group.ordinals.has(unitOrdinal)) return false;
    group.ordinals.add(unitOrdinal);
    if (hasKnownMoney) group.unitSum += unitAmount;
    lines.set(lineId, group);
  }
  for (const line of lines.values()) {
    if (line.ordinals.size !== line.quantity || (line.moneyKnown && line.unitSum !== line.lineTotalMinor)) return false;
    for (let ordinal = 1; ordinal <= line.quantity; ordinal += 1) if (!line.ordinals.has(ordinal)) return false;
  }
  return true;
}

function purchaseOrderAllowsItemDecision(reviewState, automaticSourceKind) {
  return reviewState === 'confirmed' ||
    (reviewState === 'pending_review' && AUTOMATIC_MAIL_ORDER_SOURCES.has(automaticSourceKind));
}

function confirmedReturnDeadlineForImport(itemPayload, sourceArtifactId, path) {
  const fact = itemPayload?.returnDeadline;
  if (!fact || fact.status !== 'confirmed') return null;
  if (!isDateOnly(fact.value)) throw new TypeError(`${path}.returnDeadline must contain an exact ISO local date when confirmed`);
  const provenance = fact.provenance;
  if (!provenance || typeof provenance.sourceId !== 'string' || !provenance.sourceId.trim() ||
      provenance.evidenceId !== sourceArtifactId || typeof provenance.capturedAt !== 'string' ||
      !UTC_INSTANT.test(provenance.capturedAt) || !Number.isFinite(Date.parse(provenance.capturedAt))) {
    throw new TypeError(`${path}.returnDeadline confirmed date must cite this clean source artifact and its capture time`);
  }
  const timezone = fact.timezone ?? null;
  if (timezone !== null) {
    if (typeof timezone !== 'string' || timezone.length > 80) throw new TypeError(`${path}.returnDeadline timezone is invalid`);
    try { new Intl.DateTimeFormat('en-US', { timeZone: timezone }); } catch { throw new TypeError(`${path}.returnDeadline timezone is invalid`); }
  }
  const dateBasis = fact.dateBasis ?? null;
  if (dateBasis !== null && !PURCHASE_DEADLINE_BASES.has(dateBasis)) throw new TypeError(`${path}.returnDeadline date basis is invalid`);
  return {
    date: fact.value,
    timezone,
    dateBasis,
    evidenceArtifactRef: sourceArtifactId,
    actionDate: internalActionDate({ date: fact.value }, RETURN_DECISION_BUFFER_DAYS),
  };
}

function hasExactUnverifiedReturnDeadline(itemPayload, sourceArtifactId) {
  const fact = itemPayload?.returnDeadline;
  const provenance = fact?.provenance;
  return fact?.status === 'unverified' && isDateOnly(fact.value) &&
    typeof provenance?.sourceId === 'string' && provenance.sourceId.trim().length > 0 &&
    provenance.evidenceId === sourceArtifactId &&
    typeof provenance.capturedAt === 'string' && UTC_INSTANT.test(provenance.capturedAt) &&
    Number.isFinite(Date.parse(provenance.capturedAt));
}

function assertCrypto(crypto) {
  if (!crypto || typeof crypto.sealJson !== 'function' || typeof crypto.openJson !== 'function') {
    throw new TypeError('Injected payload cryptor must provide sealJson(value, context) and openJson(envelope, context)');
  }
}

function makeContext(principal, recordRef, purpose) {
  return {
    householdId: principal.householdId,
    ownerId: principal.userId,
    recordRef,
    purpose,
    schemaVersion: SCHEMA_VERSION,
  };
}

function validateEnvelope(envelope) {
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope) ||
      typeof envelope.algorithm !== 'string' || !envelope.algorithm ||
      !Number.isInteger(envelope.version) || envelope.version < 1 ||
      typeof envelope.keyId !== 'string' || !KEY_ID.test(envelope.keyId) ||
      typeof envelope.nonce !== 'string' || !envelope.nonce ||
      typeof envelope.ciphertext !== 'string' || !envelope.ciphertext ||
      typeof envelope.tag !== 'string' || !envelope.tag) {
    throw new TypeError('Crypto adapter returned an invalid envelope');
  }
  return {
    algorithm: envelope.algorithm,
    version: envelope.version,
    keyId: envelope.keyId,
    nonce: envelope.nonce,
    ciphertext: envelope.ciphertext,
    tag: envelope.tag,
  };
}

async function sealPayloadJson(crypto, value, principal, recordRef, purpose) {
  assertCrypto(crypto);
  const validationBytes = jsonBytes(value);
  try {
    return JSON.stringify(validateEnvelope(await crypto.sealJson(value, makeContext(principal, recordRef, purpose))));
  } finally {
    validationBytes.fill(0);
  }
}

async function openPayloadJson(crypto, serializedEnvelope, principal, recordRef, purpose) {
  assertCrypto(crypto);
  if (typeof serializedEnvelope !== 'string' || serializedEnvelope.length > MAX_ENVELOPE_JSON_BYTES) throw new RangeError('Stored purchase envelope exceeds the size limit');
  let envelope;
  try { envelope = JSON.parse(serializedEnvelope); }
  catch { throw new Error('Stored purchase envelope is invalid'); }
  const valid = validateEnvelope(envelope);
  const value = await crypto.openJson(valid, makeContext(principal, recordRef, purpose));
  checkSafePayload(value);
  return value;
}

function principalFor(db, session) {
  return resolvePrincipal(db, {
    userId: session?.userId,
    householdId: session?.householdId,
    sessionEpoch: session?.sessionEpoch,
  });
}

function requireOwnedEntity(db, principal, entityRef) {
  const scoped = getScopedEntity(db, principal, entityRef, { access: 'full' });
  const entity = requireEntityWrite(db, principal, entityRef);
  if (scoped.access !== 'full' || entity.owner_id !== principal.userId) throw new NotFoundError();
  return entity;
}

function priorOwnedCommand(db, principal, entityRef, clientActionId) {
  if (!SAFE_CLIENT_ACTION.test(clientActionId ?? '')) throw new TypeError('Stable clientActionId is required');
  const entity = requireOwnedEntity(db, principal, entityRef);
  const prior = db.prepare(`SELECT entity_ref, result_json, event_id FROM command_receipts
    WHERE household_id = ? AND actor_user_id = ? AND client_action_id = ?`)
    .get(principal.householdId, principal.userId, clientActionId);
  if (!prior) return null;
  if (prior.entity_ref !== entityRef) throw new ConflictError(entity.version);
  const event = prior.event_id ? db.prepare('SELECT payload_json FROM event_outbox WHERE event_id = ? AND household_id = ?').get(prior.event_id, principal.householdId) : null;
  const eventVersion = event ? JSON.parse(event.payload_json).version : null;
  return { ...JSON.parse(prior.result_json), ...(Number.isInteger(eventVersion) ? { version: eventVersion } : {}), eventId: prior.event_id, replayed: true };
}

function assertTime(now) {
  if (typeof now !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(now) || !Number.isFinite(Date.parse(now))) {
    throw new TypeError('now must be an RFC 3339 UTC instant');
  }
}

const COVERAGE_ORDER_ID = /^\d{3}-\d{7}-\d{7}$/;
const MAX_COVERAGE_ORDERS = 50_000;

function privateCoverageSource(db, principal, sourceAccountId, artifactId) {
  const source = db.prepare(`SELECT sa.source_account_id AS sourceAccountId, sa.connector_id AS connectorId,
      m.amazon_account_label AS amazonAccountLabel, a.artifact_id AS artifactId,
      a.content_sha256 AS contentSha256, a.captured_at AS capturedAt,
      a.byte_size AS byteSize, a.mime_type AS mimeType, a.malware_scan_status AS scanStatus,
      a.retention_state AS retentionState, b.import_batch_id AS importBatchId
    FROM source_accounts sa
    JOIN source_connectors sc ON sc.connector_id = sa.connector_id
    JOIN gmail_connector_credentials g ON g.source_account_id = sa.source_account_id
    JOIN gmail_amazon_account_mappings m ON m.source_account_id = sa.source_account_id
    JOIN entity_registry se ON se.entity_ref = sa.entity_ref
    JOIN entity_registry ce ON ce.entity_ref = sc.entity_ref
    JOIN entity_registry me ON me.entity_ref = m.mapping_ref
    JOIN consents c ON c.resource_ref = sc.entity_ref AND c.household_id = g.household_id
      AND c.user_id = g.owner_id AND c.consent_type = 'source_connector' AND c.revoked_at IS NULL
    JOIN source_artifacts a ON a.artifact_id = ?
    JOIN import_batches b ON b.import_batch_id = a.import_batch_id
    JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
    JOIN entity_registry be ON be.entity_ref = b.entity_ref
    WHERE sa.source_account_id = ? AND sa.enabled = 1 AND m.state = 'active' AND g.status = 'connected'
      AND sc.provider = 'google-gmail' AND sc.status NOT IN ('revoked', 'blocked')
      AND se.household_id = ? AND se.owner_id = ? AND se.share_scope = 'private' AND se.deleted_at IS NULL
      AND ce.household_id = ? AND ce.owner_id = ? AND ce.share_scope = 'private' AND ce.deleted_at IS NULL
      AND me.household_id = ? AND me.owner_id = ? AND me.share_scope = 'private' AND me.deleted_at IS NULL
      AND m.connector_id = sc.connector_id AND m.household_id = ? AND m.owner_id = ? AND g.household_id = ? AND g.owner_id = ?
      AND ae.household_id = ? AND ae.owner_id = ? AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
      AND be.household_id = ? AND be.owner_id = ? AND be.share_scope = 'private' AND be.deleted_at IS NULL
      AND a.source_account_id IS NULL AND a.mime_type = 'application/zip'
      AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
      AND b.parser_id = 'amazon-shopping-history-archive' AND b.status IN ('received', 'preview')
    LIMIT 1`).get(artifactId, sourceAccountId,
      principal.householdId, principal.userId, principal.householdId, principal.userId,
      principal.householdId, principal.userId, principal.householdId, principal.userId, principal.householdId, principal.userId,
      principal.householdId, principal.userId, principal.householdId, principal.userId);
  if (!source) throw new NotFoundError();
  return source;
}

function sourceCoverageWorkspace(db, session) {
  const principal = principalFor(db, session);
  const sources = db.prepare(`SELECT sa.source_account_id AS sourceAccountId,
      m.amazon_account_label AS amazonAccountLabel
    FROM source_accounts sa JOIN source_connectors sc ON sc.connector_id = sa.connector_id
    JOIN gmail_connector_credentials g ON g.source_account_id = sa.source_account_id
    JOIN gmail_amazon_account_mappings m ON m.source_account_id = sa.source_account_id
    JOIN entity_registry se ON se.entity_ref = sa.entity_ref JOIN entity_registry ce ON ce.entity_ref = sc.entity_ref
    JOIN entity_registry me ON me.entity_ref = m.mapping_ref
    WHERE sa.enabled = 1 AND m.state = 'active' AND g.status = 'connected' AND sc.provider = 'google-gmail'
      AND sc.status NOT IN ('revoked', 'blocked') AND g.household_id = ? AND g.owner_id = ?
      AND m.household_id = ? AND m.owner_id = ? AND se.household_id = ? AND se.owner_id = ?
      AND ce.household_id = ? AND ce.owner_id = ? AND se.share_scope = 'private' AND ce.share_scope = 'private'
      AND se.deleted_at IS NULL AND ce.deleted_at IS NULL AND me.household_id = ? AND me.owner_id = ?
      AND me.share_scope = 'private' AND me.deleted_at IS NULL
      AND EXISTS (SELECT 1 FROM consents c WHERE c.household_id = ? AND c.user_id = ?
        AND c.resource_ref = sc.entity_ref AND c.consent_type = 'source_connector' AND c.revoked_at IS NULL)
    ORDER BY m.amazon_account_label COLLATE NOCASE, sa.source_account_id`).all(
    principal.householdId, principal.userId, principal.householdId, principal.userId,
    principal.householdId, principal.userId, principal.householdId, principal.userId,
    principal.householdId, principal.userId, principal.householdId, principal.userId);
  const archives = db.prepare(`SELECT a.artifact_id AS artifactId, a.captured_at AS capturedAt,
      b.parsed_count AS parsedCount, b.import_batch_id AS importBatchId
    FROM source_artifacts a JOIN import_batches b ON b.import_batch_id = a.import_batch_id
    JOIN entity_registry ae ON ae.entity_ref = a.entity_ref JOIN entity_registry be ON be.entity_ref = b.entity_ref
    WHERE a.source_account_id IS NULL AND a.mime_type = 'application/zip' AND a.malware_scan_status = 'clean'
      AND a.retention_state IN ('active', 'retained') AND b.parser_id = 'amazon-shopping-history-archive'
      AND b.status IN ('received', 'preview') AND ae.household_id = ? AND ae.owner_id = ?
      AND ae.share_scope = 'private' AND ae.deleted_at IS NULL AND be.household_id = ? AND be.owner_id = ?
      AND be.share_scope = 'private' AND be.deleted_at IS NULL
    ORDER BY a.captured_at DESC, a.artifact_id DESC LIMIT 40`).all(
    principal.householdId, principal.userId, principal.householdId, principal.userId);
  const reports = db.prepare(`SELECT coverage_ref AS coverageRef, source_account_id AS sourceAccountId,
      inventory_artifact_id AS inventoryArtifactId, start_date AS startDate, end_date AS endDate,
      expected_count AS expectedCount, imported_count AS importedCount, missing_count AS missingCount,
      unexpected_count AS unexpectedCount, unresolved_order_count AS unresolvedOrderCount,
      inventory_state AS inventoryState, source_coverage AS sourceCoverage, created_at AS createdAt
    FROM purchase_source_coverage_reconciliations WHERE household_id = ? AND owner_id = ?
    ORDER BY created_at DESC, coverage_ref DESC LIMIT 25`).all(principal.householdId, principal.userId);
  return { sources, archives, reports, sourceCoverage: 'unknown' };
}

function getSourceCoverageArtifact(db, session, sourceAccountId, artifactId) {
  const principal = principalFor(db, session);
  return privateCoverageSource(db, principal, sourceAccountId, artifactId);
}

async function getSourceCoverageDetail(db, session, crypto, coverageRef) {
  const principal = principalFor(db, session);
  const row = db.prepare(`SELECT * FROM purchase_source_coverage_reconciliations
    WHERE coverage_ref = ? AND household_id = ? AND owner_id = ?`).get(coverageRef, principal.householdId, principal.userId);
  if (!row) throw new NotFoundError();
  requireOwnedEntity(db, principal, coverageRef);
  const details = await openPayloadJson(crypto, row.encrypted_result_json, principal, coverageRef, 'purchase_coverage_reconciliation');
  return {
    coverageRef, sourceAccountId: row.source_account_id, inventoryArtifactId: row.inventory_artifact_id,
    startDate: row.start_date, endDate: row.end_date, expectedCount: row.expected_count,
    importedCount: row.imported_count, missingCount: row.missing_count,
    unexpectedCount: row.unexpected_count, unresolvedOrderCount: row.unresolved_order_count,
    inventoryState: row.inventory_state, sourceCoverage: row.source_coverage,
    createdAt: row.created_at, details,
  };
}

async function createSourceCoverageReconciliation(db, session, crypto, input) {
  const principal = principalFor(db, session);
  const { sourceAccountId, inventoryArtifactId, expectedOrders, startDate, endDate, sameAmazonAccountConfirmed, clientActionId, now = new Date().toISOString() } = input ?? {};
  assertTime(now);
  if (!SAFE_CLIENT_ACTION.test(clientActionId ?? '') || sameAmazonAccountConfirmed !== true ||
      !Array.isArray(expectedOrders) || expectedOrders.length > MAX_COVERAGE_ORDERS ||
      !isDateOnly(startDate) || !isDateOnly(endDate) || startDate > endDate) throw new TypeError('Invalid owner-confirmed source reconciliation');
  const source = privateCoverageSource(db, principal, sourceAccountId, inventoryArtifactId);
  const archiveIds = new Set();
  const expectedInRange = [];
  let unresolvedExpectedCount = 0;
  const unresolvedExpectedIds = [];
  for (const order of expectedOrders) {
    const id = order?.orderId;
    const date = order?.orderDate;
    if (typeof id !== 'string' || !COVERAGE_ORDER_ID.test(id) || archiveIds.has(id) ||
        (date !== null && date !== undefined && !isDateOnly(date))) throw new TypeError('Archive order inventory is invalid');
    archiveIds.add(id);
    if (!date) { unresolvedExpectedIds.push(id); continue; }
    if (date >= startDate && date <= endDate) expectedInRange.push(id);
  }
  const importedRows = db.prepare(`SELECT DISTINCT po.order_ref AS orderRef, po.encrypted_observation_json AS encryptedObservation,
      po.source_order_reference_sha256 AS sourceReferenceHash,
      MAX(CASE WHEN sr.match_state IN ('conflicting', 'ambiguous') THEN 1 ELSE 0 END) AS ambiguous
    FROM purchase_orders po
    JOIN entity_registry oe ON oe.entity_ref = po.order_ref
    JOIN purchase_order_source_refs sr ON sr.order_ref = po.order_ref AND sr.household_id = po.household_id AND sr.owner_id = po.owner_id
    JOIN source_artifacts a ON a.artifact_id = sr.source_artifact_id
    JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
    WHERE po.household_id = ? AND po.owner_id = ? AND a.source_account_id = ?
      AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
      AND oe.household_id = ? AND oe.owner_id = ? AND oe.share_scope = 'private' AND oe.deleted_at IS NULL
      AND ae.household_id = ? AND ae.owner_id = ? AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
    GROUP BY po.order_ref, po.encrypted_observation_json, po.source_order_reference_sha256
    ORDER BY po.order_ref LIMIT 50001`).all(principal.householdId, principal.userId, sourceAccountId,
    principal.householdId, principal.userId, principal.householdId, principal.userId);
  if (importedRows.length > 50000) throw new RangeError('Imported Gmail order set exceeds the reconciliation limit');
  const candidates = new Map();
  let unresolvedImportedCount = 0;
  const unresolvedImportedIds = [];
  for (const row of importedRows) {
    const observation = await openPayloadJson(crypto, row.encryptedObservation, principal, row.orderRef, 'purchase_order_observation');
    const rawId = factValue(observation, 'sourceOrderId');
    const orderDate = factValue(observation, 'orderDate');
    if (!row.sourceReferenceHash || typeof rawId !== 'string' || !COVERAGE_ORDER_ID.test(rawId) ||
        (orderDate !== null && orderDate !== undefined && !isDateOnly(orderDate))) {
      unresolvedImportedCount += 1;
      continue;
    }
    if (!orderDate) {
      unresolvedImportedIds.push(rawId);
      candidates.set(rawId, [...(candidates.get(rawId) ?? []), { unresolved: true }]);
      continue;
    }
    if (orderDate < startDate || orderDate > endDate) continue;
    candidates.set(rawId, [...(candidates.get(rawId) ?? []), { unresolved: row.ambiguous === 1 }]);
  }
  const importedInRange = [];
  const unresolvedIds = [...unresolvedExpectedIds, ...unresolvedImportedIds];
  for (const [orderId, matches] of candidates) {
    if (matches.length === 1 && !matches[0].unresolved) importedInRange.push(orderId);
    else { unresolvedIds.push(orderId); unresolvedImportedCount += Math.max(0, matches.length - 1); }
  }
  const result = reconcileCoverage({
    sourceAccountId, startDate, endDate, importedOrderIds: importedInRange,
    expectedOrderIds: expectedInRange, unresolvedOrderIds: unresolvedIds,
    unresolvedImportedCount, unresolvedExpectedCount,
    evidenceIds: [inventoryArtifactId, ...importedRows.slice(0, 64).map((row) => row.orderRef)],
  });
  const details = {
    expectedOrderIds: expectedInRange.sort(), importedOrderIds: importedInRange.sort(),
    missingOrderIds: result.missingOrderIds, unexpectedOrderIds: result.unexpectedOrderIds,
    unresolvedOrderIds: result.unresolvedOrderIds,
    unresolvedImportedCount: result.unresolvedImportedCount,
    unresolvedExpectedCount: result.unresolvedExpectedCount,
    accountLabel: source.amazonAccountLabel,
    archiveEvidenceRef: inventoryArtifactId,
    sourceCoverage: 'unknown',
  };
  const inputFingerprint = createHash('sha256').update(canonicalJson({
    sourceAccountId, inventoryArtifactId, archiveSha256: source.contentSha256,
    startDate, endDate, sameAmazonAccountConfirmed, expectedOrders,
  })).digest('hex');
  const prior = db.prepare(`SELECT coverage_ref AS coverageRef, input_sha256 AS inputSha256
    FROM purchase_source_coverage_reconciliations WHERE household_id = ? AND owner_id = ? AND client_action_id = ?`)
    .get(principal.householdId, principal.userId, clientActionId);
  if (prior) {
    if (prior.inputSha256 !== inputFingerprint) throw new ConflictError(1);
    return { ...(await getSourceCoverageDetail(db, principal, crypto, prior.coverageRef)), replayed: true };
  }
  const coverageRef = randomUUID();
  const encrypted = await sealPayloadJson(crypto, details, principal, coverageRef, 'purchase_coverage_reconciliation');
  const create = db.transaction(() => {
    const currentSource = privateCoverageSource(db, principal, sourceAccountId, inventoryArtifactId);
    if (currentSource.contentSha256 !== source.contentSha256) throw new NotFoundError();
    const raced = db.prepare(`SELECT coverage_ref AS coverageRef, input_sha256 AS inputSha256
      FROM purchase_source_coverage_reconciliations WHERE household_id = ? AND owner_id = ? AND client_action_id = ?`)
      .get(principal.householdId, principal.userId, clientActionId);
    if (raced) {
      if (raced.inputSha256 !== inputFingerprint) throw new ConflictError(1);
      return raced.coverageRef;
    }
    registerEntity(db, principal, { entityRef: coverageRef, moduleId: 'purchases', entityType: 'purchase_source_coverage', now });
    db.prepare(`INSERT INTO purchase_source_coverage_reconciliations
      (coverage_ref, household_id, owner_id, source_account_id, inventory_artifact_id, start_date, end_date,
       expected_count, imported_count, missing_count, unexpected_count, unresolved_order_count,
       unresolved_imported_count, unresolved_expected_count, inventory_state, source_coverage,
       account_match_owner_asserted, client_action_id, input_sha256, encrypted_result_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unknown', 1, ?, ?, ?, ?)`)
      .run(coverageRef, principal.householdId, principal.userId, sourceAccountId, inventoryArtifactId,
        startDate, endDate, expectedInRange.length, importedInRange.length,
        result.missingOrderIds?.length ?? 0, result.unexpectedOrderIds?.length ?? 0,
        new Set(result.unresolvedOrderIds).size + unresolvedImportedCount + unresolvedExpectedCount,
        unresolvedImportedCount, unresolvedExpectedCount, result.inventoryState, clientActionId,
        inputFingerprint, encrypted, now);
    const command = applyVersionedCommand(db, principal, {
      entityRef: coverageRef, expectedVersion: 1, clientActionId,
      actionType: 'purchases.source_coverage.reconciled',
      eventType: 'purchases.source_coverage.reconciled', sourceRef: inventoryArtifactId,
      eventPayload: { coverage_ref: coverageRef, inventory_state: result.inventoryState,
        expected_count: expectedInRange.length, imported_count: importedInRange.length,
        missing_count: result.missingOrderIds?.length ?? 0,
        unexpected_count: result.unexpectedOrderIds?.length ?? 0,
        unresolved_order_count: details.unresolvedOrderIds.length },
      now,
    }, () => ({ result: { coverageRef, inventoryState: result.inventoryState, sourceCoverage: 'unknown', externalActionsSubmitted: false } }));
    return coverageRef;
  });
  const createdRef = create.immediate();
  return getSourceCoverageDetail(db, principal, crypto, createdRef);
}

function normalizeExactZonedInstant(value, label) {
  if (typeof value !== 'string') throw new TypeError(`${label} must be an exact RFC 3339 timestamp with a time zone or unknown`);
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|([+-])(\d{2}):(\d{2}))$/.exec(value);
  if (!match || !isDateOnly(match[1])) throw new TypeError(`${label} must be an exact RFC 3339 timestamp with a time zone or unknown`);
  const hour = Number(match[2]);
  const minute = Number(match[3]);
  const second = Number(match[4]);
  const offsetHour = match[7] === undefined ? 0 : Number(match[7]);
  const offsetMinute = match[8] === undefined ? 0 : Number(match[8]);
  const parsed = Date.parse(value);
  if (hour > 23 || minute > 59 || second > 59 || offsetHour > 23 || offsetMinute > 59 || !Number.isFinite(parsed)) {
    throw new TypeError(`${label} must be an exact RFC 3339 timestamp with a time zone or unknown`);
  }
  return new Date(parsed).toISOString();
}

function ownedImportSource(db, principal, importBatchId, sourceArtifactId) {
  const batch = db.prepare(`SELECT import_batch_id, entity_ref, household_id, content_sha256, status
    FROM import_batches WHERE import_batch_id = ? AND household_id = ?`).get(importBatchId, principal.householdId);
  if (!batch) throw new NotFoundError();
  const batchEntity = requireOwnedEntity(db, principal, batch.entity_ref);
  const artifact = db.prepare(`SELECT artifact_id, entity_ref, import_batch_id, source_account_id, content_sha256, malware_scan_status, retention_state
    FROM source_artifacts WHERE artifact_id = ?`).get(sourceArtifactId);
  if (!artifact) throw new NotFoundError();
  const artifactEntity = requireOwnedEntity(db, principal, artifact.entity_ref);
  if (batchEntity.owner_id !== principal.userId || artifactEntity.owner_id !== principal.userId ||
      artifact.import_batch_id !== importBatchId || artifact.malware_scan_status !== 'clean' ||
      !['active', 'retained'].includes(artifact.retention_state) || !batch.content_sha256 ||
      batch.content_sha256.toLowerCase() !== artifact.content_sha256.toLowerCase() ||
      !['received', 'preview'].includes(batch.status)) throw new NotFoundError();
  return { batch, artifact, sourceSha256: artifact.content_sha256.toLowerCase() };
}

function assertImportSourceStillAuthorized(db, principal, importBatchId, sourceArtifactId, sourceSha256, assertSourceAuthorization) {
  const current = ownedImportSource(db, principal, importBatchId, sourceArtifactId);
  if (current.sourceSha256 !== sourceSha256) throw new NotFoundError();
  assertSourceAuthorization?.();
}

function sourceOrderReference(order) {
  const value = order?.payload?.sourceOrderId;
  const reference = value && typeof value === 'object' && Object.hasOwn(value, 'value') ? value.value : value;
  return typeof reference === 'string' && AMAZON_ORDER_REFERENCE.test(reference) ? reference : null;
}

function factValue(record, key) {
  const fact = record?.[key];
  return fact && typeof fact === 'object' && Object.hasOwn(fact, 'value') ? fact.value : fact ?? null;
}

function canonicalFactValue(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalFactValue).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalFactValue(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

function hasConflictingOrderFacts(existing, incoming) {
  for (const key of ['orderDate', 'orderTotalMinor', 'currency', 'merchant', 'paymentReference']) {
    const left = factValue(existing, key);
    const right = factValue(incoming, key);
    if (left !== null && left !== undefined && right !== null && right !== undefined &&
        canonicalFactValue(left) !== canonicalFactValue(right)) return true;
  }
  return false;
}

const MERGEABLE_ORDER_FACTS = ['merchantOrderId', 'orderDate', 'orderTotalMinor', 'currency', 'merchant', 'paymentReference'];
const MERGEABLE_ITEM_FACTS = [
  'itemName', 'seller', 'fulfillmentMethod', 'condition', 'variant', 'sku', 'asin', 'amountMinor', 'lineTotal',
  'currency', 'sourceQuantity', 'deliveryDate', 'returnDeadline', 'returnEligibility', 'eligibleReturnMethods', 'dropOffEligibility',
];

function mergeUnknownSourceFacts(existing, incoming, keys, { artifactId, sourceSha256 }) {
  const payload = structuredClone(existing);
  const changedFields = [];
  for (const key of keys) {
    const currentFact = existing?.[key];
    const incomingFact = incoming?.[key];
    const currentValue = factValue(existing, key);
    const incomingValue = factValue(incoming, key);
    if (currentValue !== null && currentValue !== undefined && incomingValue !== null && incomingValue !== undefined &&
        canonicalFactValue(currentValue) !== canonicalFactValue(incomingValue)) {
      return { payload, changedFields, conflicting: true };
    }
    if (currentValue !== null && currentValue !== undefined) continue;
    if (currentFact?.status !== 'unknown' || incomingFact?.status !== 'unverified' || incomingValue === null || incomingValue === undefined) continue;
    const provenance = incomingFact?.provenance;
    if (provenance?.evidenceId !== artifactId || typeof provenance?.contentSha256 !== 'string' ||
        provenance.contentSha256.toLowerCase() !== sourceSha256) continue;
    payload[key] = structuredClone(incomingFact);
    changedFields.push(key);
  }
  return { payload, changedFields, conflicting: false };
}

function sameKnownUnit(a, b) {
  const left = factValue(a, 'unitOrdinal');
  const right = factValue(b, 'unitOrdinal');
  return left === null || right === null || left === undefined || right === undefined || left === right;
}

function normalizedPurchaseItemName(item) {
  const value = factValue(item, 'itemName');
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US') : null;
}

function samePurchaseUnitIdentity(existing, incoming) {
  const existingAsin = factValue(existing, 'asin');
  const incomingAsin = factValue(incoming, 'asin');
  if (typeof existingAsin === 'string' && typeof incomingAsin === 'string' && existingAsin && incomingAsin) {
    return existingAsin.toUpperCase() === incomingAsin.toUpperCase() && sameKnownUnit(existing, incoming);
  }
  const existingName = normalizedPurchaseItemName(existing);
  const incomingName = normalizedPurchaseItemName(incoming);
  return Boolean(existingName && incomingName && existingName === incomingName && sameKnownUnit(existing, incoming));
}

async function prepareAmazonOrderEnrichment(db, principal, crypto, candidate, incomingOrder, { artifactId, sourceSha256 }) {
  if (hasConflictingOrderFacts(candidate.observation, incomingOrder.payload)) return { conflicting: true, orderUpdate: null, itemUpdates: [] };
  const orderMerge = mergeUnknownSourceFacts(candidate.observation, incomingOrder.payload, MERGEABLE_ORDER_FACTS, { artifactId, sourceSha256 });
  if (orderMerge.conflicting) return { conflicting: true, orderUpdate: null, itemUpdates: [] };
  const itemRows = db.prepare(`SELECT i.item_ref, i.encrypted_observation_json, i.decision_state, i.deadline_review_status,
      e.version, e.household_id, e.owner_id, e.share_scope, e.deleted_at
    FROM purchase_order_items i JOIN entity_registry e ON e.entity_ref = i.item_ref
    WHERE i.order_ref = ? AND i.household_id = ? AND i.owner_id = ?
    ORDER BY i.ordinal, i.item_ref`).all(candidate.orderRef, principal.householdId, principal.userId);
  const existingItems = await Promise.all(itemRows.map(async (row) => ({
    ...row,
    payload: await openPayloadJson(crypto, row.encrypted_observation_json, principal, row.item_ref, 'purchase_item_observation'),
  })));
  const itemUpdates = [];
  const usedItems = new Set();
  let conflict = false;
  for (const incoming of incomingOrder.items) {
    const matches = existingItems.filter((item) => samePurchaseUnitIdentity(item.payload, incoming.payload));
    if (matches.length !== 1 || usedItems.has(matches[0]?.item_ref)) {
      conflict = true;
      break;
    }
    const current = matches[0];
    usedItems.add(current.item_ref);
    const merged = mergeUnknownSourceFacts(current.payload, incoming.payload, MERGEABLE_ITEM_FACTS, { artifactId, sourceSha256 });
    if (merged.conflicting) {
      conflict = true;
      break;
    }
    const needsUpdate = merged.changedFields.length > 0;
    if (!needsUpdate) continue;
    if (current.decision_state !== 'undecided' || current.deleted_at !== null || current.share_scope !== 'private') {
      conflict = true;
      break;
    }
    const deadlineStatus = merged.changedFields.includes('returnDeadline') && hasExactUnverifiedReturnDeadline(merged.payload, artifactId)
      ? 'unverified' : current.deadline_review_status;
    itemUpdates.push({
      itemRef: current.item_ref,
      expectedVersion: current.version,
      payload: merged.payload,
      changedFields: merged.changedFields,
      encrypted: await sealPayloadJson(crypto, merged.payload, principal, current.item_ref, 'purchase_item_observation'),
      deadlineStatus,
      createDeadlineReview: deadlineStatus === 'unverified' && current.deadline_review_status !== 'unverified',
    });
  }
  if (conflict) return { conflicting: true, orderUpdate: null, itemUpdates: [] };
  const orderChanged = orderMerge.changedFields.length > 0;
  if (!orderChanged && itemUpdates.length === 0) return { conflicting: false, orderUpdate: null, itemUpdates: [] };
  const autoPending = candidate.reviewState === 'pending_review' && AUTOMATIC_MAIL_ORDER_SOURCES.has(candidate.automaticSourceKind) &&
    existingItems.every((item) => item.decision_state === 'undecided' && item.deleted_at === null && item.share_scope === 'private');
  if (!autoPending) return { conflicting: true, orderUpdate: null, itemUpdates: [] };
  const orderUpdate = orderChanged ? {
    orderRef: candidate.orderRef,
    expectedVersion: candidate.version,
    payload: orderMerge.payload,
    changedFields: orderMerge.changedFields,
    encrypted: await sealPayloadJson(crypto, orderMerge.payload, principal, candidate.orderRef, 'purchase_order_observation'),
  } : null;
  return { conflicting: false, orderUpdate, itemUpdates };
}

async function findAmazonOrderMatches(db, principal, crypto, order) {
  const reference = sourceOrderReference(order);
  if (!reference) return { reference: null, hash: null, matches: [] };
  const hash = createHash('sha256').update(reference, 'utf8').digest('hex');
  const candidates = db.prepare(`SELECT po.order_ref, po.review_ref, po.encrypted_observation_json, po.review_state,
      po.automatic_source_kind, oe.version
    FROM purchase_orders po
    JOIN entity_registry oe ON oe.entity_ref = po.order_ref
    WHERE po.household_id = ? AND po.owner_id = ? AND po.source_order_reference_sha256 = ?
      AND po.review_state IN ('pending_review', 'confirmed')
      AND oe.household_id = ? AND oe.owner_id = ? AND oe.share_scope = 'private' AND oe.deleted_at IS NULL
      AND EXISTS (
        SELECT 1 FROM purchase_order_source_refs sr
        JOIN source_artifacts a ON a.artifact_id = sr.source_artifact_id
        WHERE sr.order_ref = po.order_ref AND sr.household_id = po.household_id AND sr.owner_id = po.owner_id
          AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
      )
    ORDER BY po.created_at, po.order_ref LIMIT 101`).all(
    principal.householdId, principal.userId, hash, principal.householdId, principal.userId,
  );
  if (candidates.length > 100) return { reference, hash, matches: candidates.map((row) => ({ ...row, ambiguous: true })) };
  const matches = [];
  for (const row of candidates) {
    const observation = await openPayloadJson(crypto, row.encrypted_observation_json, principal, row.order_ref, 'purchase_order_observation');
    if (sourceOrderReference({ payload: observation }) === reference) {
      matches.push({ orderRef: row.order_ref, reviewRef: row.review_ref, observation,
        reviewState: row.review_state, automaticSourceKind: row.automatic_source_kind, version: row.version,
        conflicting: hasConflictingOrderFacts(observation, order.payload) });
    }
  }
  return { reference, hash, matches };
}

function applyAmazonOrderEnrichment(db, principal, enrichment, { artifactId, sourceSha256, now }) {
  let enrichedFactCount = 0;
  const actionId = (entityRef) => `amazon-enrich-${createHash('sha256').update(`${artifactId}:${sourceSha256}:${entityRef}`).digest('hex')}`;
  if (enrichment.orderUpdate) {
    const update = enrichment.orderUpdate;
    const command = applyVersionedCommand(db, principal, {
      entityRef: update.orderRef,
      expectedVersion: update.expectedVersion,
      clientActionId: actionId(update.orderRef),
      actionType: 'purchases.order.observation_enriched',
      eventType: 'purchases.order.observation_enriched',
      sourceRef: artifactId,
      eventPayload: { source_ref: artifactId, enriched_field_count: update.changedFields.length },
      now,
    }, ({ db: tx, entity }) => {
      const changed = tx.prepare(`UPDATE purchase_orders SET encrypted_observation_json = ?, updated_at = ?
        WHERE order_ref = ? AND household_id = ? AND owner_id = ? AND review_state = 'pending_review'
          AND automatic_source_kind IS NOT NULL`).run(update.encrypted, now, update.orderRef, principal.householdId, principal.userId);
      if (changed.changes !== 1) throw new ConflictError(entity.version);
      return { result: { orderRef: update.orderRef, enrichedFieldCount: update.changedFields.length } };
    });
    if (!command.replayed) enrichedFactCount += update.changedFields.length;
  }
  for (const update of enrichment.itemUpdates) {
    const command = applyVersionedCommand(db, principal, {
      entityRef: update.itemRef,
      expectedVersion: update.expectedVersion,
      clientActionId: actionId(update.itemRef),
      actionType: 'purchases.item.observation_enriched',
      eventType: 'purchases.item.observation_enriched',
      sourceRef: artifactId,
      eventPayload: { item_ref: update.itemRef, source_ref: artifactId, enriched_field_count: update.changedFields.length },
      now,
    }, ({ db: tx, entity }) => {
      const changed = tx.prepare(`UPDATE purchase_order_items SET encrypted_observation_json = ?, deadline_review_status = ?, updated_at = ?
        WHERE item_ref = ? AND household_id = ? AND owner_id = ? AND decision_state = 'undecided'`)
        .run(update.encrypted, update.deadlineStatus, now, update.itemRef, principal.householdId, principal.userId);
      if (changed.changes !== 1) throw new ConflictError(entity.version);
      if (update.createDeadlineReview) ensurePurchaseDeadlineReviewAction(tx, principal, {
        itemRef: update.itemRef, kind: 'unverified', evidenceArtifactRef: artifactId,
        version: update.expectedVersion + 1, now,
      });
      return { result: { itemRef: update.itemRef, enrichedFieldCount: update.changedFields.length } };
    });
    if (!command.replayed) enrichedFactCount += update.changedFields.length;
  }
  return enrichedFactCount;
}

function insertPurchaseOrderSourceRef(db, principal, { orderRef, artifactId, sourceReferenceHash, matchState, now }) {
  db.prepare(`INSERT INTO purchase_order_source_refs
    (source_ref_id, household_id, owner_id, order_ref, source_artifact_id, source_order_reference_sha256, match_state, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (household_id, owner_id, order_ref, source_artifact_id) DO NOTHING`)
    .run(randomUUID(), principal.householdId, principal.userId, orderRef, artifactId, sourceReferenceHash, matchState, now);
}

function ownedCleanEvidenceArtifact(db, principal, artifactRef, acceptedMimeTypes = null, { allowRetained = false } = {}) {
  if (!UUID.test(artifactRef ?? '')) throw new TypeError('Evidence reference must be an artifact ID');
  const artifact = db.prepare(`SELECT a.artifact_id, a.entity_ref, a.malware_scan_status, a.retention_state, a.content_sha256, a.mime_type
    FROM source_artifacts a WHERE a.artifact_id = ?`).get(artifactRef);
  if (!artifact) throw new NotFoundError();
  const entity = requireOwnedEntity(db, principal, artifact.entity_ref);
  const retentionAllowed = artifact.retention_state === 'active' || (allowRetained && artifact.retention_state === 'retained');
  if (entity.share_scope !== 'private' || artifact.malware_scan_status !== 'clean' || !retentionAllowed) throw new NotFoundError();
  if (acceptedMimeTypes && !acceptedMimeTypes.includes(artifact.mime_type)) throw new TypeError('Evidence artifact must be an imported PDF, PNG, or JPEG');
  const blob = db.prepare(`SELECT storage_state FROM encrypted_artifact_blobs WHERE artifact_id = ? AND household_id = ? AND owner_id = ?`).get(artifactRef, principal.householdId, principal.userId);
  if (!blob || blob.storage_state !== 'present') throw new NotFoundError();
  return artifact;
}

function validateReturnMethods(methods, sourceArtifactRef) {
  if (!Array.isArray(methods) || methods.length < 1 || methods.length > 12) throw new TypeError('At least one and at most twelve presented return methods are required');
  const seen = new Set();
  return methods.map((method, index) => {
    if (!method || typeof method !== 'object' || Array.isArray(method)) throw new TypeError(`methods[${index}] is invalid`);
    if (typeof method.methodId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(method.methodId) || seen.has(method.methodId)) throw new TypeError(`methods[${index}].methodId is invalid or duplicated`);
    seen.add(method.methodId);
    if (typeof method.name !== 'string' || !method.name.trim() || method.name.length > 120) throw new TypeError(`methods[${index}].name is required`);
    if (method.terms !== null && method.terms !== undefined && (typeof method.terms !== 'string' || method.terms.length > 500)) throw new TypeError(`methods[${index}].terms is invalid`);
    if (!RETURN_METHOD_KINDS.has(method.kind)) throw new TypeError(`methods[${index}].kind is invalid`);
    if (method.network !== null && method.network !== undefined && (typeof method.network !== 'string' || method.network.length > 80)) throw new TypeError(`methods[${index}].network is invalid`);
    if (method.feeMinor !== null && method.feeMinor !== undefined && (!Number.isSafeInteger(method.feeMinor) || method.feeMinor < 0)) throw new TypeError(`methods[${index}].feeMinor must be a nonnegative minor-unit integer or unknown`);
    const feeCurrency = method.feeCurrency ?? 'USD';
    if (typeof feeCurrency !== 'string' || !/^[A-Z]{3}$/.test(feeCurrency)) throw new TypeError(`methods[${index}].feeCurrency must be ISO-shaped`);
    for (const field of ['packageRequired', 'labelRequired']) if (method[field] !== null && method[field] !== undefined && typeof method[field] !== 'boolean') throw new TypeError(`methods[${index}].${field} must be true, false, or unknown`);
    return {
      methodId: method.methodId,
      name: method.name.trim(),
      terms: method.terms?.trim() || null,
      kind: method.kind,
      network: method.network?.trim() || null,
      feeMinor: method.feeMinor ?? null,
      feeCurrency,
      packageRequired: method.packageRequired ?? null,
      labelRequired: method.labelRequired ?? null,
      provenance: { status: 'owner_asserted', sourceKind: sourceArtifactRef ? 'owner_imported_file' : 'owner_manual_entry', sourceArtifactRef, capturedAt: null },
    };
  });
}

function currentReturnIntent(db, principal, intentRef) {
  if (!UUID.test(intentRef ?? '')) throw new TypeError('Return intent reference is invalid');
  const intent = db.prepare(`SELECT i.intent_ref, i.item_ref, i.decision_ref, i.desired_outcome, i.created_at,
      e.version AS item_version, h.decision_state
    FROM purchase_return_intents i
    JOIN entity_registry e ON e.entity_ref = i.item_ref
    JOIN purchase_order_items h ON h.item_ref = i.item_ref
    WHERE i.intent_ref = ? AND i.household_id = ? AND i.owner_id = ? AND e.deleted_at IS NULL
      AND i.decision_ref = (SELECT d.decision_ref FROM purchase_decision_history d WHERE d.item_ref = i.item_ref ORDER BY d.decision_version DESC LIMIT 1)`)
    .get(intentRef, principal.householdId, principal.userId);
  if (!intent) throw new NotFoundError();
  requireOwnedEntity(db, principal, intent.item_ref);
  if (!['return', 'exchange'].includes(intent.decision_state)) throw new NotFoundError();
  return intent;
}

function insertReturnCaseEvent(db, principal, caseRef, version, kind, evidenceRef, eventRef, encryptedEvent, now) {
  db.prepare(`INSERT INTO purchase_return_case_events
    (event_ref, household_id, owner_id, case_ref, entity_version, event_kind, evidence_ref, encrypted_event_json, recorded_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(eventRef, principal.householdId, principal.userId, caseRef, version, kind, evidenceRef, encryptedEvent, now);
}

function insertPackageEvent(db, principal, packageRef, version, kind, evidenceRef, eventRef, encryptedEvent, now) {
  db.prepare(`INSERT INTO purchase_return_package_events
    (event_ref, household_id, owner_id, package_ref, entity_version, event_kind, evidence_ref, encrypted_event_json, recorded_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(eventRef, principal.householdId, principal.userId, packageRef, version, kind, evidenceRef, encryptedEvent, now);
}

function aggregateReviewState(db, reviewRef) {
  const row = db.prepare(`SELECT COUNT(*) AS total,
    SUM(CASE WHEN review_state IN ('confirmed', 'rejected') THEN 1 ELSE 0 END) AS finished,
    SUM(CASE WHEN review_state = 'rejected' THEN 1 ELSE 0 END) AS rejected
    FROM purchase_orders WHERE review_ref = ?`).get(reviewRef);
  if (row.total === 0 || row.finished === 0) return 'pending_review';
  if (row.finished < row.total) return 'partially_reviewed';
  return row.rejected > 0 ? 'reviewed_with_rejections' : 'confirmed';
}

function updateAggregateReviewState(db, reviewRef, now) {
  const review_state = aggregateReviewState(db, reviewRef);
  db.prepare('UPDATE purchase_import_reviews SET review_state = ?, updated_at = ? WHERE review_ref = ?')
    .run(review_state, now, reviewRef);
  return review_state;
}

/**
 * Store a normalized import preview. Crypto is injected through sealJson(value,context)
 * and openJson(envelope,context) closures supplied by the platform payload cryptor.
 * The caller must keep original files in the platform artifact store.
 */
export async function createPurchaseImportReview(db, session, crypto, {
  importBatchId,
  sourceArtifactId,
  normalizedObservations,
  orders,
  automaticSourceKind = null,
  now = new Date().toISOString(),
}, { assertSourceAuthorization = null, dedupRetry = 0 } = {}) {
  assertCrypto(crypto);
  assertTime(now);
  if (assertSourceAuthorization !== null && typeof assertSourceAuthorization !== 'function') {
    throw new TypeError('assertSourceAuthorization must be a synchronous authorization check');
  }
  if (automaticSourceKind !== null && (!AUTOMATIC_MAIL_ORDER_SOURCES.has(automaticSourceKind) || typeof assertSourceAuthorization !== 'function')) {
    throw new TypeError('Automatic purchase observations require an authorized mailbox import boundary');
  }
  if (!Array.isArray(orders) || orders.length > MAX_IMPORT_ORDERS) throw new TypeError(`orders must be an array of at most ${MAX_IMPORT_ORDERS} records`);
  const principal = principalFor(db, session);
  const { batch, artifact, sourceSha256 } = ownedImportSource(db, principal, importBatchId, sourceArtifactId);
  assertSourceAuthorization?.();
  if (!normalizedObservations || typeof normalizedObservations !== 'object' || Array.isArray(normalizedObservations)) throw new TypeError('Normalized import observations are required');
  const source = normalizedObservations.source;
  if (!source || source.evidenceId !== sourceArtifactId || source.contentSha256?.toLowerCase() !== sourceSha256) {
    throw new TypeError('Normalized import provenance must match the authorized clean source artifact');
  }
  const prior = db.prepare(`SELECT review_ref FROM purchase_import_reviews
    WHERE household_id = ? AND owner_id = ? AND source_sha256 = ?`).get(principal.householdId, principal.userId, sourceSha256);
  if (prior) {
    requireOwnedEntity(db, principal, prior.review_ref);
    const row = db.prepare('SELECT review_state, order_count, item_count, unknown_fact_count, stale_fact_count FROM purchase_import_reviews WHERE review_ref = ?').get(prior.review_ref);
    const sourceOrders = db.prepare(`SELECT order_ref, source_order_reference_sha256 FROM purchase_orders
      WHERE review_ref = ? AND household_id = ? AND owner_id = ? AND review_state IN ('pending_review', 'confirmed')`)
      .all(prior.review_ref, principal.householdId, principal.userId);
    const addSourceRefs = db.transaction(() => {
      assertImportSourceStillAuthorized(db, principal, importBatchId, sourceArtifactId, sourceSha256, assertSourceAuthorization);
      for (const order of sourceOrders) insertPurchaseOrderSourceRef(db, principal, {
        orderRef: order.order_ref, artifactId: artifact.artifact_id,
        sourceReferenceHash: order.source_order_reference_sha256, matchState: 'duplicate', now,
      });
    });
    addSourceRefs.immediate();
    return { reviewRef: prior.review_ref, duplicate: true, duplicateOrderCount: sourceOrders.length, ...row };
  }
  const counts = { unknown: 0, stale: 0 };
  let importBytes = payloadByteLength(normalizedObservations);
  if (importBytes > MAX_IMPORT_JSON_BYTES) throw new RangeError('Normalized purchase import exceeds 256 MiB');
  validateUnknownStaleProvenance(normalizedObservations, 'normalizedObservations', counts);
  let itemCount = 0;
  for (const [orderIndex, order] of orders.entries()) {
    if (!order || typeof order !== 'object' || Array.isArray(order) || !Object.hasOwn(order, 'payload') || !Array.isArray(order.items)) {
      throw new TypeError(`orders[${orderIndex}] must contain payload and items[]`);
    }
    importBytes += payloadByteLength(order.payload);
    if (importBytes > MAX_IMPORT_JSON_BYTES) throw new RangeError('Normalized purchase import exceeds 256 MiB');
    validateUnknownStaleProvenance(order.payload, `orders[${orderIndex}].payload`, counts);
    for (const [itemIndex, item] of order.items.entries()) {
      if (!item || typeof item !== 'object' || Array.isArray(item) || !Object.hasOwn(item, 'payload')) throw new TypeError(`orders[${orderIndex}].items[${itemIndex}] must contain payload`);
      importBytes += payloadByteLength(item.payload);
      if (importBytes > MAX_IMPORT_JSON_BYTES) throw new RangeError('Normalized purchase import exceeds 256 MiB');
      validateUnknownStaleProvenance(item.payload, `orders[${orderIndex}].items[${itemIndex}].payload`, counts);
      itemCount += 1;
      if (itemCount > MAX_IMPORT_ITEMS) throw new RangeError(`A single purchase import review cannot contain more than ${MAX_IMPORT_ITEMS} unit observations`);
    }
  }

  const automaticObservationEligible = qualifiesForAutomaticAmazonOrderObservation({
    automaticSourceKind, normalizedObservations, orders, sourceArtifactId, sourceSha256,
  });

  const reviewRef = randomUUID();
  const preparedOrders = [];
  const sourcePlans = [];
  const seenAmazonReferences = new Map();
  let persistedItemCount = 0;
  for (const [orderIndex, order] of orders.entries()) {
    const match = await findAmazonOrderMatches(db, principal, crypto, order);
    const localMatches = match.hash ? seenAmazonReferences.get(match.hash) ?? [] : [];
    const local = localMatches.find((entry) => entry.reference === match.reference);
    if (local && !hasConflictingOrderFacts(local.payload, order.payload)) {
      sourcePlans.push({ orderRef: local.orderRef, sourceReferenceHash: match.hash, matchState: 'duplicate' });
      continue;
    }
    const exactMatches = match.matches.filter((entry) => !entry.ambiguous);
    let exactEnrichment = null;
    if (exactMatches.length === 1 && !exactMatches[0].conflicting) {
      exactEnrichment = await prepareAmazonOrderEnrichment(db, principal, crypto, exactMatches[0], order, {
        artifactId: artifact.artifact_id, sourceSha256,
      });
      if (!exactEnrichment.conflicting) {
        sourcePlans.push({ orderRef: exactMatches[0].orderRef, sourceReferenceHash: match.hash,
          matchState: 'duplicate', enrichment: exactEnrichment });
        if (match.hash) seenAmazonReferences.set(match.hash, [...localMatches, { reference: match.reference, payload: order.payload, orderRef: exactMatches[0].orderRef }]);
        continue;
      }
    }
    const orderRef = randomUUID();
    const encryptedOrder = await sealPayloadJson(crypto, order.payload, principal, orderRef, 'purchase_order_observation');
    const preparedItems = [];
    for (const [itemIndex, item] of order.items.entries()) {
      const itemRef = randomUUID();
      const confirmedReturnDeadline = confirmedReturnDeadlineForImport(item.payload, sourceArtifactId,
        `orders[${orderIndex}].items[${itemIndex}].payload`);
      preparedItems.push({
        itemRef,
        ordinal: itemIndex,
        encrypted: await sealPayloadJson(crypto, item.payload, principal, itemRef, 'purchase_item_observation'),
        deadlineReviewStatus: ['unknown', 'unverified', 'stale', 'disputed', 'confirmed'].includes(item.payload.returnDeadline?.status)
          ? item.payload.returnDeadline.status : 'unknown',
        hasExactUnverifiedReturnDeadline: hasExactUnverifiedReturnDeadline(item.payload, sourceArtifactId),
        confirmedReturnDeadline,
      });
    }
    persistedItemCount += preparedItems.length;
    const conflicting = exactMatches.some((entry) => entry.conflicting) || exactEnrichment?.conflicting === true;
    const ambiguous = match.matches.some((entry) => entry.ambiguous) || exactMatches.length > 1;
    preparedOrders.push({
      orderRef,
      ordinal: orderIndex,
      encrypted: encryptedOrder,
      automaticSourceKind: automaticObservationEligible && !conflicting && !ambiguous && localMatches.length === 0
        ? automaticSourceKind : null,
      sourceOrderReferenceSha256: match.hash,
      items: preparedItems,
      sourcePayload: order.payload,
      sourceReference: match.reference,
    });
    if (localMatches.length && match.reference) {
      for (const priorLocal of localMatches) sourcePlans.push({ orderRef: priorLocal.orderRef, sourceReferenceHash: match.hash, matchState: 'conflicting' });
      sourcePlans.push({ orderRef, sourceReferenceHash: match.hash, matchState: 'conflicting', createsOrderRef: orderRef });
    } else if (conflicting || ambiguous) {
      for (const candidate of exactMatches) sourcePlans.push({
        orderRef: candidate.orderRef, sourceReferenceHash: match.hash, matchState: ambiguous ? 'ambiguous' : 'conflicting',
      });
      sourcePlans.push({ orderRef, sourceReferenceHash: match.hash, matchState: ambiguous ? 'ambiguous' : 'conflicting', createsOrderRef: orderRef });
    } else {
      sourcePlans.push({ orderRef, sourceReferenceHash: match.hash, matchState: 'primary', createsOrderRef: orderRef });
    }
    if (match.hash) seenAmazonReferences.set(match.hash, [...localMatches, { reference: match.reference, payload: order.payload, orderRef }]);
  }

  if (preparedOrders.length === 0) {
    const existingReviewRefs = [...new Set(sourcePlans.map((plan) => db.prepare('SELECT review_ref FROM purchase_orders WHERE order_ref = ?').get(plan.orderRef)?.review_ref).filter(Boolean))];
    if (existingReviewRefs.length === 0) throw new Error('Duplicate Amazon source did not resolve to an owner-scoped order');
    let enrichedFactCount = 0;
    const linkSource = db.transaction(() => {
      assertImportSourceStillAuthorized(db, principal, importBatchId, sourceArtifactId, sourceSha256, assertSourceAuthorization);
      for (const plan of sourcePlans) {
        if (plan.enrichment) enrichedFactCount += applyAmazonOrderEnrichment(db, principal, plan.enrichment, {
          artifactId: artifact.artifact_id, sourceSha256, now,
        });
        insertPurchaseOrderSourceRef(db, principal, {
          orderRef: plan.orderRef, artifactId: artifact.artifact_id,
          sourceReferenceHash: plan.sourceReferenceHash, matchState: plan.matchState, now,
        });
      }
    });
    linkSource.immediate();
    requireOwnedEntity(db, principal, existingReviewRefs[0]);
    return { reviewRef: existingReviewRefs[0], duplicate: true, duplicateOrderCount: sourcePlans.length, enrichedFactCount };
  }

  const encryptedImport = await sealPayloadJson(crypto, normalizedObservations, principal, reviewRef, 'purchase_import_observations');

  let enrichedFactCount = 0;
  const create = db.transaction(() => {
    // Authorization may have changed while normalized facts were encrypted.
    // Recheck while holding the SQLite write transaction before any review row is committed.
    assertImportSourceStillAuthorized(db, principal, importBatchId, sourceArtifactId, sourceSha256, assertSourceAuthorization);
    for (const order of preparedOrders) {
      if (!order.sourceOrderReferenceSha256 || !sourcePlans.some((plan) => plan.createsOrderRef === order.orderRef && plan.matchState === 'primary')) continue;
      const racedIdentity = db.prepare(`SELECT c.order_ref
        FROM purchase_order_identity_claims c
        JOIN purchase_orders po ON po.order_ref = c.order_ref
        WHERE c.household_id = ? AND c.owner_id = ? AND c.source_order_reference_sha256 = ?
          AND po.review_state IN ('pending_review', 'confirmed')
          AND EXISTS (
            SELECT 1 FROM purchase_order_source_refs sr
            JOIN source_artifacts a ON a.artifact_id = sr.source_artifact_id
            WHERE sr.order_ref = po.order_ref AND a.malware_scan_status = 'clean'
              AND a.retention_state IN ('active', 'retained')
          )
        LIMIT 1`).get(principal.householdId, principal.userId, order.sourceOrderReferenceSha256);
      if (racedIdentity) throw new ConcurrentAmazonOrderIdentity('Amazon order identity appeared while import was being prepared');
    }
    registerEntity(db, principal, { entityRef: reviewRef, moduleId: 'purchases', entityType: 'purchase_import_review', now });
    db.prepare(`INSERT INTO purchase_import_reviews
      (review_ref, household_id, owner_id, import_batch_id, source_artifact_id, source_sha256,
       encrypted_observations_json, review_state, order_count, item_count, unknown_fact_count, stale_fact_count, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'pending_review', ?, ?, ?, ?, ?, ?)`)
      .run(reviewRef, principal.householdId, principal.userId, batch.import_batch_id, artifact.artifact_id,
        sourceSha256, encryptedImport, preparedOrders.length, persistedItemCount, counts.unknown, counts.stale, now, now);
    for (const order of preparedOrders) {
      registerEntity(db, principal, { entityRef: order.orderRef, moduleId: 'purchases', entityType: 'purchase_order', now });
      db.prepare(`INSERT INTO purchase_orders
        (order_ref, household_id, owner_id, review_ref, ordinal, encrypted_observation_json, review_state,
         created_at, updated_at, source_order_reference_sha256, automatic_source_kind, automatic_source_observed_at)
        VALUES (?, ?, ?, ?, ?, ?, 'pending_review', ?, ?, ?, ?, ?)`)
        .run(order.orderRef, principal.householdId, principal.userId, reviewRef, order.ordinal, order.encrypted, now, now,
          order.sourceOrderReferenceSha256, order.automaticSourceKind, order.automaticSourceKind ? now : null);
      for (const item of order.items) {
        registerEntity(db, principal, { entityRef: item.itemRef, moduleId: 'purchases', entityType: 'purchase_order_item', now });
        db.prepare(`INSERT INTO purchase_order_items
          (item_ref, household_id, owner_id, review_ref, order_ref, ordinal, encrypted_observation_json,
           deadline_review_status, confirmed_return_deadline_date, confirmed_return_deadline_timezone,
           confirmed_return_deadline_basis, confirmed_return_deadline_evidence_ref, return_decision_action_date,
           created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(item.itemRef, principal.householdId, principal.userId, reviewRef, order.orderRef, item.ordinal, item.encrypted,
            item.deadlineReviewStatus, item.confirmedReturnDeadline?.date ?? null, item.confirmedReturnDeadline?.timezone ?? null,
            item.confirmedReturnDeadline?.dateBasis ?? null, item.confirmedReturnDeadline?.evidenceArtifactRef ?? null,
            item.confirmedReturnDeadline?.actionDate ?? null, now, now);
        if (order.automaticSourceKind && item.hasExactUnverifiedReturnDeadline) {
          ensurePurchaseDeadlineReviewAction(db, principal, {
            itemRef: item.itemRef,
            kind: 'unverified',
            evidenceArtifactRef: artifact.artifact_id,
            version: 1,
            now,
          });
        }
      }
      if (order.sourceOrderReferenceSha256) {
        db.prepare(`INSERT OR IGNORE INTO purchase_order_identity_claims
          (household_id, owner_id, source_order_reference_sha256, order_ref, claimed_at)
          VALUES (?, ?, ?, ?, ?)`)
          .run(principal.householdId, principal.userId, order.sourceOrderReferenceSha256, order.orderRef, now);
      }
    }
    for (const plan of sourcePlans) {
      if (plan.enrichment) enrichedFactCount += applyAmazonOrderEnrichment(db, principal, plan.enrichment, {
        artifactId: artifact.artifact_id, sourceSha256, now,
      });
      insertPurchaseOrderSourceRef(db, principal, {
        orderRef: plan.orderRef, artifactId: artifact.artifact_id,
        sourceReferenceHash: plan.sourceReferenceHash, matchState: plan.matchState, now,
      });
    }
    const reviewCommand = applyVersionedCommand(db, principal, {
      entityRef: reviewRef,
      expectedVersion: 1,
      clientActionId: `create-${createHash('sha256').update(`${importBatchId}:${sourceSha256}`).digest('hex')}`,
      actionType: 'purchases.import_review.created',
      eventType: 'purchases.import_review.created',
      sourceRef: sourceArtifactId,
      eventPayload: { source_ref: sourceArtifactId, review_state: 'pending_review', order_count: preparedOrders.length,
        item_count: persistedItemCount, automatically_observed_order_count: preparedOrders.filter((order) => order.automaticSourceKind).length },
      now,
    }, () => ({ result: { reviewRef, reviewState: 'pending_review', orderCount: preparedOrders.length, itemCount: persistedItemCount } }));
    return reviewCommand;
  });
  let created;
  try {
    created = create.immediate();
  } catch (error) {
    if ((error instanceof ConcurrentAmazonOrderIdentity || error instanceof ConflictError) && dedupRetry < 2) {
      return createPurchaseImportReview(db, session, crypto, {
        importBatchId, sourceArtifactId, normalizedObservations, orders, now,
      }, { assertSourceAuthorization, dedupRetry: dedupRetry + 1 });
    }
    // A concurrent request may win the source-hash unique constraint while this
    // request encrypts outside the transaction. Resolve that race as the same
    // owner-scoped duplicate result; propagate every unrelated storage failure.
    if (!String(error?.code ?? '').includes('CONSTRAINT_UNIQUE')) throw error;
    const duplicate = db.prepare(`SELECT review_ref FROM purchase_import_reviews
      WHERE household_id = ? AND owner_id = ? AND source_sha256 = ?`).get(principal.householdId, principal.userId, sourceSha256);
    if (!duplicate) throw error;
    requireOwnedEntity(db, principal, duplicate.review_ref);
    const row = db.prepare('SELECT review_state, order_count, item_count, unknown_fact_count, stale_fact_count FROM purchase_import_reviews WHERE review_ref = ?').get(duplicate.review_ref);
    return { reviewRef: duplicate.review_ref, duplicate: true, ...row };
  }
  return {
    reviewRef,
    duplicate: false,
    reviewState: 'pending_review',
    orderCount: created.orderCount,
    itemCount: created.itemCount,
    automaticallyObservedOrderCount: preparedOrders.filter((order) => order.automaticSourceKind).length,
    enrichedFactCount,
    unknownFactCount: counts.unknown,
    staleFactCount: counts.stale,
    version: created.version,
    eventId: created.eventId,
  };
}

export async function getPurchaseImportReview(db, session, crypto, reviewRef) {
  assertCrypto(crypto);
  const principal = principalFor(db, session);
  const entity = requireOwnedEntity(db, principal, reviewRef);
  const row = db.prepare('SELECT * FROM purchase_import_reviews WHERE review_ref = ? AND household_id = ?').get(reviewRef, principal.householdId);
  if (!row) throw new NotFoundError();
  const automaticCounts = db.prepare(`SELECT
      SUM(CASE WHEN automatic_source_observed_at IS NOT NULL THEN 1 ELSE 0 END) AS automatically_observed,
      SUM(CASE WHEN review_state = 'pending_review' AND automatic_source_observed_at IS NULL THEN 1 ELSE 0 END) AS owner_confirmation_required
    FROM purchase_orders WHERE review_ref = ? AND household_id = ? AND owner_id = ?`)
    .get(reviewRef, principal.householdId, principal.userId);
  return {
    reviewRef,
    version: entity.version,
    importBatchId: row.import_batch_id,
    sourceArtifactId: row.source_artifact_id,
    sourceSha256: row.source_sha256,
    reviewState: row.review_state,
    orderCount: row.order_count,
    itemCount: row.item_count,
    unknownFactCount: row.unknown_fact_count,
    staleFactCount: row.stale_fact_count,
    automaticallyObservedOrderCount: automaticCounts.automatically_observed ?? 0,
    ownerConfirmationRequiredCount: automaticCounts.owner_confirmation_required ?? 0,
    observations: await openPayloadJson(crypto, row.encrypted_observations_json, principal, reviewRef, 'purchase_import_observations'),
  };
}

/** Match an explicit lifecycle reference to a unique exact order whose source
 * mailbox the owner mapped to the same Amazon account. Both sources remain
 * private, and the result has no canonical effect.
 */
export async function matchGmailEventToPurchaseOrder(db, session, crypto, { sourceAccountId, orderReference }) {
  assertCrypto(crypto);
  const principal = principalFor(db, session);
  if (typeof sourceAccountId !== 'string' || sourceAccountId.length === 0 ||
      typeof orderReference !== 'string' || !AMAZON_ORDER_REFERENCE.test(orderReference)) {
    return { state: 'missing_reference', matchedOrderRef: null, reviewRef: null };
  }
  const source = db.prepare(`SELECT sa.source_account_id FROM source_accounts sa
    JOIN source_connectors sc ON sc.connector_id = sa.connector_id
    JOIN entity_registry se ON se.entity_ref = sa.entity_ref
    WHERE sa.source_account_id = ? AND sc.provider = 'google-gmail'
      AND se.household_id = ? AND se.owner_id = ? AND se.share_scope = 'private' AND se.deleted_at IS NULL`)
    .get(sourceAccountId, principal.householdId, principal.userId);
  if (!source) throw new NotFoundError();
  const mapping = db.prepare(`SELECT m.amazon_account_label AS amazonAccountLabel FROM gmail_amazon_account_mappings m
    JOIN gmail_connector_credentials credential ON credential.connector_id = m.connector_id
    JOIN source_connectors connector ON connector.connector_id = m.connector_id
    JOIN entity_registry me ON me.entity_ref = m.mapping_ref
    WHERE m.source_account_id = ? AND m.household_id = ? AND m.owner_id = ? AND m.state = 'active'
      AND credential.status = 'connected' AND connector.status NOT IN ('revoked', 'blocked')
      AND me.household_id = ? AND me.owner_id = ? AND me.share_scope = 'private' AND me.deleted_at IS NULL
      AND EXISTS (SELECT 1 FROM gmail_disclosure_consents d WHERE d.connector_id = m.connector_id
        AND d.household_id = ? AND d.owner_id = ? AND d.disclosure_version = 'gmail-readonly-data-use-v6'
        AND d.automatic_event_observations = 1 AND d.disclosure_consent_id = (SELECT latest.disclosure_consent_id
          FROM gmail_disclosure_consents latest WHERE latest.connector_id = d.connector_id
            AND latest.household_id = d.household_id AND latest.owner_id = d.owner_id
          ORDER BY latest.accepted_at DESC, latest.disclosure_consent_id DESC LIMIT 1))
      AND EXISTS (SELECT 1 FROM consents c WHERE c.resource_ref = connector.entity_ref
        AND c.household_id = ? AND c.user_id = ? AND c.consent_type = 'source_connector' AND c.revoked_at IS NULL)
    LIMIT 1`).get(sourceAccountId, principal.householdId, principal.userId,
      principal.householdId, principal.userId, principal.householdId, principal.userId,
      principal.householdId, principal.userId);
  if (!mapping) return { state: 'unmatched', matchedOrderRef: null, reviewRef: null };
  const referenceHash = createHash('sha256').update(orderReference, 'utf8').digest('hex');
  const candidates = db.prepare(`SELECT po.order_ref, po.review_ref, po.encrypted_observation_json
    FROM purchase_orders po
    JOIN entity_registry oe ON oe.entity_ref = po.order_ref
    JOIN purchase_import_reviews pr ON pr.review_ref = po.review_ref
    JOIN entity_registry re ON re.entity_ref = pr.review_ref
    JOIN source_artifacts a ON a.artifact_id = pr.source_artifact_id
    JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
    WHERE po.household_id = ? AND po.owner_id = ? AND po.source_order_reference_sha256 = ?
      AND po.review_state IN ('pending_review', 'confirmed')
      AND ${ACTIVE_MAPPED_AMAZON_ORDER_SOURCE('a')}
      AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
      AND oe.household_id = ? AND oe.owner_id = ? AND oe.share_scope = 'private' AND oe.deleted_at IS NULL
      AND re.household_id = ? AND re.owner_id = ? AND re.share_scope = 'private' AND re.deleted_at IS NULL
      AND ae.household_id = ? AND ae.owner_id = ? AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
    ORDER BY po.created_at DESC, po.order_ref LIMIT 101`)
    .all(principal.householdId, principal.userId, referenceHash,
      ...mappedAmazonOrderSourceParams(principal, mapping.amazonAccountLabel),
      principal.householdId, principal.userId, principal.householdId, principal.userId,
      principal.householdId, principal.userId);
  if (candidates.length > 100) return { state: 'ambiguous', matchedOrderRef: null, reviewRef: null };
  const exact = [];
  for (const row of candidates) {
    const observation = await openPayloadJson(crypto, row.encrypted_observation_json, principal, row.order_ref, 'purchase_order_observation');
    if (observation?.sourceOrderId?.value === orderReference) exact.push({ matchedOrderRef: row.order_ref, reviewRef: row.review_ref });
    if (exact.length > 1) break;
  }
  if (exact.length > 1) return { state: 'ambiguous', matchedOrderRef: null, reviewRef: null };
  return exact[0]
    ? { state: 'matched_unverified', ...exact[0] }
    : { state: 'unmatched', matchedOrderRef: null, reviewRef: null };
}

/** Match a lifecycle reference from one consented, privately mapped Outlook
 * source to an exact purchase order whose source mailbox the owner mapped to
 * the same Amazon account. Results remain unverified and never alter state.
 */
export async function matchMicrosoftGraphEventToPurchaseOrder(db, session, crypto, { sourceAccountId, orderReference }) {
  assertCrypto(crypto);
  const principal = principalFor(db, session);
  if (typeof sourceAccountId !== 'string' || sourceAccountId.length === 0 ||
      typeof orderReference !== 'string' || !AMAZON_ORDER_REFERENCE.test(orderReference)) {
    return { state: 'missing_reference', matchedOrderRef: null, reviewRef: null };
  }
  const source = db.prepare(`SELECT sa.source_account_id, credential.connector_id FROM source_accounts sa
    JOIN source_connectors sc ON sc.connector_id = sa.connector_id
    JOIN outlook_connector_credentials credential ON credential.source_account_id = sa.source_account_id
    JOIN entity_registry se ON se.entity_ref = sa.entity_ref
    WHERE sa.source_account_id = ? AND sc.provider = 'microsoft-graph-outlook'
      AND credential.status = 'connected' AND sc.status NOT IN ('revoked', 'blocked')
      AND se.household_id = ? AND se.owner_id = ? AND se.share_scope = 'private' AND se.deleted_at IS NULL`)
    .get(sourceAccountId, principal.householdId, principal.userId);
  if (!source) throw new NotFoundError();
  const mapping = db.prepare(`SELECT m.amazon_account_label AS amazonAccountLabel FROM outlook_amazon_account_mappings m
    JOIN entity_registry me ON me.entity_ref = m.mapping_ref
    JOIN source_connectors connector ON connector.connector_id = m.connector_id
    WHERE m.source_account_id = ? AND m.household_id = ? AND m.owner_id = ? AND m.state = 'active'
      AND me.household_id = ? AND me.owner_id = ? AND me.share_scope = 'private' AND me.deleted_at IS NULL
      AND connector.status NOT IN ('revoked', 'blocked')
      AND EXISTS (SELECT 1 FROM outlook_disclosure_consents d WHERE d.connector_id = m.connector_id
        AND d.household_id = ? AND d.owner_id = ? AND d.disclosure_version = 'microsoft-graph-mail-read-v2'
        AND d.automatic_event_observations = 1 AND d.disclosure_consent_id = (SELECT latest.disclosure_consent_id
          FROM outlook_disclosure_consents latest WHERE latest.connector_id = d.connector_id
            AND latest.household_id = d.household_id AND latest.owner_id = d.owner_id
          ORDER BY latest.accepted_at DESC, latest.disclosure_consent_id DESC LIMIT 1))
      AND EXISTS (SELECT 1 FROM consents c WHERE c.resource_ref = connector.entity_ref
        AND c.household_id = ? AND c.user_id = ? AND c.consent_type = 'source_connector' AND c.revoked_at IS NULL)
    LIMIT 1`).get(sourceAccountId, principal.householdId, principal.userId,
      principal.householdId, principal.userId, principal.householdId, principal.userId,
      principal.householdId, principal.userId);
  if (!mapping) return { state: 'unmatched', matchedOrderRef: null, reviewRef: null };
  const referenceHash = createHash('sha256').update(orderReference, 'utf8').digest('hex');
  const candidates = db.prepare(`SELECT po.order_ref, po.review_ref, po.encrypted_observation_json
    FROM purchase_orders po
    JOIN entity_registry oe ON oe.entity_ref = po.order_ref
    JOIN purchase_import_reviews pr ON pr.review_ref = po.review_ref
    JOIN entity_registry re ON re.entity_ref = pr.review_ref
    JOIN source_artifacts a ON a.artifact_id = pr.source_artifact_id
    JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
    WHERE po.household_id = ? AND po.owner_id = ? AND po.source_order_reference_sha256 = ?
      AND po.review_state IN ('pending_review', 'confirmed')
      AND ${ACTIVE_MAPPED_AMAZON_ORDER_SOURCE('a')}
      AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
      AND oe.household_id = ? AND oe.owner_id = ? AND oe.share_scope = 'private' AND oe.deleted_at IS NULL
      AND re.household_id = ? AND re.owner_id = ? AND re.share_scope = 'private' AND re.deleted_at IS NULL
      AND ae.household_id = ? AND ae.owner_id = ? AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
    ORDER BY po.created_at DESC, po.order_ref LIMIT 101`)
    .all(principal.householdId, principal.userId, referenceHash,
      ...mappedAmazonOrderSourceParams(principal, mapping.amazonAccountLabel),
      principal.householdId, principal.userId, principal.householdId, principal.userId,
      principal.householdId, principal.userId);
  if (candidates.length > 100) return { state: 'ambiguous', matchedOrderRef: null, reviewRef: null };
  const exact = [];
  for (const row of candidates) {
    const observation = await openPayloadJson(crypto, row.encrypted_observation_json, principal, row.order_ref, 'purchase_order_observation');
    if (observation?.sourceOrderId?.value === orderReference) exact.push({ matchedOrderRef: row.order_ref, reviewRef: row.review_ref });
    if (exact.length > 1) break;
  }
  return exact.length > 1 ? { state: 'ambiguous', matchedOrderRef: null, reviewRef: null }
    : exact[0] ? { state: 'matched_unverified', ...exact[0] }
      : { state: 'unmatched', matchedOrderRef: null, reviewRef: null };
}

/** Correlate a retained carrier receipt with one same-source private return
 * package. It only creates an owner review task for a definite tracking
 * mismatch; this function never mutates package state or asserts acceptance.
 */
export async function matchGmailReceiptToReturnPackage(db, session, crypto, { importBatchId, now = new Date().toISOString() }) {
  assertCrypto(crypto);
  assertTime(now);
  const principal = principalFor(db, session);
  const receipt = db.prepare(`SELECT e.source_artifact_id, e.matched_order_ref, e.correlation_state,
      e.return_package_correlation_state, m.source_account_id, m.encrypted_preview_json
    FROM gmail_automatic_event_observations e
    JOIN gmail_message_imports m ON m.import_batch_id = e.import_batch_id
    WHERE e.import_batch_id = ? AND e.household_id = ? AND e.owner_id = ?
      AND e.state = 'captured_unverified' AND m.state = 'preview'`)
    .get(importBatchId, principal.householdId, principal.userId);
  if (!receipt) throw new NotFoundError();
  const preview = await openPayloadJson(crypto, receipt.encrypted_preview_json, principal, importBatchId, 'gmail.import.preview');
  const candidate = preview?.observations?.[0]?.returnReceiptCandidate;
  const tracking = candidate?.trackingIdentifier?.status === 'unverified' && typeof candidate.trackingIdentifier.value === 'string'
    ? candidate.trackingIdentifier.value.trim() : '';
  const orderReference = candidate?.orderReference?.status === 'unverified' && typeof candidate.orderReference.value === 'string'
    ? candidate.orderReference.value : null;
  if (candidate?.kind !== 'carrier_return_receipt_candidate') return { state: 'missing_order', detailCode: 'receipt_candidate_missing', packageRef: null, actionId: null };
  if (candidate.sourceTrust !== 'unverified') return { state: 'missing_order', detailCode: 'receipt_trust_invalid', packageRef: null, actionId: null };
  if (candidate.canonicalEffects?.value !== false) return { state: 'missing_order', detailCode: 'canonical_effect_guard_failed', packageRef: null, actionId: null };
  if (!orderReference || !AMAZON_ORDER_REFERENCE.test(orderReference)) return { state: 'missing_order', detailCode: 'order_reference_unusable', packageRef: null, actionId: null };
  if (receipt.correlation_state !== 'matched_unverified' || !receipt.matched_order_ref) {
    return { state: 'missing_order', detailCode: 'order_link_unavailable', packageRef: null, actionId: null };
  }

  const mapping = db.prepare(`SELECT mapping.amazon_account_label AS amazonAccountLabel FROM gmail_amazon_account_mappings mapping
    JOIN gmail_connector_credentials credential ON credential.connector_id = mapping.connector_id
    JOIN source_connectors connector ON connector.connector_id = credential.connector_id
    WHERE mapping.source_account_id = ? AND mapping.household_id = ? AND mapping.owner_id = ?
      AND mapping.state = 'active' AND credential.status = 'connected'
      AND connector.status NOT IN ('revoked', 'blocked')
      AND EXISTS (SELECT 1 FROM gmail_disclosure_consents d WHERE d.connector_id = credential.connector_id
        AND d.household_id = ? AND d.owner_id = ? AND d.disclosure_version = 'gmail-readonly-data-use-v6'
        AND d.automatic_event_observations = 1
        AND d.disclosure_consent_id = (SELECT latest.disclosure_consent_id FROM gmail_disclosure_consents latest
          WHERE latest.connector_id = d.connector_id AND latest.household_id = d.household_id AND latest.owner_id = d.owner_id
          ORDER BY latest.accepted_at DESC, latest.disclosure_consent_id DESC LIMIT 1))
      AND EXISTS (SELECT 1 FROM consents c WHERE c.resource_ref = connector.entity_ref
        AND c.household_id = ? AND c.user_id = ? AND c.consent_type = 'source_connector' AND c.revoked_at IS NULL)
    LIMIT 1`).get(receipt.source_account_id, principal.householdId, principal.userId,
      principal.householdId, principal.userId, principal.householdId, principal.userId);
  if (!mapping) return { state: 'missing_order', detailCode: 'mapping_inactive', packageRef: null, actionId: null };

  const order = db.prepare(`SELECT o.order_ref, po.source_order_reference_sha256
    FROM purchase_orders o
    JOIN entity_registry oe ON oe.entity_ref = o.order_ref
    JOIN purchase_import_reviews review ON review.review_ref = o.review_ref
    JOIN source_artifacts order_artifact ON order_artifact.artifact_id = review.source_artifact_id
    JOIN entity_registry review_entity ON review_entity.entity_ref = review.review_ref
    JOIN entity_registry artifact_entity ON artifact_entity.entity_ref = order_artifact.entity_ref
    JOIN purchase_orders po ON po.order_ref = o.order_ref
    WHERE o.order_ref = ? AND o.household_id = ? AND o.owner_id = ?
      AND o.review_state IN ('pending_review', 'confirmed')
      AND ${ACTIVE_MAPPED_AMAZON_ORDER_SOURCE('order_artifact')}
      AND order_artifact.malware_scan_status = 'clean' AND order_artifact.retention_state IN ('active', 'retained')
      AND oe.household_id = ? AND oe.owner_id = ? AND oe.share_scope = 'private' AND oe.deleted_at IS NULL
      AND review_entity.household_id = ? AND review_entity.owner_id = ? AND review_entity.share_scope = 'private' AND review_entity.deleted_at IS NULL
      AND artifact_entity.household_id = ? AND artifact_entity.owner_id = ? AND artifact_entity.share_scope = 'private' AND artifact_entity.deleted_at IS NULL`)
    .get(receipt.matched_order_ref, principal.householdId, principal.userId,
      ...mappedAmazonOrderSourceParams(principal, mapping.amazonAccountLabel),
      principal.householdId, principal.userId, principal.householdId, principal.userId, principal.householdId, principal.userId);
  if (!order) return { state: 'missing_order', detailCode: 'same_account_order_unavailable', packageRef: null, actionId: null };
  const orderObservation = await openPayloadJson(crypto,
    db.prepare('SELECT encrypted_observation_json FROM purchase_orders WHERE order_ref = ?').get(order.order_ref).encrypted_observation_json,
    principal, order.order_ref, 'purchase_order_observation');
  if (orderObservation?.sourceOrderId?.value !== orderReference) return { state: 'missing_order', detailCode: 'order_reference_mismatch', packageRef: null, actionId: null };

  const packages = db.prepare(`SELECT p.package_ref, p.encrypted_details_json, p.state, c.state AS case_state,
      i.item_ref, i.order_ref
    FROM purchase_return_packages p
    JOIN entity_registry pe ON pe.entity_ref = p.package_ref
    JOIN purchase_return_cases c ON c.case_ref = p.case_ref
    JOIN entity_registry ce ON ce.entity_ref = c.case_ref
    JOIN purchase_return_intents intent ON intent.intent_ref = c.intent_ref
    JOIN purchase_order_items i ON i.item_ref = intent.item_ref
    JOIN entity_registry item_entity ON item_entity.entity_ref = i.item_ref
    WHERE i.order_ref = ? AND p.household_id = ? AND p.owner_id = ? AND c.state = 'owner_reported'
      AND p.state != 'superseded' AND pe.household_id = ? AND pe.owner_id = ? AND pe.share_scope = 'private' AND pe.deleted_at IS NULL
      AND ce.household_id = ? AND ce.owner_id = ? AND ce.share_scope = 'private' AND ce.deleted_at IS NULL
      AND intent.household_id = ? AND intent.owner_id = ?
      AND item_entity.household_id = ? AND item_entity.owner_id = ? AND item_entity.share_scope = 'private' AND item_entity.deleted_at IS NULL
    ORDER BY p.created_at, p.package_ref LIMIT 101`)
    .all(order.order_ref, principal.householdId, principal.userId,
      principal.householdId, principal.userId, principal.householdId, principal.userId,
      principal.householdId, principal.userId, principal.householdId, principal.userId);
  if (packages.length === 0) return { state: 'no_package', detailCode: 'same_source_package_unavailable', packageRef: null, actionId: null };
  if (packages.length > 1) return { state: 'ambiguous', detailCode: 'multiple_packages', packageRef: null, actionId: null };
  const pkg = packages[0];
  const details = await openPayloadJson(crypto, pkg.encrypted_details_json, principal, pkg.package_ref, 'purchase_return_package');
  if (!tracking || typeof details?.trackingNumber !== 'string' || !details.trackingNumber.trim()) {
    return { state: 'tracking_unknown', detailCode: 'tracking_fact_missing', packageRef: null, actionId: null };
  }
  if (tracking === details.trackingNumber.trim()) return { state: 'matched_unverified', packageRef: pkg.package_ref, actionId: null };

  const digest = createHash('sha256').update(`${importBatchId}\0${pkg.package_ref}`).digest('hex');
  const obligationKey = `gmail-receipt-review:${digest}`;
  const createTask = db.transaction(() => {
    const current = db.prepare(`SELECT e.return_package_correlation_state, e.matched_order_ref
      FROM gmail_automatic_event_observations e WHERE e.import_batch_id = ? AND e.household_id = ? AND e.owner_id = ?`)
      .get(importBatchId, principal.householdId, principal.userId);
    if (!current || current.matched_order_ref !== order.order_ref || current.return_package_correlation_state === 'matched_unverified') return null;
    const existing = db.prepare('SELECT action_id FROM actions WHERE obligation_key = ? AND subject_ref = ?').get(obligationKey, pkg.package_ref);
    if (existing) return existing.action_id;
    return createActionInTransaction(db, principal, {
      subjectRef: pkg.package_ref, obligationKey, kind: 'purchases.gmail_receipt_review',
      label: 'Review return receipt match', priority: 1, sourceRef: receipt.source_artifact_id, now,
    }).actionId;
  });
  return { state: 'tracking_mismatch', packageRef: pkg.package_ref, actionId: createTask.immediate() };
}

/** Correlate a retained Outlook carrier receipt to one owner-reported package.
 * The outcome is only an unverified observation; package and order state are
 * never changed by this matcher.
 */
export async function matchMicrosoftGraphReceiptToReturnPackage(db, session, crypto, { importBatchId, now = new Date().toISOString() }) {
  assertCrypto(crypto);
  assertTime(now);
  const principal = principalFor(db, session);
  const receipt = db.prepare(`SELECT e.source_artifact_id, e.matched_order_ref, e.correlation_state,
      e.return_package_correlation_state, m.source_account_id, m.encrypted_preview_json
    FROM outlook_automatic_event_observations e
    JOIN outlook_message_imports m ON m.import_batch_id = e.import_batch_id
    WHERE e.import_batch_id = ? AND e.household_id = ? AND e.owner_id = ?
      AND e.candidate_kind = 'carrier_return_receipt_candidate'
      AND e.state = 'captured_unverified' AND m.state = 'preview'`)
    .get(importBatchId, principal.householdId, principal.userId);
  if (!receipt) throw new NotFoundError();
  const preview = await openPayloadJson(crypto, receipt.encrypted_preview_json, principal, importBatchId, 'outlook.import.preview');
  const candidate = preview?.observations?.[0]?.returnReceiptCandidate;
  const tracking = candidate?.trackingIdentifier?.status === 'unverified' && typeof candidate.trackingIdentifier.value === 'string'
    ? candidate.trackingIdentifier.value.trim() : '';
  const orderReference = candidate?.orderReference?.status === 'unverified' && typeof candidate.orderReference.value === 'string'
    ? candidate.orderReference.value : null;
  if (candidate?.kind !== 'carrier_return_receipt_candidate') return { state: 'missing_order', packageRef: null };
  if (candidate.sourceTrust !== 'unverified' || candidate.coverageStatus !== 'unknown' || candidate.canonicalEffects?.value !== false) {
    return { state: 'missing_order', packageRef: null };
  }
  if (!orderReference || !AMAZON_ORDER_REFERENCE.test(orderReference) ||
      receipt.correlation_state !== 'matched_unverified' || !receipt.matched_order_ref) {
    return { state: 'missing_order', packageRef: null };
  }
  const mapping = db.prepare(`SELECT mapping.amazon_account_label AS amazonAccountLabel FROM outlook_amazon_account_mappings mapping
    JOIN outlook_connector_credentials credential ON credential.connector_id = mapping.connector_id
    JOIN source_connectors connector ON connector.connector_id = credential.connector_id
    WHERE mapping.source_account_id = ? AND mapping.household_id = ? AND mapping.owner_id = ?
      AND mapping.state = 'active' AND credential.status = 'connected' AND connector.status NOT IN ('revoked', 'blocked')
      AND EXISTS (SELECT 1 FROM outlook_disclosure_consents d WHERE d.connector_id = credential.connector_id
        AND d.household_id = ? AND d.owner_id = ? AND d.disclosure_version = 'microsoft-graph-mail-read-v2'
        AND d.automatic_event_observations = 1 AND d.disclosure_consent_id = (SELECT latest.disclosure_consent_id
          FROM outlook_disclosure_consents latest WHERE latest.connector_id = d.connector_id
            AND latest.household_id = d.household_id AND latest.owner_id = d.owner_id
          ORDER BY latest.accepted_at DESC, latest.disclosure_consent_id DESC LIMIT 1))
      AND EXISTS (SELECT 1 FROM consents c WHERE c.resource_ref = connector.entity_ref
        AND c.household_id = ? AND c.user_id = ? AND c.consent_type = 'source_connector' AND c.revoked_at IS NULL)
    LIMIT 1`).get(receipt.source_account_id, principal.householdId, principal.userId,
      principal.householdId, principal.userId, principal.householdId, principal.userId);
  if (!mapping) return { state: 'missing_order', packageRef: null };
  const order = db.prepare(`SELECT o.order_ref FROM purchase_orders o
    JOIN entity_registry oe ON oe.entity_ref = o.order_ref
    JOIN purchase_import_reviews review ON review.review_ref = o.review_ref
    JOIN source_artifacts order_artifact ON order_artifact.artifact_id = review.source_artifact_id
    JOIN entity_registry review_entity ON review_entity.entity_ref = review.review_ref
    JOIN entity_registry artifact_entity ON artifact_entity.entity_ref = order_artifact.entity_ref
    WHERE o.order_ref = ? AND o.household_id = ? AND o.owner_id = ?
      AND o.review_state IN ('pending_review', 'confirmed')
      AND ${ACTIVE_MAPPED_AMAZON_ORDER_SOURCE('order_artifact')}
      AND order_artifact.malware_scan_status = 'clean' AND order_artifact.retention_state IN ('active', 'retained')
      AND oe.household_id = ? AND oe.owner_id = ? AND oe.share_scope = 'private' AND oe.deleted_at IS NULL
      AND review_entity.household_id = ? AND review_entity.owner_id = ? AND review_entity.share_scope = 'private' AND review_entity.deleted_at IS NULL
      AND artifact_entity.household_id = ? AND artifact_entity.owner_id = ? AND artifact_entity.share_scope = 'private' AND artifact_entity.deleted_at IS NULL`)
    .get(receipt.matched_order_ref, principal.householdId, principal.userId,
      ...mappedAmazonOrderSourceParams(principal, mapping.amazonAccountLabel),
      principal.householdId, principal.userId, principal.householdId, principal.userId,
      principal.householdId, principal.userId);
  if (!order) return { state: 'missing_order', packageRef: null };
  const orderObservation = await openPayloadJson(crypto,
    db.prepare('SELECT encrypted_observation_json FROM purchase_orders WHERE order_ref = ?').get(order.order_ref).encrypted_observation_json,
    principal, order.order_ref, 'purchase_order_observation');
  if (orderObservation?.sourceOrderId?.value !== orderReference) return { state: 'missing_order', packageRef: null };
  const packages = db.prepare(`SELECT p.package_ref, p.encrypted_details_json
    FROM purchase_return_packages p
    JOIN entity_registry pe ON pe.entity_ref = p.package_ref
    JOIN purchase_return_cases c ON c.case_ref = p.case_ref
    JOIN entity_registry ce ON ce.entity_ref = c.case_ref
    JOIN purchase_return_intents intent ON intent.intent_ref = c.intent_ref
    JOIN purchase_order_items i ON i.item_ref = intent.item_ref
    JOIN entity_registry item_entity ON item_entity.entity_ref = i.item_ref
    WHERE i.order_ref = ? AND p.household_id = ? AND p.owner_id = ? AND c.state = 'owner_reported'
      AND p.state != 'superseded' AND pe.household_id = ? AND pe.owner_id = ? AND pe.share_scope = 'private' AND pe.deleted_at IS NULL
      AND ce.household_id = ? AND ce.owner_id = ? AND ce.share_scope = 'private' AND ce.deleted_at IS NULL
      AND intent.household_id = ? AND intent.owner_id = ?
      AND item_entity.household_id = ? AND item_entity.owner_id = ? AND item_entity.share_scope = 'private' AND item_entity.deleted_at IS NULL
    ORDER BY p.created_at, p.package_ref LIMIT 101`)
    .all(order.order_ref, principal.householdId, principal.userId,
      principal.householdId, principal.userId, principal.householdId, principal.userId,
      principal.householdId, principal.userId, principal.householdId, principal.userId);
  if (packages.length === 0) return { state: 'no_package', packageRef: null };
  if (packages.length > 1) return { state: 'ambiguous', packageRef: null };
  const pkg = packages[0];
  const details = await openPayloadJson(crypto, pkg.encrypted_details_json, principal, pkg.package_ref, 'purchase_return_package');
  if (!tracking || typeof details?.trackingNumber !== 'string' || !details.trackingNumber.trim()) return { state: 'tracking_unknown', packageRef: null };
  if (tracking === details.trackingNumber.trim()) return { state: 'matched_unverified', packageRef: pkg.package_ref };
  const digest = createHash('sha256').update(`${importBatchId}\0${pkg.package_ref}`).digest('hex');
  const obligationKey = `outlook-receipt-review:${digest}`;
  const createTask = db.transaction(() => {
    const current = db.prepare(`SELECT e.return_package_correlation_state, e.matched_order_ref
      FROM outlook_automatic_event_observations e WHERE e.import_batch_id = ? AND e.household_id = ? AND e.owner_id = ?`)
      .get(importBatchId, principal.householdId, principal.userId);
    if (!current || current.matched_order_ref !== order.order_ref || current.return_package_correlation_state === 'matched_unverified') return null;
    const existing = db.prepare('SELECT action_id FROM actions WHERE obligation_key = ? AND subject_ref = ?').get(obligationKey, pkg.package_ref);
    if (existing) return existing.action_id;
    return createActionInTransaction(db, principal, {
      subjectRef: pkg.package_ref, obligationKey, kind: 'purchases.outlook_receipt_review',
      label: 'Review return receipt match', priority: 1, sourceRef: receipt.source_artifact_id, now,
    }).actionId;
  });
  // Outlook's persisted package reference is reserved for verified-unique
  // unverified matches; mismatches instead point the owner to a review task.
  return { state: 'tracking_mismatch', packageRef: null, actionId: createTask.immediate() };
}

export async function getPurchaseItemReviewContext(db, session, crypto, itemRef) {
  assertCrypto(crypto);
  const principal = principalFor(db, session);
  const row = db.prepare(`SELECT i.item_ref, i.ordinal AS item_ordinal, i.decision_state, i.decided_at,
      i.encrypted_observation_json AS item_observation, ie.version AS item_version,
      o.order_ref, o.ordinal AS order_ordinal, o.review_state AS order_review_state, o.reviewed_at,
      o.automatic_source_kind, o.automatic_source_observed_at,
      o.encrypted_observation_json AS order_observation, oe.version AS order_version,
      r.review_ref, r.review_state AS review_state, r.import_batch_id, r.source_artifact_id,
      r.order_count, r.item_count, r.unknown_fact_count, r.stale_fact_count, re.version AS review_version
    FROM purchase_order_items i
    JOIN entity_registry ie ON ie.entity_ref = i.item_ref
    JOIN purchase_orders o ON o.order_ref = i.order_ref
    JOIN entity_registry oe ON oe.entity_ref = o.order_ref
    JOIN purchase_import_reviews r ON r.review_ref = o.review_ref
    JOIN entity_registry re ON re.entity_ref = r.review_ref
    WHERE i.item_ref = ? AND i.household_id = ? AND i.owner_id = ?
      AND ie.deleted_at IS NULL AND oe.deleted_at IS NULL AND re.deleted_at IS NULL`).get(itemRef, principal.householdId, principal.userId);
  if (!row) throw new NotFoundError();
  requireOwnedEntity(db, principal, row.item_ref);
  requireOwnedEntity(db, principal, row.order_ref);
  requireOwnedEntity(db, principal, row.review_ref);
  const [orderObservation, itemObservation] = await Promise.all([
    openPayloadJson(crypto, row.order_observation, principal, row.order_ref, 'purchase_order_observation'),
    openPayloadJson(crypto, row.item_observation, principal, row.item_ref, 'purchase_item_observation'),
  ]);
  const deadlineMap = await currentPurchaseItemDeadlines(db, principal, crypto, [row.item_ref]);
  return {
    review: {
      reviewRef: row.review_ref, version: row.review_version, importBatchId: row.import_batch_id,
      sourceArtifactId: row.source_artifact_id, reviewState: row.review_state, orderCount: row.order_count,
      itemCount: row.item_count, unknownFactCount: row.unknown_fact_count, staleFactCount: row.stale_fact_count,
    },
    order: {
      orderRef: row.order_ref, version: row.order_version, ordinal: row.order_ordinal,
      reviewState: row.order_review_state, reviewedAt: row.reviewed_at, observation: orderObservation,
      automaticSourceKind: row.automatic_source_kind, automaticSourceObservedAt: row.automatic_source_observed_at,
      ownerConfirmationRequired: row.order_review_state === 'pending_review' && row.automatic_source_observed_at === null,
      items: [{
        itemRef: row.item_ref, version: row.item_version, ordinal: row.item_ordinal,
        decisionState: row.decision_state, decidedAt: row.decided_at, observation: itemObservation,
        deadlineClaims: deadlineMap.get(row.item_ref) || [],
      }],
      itemLoaded: true, itemHasMore: false, itemCursor: null,
    },
  };
}

export async function listPurchaseOrders(db, session, crypto, reviewRef) {
  assertCrypto(crypto);
  const principal = principalFor(db, session);
  requireOwnedEntity(db, principal, reviewRef);
  const rows = db.prepare(`SELECT o.order_ref, o.review_state, o.reviewed_at, o.ordinal, e.version,
      o.automatic_source_kind, o.automatic_source_observed_at, o.encrypted_observation_json
    FROM purchase_orders o JOIN entity_registry e ON e.entity_ref = o.order_ref
    WHERE o.review_ref = ? AND o.household_id = ? AND o.owner_id = ?
      AND e.household_id = ? AND e.owner_id = ? AND e.share_scope = 'private' AND e.deleted_at IS NULL
    ORDER BY o.ordinal, o.order_ref`).all(reviewRef, principal.householdId, principal.userId, principal.householdId, principal.userId);
  return Promise.all(rows.map(async (row) => {
    const sourceEvidence = db.prepare(`SELECT sr.source_artifact_id, sr.match_state, a.captured_at
      FROM purchase_order_source_refs sr
      JOIN source_artifacts a ON a.artifact_id = sr.source_artifact_id
      JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
      WHERE sr.order_ref = ? AND sr.household_id = ? AND sr.owner_id = ?
        AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
        AND ae.household_id = ? AND ae.owner_id = ? AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
      ORDER BY CASE sr.match_state WHEN 'primary' THEN 0 WHEN 'duplicate' THEN 1 WHEN 'conflicting' THEN 2 ELSE 3 END,
        a.captured_at, sr.source_ref_id`)
      .all(row.order_ref, principal.householdId, principal.userId, principal.householdId, principal.userId);
    const observation = await openPayloadJson(crypto, row.encrypted_observation_json, principal, row.order_ref, 'purchase_order_observation');
    const lifecycleObservations = await listMatchedMailboxLifecycleObservations(db, principal, crypto, row.order_ref, observation);
    const preparedPaymentRecommendation = row.review_state === 'confirmed'
      ? await getPurchasePaymentRecommendation(db, principal, crypto, row.order_ref) : null;
    return {
      orderRef: row.order_ref,
      version: row.version,
      ordinal: row.ordinal,
      reviewState: row.review_state,
      reviewedAt: row.reviewed_at,
      automaticSourceKind: row.automatic_source_kind,
      automaticSourceObservedAt: row.automatic_source_observed_at,
      ownerConfirmationRequired: row.review_state === 'pending_review' && row.automatic_source_observed_at === null,
      observation,
      paymentRecommendation: preparedPaymentRecommendation ? {
        state: preparedPaymentRecommendation.state,
        candidateCount: preparedPaymentRecommendation.suggestion?.state === 'ambiguous' ? preparedPaymentRecommendation.suggestion.candidateCount : null,
        reason: preparedPaymentRecommendation.suggestion?.reason ?? null,
        evaluatedAt: preparedPaymentRecommendation.evaluatedAt,
        currentness: preparedPaymentRecommendation.orderVersion === row.version ? 'worker_snapshot' : 'order_changed',
        ownerConfirmationRequired: preparedPaymentRecommendation.ownerConfirmationRequired,
      } : null,
      sourceCount: sourceEvidence.length,
      sourceEvidence: sourceEvidence.map((source) => ({ artifactId: source.source_artifact_id, matchState: source.match_state, capturedAt: source.captured_at })),
      lifecycleObservations,
    };
  }));
}

async function listMatchedMailboxLifecycleObservations(db, principal, crypto, orderRef, orderObservation, { includeItemMatches = false } = {}) {
  const orderReference = orderObservation?.sourceOrderId?.value;
  if (typeof orderReference !== 'string' || !AMAZON_ORDER_REFERENCE.test(orderReference)) return [];
  const rows = db.prepare(`WITH mailbox_events AS (
    SELECT 'gmail' AS source, e.import_batch_id, e.source_artifact_id, m.source_account_id,
      m.encrypted_preview_json, m.created_at AS imported_at, m.provider_internal_date AS provider_timestamp,
      a.captured_at, mapping.amazon_account_label
    FROM gmail_automatic_event_observations e
    JOIN gmail_message_imports m ON m.import_batch_id = e.import_batch_id
    JOIN source_artifacts a ON a.artifact_id = e.source_artifact_id
    JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
    JOIN gmail_connector_credentials credential ON credential.source_account_id = m.source_account_id
    JOIN source_accounts account ON account.source_account_id = m.source_account_id
    JOIN entity_registry account_entity ON account_entity.entity_ref = account.entity_ref
    JOIN source_connectors connector ON connector.connector_id = credential.connector_id
    JOIN entity_registry connector_entity ON connector_entity.entity_ref = connector.entity_ref
    JOIN gmail_amazon_account_mappings mapping ON mapping.source_account_id = m.source_account_id
      AND mapping.connector_id = credential.connector_id
    JOIN entity_registry mapping_entity ON mapping_entity.entity_ref = mapping.mapping_ref
    WHERE e.matched_order_ref = $orderRef AND e.correlation_state = 'matched_unverified'
      AND e.state = 'captured_unverified' AND m.state = 'preview'
      AND e.household_id = $householdId AND e.owner_id = $ownerId
      AND m.household_id = $householdId AND m.owner_id = $ownerId
      AND credential.household_id = $householdId AND credential.owner_id = $ownerId AND credential.status = 'connected'
      AND account.enabled = 1 AND connector.provider = 'google-gmail' AND connector.authorization_kind = 'owner_oauth'
      AND connector.cost_minor = 0 AND connector.status NOT IN ('revoked', 'blocked')
      AND mapping.household_id = $householdId AND mapping.owner_id = $ownerId AND mapping.state = 'active'
      AND a.source_account_id = m.source_account_id AND a.import_batch_id = m.import_batch_id
      AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
      AND ae.household_id = $householdId AND ae.owner_id = $ownerId AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
      AND account_entity.household_id = $householdId AND account_entity.owner_id = $ownerId
      AND account_entity.share_scope = 'private' AND account_entity.deleted_at IS NULL
      AND connector_entity.household_id = $householdId AND connector_entity.owner_id = $ownerId
      AND connector_entity.share_scope = 'private' AND connector_entity.deleted_at IS NULL
      AND mapping_entity.household_id = $householdId AND mapping_entity.owner_id = $ownerId
      AND mapping_entity.share_scope = 'private' AND mapping_entity.deleted_at IS NULL
      AND EXISTS (SELECT 1 FROM consents c WHERE c.household_id = $householdId AND c.user_id = $ownerId
        AND c.resource_ref = connector.entity_ref AND c.consent_type = 'source_connector' AND c.revoked_at IS NULL)
      AND EXISTS (SELECT 1 FROM gmail_disclosure_consents d WHERE d.connector_id = credential.connector_id
        AND d.household_id = $householdId AND d.owner_id = $ownerId AND d.disclosure_version = 'gmail-readonly-data-use-v6'
        AND d.automatic_event_observations = 1
        AND d.disclosure_consent_id = (SELECT latest.disclosure_consent_id FROM gmail_disclosure_consents latest
          WHERE latest.connector_id = credential.connector_id AND latest.household_id = $householdId AND latest.owner_id = $ownerId
          ORDER BY latest.accepted_at DESC, latest.disclosure_consent_id DESC LIMIT 1))
    UNION ALL
    SELECT 'outlook' AS source, e.import_batch_id, e.source_artifact_id, m.source_account_id,
      m.encrypted_preview_json, m.created_at AS imported_at, m.provider_received_at AS provider_timestamp,
      a.captured_at, mapping.amazon_account_label
    FROM outlook_automatic_event_observations e
    JOIN outlook_message_imports m ON m.import_batch_id = e.import_batch_id
    JOIN source_artifacts a ON a.artifact_id = e.source_artifact_id
    JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
    JOIN outlook_connector_credentials credential ON credential.source_account_id = m.source_account_id
    JOIN source_accounts account ON account.source_account_id = m.source_account_id
    JOIN entity_registry account_entity ON account_entity.entity_ref = account.entity_ref
    JOIN source_connectors connector ON connector.connector_id = credential.connector_id
    JOIN entity_registry connector_entity ON connector_entity.entity_ref = connector.entity_ref
    JOIN outlook_amazon_account_mappings mapping ON mapping.source_account_id = m.source_account_id
      AND mapping.connector_id = credential.connector_id
    JOIN entity_registry mapping_entity ON mapping_entity.entity_ref = mapping.mapping_ref
    WHERE e.matched_order_ref = $orderRef AND e.correlation_state = 'matched_unverified'
      AND e.state = 'captured_unverified' AND m.state = 'preview'
      AND e.household_id = $householdId AND e.owner_id = $ownerId
      AND m.household_id = $householdId AND m.owner_id = $ownerId
      AND credential.household_id = $householdId AND credential.owner_id = $ownerId AND credential.status = 'connected'
      AND account.enabled = 1 AND connector.provider = 'microsoft-graph-outlook'
      AND connector.status NOT IN ('revoked', 'blocked')
      AND mapping.household_id = $householdId AND mapping.owner_id = $ownerId AND mapping.state = 'active'
      AND a.source_account_id = m.source_account_id AND a.import_batch_id = m.import_batch_id
      AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
      AND ae.household_id = $householdId AND ae.owner_id = $ownerId AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
      AND account_entity.household_id = $householdId AND account_entity.owner_id = $ownerId
      AND account_entity.share_scope = 'private' AND account_entity.deleted_at IS NULL
      AND connector_entity.household_id = $householdId AND connector_entity.owner_id = $ownerId
      AND connector_entity.share_scope = 'private' AND connector_entity.deleted_at IS NULL
      AND mapping_entity.household_id = $householdId AND mapping_entity.owner_id = $ownerId
      AND mapping_entity.share_scope = 'private' AND mapping_entity.deleted_at IS NULL
      AND EXISTS (SELECT 1 FROM consents c WHERE c.household_id = $householdId AND c.user_id = $ownerId
        AND c.resource_ref = connector.entity_ref AND c.consent_type = 'source_connector' AND c.revoked_at IS NULL)
      AND EXISTS (SELECT 1 FROM outlook_disclosure_consents d WHERE d.connector_id = credential.connector_id
        AND d.household_id = $householdId AND d.owner_id = $ownerId AND d.disclosure_version = 'microsoft-graph-mail-read-v2'
        AND d.automatic_event_observations = 1
        AND d.disclosure_consent_id = (SELECT latest.disclosure_consent_id FROM outlook_disclosure_consents latest
          WHERE latest.connector_id = credential.connector_id AND latest.household_id = $householdId AND latest.owner_id = $ownerId
          ORDER BY latest.accepted_at DESC, latest.disclosure_consent_id DESC LIMIT 1))
  )
  SELECT mailbox_events.* FROM mailbox_events
    JOIN purchase_amazon_source_mappings event_mapping ON event_mapping.source_account_id = mailbox_events.source_account_id
      AND event_mapping.household_id = $householdId AND event_mapping.owner_id = $ownerId AND event_mapping.state = 'active'
    JOIN purchase_orders order_row ON order_row.order_ref = $orderRef
    JOIN entity_registry order_entity ON order_entity.entity_ref = order_row.order_ref
    JOIN purchase_import_reviews review ON review.review_ref = order_row.review_ref
    JOIN entity_registry review_entity ON review_entity.entity_ref = review.review_ref
    JOIN source_artifacts order_artifact ON order_artifact.artifact_id = review.source_artifact_id
    JOIN entity_registry order_artifact_entity ON order_artifact_entity.entity_ref = order_artifact.entity_ref
    JOIN purchase_amazon_source_mappings order_mapping ON order_mapping.source_account_id = order_artifact.source_account_id
      AND order_mapping.household_id = $householdId AND order_mapping.owner_id = $ownerId
      AND order_mapping.state = 'active' AND order_mapping.account_key = event_mapping.account_key
  WHERE order_row.household_id = $householdId AND order_row.owner_id = $ownerId
    AND order_row.review_state IN ('pending_review', 'confirmed')
    AND order_entity.household_id = $householdId AND order_entity.owner_id = $ownerId
    AND order_entity.share_scope = 'private' AND order_entity.deleted_at IS NULL
    AND review.household_id = $householdId AND review.owner_id = $ownerId
    AND review_entity.household_id = $householdId AND review_entity.owner_id = $ownerId
    AND review_entity.share_scope = 'private' AND review_entity.deleted_at IS NULL
    AND order_artifact.malware_scan_status = 'clean' AND order_artifact.retention_state IN ('active', 'retained')
    AND order_artifact_entity.household_id = $householdId AND order_artifact_entity.owner_id = $ownerId
    AND order_artifact_entity.share_scope = 'private' AND order_artifact_entity.deleted_at IS NULL
  ORDER BY COALESCE(mailbox_events.provider_timestamp, mailbox_events.imported_at), mailbox_events.import_batch_id`)
    .all({ orderRef, householdId: principal.householdId, ownerId: principal.userId });

  const orderItems = includeItemMatches ? await Promise.all(db.prepare(`SELECT i.item_ref, i.encrypted_observation_json
    FROM purchase_order_items i JOIN entity_registry e ON e.entity_ref = i.item_ref
    WHERE i.order_ref = ? AND i.household_id = ? AND i.owner_id = ? AND e.deleted_at IS NULL
      AND e.household_id = ? AND e.owner_id = ? AND e.share_scope = 'private'
    ORDER BY i.ordinal, i.item_ref`).all(orderRef, principal.householdId, principal.userId, principal.householdId, principal.userId)
    .map(async (item) => {
      const observation = await openPayloadJson(crypto, item.encrypted_observation_json, principal, item.item_ref, 'purchase_item_observation');
      return {
        itemRef: item.item_ref,
        asin: {
          value: typeof observation?.asin?.value === 'string' ? observation.asin.value : null,
          status: typeof observation?.asin?.status === 'string' ? observation.asin.status : 'unknown',
        },
      };
    })) : [];

  const observations = [];
  for (const row of rows) {
    const purpose = row.source === 'gmail' ? 'gmail.import.preview' : 'outlook.import.preview';
    const preview = await openPayloadJson(crypto, row.encrypted_preview_json, principal, row.import_batch_id, purpose);
    const candidate = preview?.observations?.[0]?.amazonEventCandidate ?? preview?.observations?.[0]?.returnReceiptCandidate;
    if (!candidate || candidate.sourceTrust !== 'unverified' || candidate.canonicalEffects?.value !== false ||
        (candidate.coverageStatus !== undefined && candidate.coverageStatus !== 'unknown') ||
        candidate.orderReference?.value !== orderReference) continue;
    const receipt = candidate.kind === 'carrier_return_receipt_candidate';
    if (!receipt && candidate.kind !== 'amazon_message_event_candidate') continue;
    const itemReference = candidate.itemReference && candidate.itemReference.kind === 'asin' ? {
      kind: 'asin', value: candidate.itemReference.value ?? null, status: candidate.itemReference.status ?? 'unknown',
    } : null;
    const event = {
      state: 'matched_unverified',
      source: row.source,
      adapterVersion: candidate.adapterVersion,
      artifactId: row.source_artifact_id,
      capturedAt: row.captured_at,
      importedAt: row.imported_at,
      providerTimestamp: row.provider_timestamp,
      accountLabel: row.amazon_account_label,
      coverage: 'unknown',
      eventType: candidate.eventType ?? { value: 'return', status: 'unverified' },
      eventDate: candidate.eventDate ?? {
        value: typeof candidate.receiptTimestamp?.value === 'string' ? candidate.receiptTimestamp.value.slice(0, 10) : null,
        status: candidate.receiptTimestamp?.status ?? 'unknown',
      },
      returnAuthorizedOn: candidate.returnAuthorizedOn ?? { value: null, status: 'unknown', reason: 'return_authorized_on_not_extracted' },
      returnCompletionDeadline: candidate.returnCompletionDeadline ?? { value: null, status: 'unknown', reason: 'return_completion_deadline_not_extracted' },
      refundAmount: candidate.refundAmount ?? { value: null, status: 'unknown' },
      carrier: candidate.carrier ?? { value: null, status: 'unknown' },
      trackingIdentifier: candidate.trackingIdentifier ?? { value: null, status: 'unknown' },
      returnEligibility: candidate.returnEligibility ?? { value: null, status: 'unknown' },
      eligibleReturnMethods: candidate.eligibleReturnMethods ?? { value: null, status: 'unknown' },
      ...(receipt ? { receiptTimestamp: candidate.receiptTimestamp, receiptLocation: candidate.receiptLocation } : {}),
      canonicalEffects: false,
      ...(itemReference ? { itemReference } : {}),
    };
    if (includeItemMatches && ['delivery', 'return'].includes(event.eventType?.value)) {
      event.itemMatch = matchLifecycleItemReference(itemReference, orderItems);
    }
    observations.push(event);
  }
  return observations;
}

export async function listPurchaseItems(db, session, crypto, orderRef) {
  assertCrypto(crypto);
  const principal = principalFor(db, session);
  requireOwnedEntity(db, principal, orderRef);
  const order = db.prepare('SELECT review_ref FROM purchase_orders WHERE order_ref = ? AND household_id = ?').get(orderRef, principal.householdId);
  if (!order) throw new NotFoundError();
  requireOwnedEntity(db, principal, order.review_ref);
  const rows = db.prepare(`SELECT i.item_ref, i.ordinal, i.decision_state, i.decided_at, e.version, i.encrypted_observation_json
    FROM purchase_order_items i JOIN entity_registry e ON e.entity_ref = i.item_ref
    WHERE i.order_ref = ? AND i.household_id = ? AND e.deleted_at IS NULL ORDER BY i.ordinal, i.item_ref`).all(orderRef, principal.householdId);
  const items = await Promise.all(rows.map(async (row) => ({
    itemRef: row.item_ref,
    version: row.version,
    ordinal: row.ordinal,
    decisionState: row.decision_state,
    decidedAt: row.decided_at,
    observation: await openPayloadJson(crypto, row.encrypted_observation_json, principal, row.item_ref, 'purchase_item_observation'),
  })));
  const deadlines = await currentPurchaseItemDeadlines(db, principal, crypto, rows.map((row) => row.item_ref));
  return items.map((item) => ({ ...item, deadlineClaims: deadlines.get(item.itemRef) || [] }));
}

async function currentPurchaseItemDeadlines(db, principal, crypto, itemRefs) {
  if (!itemRefs.length) return new Map();
  const placeholders = itemRefs.map(() => '?').join(',');
  const rows = db.prepare(`SELECT d.event_ref, d.item_ref, d.deadline_kind, d.entity_version, d.source_evidence_ref, d.encrypted_fact_json, d.recorded_at, a.entity_ref AS evidence_entity_ref
    FROM purchase_item_deadline_events d
    JOIN entity_registry i ON i.entity_ref = d.item_ref
    JOIN source_artifacts sa ON sa.artifact_id = d.source_evidence_ref
    JOIN entity_registry a ON a.entity_ref = sa.entity_ref
    WHERE d.household_id = ? AND d.owner_id = ? AND d.item_ref IN (${placeholders})
      AND i.deleted_at IS NULL AND a.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM purchase_item_deadline_events newer
        WHERE newer.item_ref = d.item_ref AND newer.deadline_kind = d.deadline_kind AND newer.entity_version > d.entity_version)
    ORDER BY d.item_ref, d.deadline_kind`).all(principal.householdId, principal.userId, ...itemRefs);
  const grouped = new Map();
  await Promise.all(rows.map(async (row) => {
    requireOwnedEntity(db, principal, row.item_ref);
    requireOwnedEntity(db, principal, row.evidence_entity_ref);
    const claim = {
      kind: row.deadline_kind,
      version: row.entity_version,
      evidenceArtifactRef: row.source_evidence_ref,
      recordedAt: row.recorded_at,
      verification: 'owner_asserted',
      detail: await openPayloadJson(crypto, row.encrypted_fact_json, principal, row.event_ref, 'purchase_item_deadline'),
    };
    grouped.set(row.item_ref, [...(grouped.get(row.item_ref) || []), claim]);
  }));
  return grouped;
}

function ensurePurchaseDeadlineReviewAction(db, principal, { itemRef, kind, evidenceArtifactRef = null, version, now }) {
  const open = db.prepare(`SELECT action_id FROM actions
    WHERE subject_ref = ? AND kind = 'purchases.deadline_review'
      AND state IN ('proposed', 'open', 'acknowledged', 'deferred', 'ready_for_owner', 'blocked')
    ORDER BY created_at, action_id LIMIT 1`).get(itemRef);
  if (open) return open.action_id;

  const digest = createHash('sha256').update(`${itemRef}\0${kind}\0${version}`).digest('hex');
  const obligationKey = `purchase-deadline-review:${digest}`;
  const existing = db.prepare('SELECT action_id FROM actions WHERE obligation_key = ? AND subject_ref = ?').get(obligationKey, itemRef);
  if (existing) return existing.action_id;

  const action = createActionInTransaction(db, principal, {
    subjectRef: itemRef,
    obligationKey,
    kind: 'purchases.deadline_review',
    label: 'Review item return timing',
    priority: 2,
    sourceRef: evidenceArtifactRef,
    now,
  });
  return action.actionId;
}

function sourceArtifactForOrder(db, principal, orderRef) {
  return db.prepare(`SELECT sr.source_artifact_id
    FROM purchase_order_source_refs sr
    JOIN source_artifacts a ON a.artifact_id = sr.source_artifact_id
    JOIN entity_registry e ON e.entity_ref = a.entity_ref
    WHERE sr.order_ref = ? AND sr.household_id = ? AND sr.owner_id = ?
      AND e.household_id = ? AND e.owner_id = ? AND e.share_scope = 'private' AND e.deleted_at IS NULL
      AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
    ORDER BY CASE sr.match_state WHEN 'primary' THEN 0 WHEN 'duplicate' THEN 1 ELSE 2 END,
      a.captured_at DESC, sr.source_ref_id DESC LIMIT 1`)
    .get(orderRef, principal.householdId, principal.userId, principal.householdId, principal.userId)?.source_artifact_id ?? null;
}

function dismissPurchaseDeadlineReviewActions(db, principal, itemRef, decisionVersion, now) {
  const rows = db.prepare(`SELECT a.action_id, e.version
    FROM actions a JOIN entity_registry e ON e.entity_ref = a.action_id
    WHERE a.subject_ref = ? AND a.kind = 'purchases.deadline_review'
      AND a.state IN ('proposed', 'open', 'acknowledged', 'deferred')
      AND e.household_id = ? AND e.owner_id = ? AND e.deleted_at IS NULL`)
    .all(itemRef, principal.householdId, principal.userId);
  for (const action of rows) {
    const clientActionId = `purchase-keep-${createHash('sha256').update(`${itemRef}\0${action.action_id}\0${decisionVersion}`).digest('hex').slice(0, 32)}`;
    transitionAction(db, principal, action.action_id, {
      expectedVersion: action.version,
      clientActionId,
      command: 'dismiss',
      reasonCode: 'other',
      now,
    });
  }
}

function registerPurchaseDeadline(db, principal, {
  obligationRef, kind, date, timezone, evidenceArtifactRef, policyVersion = null, basisEventRef = null, now,
}) {
  const deadlineRef = randomUUID();
  const deadlineId = randomUUID();
  registerEntity(db, principal, {
    entityRef: deadlineRef, moduleId: 'platform', entityType: 'deadline', now,
  });
  db.prepare(`INSERT INTO deadlines
    (deadline_id, entity_ref, obligation_ref, deadline_kind, date_kind, local_date, instant_utc, timezone,
     basis_event_ref, policy_version, evidence_ref, confidence, verification_status, state, version, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'local_date', ?, NULL, ?, ?, ?, ?, 1, 'confirmed', 'active', 1, ?, ?)`)
    .run(deadlineId, deadlineRef, obligationRef, kind, date, timezone, basisEventRef, policyVersion, evidenceArtifactRef, now, now);
  const eventId = randomUUID();
  insertOutboxEvent(db, {
    eventId,
    type: 'deadline.changed',
    schemaVersion: 1,
    householdId: principal.householdId,
    subjectRef: deadlineRef,
    ownerId: principal.userId,
    occurredAt: now,
    recordedAt: now,
    sourceRef: evidenceArtifactRef,
    correlationId: randomUUID(),
    payload: { entity_ref: deadlineRef, version: 1, status: 'active' },
  });
  return deadlineRef;
}

function createReturnDecisionReminderInTransaction(db, principal, row, now) {
  const sourceDeadlineRef = registerPurchaseDeadline(db, principal, {
    obligationRef: row.item_ref,
    kind: 'return_deadline',
    date: row.confirmed_return_deadline_date,
    timezone: row.confirmed_return_deadline_timezone,
    evidenceArtifactRef: row.confirmed_return_deadline_evidence_ref,
    now,
  });
  const actionDeadlineRef = registerPurchaseDeadline(db, principal, {
    obligationRef: row.item_ref,
    kind: RETURN_DECISION_ACTION_DATE_KIND,
    date: row.return_decision_action_date,
    timezone: row.confirmed_return_deadline_timezone,
    evidenceArtifactRef: row.confirmed_return_deadline_evidence_ref,
    basisEventRef: sourceDeadlineRef,
    policyVersion: `return-decision-buffer-v1:${RETURN_DECISION_BUFFER_DAYS}d`,
    now,
  });
  const keyDigest = createHash('sha256')
    .update(`${row.item_ref}\0${row.confirmed_return_deadline_date}\0${row.confirmed_return_deadline_evidence_ref}`)
    .digest('hex');
  const action = createActionInTransaction(db, principal, {
    subjectRef: row.item_ref,
    obligationKey: `purchase-return-decision:${keyDigest}`,
    kind: 'purchases.return_decision_reminder',
    label: 'Decide about this item',
    priority: 1,
    dueRef: actionDeadlineRef,
    sourceRef: row.confirmed_return_deadline_evidence_ref,
    now,
  });
  return { actionId: action.actionId, sourceDeadlineRef, actionDeadlineRef };
}

/** Create due owner tasks only from exact confirmed source dates; worker replay is idempotent. */
export function schedulePurchaseReturnDecisionReminders(db, {
  now = new Date().toISOString(), limit = 500,
} = {}) {
  assertTime(now);
  if (!Number.isInteger(limit) || limit < 1 || limit > 5000) throw new RangeError('Invalid purchase return reminder batch size');
  const today = now.slice(0, 10);
  const candidates = db.prepare(`SELECT i.item_ref, i.household_id, i.owner_id, i.order_ref,
      i.confirmed_return_deadline_date, i.confirmed_return_deadline_timezone,
      i.confirmed_return_deadline_evidence_ref, i.return_decision_action_date,
      ie.version AS item_version
    FROM purchase_order_items i
    JOIN purchase_orders o ON o.order_ref = i.order_ref AND o.household_id = i.household_id AND o.owner_id = i.owner_id
    JOIN entity_registry ie ON ie.entity_ref = i.item_ref AND ie.household_id = i.household_id
      AND ie.owner_id = i.owner_id AND ie.deleted_at IS NULL
    JOIN source_artifacts sa ON sa.artifact_id = i.confirmed_return_deadline_evidence_ref
    JOIN entity_registry se ON se.entity_ref = sa.entity_ref AND se.household_id = i.household_id
      AND se.owner_id = i.owner_id AND se.share_scope = 'private' AND se.deleted_at IS NULL
    JOIN encrypted_artifact_blobs b ON b.artifact_id = sa.artifact_id AND b.household_id = i.household_id
      AND b.owner_id = i.owner_id AND b.storage_state = 'present'
    WHERE i.deadline_review_status = 'confirmed' AND i.confirmed_return_deadline_date IS NOT NULL
      AND i.return_decision_action_date <= ? AND i.decision_state = 'undecided' AND o.review_state = 'confirmed'
      AND sa.malware_scan_status = 'clean' AND sa.retention_state IN ('active', 'retained')
      AND NOT EXISTS (SELECT 1 FROM actions a WHERE a.subject_ref = i.item_ref AND a.kind = 'purchases.return_decision_reminder')
    ORDER BY i.return_decision_action_date, i.item_ref LIMIT ?`).all(today, limit);
  let created = 0;
  for (const row of candidates) {
    const principal = resolvePrincipal(db, { householdId: row.household_id, userId: row.owner_id });
    const create = db.transaction(() => {
      const current = db.prepare(`SELECT i.item_ref, i.household_id, i.owner_id, i.decision_state,
          i.deadline_review_status, i.confirmed_return_deadline_date, i.confirmed_return_deadline_timezone,
          i.confirmed_return_deadline_evidence_ref, i.return_decision_action_date, o.review_state
        FROM purchase_order_items i JOIN purchase_orders o ON o.order_ref = i.order_ref
          AND o.household_id = i.household_id AND o.owner_id = i.owner_id
        WHERE i.item_ref = ? AND i.household_id = ? AND i.owner_id = ?`)
        .get(row.item_ref, row.household_id, row.owner_id);
      if (!current || current.decision_state !== 'undecided' || current.deadline_review_status !== 'confirmed' ||
          current.review_state !== 'confirmed' || current.return_decision_action_date > today ||
          current.confirmed_return_deadline_date !== row.confirmed_return_deadline_date ||
          current.confirmed_return_deadline_evidence_ref !== row.confirmed_return_deadline_evidence_ref) return false;
      const exists = db.prepare(`SELECT 1 FROM actions
        WHERE subject_ref = ? AND kind = 'purchases.return_decision_reminder' LIMIT 1`).get(row.item_ref);
      if (exists) return false;
      createReturnDecisionReminderInTransaction(db, principal, current, now);
      return true;
    });
    if (create.immediate()) created += 1;
  }
  return { considered: candidates.length, created };
}

function dismissPurchaseReturnDecisionReminders(db, principal, itemRef, decisionVersion, now) {
  const rows = db.prepare(`SELECT a.action_id, e.version
    FROM actions a JOIN entity_registry e ON e.entity_ref = a.action_id
    WHERE a.subject_ref = ? AND a.kind = 'purchases.return_decision_reminder'
      AND a.state IN ('proposed', 'open', 'acknowledged', 'deferred')
      AND e.household_id = ? AND e.owner_id = ? AND e.deleted_at IS NULL`)
    .all(itemRef, principal.householdId, principal.userId);
  for (const action of rows) {
    const clientActionId = `purchase-decision-${createHash('sha256')
      .update(`${itemRef}\0${action.action_id}\0${decisionVersion}`).digest('hex').slice(0, 32)}`;
    transitionAction(db, principal, action.action_id, {
      expectedVersion: action.version,
      clientActionId,
      command: 'dismiss',
      reasonCode: 'other',
      now,
    });
  }
}

function pageLimit(limit = 100) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new RangeError('Purchase page size must be between 1 and 100');
  return limit;
}

function assertSafeEvidenceLocator(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 240) throw new TypeError('A short source locator is required');
  if (/\b(?:password|passwd|passcode|passphrase|otp|one[- ]time password|verification code|security code|pin|cvv|cvc|credential|secret|token|cookie)\b/i.test(value)) {
    throw new TypeError('Source locator cannot contain credential or payment secret details');
  }
  const digitRuns = value.match(/(?:\d[ -]?){13,19}/g) || [];
  for (const run of digitRuns) {
    const digits = run.replace(/\D/g, '');
    if (digits.length < 13 || digits.length > 19) continue;
    let sum = 0;
    for (let index = 0; index < digits.length; index += 1) {
      let digit = Number(digits[digits.length - 1 - index]);
      if (index % 2 === 1) { digit *= 2; if (digit > 9) digit -= 9; }
      sum += digit;
    }
    if (sum % 10 === 0) throw new TypeError('Source locator cannot contain payment card details');
  }
}

function assertSafeDecisionReason(value) {
  if (/\b(?:password|passwd|passcode|passphrase|otp|one[- ]time password|verification code|security code|pin|cvv|cvc|credential|secret|token|cookie|card number|account number|routing number)\b/i.test(value)) {
    throw new TypeError('Decision reason cannot contain credentials or payment identifiers');
  }
  const digitRuns = value.match(/(?:\d[ -]?){13,19}/g) || [];
  for (const run of digitRuns) {
    const digits = run.replace(/\D/g, '');
    if (digits.length < 13 || digits.length > 19) continue;
    let sum = 0;
    for (let index = 0; index < digits.length; index += 1) {
      let digit = Number(digits[digits.length - 1 - index]);
      if (index % 2 === 1) { digit *= 2; if (digit > 9) digit -= 9; }
      sum += digit;
    }
    if (sum % 10 === 0) throw new TypeError('Decision reason cannot contain payment card details');
  }
}

function validatePurchaseCursor(cursor, kind) {
  if (cursor === null || cursor === undefined) return null;
  const reference = kind === 'order' ? cursor.orderRef : cursor.itemRef;
  if (!cursor || !Number.isSafeInteger(cursor.ordinal) || cursor.ordinal < 0 || !UUID.test(reference ?? '')) throw new TypeError(`Invalid purchase ${kind} cursor`);
  return { ordinal: cursor.ordinal, reference };
}

export async function listPurchaseOrderPage(db, session, crypto, reviewRef, { limit = 100, cursor = null } = {}) {
  assertCrypto(crypto);
  const principal = principalFor(db, session);
  requireOwnedEntity(db, principal, reviewRef);
  const checkedLimit = pageLimit(limit);
  const checkedCursor = validatePurchaseCursor(cursor, 'order');
  let rows;
  if (checkedCursor) {
    const anchor = db.prepare(`SELECT ordinal FROM purchase_orders WHERE order_ref = ? AND review_ref = ? AND household_id = ? AND owner_id = ?`)
      .get(checkedCursor.reference, reviewRef, principal.householdId, principal.userId);
    if (!anchor || anchor.ordinal !== checkedCursor.ordinal) throw new NotFoundError();
    rows = db.prepare(`SELECT o.order_ref, o.review_state, o.reviewed_at, o.ordinal, e.version,
        o.automatic_source_kind, o.automatic_source_observed_at, o.encrypted_observation_json
      FROM purchase_orders o JOIN entity_registry e ON e.entity_ref = o.order_ref
      WHERE o.review_ref = ? AND o.household_id = ? AND o.owner_id = ?
        AND e.household_id = ? AND e.owner_id = ? AND e.share_scope = 'private' AND e.deleted_at IS NULL
        AND (o.ordinal > ? OR (o.ordinal = ? AND o.order_ref > ?))
      ORDER BY o.ordinal, o.order_ref LIMIT ?`).all(reviewRef, principal.householdId, principal.userId,
      principal.householdId, principal.userId,
      checkedCursor.ordinal, checkedCursor.ordinal, checkedCursor.reference, checkedLimit + 1);
  } else {
    rows = db.prepare(`SELECT o.order_ref, o.review_state, o.reviewed_at, o.ordinal, e.version,
        o.automatic_source_kind, o.automatic_source_observed_at, o.encrypted_observation_json
      FROM purchase_orders o JOIN entity_registry e ON e.entity_ref = o.order_ref
      WHERE o.review_ref = ? AND o.household_id = ? AND o.owner_id = ?
        AND e.household_id = ? AND e.owner_id = ? AND e.share_scope = 'private' AND e.deleted_at IS NULL
      ORDER BY o.ordinal, o.order_ref LIMIT ?`).all(reviewRef, principal.householdId, principal.userId,
      principal.householdId, principal.userId, checkedLimit + 1);
  }
  const hasMore = rows.length > checkedLimit;
  if (hasMore) rows = rows.slice(0, checkedLimit);
  const orders = await Promise.all(rows.map(async (row) => {
    const sourceEvidence = db.prepare(`SELECT sr.source_artifact_id, sr.match_state, a.captured_at
      FROM purchase_order_source_refs sr
      JOIN source_artifacts a ON a.artifact_id = sr.source_artifact_id
      JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
      WHERE sr.order_ref = ? AND sr.household_id = ? AND sr.owner_id = ?
        AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
        AND ae.household_id = ? AND ae.owner_id = ? AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
      ORDER BY CASE sr.match_state WHEN 'primary' THEN 0 WHEN 'duplicate' THEN 1 WHEN 'conflicting' THEN 2 ELSE 3 END,
        a.captured_at, sr.source_ref_id`)
      .all(row.order_ref, principal.householdId, principal.userId, principal.householdId, principal.userId);
    const observation = await openPayloadJson(crypto, row.encrypted_observation_json, principal, row.order_ref, 'purchase_order_observation');
    const preparedPaymentRecommendation = row.review_state === 'confirmed'
      ? await getPurchasePaymentRecommendation(db, principal, crypto, row.order_ref) : null;
    return {
      orderRef: row.order_ref,
      version: row.version,
      ordinal: row.ordinal,
      reviewState: row.review_state,
      reviewedAt: row.reviewed_at,
      automaticSourceKind: row.automatic_source_kind,
      automaticSourceObservedAt: row.automatic_source_observed_at,
      ownerConfirmationRequired: row.review_state === 'pending_review' && row.automatic_source_observed_at === null,
      observation,
      paymentRecommendation: preparedPaymentRecommendation ? {
        state: preparedPaymentRecommendation.state,
        candidateCount: preparedPaymentRecommendation.suggestion?.state === 'ambiguous' ? preparedPaymentRecommendation.suggestion.candidateCount : null,
        reason: preparedPaymentRecommendation.suggestion?.reason ?? null,
        evaluatedAt: preparedPaymentRecommendation.evaluatedAt,
        currentness: preparedPaymentRecommendation.orderVersion === row.version ? 'worker_snapshot' : 'order_changed',
        ownerConfirmationRequired: preparedPaymentRecommendation.ownerConfirmationRequired,
      } : null,
      sourceCount: sourceEvidence.length,
      sourceEvidence: sourceEvidence.map((source) => ({ artifactId: source.source_artifact_id, matchState: source.match_state, capturedAt: source.captured_at })),
      lifecycleObservations: await listMatchedMailboxLifecycleObservations(db, principal, crypto, row.order_ref, observation),
    };
  }));
  const last = rows.at(-1);
  return { orders, hasMore, nextCursor: hasMore && last ? { ordinal: last.ordinal, orderRef: last.order_ref } : null };
}

export async function listPurchaseItemPage(db, session, crypto, reviewRef, orderRef, { limit = 100, cursor = null } = {}) {
  assertCrypto(crypto);
  const principal = principalFor(db, session);
  requireOwnedEntity(db, principal, reviewRef);
  requireOwnedEntity(db, principal, orderRef);
  const order = db.prepare('SELECT review_ref, encrypted_observation_json FROM purchase_orders WHERE order_ref = ? AND household_id = ? AND owner_id = ?').get(orderRef, principal.householdId, principal.userId);
  if (!order || order.review_ref !== reviewRef) throw new NotFoundError();
  const checkedLimit = pageLimit(limit);
  const checkedCursor = validatePurchaseCursor(cursor, 'item');
  let rows;
  if (checkedCursor) {
    const anchor = db.prepare(`SELECT ordinal FROM purchase_order_items WHERE item_ref = ? AND order_ref = ? AND household_id = ? AND owner_id = ?`)
      .get(checkedCursor.reference, orderRef, principal.householdId, principal.userId);
    if (!anchor || anchor.ordinal !== checkedCursor.ordinal) throw new NotFoundError();
    rows = db.prepare(`SELECT i.item_ref, i.ordinal, i.decision_state, i.decided_at, e.version, i.encrypted_observation_json
      FROM purchase_order_items i JOIN entity_registry e ON e.entity_ref = i.item_ref
      WHERE i.order_ref = ? AND i.household_id = ? AND i.owner_id = ? AND e.deleted_at IS NULL
        AND (i.ordinal > ? OR (i.ordinal = ? AND i.item_ref > ?))
      ORDER BY i.ordinal, i.item_ref LIMIT ?`).all(orderRef, principal.householdId, principal.userId,
      checkedCursor.ordinal, checkedCursor.ordinal, checkedCursor.reference, checkedLimit + 1);
  } else {
    rows = db.prepare(`SELECT i.item_ref, i.ordinal, i.decision_state, i.decided_at, e.version, i.encrypted_observation_json
      FROM purchase_order_items i JOIN entity_registry e ON e.entity_ref = i.item_ref
      WHERE i.order_ref = ? AND i.household_id = ? AND i.owner_id = ? AND e.deleted_at IS NULL
      ORDER BY i.ordinal, i.item_ref LIMIT ?`).all(orderRef, principal.householdId, principal.userId, checkedLimit + 1);
  }
  const hasMore = rows.length > checkedLimit;
  if (hasMore) rows = rows.slice(0, checkedLimit);
  const items = await Promise.all(rows.map(async (row) => ({
    itemRef: row.item_ref,
    version: row.version,
    ordinal: row.ordinal,
    decisionState: row.decision_state,
    decidedAt: row.decided_at,
    observation: await openPayloadJson(crypto, row.encrypted_observation_json, principal, row.item_ref, 'purchase_item_observation'),
  })));
  const orderObservation = await openPayloadJson(crypto, order.encrypted_observation_json, principal, orderRef, 'purchase_order_observation');
  const lifecycle = await listMatchedMailboxLifecycleObservations(db, principal, crypto, orderRef, orderObservation, { includeItemMatches: true });
  const deadlines = await currentPurchaseItemDeadlines(db, principal, crypto, rows.map((row) => row.item_ref));
  const itemsWithDeadlines = items.map((item) => {
    const deliveryCandidates = lifecycle.filter((event) => event.eventType?.value === 'delivery' &&
      event.itemMatch?.state === 'matched_unverified' && event.itemMatch.itemRef === item.itemRef);
    return {
      ...item,
      deadlineClaims: deadlines.get(item.itemRef) || [],
      ...(deliveryCandidates.length ? { deliveryCandidates } : {}),
    };
  });
  const last = rows.at(-1);
  return { items: itemsWithDeadlines, hasMore, nextCursor: hasMore && last ? { ordinal: last.ordinal, itemRef: last.item_ref } : null };
}

export async function recordPurchaseItemDeadline(db, session, crypto, {
  itemRef,
  expectedVersion,
  clientActionId,
  kind,
  date,
  dateBasis,
  timezone = null,
  evidenceArtifactRef,
  evidenceLocator,
  now = new Date().toISOString(),
}) {
  assertCrypto(crypto);
  assertTime(now);
  if (!SAFE_CLIENT_ACTION.test(clientActionId ?? '')) throw new TypeError('Stable clientActionId is required');
  if (!PURCHASE_DEADLINE_KINDS.has(kind)) throw new TypeError('Unsupported purchase deadline kind');
  if (typeof date !== 'string' || !isDateOnly(date)) throw new TypeError('An exact local date is required');
  if (!PURCHASE_DEADLINE_BASES.has(dateBasis)) throw new TypeError('A date basis is required');
  if (timezone !== null) {
    if (typeof timezone !== 'string' || timezone.length > 80) throw new TypeError('Timezone must be an IANA timezone or unknown');
    try { new Intl.DateTimeFormat('en-US', { timeZone: timezone }); } catch { throw new TypeError('Timezone must be a valid IANA timezone or unknown'); }
  }
  assertSafeEvidenceLocator(evidenceLocator);
  const principal = principalFor(db, session);
  const row = db.prepare(`SELECT i.order_ref, o.review_state FROM purchase_order_items i
    JOIN purchase_orders o ON o.order_ref = i.order_ref WHERE i.item_ref = ? AND i.household_id = ? AND i.owner_id = ?`)
    .get(itemRef, principal.householdId, principal.userId);
  if (!row) throw new NotFoundError();
  const entity = requireOwnedEntity(db, principal, itemRef);
  requireOwnedEntity(db, principal, row.order_ref);
  if (entity.owner_id !== principal.userId || entity.share_scope !== 'private' || row.review_state !== 'confirmed') throw new NotFoundError();
  const evidence = ownedCleanEvidenceArtifact(db, principal, evidenceArtifactRef);
  const eventRef = randomUUID();
  const detail = {
    date,
    dateBasis,
    timezone,
    sourceLocator: evidenceLocator.trim(),
    authority: 'owner_assertion',
    verification: 'owner_asserted',
  };
  const encryptedFact = await sealPayloadJson(crypto, detail, principal, eventRef, 'purchase_item_deadline');
  return applyVersionedCommand(db, principal, {
    entityRef: itemRef,
    expectedVersion,
    clientActionId,
    actionType: 'purchases.item.deadline_observed',
    eventType: 'purchases.item.deadline_observed',
    sourceRef: evidenceArtifactRef,
    eventPayload: { item_ref: itemRef, deadline_kind: kind, verification_status: 'owner_asserted' },
    now,
  }, ({ db: tx }) => {
    const current = tx.prepare(`SELECT o.review_state FROM purchase_order_items i JOIN purchase_orders o ON o.order_ref = i.order_ref
      WHERE i.item_ref = ? AND i.household_id = ? AND i.owner_id = ?`).get(itemRef, principal.householdId, principal.userId);
    if (!current || current.review_state !== 'confirmed') throw new NotFoundError();
    const currentEvidence = ownedCleanEvidenceArtifact(tx, principal, evidenceArtifactRef);
    if (currentEvidence.artifact_id !== evidence.artifact_id) throw new NotFoundError();
    tx.prepare(`INSERT INTO purchase_item_deadline_events
      (event_ref, household_id, owner_id, item_ref, deadline_kind, entity_version, source_evidence_ref, encrypted_fact_json, recorded_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(eventRef, principal.householdId, principal.userId, itemRef, kind, expectedVersion + 1, evidenceArtifactRef, encryptedFact, now);
    const reviewActionRef = ensurePurchaseDeadlineReviewAction(tx, principal, {
      itemRef, kind, evidenceArtifactRef, version: expectedVersion + 1, now,
    });
    return { result: { itemRef, deadlineKind: kind, verification: 'owner_asserted', evidenceArtifactRef, reviewActionRef } };
  });
}

export function confirmPurchaseOrder(db, session, {
  orderRef, expectedVersion, clientActionId, now = new Date().toISOString(),
}) {
  assertTime(now);
  if (!SAFE_CLIENT_ACTION.test(clientActionId ?? '')) throw new TypeError('Stable clientActionId is required');
  const principal = principalFor(db, session);
  const row = db.prepare('SELECT review_ref, review_state FROM purchase_orders WHERE order_ref = ? AND household_id = ?').get(orderRef, principal.householdId);
  if (!row) throw new NotFoundError();
  requireOwnedEntity(db, principal, row.review_ref);
  return applyVersionedCommand(db, principal, {
    entityRef: orderRef,
    expectedVersion,
    clientActionId,
    actionType: 'purchases.order.confirmed',
    eventType: 'purchases.order.reviewed',
    sourceRef: row.review_ref,
    eventPayload: { order_ref: orderRef, review_state: 'confirmed' },
    now,
  }, ({ db: tx }) => {
    const current = tx.prepare('SELECT review_state FROM purchase_orders WHERE order_ref = ?').get(orderRef);
    if (!current || current.review_state !== 'pending_review') throw new Error('Only a pending imported order can be confirmed');
    tx.prepare(`UPDATE purchase_orders SET review_state = 'confirmed', reviewed_at = ?, reviewed_by_user_id = ?, updated_at = ? WHERE order_ref = ?`)
      .run(now, principal.userId, now, orderRef);
    const sourceRef = sourceArtifactForOrder(tx, principal, orderRef);
    const items = tx.prepare(`SELECT i.item_ref, i.deadline_review_status, e.version
      FROM purchase_order_items i JOIN entity_registry e ON e.entity_ref = i.item_ref
      WHERE i.order_ref = ? AND i.household_id = ? AND i.owner_id = ? AND e.deleted_at IS NULL
      ORDER BY i.ordinal, i.item_ref`).all(orderRef, principal.householdId, principal.userId);
    for (const item of items) {
      if (item.deadline_review_status === 'confirmed') continue;
      ensurePurchaseDeadlineReviewAction(tx, principal, {
        itemRef: item.item_ref,
        kind: item.deadline_review_status,
        evidenceArtifactRef: sourceRef,
        version: item.version,
        now,
      });
    }
    const reviewState = updateAggregateReviewState(tx, row.review_ref, now);
    return { result: { orderRef, reviewState: 'confirmed', aggregateReviewState: reviewState, deadlineReviewCount: items.filter((item) => item.deadline_review_status !== 'confirmed').length } };
  });
}

export async function rejectPurchaseOrder(db, session, crypto, {
  orderRef, expectedVersion, clientActionId, reason, now = new Date().toISOString(),
}) {
  assertCrypto(crypto);
  assertTime(now);
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 2000) throw new TypeError('A rejection reason of 1–2000 characters is required');
  if (!SAFE_CLIENT_ACTION.test(clientActionId ?? '')) throw new TypeError('Stable clientActionId is required');
  const principal = principalFor(db, session);
  const row = db.prepare('SELECT review_ref, encrypted_observation_json FROM purchase_orders WHERE order_ref = ? AND household_id = ?').get(orderRef, principal.householdId);
  if (!row) throw new NotFoundError();
  const entity = requireOwnedEntity(db, principal, orderRef);
  requireOwnedEntity(db, principal, row.review_ref);
  const oldObservation = await openPayloadJson(crypto, row.encrypted_observation_json, principal, orderRef, 'purchase_order_observation');
  const updatedEnvelope = await sealPayloadJson(crypto, { ...oldObservation, ownerReview: { state: 'rejected', reason, reviewedAt: now } }, principal, orderRef, 'purchase_order_observation');
  return applyVersionedCommand(db, principal, {
    entityRef: orderRef,
    expectedVersion,
    clientActionId,
    actionType: 'purchases.order.rejected',
    eventType: 'purchases.order.reviewed',
    sourceRef: row.review_ref,
    eventPayload: { order_ref: orderRef, review_state: 'rejected' },
    now,
  }, ({ db: tx }) => {
    const current = tx.prepare('SELECT review_state FROM purchase_orders WHERE order_ref = ?').get(orderRef);
    if (!current || current.review_state !== 'pending_review') throw new Error('Only a pending imported order can be rejected');
    tx.prepare(`UPDATE purchase_orders SET encrypted_observation_json = ?, review_state = 'rejected', reviewed_at = ?, reviewed_by_user_id = ?, updated_at = ? WHERE order_ref = ?`)
      .run(updatedEnvelope, now, principal.userId, now, orderRef);
    const items = tx.prepare(`SELECT i.item_ref, e.version
      FROM purchase_order_items i JOIN entity_registry e ON e.entity_ref = i.item_ref
      WHERE i.order_ref = ? AND i.household_id = ? AND i.owner_id = ? AND e.deleted_at IS NULL`)
      .all(orderRef, principal.householdId, principal.userId);
    for (const item of items) dismissPurchaseDeadlineReviewActions(tx, principal, item.item_ref, item.version, now);
    const reviewState = updateAggregateReviewState(tx, row.review_ref, now);
    return { result: { orderRef, reviewState: 'rejected', aggregateReviewState: reviewState, priorVersion: entity.version } };
  });
}

export async function recordPurchaseItemDecision(db, session, crypto, {
  itemRef,
  expectedVersion,
  clientActionId,
  state,
  reason = null,
  sourceEvidenceRef = null,
  now = new Date().toISOString(),
}) {
  assertCrypto(crypto);
  assertTime(now);
  if (!UNIT_STATES.has(state) || state === 'undecided') throw new TypeError('An explicit keep, return, or exchange decision is required');
  if (!SAFE_CLIENT_ACTION.test(clientActionId ?? '')) throw new TypeError('Stable clientActionId is required');
  if (reason !== null && (typeof reason !== 'string' || reason.length > 2000)) throw new TypeError('Decision reason must be at most 2000 characters');
  const normalizedReason = reason === null ? null : reason.trim() || null;
  if (normalizedReason !== null) assertSafeDecisionReason(normalizedReason);
  const principal = principalFor(db, session);
  const row = db.prepare(`SELECT i.*, o.review_state AS order_review_state,
      o.automatic_source_kind AS automatic_source_kind, o.review_ref
    FROM purchase_order_items i JOIN purchase_orders o ON o.order_ref = i.order_ref
    WHERE i.item_ref = ? AND i.household_id = ?`).get(itemRef, principal.householdId);
  if (!row) throw new NotFoundError();
  const entity = requireOwnedEntity(db, principal, itemRef);
  requireOwnedEntity(db, principal, row.order_ref);
  requireOwnedEntity(db, principal, row.review_ref);
  if (!purchaseOrderAllowsItemDecision(row.order_review_state, row.automatic_source_kind)) {
    throw new Error('Item decisions require a pending supported observation or an owner-confirmed order');
  }
  if (sourceEvidenceRef !== null) {
    if (!UUID.test(sourceEvidenceRef)) throw new TypeError('sourceEvidenceRef must be an artifact ID');
    const evidence = db.prepare(`SELECT a.entity_ref FROM source_artifacts a WHERE a.artifact_id = ?`).get(sourceEvidenceRef);
    if (!evidence) throw new NotFoundError();
    requireOwnedEntity(db, principal, evidence.entity_ref);
  }
  const oldObservation = await openPayloadJson(crypto, row.encrypted_observation_json, principal, itemRef, 'purchase_item_observation');
  const reasonStatus = normalizedReason ? 'owner_asserted' : 'unknown';
  const decidedPayload = { ...oldObservation, ownerDecision: { state, reason: normalizedReason, reasonStatus, decidedAt: now, sourceEvidenceRef } };
  const updatedObservationEnvelope = await sealPayloadJson(crypto, decidedPayload, principal, itemRef, 'purchase_item_observation');
  const decisionRef = randomUUID();
  const decisionEnvelope = await sealPayloadJson(crypto, { state, reason: normalizedReason, reasonStatus, decidedAt: now, sourceEvidenceRef }, principal,
    decisionRef, 'purchase_item_decision');

  return applyVersionedCommand(db, principal, {
    entityRef: itemRef,
    expectedVersion,
    clientActionId,
    actionType: 'purchases.item.decision_recorded',
    eventType: 'purchases.item.decision_recorded',
    sourceRef: sourceEvidenceRef,
    eventPayload: { item_ref: itemRef, decision_state: state },
    now,
  }, ({ db: tx }) => {
    const currentOrder = tx.prepare(`SELECT o.review_state, o.automatic_source_kind
      FROM purchase_order_items i JOIN purchase_orders o ON o.order_ref = i.order_ref
      WHERE i.item_ref = ? AND i.household_id = ? AND i.owner_id = ?`)
      .get(itemRef, principal.householdId, principal.userId);
    if (!currentOrder || !purchaseOrderAllowsItemDecision(currentOrder.review_state, currentOrder.automatic_source_kind)) {
      throw new NotFoundError();
    }
    const decisionVersion = expectedVersion + 1;
    tx.prepare(`UPDATE purchase_order_items SET encrypted_observation_json = ?, decision_state = ?, decided_at = ?, decided_by_user_id = ?, updated_at = ? WHERE item_ref = ?`)
      .run(updatedObservationEnvelope, state, now, principal.userId, now, itemRef);
    tx.prepare(`INSERT INTO purchase_decision_history
      (decision_ref, household_id, owner_id, item_ref, decision_version, decision_state, encrypted_decision_json, source_evidence_ref, decided_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(decisionRef, principal.householdId, principal.userId, itemRef, decisionVersion, state, decisionEnvelope, sourceEvidenceRef, now);
    dismissPurchaseReturnDecisionReminders(tx, principal, itemRef, decisionVersion, now);
    let returnIntentRef = null;
    if (state === 'return' || state === 'exchange') {
      returnIntentRef = randomUUID();
      tx.prepare(`INSERT INTO purchase_return_intents
        (intent_ref, household_id, owner_id, item_ref, decision_ref, desired_outcome, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(returnIntentRef, principal.householdId, principal.userId, itemRef, decisionRef, state === 'return' ? 'refund' : 'exchange', now);
    }
    let deadlineReviewActionRef = null;
    if (state === 'keep') {
      dismissPurchaseDeadlineReviewActions(tx, principal, itemRef, decisionVersion, now);
    } else if (row.deadline_review_status !== 'confirmed') {
      deadlineReviewActionRef = ensurePurchaseDeadlineReviewAction(tx, principal, {
        itemRef,
        kind: row.deadline_review_status,
        evidenceArtifactRef: sourceArtifactForOrder(tx, principal, row.order_ref),
        version: decisionVersion,
        now,
      });
    }
    return { result: { itemRef, decisionRef, decisionState: state, returnIntentRef, deadlineReviewActionRef } };
  });
}

export async function getPurchaseDecisionHistory(db, session, crypto, itemRef) {
  assertCrypto(crypto);
  const principal = principalFor(db, session);
  requireOwnedEntity(db, principal, itemRef);
  const rows = db.prepare(`SELECT decision_ref, decision_version, decision_state, encrypted_decision_json, source_evidence_ref, decided_at
    FROM purchase_decision_history WHERE item_ref = ? AND household_id = ? ORDER BY decision_version`).all(itemRef, principal.householdId);
  return Promise.all(rows.map(async (row) => ({
    decisionRef: row.decision_ref,
    version: row.decision_version,
    state: row.decision_state,
    sourceEvidenceRef: row.source_evidence_ref,
    decidedAt: row.decided_at,
    detail: await openPayloadJson(crypto, row.encrypted_decision_json, principal, row.decision_ref, 'purchase_item_decision'),
  })));
}

export function listPurchaseReturnIntents(db, session, itemRef) {
  const principal = principalFor(db, session);
  requireOwnedEntity(db, principal, itemRef);
  return db.prepare(`SELECT intent_ref AS intentRef, decision_ref AS decisionRef, desired_outcome AS desiredOutcome,
    state, external_action_submitted AS externalActionSubmitted, merchant_return_ref AS merchantReturnRef, created_at AS createdAt,
    CASE WHEN decision_ref = (SELECT decision_ref FROM purchase_decision_history WHERE item_ref = ? ORDER BY decision_version DESC LIMIT 1) THEN 1 ELSE 0 END AS isCurrent
    FROM purchase_return_intents WHERE item_ref = ? AND household_id = ? ORDER BY created_at, intent_ref`).all(itemRef, itemRef, principal.householdId);
}

export async function listPurchaseReturnWorkspace(db, session, crypto) {
  assertCrypto(crypto);
  const principal = principalFor(db, session);
  const evidenceArtifacts = db.prepare(`SELECT a.artifact_id AS artifactId, a.content_sha256 AS contentSha256,
      a.mime_type AS mimeType, a.malware_scan_status AS scanStatus, a.retention_state AS retentionState, a.captured_at AS capturedAt
    FROM source_artifacts a JOIN entity_registry e ON e.entity_ref = a.entity_ref
    WHERE e.household_id = ? AND e.owner_id = ? AND e.share_scope = 'private' AND e.deleted_at IS NULL
      AND a.retention_state = 'active'
    ORDER BY a.captured_at DESC, a.artifact_id DESC LIMIT 100`).all(principal.householdId, principal.userId);
  const selectableEvidenceRefs = new Set(evidenceArtifacts
    .filter((artifact) => artifact.scanStatus === 'clean')
    .map((artifact) => artifact.artifactId));
  const intentRows = db.prepare(`SELECT i.intent_ref, i.item_ref, i.decision_ref, i.desired_outcome, i.created_at,
      e.version AS item_version, i.state AS intent_state
    FROM purchase_return_intents i JOIN entity_registry e ON e.entity_ref = i.item_ref
    WHERE i.household_id = ? AND i.owner_id = ? AND e.deleted_at IS NULL
      AND i.decision_ref = (SELECT d.decision_ref FROM purchase_decision_history d WHERE d.item_ref = i.item_ref ORDER BY d.decision_version DESC LIMIT 1)
    ORDER BY i.created_at DESC, i.intent_ref DESC LIMIT 100`).all(principal.householdId, principal.userId);
  const intents = [];
  for (const row of intentRows) {
    requireOwnedEntity(db, principal, row.item_ref);
    const item = db.prepare(`SELECT i.order_ref, i.encrypted_observation_json,
        o.encrypted_observation_json AS order_observation_json
      FROM purchase_order_items i JOIN purchase_orders o ON o.order_ref = i.order_ref
      WHERE i.item_ref = ? AND i.household_id = ? AND o.household_id = ? AND o.owner_id = ?`)
      .get(row.item_ref, principal.householdId, principal.householdId, principal.userId);
    const itemObservation = await openPayloadJson(crypto, item.encrypted_observation_json, principal, row.item_ref, 'purchase_item_observation');
    const orderObservation = await openPayloadJson(crypto, item.order_observation_json, principal, item.order_ref, 'purchase_order_observation');
    const mailboxLifecycle = await listMatchedMailboxLifecycleObservations(db, principal, crypto, item.order_ref, orderObservation, { includeItemMatches: true });
    const returnDateCandidates = mailboxLifecycle
      .filter((candidate) => candidate.eventType?.value === 'return' && candidate.canonicalEffects === false)
      .flatMap((candidate) => [
        { kind: 'authorization', fact: candidate.returnAuthorizedOn },
        { kind: 'completion_deadline', fact: candidate.returnCompletionDeadline },
      ].filter(({ fact }) => typeof fact?.value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fact.value) && fact.status === 'unverified')
        .map(({ kind, fact }) => ({
          kind,
          date: fact.value,
          source: candidate.source,
          accountLabel: candidate.accountLabel,
          evidenceArtifactRef: candidate.artifactId,
          capturedAt: candidate.capturedAt,
          status: 'unverified',
          sourceCoverage: 'unknown',
          matchScope: candidate.itemMatch?.state === 'matched_unverified' && candidate.itemMatch.itemRef === row.item_ref
            ? 'exact_order_reference_unique_item_asin' : 'exact_order_reference_item_unmatched',
        })))
      .filter((candidate) => selectableEvidenceRefs.has(candidate.evidenceArtifactRef));
    const caseRow = db.prepare(`SELECT c.case_ref, c.state, c.source_evidence_ref, e.version, c.encrypted_details_json
      FROM purchase_return_cases c JOIN entity_registry e ON e.entity_ref = c.case_ref
      WHERE c.intent_ref = ? AND c.household_id = ? AND e.deleted_at IS NULL`).get(row.intent_ref, principal.householdId);
    let returnCase = null;
    if (caseRow) {
      requireOwnedEntity(db, principal, caseRow.case_ref);
      const details = await openPayloadJson(crypto, caseRow.encrypted_details_json, principal, caseRow.case_ref, 'purchase_return_case');
      const packageRows = db.prepare(`SELECT p.package_ref, p.state, p.method_id, p.source_evidence_ref, e.version, p.encrypted_details_json
        FROM purchase_return_packages p JOIN entity_registry e ON e.entity_ref = p.package_ref
        WHERE p.case_ref = ? AND p.household_id = ? AND e.deleted_at IS NULL`).all(caseRow.case_ref, principal.householdId);
      const packages = await Promise.all(packageRows.map(async (pkg) => {
        requireOwnedEntity(db, principal, pkg.package_ref);
        return {
          packageRef: pkg.package_ref,
          version: pkg.version,
          state: pkg.state,
          methodId: pkg.method_id,
          sourceEvidenceRef: pkg.source_evidence_ref,
          evidenceStatus: 'owner_asserted',
          details: await openPayloadJson(crypto, pkg.encrypted_details_json, principal, pkg.package_ref, 'purchase_return_package'),
        };
      }));
      returnCase = {
        caseRef: caseRow.case_ref,
        version: caseRow.version,
        state: caseRow.state,
        sourceEvidenceRef: caseRow.source_evidence_ref,
        evidenceStatus: 'owner_asserted',
        details,
        packages,
      };
    }
    intents.push({
      intentRef: row.intent_ref,
      itemRef: row.item_ref,
      itemVersion: row.item_version,
      desiredOutcome: row.desired_outcome,
      intentState: row.intent_state,
      createdAt: row.created_at,
      itemObservation,
      returnDateCandidates,
      returnCase,
      externalActionSubmitted: false,
      sourceCoverage: 'unknown',
    });
  }
  return { intents, evidenceArtifacts, sourceCoverage: 'unknown', externalActionsSubmitted: false };
}

export async function createPurchaseReturnCase(db, session, crypto, {
  intentRef, expectedItemVersion, clientActionId, methods, sourceEvidenceRef = null, merchantReturnId = null,
  returnAuthorizedOn = null, returnAuthorizedEvidenceRef = null,
  returnCompletionDeadline = null, returnCompletionEvidenceRef = null, returnDatesReviewed = false,
  now = new Date().toISOString(),
}) {
  assertCrypto(crypto);
  assertTime(now);
  if (!SAFE_CLIENT_ACTION.test(clientActionId ?? '')) throw new TypeError('Stable clientActionId is required');
  if (merchantReturnId !== null && (typeof merchantReturnId !== 'string' || !merchantReturnId.trim() || merchantReturnId.length > 120 || /[\u0000-\u001f]/.test(merchantReturnId))) throw new TypeError('Merchant return reference is invalid');
  const principal = principalFor(db, session);
  for (const [label, date] of [['Return authorization date', returnAuthorizedOn], ['Return completion deadline', returnCompletionDeadline]]) {
    if (date !== null && (typeof date !== 'string' || !isDateOnly(date))) throw new TypeError(`${label} must be a valid exact date`);
  }
  for (const [label, date, evidenceRef] of [
    ['Return authorization date', returnAuthorizedOn, returnAuthorizedEvidenceRef],
    ['Return completion deadline', returnCompletionDeadline, returnCompletionEvidenceRef],
  ]) {
    if (date !== null && evidenceRef === null) throw new TypeError(`${label} requires its own clean evidence artifact`);
    if (date === null && evidenceRef !== null) throw new TypeError(`${label} evidence cannot be stored without its date`);
    if (evidenceRef !== null) ownedCleanEvidenceArtifact(db, principal, evidenceRef, null, { allowRetained: true });
  }
  if ((returnAuthorizedOn !== null || returnCompletionDeadline !== null) && returnDatesReviewed !== true) {
    throw new TypeError('Owner must review the extracted return dates before saving them');
  }
  if (returnAuthorizedOn !== null && returnCompletionDeadline !== null && returnCompletionDeadline < returnAuthorizedOn) {
    throw new RangeError('Return completion deadline cannot precede authorization date');
  }
  const duplicateResult = async (caseRow) => {
    const entity = requireOwnedEntity(db, principal, caseRow.case_ref);
    const prior = priorOwnedCommand(db, principal, caseRow.case_ref, clientActionId);
    const saved = await openPayloadJson(crypto, caseRow.encrypted_details_json, principal, caseRow.case_ref, 'purchase_return_case');
    const savedDates = saved.returnDates ?? {};
    const sameDate = (savedDate, requestedDate, requestedEvidenceRef) =>
      (savedDate?.date ?? null) === requestedDate && (savedDate?.evidenceArtifactRef ?? null) === requestedEvidenceRef;
    const datesUnchanged = sameDate(savedDates.authorizedOn, returnAuthorizedOn, returnAuthorizedEvidenceRef)
      && sameDate(savedDates.completionDeadline, returnCompletionDeadline, returnCompletionEvidenceRef);
    return {
      caseRef: caseRow.case_ref,
      version: prior?.version ?? entity.version,
      duplicate: true,
      outcome: datesUnchanged ? 'unchanged' : 'conflict',
      datesApplied: false,
      evidenceStatus: 'owner_asserted',
      state: 'owner_reported',
      ...(prior ? { replayed: true, eventId: prior.eventId } : {}),
    };
  };
  const existing = db.prepare('SELECT case_ref, encrypted_details_json FROM purchase_return_cases WHERE intent_ref = ? AND household_id = ? AND owner_id = ?').get(intentRef, principal.householdId, principal.userId);
  if (existing) {
    return duplicateResult(existing);
  }
  const intent = currentReturnIntent(db, principal, intentRef);
  if (intent.item_version !== expectedItemVersion) throw new ConflictError(intent.item_version);
  if (sourceEvidenceRef !== null) ownedCleanEvidenceArtifact(db, principal, sourceEvidenceRef);
  const checkedMethods = validateReturnMethods(methods, sourceEvidenceRef).map((method) => ({
    ...method,
    provenance: { ...method.provenance, capturedAt: now },
  }));
  const caseRef = randomUUID();
  const details = {
    merchantReturnId: merchantReturnId?.trim() ?? null,
    returnDates: {
      authorizedOn: returnAuthorizedOn === null ? null : {
        date: returnAuthorizedOn,
        evidenceArtifactRef: returnAuthorizedEvidenceRef,
        evidenceStatus: 'owner_asserted',
        sourceFactStatus: 'unverified',
        datePrecision: 'date_only',
        timezone: null,
        ownerReviewedAt: now,
      },
      completionDeadline: returnCompletionDeadline === null ? null : {
        date: returnCompletionDeadline,
        evidenceArtifactRef: returnCompletionEvidenceRef,
        evidenceStatus: 'owner_asserted',
        sourceFactStatus: 'unverified',
        datePrecision: 'date_only',
        timezone: null,
        ownerReviewedAt: now,
      },
    },
    methods: checkedMethods,
    selectedMethodId: null,
    selection: null,
    evidenceStatus: 'owner_asserted',
    sourceCoverage: 'unknown',
    createdAt: now,
  };
  const encryptedDetails = await sealPayloadJson(crypto, details, principal, caseRef, 'purchase_return_case');
  const eventRef = randomUUID();
  const encryptedEvent = await sealPayloadJson(crypto, {
    kind: 'owner_reported', sourceEvidenceRef, evidenceStatus: 'owner_asserted', recordedAt: now,
    returnDates: details.returnDates,
  }, principal, eventRef, 'purchase_return_case_event');
  const create = db.transaction(() => {
    const prior = db.prepare('SELECT case_ref FROM purchase_return_cases WHERE intent_ref = ? AND household_id = ? AND owner_id = ?').get(intentRef, principal.householdId, principal.userId);
    if (prior) return { caseRef: prior.case_ref, duplicate: true };
    const currentIntent = currentReturnIntent(db, principal, intentRef);
    if (currentIntent.item_ref !== intent.item_ref || currentIntent.item_version !== expectedItemVersion) {
      throw new ConflictError(currentIntent.item_version);
    }
    if (sourceEvidenceRef !== null) ownedCleanEvidenceArtifact(db, principal, sourceEvidenceRef);
    if (returnAuthorizedEvidenceRef !== null) ownedCleanEvidenceArtifact(db, principal, returnAuthorizedEvidenceRef, null, { allowRetained: true });
    if (returnCompletionEvidenceRef !== null) ownedCleanEvidenceArtifact(db, principal, returnCompletionEvidenceRef, null, { allowRetained: true });
    registerEntity(db, principal, { entityRef: caseRef, moduleId: 'purchases', entityType: 'purchase_return_case', now });
    db.prepare(`INSERT INTO purchase_return_cases
      (case_ref, household_id, owner_id, intent_ref, state, encrypted_details_json, source_evidence_ref, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'owner_reported', ?, ?, ?, ?)`)
      .run(caseRef, principal.householdId, principal.userId, intentRef, encryptedDetails, sourceEvidenceRef, now, now);
    const command = applyVersionedCommand(db, principal, {
      entityRef: caseRef, expectedVersion: 1, clientActionId,
      actionType: 'purchases.return.case_owner_reported', eventType: 'purchases.return.case_owner_reported',
      sourceRef: sourceEvidenceRef, eventPayload: { intent_ref: intentRef, evidence_status: 'owner_asserted', method_count: checkedMethods.length }, now,
    }, ({ db: tx }) => {
      insertReturnCaseEvent(tx, principal, caseRef, 2, 'owner_reported', sourceEvidenceRef, eventRef, encryptedEvent, now);
      return { result: { caseRef, state: 'owner_reported', evidenceStatus: 'owner_asserted', externalActionSubmitted: false } };
    });
    return command;
  });
  try {
    const result = create.immediate();
    if (result.duplicate) {
      const caseRow = db.prepare('SELECT case_ref, encrypted_details_json FROM purchase_return_cases WHERE case_ref = ? AND household_id = ? AND owner_id = ?')
        .get(result.caseRef, principal.householdId, principal.userId);
      if (!caseRow) throw new NotFoundError();
      return duplicateResult(caseRow);
    }
    return { ...result, duplicate: false };
  } catch (error) {
    if (!String(error?.code ?? '').includes('CONSTRAINT_UNIQUE')) throw error;
    const duplicate = db.prepare('SELECT case_ref, encrypted_details_json FROM purchase_return_cases WHERE intent_ref = ? AND household_id = ? AND owner_id = ?').get(intentRef, principal.householdId, principal.userId);
    if (!duplicate) throw error;
    return duplicateResult(duplicate);
  }
}

export async function selectPurchaseReturnMethod(db, session, crypto, {
  caseRef, expectedVersion, clientActionId, methodId, evidenceArtifactRef = null, now = new Date().toISOString(),
}) {
  assertCrypto(crypto);
  assertTime(now);
  if (!SAFE_CLIENT_ACTION.test(clientActionId ?? '') || typeof methodId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(methodId)) throw new TypeError('A stable action ID and method ID are required');
  const principal = principalFor(db, session);
  const prior = priorOwnedCommand(db, principal, caseRef, clientActionId);
  if (prior) return prior;
  const entity = requireOwnedEntity(db, principal, caseRef);
  if (evidenceArtifactRef !== null) ownedCleanEvidenceArtifact(db, principal, evidenceArtifactRef);
  const row = db.prepare('SELECT state, intent_ref, encrypted_details_json FROM purchase_return_cases WHERE case_ref = ? AND household_id = ?').get(caseRef, principal.householdId);
  if (!row || row.state !== 'owner_reported') throw new NotFoundError();
  const hasPackage = db.prepare('SELECT 1 FROM purchase_return_packages WHERE case_ref = ? AND household_id = ?').get(caseRef, principal.householdId);
  if (hasPackage) throw new Error('Method cannot change after a return package is prepared');
  const currentIntent = currentReturnIntent(db, principal, row.intent_ref);
  requireOwnedEntity(db, principal, currentIntent.item_ref);
  const details = await openPayloadJson(crypto, row.encrypted_details_json, principal, caseRef, 'purchase_return_case');
  const method = details.methods.find((entry) => entry.methodId === methodId);
  if (!method) throw new TypeError('Selected method was not presented in the owner report');
  const updated = {
    ...details,
    selectedMethodId: methodId,
    selection: { methodId, confirmedByOwner: true, confirmedAt: now, evidenceStatus: 'owner_asserted', evidenceArtifactRef },
  };
  const encryptedDetails = await sealPayloadJson(crypto, updated, principal, caseRef, 'purchase_return_case');
  const eventRef = randomUUID();
  const encryptedEvent = await sealPayloadJson(crypto, { kind: 'method_selected', methodId, evidenceArtifactRef, evidenceStatus: 'owner_asserted', recordedAt: now }, principal, eventRef, 'purchase_return_case_event');
  return applyVersionedCommand(db, principal, {
    entityRef: caseRef, expectedVersion, clientActionId,
    actionType: 'purchases.return.method_selected', eventType: 'purchases.return.method_selected',
    sourceRef: evidenceArtifactRef, eventPayload: { method_id: methodId, evidence_status: 'owner_asserted' }, now,
  }, ({ db: tx }) => {
    tx.prepare('UPDATE purchase_return_cases SET encrypted_details_json = ?, source_evidence_ref = COALESCE(?, source_evidence_ref), updated_at = ? WHERE case_ref = ?')
      .run(encryptedDetails, evidenceArtifactRef, now, caseRef);
    insertReturnCaseEvent(tx, principal, caseRef, expectedVersion + 1, 'method_selected', evidenceArtifactRef, eventRef, encryptedEvent, now);
    return { result: { caseRef, selectedMethodId: methodId, evidenceStatus: 'owner_asserted', tripReady: false, externalActionSubmitted: false } };
  });
}

export async function createPurchaseReturnPackage(db, session, crypto, {
  caseRef, expectedVersion, clientActionId, methodId, labelArtifactRef = null, trackingNumber = null,
  labelValidUntil = null, now = new Date().toISOString(),
}) {
  assertCrypto(crypto);
  assertTime(now);
  if (!SAFE_CLIENT_ACTION.test(clientActionId ?? '') || typeof methodId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(methodId)) throw new TypeError('A stable action ID and method ID are required');
  if (trackingNumber !== null && (typeof trackingNumber !== 'string' || !trackingNumber.trim() || trackingNumber.length > 120 || /[\u0000-\u001f]/.test(trackingNumber))) throw new TypeError('Tracking reference is invalid');
  if (labelValidUntil !== null) labelValidUntil = normalizeExactZonedInstant(labelValidUntil, 'Label expiry');
  const principal = principalFor(db, session);
  const prior = priorOwnedCommand(db, principal, caseRef, clientActionId);
  if (prior) return prior;
  const caseEntity = requireOwnedEntity(db, principal, caseRef);
  const row = db.prepare('SELECT state, intent_ref, encrypted_details_json FROM purchase_return_cases WHERE case_ref = ? AND household_id = ?').get(caseRef, principal.householdId);
  if (!row || row.state !== 'owner_reported') throw new NotFoundError();
  const intent = currentReturnIntent(db, principal, row.intent_ref);
  requireOwnedEntity(db, principal, intent.item_ref);
  const details = await openPayloadJson(crypto, row.encrypted_details_json, principal, caseRef, 'purchase_return_case');
  if (details.selectedMethodId !== methodId || details.selection?.confirmedByOwner !== true) throw new Error('The owner must confirm a method from the presented method list first');
  const method = details.methods.find((entry) => entry.methodId === methodId);
  if (!method) throw new TypeError('Selected method was not presented in the owner report');
  if (method.packageRequired === false) throw new Error('The owner-reported method does not require a return package');
  if (method.labelRequired === true && labelArtifactRef === null) throw new Error('This owner-reported method requires an imported label or QR artifact');
  if (labelArtifactRef === null && labelValidUntil !== null) throw new Error('A label expiry requires an attached imported artifact');
  if (labelArtifactRef !== null) ownedCleanEvidenceArtifact(db, principal, labelArtifactRef, ['application/pdf', 'image/jpeg', 'image/png']);
  const existing = db.prepare('SELECT package_ref FROM purchase_return_packages WHERE case_ref = ? AND household_id = ? AND owner_id = ?').get(caseRef, principal.householdId, principal.userId);
  if (existing) {
    const entity = requireOwnedEntity(db, principal, existing.package_ref);
    return { packageRef: existing.package_ref, version: entity.version, duplicate: true, state: 'unprepared', evidenceStatus: 'owner_asserted' };
  }
  const packageRef = randomUUID();
  const packageDetails = {
    trackingNumber: trackingNumber?.trim() ?? null,
    trackingHistory: trackingNumber ? [{ trackingNumber: trackingNumber.trim(), recordedAt: now, evidenceArtifactRef: null, evidenceStatus: 'owner_asserted', active: true }] : [],
    labelArtifactRef,
    labelValidUntil,
    receiptArtifactRefs: [],
    evidenceStatus: 'owner_asserted',
    carrierAcceptance: { value: null, status: 'unknown', reason: 'No authorized carrier feed or verified receipt source is connected' },
    createdAt: now,
  };
  const encryptedDetails = await sealPayloadJson(crypto, packageDetails, principal, packageRef, 'purchase_return_package');
  const caseEventRef = randomUUID();
  const encryptedCaseEvent = await sealPayloadJson(crypto, { kind: 'package_created', packageRef, methodId, labelArtifactRef, labelExpiryProvided: labelValidUntil !== null, evidenceStatus: 'owner_asserted', recordedAt: now }, principal, caseEventRef, 'purchase_return_case_event');
  const create = db.transaction(() => {
    const prior = db.prepare('SELECT package_ref FROM purchase_return_packages WHERE case_ref = ? AND household_id = ? AND owner_id = ?').get(caseRef, principal.householdId, principal.userId);
    if (prior) return { packageRef: prior.package_ref, duplicate: true };
    registerEntity(db, principal, { entityRef: packageRef, moduleId: 'purchases', entityType: 'purchase_return_package', now });
    db.prepare(`INSERT INTO purchase_return_packages
      (package_ref, household_id, owner_id, case_ref, method_id, state, encrypted_details_json, source_evidence_ref, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'unprepared', ?, ?, ?, ?)`)
      .run(packageRef, principal.householdId, principal.userId, caseRef, methodId, encryptedDetails, labelArtifactRef, now, now);
    const command = applyVersionedCommand(db, principal, {
      entityRef: caseRef, expectedVersion, clientActionId,
      actionType: 'purchases.return.package_prepared', eventType: 'purchases.return.package_prepared',
      sourceRef: labelArtifactRef, eventPayload: { package_ref: packageRef, method_id: methodId, evidence_status: 'owner_asserted' }, now,
    }, ({ db: tx }) => {
      insertReturnCaseEvent(tx, principal, caseRef, expectedVersion + 1, 'package_created', labelArtifactRef, caseEventRef, encryptedCaseEvent, now);
      return { result: { caseRef, packageRef, state: 'unprepared', evidenceStatus: 'owner_asserted', tripReady: false, externalActionSubmitted: false } };
    });
    return command;
  });
  const result = create.immediate();
  if (result.duplicate) {
    const entity = requireOwnedEntity(db, principal, result.packageRef);
    return { packageRef: result.packageRef, version: entity.version, duplicate: true, state: 'unprepared', evidenceStatus: 'owner_asserted' };
  }
  return { ...result, duplicate: false, packageVersion: 1 };
}

export async function recordPurchaseReturnPackageEvent(db, session, crypto, {
  packageRef, expectedVersion, clientActionId, nextState, evidenceArtifactRef = null, trackingNumber = null,
  now = new Date().toISOString(),
}) {
  assertCrypto(crypto);
  assertTime(now);
  if (!SAFE_CLIENT_ACTION.test(clientActionId ?? '')) throw new TypeError('Stable clientActionId is required');
  if (nextState !== 'tracking_corrected' && !PACKAGE_STATES.has(nextState)) throw new TypeError('Unsupported package event; verified carrier states require a separately qualified source adapter');
  if (trackingNumber !== null && (typeof trackingNumber !== 'string' || !trackingNumber.trim() || trackingNumber.length > 120 || /[\u0000-\u001f]/.test(trackingNumber))) throw new TypeError('Tracking reference is invalid');
  const principal = principalFor(db, session);
  const prior = priorOwnedCommand(db, principal, packageRef, clientActionId);
  if (prior) return prior;
  const entity = requireOwnedEntity(db, principal, packageRef);
  const row = db.prepare(`SELECT p.case_ref, p.method_id, p.state, p.encrypted_details_json, c.intent_ref
    FROM purchase_return_packages p JOIN purchase_return_cases c ON c.case_ref = p.case_ref
    WHERE p.package_ref = ? AND p.household_id = ? AND p.owner_id = ? AND c.state = 'owner_reported'`).get(packageRef, principal.householdId, principal.userId);
  if (!row) throw new NotFoundError();
  requireOwnedEntity(db, principal, row.case_ref);
  const intent = currentReturnIntent(db, principal, row.intent_ref);
  requireOwnedEntity(db, principal, intent.item_ref);
  const details = await openPayloadJson(crypto, row.encrypted_details_json, principal, packageRef, 'purchase_return_package');
  if (evidenceArtifactRef !== null) ownedCleanEvidenceArtifact(db, principal, evidenceArtifactRef, ['application/pdf', 'image/jpeg', 'image/png']);
  if (nextState === 'receipt_attached' && evidenceArtifactRef === null) throw new Error('Receipt attachment requires a clean imported evidence artifact');
  let updated = { ...details, evidenceStatus: 'owner_asserted' };
  let storedState = row.state;
  if (nextState === 'tracking_corrected') {
    if (trackingNumber === null) throw new TypeError('A corrected tracking reference is required');
    if (details.trackingNumber === trackingNumber.trim()) throw new Error('Tracking reference is unchanged');
    updated.trackingHistory = [...(details.trackingHistory ?? []).map((entry) => ({ ...entry, active: false })), { trackingNumber: trackingNumber.trim(), recordedAt: now, evidenceArtifactRef, evidenceStatus: 'owner_asserted', active: true }];
    updated.trackingNumber = trackingNumber.trim();
    updated.currentTrackingEvidenceRef = evidenceArtifactRef;
  } else {
    if (!PACKAGE_TRANSITIONS[row.state]?.has(nextState)) throw new Error(`Invalid owner checklist transition: ${row.state} -> ${nextState}`);
    storedState = nextState;
    if (nextState === 'receipt_attached') updated.receiptArtifactRefs = [...new Set([...(updated.receiptArtifactRefs ?? []), evidenceArtifactRef])];
  }
  const encryptedDetails = await sealPayloadJson(crypto, updated, principal, packageRef, 'purchase_return_package');
  const eventRef = randomUUID();
  const eventKind = nextState;
  const encryptedEvent = await sealPayloadJson(crypto, { kind: eventKind, evidenceArtifactRef, trackingChanged: nextState === 'tracking_corrected', evidenceStatus: 'owner_asserted', recordedAt: now }, principal, eventRef, 'purchase_return_package_event');
  return applyVersionedCommand(db, principal, {
    entityRef: packageRef, expectedVersion, clientActionId,
    actionType: `purchases.return.package_${eventKind}`, eventType: 'purchases.return.package_progressed',
    sourceRef: evidenceArtifactRef, eventPayload: { package_ref: packageRef, package_state: storedState, event_kind: eventKind, evidence_status: 'owner_asserted' }, now,
  }, ({ db: tx }) => {
    tx.prepare('UPDATE purchase_return_packages SET state = ?, encrypted_details_json = ?, source_evidence_ref = COALESCE(?, source_evidence_ref), updated_at = ? WHERE package_ref = ?')
      .run(storedState, encryptedDetails, evidenceArtifactRef, now, packageRef);
    insertPackageEvent(tx, principal, packageRef, expectedVersion + 1, eventKind, evidenceArtifactRef, eventRef, encryptedEvent, now);
    return { result: { packageRef, state: storedState, eventKind, evidenceStatus: 'owner_asserted', carrierAcceptance: 'unknown', externalActionSubmitted: false } };
  });
}

function assertTripPlanInput({ plannedDate, currency, packageRefs, assigneeUserId, shareConfirmed }) {
  if (typeof plannedDate !== 'string' || !isDateOnly(plannedDate)) throw new TypeError('Trip date must be an exact ISO calendar date');
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) throw new TypeError('Trip currency must be an explicit ISO currency code');
  if (!Array.isArray(packageRefs) || packageRefs.length < 1 || packageRefs.length > 20 || packageRefs.some((ref) => !UUID.test(ref)) || new Set(packageRefs).size !== packageRefs.length) {
    throw new TypeError('Select one to twenty distinct active package IDs');
  }
  if (assigneeUserId !== null && assigneeUserId !== undefined && (typeof assigneeUserId !== 'string' || assigneeUserId.length < 1 || assigneeUserId.length > 200 || /[\u0000-\u001f]/.test(assigneeUserId))) {
    throw new TypeError('Trip assignee is invalid');
  }
  if (shareConfirmed !== undefined && typeof shareConfirmed !== 'boolean') throw new TypeError('Trip sharing confirmation must be boolean');
}

async function inspectOwnerTripPackages(db, principal, crypto, packageRefs, exceptTripRef = null) {
  const snapshots = [];
  for (const packageRef of packageRefs) {
    const row = db.prepare(`SELECT p.package_ref, p.case_ref, p.method_id, p.state AS package_state, p.encrypted_details_json AS package_details,
        pe.version AS package_version, c.intent_ref, c.state AS case_state, c.encrypted_details_json AS case_details,
        ce.version AS case_version, i.item_ref, i.encrypted_observation_json AS item_observation
      FROM purchase_return_packages p
      JOIN entity_registry pe ON pe.entity_ref = p.package_ref AND pe.deleted_at IS NULL
      JOIN purchase_return_cases c ON c.case_ref = p.case_ref
      JOIN entity_registry ce ON ce.entity_ref = c.case_ref AND ce.deleted_at IS NULL
      JOIN purchase_return_intents intent ON intent.intent_ref = c.intent_ref
      JOIN purchase_order_items i ON i.item_ref = intent.item_ref
      WHERE p.package_ref = ? AND p.household_id = ? AND p.owner_id = ? AND intent.owner_id = ?`)
      .get(packageRef, principal.householdId, principal.userId, principal.userId);
    if (!row) throw new NotFoundError();
    requireOwnedEntity(db, principal, row.package_ref);
    requireOwnedEntity(db, principal, row.case_ref);
    requireOwnedEntity(db, principal, row.item_ref);
    if (!['unprepared', 'packed', 'loaded'].includes(row.package_state) || row.case_state !== 'owner_reported') {
      throw new Error('Only active, pre-handoff return packages can be assigned to a trip');
    }
    const activeTrip = db.prepare(`SELECT trip_ref FROM purchase_return_trip_packages
      WHERE package_ref = ? AND assignment_state = 'assigned'`).get(packageRef);
    if (activeTrip && activeTrip.trip_ref !== exceptTripRef) throw new Error('This package is already assigned to an active trip');
    const caseDetails = await openPayloadJson(crypto, row.case_details, principal, row.case_ref, 'purchase_return_case');
    const packageDetails = await openPayloadJson(crypto, row.package_details, principal, row.package_ref, 'purchase_return_package');
    if (typeof caseDetails.merchantReturnId !== 'string' || !caseDetails.merchantReturnId.trim() ||
        caseDetails.selection?.confirmedByOwner !== true || caseDetails.selectedMethodId !== row.method_id ||
        !caseDetails.methods?.some((method) => method.methodId === row.method_id)) {
      throw new Error('Trip assignment requires a current owner-reported merchant return ID and selected method');
    }
    const item = await openPayloadJson(crypto, row.item_observation, principal, row.item_ref, 'purchase_item_observation');
    const name = item?.itemName?.value;
    snapshots.push({
      packageRef,
      packageVersion: row.package_version,
      caseRef: row.case_ref,
      caseVersion: row.case_version,
      methodId: row.method_id,
      itemRef: row.item_ref,
      itemName: typeof name === 'string' && name.trim() ? name.trim().slice(0, 160) : 'Item name unknown',
      labelArtifactRef: packageDetails.labelArtifactRef ?? null,
    });
  }
  return snapshots;
}

function ownerTripCryptoPrincipal(principal, ownerId) {
  return { householdId: principal.householdId, userId: ownerId };
}

function currentTripAssignments(db, principal, tripRef) {
  return db.prepare(`SELECT a.package_ref AS packageRef, a.package_version AS packageVersion,
      a.case_version AS caseVersion, a.method_id AS methodId, p.state AS packageState,
      pe.version AS currentPackageVersion, c.state AS caseState, ce.version AS currentCaseVersion
    FROM purchase_return_trip_packages a
    JOIN purchase_return_packages p ON p.package_ref = a.package_ref AND p.household_id = a.household_id
    JOIN entity_registry pe ON pe.entity_ref = p.package_ref AND pe.deleted_at IS NULL
    JOIN purchase_return_cases c ON c.case_ref = p.case_ref AND c.household_id = a.household_id
    JOIN entity_registry ce ON ce.entity_ref = c.case_ref AND ce.deleted_at IS NULL
    WHERE a.trip_ref = ? AND a.household_id = ? AND a.owner_id = ? AND a.assignment_state = 'assigned'
    ORDER BY a.package_ref`).all(tripRef, principal.householdId, principal.userId);
}

async function assessOwnerTrip(db, principal, crypto, packageRefs, { plannedDate, currency }) {
  const inputs = [];
  for (const packageRef of packageRefs) {
    const row = db.prepare(`SELECT p.package_ref, p.case_ref, p.method_id, p.state AS package_state, p.encrypted_details_json AS package_details,
        pe.version AS package_version, c.state AS case_state, c.encrypted_details_json AS case_details,
        ce.version AS case_version, c.source_evidence_ref, i.item_ref
      FROM purchase_return_packages p
      JOIN entity_registry pe ON pe.entity_ref = p.package_ref AND pe.deleted_at IS NULL
      JOIN purchase_return_cases c ON c.case_ref = p.case_ref
      JOIN entity_registry ce ON ce.entity_ref = c.case_ref AND ce.deleted_at IS NULL
      JOIN purchase_return_intents intent ON intent.intent_ref = c.intent_ref
      JOIN purchase_order_items i ON i.item_ref = intent.item_ref
      WHERE p.package_ref = ? AND p.household_id = ? AND p.owner_id = ? AND intent.owner_id = ?`)
      .get(packageRef, principal.householdId, principal.userId, principal.userId);
    if (!row) continue;
    requireOwnedEntity(db, principal, row.package_ref);
    const caseDetails = await openPayloadJson(crypto, row.case_details, principal, row.case_ref, 'purchase_return_case');
    const packageDetails = await openPayloadJson(crypto, row.package_details, principal, row.package_ref, 'purchase_return_package');
    const reportedMethods = Array.isArray(caseDetails.methods) ? caseDetails.methods : [];
    const methods = reportedMethods.map((method) => ({
      methodId: method.methodId,
      authorizationId: row.case_ref,
      name: method.name,
      network: method.network ?? null,
      kind: method.kind,
      feeMinor: method.feeMinor ?? null,
      feeCurrency: method.feeCurrency ?? currency,
      packageRequired: method.packageRequired ?? null,
      labelRequired: method.labelRequired ?? null,
      packagingInstructions: [],
      availableFrom: null,
      availableTo: null,
      evidence: {
        evidenceId: method.provenance?.evidenceId ?? row.source_evidence_ref ?? row.case_ref,
        sourceId: method.provenance?.sourceId ?? 'owner_reported',
        sourceKind: 'owner',
        capturedAt: method.provenance?.capturedAt ?? '1970-01-01T00:00:00Z',
        status: 'owner_asserted',
      },
      selectedByOwner: caseDetails.selectedMethodId === method.methodId && caseDetails.selection?.confirmedByOwner === true,
      selectedEvidenceId: caseDetails.selection?.evidenceArtifactRef ?? null,
    }));
    inputs.push({
      package: {
        id: row.package_ref, authorizationId: row.case_ref,
        itemUnitIds: [row.item_ref], methodId: row.method_id, locationId: null,
        progress: row.package_state === 'handed_over_asserted' ? 'dropped_asserted' : 'unprepared',
        version: row.package_version, trackingNumber: packageDetails.trackingNumber ?? null,
        trackingNumberHistory: [], trackingHistory: [], receiptEvidenceIds: [], active: row.package_state !== 'superseded',
      },
      authorization: {
        id: row.case_ref,
        merchantReturnId: caseDetails.merchantReturnId ?? null,
        state: 'requested_by_owner',
        version: row.case_version,
        itemUnitIds: [row.item_ref], methods, authorizedAt: null,
        requestBy: null, shipBy: null, receiveBy: null,
        evidenceIds: row.source_evidence_ref ? [row.source_evidence_ref] : [],
        artifacts: [], externalActionSubmitted: false,
      },
      deadline: {
        itemId: row.item_ref, kind: 'drop_off_by', state: 'unknown', date: null,
        dateBasis: null, timezone: null, evidenceIds: [], factIds: [],
        reason: 'No exact merchant-confirmed ship-by or drop-off-by fact is connected to this package',
      },
      packagingReady: null, packagingEffortPoints: null, refundRiskPoints: null,
    });
  }
  return planReturnTrip(inputs, [], {
    currency, plannedDate, feeWeight: 1, timeWeight: 1, effortWeight: 1, refundRiskWeight: 1,
  });
}

function insertTripEvent(tx, principal, tripRef, ownerId, version, kind, eventRef, encryptedEvent, now) {
  tx.prepare(`INSERT INTO purchase_return_trip_events
    (event_ref, trip_ref, household_id, owner_id, actor_user_id, entity_version, event_kind, encrypted_event_json, recorded_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(eventRef, tripRef, principal.householdId, ownerId, principal.userId, version, kind, encryptedEvent, now);
}

function replayTripCommand(db, principal, tripRef, clientActionId) {
  const replay = priorOwnedCommand(db, principal, tripRef, clientActionId);
  if (!replay) return null;
  const current = requireOwnedEntity(db, principal, tripRef);
  return { ...replay, version: current.version };
}

function writeTripAssignments(tx, principal, tripRef, snapshots, now) {
  tx.prepare(`UPDATE purchase_return_trip_packages SET assignment_state = 'released', updated_at = ?
    WHERE trip_ref = ? AND household_id = ? AND owner_id = ? AND assignment_state = 'assigned'`)
    .run(now, tripRef, principal.householdId, principal.userId);
  const insert = tx.prepare(`INSERT INTO purchase_return_trip_packages
    (assignment_ref, trip_ref, household_id, owner_id, package_ref, package_version, case_version, method_id, assignment_state, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'assigned', ?, ?)`);
  for (const snapshot of snapshots) insert.run(randomUUID(), tripRef, principal.householdId, principal.userId,
    snapshot.packageRef, snapshot.packageVersion, snapshot.caseVersion, snapshot.methodId, now, now);
}

function assertTripSnapshotsCurrent(db, principal, snapshots) {
  for (const snapshot of snapshots) {
    const row = db.prepare(`SELECT p.state AS packageState, p.case_ref AS caseRef, p.method_id AS methodId,
        pe.version AS packageVersion, c.state AS caseState, ce.version AS caseVersion, intent.item_ref AS itemRef
      FROM purchase_return_packages p JOIN entity_registry pe ON pe.entity_ref = p.package_ref AND pe.deleted_at IS NULL
      JOIN purchase_return_cases c ON c.case_ref = p.case_ref JOIN entity_registry ce ON ce.entity_ref = c.case_ref AND ce.deleted_at IS NULL
      JOIN purchase_return_intents intent ON intent.intent_ref = c.intent_ref
      WHERE p.package_ref = ? AND p.household_id = ? AND p.owner_id = ? AND intent.owner_id = ?`)
      .get(snapshot.packageRef, principal.householdId, principal.userId, principal.userId);
    if (!row || row.packageVersion !== snapshot.packageVersion || row.caseVersion !== snapshot.caseVersion ||
        row.caseRef !== snapshot.caseRef || row.methodId !== snapshot.methodId || row.itemRef !== snapshot.itemRef ||
        row.caseState !== 'owner_reported' || !['unprepared', 'packed', 'loaded'].includes(row.packageState)) {
      throw new ConflictError(row?.packageVersion ?? 0);
    }
  }
}

function syncTripAssigneeGrant(db, principal, tripRef, previousAssignee, nextAssignee, { shareConfirmed, now }) {
  if (previousAssignee === nextAssignee) return;
  if (previousAssignee && previousAssignee !== principal.userId) {
    const grant = db.prepare(`SELECT grant_id FROM record_grants WHERE household_id = ? AND entity_ref = ? AND owner_id = ? AND member_id = ? AND permission = 'write' AND revoked_at IS NULL`)
      .get(principal.householdId, tripRef, principal.userId, previousAssignee);
    if (grant) revokeRecordGrant(db, principal, tripRef, grant.grant_id, { now });
  }
  if (nextAssignee && nextAssignee !== principal.userId) {
    if (shareConfirmed !== true) throw new Error('Explicit owner confirmation is required to share this trip with its assignee');
    grantRecordAccess(db, principal, tripRef, { memberId: nextAssignee, permission: 'write', confirmed: true, now });
  }
}

export async function savePurchaseReturnTripPlan(db, session, crypto, {
  tripRef = null, expectedVersion = null, clientActionId, packageRefs, plannedDate, currency,
  assigneeUserId = null, shareConfirmed = false, now = new Date().toISOString(),
}) {
  assertCrypto(crypto);
  assertTime(now);
  if (!SAFE_CLIENT_ACTION.test(clientActionId ?? '')) throw new TypeError('Stable clientActionId is required');
  assertTripPlanInput({ plannedDate, currency, packageRefs, assigneeUserId, shareConfirmed });
  const principal = principalFor(db, session);
  if (assigneeUserId != null) {
    const member = db.prepare(`SELECT 1 FROM household_memberships WHERE household_id = ? AND user_id = ? AND status = 'active'`)
      .get(principal.householdId, assigneeUserId);
    if (!member) throw new NotFoundError();
  }
  if (tripRef === null) {
    if (expectedVersion !== null) throw new TypeError('A new trip cannot have an expected version');
    const priorCreate = db.prepare(`SELECT entity_ref FROM command_receipts
      WHERE household_id = ? AND actor_user_id = ? AND client_action_id = ?`)
      .get(principal.householdId, principal.userId, clientActionId);
    if (priorCreate) return replayTripCommand(db, principal, priorCreate.entity_ref, clientActionId);
    const snapshots = await inspectOwnerTripPackages(db, principal, crypto, packageRefs);
    const planRef = randomUUID();
    const details = { plannedDate, currency, packageSnapshots: snapshots.map(({ labelArtifactRef: _artifact, ...snapshot }) => snapshot), externalActionSubmitted: false };
    const encryptedDetails = await sealPayloadJson(crypto, details, principal, planRef, 'purchase_return_trip_plan');
    const eventRef = randomUUID();
    const encryptedEvent = await sealPayloadJson(crypto, { kind: 'created', packageCount: snapshots.length, externalActionSubmitted: false, recordedAt: now }, principal, eventRef, 'purchase_return_trip_event');
    const create = db.transaction(() => {
      const concurrentCreate = db.prepare(`SELECT entity_ref FROM command_receipts
        WHERE household_id = ? AND actor_user_id = ? AND client_action_id = ?`)
        .get(principal.householdId, principal.userId, clientActionId);
      if (concurrentCreate) return replayTripCommand(db, principal, concurrentCreate.entity_ref, clientActionId);
      assertTripSnapshotsCurrent(db, principal, snapshots);
      registerEntity(db, principal, { entityRef: planRef, moduleId: 'purchases', entityType: 'purchase_return_trip_plan', now });
      db.prepare(`INSERT INTO purchase_return_trip_plans
        (trip_ref, household_id, owner_id, assignee_user_id, planned_date, state, assignee_acknowledged_at, encrypted_details_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 'planned', NULL, ?, ?, ?)`)
        .run(planRef, principal.householdId, principal.userId, assigneeUserId, plannedDate, encryptedDetails, now, now);
      writeTripAssignments(db, principal, planRef, snapshots, now);
      const result = applyVersionedCommand(db, principal, {
        entityRef: planRef, expectedVersion: 1, clientActionId,
        actionType: 'purchases.trip.created', eventType: 'purchases.return.trip.changed',
        eventPayload: { trip_ref: planRef, state: 'planned', package_count: snapshots.length }, now,
      }, ({ db: tx }) => {
        insertTripEvent(tx, principal, planRef, principal.userId, 2, 'created', eventRef, encryptedEvent, now);
        return { result: { tripRef: planRef, state: 'planned', packageCount: snapshots.length, externalActionSubmitted: false } };
      });
      syncTripAssigneeGrant(db, principal, planRef, null, assigneeUserId, { shareConfirmed, now });
      const entity = db.prepare('SELECT version FROM entity_registry WHERE entity_ref = ?').get(planRef);
      return { ...result, version: entity.version, assigneeUserId };
    });
    return create.immediate();
  }
  if (typeof tripRef !== 'string' || !UUID.test(tripRef) || !Number.isInteger(expectedVersion)) throw new TypeError('Trip reference and expected version are required');
  const prior = replayTripCommand(db, principal, tripRef, clientActionId);
  if (prior) return prior;
  requireOwnedEntity(db, principal, tripRef);
  const row = db.prepare(`SELECT state, assignee_user_id AS assigneeUserId FROM purchase_return_trip_plans
    WHERE trip_ref = ? AND household_id = ? AND owner_id = ?`).get(tripRef, principal.householdId, principal.userId);
  if (!row || row.state !== 'planned') throw new NotFoundError();
  const snapshots = await inspectOwnerTripPackages(db, principal, crypto, packageRefs, tripRef);
  const encryptedDetails = await sealPayloadJson(crypto, {
    plannedDate, currency, packageSnapshots: snapshots.map(({ labelArtifactRef: _artifact, ...snapshot }) => snapshot),
    externalActionSubmitted: false,
  }, principal, tripRef, 'purchase_return_trip_plan');
  const eventRef = randomUUID();
  const encryptedEvent = await sealPayloadJson(crypto, { kind: 'updated', packageCount: snapshots.length, recordedAt: now }, principal, eventRef, 'purchase_return_trip_event');
  const update = db.transaction(() => {
    assertTripSnapshotsCurrent(db, principal, snapshots);
    const result = applyVersionedCommand(db, principal, {
      entityRef: tripRef, expectedVersion, clientActionId,
      actionType: 'purchases.trip.updated', eventType: 'purchases.return.trip.changed',
      eventPayload: { trip_ref: tripRef, state: 'planned', package_count: snapshots.length }, now,
    }, ({ db: tx }) => {
      tx.prepare(`UPDATE purchase_return_trip_plans SET planned_date = ?, assignee_user_id = ?, assignee_acknowledged_at = NULL,
        encrypted_details_json = ?, updated_at = ? WHERE trip_ref = ?`).run(plannedDate, assigneeUserId, encryptedDetails, now, tripRef);
      writeTripAssignments(tx, principal, tripRef, snapshots, now);
      insertTripEvent(tx, principal, tripRef, principal.userId, expectedVersion + 1, 'updated', eventRef, encryptedEvent, now);
      return { result: { tripRef, state: 'planned', packageCount: snapshots.length, externalActionSubmitted: false } };
    });
    syncTripAssigneeGrant(db, principal, tripRef, row.assigneeUserId, assigneeUserId, { shareConfirmed, now });
    const current = db.prepare('SELECT version FROM entity_registry WHERE entity_ref = ?').get(tripRef);
    return { ...result, version: current.version, assigneeUserId };
  });
  return update.immediate();
}

export async function transitionPurchaseReturnTrip(db, session, crypto, {
  tripRef, expectedVersion, clientActionId, nextState, now = new Date().toISOString(),
}) {
  assertCrypto(crypto);
  assertTime(now);
  if (!SAFE_CLIENT_ACTION.test(clientActionId ?? '') || !UUID.test(tripRef ?? '') || !Number.isInteger(expectedVersion) || !['cancelled', 'completed'].includes(nextState)) throw new TypeError('Invalid trip action');
  const principal = principalFor(db, session);
  const prior = replayTripCommand(db, principal, tripRef, clientActionId);
  if (prior) return prior;
  requireOwnedEntity(db, principal, tripRef);
  const row = db.prepare(`SELECT state, assignee_user_id AS assigneeUserId FROM purchase_return_trip_plans
    WHERE trip_ref = ? AND household_id = ? AND owner_id = ?`).get(tripRef, principal.householdId, principal.userId);
  if (!row || row.state !== 'planned') throw new NotFoundError();
  const eventRef = randomUUID();
  const encryptedEvent = await sealPayloadJson(crypto, { kind: nextState, externalActionSubmitted: false, recordedAt: now }, principal, eventRef, 'purchase_return_trip_event');
  const transition = db.transaction(() => {
    const result = applyVersionedCommand(db, principal, {
      entityRef: tripRef, expectedVersion, clientActionId,
      actionType: `purchases.trip.${nextState}`, eventType: 'purchases.return.trip.changed',
      eventPayload: { trip_ref: tripRef, state: nextState }, now,
    }, ({ db: tx }) => {
      tx.prepare('UPDATE purchase_return_trip_plans SET state = ?, updated_at = ? WHERE trip_ref = ?').run(nextState, now, tripRef);
      tx.prepare(`UPDATE purchase_return_trip_packages SET assignment_state = 'released', updated_at = ?
        WHERE trip_ref = ? AND household_id = ? AND owner_id = ? AND assignment_state = 'assigned'`).run(now, tripRef, principal.householdId, principal.userId);
      insertTripEvent(tx, principal, tripRef, principal.userId, expectedVersion + 1, nextState, eventRef, encryptedEvent, now);
      return { result: { tripRef, state: nextState, externalActionSubmitted: false } };
    });
    if (row.assigneeUserId && row.assigneeUserId !== principal.userId) {
      const grant = db.prepare(`SELECT grant_id FROM record_grants WHERE household_id = ? AND entity_ref = ? AND owner_id = ? AND member_id = ? AND permission = 'write' AND revoked_at IS NULL`)
        .get(principal.householdId, tripRef, principal.userId, row.assigneeUserId);
      if (grant) revokeRecordGrant(db, principal, tripRef, grant.grant_id, { now });
    }
    return { ...result, version: db.prepare('SELECT version FROM entity_registry WHERE entity_ref = ?').get(tripRef).version };
  });
  return transition.immediate();
}

export async function acknowledgePurchaseReturnTrip(db, session, crypto, {
  tripRef, expectedVersion, clientActionId, now = new Date().toISOString(),
}) {
  assertCrypto(crypto);
  assertTime(now);
  if (!SAFE_CLIENT_ACTION.test(clientActionId ?? '') || !UUID.test(tripRef ?? '') || !Number.isInteger(expectedVersion)) throw new TypeError('Invalid trip acknowledgement');
  const principal = principalFor(db, session);
  const entity = getScopedEntity(db, principal, tripRef, { access: 'full' }).entity;
  const row = db.prepare(`SELECT state, assignee_user_id AS assigneeUserId FROM purchase_return_trip_plans
    WHERE trip_ref = ? AND household_id = ? AND owner_id = ?`).get(tripRef, principal.householdId, entity.owner_id);
  if (!row || row.state !== 'planned' || row.assigneeUserId !== principal.userId || entity.owner_id === principal.userId) throw new NotFoundError();
  const owner = ownerTripCryptoPrincipal(principal, entity.owner_id);
  const eventRef = randomUUID();
  const encryptedEvent = await sealPayloadJson(crypto, { kind: 'acknowledged', actorRole: 'assignee', recordedAt: now }, owner, eventRef, 'purchase_return_trip_event');
  return applyVersionedCommand(db, principal, {
    entityRef: tripRef, expectedVersion, clientActionId,
    actionType: 'purchases.trip.acknowledged', eventType: 'purchases.return.trip.acknowledged',
    eventPayload: { trip_ref: tripRef, acknowledgement_status: 'owner_asserted' }, now,
  }, ({ db: tx }) => {
    tx.prepare(`UPDATE purchase_return_trip_plans SET assignee_acknowledged_at = ?, updated_at = ?
      WHERE trip_ref = ? AND household_id = ? AND owner_id = ?`).run(now, now, tripRef, principal.householdId, entity.owner_id);
    insertTripEvent(tx, principal, tripRef, entity.owner_id, expectedVersion + 1, 'acknowledged', eventRef, encryptedEvent, now);
    return { result: { tripRef, acknowledged: true, externalActionSubmitted: false } };
  });
}

export async function purchaseReturnTripWorkspace(db, session, crypto) {
  assertCrypto(crypto);
  const principal = principalFor(db, session);
  const rows = db.prepare(`SELECT t.*, e.version, e.owner_id AS entityOwnerId, u.name AS assigneeName
    FROM purchase_return_trip_plans t JOIN entity_registry e ON e.entity_ref = t.trip_ref AND e.deleted_at IS NULL
    LEFT JOIN user u ON u.id = t.assignee_user_id
    WHERE t.household_id = ? AND (t.owner_id = ? OR t.assignee_user_id = ?)
    ORDER BY t.planned_date, t.created_at DESC, t.trip_ref`).all(principal.householdId, principal.userId, principal.userId);
  const plans = [];
  for (const row of rows) {
    let scoped;
    try { scoped = getScopedEntity(db, principal, row.trip_ref, { access: 'full' }); }
    catch (error) { if (error instanceof NotFoundError) continue; throw error; }
    if (scoped.access !== 'full') continue;
    const owner = ownerTripCryptoPrincipal(principal, row.entityOwnerId);
    const details = await openPayloadJson(crypto, row.encrypted_details_json, owner, row.trip_ref, 'purchase_return_trip_plan');
    const assignments = currentTripAssignments(db, { ...principal, userId: row.entityOwnerId }, row.trip_ref);
    const staleAssignments = assignments.filter((assignment) => assignment.packageVersion !== assignment.currentPackageVersion || assignment.caseVersion !== assignment.currentCaseVersion).map((assignment) => assignment.packageRef);
    let routeAssessment = null;
    if (row.entityOwnerId === principal.userId && row.state === 'planned') {
      const result = await assessOwnerTrip(db, principal, crypto, assignments.map((assignment) => assignment.packageRef), details);
      routeAssessment = {
        state: result.state,
        search: result.search,
        frontierComplete: result.frontierComplete,
        feasibleStops: [...new Set(result.options.flatMap((option) => option.stopIds))],
        options: result.options,
        blockers: result.blockers,
        excludedCandidates: result.excludedCandidates,
        sourceCoverage: 'unknown',
      };
    }
    plans.push({
      tripRef: row.trip_ref, version: row.version, ownerId: row.entityOwnerId,
      canManage: row.entityOwnerId === principal.userId,
      canOpenMode: row.entityOwnerId === principal.userId,
      plannedDate: row.planned_date, currency: details.currency, state: row.state,
      assigneeUserId: row.assignee_user_id, assigneeName: row.assigneeName || 'Household member',
      acknowledgedAt: row.assignee_acknowledged_at, packageSnapshots: details.packageSnapshots,
      assignments, stalePackageRefs: staleAssignments,
      canAcknowledge: row.assignee_user_id === principal.userId && row.entityOwnerId !== principal.userId && row.state === 'planned' && !row.assignee_acknowledged_at,
      routeAssessment, externalActionSubmitted: false,
    });
  }
  const availablePackages = [];
  const returns = await listPurchaseReturnWorkspace(db, principal, crypto);
  const assigned = new Set(db.prepare(`SELECT a.package_ref FROM purchase_return_trip_packages a
    JOIN purchase_return_trip_plans t ON t.trip_ref = a.trip_ref
    WHERE a.household_id = ? AND a.owner_id = ? AND a.assignment_state = 'assigned' AND t.state = 'planned'`).all(principal.householdId, principal.userId).map((row) => row.package_ref));
  for (const intent of returns.intents) {
    for (const pkg of intent.returnCase?.packages ?? []) {
      if (assigned.has(pkg.packageRef) || !['unprepared', 'packed', 'loaded'].includes(pkg.state) || !intent.returnCase?.details.merchantReturnId || intent.returnCase.details.selectedMethodId !== pkg.methodId) continue;
      const name = intent.itemObservation?.itemName?.value;
      availablePackages.push({ packageRef: pkg.packageRef, packageVersion: pkg.version, caseRef: intent.returnCase.caseRef, caseVersion: intent.returnCase.version, methodId: pkg.methodId, itemName: typeof name === 'string' && name.trim() ? name : 'Item name unknown', state: pkg.state });
    }
  }
  const members = principal.role === 'owner' || principal.role === 'administrator'
    ? db.prepare(`SELECT m.user_id AS userId, COALESCE(NULLIF(u.name, ''), 'Household member') AS name
      FROM household_memberships m LEFT JOIN user u ON u.id = m.user_id
      WHERE m.household_id = ? AND m.status = 'active' AND m.user_id <> ? ORDER BY name COLLATE NOCASE, m.user_id`).all(principal.householdId, principal.userId)
    : [];
  return { plans, availablePackages, members, externalActionsSubmitted: false, sourceCoverage: 'unknown' };
}

export async function getPurchaseReturnModeArtifact(db, session, crypto, tripRef, packageRef, now = new Date().toISOString()) {
  assertCrypto(crypto);
  assertTime(now);
  const principal = principalFor(db, session);
  if (!UUID.test(tripRef ?? '') || !UUID.test(packageRef ?? '')) throw new NotFoundError();
  requireOwnedEntity(db, principal, tripRef);
  const plan = db.prepare(`SELECT state FROM purchase_return_trip_plans WHERE trip_ref = ? AND household_id = ? AND owner_id = ?`)
    .get(tripRef, principal.householdId, principal.userId);
  if (!plan || plan.state !== 'planned') throw new NotFoundError();
  const assigned = db.prepare(`SELECT 1 FROM purchase_return_trip_packages a
    WHERE a.trip_ref = ? AND a.package_ref = ? AND a.household_id = ? AND a.owner_id = ? AND a.assignment_state = 'assigned'`)
    .get(tripRef, packageRef, principal.householdId, principal.userId);
  if (!assigned) throw new NotFoundError();
  const row = db.prepare(`SELECT p.state AS packageState, p.method_id AS methodId, p.encrypted_details_json AS packageDetails,
      c.state AS caseState, c.encrypted_details_json AS caseDetails
    FROM purchase_return_packages p JOIN purchase_return_cases c ON c.case_ref = p.case_ref
    WHERE p.package_ref = ? AND p.household_id = ? AND p.owner_id = ?`).get(packageRef, principal.householdId, principal.userId);
  if (!row || !['unprepared', 'packed', 'loaded'].includes(row.packageState) || row.caseState !== 'owner_reported') throw new NotFoundError();
  requireOwnedEntity(db, principal, packageRef);
  const packageDetails = await openPayloadJson(crypto, row.packageDetails, principal, packageRef, 'purchase_return_package');
  const caseDetails = await openPayloadJson(crypto, row.caseDetails, principal, db.prepare('SELECT case_ref FROM purchase_return_packages WHERE package_ref = ?').get(packageRef).case_ref, 'purchase_return_case');
  if (typeof caseDetails.merchantReturnId !== 'string' || !caseDetails.merchantReturnId.trim() ||
      caseDetails.selection?.confirmedByOwner !== true || caseDetails.selectedMethodId !== row.methodId ||
      !caseDetails.methods?.some((method) => method.methodId === row.methodId) || !packageDetails.labelArtifactRef) throw new NotFoundError();
  if (packageDetails.labelValidUntil !== null && packageDetails.labelValidUntil !== undefined &&
      (typeof packageDetails.labelValidUntil !== 'string' || !UTC_INSTANT.test(packageDetails.labelValidUntil) || Date.parse(now) >= Date.parse(packageDetails.labelValidUntil))) throw new NotFoundError();
  const artifact = ownedCleanEvidenceArtifact(db, principal, packageDetails.labelArtifactRef, ['application/pdf', 'image/jpeg', 'image/png']);
  const stored = db.prepare(`SELECT a.artifact_id AS artifactId, a.mime_type AS mimeType, a.content_sha256 AS contentSha256,
      a.import_batch_id AS importBatchId, b.storage_state AS storageState
    FROM source_artifacts a JOIN entity_registry e ON e.entity_ref = a.entity_ref
    JOIN encrypted_artifact_blobs b ON b.artifact_id = a.artifact_id
    WHERE a.artifact_id = ? AND e.household_id = ? AND e.owner_id = ? AND e.share_scope = 'private'
      AND a.malware_scan_status = 'clean' AND a.retention_state = 'active' AND b.storage_state = 'present'`)
    .get(artifact.artifact_id, principal.householdId, principal.userId);
  if (!stored || !stored.importBatchId) throw new NotFoundError();
  return {
    artifactId: stored.artifactId,
    mimeType: stored.mimeType,
    contentSha256: stored.contentSha256,
    validUntil: packageDetails.labelValidUntil ?? null,
    expiryState: packageDetails.labelValidUntil ? 'owner_asserted_unexpired' : 'unknown',
  };
}

function refundIdempotencyHash(principal, kind, clientActionId) {
  return createHash('sha256').update(`${principal.householdId}\u0000${principal.userId}\u0000${kind}\u0000${clientActionId}`).digest('hex');
}

function refundFingerprint(input) {
  return createHash('sha256').update(canonicalJson(input)).digest('hex');
}

function nullableRefundReference(value, label) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !SAFE_PRIVATE_REFERENCE.test(value.trim()) || value.trim().length > 180) throw new TypeError(`${label} is invalid`);
  return value.trim();
}

function validateRefundCurrency(value) {
  if (typeof value !== 'string' || !/^[A-Z]{3}$/.test(value)) throw new TypeError('Refund currency must be an explicit ISO-4217 code');
  return value;
}

function validateRefundMinor(value, label, { nullable = false, zeroAllowed = false } = {}) {
  if (value === null && nullable) return null;
  if (!Number.isSafeInteger(value) || value < (zeroAllowed ? 0 : 1)) throw new RangeError(`${label} must be ${zeroAllowed ? 'a nonnegative' : 'a positive'} minor-unit integer${nullable ? ' or unknown' : ''}`);
  return value;
}

function validateRefundOccurred(input) {
  const occurredAt = input.occurredAt ?? null;
  const occurredOn = input.occurredOn ?? null;
  const occurredTimezone = input.occurredTimezone ?? null;
  if (occurredAt !== null && (typeof occurredAt !== 'string' || !UTC_INSTANT.test(occurredAt) || !Number.isFinite(Date.parse(occurredAt)))) throw new TypeError('occurredAt must be an RFC 3339 UTC instant or unknown');
  if (occurredOn !== null && (typeof occurredOn !== 'string' || !DATE_ONLY.test(occurredOn) || !Number.isFinite(Date.parse(`${occurredOn}T00:00:00Z`)))) throw new TypeError('occurredOn must be a valid ISO date-only value or unknown');
  if (occurredAt !== null && occurredOn !== null) throw new TypeError('Provide an instant or a date-only value, not both');
  if (occurredTimezone !== null) {
    if (typeof occurredTimezone !== 'string' || occurredTimezone.length > 100) throw new TypeError('occurredTimezone is invalid');
    try { new Intl.DateTimeFormat('en-US', { timeZone: occurredTimezone }); }
    catch { throw new TypeError('occurredTimezone must be a valid IANA timezone'); }
  }
  if (occurredOn === null && occurredTimezone !== null) throw new TypeError('A timezone can be stored only with a date-only occurrence');
  return { occurredAt, occurredOn, occurredTimezone };
}

function refundIdempotentRecord(db, principal, table, refColumn, kind, clientActionId, fingerprint) {
  const key = refundIdempotencyHash(principal, kind, clientActionId);
  const row = db.prepare(`SELECT ${refColumn} AS recordRef, input_fingerprint_sha256 AS fingerprint FROM ${table}
    WHERE household_id = ? AND owner_id = ? AND idempotency_key_sha256 = ?`).get(principal.householdId, principal.userId, key);
  if (!row) return null;
  const entity = requireOwnedEntity(db, principal, row.recordRef);
  if (row.fingerprint !== fingerprint) throw new ConflictError(entity.version);
  return { recordRef: row.recordRef, version: entity.version, duplicate: true, evidenceStatus: 'owner_asserted', replayed: true };
}

function returnCaseForRefund(db, principal, caseRef) {
  if (!UUID.test(caseRef ?? '')) throw new TypeError('Return case reference is invalid');
  const row = db.prepare(`SELECT c.case_ref, c.intent_ref, c.state, c.source_evidence_ref, i.item_ref, i.desired_outcome
    FROM purchase_return_cases c JOIN purchase_return_intents i ON i.intent_ref = c.intent_ref
    WHERE c.case_ref = ? AND c.household_id = ? AND c.owner_id = ? AND c.state = 'owner_reported'`).get(caseRef, principal.householdId, principal.userId);
  if (!row || row.desired_outcome !== 'refund') throw new NotFoundError();
  const intent = currentReturnIntent(db, principal, row.intent_ref);
  if (intent.desired_outcome !== 'refund' || intent.item_ref !== row.item_ref) throw new NotFoundError();
  requireOwnedEntity(db, principal, row.case_ref);
  requireOwnedEntity(db, principal, row.item_ref);
  return row;
}

function createRefundReversalActions(db, principal, {
  observationRef, expectationRef, itemRef, evidenceRef, sourceIdentitySha256, now,
}) {
  const sourceIdentity = sourceIdentitySha256 ?? observationRef;
  const obligationDigest = createHash('sha256')
    .update(`${sourceIdentity}\0${evidenceRef ?? ''}`)
    .digest('hex');
  const obligations = [
    { subjectRef: expectationRef, key: `refund-reversal-payment:${obligationDigest}`, kind: 'purchases.refund_reversal_payment', label: 'Reconcile reversed refund' },
    { subjectRef: itemRef, key: `refund-reversal-return:${obligationDigest}`, kind: 'purchases.refund_reversal_return', label: 'Review item after refund reversal' },
  ];
  const created = [];
  for (const obligation of obligations) {
    const existing = db.prepare('SELECT action_id FROM actions WHERE obligation_key = ? AND subject_ref = ?')
      .get(obligation.key, obligation.subjectRef);
    if (existing) { created.push(existing.action_id); continue; }
    const action = createActionInTransaction(db, principal, {
      subjectRef: obligation.subjectRef,
      obligationKey: obligation.key,
      kind: obligation.kind,
      label: obligation.label,
      priority: 1,
      sourceRef: evidenceRef,
      now,
    });
    created.push(action.actionId);
  }
  return created;
}

export async function createPurchaseRefundExpectation(db, session, crypto, {
  caseRef, clientActionId, tenderKind, tenderId = null, currency, expectedGrossMinor = null,
  confirmedDeductionMinor = null, merchantOrderId = null, merchantReturnId = null,
  sourceTransactionId = null, originalPurchaseActivityRef = null, sourceEvidenceRef = null, now = new Date().toISOString(),
}) {
  assertCrypto(crypto);
  assertTime(now);
  if (!SAFE_CLIENT_ACTION.test(clientActionId ?? '')) throw new TypeError('Stable clientActionId is required');
  if (!REFUND_TENDER_KINDS.has(tenderKind)) throw new TypeError('Unsupported refund tender kind');
  const moneyCurrency = validateRefundCurrency(currency);
  const gross = validateRefundMinor(expectedGrossMinor, 'Expected gross refund', { nullable: true, zeroAllowed: true });
  const deduction = validateRefundMinor(confirmedDeductionMinor, 'Confirmed deduction', { nullable: true, zeroAllowed: true });
  if (gross !== null && deduction !== null && deduction > gross) throw new RangeError('Confirmed deduction cannot exceed expected gross refund');
  const refs = {
    tenderId: nullableRefundReference(tenderId, 'Tender reference'),
    merchantOrderId: nullableRefundReference(merchantOrderId, 'Merchant order reference'),
    merchantReturnId: nullableRefundReference(merchantReturnId, 'Merchant return reference'),
    sourceTransactionId: nullableRefundReference(sourceTransactionId, 'Original purchase source reference'),
    originalPurchaseActivityRef: nullableRefundReference(originalPurchaseActivityRef, 'Original wallet purchase activity reference'),
  };
  if (tenderKind === 'unknown' && refs.tenderId !== null) throw new TypeError('Unknown tender cannot carry a tender reference');
  const principal = principalFor(db, session);
  const sourceEvidence = sourceEvidenceRef === null ? null : ownedCleanEvidenceArtifact(db, principal, sourceEvidenceRef, ['application/pdf', 'image/jpeg', 'image/png']);
  const cleanSourceEvidenceRef = sourceEvidence?.artifact_id ?? null;
  const fingerprint = refundFingerprint({ caseRef, tenderKind, ...refs, currency: moneyCurrency, expectedGrossMinor: gross, confirmedDeductionMinor: deduction, sourceEvidenceRef: cleanSourceEvidenceRef });
  const duplicate = refundIdempotentRecord(db, principal, 'purchase_refund_expectations', 'expectation_ref', 'expectation', clientActionId, fingerprint);
  if (duplicate) return { expectationRef: duplicate.recordRef, ...duplicate };
  const returnCase = returnCaseForRefund(db, principal, caseRef);
  const expectationRef = randomUUID();
  const expectation = {
    id: expectationRef,
    returnAllocationId: caseRef,
    itemUnitIds: [returnCase.item_ref],
    originalPurchaseActivityRef: refs.originalPurchaseActivityRef,
    tenderId: refs.tenderId,
    merchantReturnId: refs.merchantReturnId,
    tenderKind,
    expectedGrossMinor: gross,
    confirmedDeductionMinor: deduction,
    currency: moneyCurrency,
    processingDeadline: {
      itemId: returnCase.item_ref, kind: 'refund_follow_up', state: 'unknown', date: null,
      dateBasis: null, timezone: null, evidenceIds: [], factIds: [],
      reason: 'No item-specific merchant refund timing has been recorded.',
    },
    evidenceIds: cleanSourceEvidenceRef ? [cleanSourceEvidenceRef] : [],
  };
  const detail = {
    ...expectation,
    caseRef,
    itemRef: returnCase.item_ref,
    matchingReferences: { ...refs },
    processingWindow: { status: 'unknown', reason: 'Merchant refund timing has not been confirmed.', sourceCoverage: 'unknown' },
    bankPostingWindow: { status: 'unknown', reason: 'Issuer posting timing has not been confirmed.', sourceCoverage: 'unknown' },
    sourceEvidenceRef: cleanSourceEvidenceRef,
    evidenceStatus: 'owner_asserted',
    recordedAt: now,
    externalActionSubmitted: false,
  };
  const envelope = await sealPayloadJson(crypto, detail, principal, expectationRef, 'purchase_refund_expectation');
  const idempotencyKey = refundIdempotencyHash(principal, 'expectation', clientActionId);
  const create = db.transaction(() => {
    const raced = refundIdempotentRecord(db, principal, 'purchase_refund_expectations', 'expectation_ref', 'expectation', clientActionId, fingerprint);
    if (raced) return { expectationRef: raced.recordRef, duplicate: true, version: raced.version, evidenceStatus: 'owner_asserted' };
    registerEntity(db, principal, { entityRef: expectationRef, moduleId: 'purchases', entityType: 'purchase_refund_expectation', now });
    db.prepare(`INSERT INTO purchase_refund_expectations
      (expectation_ref, household_id, owner_id, case_ref, idempotency_key_sha256, input_fingerprint_sha256, source_evidence_ref, encrypted_details_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(expectationRef, principal.householdId, principal.userId, caseRef, idempotencyKey, fingerprint, cleanSourceEvidenceRef, envelope, now);
    const command = applyVersionedCommand(db, principal, {
      entityRef: expectationRef, expectedVersion: 1, clientActionId,
      actionType: 'purchases.refund.expectation_reported', eventType: 'purchases.refund.expectation_reported',
      sourceRef: cleanSourceEvidenceRef, eventPayload: { refund_case_ref: caseRef, refund_state: 'expected', evidence_status: 'owner_asserted' }, now,
    }, () => ({ result: { expectationRef, caseRef, state: 'expected', evidenceStatus: 'owner_asserted', externalActionSubmitted: false } }));
    return { ...command, expectationRef, duplicate: false };
  });
  return create.immediate();
}

export async function reportPurchaseRefundObservation(db, session, crypto, {
  expectationRef, clientActionId, kind, amountMinor = null, currency, occurredAt = null,
  occurredOn = null, occurredTimezone = null, sourceId = null, sourceAccountId = null,
  sourceTransactionId = null, merchantOrderId = null, merchantReturnId = null, tenderId = null,
  reversalOfObservationRef = null, sourceEvidenceRef = null, now = new Date().toISOString(),
}) {
  assertCrypto(crypto);
  assertTime(now);
  if (!SAFE_CLIENT_ACTION.test(clientActionId ?? '')) throw new TypeError('Stable clientActionId is required');
  if (!REFUND_OBSERVATION_KINDS.has(kind)) throw new TypeError('Unsupported refund observation kind');
  const moneyCurrency = validateRefundCurrency(currency);
  const amount = validateRefundMinor(amountMinor, 'Refund observation amount', { nullable: true });
  if (amount === null && ['financial_posted', 'reversed'].includes(kind)) throw new TypeError('A financial posting or reversal must have a known amount');
  const occurred = validateRefundOccurred({ occurredAt, occurredOn, occurredTimezone });
  const sourceRefs = {
    sourceId: nullableRefundReference(sourceId, 'Source ID'),
    sourceAccountId: nullableRefundReference(sourceAccountId, 'Source account reference'),
    sourceTransactionId: nullableRefundReference(sourceTransactionId, 'Source transaction reference'),
    merchantOrderId: nullableRefundReference(merchantOrderId, 'Merchant order reference'),
    merchantReturnId: nullableRefundReference(merchantReturnId, 'Merchant return reference'),
    tenderId: nullableRefundReference(tenderId, 'Tender reference'),
    reversalOfObservationId: nullableRefundReference(reversalOfObservationRef, 'Original refund reference'),
  };
  if (kind === 'reversed' && !UUID.test(sourceRefs.reversalOfObservationId ?? '')) throw new TypeError('A reversal must identify its original posted observation');
  if (kind !== 'reversed' && sourceRefs.reversalOfObservationId !== null) throw new TypeError('Only a reversal may link to an original posted observation');
  if (['financial_posted', 'reversed'].includes(kind) && sourceEvidenceRef === null) throw new TypeError('Financial posting evidence must be imported and owner-confirmed');
  const principal = principalFor(db, session);
  const acceptedEvidenceTypes = kind === 'merchant_issued'
    ? ['application/pdf', 'image/jpeg', 'image/png', 'message/rfc822']
    : ['application/pdf', 'image/jpeg', 'image/png'];
  const cleanEvidence = sourceEvidenceRef === null ? null : ownedCleanEvidenceArtifact(db, principal, sourceEvidenceRef, acceptedEvidenceTypes);
  const cleanSourceEvidenceRef = cleanEvidence?.artifact_id ?? null;
  const fingerprint = refundFingerprint({ expectationRef, kind, amountMinor: amount, currency: moneyCurrency, ...occurred, ...sourceRefs, sourceEvidenceRef: cleanSourceEvidenceRef });
  const duplicate = refundIdempotentRecord(db, principal, 'purchase_refund_observations', 'observation_ref', 'observation', clientActionId, fingerprint);
  if (duplicate) return { observationRef: duplicate.recordRef, ...duplicate };
  const expectationRow = db.prepare(`SELECT expectation_ref, case_ref, encrypted_details_json FROM purchase_refund_expectations
    WHERE expectation_ref = ? AND household_id = ? AND owner_id = ?`).get(expectationRef, principal.householdId, principal.userId);
  if (!expectationRow) throw new NotFoundError();
  requireOwnedEntity(db, principal, expectationRef);
  const parentCase = returnCaseForRefund(db, principal, expectationRow.case_ref);
  const expectedDetails = await openPayloadJson(crypto, expectationRow.encrypted_details_json, principal, expectationRef, 'purchase_refund_expectation');
  if (expectedDetails.currency !== moneyCurrency) throw new TypeError('Refund observation currency must match its expectation');
  if (sourceRefs.tenderId && expectedDetails.tenderId && sourceRefs.tenderId !== expectedDetails.tenderId) throw new TypeError('Refund tender does not match the expected tender');
  if (sourceRefs.merchantReturnId && expectedDetails.merchantReturnId && sourceRefs.merchantReturnId !== expectedDetails.merchantReturnId) throw new TypeError('Refund merchant reference conflicts with its expectation');
  if (kind === 'reversed') {
    const original = db.prepare(`SELECT observation_ref, observation_kind, expectation_ref, encrypted_details_json FROM purchase_refund_observations
      WHERE observation_ref = ? AND household_id = ? AND owner_id = ?`).get(sourceRefs.reversalOfObservationId, principal.householdId, principal.userId);
    if (!original) throw new NotFoundError();
    requireOwnedEntity(db, principal, original.observation_ref);
    if (original.expectation_ref !== expectationRef || original.observation_kind !== 'financial_posted') throw new TypeError('Reversal must link to a posted observation for this expectation');
    const originalDetails = await openPayloadJson(crypto, original.encrypted_details_json, principal, original.observation_ref, 'purchase_refund_observation');
    if (originalDetails.currency !== moneyCurrency || originalDetails.amountMinor === null || amount === null || amount > originalDetails.amountMinor) throw new TypeError('Reversal amount must be known, same-currency, and no greater than its original posting');
  }
  const observationRef = randomUUID();
  const sourceIdentityState = sourceRefs.sourceId && sourceRefs.sourceAccountId && sourceRefs.sourceTransactionId ? 'complete'
    : Object.values({ sourceId: sourceRefs.sourceId, sourceAccountId: sourceRefs.sourceAccountId, sourceTransactionId: sourceRefs.sourceTransactionId }).some(Boolean) ? 'partial' : 'unknown';
  const sourceIdentitySha256 = sourceIdentityState === 'complete'
    ? createHash('sha256').update(`${sourceRefs.sourceId}\u0000${sourceRefs.sourceAccountId}\u0000${sourceRefs.sourceTransactionId}`).digest('hex') : null;
  const observation = {
    id: observationRef,
    sourceId: sourceRefs.sourceId,
    sourceAccountId: sourceRefs.sourceAccountId,
    sourceTransactionId: sourceRefs.sourceTransactionId,
    merchantOrderId: sourceRefs.merchantOrderId,
    merchantReturnId: sourceRefs.merchantReturnId,
    tenderId: sourceRefs.tenderId,
    kind,
    amountMinor: amount,
    currency: moneyCurrency,
    occurredAt: occurred.occurredAt,
    occurredOn: occurred.occurredOn,
    occurredTimezone: occurred.occurredTimezone,
    reversalOfObservationId: sourceRefs.reversalOfObservationId,
    evidenceId: cleanSourceEvidenceRef,
  };
  const detail = {
    ...observation,
    expectationRef,
    caseRef: parentCase.case_ref,
    sourceIdentityState,
    sourceEvidenceRef: cleanSourceEvidenceRef,
    evidenceStatus: 'owner_asserted',
    dateStatus: occurred.occurredAt || occurred.occurredOn ? 'owner_reported' : 'unknown',
    dateUnknownReason: occurred.occurredAt || occurred.occurredOn ? null : 'No refund occurrence time or date has been recorded.',
    recordedAt: now,
    externalActionSubmitted: false,
  };
  const envelope = await sealPayloadJson(crypto, detail, principal, observationRef, 'purchase_refund_observation');
  const idempotencyKey = refundIdempotencyHash(principal, 'observation', clientActionId);
  const create = db.transaction(() => {
    const raced = refundIdempotentRecord(db, principal, 'purchase_refund_observations', 'observation_ref', 'observation', clientActionId, fingerprint);
    if (raced) return { observationRef: raced.recordRef, duplicate: true, version: raced.version, evidenceStatus: 'owner_asserted' };
    registerEntity(db, principal, { entityRef: observationRef, moduleId: 'purchases', entityType: 'purchase_refund_observation', now });
    db.prepare(`INSERT INTO purchase_refund_observations
      (observation_ref, household_id, owner_id, case_ref, expectation_ref, idempotency_key_sha256, input_fingerprint_sha256,
       source_identity_sha256, observation_kind, source_evidence_ref, encrypted_details_json, recorded_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(observationRef, principal.householdId, principal.userId, parentCase.case_ref,
      expectationRef, idempotencyKey, fingerprint, sourceIdentitySha256, kind, cleanSourceEvidenceRef, envelope, now);
    const command = applyVersionedCommand(db, principal, {
      entityRef: observationRef, expectedVersion: 1, clientActionId,
      actionType: 'purchases.refund.observation_reported', eventType: 'purchases.refund.observation_reported',
      sourceRef: cleanSourceEvidenceRef, eventPayload: { refund_case_ref: parentCase.case_ref, expectation_ref: expectationRef, observation_kind: kind, evidence_status: 'owner_asserted' }, now,
    }, () => ({ result: { observationRef, expectationRef, kind, evidenceStatus: 'owner_asserted', sourceIdentityState, externalActionSubmitted: false } }));
    if (kind === 'reversed') {
      createRefundReversalActions(db, principal, {
        observationRef, expectationRef, itemRef: parentCase.item_ref, evidenceRef: cleanSourceEvidenceRef,
        sourceIdentitySha256, now,
      });
    }
    return { ...command, observationRef, duplicate: false };
  });
  return create.immediate();
}

export async function allocatePurchaseRefund(db, session, crypto, {
  expectationRef, observationRef, expectedVersion, clientActionId, amountMinor, currency,
  matchBasis, confirmedByOwner, evidenceArtifactRef, supersedesRef = null, correctionReason = null,
  now = new Date().toISOString(),
}) {
  assertCrypto(crypto);
  assertTime(now);
  if (!SAFE_CLIENT_ACTION.test(clientActionId ?? '')) throw new TypeError('Stable clientActionId is required');
  if (!REFUND_MATCH_BASES.has(matchBasis)) throw new TypeError('Unsupported refund match basis');
  const amount = validateRefundMinor(amountMinor, 'Refund allocation amount');
  const moneyCurrency = validateRefundCurrency(currency);
  if (confirmedByOwner !== true) throw new TypeError('Owner confirmation is required before allocating a refund');
  const principal = principalFor(db, session);
  const requestedFingerprint = refundFingerprint({ expectationRef, observationRef, amountMinor: amount, currency: moneyCurrency, matchBasis, confirmedByOwner, evidenceArtifactRef, supersedesRef, correctionReason });
  const requestedKey = refundIdempotencyHash(principal, 'allocation', clientActionId);
  const existingAllocation = db.prepare(`SELECT allocation_ref, observation_ref, input_fingerprint_sha256 FROM purchase_refund_allocations
    WHERE household_id = ? AND owner_id = ? AND idempotency_key_sha256 = ?`).get(principal.householdId, principal.userId, requestedKey);
  if (existingAllocation) {
    const existingEntity = requireOwnedEntity(db, principal, existingAllocation.observation_ref);
    if (existingAllocation.input_fingerprint_sha256 !== requestedFingerprint) throw new ConflictError(existingEntity.version);
    const priorResult = priorOwnedCommand(db, principal, existingAllocation.observation_ref, clientActionId);
    if (priorResult) return priorResult;
    throw new Error('Refund allocation idempotency record is incomplete');
  }
  const prior = priorOwnedCommand(db, principal, observationRef, clientActionId);
  if (prior) return prior;
  const observationEntity = requireOwnedEntity(db, principal, observationRef);
  const expectationRow = db.prepare(`SELECT expectation_ref, case_ref, encrypted_details_json FROM purchase_refund_expectations
    WHERE expectation_ref = ? AND household_id = ? AND owner_id = ?`).get(expectationRef, principal.householdId, principal.userId);
  const observationRow = db.prepare(`SELECT observation_ref, case_ref, expectation_ref, observation_kind, encrypted_details_json
    FROM purchase_refund_observations WHERE observation_ref = ? AND household_id = ? AND owner_id = ?`).get(observationRef, principal.householdId, principal.userId);
  if (!expectationRow || !observationRow || observationRow.expectation_ref !== expectationRef || observationRow.observation_kind !== 'financial_posted') throw new NotFoundError();
  requireOwnedEntity(db, principal, expectationRef);
  if (observationRow.case_ref !== expectationRow.case_ref) throw new NotFoundError();
  const expected = await openPayloadJson(crypto, expectationRow.encrypted_details_json, principal, expectationRef, 'purchase_refund_expectation');
  const observed = await openPayloadJson(crypto, observationRow.encrypted_details_json, principal, observationRef, 'purchase_refund_observation');
  const sourceEvidence = ownedCleanEvidenceArtifact(db, principal, evidenceArtifactRef, ['application/pdf', 'image/jpeg', 'image/png']);
  const allocationFingerprint = refundFingerprint({ expectationRef, observationRef, amountMinor: amount, currency: moneyCurrency, matchBasis, confirmedByOwner, evidenceArtifactRef: sourceEvidence.artifact_id, supersedesRef, correctionReason });
  let previous = null;
  if (supersedesRef !== null) {
    if (typeof correctionReason !== 'string' || !correctionReason.trim() || correctionReason.length > 500) throw new TypeError('An allocation correction requires a short reason');
    previous = db.prepare(`SELECT allocation_ref, revision, encrypted_details_json FROM purchase_refund_allocations
      WHERE allocation_ref = ? AND expectation_ref = ? AND observation_ref = ? AND household_id = ? AND owner_id = ?`).get(supersedesRef, expectationRef, observationRef, principal.householdId, principal.userId);
    if (!previous || db.prepare('SELECT 1 FROM purchase_refund_allocations WHERE supersedes_ref = ?').get(supersedesRef)) throw new NotFoundError();
    requireOwnedEntity(db, principal, previous.allocation_ref);
  } else if (typeof correctionReason === 'string' && correctionReason.trim()) throw new TypeError('A correction reason requires a superseded allocation');
  const currentRows = db.prepare(`SELECT allocation_ref, encrypted_details_json FROM purchase_refund_current_allocations
    WHERE observation_ref = ? AND household_id = ? AND owner_id = ?`).all(observationRef, principal.householdId, principal.userId);
  const currentDetails = await Promise.all(currentRows.map(async (row) => {
    requireOwnedEntity(db, principal, row.allocation_ref);
    return openPayloadJson(crypto, row.encrypted_details_json, principal, row.allocation_ref, 'purchase_refund_allocation');
  }));
  const alreadyAllocated = currentDetails.filter((entry) => entry.id !== supersedesRef).reduce((sum, entry) => sum + entry.amountMinor, 0);
  if (observed.amountMinor === null || alreadyAllocated + amount > observed.amountMinor) throw new RangeError('Current allocations cannot exceed the posted refund amount');
  const allocationRef = randomUUID();
  const allocation = {
    id: allocationRef, observationId: observationRef, expectationId: expectationRef,
    amountMinor: amount, currency: moneyCurrency, evidenceId: sourceEvidence.artifact_id,
    confirmedByOwner: true, matchBasis,
  };
  if (expected.currency !== moneyCurrency || observed.currency !== moneyCurrency) throw new TypeError('Refund allocation currency must match its expectation and observation');
  if (observed.tenderId && expected.tenderId && observed.tenderId !== expected.tenderId) throw new TypeError('Refund destination does not match expected tender');
  if (matchBasis === 'exact_source_reference' && (!expected.matchingReferences?.sourceTransactionId || expected.matchingReferences.sourceTransactionId !== observed.sourceTransactionId)) throw new TypeError('Exact source reference match is not supported by both records');
  if (matchBasis === 'merchant_return_id' && (!expected.merchantReturnId || expected.merchantReturnId !== observed.merchantReturnId)) throw new TypeError('Merchant return reference does not match both records');
  confirmRefundAllocation(allocation, expected, observed);
  const envelope = await sealPayloadJson(crypto, { ...allocation, sourceEvidenceRef: sourceEvidence.artifact_id, correctionReason: correctionReason?.trim() ?? null, evidenceStatus: 'owner_asserted', recordedAt: now }, principal, allocationRef, 'purchase_refund_allocation');
  const idempotencyKey = refundIdempotencyHash(principal, 'allocation', clientActionId);
  const revision = previous ? previous.revision + 1 : 1;
  const create = db.transaction(() => {
    const raced = db.prepare(`SELECT input_fingerprint_sha256, observation_ref FROM purchase_refund_allocations
      WHERE household_id = ? AND owner_id = ? AND idempotency_key_sha256 = ?`).get(principal.householdId, principal.userId, idempotencyKey);
    if (raced) {
      const racedEntity = requireOwnedEntity(db, principal, raced.observation_ref);
      if (raced.input_fingerprint_sha256 !== allocationFingerprint) throw new ConflictError(racedEntity.version);
      const replayed = priorOwnedCommand(db, principal, raced.observation_ref, clientActionId);
      if (replayed) return replayed;
      throw new Error('Refund allocation idempotency record is incomplete');
    }
    if (expectedVersion !== observationEntity.version) throw new ConflictError(observationEntity.version);
    registerEntity(db, principal, { entityRef: allocationRef, moduleId: 'purchases', entityType: 'purchase_refund_allocation', now });
    db.prepare(`INSERT INTO purchase_refund_allocations
      (allocation_ref, household_id, owner_id, expectation_ref, observation_ref, idempotency_key_sha256, input_fingerprint_sha256,
       revision, supersedes_ref, source_evidence_ref, encrypted_details_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(allocationRef, principal.householdId, principal.userId, expectationRef,
      observationRef, idempotencyKey, allocationFingerprint, revision, supersedesRef, sourceEvidence.artifact_id, envelope, now);
    return applyVersionedCommand(db, principal, {
      entityRef: observationRef, expectedVersion, clientActionId,
      actionType: 'purchases.refund.allocation_confirmed', eventType: 'purchases.refund.allocation_confirmed',
      sourceRef: sourceEvidence.artifact_id, eventPayload: { expectation_ref: expectationRef, allocation_ref: allocationRef, refund_state: 'allocated', evidence_status: 'owner_asserted' }, now,
    }, () => ({ result: { allocationRef, expectationRef, observationRef, revision, evidenceStatus: 'owner_asserted', externalActionSubmitted: false } }));
  });
  return create.immediate();
}

export async function listPurchaseRefundWorkspace(db, session, crypto) {
  assertCrypto(crypto);
  const principal = principalFor(db, session);
  const expectationRows = db.prepare(`SELECT r.expectation_ref AS recordRef, r.case_ref AS caseRef,
      r.source_evidence_ref AS sourceEvidenceRef, r.encrypted_details_json AS encryptedDetails, e.version AS recordVersion
    FROM purchase_refund_expectations r JOIN entity_registry e ON e.entity_ref = r.expectation_ref
    WHERE r.household_id = ? AND r.owner_id = ? AND e.deleted_at IS NULL ORDER BY r.created_at, r.expectation_ref LIMIT 500`).all(principal.householdId, principal.userId);
  const observationRows = db.prepare(`SELECT r.observation_ref AS recordRef, r.expectation_ref AS expectationRef,
      r.source_evidence_ref AS sourceEvidenceRef, r.encrypted_details_json AS encryptedDetails, e.version AS recordVersion
    FROM purchase_refund_observations r JOIN entity_registry e ON e.entity_ref = r.observation_ref
    WHERE r.household_id = ? AND r.owner_id = ? AND e.deleted_at IS NULL ORDER BY r.recorded_at, r.observation_ref LIMIT 1000`).all(principal.householdId, principal.userId);
  const allocationRows = db.prepare(`SELECT allocation_ref AS recordRef, expectation_ref AS expectationRef, observation_ref AS observationRef, encrypted_details_json AS encryptedDetails
    FROM purchase_refund_current_allocations WHERE household_id = ? AND owner_id = ? ORDER BY created_at, allocation_ref LIMIT 2000`).all(principal.householdId, principal.userId);
  const expectations = await Promise.all(expectationRows.map(async (row) => {
    requireOwnedEntity(db, principal, row.recordRef);
    requireOwnedEntity(db, principal, row.caseRef);
    const detail = await openPayloadJson(crypto, row.encryptedDetails, principal, row.recordRef, 'purchase_refund_expectation');
    const { caseRef: _caseRef, itemRef: _itemRef, matchingReferences: _matchingReferences, processingWindow: _processingWindow, bankPostingWindow: _bankPostingWindow, sourceEvidenceRef: _sourceEvidenceRef, evidenceStatus: _evidenceStatus, recordedAt: _recordedAt, externalActionSubmitted: _externalActionSubmitted, ...expectation } = detail;
    return { ...expectation, recordVersion: row.recordVersion };
  }));
  const observations = await Promise.all(observationRows.map(async (row) => {
    requireOwnedEntity(db, principal, row.recordRef);
    requireOwnedEntity(db, principal, row.expectationRef);
    const detail = await openPayloadJson(crypto, row.encryptedDetails, principal, row.recordRef, 'purchase_refund_observation');
    const { expectationRef: _expectationRef, caseRef: _caseRef, sourceIdentityState: _sourceIdentityState, sourceEvidenceRef: _sourceEvidenceRef, evidenceStatus: _evidenceStatus, dateStatus: _dateStatus, dateUnknownReason: _dateUnknownReason, recordedAt: _recordedAt, externalActionSubmitted: _externalActionSubmitted, ...observation } = detail;
    return { ...observation, expectationRef: row.expectationRef, recordVersion: row.recordVersion };
  }));
  const allocations = await Promise.all(allocationRows.map(async (row) => {
    requireOwnedEntity(db, principal, row.recordRef);
    requireOwnedEntity(db, principal, row.expectationRef);
    requireOwnedEntity(db, principal, row.observationRef);
    const detail = await openPayloadJson(crypto, row.encryptedDetails, principal, row.recordRef, 'purchase_refund_allocation');
    const { sourceEvidenceRef: _sourceEvidenceRef, correctionReason: _correctionReason, evidenceStatus: _evidenceStatus, recordedAt: _recordedAt, ...allocation } = detail;
    return allocation;
  }));
  const detailsByExpectation = new Map(await Promise.all(expectationRows.map(async (row) => {
    const detail = await openPayloadJson(crypto, row.encryptedDetails, principal, row.recordRef, 'purchase_refund_expectation');
    return [row.recordRef, detail];
  })));
  const usedEvidenceByExpectation = new Map();
  for (const row of observationRows) {
    if (!row.sourceEvidenceRef) continue;
    const refs = usedEvidenceByExpectation.get(row.expectationRef) ?? new Set();
    refs.add(row.sourceEvidenceRef);
    usedEvidenceByExpectation.set(row.expectationRef, refs);
  }
  const expectationContexts = [];
  for (const row of expectationRows) {
    const returnLink = db.prepare(`SELECT i.item_ref AS itemRef, i.order_ref AS orderRef, o.encrypted_observation_json AS orderObservation
      FROM purchase_return_cases c
      JOIN purchase_return_intents intent ON intent.intent_ref = c.intent_ref
      JOIN purchase_order_items i ON i.item_ref = intent.item_ref
      JOIN purchase_orders o ON o.order_ref = i.order_ref
      WHERE c.case_ref = ? AND c.household_id = ? AND c.owner_id = ? AND i.household_id = ? AND i.owner_id = ?
        AND o.household_id = ? AND o.owner_id = ?`).get(row.caseRef, principal.householdId, principal.userId,
      principal.householdId, principal.userId, principal.householdId, principal.userId);
    if (!returnLink) continue;
    requireOwnedEntity(db, principal, row.caseRef);
    requireOwnedEntity(db, principal, returnLink.itemRef);
    requireOwnedEntity(db, principal, returnLink.orderRef);
    const orderObservation = await openPayloadJson(crypto, returnLink.orderObservation, principal, returnLink.orderRef, 'purchase_order_observation');
    const orderReference = orderObservation?.sourceOrderId?.value;
    if (typeof orderReference !== 'string' || !AMAZON_ORDER_REFERENCE.test(orderReference)) continue;
    expectationContexts.push({ row, returnLink, orderObservation, orderReference, details: detailsByExpectation.get(row.recordRef) });
  }
  const expectationsByOrder = new Map();
  for (const context of expectationContexts) {
    const refs = expectationsByOrder.get(context.orderReference) ?? new Set();
    refs.add(context.row.recordRef);
    expectationsByOrder.set(context.orderReference, refs);
  }
  const lifecycleByOrderRef = new Map();
  const mailboxRefundSignals = [];
  for (const context of expectationContexts) {
    let lifecycle = lifecycleByOrderRef.get(context.returnLink.orderRef);
    if (!lifecycle) {
      lifecycle = await listMatchedMailboxLifecycleObservations(db, principal, crypto,
        context.returnLink.orderRef, context.orderObservation);
      lifecycleByOrderRef.set(context.returnLink.orderRef, lifecycle);
    }
    const events = lifecycle.filter((event) => event.eventType?.value === 'refund' && event.canonicalEffects === false);
    const groups = new Map();
    for (const event of events) {
      const amount = event.refundAmount?.value;
      const amountValid = event.refundAmount?.status === 'unverified' && amount &&
        Number.isSafeInteger(amount.minor) && amount.minor >= 0 && /^[A-Z]{3}$/.test(amount.currency ?? '');
      const date = event.eventDate?.status === 'unverified' && typeof event.eventDate.value === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(event.eventDate.value) ? event.eventDate.value : null;
      const key = amountValid ? `${amount.currency}:${amount.minor}:${date ?? 'date-unknown'}` : `unknown:${event.artifactId}`;
      const group = groups.get(key) ?? [];
      group.push({ event, amountValid, date, amount });
      groups.set(key, group);
    }
    const usedEvidence = usedEvidenceByExpectation.get(context.row.recordRef) ?? new Set();
    const expectationEvidence = context.row.sourceEvidenceRef ? new Set([context.row.sourceEvidenceRef]) : new Set();
    for (const group of groups.values()) {
      const { event, amountValid, date, amount } = group[0];
      const evidenceRefs = [...new Set(group.map((item) => item.event.artifactId).filter(Boolean))];
      if (evidenceRefs.some((ref) => usedEvidence.has(ref) || expectationEvidence.has(ref))) continue;
      if (!amountValid || evidenceRefs.length === 0) continue;
      const multipleSignals = group.length > 1;
      const multipleExpectations = (expectationsByOrder.get(context.orderReference)?.size ?? 0) > 1;
      const currencyMismatch = context.details?.currency !== amount.currency;
      mailboxRefundSignals.push({
        expectationRef: context.row.recordRef,
        caseRef: context.row.caseRef,
        orderReference: context.orderReference,
        source: event.source,
        sourceLabel: event.accountLabel || (event.source === 'gmail' ? 'Owner-authorized Gmail' : 'Owner-authorized Outlook'),
        evidenceArtifactRef: evidenceRefs[0],
        evidenceArtifactCount: evidenceRefs.length,
        capturedAt: event.capturedAt,
        refundAmountMinor: amount.minor,
        currency: amount.currency,
        eventDate: date,
        sourceTrust: 'unverified',
        canonicalEffects: false,
        canPrefill: !multipleSignals && !multipleExpectations && !currencyMismatch,
        blockedReason: multipleSignals ? 'multiple_matching_refund_messages_require_review'
          : multipleExpectations ? 'multiple_refund_expectations_share_order'
            : currencyMismatch ? 'refund_currency_conflicts_with_expectation' : null,
      });
    }
  }
  const matches = proposeRefundMatches(expectations, observations, new Map(expectations.map((expectation) => {
    const detail = detailsByExpectation.get(expectation.id);
    return [expectation.id, {
      merchantOrderId: detail.matchingReferences.merchantOrderId,
      merchantReturnId: detail.matchingReferences.merchantReturnId,
      sourceTransactionId: detail.matchingReferences.sourceTransactionId,
    }];
  })));
  return {
    expectations,
    observations,
    allocations,
    mailboxRefundSignals,
    reconciliation: reconcileRefunds(expectations, observations, allocations),
    matches,
    unknownFacts: expectationRows.map((row) => ({ expectationRef: row.recordRef, refundTiming: 'unknown', reason: 'Merchant refund timing and issuer posting time have not been confirmed.' })),
    sourceCoverage: 'owner_reported_only',
    evidenceStatus: 'owner_asserted',
    externalActionsSubmitted: false,
  };
}

/** Owner-scoped unbounded-by-household refund slice for cross-module event workers. */
export async function getPurchaseRefundEffectWorkspace(db, session, crypto, expectationRef) {
  assertCrypto(crypto);
  if (!UUID.test(expectationRef ?? '')) throw new TypeError('Refund expectation reference is invalid');
  const principal = principalFor(db, session);
  const expectationRow = db.prepare(`SELECT r.expectation_ref AS recordRef, r.case_ref AS caseRef, r.encrypted_details_json AS encryptedDetails
    FROM purchase_refund_expectations r JOIN entity_registry e ON e.entity_ref = r.expectation_ref
    WHERE r.expectation_ref = ? AND r.household_id = ? AND r.owner_id = ? AND e.deleted_at IS NULL`).get(expectationRef, principal.householdId, principal.userId);
  if (!expectationRow) throw new NotFoundError();
  requireOwnedEntity(db, principal, expectationRow.recordRef);
  requireOwnedEntity(db, principal, expectationRow.caseRef);
  const expectationDetails = await openPayloadJson(crypto, expectationRow.encryptedDetails, principal, expectationRef, 'purchase_refund_expectation');
  const expectation = { ...expectationDetails, id: expectationRef };
  const observationRows = db.prepare(`SELECT observation_ref AS recordRef, encrypted_details_json AS encryptedDetails
    FROM purchase_refund_observations WHERE expectation_ref = ? AND household_id = ? AND owner_id = ?
    ORDER BY recorded_at, observation_ref`).all(expectationRef, principal.householdId, principal.userId);
  const observations = await Promise.all(observationRows.map(async (row) => {
    requireOwnedEntity(db, principal, row.recordRef);
    const detail = await openPayloadJson(crypto, row.encryptedDetails, principal, row.recordRef, 'purchase_refund_observation');
    return { ...detail, id: row.recordRef, expectationRef };
  }));
  const allocationRows = db.prepare(`SELECT allocation_ref AS recordRef, observation_ref AS observationRef,
      encrypted_details_json AS encryptedDetails,
      EXISTS (SELECT 1 FROM purchase_refund_allocations successor WHERE successor.supersedes_ref = a.allocation_ref) AS superseded
    FROM purchase_refund_allocations a WHERE expectation_ref = ? AND household_id = ? AND owner_id = ?
    ORDER BY created_at, allocation_ref`).all(expectationRef, principal.householdId, principal.userId);
  const allocationHistory = await Promise.all(allocationRows.map(async (row) => {
    requireOwnedEntity(db, principal, row.recordRef);
    const detail = await openPayloadJson(crypto, row.encryptedDetails, principal, row.recordRef, 'purchase_refund_allocation');
    return { ...detail, id: row.recordRef, expectationId: expectationRef, superseded: row.superseded === 1 };
  }));
  const currentAllocationRefs = new Set(allocationRows.filter((row) => row.superseded !== 1).map((row) => row.recordRef));
  const allocations = allocationHistory.filter((row) => currentAllocationRefs.has(row.id));
  return {
    expectations: [expectation],
    observations,
    allocations,
    allocationHistory,
    reconciliation: reconcileRefunds([expectation], observations, allocations),
    sourceCoverage: 'owner_reported_only',
    evidenceStatus: 'owner_asserted',
    externalActionsSubmitted: false,
  };
}

export const purchaseRepositoryCryptoContract = Object.freeze({
  sealJson: 'async sealJson(value, context) => { algorithm, version, keyId, nonce, ciphertext, tag }',
  openJson: 'async openJson(envelope, context) => JSON value',
  context: 'context = { householdId, ownerId, recordRef, purpose, schemaVersion }',
});

function paymentOrderTotal(observation) {
  const total = observation?.orderTotalMinor;
  const currency = observation?.currency;
  const validFact = (fact) => fact && typeof fact === 'object' && !Array.isArray(fact) &&
    !['unknown', 'stale'].includes(fact.status) && fact.value !== null && fact.value !== undefined;
  const orderTotalMinor = validFact(total) && Number.isSafeInteger(total.value) && total.value > 0 ? total.value : null;
  const orderCurrency = validFact(currency) && typeof currency.value === 'string' && /^[A-Z]{3}$/.test(currency.value) ? currency.value : null;
  return { orderTotalMinor, orderCurrency };
}

function paymentLedgerHash(ledgerEntryRef) {
  return createHash('sha256').update(ledgerEntryRef).digest('hex');
}

function paymentIdempotencyHash(principal, clientActionId) {
  return createHash('sha256').update(`${principal.householdId}\u0000${principal.userId}\u0000payment_allocation\u0000${clientActionId}`).digest('hex');
}

function paymentLockHash(kind, value) {
  return createHash('sha256').update(`${kind}\u0000${value}`).digest('hex');
}

async function currentPaymentAllocationDetails(db, principal, crypto, { orderRef = null, ledgerEntryHash = null } = {}) {
  if ((orderRef === null) === (ledgerEntryHash === null)) throw new TypeError('Exactly one payment allocation scope is required');
  const query = orderRef !== null
    ? db.prepare(`SELECT a.allocation_ref AS allocationRef, a.order_ref AS orderRef, a.ledger_entry_ref_sha256 AS ledgerEntryHash,
        a.revision, a.source_evidence_ref AS sourceEvidenceRef, a.encrypted_details_json AS encryptedDetails
      FROM purchase_payment_current_allocations a
      WHERE a.order_ref = ? AND a.household_id = ? AND a.owner_id = ? ORDER BY a.created_at, a.allocation_ref LIMIT 10001`)
      .all(orderRef, principal.householdId, principal.userId)
    : db.prepare(`SELECT a.allocation_ref AS allocationRef, a.order_ref AS orderRef, a.ledger_entry_ref_sha256 AS ledgerEntryHash,
        a.revision, a.source_evidence_ref AS sourceEvidenceRef, a.encrypted_details_json AS encryptedDetails
      FROM purchase_payment_current_allocations a
      WHERE a.ledger_entry_ref_sha256 = ? AND a.household_id = ? AND a.owner_id = ? ORDER BY a.created_at, a.allocation_ref LIMIT 10001`)
      .all(ledgerEntryHash, principal.householdId, principal.userId);
  if (query.length > 10_000) throw new RangeError('purchase_payment_allocation_page_limit_exceeded');
  return Promise.all(query.map(async (row) => {
    requireOwnedEntity(db, principal, row.allocationRef);
    const detail = await openPayloadJson(crypto, row.encryptedDetails, principal, row.allocationRef, 'purchase_payment_allocation');
    if (detail.id !== row.allocationRef || detail.orderRef !== row.orderRef ||
        paymentLedgerHash(detail.ledgerEntryRef) !== row.ledgerEntryHash ||
        detail.sourceEvidenceRef !== row.sourceEvidenceRef || !Number.isSafeInteger(detail.amountMinor) || detail.amountMinor <= 0 ||
        !Number.isSafeInteger(detail.sourceAmountMinor) || detail.sourceAmountMinor >= 0 ||
        typeof detail.currency !== 'string' || !/^[A-Z]{3}$/.test(detail.currency) ||
        !UUID.test(detail.accountRef ?? '') || !UUID.test(detail.memberId ?? '') || detail.status !== 'owner_asserted') {
      throw new Error('Stored purchase payment allocation failed integrity checks');
    }
    if (!['primary', 'joint_owner', 'authorized_user', 'employee'].includes(detail.cardholderRole) ||
        !UUID.test(detail.cardholderEvidenceRef ?? '')) throw new Error('Stored purchase payment cardholder evidence failed integrity checks');
    let sourceEvidenceCurrent = false;
    try { sourceEvidenceCurrent = ownedCleanEvidenceArtifact(db, principal, row.sourceEvidenceRef).artifact_id === row.sourceEvidenceRef; }
    catch { sourceEvidenceCurrent = false; }
    return { ...detail, revision: row.revision, sourceEvidenceCurrent };
  }));
}

function paymentRecommendationFingerprint({ orderVersion, observation, allocations, candidateFingerprint, suggestion }) {
  return createHash('sha256').update(canonicalJson({
    orderVersion,
    paymentReference: observation?.paymentReference ?? null,
    orderDate: observation?.orderDate ?? null,
    merchant: observation?.merchant ?? null,
    orderTotalMinor: observation?.orderTotalMinor ?? null,
    currency: observation?.currency ?? null,
    allocations: allocations.map(({ ledgerEntryRef, amountMinor, currency, sourceEvidenceCurrent }) =>
      ({ ledgerEntryRef, amountMinor, currency, sourceEvidenceCurrent })),
    candidateFingerprint,
    suggestion,
  })).digest('hex');
}

async function preparePurchasePaymentRecommendations(db, crypto, walletRepository, { now = new Date().toISOString(), limit = 10_000 } = {}) {
  assertCrypto(crypto);
  assertTime(now);
  if (!walletRepository?.listWalletRecordsPage || !walletRepository?.readWalletRecord || !Number.isInteger(limit) || limit < 1 || limit > 10_000) {
    throw new TypeError('purchase_payment_recommendation_worker_invalid');
  }
  const rows = db.prepare(`SELECT o.order_ref AS orderRef, o.household_id AS householdId, o.owner_id AS ownerId,
      o.encrypted_observation_json AS encryptedObservation, e.version AS orderVersion
    FROM purchase_orders o JOIN entity_registry e ON e.entity_ref = o.order_ref
    JOIN household_memberships m ON m.household_id = o.household_id AND m.user_id = o.owner_id AND m.status = 'active'
    WHERE o.review_state = 'confirmed' AND e.share_scope = 'private' AND e.deleted_at IS NULL
    ORDER BY o.updated_at, o.order_ref LIMIT ?`).all(limit);
  const candidatesByOwner = new Map();
  const allocatedLedgerHashesByOwner = new Map();
  const preparedRows = [];
  for (const row of rows) {
    const principal = resolvePrincipal(db, { householdId: row.householdId, userId: row.ownerId });
    const ownerKey = `${row.householdId}\u0000${row.ownerId}`;
    if (!candidatesByOwner.has(ownerKey)) {
      candidatesByOwner.set(ownerKey, listWalletPurchasePaymentCandidates(db, walletRepository, principal));
      allocatedLedgerHashesByOwner.set(ownerKey, new Set(db.prepare(`SELECT ledger_entry_ref_sha256 AS ledgerHash
        FROM purchase_payment_current_allocations WHERE household_id = ? AND owner_id = ?`).all(row.householdId, row.ownerId)
        .map((allocation) => allocation.ledgerHash)));
    }
    const candidates = candidatesByOwner.get(ownerKey);
    const observation = await openPayloadJson(crypto, row.encryptedObservation, principal, row.orderRef, 'purchase_order_observation');
    const allocations = await currentPaymentAllocationDetails(db, principal, crypto, { orderRef: row.orderRef });
    const { orderTotalMinor, orderCurrency } = paymentOrderTotal(observation);
    const matchInput = {
      paymentReference: observation?.paymentReference ?? null,
      orderDate: observation?.orderDate ?? null,
      merchant: observation?.merchant ?? null,
      orderTotalMinor, orderCurrency, allocations,
    };
    preparedRows.push({ row, principal, ownerKey, candidates, observation, allocations, matchInput });
  }
  const candidateIndexesByOwner = new Map();
  const candidateFingerprintsByOwner = new Map();
  for (const [ownerKey, candidates] of candidatesByOwner) {
    const allocatedHashes = allocatedLedgerHashesByOwner.get(ownerKey);
    const availableCandidates = candidates.filter((candidate) => !allocatedHashes.has(paymentLedgerHash(candidate.ledgerEntryRef)));
    const index = new Map();
    for (const candidate of availableCandidates) {
      const key = exactCandidateMatchKey(candidate);
      if (!key) continue;
      const values = index.get(key) ?? [];
      values.push(candidate);
      index.set(key, values);
    }
    candidateIndexesByOwner.set(ownerKey, index);
    candidateFingerprintsByOwner.set(ownerKey, createHash('sha256').update(canonicalJson(walletPaymentCandidateFingerprint(availableCandidates))).digest('hex'));
  }

  const crossOrderMatchCounts = new Map();
  for (const prepared of preparedRows) {
    const matchKey = exactPurchasePaymentMatchKey(prepared.matchInput);
    const matches = matchKey ? candidateIndexesByOwner.get(prepared.ownerKey).get(matchKey) ?? [] : [];
    prepared.availableCandidates = matchKey ? matches : [];
    prepared.candidateFingerprint = candidateFingerprintsByOwner.get(prepared.ownerKey);
    prepared.matches = exactPurchasePaymentMatches(prepared.matchInput, prepared.availableCandidates);
    for (const match of prepared.matches) crossOrderMatchCounts.set(match.ledgerEntryRef, (crossOrderMatchCounts.get(match.ledgerEntryRef) ?? 0) + 1);
  }

  let updated = 0;
  let unchanged = 0;
  const states = { unique_exact_match: 0, ambiguous: 0, none: 0, unavailable: 0 };
  for (const prepared of preparedRows) {
    const { row, principal, observation, allocations, availableCandidates, matches, matchInput } = prepared;
    let suggestion = suggestExactPurchasePayment(matchInput, availableCandidates);
    if (matches.some((candidate) => (crossOrderMatchCounts.get(candidate.ledgerEntryRef) ?? 0) > 1)) {
      suggestion = { state: 'ambiguous', candidateCount: matches.length, reason: 'posted_purchase_matches_multiple_orders' };
    }
    const state = suggestion.state;
    const fingerprint = paymentRecommendationFingerprint({ orderVersion: row.orderVersion, observation, allocations, candidateFingerprint: prepared.candidateFingerprint, suggestion });
    states[state] += 1;
    const existing = db.prepare(`SELECT input_fingerprint_sha256 AS fingerprint FROM purchase_payment_recommendations
      WHERE order_ref = ? AND household_id = ? AND owner_id = ?`).get(row.orderRef, row.householdId, row.ownerId);
    if (existing?.fingerprint === fingerprint) { unchanged += 1; continue; }
    const encrypted = await sealPayloadJson(crypto, {
      schemaVersion: 1,
      orderRef: row.orderRef,
      orderVersion: row.orderVersion,
      state,
      suggestion,
      sourceCoverage: 'owner_confirmed_private_wallet_records_only',
      ownerConfirmationRequired: state === 'unique_exact_match',
      automaticAllocationCreated: false,
      evaluatedAt: now,
    }, principal, row.orderRef, 'purchase_payment_recommendation');
    db.prepare(`INSERT INTO purchase_payment_recommendations
      (order_ref, household_id, owner_id, order_version, status, input_fingerprint_sha256,
       encrypted_recommendation_json, evaluated_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(order_ref) DO UPDATE SET order_version = excluded.order_version, status = excluded.status,
        input_fingerprint_sha256 = excluded.input_fingerprint_sha256,
        encrypted_recommendation_json = excluded.encrypted_recommendation_json,
        evaluated_at = excluded.evaluated_at, updated_at = excluded.updated_at
      WHERE purchase_payment_recommendations.household_id = excluded.household_id
        AND purchase_payment_recommendations.owner_id = excluded.owner_id`)
      .run(row.orderRef, row.householdId, row.ownerId, row.orderVersion, state, fingerprint, encrypted, now, now);
    updated += 1;
  }
  return { considered: rows.length, updated, unchanged, states, sourceCoverage: 'owner_confirmed_private_wallet_records_only', externalActionsSubmitted: false };
}

async function getPurchasePaymentRecommendation(db, session, crypto, orderRef) {
  assertCrypto(crypto);
  const principal = principalFor(db, session);
  requireOwnedEntity(db, principal, orderRef);
  const row = db.prepare(`SELECT r.order_version AS orderVersion, r.status, r.input_fingerprint_sha256 AS fingerprint,
      r.encrypted_recommendation_json AS encryptedRecommendation, r.evaluated_at AS evaluatedAt
    FROM purchase_payment_recommendations r JOIN entity_registry e ON e.entity_ref = r.order_ref
    WHERE r.order_ref = ? AND r.household_id = ? AND r.owner_id = ? AND e.deleted_at IS NULL`)
    .get(orderRef, principal.householdId, principal.userId);
  if (!row) return null;
  const value = await openPayloadJson(crypto, row.encryptedRecommendation, principal, orderRef, 'purchase_payment_recommendation');
  if (value?.schemaVersion !== 1 || value.orderRef !== orderRef || value.orderVersion !== row.orderVersion || value.state !== row.status ||
      !['unique_exact_match', 'ambiguous', 'none', 'unavailable'].includes(row.status) ||
      !/^[a-f0-9]{64}$/.test(row.fingerprint) || value.evaluatedAt !== row.evaluatedAt || value.automaticAllocationCreated !== false) {
    throw new Error('Stored purchase payment recommendation failed integrity checks');
  }
  return { ...value, prepared: true, currentness: 'worker_snapshot', inputFingerprint: row.fingerprint };
}

export async function getPurchaseOrderPaymentWorkspace(db, session, crypto, orderRef, resolveWalletPayment = null) {
  assertCrypto(crypto);
  const principal = principalFor(db, session);
  const row = db.prepare(`SELECT o.review_state AS reviewState, o.encrypted_observation_json AS encryptedObservation,
      e.version AS version, o.review_ref AS reviewRef
    FROM purchase_orders o JOIN entity_registry e ON e.entity_ref = o.order_ref
    WHERE o.order_ref = ? AND o.household_id = ? AND o.owner_id = ? AND e.deleted_at IS NULL`).get(orderRef, principal.householdId, principal.userId);
  if (!row) throw new NotFoundError();
  requireOwnedEntity(db, principal, orderRef);
  requireOwnedEntity(db, principal, row.reviewRef);
  const observation = await openPayloadJson(crypto, row.encryptedObservation, principal, orderRef, 'purchase_order_observation');
  const { orderTotalMinor, orderCurrency } = paymentOrderTotal(observation);
  const storedAllocations = await currentPaymentAllocationDetails(db, principal, crypto, { orderRef });
  const allocations = storedAllocations.map((allocation) => {
    if (resolveWalletPayment === null) return allocation;
    try {
      const payment = validateWalletPurchasePayment(resolveWalletPayment(allocation.ledgerEntryRef));
      const walletSourceCurrent = payment.ledgerEntryRef === allocation.ledgerEntryRef &&
        payment.amountMinor === allocation.sourceAmountMinor && payment.currency === allocation.currency &&
        payment.accountRef === allocation.accountRef && payment.memberId === allocation.memberId &&
        payment.sourceEvidenceRef === allocation.sourceEvidenceRef && payment.cardholderRole === allocation.cardholderRole &&
        payment.cardholderEvidenceRef === allocation.cardholderEvidenceRef && payment.cardholderEvidenceCurrent === true;
      return { ...allocation, sourceEvidenceCurrent: allocation.sourceEvidenceCurrent && walletSourceCurrent };
    } catch { return { ...allocation, sourceEvidenceCurrent: false }; }
  });
  const reconciliation = summarizeOrderPaymentReconciliation({
    orderTotalMinor,
    orderCurrency,
    allocations: allocations.map(({ ledgerEntryRef, amountMinor, currency, sourceEvidenceCurrent }) => ({ ledgerEntryRef, amountMinor, currency, sourceEvidenceCurrent })),
  });
  return {
    orderRef,
    version: row.version,
    reviewState: row.reviewState,
    orderTotalMinor,
    orderCurrency,
    orderDate: observation?.orderDate ?? null,
    paymentReference: observation?.paymentReference ?? null,
    merchant: observation?.merchant ?? null,
    totalFactStatus: observation?.orderTotalMinor?.status ?? 'unknown',
    currencyFactStatus: observation?.currency?.status ?? 'unknown',
    reconciliation,
    allocations,
    sourceCoverage: 'owner_entered_only',
    liveSource: 'not_connected',
    externalActionsSubmitted: false,
  };
}

export async function allocatePurchaseOrderPayment(db, session, crypto, {
  orderRef, expectedVersion, clientActionId, ledgerEntryRef, amountMinor,
  ownerConfirmed, supersedesRef = null, correctionReason = null, now = new Date().toISOString(),
}, resolveWalletPayment) {
  assertCrypto(crypto);
  assertTime(now);
  if (!UUID.test(orderRef ?? '') || !Number.isInteger(expectedVersion) || expectedVersion < 1 ||
      !SAFE_CLIENT_ACTION.test(clientActionId ?? '') || !UUID.test(ledgerEntryRef ?? '') ||
      !Number.isSafeInteger(amountMinor) || amountMinor <= 0 || ownerConfirmed !== true ||
      (supersedesRef !== null && !UUID.test(supersedesRef)) ||
      (correctionReason !== null && (typeof correctionReason !== 'string' || correctionReason.length > 500)) ||
      typeof resolveWalletPayment !== 'function') throw new TypeError('purchase_payment_allocation_invalid');
  const principal = principalFor(db, session);
  const prior = priorOwnedCommand(db, principal, orderRef, clientActionId);
  if (prior) return prior;
  const order = db.prepare(`SELECT review_state AS reviewState, encrypted_observation_json AS encryptedObservation, review_ref AS reviewRef
    FROM purchase_orders WHERE order_ref = ? AND household_id = ? AND owner_id = ?`).get(orderRef, principal.householdId, principal.userId);
  if (!order) throw new NotFoundError();
  const orderEntity = requireOwnedEntity(db, principal, orderRef);
  requireOwnedEntity(db, principal, order.reviewRef);
  if (order.reviewState !== 'confirmed') throw new TypeError('purchase_order_must_be_confirmed');
  if (orderEntity.version !== expectedVersion) throw new ConflictError(orderEntity.version);
  const observation = await openPayloadJson(crypto, order.encryptedObservation, principal, orderRef, 'purchase_order_observation');
  const { orderTotalMinor, orderCurrency } = paymentOrderTotal(observation);
  if (orderTotalMinor === null || orderCurrency === null) throw new TypeError('purchase_order_total_unknown');

  const payment = validateWalletPurchasePayment(resolveWalletPayment());
  const proposed = validatePurchasePaymentAllocation({ orderRef, orderTotalMinor, orderCurrency, payment, amountMinor });
  const cleanEvidence = ownedCleanEvidenceArtifact(db, principal, payment.sourceEvidenceRef);
  const ledgerEntryHash = paymentLedgerHash(payment.ledgerEntryRef);
  const idempotencyKey = paymentIdempotencyHash(principal, clientActionId);
  const currentForOrder = await currentPaymentAllocationDetails(db, principal, crypto, { orderRef });
  const currentForPayment = await currentPaymentAllocationDetails(db, principal, crypto, { ledgerEntryHash });
  const previous = supersedesRef === null ? null : currentForOrder.find((allocation) => allocation.id === supersedesRef) ?? null;
  if (supersedesRef !== null && !previous) throw new NotFoundError();
  if (supersedesRef === null && correctionReason?.trim()) throw new TypeError('A correction reason requires a superseded allocation');
  if (supersedesRef !== null && !correctionReason?.trim()) throw new TypeError('A payment allocation correction requires a reason');
  const samePayment = currentForOrder.find((allocation) => allocation.ledgerEntryRef === payment.ledgerEntryRef);
  if (samePayment && samePayment.id !== supersedesRef) throw new TypeError('purchase_payment_allocation_exists_use_correction');
  const remainingOrderTotal = currentForOrder.filter((allocation) => allocation.id !== supersedesRef)
    .reduce((sum, allocation) => sum + allocation.amountMinor, 0);
  if (!Number.isSafeInteger(remainingOrderTotal) || remainingOrderTotal + amountMinor > orderTotalMinor) {
    throw new RangeError('purchase_payment_allocations_exceed_order_total');
  }
  const remainingPaymentAmount = currentForPayment.filter((allocation) => allocation.id !== supersedesRef)
    .reduce((sum, allocation) => sum + allocation.amountMinor, 0);
  if (!Number.isSafeInteger(remainingPaymentAmount) || remainingPaymentAmount + amountMinor > -payment.amountMinor) {
    throw new RangeError('purchase_payment_allocations_exceed_posted_entry');
  }
  const allocationRef = randomUUID();
  const revision = previous ? previous.revision + 1 : 1;
  const fingerprintInput = {
    orderRef, ledgerEntryRef: payment.ledgerEntryRef, accountRef: payment.accountRef, memberId: payment.memberId,
    cardholderRole: payment.cardholderRole, cardholderEvidenceRef: payment.cardholderEvidenceRef,
    amountMinor, currency: payment.currency, sourceEvidenceRef: cleanEvidence.artifact_id,
    supersedesRef, correctionReason: correctionReason?.trim() ?? null, ownerConfirmed: true,
  };
  const fingerprint = createHash('sha256').update(canonicalJson(fingerprintInput)).digest('hex');
  const encryptedDetails = await sealPayloadJson(crypto, {
    id: allocationRef, orderRef, ledgerEntryRef: payment.ledgerEntryRef,
    accountRef: proposed.accountRef, memberId: proposed.memberId, cardholderRole: proposed.cardholderRole,
    cardholderEvidenceRef: proposed.cardholderEvidenceRef, amountMinor, sourceAmountMinor: payment.amountMinor,
    currency: proposed.currency, sourceEvidenceRef: cleanEvidence.artifact_id,
    status: 'owner_asserted', sourceCoverage: 'owner_entered_only', ownerConfirmed: true,
    confirmedByUserId: principal.userId, recordedAt: now,
    supersedesRef, correctionReason: correctionReason?.trim() ?? null,
  }, principal, allocationRef, 'purchase_payment_allocation');
  const lockHashes = [...new Set([
    paymentLockHash('order', orderRef),
    paymentLockHash('wallet_ledger_entry', ledgerEntryHash),
    ...(previous && previous.ledgerEntryRef !== payment.ledgerEntryRef
      ? [paymentLockHash('wallet_ledger_entry', paymentLedgerHash(previous.ledgerEntryRef))]
      : []),
  ])];
  for (const lockHash of lockHashes) db.prepare(`INSERT OR IGNORE INTO purchase_payment_allocation_locks (household_id, owner_id, lock_key_sha256, version)
    VALUES (?, ?, ?, 0)`).run(principal.householdId, principal.userId, lockHash);
  const lockVersions = db.prepare(`SELECT lock_key_sha256 AS lockHash, version FROM purchase_payment_allocation_locks
    WHERE household_id = ? AND owner_id = ? AND lock_key_sha256 IN (${lockHashes.map(() => '?').join(', ')})`)
    .all(principal.householdId, principal.userId, ...lockHashes);
  if (lockVersions.length !== lockHashes.length) throw new Error('Purchase payment allocation locks are incomplete');
  const versions = new Map(lockVersions.map((lock) => [lock.lockHash, lock.version]));
  const create = db.transaction(() => {
    const raced = db.prepare(`SELECT order_ref AS orderRef, input_fingerprint_sha256 AS fingerprint
      FROM purchase_payment_allocations WHERE household_id = ? AND owner_id = ? AND idempotency_key_sha256 = ?`)
      .get(principal.householdId, principal.userId, idempotencyKey);
    if (raced) {
      if (raced.orderRef !== orderRef || raced.fingerprint !== fingerprint) throw new ConflictError(orderEntity.version);
      const replayed = priorOwnedCommand(db, principal, orderRef, clientActionId);
      if (replayed) return replayed;
      throw new Error('Purchase payment allocation idempotency record is incomplete');
    }
    for (const lockHash of lockHashes) {
      const update = db.prepare(`UPDATE purchase_payment_allocation_locks SET version = version + 1
        WHERE household_id = ? AND owner_id = ? AND lock_key_sha256 = ? AND version = ?`)
        .run(principal.householdId, principal.userId, lockHash, versions.get(lockHash));
      if (update.changes !== 1) throw new ConflictError(orderEntity.version);
    }
    const currentPayment = validateWalletPurchasePayment(resolveWalletPayment());
    if (canonicalJson(currentPayment) !== canonicalJson(payment)) throw new TypeError('purchase_payment_source_changed');
    const evidenceDuringCommit = ownedCleanEvidenceArtifact(db, principal, currentPayment.sourceEvidenceRef);
    if (evidenceDuringCommit.artifact_id !== cleanEvidence.artifact_id) throw new NotFoundError();
    const currentOrder = db.prepare('SELECT review_state FROM purchase_orders WHERE order_ref = ? AND household_id = ? AND owner_id = ?')
      .get(orderRef, principal.householdId, principal.userId);
    if (!currentOrder || currentOrder.review_state !== 'confirmed') throw new TypeError('purchase_order_must_be_confirmed');
    registerEntity(db, principal, { entityRef: allocationRef, moduleId: 'purchases', entityType: 'purchase_payment_allocation', now });
    db.prepare(`INSERT INTO purchase_payment_allocations
      (allocation_ref, household_id, owner_id, order_ref, ledger_entry_ref_sha256, idempotency_key_sha256,
       input_fingerprint_sha256, revision, supersedes_ref, source_evidence_ref, encrypted_details_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(allocationRef, principal.householdId, principal.userId, orderRef, ledgerEntryHash, idempotencyKey,
        fingerprint, revision, supersedesRef, evidenceDuringCommit.artifact_id, encryptedDetails, now);
    return applyVersionedCommand(db, principal, {
      entityRef: orderRef, expectedVersion, clientActionId,
      actionType: 'purchases.order.payment_allocation_confirmed',
      eventType: 'purchases.order.payment_allocation_confirmed',
      sourceRef: evidenceDuringCommit.artifact_id,
      eventPayload: { order_ref: orderRef, allocation_ref: allocationRef, evidence_status: 'owner_asserted' },
      now,
    }, () => ({ result: { allocationRef, orderRef, revision, evidenceStatus: 'owner_asserted', sourceCoverage: 'owner_entered_only', externalActionsSubmitted: false } }));
  });
  return create.immediate();
}

export function createPurchaseRepository(db, payloadCryptor) {
  assertCrypto(payloadCryptor);
  return Object.freeze({
    createImportReview: (session, input, authorization) => createPurchaseImportReview(db, session, payloadCryptor, input, authorization),
    matchGmailEventToOrder: (session, input) => matchGmailEventToPurchaseOrder(db, session, payloadCryptor, input),
    matchGmailReceiptToReturnPackage: (session, input) => matchGmailReceiptToReturnPackage(db, session, payloadCryptor, input),
    matchMicrosoftGraphEventToOrder: (session, input) => matchMicrosoftGraphEventToPurchaseOrder(db, session, payloadCryptor, input),
    matchMicrosoftGraphReceiptToReturnPackage: (session, input) => matchMicrosoftGraphReceiptToReturnPackage(db, session, payloadCryptor, input),
    getImportReview: (session, reviewRef) => getPurchaseImportReview(db, session, payloadCryptor, reviewRef),
    itemReviewContext: (session, itemRef) => getPurchaseItemReviewContext(db, session, payloadCryptor, itemRef),
    listOrders: (session, reviewRef) => listPurchaseOrders(db, session, payloadCryptor, reviewRef),
    listOrderPage: (session, reviewRef, options) => listPurchaseOrderPage(db, session, payloadCryptor, reviewRef, options),
    listItems: (session, orderRef) => listPurchaseItems(db, session, payloadCryptor, orderRef),
    listItemPage: (session, reviewRef, orderRef, options) => listPurchaseItemPage(db, session, payloadCryptor, reviewRef, orderRef, options),
    confirmOrder: (session, input) => confirmPurchaseOrder(db, session, input),
    scheduleDecisionReminders: (options) => schedulePurchaseReturnDecisionReminders(db, options),
    orderPaymentWorkspace: (session, orderRef, resolveWalletPayment = null) => getPurchaseOrderPaymentWorkspace(db, session, payloadCryptor, orderRef, resolveWalletPayment),
    preparePaymentRecommendations: (walletRepository, options) => preparePurchasePaymentRecommendations(db, payloadCryptor, walletRepository, options),
    paymentRecommendation: (session, orderRef) => getPurchasePaymentRecommendation(db, session, payloadCryptor, orderRef),
    allocateOrderPayment: (session, input, resolveWalletPayment) => allocatePurchaseOrderPayment(db, session, payloadCryptor, input, resolveWalletPayment),
    rejectOrder: (session, input) => rejectPurchaseOrder(db, session, payloadCryptor, input),
    decideItem: (session, input) => recordPurchaseItemDecision(db, session, payloadCryptor, input),
    recordItemDeadline: (session, input) => recordPurchaseItemDeadline(db, session, payloadCryptor, input),
    decisionHistory: (session, itemRef) => getPurchaseDecisionHistory(db, session, payloadCryptor, itemRef),
    returnIntents: (session, itemRef) => listPurchaseReturnIntents(db, session, itemRef),
    returnWorkspace: (session) => listPurchaseReturnWorkspace(db, session, payloadCryptor),
    createReturnCase: (session, input) => createPurchaseReturnCase(db, session, payloadCryptor, input),
    selectReturnMethod: (session, input) => selectPurchaseReturnMethod(db, session, payloadCryptor, input),
    createReturnPackage: (session, input) => createPurchaseReturnPackage(db, session, payloadCryptor, input),
    recordReturnPackageEvent: (session, input) => recordPurchaseReturnPackageEvent(db, session, payloadCryptor, input),
    returnTripWorkspace: (session) => purchaseReturnTripWorkspace(db, session, payloadCryptor),
    saveReturnTripPlan: (session, input) => savePurchaseReturnTripPlan(db, session, payloadCryptor, input),
    transitionReturnTrip: (session, input) => transitionPurchaseReturnTrip(db, session, payloadCryptor, input),
    acknowledgeReturnTrip: (session, input) => acknowledgePurchaseReturnTrip(db, session, payloadCryptor, input),
    returnModeArtifact: (session, tripRef, packageRef, now) => getPurchaseReturnModeArtifact(db, session, payloadCryptor, tripRef, packageRef, now),
    refundWorkspace: (session) => listPurchaseRefundWorkspace(db, session, payloadCryptor),
    refundEffectWorkspace: (session, expectationRef) => getPurchaseRefundEffectWorkspace(db, session, payloadCryptor, expectationRef),
    createRefundExpectation: (session, input) => createPurchaseRefundExpectation(db, session, payloadCryptor, input),
    reportRefundObservation: (session, input) => reportPurchaseRefundObservation(db, session, payloadCryptor, input),
    allocateRefund: (session, input) => allocatePurchaseRefund(db, session, payloadCryptor, input),
    sourceCoverageWorkspace: (session) => sourceCoverageWorkspace(db, session),
    sourceCoverageArtifact: (session, sourceAccountId, artifactId) => getSourceCoverageArtifact(db, session, sourceAccountId, artifactId),
    createSourceCoverageReconciliation: (session, input) => createSourceCoverageReconciliation(db, session, payloadCryptor, input),
    sourceCoverageDetail: (session, coverageRef) => getSourceCoverageDetail(db, session, payloadCryptor, coverageRef),
  });
}
