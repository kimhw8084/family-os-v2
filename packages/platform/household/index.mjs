import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { resolvePrincipal } from '../authz/index.mjs';

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@.]+(?:\.[^\s@.]+)+$/;

function normalizeEmail(value) {
  if (typeof value !== 'string') throw new TypeError('Invite email is required');
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !EMAIL.test(email)) throw new TypeError('Invite email is invalid');
  return email;
}

export function createHousehold(db, { ownerUserId, displayName, timezone = 'America/Chicago', locale = 'en-US', now = new Date().toISOString() }) {
  if (!ownerUserId || !displayName?.trim()) throw new TypeError('Owner and household name are required');
  const householdId = randomUUID();
  const membershipId = randomUUID();
  const create = db.transaction(() => {
    db.prepare(`INSERT INTO households (household_id, display_name, timezone, locale, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(householdId, displayName.trim(), timezone, locale, now, now);
    db.prepare(`INSERT INTO household_memberships (membership_id, household_id, user_id, role, status, joined_at, created_at, updated_at) VALUES (?, ?, ?, 'owner', 'active', ?, ?, ?)`)
      .run(membershipId, householdId, ownerUserId, now, now, now);
  });
  create.immediate();
  return { householdId, membershipId, ownerUserId };
}

/**
 * @param {object} options
 * @param {string|null} [options.intendedUserId]
 * @param {string|null} [options.intendedEmail]
 * @param {'administrator'|'member'|'read_only'} [options.role]
 * @param {string} options.expiresAt
 * @param {string} [options.now]
 */
export function issueInvite(db, principal, options) {
  const { intendedUserId = null, intendedEmail = null, role = 'member', expiresAt, now = new Date().toISOString() } = options;
  const actor = resolvePrincipal(db, principal);
  if (!['owner', 'administrator'].includes(actor.role)) throw new Error('Only a household owner or administrator can invite members');
  if (actor.role === 'administrator' && role === 'administrator') throw new Error('Only the household owner can invite administrators');
  if (!['administrator', 'member', 'read_only'].includes(role)) throw new TypeError('Unsupported invite role');
  if (intendedUserId !== null && (typeof intendedUserId !== 'string' || intendedUserId.trim() === '')) throw new TypeError('Invite user identity is invalid');
  if (intendedUserId === null && intendedEmail === null) throw new TypeError('Invite must be bound to an intended user or email');
  if (intendedUserId !== null && intendedEmail !== null) throw new TypeError('Invite cannot bind to both a user ID and an email');
  const normalizedEmail = intendedEmail === null ? null : normalizeEmail(intendedEmail);
  if (!ISO_INSTANT.test(expiresAt ?? '') || !ISO_INSTANT.test(now)) throw new TypeError('Invite timestamps must be UTC instants');
  const expiry = Date.parse(expiresAt);
  const current = Date.parse(now);
  if (expiry <= current || expiry - current > 14 * 86_400_000) throw new RangeError('Invite expiry must be within the next 14 days');
  const token = randomBytes(32).toString('base64url');
  const tokenSha256 = createHash('sha256').update(token).digest('hex');
  const inviteId = randomUUID();
  const create = db.transaction(() => {
    db.prepare(`INSERT INTO household_invites (invite_id, household_id, invited_by_user_id, intended_user_id, intended_email, token_sha256, role, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(inviteId, actor.householdId, actor.userId, intendedUserId, normalizedEmail, tokenSha256, role, expiresAt, now);
    db.prepare(`INSERT INTO audit_events (audit_id, household_id, actor_user_id, action, details_json, created_at) VALUES (?, ?, ?, 'member.invited', ?, ?)`)
      .run(randomUUID(), actor.householdId, actor.userId, JSON.stringify({ intendedUserId, intendedEmail: normalizedEmail, role, expiresAt }), now);
  });
  create.immediate();
  return { inviteId, token, expiresAt };
}

/** List active household identities without exposing authentication emails. */
/** @returns {Array<{membershipId: string, userId: string, name: string, role: string, joinedAt: string|null}>} */
export function listHouseholdMembers(db, principal) {
  const actor = resolvePrincipal(db, principal);
  return db.prepare(`
    SELECT m.membership_id AS membershipId, m.user_id AS userId, COALESCE(NULLIF(u.name, ''), 'Member') AS name,
      m.role, m.joined_at AS joinedAt
    FROM household_memberships m LEFT JOIN user u ON u.id = m.user_id
    WHERE m.household_id = ? AND m.status = 'active'
    ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'administrator' THEN 1 WHEN 'member' THEN 2 ELSE 3 END,
      name COLLATE NOCASE, m.membership_id
  `).all(actor.householdId);
}

/** Only owners and administrators can see pending invitation metadata. Tokens are never listed. */
export function listHouseholdInvites(db, principal) {
  const actor = resolvePrincipal(db, principal);
  if (!['owner', 'administrator'].includes(actor.role)) return [];
  return db.prepare(`
    SELECT invite_id AS inviteId, intended_email AS intendedEmail, role, created_at AS createdAt,
      expires_at AS expiresAt, accepted_at AS acceptedAt, revoked_at AS revokedAt
    FROM household_invites WHERE household_id = ?
    ORDER BY created_at DESC, invite_id
  `).all(actor.householdId);
}

/** Revoke only an outstanding invitation within the actor's selected household. */
export function revokeInvite(db, principal, inviteId, { now = new Date().toISOString() } = {}) {
  const actor = resolvePrincipal(db, principal);
  if (!['owner', 'administrator'].includes(actor.role)) throw new Error('Only a household owner or administrator can revoke invitations');
  if (typeof inviteId !== 'string' || inviteId.length < 16 || inviteId.length > 64) throw new TypeError('Invitation reference is invalid');
  const revoke = db.transaction(() => {
    const invite = db.prepare(`SELECT invite_id FROM household_invites
      WHERE invite_id = ? AND household_id = ? AND accepted_at IS NULL AND revoked_at IS NULL`).get(inviteId, actor.householdId);
    if (!invite) throw new Error('Invitation not found or no longer active');
    const changed = db.prepare(`UPDATE household_invites SET revoked_at = ?
      WHERE invite_id = ? AND household_id = ? AND accepted_at IS NULL AND revoked_at IS NULL`).run(now, inviteId, actor.householdId);
    if (changed.changes !== 1) throw new Error('Invitation not found or no longer active');
    db.prepare(`INSERT INTO audit_events (audit_id, household_id, actor_user_id, action, details_json, created_at)
      VALUES (?, ?, ?, 'member.invite_revoked', ?, ?)`).run(randomUUID(), actor.householdId, actor.userId, JSON.stringify({ inviteId }), now);
    return { inviteId, revokedAt: now };
  });
  return revoke.immediate();
}

/** Validate an email-bound invite before Better Auth creates a new user. */
export function inspectInviteForEmail(db, { token, email, now = new Date().toISOString() }) {
  if (typeof token !== 'string' || token.length < 32) return null;
  let normalizedEmail;
  try {
    normalizedEmail = normalizeEmail(email);
  } catch {
    return null;
  }
  const tokenSha256 = createHash('sha256').update(token).digest('hex');
  const invite = db.prepare(`
    SELECT invite_id, household_id, intended_user_id, intended_email, role, expires_at
    FROM household_invites
    WHERE token_sha256 = ? AND accepted_at IS NULL AND revoked_at IS NULL
  `).get(tokenSha256);
  if (!invite || Date.parse(invite.expires_at) <= Date.parse(now)) return null;
  if (invite.intended_email) {
    if (normalizeEmail(invite.intended_email) !== normalizedEmail) return null;
  } else if (invite.intended_user_id) {
    const target = db.prepare('SELECT email FROM user WHERE id = ?').get(invite.intended_user_id);
    if (!target?.email || normalizeEmail(target.email) !== normalizedEmail) return null;
  } else {
    return null;
  }
  return { inviteId: invite.invite_id, householdId: invite.household_id, role: invite.role };
}

export function acceptInvite(db, { token, userId, now = new Date().toISOString() }) {
  if (typeof token !== 'string' || token.length < 32 || typeof userId !== 'string') throw new TypeError('Invalid invitation');
  const tokenSha256 = createHash('sha256').update(token).digest('hex');
  const accept = db.transaction(() => {
    const invite = db.prepare(`
      SELECT invite_id, household_id, intended_user_id, intended_email, role, expires_at
      FROM household_invites
      WHERE token_sha256 = ? AND accepted_at IS NULL AND revoked_at IS NULL
    `).get(tokenSha256);
    const intendedEmailMatches = invite?.intended_email
      ? normalizeEmail(db.prepare('SELECT email FROM user WHERE id = ?').get(userId)?.email ?? '') === normalizeEmail(invite.intended_email)
      : invite?.intended_user_id === userId;
    if (!invite || Date.parse(invite.expires_at) <= Date.parse(now) || !intendedEmailMatches) {
      throw new Error('Invitation is invalid or expired');
    }
    const existing = db.prepare(`SELECT membership_id, status, session_epoch FROM household_memberships WHERE household_id = ? AND user_id = ?`)
      .get(invite.household_id, userId);
    if (existing?.status === 'active') throw new Error('User is already an active household member');
    let membershipId;
    if (existing) {
      membershipId = existing.membership_id;
      db.prepare(`UPDATE household_memberships SET role = ?, status = 'active', session_epoch = session_epoch + 1, joined_at = ?, revoked_at = NULL, updated_at = ? WHERE membership_id = ?`)
        .run(invite.role, now, now, membershipId);
    } else {
      membershipId = randomUUID();
      db.prepare(`INSERT INTO household_memberships (membership_id, household_id, user_id, role, status, joined_at, created_at, updated_at) VALUES (?, ?, ?, ?, 'active', ?, ?, ?)`)
        .run(membershipId, invite.household_id, userId, invite.role, now, now, now);
    }
    const result = db.prepare(`UPDATE household_invites SET accepted_by_user_id = ?, accepted_at = ? WHERE invite_id = ? AND accepted_at IS NULL AND revoked_at IS NULL`)
      .run(userId, now, invite.invite_id);
    if (result.changes !== 1) throw new Error('Invitation was already accepted');
    db.prepare(`INSERT INTO audit_events (audit_id, household_id, actor_user_id, action, details_json, created_at) VALUES (?, ?, ?, 'member.joined', '{}', ?)`)
      .run(randomUUID(), invite.household_id, userId, now);
    return { householdId: invite.household_id, membershipId, role: invite.role };
  });
  return accept.immediate();
}

/**
 * @param {object} options
 * @param {string|null} [options.transferToUserId]
 * @param {string} [options.now]
 */
export function revokeMember(db, principal, userId, options = {}) {
  const { transferToUserId = null, now = new Date().toISOString() } = options;
  const actor = resolvePrincipal(db, principal);
  if (actor.role !== 'owner') throw new Error('Only the household owner can remove a member');
  if (userId === actor.userId) throw new Error('The household owner cannot remove their own membership');
  const revoke = db.transaction(() => {
    const member = db.prepare(`SELECT membership_id, role FROM household_memberships WHERE household_id = ? AND user_id = ? AND status = 'active'`)
      .get(actor.householdId, userId);
    if (!member) throw new Error('Member not found');
    if (member.role === 'owner') throw new Error('Transfer household ownership before removing its owner');
    const outstanding = db.prepare(`
      SELECT a.action_id, e.owner_id FROM actions a
      JOIN entity_registry e ON e.entity_ref = a.entity_ref
      WHERE e.household_id = ? AND a.assignee_user_id = ?
        AND a.state NOT IN ('verified', 'dismissed') AND e.deleted_at IS NULL
    `).all(actor.householdId, userId);
    if (outstanding.length > 0) {
      if (!transferToUserId || transferToUserId === userId) throw new Error('Choose an active member to receive the member’s open actions');
      const target = db.prepare(`SELECT role FROM household_memberships WHERE household_id = ? AND user_id = ? AND status = 'active'`)
        .get(actor.householdId, transferToUserId);
      if (!target || target.role === 'read_only') throw new Error('Task recipient must be an active, writable household member');
      const updateAction = db.prepare(`UPDATE actions SET assignee_user_id = ?, updated_at = ? WHERE action_id = ?`);
      const bumpEntity = db.prepare(`UPDATE entity_registry SET version = version + 1, updated_at = ? WHERE entity_ref = ?`);
      const addAssignment = db.prepare(`INSERT INTO action_assignments (assignment_id, action_id, from_user_id, to_user_id, assigned_by_user_id, reason_code, acknowledged_at, created_at) VALUES (?, ?, ?, ?, ?, 'member_removed', NULL, ?)`);
      const recordTransition = db.prepare(`INSERT INTO action_transitions (transition_id, action_id, actor_user_id, from_state, to_state, reason_code, occurred_at) SELECT ?, a.action_id, ?, a.state, a.state, 'member_removed', ? FROM actions a WHERE a.action_id = ?`);
      for (const { action_id: actionId, owner_id: actionOwnerId } of outstanding) {
        updateAction.run(transferToUserId, now, actionId);
        bumpEntity.run(now, actionId);
        addAssignment.run(randomUUID(), actionId, userId, transferToUserId, actor.userId, now);
        recordTransition.run(randomUUID(), actor.userId, now, actionId);
        if (transferToUserId !== actionOwnerId) {
          const existingGrant = db.prepare(`SELECT grant_id FROM record_grants WHERE household_id = ? AND entity_ref = ? AND member_id = ? AND permission = 'write' AND revoked_at IS NULL`)
            .get(actor.householdId, actionId, transferToUserId);
          if (!existingGrant) {
            const consentId = randomUUID();
            db.prepare(`INSERT INTO consents (consent_id, household_id, user_id, consent_type, resource_ref, scope_json, granted_at, created_at) VALUES (?, ?, ?, 'record_grant', ?, ?, ?, ?)`)
              .run(consentId, actor.householdId, actionOwnerId, actionId, JSON.stringify({ memberId: transferToUserId, permission: 'write', purpose: 'assigned_action_metadata' }), now, now);
            db.prepare(`INSERT INTO record_grants (grant_id, household_id, entity_ref, owner_id, member_id, permission, consent_id, granted_by_user_id, granted_at) VALUES (?, ?, ?, ?, ?, 'write', ?, ?, ?)`)
              .run(randomUUID(), actor.householdId, actionId, actionOwnerId, transferToUserId, consentId, actionOwnerId, now);
          }
        }
      }
    }
    db.prepare(`UPDATE household_memberships SET status = 'revoked', revoked_at = ?, session_epoch = session_epoch + 1, updated_at = ? WHERE membership_id = ?`)
      .run(now, now, member.membership_id);
    db.prepare(`UPDATE household_devices SET revoked_at = ? WHERE household_id = ? AND user_id = ? AND revoked_at IS NULL`)
      .run(now, actor.householdId, userId);
    db.prepare(`UPDATE record_grants SET revoked_at = ? WHERE household_id = ? AND (owner_id = ? OR member_id = ?) AND revoked_at IS NULL`)
      .run(now, actor.householdId, userId, userId);
    db.prepare(`UPDATE module_grants SET revoked_at = ? WHERE household_id = ? AND (owner_id = ? OR member_id = ?) AND revoked_at IS NULL`)
      .run(now, actor.householdId, userId, userId);
    db.prepare(`UPDATE consents SET revoked_at = ? WHERE household_id = ? AND user_id = ? AND revoked_at IS NULL`)
      .run(now, actor.householdId, userId);
    db.prepare(`UPDATE entity_registry SET share_scope = 'private', summary_json = NULL, version = version + 1, updated_at = ? WHERE household_id = ? AND owner_id = ? AND share_scope != 'private' AND deleted_at IS NULL`)
      .run(now, actor.householdId, userId);
    db.prepare(`INSERT INTO audit_events (audit_id, household_id, actor_user_id, action, details_json, created_at) VALUES (?, ?, ?, 'member.revoked', ?, ?)`)
      .run(randomUUID(), actor.householdId, actor.userId, JSON.stringify({ removedUserId: userId, transferredOpenActions: outstanding.length }), now);
    return { householdId: actor.householdId, revokedUserId: userId, transferredOpenActions: outstanding.length };
  });
  return revoke.immediate();
}
