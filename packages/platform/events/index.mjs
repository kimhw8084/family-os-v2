import { randomUUID } from 'node:crypto';
import { getScopedEntity, NotFoundError, resolvePrincipal } from '../authz/index.mjs';

const EVENT_TYPE = /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9_]*){1,4}$/;
const BLOCKED_KEYS = /password|passwd|secret|token|cookie|authorization|credential|email_body|html|raw_content|qr_data|label_data|file_path|address/i;
const SAFE_REFERENCE = /^(?!.*(?:@|:\/\/|\?\?|\.\.|\\|\s))[A-Za-z0-9][A-Za-z0-9._:/-]{0,179}$/;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

function assertReferencePayload(value, path = 'payload') {
  if (value === null || typeof value === 'boolean' || Number.isSafeInteger(value)) return;
  if (typeof value === 'string') {
    if (!SAFE_REFERENCE.test(value)) {
      throw new TypeError(`${path} must be an opaque reference or status code`);
    }
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > 100) throw new TypeError(`${path} list is too large`);
    for (const item of value) assertReferencePayload(item, path);
    return;
  }
  if (!value || typeof value !== 'object') throw new TypeError(`${path} is not a safe reference payload`);
  for (const [key, child] of Object.entries(value)) {
    if (BLOCKED_KEYS.test(key)) throw new TypeError(`Sensitive payload key is forbidden: ${key}`);
    if (!/^(?:[a-z][a-z0-9_]*_(?:id|ref|version|status|state|kind|code|count|seen|accepted|ambiguous)|id|version|status|state|kind|code|count|priority)$/.test(key)) {
      throw new TypeError(`Event payload field is not a reference or status: ${key}`);
    }
    assertReferencePayload(child, `${path}.${key}`);
  }
}

export function validateEventEnvelope(event) {
  if (!event || typeof event !== 'object') throw new TypeError('Event envelope is required');
  if (!EVENT_TYPE.test(event.type)) throw new TypeError('Invalid event type');
  if (!Number.isInteger(event.schemaVersion) || event.schemaVersion < 1) throw new TypeError('Invalid event schema version');
  for (const key of ['eventId', 'householdId', 'subjectRef', 'ownerId', 'occurredAt', 'recordedAt', 'correlationId']) {
    if (typeof event[key] !== 'string' || event[key].length === 0) throw new TypeError(`Event ${key} is required`);
  }
  for (const key of ['eventId', 'householdId', 'subjectRef', 'ownerId', 'correlationId']) {
    if (!SAFE_REFERENCE.test(event[key])) throw new TypeError(`Event ${key} must be an opaque reference`);
  }
  for (const key of ['occurredAt', 'recordedAt']) {
    if (!ISO_INSTANT.test(event[key]) || !Number.isFinite(Date.parse(event[key]))) throw new TypeError(`Event ${key} must be a UTC instant`);
  }
  if (event.sourceRef !== null && event.sourceRef !== undefined && !SAFE_REFERENCE.test(event.sourceRef)) throw new TypeError('Event sourceRef must be an opaque reference');
  if (event.causationId !== null && event.causationId !== undefined && !SAFE_REFERENCE.test(event.causationId)) throw new TypeError('Event causationId must be an opaque reference');
  if (!event.payload || typeof event.payload !== 'object' || Array.isArray(event.payload)) throw new TypeError('Event payload must be a reference object');
  assertReferencePayload(event.payload);
  if (JSON.stringify(event.payload).length > 16_384) throw new RangeError('Event payload is too large');
  return event;
}

export function insertOutboxEvent(db, event) {
  validateEventEnvelope(event);
  const result = db.prepare(`
    INSERT INTO event_outbox
      (event_id, event_type, schema_version, household_id, subject_ref, owner_id,
       occurred_at, recorded_at, source_ref, correlation_id, causation_id,
       payload_json, available_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(event_id) DO NOTHING
  `).run(
    event.eventId, event.type, event.schemaVersion, event.householdId, event.subjectRef,
    event.ownerId, event.occurredAt, event.recordedAt, event.sourceRef ?? null,
    event.correlationId, event.causationId ?? null, JSON.stringify(event.payload ?? {}),
    event.availableAt ?? event.recordedAt,
  );
  return { inserted: result.changes === 1, eventId: event.eventId };
}

export function claimOutboxEvent(db, workerId, { now = new Date().toISOString(), leaseMs = 30_000 } = {}) {
  if (typeof workerId !== 'string' || !/^[A-Za-z0-9:_-]{1,120}$/.test(workerId) || !Number.isInteger(leaseMs) || leaseMs < 1000 || leaseMs > 300_000 || !ISO_INSTANT.test(now)) throw new TypeError('Invalid outbox lease');
  const leaseUntil = new Date(Date.parse(now) + leaseMs).toISOString();
  const claim = db.transaction(() => {
    const row = db.prepare(`
      SELECT event_id FROM event_outbox
      WHERE published_at IS NULL AND available_at <= ?
        AND (lease_expires_at IS NULL OR lease_expires_at <= ?)
      ORDER BY available_at, recorded_at, event_id LIMIT 1
    `).get(now, now);
    if (!row) return null;
    const update = db.prepare(`UPDATE event_outbox SET lease_owner = ?, lease_expires_at = ?, attempt_count = attempt_count + 1 WHERE event_id = ? AND published_at IS NULL AND (lease_expires_at IS NULL OR lease_expires_at <= ?)`)
      .run(workerId, leaseUntil, row.event_id, now);
    if (update.changes !== 1) return null;
    return db.prepare('SELECT * FROM event_outbox WHERE event_id = ?').get(row.event_id);
  });
  return claim.immediate();
}

export function markOutboxPublished(db, eventId, workerId, { now = new Date().toISOString() } = {}) {
  if (!ISO_INSTANT.test(now) || !Number.isFinite(Date.parse(now))) throw new TypeError('Invalid publish timestamp');
  const result = db.prepare(`
    UPDATE event_outbox SET published_at = ?, lease_owner = NULL, lease_expires_at = NULL, last_error_code = NULL
    WHERE event_id = ? AND lease_owner = ? AND published_at IS NULL AND lease_expires_at > ?
  `).run(now, eventId, workerId, now);
  return result.changes === 1;
}

export function recordOutboxFailure(db, eventId, workerId, errorCode, { now = new Date().toISOString(), retryMs = 5000, maxAttempts = 8 } = {}) {
  if (!/^[a-z0-9_]{1,64}$/i.test(errorCode)) throw new TypeError('Use a safe error code, not an exception message');
  if (!ISO_INSTANT.test(now) || !Number.isFinite(Date.parse(now)) || !Number.isInteger(maxAttempts) || maxAttempts < 1 || !Number.isFinite(retryMs) || retryMs < 0) throw new TypeError('Invalid outbox retry policy');
  const row = db.prepare('SELECT attempt_count, schema_version FROM event_outbox WHERE event_id = ? AND lease_owner = ? AND published_at IS NULL AND lease_expires_at > ?').get(eventId, workerId, now);
  if (!row) return false;
  const delay = Math.min(3_600_000, Math.max(1000, retryMs) * 2 ** Math.max(0, row.attempt_count - 1));
  const terminal = row.attempt_count >= maxAttempts;
  const fail = db.transaction(() => {
    const update = db.prepare(`UPDATE event_outbox SET lease_owner = NULL, lease_expires_at = NULL, last_error_code = ?, available_at = ? WHERE event_id = ? AND lease_owner = ? AND published_at IS NULL AND lease_expires_at > ?`)
      .run(errorCode, terminal ? '9999-12-31T23:59:59.999Z' : new Date(Date.parse(now) + delay).toISOString(), eventId, workerId, now);
    if (update.changes === 1 && terminal) db.prepare(`INSERT INTO event_dead_letters (dead_letter_id, consumer_id, event_id, reason_code, schema_version, created_at) VALUES (?, 'outbox-publisher', ?, 'publish_retry_exhausted', ?, ?)
      ON CONFLICT(consumer_id, event_id) DO NOTHING`).run(randomUUID(), eventId, row.schema_version, now);
  });
  fail.immediate();
  return true;
}

export function consumeEvent(db, consumerId, eventId, { supportedVersions, handlers, now = new Date().toISOString() }) {
  if (!consumerId || !Array.isArray(supportedVersions)) throw new TypeError('Consumer contract is required');
  const consume = db.transaction(() => {
    const prior = db.prepare('SELECT result_code FROM consumer_receipts WHERE consumer_id = ? AND event_id = ?').get(consumerId, eventId);
    if (prior) return { processed: false, duplicate: true, resultCode: prior.result_code };
    const row = db.prepare('SELECT * FROM event_outbox WHERE event_id = ?').get(eventId);
    if (!row) return { processed: false, missing: true };
    const handler = handlers?.[row.event_type];
    if (!handler || !supportedVersions.includes(row.schema_version)) {
      db.prepare(`INSERT INTO event_dead_letters (dead_letter_id, consumer_id, event_id, reason_code, schema_version, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(randomUUID(), consumerId, eventId, handler ? 'unsupported_schema_version' : 'unknown_event_type', row.schema_version, now);
      db.prepare(`INSERT INTO consumer_receipts (consumer_id, event_id, received_at, result_code) VALUES (?, ?, ?, 'dead_lettered')`)
        .run(consumerId, eventId, now);
      return { processed: true, deadLetter: true };
    }
    const event = {
      eventId: row.event_id,
      type: row.event_type,
      schemaVersion: row.schema_version,
      householdId: row.household_id,
      subjectRef: row.subject_ref,
      ownerId: row.owner_id,
      occurredAt: row.occurred_at,
      recordedAt: row.recorded_at,
      sourceRef: row.source_ref,
      correlationId: row.correlation_id,
      causationId: row.causation_id,
      payload: JSON.parse(row.payload_json),
    };
    handler(event, db);
    db.prepare(`INSERT INTO consumer_receipts (consumer_id, event_id, received_at, result_code) VALUES (?, ?, ?, 'applied')`)
      .run(consumerId, eventId, now);
    return { processed: true, applied: true };
  });
  return consume.immediate();
}

/** Return a household-scoped event page with each subject permission-checked. */
export function listAuthorizedEvents(db, principal, {
  cursor = null,
  limit = 100,
} = {}) {
  const authorizedPrincipal = resolvePrincipal(db, principal);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new TypeError('Invalid event page size');
  if (cursor !== null && (!cursor || typeof cursor.recordedAt !== 'string' || typeof cursor.eventId !== 'string')) throw new TypeError('Invalid event cursor');
  const rows = cursor
    ? db.prepare(`SELECT * FROM event_outbox WHERE household_id = ? AND (recorded_at > ? OR (recorded_at = ? AND event_id > ?)) ORDER BY recorded_at, event_id LIMIT ?`)
      .all(authorizedPrincipal.householdId, cursor.recordedAt, cursor.recordedAt, cursor.eventId, limit)
    : db.prepare(`SELECT * FROM event_outbox WHERE household_id = ? ORDER BY recorded_at, event_id LIMIT ?`)
      .all(authorizedPrincipal.householdId, limit);
  const events = [];
  for (const row of rows) {
    let access;
    try {
      access = getScopedEntity(db, authorizedPrincipal, row.subject_ref, { access: 'full' });
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
      try {
        access = getScopedEntity(db, authorizedPrincipal, row.subject_ref, { access: 'summary' });
      } catch (summaryError) {
        if (!(summaryError instanceof NotFoundError)) throw summaryError;
        continue;
      }
    }
    const common = { eventId: row.event_id, subjectRef: row.subject_ref, occurredAt: row.occurred_at, recordedAt: row.recorded_at };
    if (access.access === 'summary') {
      events.push({ ...common, type: 'record.summary_changed', schemaVersion: 1, payload: { version: access.version, summary: access.summary } });
      continue;
    }
    let rawPayload;
    try { rawPayload = JSON.parse(row.payload_json); } catch { continue; }
    const payload = {};
    for (const [key, value] of Object.entries(rawPayload)) {
      if (/^(?:version|priority|[a-z][a-z0-9_]*_(?:version|count|seen|accepted|ambiguous))$/.test(key) && Number.isSafeInteger(value)) payload[key] = value;
      else if (/^(?:status|state|kind|code)$/.test(key) && typeof value === 'string' && /^[a-z0-9_.-]{1,80}$/.test(value)) payload[key] = value;
    }
    events.push({ ...common, type: row.event_type, schemaVersion: row.schema_version, payload });
  }
  const lastScanned = rows.at(-1);
  return {
    events,
    nextCursor: lastScanned ? { recordedAt: lastScanned.recorded_at, eventId: lastScanned.event_id } : cursor,
  };
}

