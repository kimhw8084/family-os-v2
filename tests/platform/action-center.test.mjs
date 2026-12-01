import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { bindSessionHousehold } from '../../packages/platform/auth/session.mjs';
import { revokeMember } from '../../packages/platform/household/index.mjs';
import { grantRecordAccess, revokeRecordGrant, NotFoundError } from '../../packages/platform/authz/index.mjs';
import { createAction, transitionAction } from '../../packages/platform/actions/index.mjs';
import { insertOutboxEvent } from '../../packages/platform/events/index.mjs';
import { ACTION_CENTER_CONSUMER_ID, listActionCalendar, listActionInbox, processActionCenterOutbox } from '../../packages/platform/action-center/index.mjs';
import { listActionInboxHttp, listActionCalendarHttp, transitionHouseholdActionHttp } from '../../apps/web/lib/action-http.ts';
import { fixture, NOW } from './helpers.mjs';

function addPrivateEntity(db, principal, entityRef, { moduleId = 'platform', entityType = 'evidence' } = {}) {
  db.prepare(`INSERT INTO entity_registry (entity_ref, household_id, module_id, entity_type, owner_id, share_scope, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'private', ?, ?)`)
    .run(entityRef, principal.householdId, moduleId, entityType, principal.userId, NOW, NOW);
}

function addDeadline(db, principal, {
  deadlineRef = randomUUID(), evidenceRef = null, obligationRef = `obligation:${randomUUID()}`,
  deadlineKind = 'return_request_by', dateKind = 'unknown', localDate = null, instantUtc = null,
  timezone = null, verificationStatus = 'unknown', state = 'active',
} = {}) {
  addPrivateEntity(db, principal, deadlineRef, { entityType: 'deadline' });
  const deadlineId = randomUUID();
  db.prepare(`INSERT INTO deadlines (deadline_id, entity_ref, obligation_ref, deadline_kind, date_kind, local_date,
      instant_utc, timezone, evidence_ref, confidence, verification_status, state, version, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`)
    .run(deadlineId, deadlineRef, obligationRef, deadlineKind, dateKind, localDate, instantUtc, timezone,
      evidenceRef, evidenceRef ? 1 : 0, verificationStatus, state, NOW, NOW);
  return { deadlineId, deadlineRef, obligationRef };
}

function addDeadlineEvent(db, principal, deadlineRef) {
  const eventId = randomUUID();
  insertOutboxEvent(db, {
    eventId, type: 'deadline.changed', schemaVersion: 1, householdId: principal.householdId,
    subjectRef: deadlineRef, ownerId: principal.userId, occurredAt: NOW, recordedAt: NOW,
    sourceRef: null, correlationId: randomUUID(), payload: { entity_ref: deadlineRef, version: 1, status: 'active' },
  });
  return eventId;
}

function addCalendarEvent(db, principal, { eventKind = 'benefit_reset', localDate = null, startsAtUtc = null, timezone = null, sourceRef = null } = {}) {
  const entityRef = randomUUID();
  const eventId = randomUUID();
  addPrivateEntity(db, principal, entityRef, { entityType: 'calendar_event' });
  db.prepare(`INSERT INTO calendar_events (calendar_event_id, entity_ref, event_kind, title, starts_at_utc, local_date,
      timezone, source_ref, redaction_level, created_at, updated_at)
    VALUES (?, ?, ?, 'Synthetic private calendar title', ?, ?, ?, ?, 'private', ?, ?)`)
    .run(eventId, entityRef, eventKind, startsAtUtc, localDate, timezone, sourceRef, NOW, NOW);
  return { entityRef, eventId };
}

function addSession(db, householdId, userId, name) {
  const createdAt = NOW;
  const sessionId = randomUUID();
  db.prepare(`INSERT OR IGNORE INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?)`)
    .run(userId, name, `${userId}@synthetic.test`, createdAt, createdAt);
  db.prepare(`INSERT INTO session (id, expiresAt, token, createdAt, updatedAt, userId) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(sessionId, '2030-01-01T00:00:00.000Z', randomUUID(), createdAt, createdAt, userId);
  const session = { user: { id: userId, name }, session: { id: sessionId } };
  bindSessionHousehold(db, session, householdId, { now: NOW });
  return session;
}

function webRuntime(db, householdId) {
  const sessions = new Map();
  const register = (userId, name) => {
    const session = addSession(db, householdId, userId, name);
    const cookieId = randomUUID();
    sessions.set(cookieId, session);
    return cookieId;
  };
  return {
    runtime: {
      db,
      settings: { origin: 'http://localhost:3000' },
      auth: { api: { getSession: async ({ headers }) => sessions.get(headers.get('cookie')?.replace(/^family_session=/, '')) ?? null } },
    },
    register,
  };
}

function request(path, { cookie, method = 'GET', body, origin = undefined } = {}) {
  const headers = new Headers();
  if (cookie) headers.set('cookie', `family_session=${cookie}`);
  if (origin) headers.set('origin', origin);
  if (body !== undefined) headers.set('content-type', 'application/json');
  return new Request(`http://localhost:3000${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

test('PL017, PL018, PL056, PL057: action projection is persistent, generic and leaves unsupported timing unknown', () => {
  const { db, principal, household, close } = fixture();
  try {
    const owner = principal();
    const subject = 'purchase-private-order-projection-01';
    addPrivateEntity(db, owner, subject, { moduleId: 'purchases', entityType: 'order' });
    const unknown = addDeadline(db, owner, {
      dateKind: 'local_date', localDate: '2026-11-30', verificationStatus: 'unknown', evidenceRef: null,
    });
    const action = createAction(db, owner, {
      subjectRef: subject, obligationKey: 'review-order-unknown-0001', kind: 'purchases.return_decision',
      label: 'Review return options $900', priority: 1, dueRef: unknown.deadlineRef, sourceRef: subject, now: NOW,
    });

    const inbox = listActionInbox(db, owner);
    assert.equal(inbox.actions.length, 1);
    assert.equal(inbox.actions[0].title, 'Review return decision');
    assert.equal(inbox.actions[0].title.includes('900'), false);
    assert.deepEqual(inbox.actions[0].deadline, { dateKind: 'unknown', localDate: null, instantUtc: null, timezone: null, status: 'unknown' });
    assert.equal(inbox.actions[0].sourceRef, subject);
    const stored = db.prepare('SELECT * FROM action_center_projection WHERE action_id = ?').get(action.actionId);
    assert.equal(stored.household_id, household.householdId);
    assert.equal(stored.date_kind, 'unknown');
    assert.equal(stored.local_date, null);
    assert.equal(stored.deadline_evidence_ref, null);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM consumer_receipts WHERE consumer_id = ?').get(ACTION_CENTER_CONSUMER_ID).count, 1);
  } finally { close(); }
});

test('PL056: unknown source deadline creates one owner verification action and replay is idempotent', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const deadline = addDeadline(db, owner, { verificationStatus: 'unknown' });
    const eventId = addDeadlineEvent(db, owner, deadline.deadlineRef);
    const first = processActionCenterOutbox(db, owner.householdId, { now: NOW });
    const second = processActionCenterOutbox(db, owner.householdId, { now: NOW });
    assert.equal(first.processed, 1);
    assert.equal(first.remaining, 1, 'the internal verification action emits its own action.changed event');
    assert.equal(second.processed, 1);
    assert.equal(second.remaining, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM actions WHERE subject_ref = ?').get(deadline.deadlineRef).count, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM consumer_receipts WHERE consumer_id = ? AND event_id = ?').get(ACTION_CENTER_CONSUMER_ID, eventId).count, 1);
    const inbox = listActionInbox(db, owner);
    assert.equal(inbox.actions.length, 1);
    assert.equal(inbox.actions[0].deadline.dateKind, 'unknown');
  } finally { close(); }
});

test('PL010, PL056: a same-household deadline event with the wrong owner is rejected before projection', () => {
  const { db, principal, household, close } = fixture();
  try {
    const owner = principal();
    const otherMember = principal('user_member_001');
    const deadline = addDeadline(db, owner, { verificationStatus: 'unknown' });
    assert.throws(() => addDeadlineEvent(db, otherMember, deadline.deadlineRef), /FOREIGN KEY/);
    const result = processActionCenterOutbox(db, household.householdId, { now: NOW });
    assert.equal(result.processed, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM actions WHERE subject_ref = ?').get(deadline.deadlineRef).count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM event_outbox WHERE subject_ref = ?').get(deadline.deadlineRef).count, 0);
  } finally { close(); }
});

test('PL017, PL018, PL031, PL032, PL057, PL058, PL070: calendar filters safely and preserves conflicting source deadlines', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const evidenceA = randomUUID(); const evidenceB = randomUUID(); const evidenceC = randomUUID();
    addPrivateEntity(db, owner, evidenceA, { entityType: 'receipt' });
    addPrivateEntity(db, owner, evidenceB, { entityType: 'statement' });
    addPrivateEntity(db, owner, evidenceC, { entityType: 'merchant_evidence' });
    const conflicted = 'deadline-shared-obligation-01';
    addDeadline(db, owner, { evidenceRef: evidenceA, obligationRef: conflicted, deadlineKind: 'return_request_by', dateKind: 'local_date', localDate: '2026-11-30', verificationStatus: 'confirmed' });
    addDeadline(db, owner, { evidenceRef: evidenceB, obligationRef: conflicted, deadlineKind: 'return_request_by', dateKind: 'local_date', localDate: '2026-12-02', verificationStatus: 'estimated' });
    addDeadline(db, owner, { evidenceRef: evidenceC, deadlineKind: 'return_dropoff_by', dateKind: 'instant', instantUtc: '2026-11-26T06:30:00.000Z', timezone: 'America/Chicago', verificationStatus: 'confirmed' });
    addDeadline(db, owner, { evidenceRef: evidenceC, deadlineKind: 'return_ship_by', dateKind: 'local_date', localDate: '2026-11-28', verificationStatus: 'confirmed' });
    addDeadline(db, owner, { evidenceRef: evidenceC, deadlineKind: 'return_receive_by', dateKind: 'local_date', localDate: '2026-11-29', verificationStatus: 'confirmed' });
    addDeadline(db, owner, { evidenceRef: evidenceC, deadlineKind: 'refund_followup', dateKind: 'local_date', localDate: '2026-11-27', timezone: null, verificationStatus: 'stale' });
    const event = addCalendarEvent(db, owner, { eventKind: 'benefit_reset', localDate: '2026-11-25', sourceRef: evidenceA });

    const calendar = listActionCalendar(db, owner);
    assert.equal(calendar.timezone, 'America/Chicago');
    assert.equal(calendar.events.some((row) => row.title === 'Synthetic private calendar title'), false);
    assert.deepEqual(calendar.events.map((row) => row.calendarDate), ['2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-02']);
    const collisions = calendar.events.filter((row) => row.eventType === 'return_request_by');
    assert.equal(collisions.length, 2);
    assert.deepEqual(collisions.map((row) => row.conflict), [true, true]);
    assert.deepEqual(collisions.map((row) => row.localDate), ['2026-11-30', '2026-12-02'], 'conflicting facts remain visible; no date is rescheduled');
    const splitTypes = new Set(calendar.events.map((row) => row.eventType));
    assert.equal(splitTypes.has('return_dropoff_by'), true);
    assert.equal(splitTypes.has('return_ship_by'), true);
    assert.equal(splitTypes.has('return_receive_by'), true);
    assert.equal(splitTypes.has('refund_followup'), true);
    assert.equal(calendar.events.find((row) => row.id === event.eventId).sourceRef, evidenceA);

    const filtered = listActionCalendar(db, owner, { fromDate: '2026-11-26', toDate: '2026-11-30', eventType: 'return_request_by', sourceRef: evidenceA });
    assert.deepEqual(filtered.events.map((row) => row.localDate), ['2026-11-30']);
    assert.throws(() => listActionCalendar(db, owner, { fromDate: '2026-02-30' }), TypeError);
    assert.throws(() => listActionCalendar(db, owner, { sourceRef: 'nonexistent-private-source-01' }), NotFoundError);
  } finally { close(); }
});

test('PL017, PL018, PL019, PL020: owner and assignee can interact without exposing private subject or asserting verification', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const member = principal('user_member_001');
    const subject = 'purchase-private-action-subject-01';
    addPrivateEntity(db, owner, subject, { moduleId: 'purchases', entityType: 'order' });
    const deadlineEvidence = randomUUID();
    addPrivateEntity(db, owner, deadlineEvidence, { entityType: 'merchant_evidence' });
    const deadline = addDeadline(db, owner, {
      evidenceRef: deadlineEvidence, dateKind: 'local_date', localDate: '2026-11-30',
      deadlineKind: 'return_request_by', verificationStatus: 'confirmed',
    });
    const action = createAction(db, owner, {
      subjectRef: subject, obligationKey: 'delegate-action-example-0001', kind: 'purchases.return_decision',
      assigneeUserId: member.userId, confirmedShareTask: true, label: 'Review a purchase', dueRef: deadline.deadlineRef, now: NOW,
    });
    const deadlineGrant = grantRecordAccess(db, owner, deadline.deadlineRef, { memberId: member.userId, permission: 'read_full', confirmed: true, now: NOW });
    const evidenceGrant = grantRecordAccess(db, owner, deadlineEvidence, { memberId: member.userId, permission: 'read_full', confirmed: true, now: NOW });

    const memberView = listActionInbox(db, member);
    assert.equal(memberView.actions.length, 1);
    assert.equal(memberView.actions[0].subjectRef, undefined);
    assert.equal(memberView.actions[0].sourceRef, deadlineEvidence);
    assert.equal(memberView.actions[0].title, 'Review return decision');
    assert.equal(memberView.actions[0].canAcknowledge, true);
    assert.equal(memberView.actions[0].deadline.localDate, '2026-11-30', 'dates appear only while both deadline and evidence are accessible');
    revokeRecordGrant(db, owner, deadlineEvidence, evidenceGrant.grantId, { now: NOW });
    assert.equal(listActionInbox(db, member).actions[0].deadline.dateKind, 'unknown', 'evidence revocation hides a previously visible date immediately');
    assert.equal(listActionInbox(db, member).actions[0].sourceRef, null, 'evidence source reference disappears when the grant is revoked');
    revokeRecordGrant(db, owner, deadline.deadlineRef, deadlineGrant.grantId, { now: NOW });
    assert.equal(listActionInbox(db, member).actions[0].deadline.dateKind, 'unknown', 'deadline revocation keeps timing concealed');
    assert.equal(listActionInbox(db, owner).actions[0].deadline.localDate, '2026-11-30');

    const accepted = transitionAction(db, member, action.actionId, { expectedVersion: 1, clientActionId: 'member-accept-0001', command: 'accept', now: NOW });
    assert.equal(accepted.state, 'acknowledged');
    const deferred = transitionAction(db, member, action.actionId, { expectedVersion: 2, clientActionId: 'member-defer-00001', command: 'defer', reasonCode: 'waiting_for_evidence', now: NOW });
    assert.equal(deferred.state, 'deferred');
    const asserted = transitionAction(db, member, action.actionId, { expectedVersion: 3, clientActionId: 'member-done-000001', command: 'complete', now: NOW });
    assert.equal(asserted.state, 'human_asserted');
    assert.equal(asserted.evidenceStatus, 'human_asserted');
    assert.throws(() => transitionAction(db, member, action.actionId, { expectedVersion: 4, clientActionId: 'member-verify-0001', command: 'verify', now: NOW }), /requires evidence/);
  } finally { close(); }
});

test('PL017, PL019, PL025, PL027: verified-session action APIs enforce origin, scope, idempotency and stale versions', async () => {
  const { db, principal, household, close } = fixture();
  try {
    const owner = principal();
    const member = principal('user_member_001');
    const subject = 'wallet-private-action-subject-01';
    addPrivateEntity(db, owner, subject, { moduleId: 'wallet', entityType: 'card_account' });
    const action = createAction(db, owner, {
      subjectRef: subject, obligationKey: 'api-action-transition-0001', kind: 'wallet.verify_source',
      label: 'Review private source', now: NOW,
    });
    const web = webRuntime(db, household.householdId);
    const ownerCookie = web.register(owner.userId, 'Synthetic Owner');
    const memberCookie = web.register(member.userId, 'Synthetic Member');

    const unauthenticated = await listActionInboxHttp(web.runtime, request('/api/v1/actions'));
    assert.equal(unauthenticated.status, 401);
    const listed = await listActionInboxHttp(web.runtime, request('/api/v1/actions?householdId=attacker-controlled', { cookie: ownerCookie }));
    assert.equal(listed.status, 200);
    assert.equal((await listed.json()).actions[0].actionId, action.actionId);

    const wrongOrigin = await transitionHouseholdActionHttp(web.runtime, request(`/api/v1/actions/${action.actionId}/transition`, {
      cookie: ownerCookie, method: 'POST', origin: 'https://evil.invalid', body: { expectedVersion: 1, clientActionId: randomUUID(), command: 'accept' },
    }), action.actionId);
    assert.equal(wrongOrigin.status, 403);
    const smuggledScope = await transitionHouseholdActionHttp(web.runtime, request(`/api/v1/actions/${action.actionId}/transition`, {
      cookie: ownerCookie, method: 'POST', origin: 'http://localhost:3000',
      body: { expectedVersion: 1, clientActionId: randomUUID(), command: 'accept', householdId: 'other-household' },
    }), action.actionId);
    assert.equal(smuggledScope.status, 400);
    const oversized = await transitionHouseholdActionHttp(web.runtime, new Request(`http://localhost:3000/api/v1/actions/${action.actionId}/transition`, {
      method: 'POST', headers: { cookie: `family_session=${ownerCookie}`, origin: 'http://localhost:3000', 'content-type': 'application/json' }, body: ' '.repeat(20_000),
    }), action.actionId);
    assert.equal(oversized.status, 400, 'chunked bodies are bounded before JSON parsing');
    const invalidUtf8 = await transitionHouseholdActionHttp(web.runtime, new Request(`http://localhost:3000/api/v1/actions/${action.actionId}/transition`, {
      method: 'POST', headers: { cookie: `family_session=${ownerCookie}`, origin: 'http://localhost:3000', 'content-type': 'application/json' }, body: new Uint8Array([0xff]),
    }), action.actionId);
    assert.equal(invalidUtf8.status, 400, 'invalid UTF-8 is rejected without replacement decoding');

    const clientActionId = randomUUID();
    const transitionRequest = () => request(`/api/v1/actions/${action.actionId}/transition`, {
      cookie: ownerCookie, method: 'POST', origin: 'http://localhost:3000',
      body: { expectedVersion: 1, clientActionId, command: 'accept' },
    });
    const accepted = await transitionHouseholdActionHttp(web.runtime, transitionRequest(), action.actionId);
    assert.equal(accepted.status, 200);
    const replayed = await transitionHouseholdActionHttp(web.runtime, transitionRequest(), action.actionId);
    assert.equal(replayed.status, 200);
    assert.equal((await replayed.json()).result.replayed, true);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM action_transitions WHERE action_id = ?').get(action.actionId).count, 2, 'creation plus one transition only');

    const stale = await transitionHouseholdActionHttp(web.runtime, request(`/api/v1/actions/${action.actionId}/transition`, {
      cookie: ownerCookie, method: 'POST', origin: 'http://localhost:3000',
      body: { expectedVersion: 1, clientActionId: randomUUID(), command: 'defer', reasonCode: 'other' },
    }), action.actionId);
    assert.equal(stale.status, 409);
    assert.equal((await listActionCalendarHttp(web.runtime, request('/api/v1/calendar', { cookie: ownerCookie }))).status, 200);

    const privateAction = await listActionInboxHttp(web.runtime, request('/api/v1/actions', { cookie: memberCookie }));
    assert.equal((await privateAction.json()).actions.length, 0);
    assert.equal(household.householdId, principal().householdId);
  } finally { close(); }
});

test('PL007, PL010, PL017: revoked action grant and stale membership conceal old action links', async () => {
  const { db, principal, household, close } = fixture();
  try {
    const owner = principal();
    const member = principal('user_member_001');
    const subject = 'purchase-revocable-source-0001';
    addPrivateEntity(db, owner, subject, { moduleId: 'purchases', entityType: 'order' });
    const action = createAction(db, owner, {
      subjectRef: subject, obligationKey: 'revocable-action-000001', kind: 'purchases.return_decision',
      assigneeUserId: member.userId, confirmedShareTask: true, label: 'Review order action', now: NOW,
    });
    const web = webRuntime(db, household.householdId);
    const memberCookie = web.register(member.userId, 'Synthetic Member');
    assert.equal((await (await listActionInboxHttp(web.runtime, request('/api/v1/actions', { cookie: memberCookie }))).json()).actions.length, 1);
    const grant = db.prepare(`SELECT grant_id FROM record_grants WHERE entity_ref = ? AND member_id = ? AND permission = 'write' AND revoked_at IS NULL`).get(action.actionId, member.userId);
    revokeRecordGrant(db, owner, action.actionId, grant.grant_id, { now: NOW });
    assert.equal((await (await listActionInboxHttp(web.runtime, request('/api/v1/actions', { cookie: memberCookie }))).json()).actions.length, 0);
    const denied = await transitionHouseholdActionHttp(web.runtime, request(`/api/v1/actions/${action.actionId}/transition`, {
      cookie: memberCookie, method: 'POST', origin: 'http://localhost:3000',
      body: { expectedVersion: 1, clientActionId: randomUUID(), command: 'accept' },
    }), action.actionId);
    assert.equal(denied.status, 404);

    const staleCookie = web.register(member.userId, 'Synthetic Member');
    revokeMember(db, owner, member.userId, { transferToUserId: owner.userId, now: NOW });
    const staleSession = await listActionInboxHttp(web.runtime, request('/api/v1/actions', { cookie: staleCookie }));
    assert.equal(staleSession.status, 401, 'session epoch invalidation stops all reads after membership revocation');
  } finally { close(); }
});

test('PL019: delegation requires explicit sharing and owner authority', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const subject = 'wallet-private-delegation-0001';
    addPrivateEntity(db, owner, subject);
    const action = createAction(db, owner, { subjectRef: subject, obligationKey: 'delegate-explicit-share-001', kind: 'wallet.verify_source', label: 'Check evidence', now: NOW });
    assert.throws(() => transitionAction(db, owner, action.actionId, {
      expectedVersion: 1, clientActionId: 'delegate-no-confirm-01', command: 'delegate', assigneeUserId: 'user_member_001', now: NOW,
    }), /explicit metadata-sharing confirmation/);
    const delegated = transitionAction(db, owner, action.actionId, {
      expectedVersion: 1, clientActionId: 'delegate-confirm-0001', command: 'delegate', assigneeUserId: 'user_member_001', confirmedShareTask: true, now: NOW,
    });
    assert.equal(delegated.assigneeUserId, 'user_member_001');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM action_assignments WHERE action_id = ?').get(action.actionId).count, 2);
  } finally { close(); }
});
