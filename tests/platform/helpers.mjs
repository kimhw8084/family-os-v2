import { openDatabase } from '../../packages/platform/db/index.mjs';
import { resolvePrincipal } from '../../packages/platform/authz/index.mjs';
import { createHousehold, issueInvite, acceptInvite } from '../../packages/platform/household/index.mjs';

export const NOW = '2026-11-26T12:00:00.000Z';

export function fixture() {
  const db = openDatabase(':memory:');
  const household = createHousehold(db, { ownerUserId: 'user_owner_001', displayName: 'Synthetic Home', now: NOW });
  const invite = (intendedUserId, role = 'member') => {
    const expiresAt = new Date(Date.parse(NOW) + 86_400_000).toISOString();
    const created = issueInvite(db, resolvePrincipal(db, { userId: 'user_owner_001', householdId: household.householdId }), { intendedUserId, role, expiresAt, now: NOW });
    acceptInvite(db, { token: created.token, userId: intendedUserId, now: NOW });
    return created;
  };
  invite('user_member_001');
  invite('user_admin_001', 'administrator');
  invite('user_readonly_001', 'read_only');
  const principal = (userId = 'user_owner_001') => resolvePrincipal(db, { userId, householdId: household.householdId });
  return { db, household, principal, close: () => db.close() };
}

export function addEntity(db, principal, { entityRef, moduleId = 'wallet', entityType = 'test_record', now = NOW } = {}) {
  return db.prepare(`INSERT INTO entity_registry (entity_ref, household_id, module_id, entity_type, owner_id, share_scope, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'private', ?, ?)`)
    .run(entityRef, principal.householdId, moduleId, entityType, principal.userId, now, now);
}
