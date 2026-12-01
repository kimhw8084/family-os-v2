import { randomUUID } from 'node:crypto';
import { ConflictError, requireEntityWrite } from '../authz/index.mjs';
import { insertOutboxEvent } from '../events/index.mjs';

const CLIENT_ACTION_ID = /^[A-Za-z0-9_-]{8,128}$/;
const BLOCKED_KEYS = /password|passwd|secret|token|cookie|authorization|credential|email_body|html|raw_content|qr_data|label_data|file_path/i;

function assertNoSecrets(value, path = 'result') {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const child of value) assertNoSecrets(child, path);
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (BLOCKED_KEYS.test(key)) throw new TypeError(`${path} contains a field that must not be persisted: ${key}`);
    assertNoSecrets(child, `${path}.${key}`);
  }
}

export function applyVersionedCommand(db, principal, {
  entityRef,
  expectedVersion,
  clientActionId,
  actionType,
  eventType,
  eventVersion = 1,
  eventPayload = {},
  sourceRef = null,
  correlationId = randomUUID(),
  causationId = null,
  now = new Date().toISOString(),
}, apply) {
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) throw new TypeError('Expected version is required');
  if (typeof clientActionId !== 'string' || !CLIENT_ACTION_ID.test(clientActionId)) throw new TypeError('A stable client action ID is required');
  if (!/^[a-z][a-z0-9_.-]{2,80}$/.test(actionType ?? '')) throw new TypeError('Invalid action type');
  if (typeof apply !== 'function') throw new TypeError('Command apply function is required');
  const command = db.transaction(() => {
    const entity = requireEntityWrite(db, principal, entityRef);
    const prior = db.prepare(`SELECT entity_ref, result_json, event_id FROM command_receipts WHERE household_id = ? AND actor_user_id = ? AND client_action_id = ?`)
      .get(principal.householdId, principal.userId, clientActionId);
    if (prior) {
      if (prior.entity_ref !== entityRef) throw new ConflictError(entity.version);
      return { ...JSON.parse(prior.result_json), eventId: prior.event_id, replayed: true };
    }
    if (entity.version !== expectedVersion) throw new ConflictError(entity.version);
    const applied = apply({ db, entity, principal, now });
    if (!applied || typeof applied !== 'object' || !Object.hasOwn(applied, 'result')) throw new TypeError('Command handler must return a result');
    assertNoSecrets(applied.result);
    const resultText = JSON.stringify(applied.result);
    if (resultText.length > 16_384) throw new RangeError('Command result is too large');
    const update = db.prepare(`UPDATE entity_registry SET version = version + 1, updated_at = ? WHERE entity_ref = ? AND household_id = ? AND version = ?`)
      .run(now, entityRef, principal.householdId, expectedVersion);
    if (update.changes !== 1) throw new ConflictError(entity.version);
    const eventId = randomUUID();
    insertOutboxEvent(db, {
      eventId,
      type: eventType,
      schemaVersion: eventVersion,
      householdId: principal.householdId,
      subjectRef: entityRef,
      ownerId: entity.owner_id,
      occurredAt: now,
      recordedAt: now,
      sourceRef,
      correlationId,
      causationId,
      payload: { entity_ref: entityRef, version: expectedVersion + 1, ...eventPayload },
    });
    db.prepare(`INSERT INTO audit_events (audit_id, household_id, actor_user_id, action, entity_ref, before_version, after_version, evidence_ref, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(randomUUID(), principal.householdId, principal.userId, actionType, entityRef, expectedVersion, expectedVersion + 1, sourceRef, JSON.stringify({ eventType }), now);
    db.prepare(`INSERT INTO command_receipts (household_id, actor_user_id, client_action_id, entity_ref, result_json, event_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(principal.householdId, principal.userId, clientActionId, entityRef, resultText, eventId, now);
    return { ...applied.result, version: expectedVersion + 1, eventId, replayed: false };
  });
  return command.immediate();
}

