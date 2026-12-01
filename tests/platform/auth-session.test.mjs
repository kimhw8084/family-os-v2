import test from 'node:test';
import assert from 'node:assert/strict';
import { createHousehold, issueInvite, acceptInvite, inspectInviteForEmail } from '../../packages/platform/household/index.mjs';
import { bindSessionHousehold, listSessionHouseholds, resolveSessionPrincipal, selectSessionHousehold, HouseholdSelectionRequired } from '../../packages/platform/auth/session.mjs';
import { NotFoundError, UnauthorizedError } from '../../packages/platform/authz/index.mjs';
import { fixture, NOW } from './helpers.mjs';

function insertAuthUser(db, id, email) {
  db.prepare(`INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 0, ?, ?)`)
    .run(id, id, email, NOW, NOW);
}

function insertSession(db, id, userId) {
  db.prepare(`INSERT INTO session (id, expiresAt, token, createdAt, updatedAt, userId) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(id, '2026-12-03T12:00:00.000Z', `synthetic-${id}`, NOW, NOW, userId);
}

test('PL003, PL010: server verified session binds exactly one active household and rechecks the stored membership epoch', () => {
  const { db, household, close } = fixture();
  try {
    insertAuthUser(db, 'user_owner_001', 'owner@example.test');
    insertSession(db, 'session_owner_001', 'user_owner_001');
    const session = { user: { id: 'user_owner_001' }, session: { id: 'session_owner_001' } };
    const selected = resolveSessionPrincipal(db, session);
    assert.equal(selected.householdId, household.householdId);
    assert.equal(selected.role, 'owner');
    assert.deepEqual(listSessionHouseholds(db, session), {
      selectedHouseholdId: household.householdId,
      households: [{ householdId: household.householdId, displayName: 'Synthetic Home', role: 'owner' }],
    });
    db.prepare(`UPDATE household_memberships SET session_epoch = session_epoch + 1 WHERE household_id = ? AND user_id = ?`)
      .run(household.householdId, 'user_owner_001');
    assert.throws(() => resolveSessionPrincipal(db, session), UnauthorizedError);
  } finally { close(); }
});

test('PL003: a member with multiple households must select one per verified session and cannot select another member’s household', () => {
  const { db, household, close } = fixture();
  try {
    const second = createHousehold(db, { ownerUserId: 'user_owner_001', displayName: 'Second Home', now: NOW });
    insertAuthUser(db, 'user_owner_001', 'owner@example.test');
    insertSession(db, 'session_owner_002', 'user_owner_001');
    const session = { user: { id: 'user_owner_001' }, session: { id: 'session_owner_002' } };
    assert.throws(() => resolveSessionPrincipal(db, session), HouseholdSelectionRequired);
    assert.throws(() => bindSessionHousehold(db, session, 'not-a-member'), NotFoundError);
    assert.equal(selectSessionHousehold(db, session, second.householdId).householdId, second.householdId);
    assert.equal(listSessionHouseholds(db, session).selectedHouseholdId, second.householdId);
    assert.equal(selectSessionHousehold(db, session, household.householdId).householdId, household.householdId);
  } finally { close(); }
});

test('PL002: email-bound invitations reject a mismatched address and accept once for the intended account', () => {
  const { db, principal, close } = fixture();
  try {
    const expiresAt = '2026-11-28T12:00:00.000Z';
    const invite = issueInvite(db, principal(), { intendedEmail: 'new.member@example.test', role: 'member', expiresAt, now: NOW });
    assert.equal(inspectInviteForEmail(db, { token: invite.token, email: 'other@example.test', now: NOW }), null);
    assert.equal(inspectInviteForEmail(db, { token: invite.token, email: ' NEW.MEMBER@example.test ', now: NOW })?.householdId, principal().householdId);
    insertAuthUser(db, 'user_new_member_001', 'new.member@example.test');
    assert.equal(acceptInvite(db, { token: invite.token, userId: 'user_new_member_001', now: NOW }).role, 'member');
    assert.equal(inspectInviteForEmail(db, { token: invite.token, email: 'new.member@example.test', now: NOW }), null);
    assert.throws(() => acceptInvite(db, { token: invite.token, userId: 'user_new_member_001', now: NOW }), /invalid or expired/);
  } finally { close(); }
});
