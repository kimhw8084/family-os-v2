import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, linkSync, lstatSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { addEntity, fixture, NOW } from './helpers.mjs';
import { openDatabase, runMigrations } from '../../packages/platform/db/index.mjs';
import { registerEntity, getScopedEntity, updateVisibility, grantRecordAccess, revokeRecordGrant, listOwnedRecordShares, resolvePrincipal, NotFoundError, UnauthorizedError } from '../../packages/platform/authz/index.mjs';
import { createHousehold, issueInvite, acceptInvite, revokeMember, listHouseholdMembers, listHouseholdInvites, revokeInvite } from '../../packages/platform/household/index.mjs';
import { createAction, getAction } from '../../packages/platform/actions/index.mjs';

function assert404(fn) {
  assert.throws(fn, (error) => error instanceof NotFoundError && error.status === 404 && error.message === 'Record not found');
}

test('PL001, PL002, PL003: private household, bound single-use invite, expiry, and session revocation', () => {
  const { db, household, principal, close } = fixture();
  try {
    const owner = principal();
    const nextDay = new Date(Date.parse(NOW) + 86_400_000).toISOString();
    const invited = issueInvite(db, owner, { intendedUserId: 'user_new_001', expiresAt: nextDay, now: NOW });
    assert.equal(db.prepare('SELECT token_sha256 FROM household_invites WHERE invite_id = ?').get(invited.inviteId).token_sha256.includes(invited.token), false);
    assert.throws(() => acceptInvite(db, { token: invited.token, userId: 'user_other_001', now: NOW }), /invalid or expired/);
    const accepted = acceptInvite(db, { token: invited.token, userId: 'user_new_001', now: NOW });
    assert.equal(accepted.role, 'member');
    assert.throws(() => acceptInvite(db, { token: invited.token, userId: 'user_new_001', now: NOW }), /invalid or expired/);

    const expiring = issueInvite(db, owner, { intendedUserId: 'user_expired_001', expiresAt: nextDay, now: NOW });
    assert.throws(() => acceptInvite(db, { token: expiring.token, userId: 'user_expired_001', now: nextDay }), /invalid or expired/);

    const oldEpoch = resolvePrincipal(db, { userId: 'user_member_001', householdId: household.householdId });
    revokeMember(db, owner, 'user_member_001', { now: NOW });
    assert.throws(() => resolvePrincipal(db, { userId: oldEpoch.userId, householdId: household.householdId }), UnauthorizedError);
    assert.equal(db.prepare('SELECT session_epoch FROM household_memberships WHERE user_id = ?').get('user_member_001').session_epoch, oldEpoch.sessionEpoch + 1);

    const other = createHousehold(db, { ownerUserId: 'user_other_owner_001', displayName: 'Other Home', now: NOW });
    assert.notEqual(other.householdId, household.householdId);
  } finally { close(); }
});

test('PL006, PL007, PL008, PL010, PL012: private-by-default record sharing, field allowlist, scoped grant, expiry via revoke, and 404 concealment', () => {
  const { db, household, principal, close } = fixture();
  try {
    const owner = principal();
    const member = principal('user_member_001');
    const admin = principal('user_admin_001');
    const readonly = principal('user_readonly_001');
    registerEntity(db, owner, { entityRef: 'wallet-card-private-1', moduleId: 'wallet', entityType: 'card_account', now: NOW });
    assert404(() => getScopedEntity(db, member, 'wallet-card-private-1'));
    const other = createHousehold(db, { ownerUserId: 'user_other_owner_001', displayName: 'Other Home', now: NOW });
    const otherOwner = resolvePrincipal(db, { userId: 'user_other_owner_001', householdId: other.householdId });
    assert404(() => getScopedEntity(db, otherOwner, 'wallet-card-private-1'));
    assert.throws(() => updateVisibility(db, owner, 'wallet-card-private-1', { scope: 'household_summary', summary: { label: 'Card', card_number: '4111' }, confirmed: true, now: NOW }), /restricted field/);
    assert.throws(() => updateVisibility(db, owner, 'wallet-card-private-1', { scope: 'household_summary', summary: { label: 'Card' }, now: NOW }), /confirmation/);
    assert404(() => grantRecordAccess(db, admin, 'wallet-card-private-1', { memberId: 'user_member_001', permission: 'read_full', confirmed: true, now: NOW }));
    assert404(() => grantRecordAccess(db, readonly, 'wallet-card-private-1', { memberId: 'user_member_001', permission: 'read_full', confirmed: true, now: NOW }));

    updateVisibility(db, owner, 'wallet-card-private-1', { scope: 'household_summary', summary: { label: 'Household card', state: 'active', due_on: '2026-12-01' }, confirmed: true, now: NOW });
    const summary = getScopedEntity(db, member, 'wallet-card-private-1', { access: 'summary' });
    assert.deepEqual(summary.summary, { label: 'Household card', state: 'active', due_on: '2026-12-01' });
    assert.throws(() => getScopedEntity(db, member, 'wallet-card-private-1', { access: 'full' }), NotFoundError);
    updateVisibility(db, owner, 'wallet-card-private-1', { scope: 'private', now: NOW });
    assert404(() => getScopedEntity(db, member, 'wallet-card-private-1', { access: 'summary' }));

    const grant = grantRecordAccess(db, owner, 'wallet-card-private-1', { memberId: 'user_member_001', permission: 'read_full', confirmed: true, now: NOW });
    assert.equal(getScopedEntity(db, member, 'wallet-card-private-1').access, 'full');
    const ownerShares = listOwnedRecordShares(db, owner);
    assert.equal(ownerShares.length, 1);
    assert.equal(ownerShares[0].entityRef, 'wallet-card-private-1');
    assert.equal(ownerShares[0].grants[0].membershipId, member.membershipId);
    assert.equal(JSON.stringify(listOwnedRecordShares(db, member)).includes('wallet-card-private-1'), false);
    assert.equal(JSON.stringify(ownerShares).includes('4111'), false);
    revokeRecordGrant(db, owner, 'wallet-card-private-1', grant.grantId, { now: NOW });
    assert404(() => getScopedEntity(db, member, 'wallet-card-private-1'));
    assert.deepEqual(listOwnedRecordShares(db, owner)[0].grants, []);
    const summaryGrant = grantRecordAccess(db, owner, 'wallet-card-private-1', {
      memberId: 'user_member_001', permission: 'read_summary', summary: { label: 'Approved household label' }, confirmed: true, now: NOW,
    });
    assert.deepEqual(getScopedEntity(db, member, 'wallet-card-private-1', { access: 'summary' }).summary, { label: 'Approved household label' });
    assert404(() => getScopedEntity(db, member, 'wallet-card-private-1', { access: 'full' }));
    assert.throws(() => grantRecordAccess(db, owner, 'wallet-card-private-1', {
      memberId: 'user_admin_001', permission: 'read_summary', confirmed: true, now: NOW,
    }), /summary field/);
    revokeRecordGrant(db, owner, 'wallet-card-private-1', summaryGrant.grantId, { now: NOW });
    assert404(() => getScopedEntity(db, member, 'wallet-card-private-1', { access: 'summary' }));
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM audit_events').get().count >= 4, true);
  } finally { close(); }
});

test('PL003, PL010: every entity lookup rechecks active membership and session epoch', () => {
  const { db, household, principal, close } = fixture();
  try {
    const owner = principal();
    registerEntity(db, owner, { entityRef: 'private-record-1', moduleId: 'purchases', entityType: 'purchase', now: NOW });
    const stalePrincipal = { ...principal('user_member_001'), sessionEpoch: 0 };
    assert.throws(() => getScopedEntity(db, stalePrincipal, 'private-record-1'), UnauthorizedError);
    db.prepare(`UPDATE household_memberships SET status = 'revoked', session_epoch = session_epoch + 1 WHERE household_id = ? AND user_id = 'user_member_001'`).run(household.householdId);
    assert.throws(() => getScopedEntity(db, principal('user_member_001'), 'private-record-1'), UnauthorizedError);
  } finally { close(); }
});

test('PL014, PL022: member removal transfers open action metadata and revokes the former member grants', () => {
  const { db, household, principal, close } = fixture();
  try {
    const owner = principal();
    const member = principal('user_member_001');
    const administrator = principal('user_admin_001');
    const readonly = principal('user_readonly_001');
    registerEntity(db, owner, { entityRef: 'purchase-transfer-subject-001', moduleId: 'purchases', entityType: 'purchase', now: NOW });
    const memberRecord = registerEntity(db, member, { entityRef: 'wallet-member-owned-001', moduleId: 'wallet', entityType: 'wallet_record', now: NOW });
    updateVisibility(db, member, memberRecord.entityRef, { scope: 'household_summary', summary: { label: 'Shared card' }, confirmed: true, now: NOW });
    const action = createAction(db, owner, {
      subjectRef: 'purchase-transfer-subject-001', obligationKey: 'return-review-transfer-001', kind: 'purchases.return_review',
      assigneeUserId: member.userId, label: 'Review return options', confirmedShareTask: true, now: NOW,
    });
    assert.throws(() => revokeMember(db, owner, member.userId, { now: NOW }), /Choose an active member/);
    assert.throws(() => revokeMember(db, owner, member.userId, { transferToUserId: readonly.userId, now: NOW }), /writable household member/);
    const result = revokeMember(db, owner, member.userId, { transferToUserId: administrator.userId, now: NOW });
    assert.equal(result.transferredOpenActions, 1);
    assert.equal(getAction(db, administrator, action.actionId).assigneeUserId, administrator.userId);
    assert.equal(getAction(db, administrator, action.actionId).subjectRef, null);
    assert.throws(() => getAction(db, member, action.actionId), UnauthorizedError);
    assert.equal(db.prepare('SELECT share_scope FROM entity_registry WHERE entity_ref = ?').get('wallet-member-owned-001').share_scope, 'private');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM action_assignments WHERE action_id = ?').get(action.actionId).count, 2);
    assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM record_grants WHERE entity_ref = ? AND member_id = ? AND revoked_at IS NULL`).get(action.actionId, member.userId).count, 0);
    assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM record_grants WHERE entity_ref = ? AND member_id = ? AND revoked_at IS NULL`).get(action.actionId, administrator.userId).count, 1);
    assert.equal(db.prepare('SELECT status FROM household_memberships WHERE household_id = ? AND user_id = ?').get(household.householdId, member.userId).status, 'revoked');
  } finally { close(); }
});

test('PL002, PL006, PL010, PL013: household admin views are scoped and invitation tokens are shown once then revocable', () => {
  const { db, household, principal, close } = fixture();
  try {
    const owner = principal();
    const member = principal('user_member_001');
    const administrator = principal('user_admin_001');
    const token = issueInvite(db, owner, {
      intendedEmail: 'new.person@example.test', role: 'read_only',
      expiresAt: new Date(Date.parse(NOW) + 7 * 86_400_000).toISOString(), now: NOW,
    });
    const ownerInvites = listHouseholdInvites(db, owner);
    assert.equal(ownerInvites.length, 4, 'owners can see invitation status history');
    assert.equal(ownerInvites.find((invite) => invite.inviteId === token.inviteId).intendedEmail, 'new.person@example.test');
    assert.equal(JSON.stringify(ownerInvites).includes(token.token), false, 'listing invitations never replays the one-time secret');
    assert.deepEqual(listHouseholdInvites(db, member), []);
    assert.equal(listHouseholdInvites(db, administrator).length, 4);
    assert.equal(listHouseholdMembers(db, owner).length, 4);
    assert.equal(listHouseholdMembers(db, member).length, 4);

    const other = createHousehold(db, { ownerUserId: 'user_other_owner_001', displayName: 'Other Home', now: NOW });
    const otherOwner = resolvePrincipal(db, { userId: 'user_other_owner_001', householdId: other.householdId });
    assert.deepEqual(listHouseholdInvites(db, otherOwner), []);
    assert.equal(listHouseholdMembers(db, otherOwner).length, 1);
    assert.throws(() => revokeInvite(db, member, token.inviteId, { now: NOW }), /owner or administrator/);
    assert.throws(() => revokeInvite(db, otherOwner, token.inviteId, { now: NOW }), /not found or no longer active/);
    assert.deepEqual(revokeInvite(db, owner, token.inviteId, { now: NOW }), { inviteId: token.inviteId, revokedAt: NOW });
    assert.equal(listHouseholdInvites(db, owner).find((invite) => invite.inviteId === token.inviteId).revokedAt, NOW);
    assert.throws(() => revokeInvite(db, administrator, token.inviteId, { now: NOW }), /not found or no longer active/);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM audit_events WHERE action = 'member.invite_revoked'").get().count, 1);
  } finally { close(); }
});

test('PL079, PL086: foreign keys, scoped indexes, and append-only audit history are enforced', () => {
  const { db, principal, close } = fixture();
  try {
    assert.equal(db.pragma('foreign_keys', { simple: true }), 1);
    const migrations = runMigrations(db);
    const migrationIds = migrations.map((migration) => migration.migration_id);
    assert.ok(migrationIds.includes('0001_core'));
    assert.ok(migrationIds.includes('0002_auth_and_session_scope'));
    assert.ok(migrationIds.includes('0003_wallet_records'));
    assert.ok(migrationIds.includes('0004_purchases'));
    assert.ok(migrationIds.includes('0005_encrypted_artifact_blobs'));
    assert.ok(migrationIds.includes('0006_artifact_scan_evidence'));
    assert.ok(migrationIds.includes('0007_purchase_returns'));
    assert.deepEqual(runMigrations(db), migrations, 'reapplying the full ordered migration set is idempotent');
    const indexes = db.prepare('PRAGMA index_list(entity_registry)').all().map((row) => row.name);
    assert.ok(indexes.includes('entity_household_module'));
    assert.throws(() => db.prepare(`INSERT INTO entity_registry (entity_ref, household_id, module_id, entity_type, owner_id, created_at, updated_at) VALUES ('bad-entity', 'missing-household', 'wallet', 'test', ?, ?, ?)`)
      .run(principal().userId, NOW, NOW));
    registerEntity(db, principal(), { entityRef: 'audit-target-001', moduleId: 'wallet', entityType: 'test_record', now: NOW });
    const auditId = db.prepare('SELECT audit_id FROM audit_events LIMIT 1').get()?.audit_id;
    assert.ok(auditId);
    assert.throws(() => db.prepare('UPDATE audit_events SET action = ? WHERE audit_id = ?').run('tampered', auditId), /append-only/);
    assert.throws(() => db.prepare('DELETE FROM audit_events WHERE audit_id = ?').run(auditId), /append-only/);
  } finally { close(); }
});

test('PL086: database files and their parent directories are owner-only, with symlink and hard-link paths rejected', () => {
  const base = mkdtempSync(join(resolve('tests/platform'), '.db-security-'));
  const encryptionKey = Buffer.alloc(32, 0x54);
  let db;
  try {
    const databasePath = join(base, 'private.sqlite');
    db = openDatabase(databasePath, { encryptionKey });
    assert.equal(lstatSync(databasePath).mode & 0o777, 0o600);
    assert.equal(lstatSync(base).mode & 0o777, 0o700);
    db.close();
    db = null;
    const linkedFile = join(base, 'linked.sqlite');
    linkSync(databasePath, linkedFile);
    assert.throws(() => openDatabase(databasePath, { encryptionKey }), /hard links/);
    const linkedDirectory = join(base, 'alias');
    symlinkSync(base, linkedDirectory);
    assert.throws(() => openDatabase(join(linkedDirectory, 'other.sqlite'), { encryptionKey }), /symlinks/);
  } finally {
    db?.close();
    chmodSync(base, 0o700);
    rmSync(base, { recursive: true, force: true });
    encryptionKey.fill(0);
  }
});
