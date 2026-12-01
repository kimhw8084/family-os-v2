import { randomUUID } from 'node:crypto';
import { getScopedEntity, NotFoundError, registerEntity } from '../authz/index.mjs';
import { applyVersionedCommand } from '../commands/index.mjs';
import { insertOutboxEvent } from '../events/index.mjs';

const REASONS = new Set(['waiting_for_evidence', 'owner_scheduled', 'availability', 'needs_review', 'other']);
const TRANSITIONS = {
  accept: { from: ['proposed', 'open'], to: 'acknowledged' },
  defer: { from: ['proposed', 'open', 'acknowledged'], to: 'deferred' },
  delegate: { from: ['proposed', 'open', 'acknowledged', 'deferred'], to: 'open' },
  ready: { from: ['open', 'acknowledged', 'deferred'], to: 'ready_for_owner' },
  complete: { from: ['open', 'acknowledged', 'deferred', 'ready_for_owner'], to: 'human_asserted' },
  verify: { from: ['human_asserted'], to: 'verified' },
  dismiss: { from: ['proposed', 'open', 'acknowledged', 'deferred'], to: 'dismissed' },
};

function createGrantForAssignee(db, { householdId, entityRef, ownerId, memberId, now }) {
  const active = db.prepare(`SELECT grant_id FROM record_grants WHERE household_id = ? AND entity_ref = ? AND owner_id = ? AND member_id = ? AND permission = 'write' AND revoked_at IS NULL`)
    .get(householdId, entityRef, ownerId, memberId);
  if (active) return active.grant_id;
  const consentId = randomUUID();
  db.prepare(`INSERT INTO consents (consent_id, household_id, user_id, consent_type, resource_ref, scope_json, granted_at, created_at) VALUES (?, ?, ?, 'record_grant', ?, ?, ?, ?)`)
    .run(consentId, householdId, ownerId, entityRef, JSON.stringify({ memberId, permission: 'write', purpose: 'assigned_action_metadata' }), now, now);
  const grantId = randomUUID();
  db.prepare(`INSERT INTO record_grants (grant_id, household_id, entity_ref, owner_id, member_id, permission, consent_id, granted_by_user_id, granted_at) VALUES (?, ?, ?, ?, ?, 'write', ?, ?, ?)`)
    .run(grantId, householdId, entityRef, ownerId, memberId, consentId, ownerId, now);
  return grantId;
}

/** Create an action within a caller-owned transaction. */
export function createActionInTransaction(db, principal, {
  subjectRef,
  obligationKey,
  kind,
  assigneeUserId = principal.userId,
  label,
  priority = 3,
  dueRef = null,
  sourceRef = null,
  confirmedShareTask = false,
  now = new Date().toISOString(),
}) {
  if (typeof subjectRef !== 'string' || typeof obligationKey !== 'string' || !/^[A-Za-z0-9._:-]{8,180}$/.test(obligationKey)) throw new TypeError('Action subject and stable opaque obligation key are required');
  if (typeof kind !== 'string' || !/^[a-z][a-z0-9_.-]{2,80}$/.test(kind)) throw new TypeError('Invalid action kind');
  if (typeof label !== 'string' || !label.trim() || label.trim().length > 80 || /@|:\/\/|\d{8,}/.test(label)) throw new TypeError('Action label must be a short owner-approved summary without private identifiers');
  if (!Number.isInteger(priority) || priority < 0 || priority > 5) throw new TypeError('Invalid action priority');
  getScopedEntity(db, principal, subjectRef, { access: 'full' });
  if (sourceRef) getScopedEntity(db, principal, sourceRef, { access: 'full' });
  if (dueRef) getScopedEntity(db, principal, dueRef, { access: 'full' });
  const target = db.prepare(`SELECT role FROM household_memberships WHERE household_id = ? AND user_id = ? AND status = 'active'`)
    .get(principal.householdId, assigneeUserId);
  if (!target) throw new NotFoundError();
  if (assigneeUserId !== principal.userId && confirmedShareTask !== true) throw new Error('Confirm sharing this task’s metadata with its assignee');
  if (target.role === 'read_only' && assigneeUserId !== principal.userId) throw new Error('Read-only members cannot be assigned actions');

  const actionId = randomUUID();
  registerEntity(db, principal, {
      entityRef: actionId,
      moduleId: 'platform',
      entityType: 'action',
      summary: { label: label.trim(), state: 'open', priority },
      now,
  });
  db.prepare(`INSERT INTO actions (action_id, entity_ref, obligation_key, subject_ref, assignee_user_id, source_ref, priority, state, due_ref, created_at, updated_at, kind) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`)
      .run(actionId, actionId, obligationKey, subjectRef, assigneeUserId, sourceRef, priority, dueRef, now, now, kind);
  db.prepare(`INSERT INTO action_assignments (assignment_id, action_id, from_user_id, to_user_id, assigned_by_user_id, reason_code, created_at) VALUES (?, ?, NULL, ?, ?, 'created', ?)`).run(randomUUID(), actionId, assigneeUserId, principal.userId, now);
  db.prepare(`INSERT INTO action_transitions (transition_id, action_id, actor_user_id, from_state, to_state, reason_code, occurred_at) VALUES (?, ?, ?, 'none', 'open', 'created', ?)`).run(randomUUID(), actionId, principal.userId, now);
  if (assigneeUserId !== principal.userId) createGrantForAssignee(db, {
      householdId: principal.householdId,
      entityRef: actionId,
      ownerId: principal.userId,
      memberId: assigneeUserId,
      now,
    });
  const eventId = randomUUID();
  insertOutboxEvent(db, {
      eventId, type: 'action.changed', schemaVersion: 1, householdId: principal.householdId,
      subjectRef: actionId, ownerId: principal.userId, occurredAt: now, recordedAt: now,
      sourceRef, correlationId: randomUUID(), payload: { entity_ref: actionId, subject_ref: subjectRef, status: 'open', priority },
    });
  db.prepare(`INSERT INTO audit_events (audit_id, household_id, actor_user_id, action, entity_ref, after_version, evidence_ref, details_json, created_at) VALUES (?, ?, ?, 'action.created', ?, 1, ?, ?, ?)`).run(randomUUID(), principal.householdId, principal.userId, actionId, sourceRef, JSON.stringify({ assigneeUserId, priority }), now);
  return { actionId, version: 1, eventId };
}

export function createAction(db, principal, options) {
  const create = db.transaction(() => createActionInTransaction(db, principal, options));
  return create.immediate();
}

export function getAction(db, principal, actionId) {
  const permission = getScopedEntity(db, principal, actionId, { access: 'summary' });
  const action = db.prepare(`SELECT a.action_id, a.entity_ref, a.subject_ref, a.assignee_user_id, a.priority, a.state, a.due_ref, a.source_ref, a.created_at, a.updated_at FROM actions a JOIN entity_registry e ON e.entity_ref = a.entity_ref WHERE a.action_id = ? AND a.entity_ref = ? AND e.household_id = ? AND e.deleted_at IS NULL`)
    .get(actionId, actionId, principal.householdId);
  if (!action) throw new NotFoundError();
  if (permission.access === 'summary') return { ...permission.summary, actionId, version: permission.version };
  const registry = permission.entity;
  let subjectRef = null;
  try {
    getScopedEntity(db, principal, action.subject_ref, { access: 'full' });
    subjectRef = action.subject_ref;
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error;
  }
  let evidenceRef = null;
  try {
    if (action.source_ref) getScopedEntity(db, principal, action.source_ref, { access: 'full' });
    evidenceRef = action.source_ref;
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error;
  }
  return {
    actionId,
    version: registry.version,
    state: action.state,
    assigneeUserId: action.assignee_user_id,
    priority: action.priority,
    dueRef: action.due_ref,
    subjectRef,
    evidenceRef,
    createdAt: action.created_at,
    updatedAt: action.updated_at,
  };
}

export function listActions(db, principal, { states = undefined, assigneeUserId = undefined, limit = 100 } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new TypeError('Invalid page size');
  const clauses = ['e.household_id = ?', 'e.deleted_at IS NULL'];
  const params = [principal.householdId];
  if (Array.isArray(states) && states.length) {
    if (states.some((state) => !['proposed', 'open', 'acknowledged', 'deferred', 'ready_for_owner', 'human_asserted', 'verified', 'blocked', 'dismissed'].includes(state))) throw new TypeError('Invalid action state filter');
    clauses.push(`a.state IN (${states.map(() => '?').join(',')})`);
    params.push(...states);
  }
  if (assigneeUserId) { clauses.push('a.assignee_user_id = ?'); params.push(assigneeUserId); }
  params.push(limit);
  const rows = db.prepare(`SELECT a.action_id FROM actions a JOIN entity_registry e ON e.entity_ref = a.entity_ref WHERE ${clauses.join(' AND ')} ORDER BY a.priority ASC, a.due_ref, a.action_id LIMIT ?`)
    .all(...params);
  const visible = [];
  for (const row of rows) {
    try { visible.push(getAction(db, principal, row.action_id)); }
    catch (error) { if (!(error instanceof NotFoundError)) throw error; }
  }
  return visible;
}

export function transitionAction(db, principal, actionId, {
  expectedVersion,
  clientActionId,
  command,
  reasonCode = null,
  evidenceRef = null,
  assigneeUserId = null,
  confirmedShareTask = false,
  now = new Date().toISOString(),
}) {
  const transition = TRANSITIONS[command];
  if (!transition) throw new TypeError('Unsupported action command');
  if (['defer', 'dismiss'].includes(command) && !REASONS.has(reasonCode)) throw new TypeError('A supported reason is required');
  if (command === 'verify' && !evidenceRef) throw new TypeError('Externally verified completion requires evidence');
  if (command === 'delegate' && (typeof assigneeUserId !== 'string' || confirmedShareTask !== true)) throw new TypeError('Delegation requires a member and explicit metadata-sharing confirmation');
  const result = applyVersionedCommand(db, principal, {
    entityRef: actionId,
    expectedVersion,
    clientActionId,
    actionType: `action.${command}`,
    eventType: 'action.changed',
    sourceRef: evidenceRef,
    now,
    eventPayload: { status: transition.to },
  }, ({ db: tx, entity }) => {
    const action = tx.prepare('SELECT * FROM actions WHERE action_id = ? AND entity_ref = ?').get(actionId, actionId);
    if (!action || !transition.from.includes(action.state)) throw new Error(`Action cannot ${command} from its current state`);
    const isOwner = entity.owner_id === principal.userId;
    if (['delegate', 'dismiss', 'verify'].includes(command) && !isOwner) throw new NotFoundError();
    if (command === 'verify') getScopedEntity(tx, principal, evidenceRef, { access: 'full' });
    let assignee = action.assignee_user_id;
    if (command === 'delegate') {
      if (assigneeUserId === principal.userId || assigneeUserId === action.assignee_user_id) throw new TypeError('Choose a different household member');
      const target = tx.prepare(`SELECT role FROM household_memberships WHERE household_id = ? AND user_id = ? AND status = 'active'`)
        .get(principal.householdId, assigneeUserId);
      if (!target || target.role === 'read_only') throw new NotFoundError();
      if (action.assignee_user_id && action.assignee_user_id !== entity.owner_id) {
        tx.prepare(`UPDATE record_grants SET revoked_at = ? WHERE household_id = ? AND entity_ref = ? AND member_id = ? AND revoked_at IS NULL`)
          .run(now, principal.householdId, actionId, action.assignee_user_id);
        tx.prepare(`UPDATE consents SET revoked_at = ? WHERE household_id = ? AND resource_ref = ? AND user_id = ? AND consent_type = 'record_grant' AND revoked_at IS NULL`)
          .run(now, principal.householdId, actionId, entity.owner_id);
      }
      createGrantForAssignee(tx, { householdId: principal.householdId, entityRef: actionId, ownerId: entity.owner_id, memberId: assigneeUserId, now });
      tx.prepare(`INSERT INTO action_assignments (assignment_id, action_id, from_user_id, to_user_id, assigned_by_user_id, reason_code, created_at) VALUES (?, ?, ?, ?, ?, 'delegated', ?)`)
        .run(randomUUID(), actionId, action.assignee_user_id, assigneeUserId, principal.userId, now);
      assignee = assigneeUserId;
    }
    if (command === 'accept' && action.assignee_user_id !== principal.userId && !isOwner) throw new NotFoundError();
    if (command === 'complete' && action.assignee_user_id !== principal.userId && !isOwner) throw new NotFoundError();
    const nextReason = command === 'ready' ? 'owner_action_required' : reasonCode;
    tx.prepare(`UPDATE actions SET state = ?, assignee_user_id = ?, completion_evidence_ref = ?, updated_at = ? WHERE action_id = ?`)
      .run(transition.to, assignee, command === 'verify' ? evidenceRef : null, now, actionId);
    if (command === 'accept') tx.prepare(`UPDATE action_assignments SET acknowledged_at = ? WHERE action_id = ? AND to_user_id = ? AND acknowledged_at IS NULL`)
      .run(now, actionId, principal.userId);
    tx.prepare(`INSERT INTO action_transitions (transition_id, action_id, actor_user_id, from_state, to_state, reason_code, evidence_ref, occurred_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(randomUUID(), actionId, principal.userId, action.state, transition.to, nextReason, evidenceRef, now);
    const summary = JSON.stringify({ label: JSON.parse(entity.summary_json ?? '{}').label ?? 'Household action', state: transition.to, priority: action.priority });
    tx.prepare('UPDATE entity_registry SET summary_json = ? WHERE entity_ref = ?').run(summary, actionId);
    return { result: { actionId, state: transition.to, assigneeUserId: assignee, evidenceStatus: command === 'complete' ? 'human_asserted' : command === 'verify' ? 'externally_verified' : 'not_applicable' } };
  });
  return result;
}

