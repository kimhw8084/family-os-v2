import { randomUUID } from 'node:crypto';

const SUMMARY_FIELDS = new Set(['label', 'state', 'due_on', 'priority']);
const READ_PERMISSIONS = new Set(['read_summary', 'read_full', 'write']);

export class NotFoundError extends Error {
  constructor() {
    super('Record not found');
    this.name = 'NotFoundError';
    this.status = 404;
    this.code = 'not_found';
  }
}

export class UnauthorizedError extends Error {
  constructor() {
    super('Authentication required');
    this.name = 'UnauthorizedError';
    this.status = 401;
    this.code = 'unauthorized';
  }
}

export class ConflictError extends Error {
  constructor(currentVersion) {
    super('The record changed. Reload it and retry your decision.');
    this.name = 'ConflictError';
    this.status = 409;
    this.code = 'version_conflict';
    this.currentVersion = currentVersion;
  }
}

function validatePrincipalShape(principal) {
  if (!principal || typeof principal.userId !== 'string' || typeof principal.householdId !== 'string') {
    throw new UnauthorizedError();
  }
}

export function resolvePrincipal(db, { userId, householdId, sessionEpoch = undefined }) {
  if (typeof userId !== 'string' || typeof householdId !== 'string') throw new UnauthorizedError();
  const membership = db.prepare(`
    SELECT membership_id, household_id, user_id, role, session_epoch
    FROM household_memberships
    WHERE household_id = ? AND user_id = ? AND status = 'active'
  `).get(householdId, userId);
  if (!membership || (sessionEpoch !== undefined && membership.session_epoch !== sessionEpoch)) {
    throw new UnauthorizedError();
  }
  return {
    userId: membership.user_id,
    householdId: membership.household_id,
    membershipId: membership.membership_id,
    role: membership.role,
    sessionEpoch: membership.session_epoch,
  };
}

function activeMembership(db, principal) {
  validatePrincipalShape(principal);
  const row = db.prepare(`
    SELECT membership_id, role, session_epoch
    FROM household_memberships
    WHERE household_id = ? AND user_id = ? AND status = 'active'
  `).get(principal.householdId, principal.userId);
  if (!row || (principal.sessionEpoch !== undefined && principal.sessionEpoch !== row.session_epoch)) {
    throw new UnauthorizedError();
  }
  return row;
}

function loadEntity(db, principal, entityRef) {
  const entity = db.prepare(`
    SELECT entity_ref, household_id, module_id, entity_type, owner_id, share_scope,
           summary_json, status, version, created_at, updated_at, deleted_at
    FROM entity_registry
    WHERE entity_ref = ? AND household_id = ? AND deleted_at IS NULL
  `).get(entityRef, principal.householdId);
  if (!entity) throw new NotFoundError();
  return entity;
}

function hasConsent(db, entity, consentType) {
  return Boolean(db.prepare(`
    SELECT 1 FROM consents
    WHERE household_id = ? AND user_id = ? AND resource_ref = ?
      AND consent_type = ? AND revoked_at IS NULL
    LIMIT 1
  `).get(entity.household_id, entity.owner_id, entity.entity_ref, consentType));
}

function activeGrant(db, entity, memberId, permission) {
  return Boolean(db.prepare(`
    SELECT 1
    FROM record_grants g
    JOIN household_memberships m
      ON m.household_id = g.household_id AND m.user_id = g.member_id AND m.status = 'active'
    JOIN consents c
      ON c.consent_id = g.consent_id AND c.user_id = g.owner_id
        AND c.resource_ref = g.entity_ref AND c.revoked_at IS NULL AND c.consent_type = 'record_grant'
        AND json_extract(c.scope_json, '$.memberId') = g.member_id
        AND json_extract(c.scope_json, '$.permission') = g.permission
    WHERE g.household_id = ? AND g.entity_ref = ? AND g.owner_id = ?
      AND g.member_id = ? AND g.permission = ? AND g.revoked_at IS NULL
    LIMIT 1
  `).get(entity.household_id, entity.entity_ref, entity.owner_id, memberId, permission));
}

function activeModuleGrant(db, entity, memberId, permission) {
  return Boolean(db.prepare(`
    SELECT 1
    FROM module_grants g
    JOIN household_memberships m
      ON m.household_id = g.household_id AND m.user_id = g.member_id AND m.status = 'active'
    JOIN consents c
      ON c.consent_id = g.consent_id AND c.user_id = g.owner_id AND c.revoked_at IS NULL
    WHERE g.household_id = ? AND g.module_id = ? AND g.owner_id = ?
      AND g.member_id = ? AND g.permission = ? AND g.revoked_at IS NULL
      AND c.consent_type = 'module_grant' AND c.resource_ref IS NULL
      AND json_extract(c.scope_json, '$.moduleId') = g.module_id
      AND json_extract(c.scope_json, '$.memberId') = g.member_id
      AND json_extract(c.scope_json, '$.permission') = g.permission
    LIMIT 1
  `).get(entity.household_id, entity.module_id, entity.owner_id, memberId, permission));
}

function hasReadGrant(db, entity, principal, access) {
  const allowed = access === 'full' ? ['read_full', 'write'] : [...READ_PERMISSIONS];
  return allowed.some((permission) =>
    activeGrant(db, entity, principal.userId, permission) ||
    activeModuleGrant(db, entity, principal.userId, permission));
}

function approvedSummaryFor(db, entity, principal) {
  const rows = db.prepare(`
    SELECT c.scope_json AS scopeJson
    FROM record_grants g JOIN consents c ON c.consent_id = g.consent_id
    WHERE g.household_id = ? AND g.entity_ref = ? AND g.owner_id = ? AND g.member_id = ?
      AND g.permission = 'read_summary' AND g.revoked_at IS NULL AND c.revoked_at IS NULL
      AND c.consent_type = 'record_grant'
    ORDER BY g.granted_at DESC, g.grant_id DESC
  `).all(entity.household_id, entity.entity_ref, entity.owner_id, principal.userId);
  const summary = {};
  for (const row of rows) {
    try {
      const scope = JSON.parse(row.scopeJson);
      if (scope.memberId === principal.userId && scope.permission === 'read_summary' && Array.isArray(scope.summaryFields) && scope.summary) {
        const approved = validateSummary(JSON.stringify(scope.summary));
        for (const field of scope.summaryFields) {
          if (SUMMARY_FIELDS.has(field) && Object.hasOwn(approved, field) && !Object.hasOwn(summary, field)) summary[field] = approved[field];
        }
      }
    } catch { /* Invalid persisted consent cannot widen access. */ }
  }
  if (Object.keys(summary).length === 0 && entity.share_scope === 'household_summary') {
    const consent = db.prepare(`SELECT scope_json AS scopeJson FROM consents
      WHERE household_id = ? AND user_id = ? AND resource_ref = ? AND consent_type = 'record_share' AND revoked_at IS NULL
      ORDER BY granted_at DESC LIMIT 1`).get(entity.household_id, entity.owner_id, entity.entity_ref);
    try {
      const scope = consent ? JSON.parse(consent.scopeJson) : null;
      const approved = validateSummary(entity.summary_json);
      if (Array.isArray(scope?.fields)) for (const field of scope.fields) if (SUMMARY_FIELDS.has(field) && Object.hasOwn(approved, field)) summary[field] = approved[field];
    } catch { /* Invalid persisted consent cannot widen access. */ }
  }
  if (Object.keys(summary).length === 0) throw new NotFoundError();
  return summary;
}

function accessLevel(db, entity, principal, requestedAccess) {
  if (principal.userId === entity.owner_id) return 'full';
  if (hasReadGrant(db, entity, principal, requestedAccess)) {
    if (requestedAccess === 'full') {
      return activeGrant(db, entity, principal.userId, 'read_full') || activeGrant(db, entity, principal.userId, 'write') ||
        activeModuleGrant(db, entity, principal.userId, 'read_full') || activeModuleGrant(db, entity, principal.userId, 'write')
        ? 'full' : null;
    }
    return activeGrant(db, entity, principal.userId, 'read_full') || activeGrant(db, entity, principal.userId, 'write') ||
      activeModuleGrant(db, entity, principal.userId, 'read_full') || activeModuleGrant(db, entity, principal.userId, 'write')
      ? 'full' : 'summary';
  }
  if (requestedAccess === 'summary' && ['household_summary', 'household_full'].includes(entity.share_scope) && hasConsent(db, entity, 'record_share')) {
    return entity.share_scope === 'household_full' ? 'full' : 'summary';
  }
  if (requestedAccess === 'full' && entity.share_scope === 'household_full' && hasConsent(db, entity, 'record_share')) return 'full';
  return null;
}

function validateSummary(raw) {
  let summary;
  try { summary = JSON.parse(raw); } catch { throw new TypeError('Invalid owner-approved summary'); }
  if (!summary || typeof summary !== 'object' || Array.isArray(summary)) throw new TypeError('Invalid owner-approved summary');
  const keys = Object.keys(summary);
  if (keys.some((key) => !SUMMARY_FIELDS.has(key))) throw new TypeError('Summary contains a restricted field');
  if (summary.label !== undefined && (typeof summary.label !== 'string' || summary.label.length > 80 || /@|:\/\/|\d{8,}/.test(summary.label))) throw new TypeError('Invalid summary label');
  if (summary.state !== undefined && (typeof summary.state !== 'string' || !/^[a-z][a-z0-9_-]{0,31}$/.test(summary.state))) throw new TypeError('Invalid summary state');
  if (summary.due_on !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(summary.due_on)) throw new TypeError('Invalid summary date');
  if (summary.priority !== undefined && (!Number.isInteger(summary.priority) || summary.priority < 0 || summary.priority > 5)) throw new TypeError('Invalid summary priority');
  return summary;
}

export function getScopedEntity(db, principal, entityRef, { access = 'full' } = {}) {
  activeMembership(db, principal);
  const entity = loadEntity(db, principal, entityRef);
  const level = accessLevel(db, entity, principal, access);
  if (!level) throw new NotFoundError();
  if (level === 'summary') {
    return {
      access: 'summary',
      entityRef: entity.entity_ref,
      moduleId: entity.module_id,
      entityType: entity.entity_type,
      version: entity.version,
      summary: approvedSummaryFor(db, entity, principal),
    };
  }
  return { access: 'full', entity };
}

function assertOwner(db, principal, entityRef) {
  const membership = activeMembership(db, principal);
  if (membership.role === 'read_only') throw new NotFoundError();
  const entity = loadEntity(db, principal, entityRef);
  if (entity.owner_id !== principal.userId) throw new NotFoundError();
  return entity;
}

function writeConsent(db, { consentId, principal, entityRef, type, scope, at }) {
  db.prepare(`
    INSERT INTO consents
      (consent_id, household_id, user_id, consent_type, resource_ref, scope_json, granted_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(consentId, principal.householdId, principal.userId, type, entityRef, JSON.stringify(scope), at, at);
}

export function updateVisibility(db, principal, entityRef, { scope, summary = undefined, confirmed = false, now = new Date().toISOString() }) {
  if (!['private', 'household_summary', 'household_full'].includes(scope)) throw new TypeError('Unsupported sharing scope');
  const change = db.transaction(() => {
    const entity = assertOwner(db, principal, entityRef);
    if (scope !== 'private' && confirmed !== true) throw new Error('Explicit owner confirmation is required to share a record');
    const normalizedSummary = scope === 'household_summary' ? validateSummary(JSON.stringify(summary ?? {})) : null;
    if (scope === 'household_summary' && Object.keys(normalizedSummary).length === 0) throw new Error('A household summary must contain an approved field');
    if (scope !== 'private') {
      writeConsent(db, {
        consentId: randomUUID(), principal, entityRef, type: 'record_share',
        scope: { shareScope: scope, fields: Object.keys(normalizedSummary ?? {}) }, at: now,
      });
    } else {
      db.prepare(`UPDATE consents SET revoked_at = ? WHERE household_id = ? AND user_id = ? AND resource_ref = ? AND consent_type = 'record_share' AND revoked_at IS NULL`)
        .run(now, principal.householdId, principal.userId, entityRef);
      db.prepare(`UPDATE record_grants SET revoked_at = ? WHERE household_id = ? AND entity_ref = ? AND revoked_at IS NULL`)
        .run(now, principal.householdId, entityRef);
    }
    const result = db.prepare(`
      UPDATE entity_registry SET share_scope = ?, summary_json = ?, version = version + 1, updated_at = ?
      WHERE entity_ref = ? AND household_id = ? AND owner_id = ? AND version = ?
    `).run(scope, normalizedSummary ? JSON.stringify(normalizedSummary) : null, now, entityRef, principal.householdId, principal.userId, entity.version);
    if (result.changes !== 1) throw new ConflictError(entity.version);
    db.prepare(`INSERT INTO audit_events (audit_id, household_id, actor_user_id, action, entity_ref, before_version, after_version, details_json, created_at) VALUES (?, ?, ?, 'visibility.updated', ?, ?, ?, ?, ?)`)
      .run(randomUUID(), principal.householdId, principal.userId, entityRef, entity.version, entity.version + 1, JSON.stringify({ shareScope: scope }), now);
    return { entityRef, shareScope: scope, version: entity.version + 1 };
  });
  return change.immediate();
}

/**
 * @param {object} options
 * @param {string} options.memberId
 * @param {'read_summary'|'read_full'|'write'} options.permission
 * @param {Record<string, unknown>} [options.summary]
 * @param {boolean} [options.confirmed]
 * @param {string} [options.now]
 */
export function grantRecordAccess(db, principal, entityRef, options) {
  const { memberId, permission, summary, confirmed = false, now = new Date().toISOString() } = options;
  if (!['read_summary', 'read_full', 'write'].includes(permission)) throw new TypeError('Unsupported grant permission');
  if (confirmed !== true) throw new Error('Explicit owner confirmation is required to grant access');
  let approvedSummary = null;
  if (permission === 'read_summary') {
    approvedSummary = validateSummary(JSON.stringify(summary ?? {}));
    if (Object.keys(approvedSummary).length === 0) throw new TypeError('An owner-approved summary field is required');
  } else if (summary !== undefined) throw new TypeError('A summary can only be supplied for a summary grant');
  const grant = db.transaction(() => {
    const membership = activeMembership(db, principal);
    if (membership.role === 'read_only') throw new NotFoundError();
    const entity = assertOwner(db, principal, entityRef);
    const target = db.prepare(`SELECT user_id FROM household_memberships WHERE household_id = ? AND user_id = ? AND status = 'active'`)
      .get(principal.householdId, memberId);
    if (!target || memberId === principal.userId) throw new NotFoundError();
    const consentId = randomUUID();
    writeConsent(db, { consentId, principal, entityRef, type: 'record_grant', scope: { memberId, permission, summaryFields: Object.keys(approvedSummary ?? {}), ...(approvedSummary ? { summary: approvedSummary } : {}) }, at: now });
    const grantId = randomUUID();
    db.prepare(`
      INSERT INTO record_grants
        (grant_id, household_id, entity_ref, owner_id, member_id, permission, consent_id, granted_by_user_id, granted_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(grantId, principal.householdId, entityRef, principal.userId, memberId, permission, consentId, principal.userId, now);
    const updated = db.prepare(`UPDATE entity_registry SET version = version + 1, updated_at = ? WHERE entity_ref = ? AND version = ?`)
      .run(now, entityRef, entity.version);
    if (updated.changes !== 1) throw new ConflictError(entity.version);
    db.prepare(`INSERT INTO audit_events (audit_id, household_id, actor_user_id, action, entity_ref, before_version, after_version, details_json, created_at) VALUES (?, ?, ?, 'record.grant', ?, ?, ?, ?, ?)`)
      .run(randomUUID(), principal.householdId, principal.userId, entityRef, entity.version, entity.version + 1, JSON.stringify({ memberId, permission, summaryFields: Object.keys(approvedSummary ?? {}) }), now);
    return { grantId, version: entity.version + 1 };
  });
  return grant.immediate();
}

/** List only the actor's own wallet/purchase record references and active grants. */
export function listOwnedRecordShares(db, principal) {
  activeMembership(db, principal);
  const records = db.prepare(`
    SELECT entity_ref AS entityRef, module_id AS moduleId, entity_type AS entityType,
      share_scope AS shareScope, summary_json IS NOT NULL AS hasApprovedSummary, version
    FROM entity_registry
    WHERE household_id = ? AND owner_id = ? AND module_id IN ('wallet', 'purchases')
      AND deleted_at IS NULL
    ORDER BY updated_at DESC, entity_ref
  `).all(principal.householdId, principal.userId);
  return records.map((record) => ({
    ...record,
    grants: db.prepare(`
      SELECT g.grant_id AS grantId, m.membership_id AS membershipId,
        COALESCE(NULLIF(u.name, ''), 'Member') AS memberName, g.permission, g.granted_at AS grantedAt
      FROM record_grants g
      JOIN household_memberships m ON m.household_id = g.household_id AND m.user_id = g.member_id AND m.status = 'active'
      LEFT JOIN user u ON u.id = m.user_id
      WHERE g.household_id = ? AND g.entity_ref = ? AND g.owner_id = ? AND g.revoked_at IS NULL
      ORDER BY memberName COLLATE NOCASE, g.permission, g.granted_at
    `).all(principal.householdId, record.entityRef, principal.userId),
  }));
}

export function revokeRecordGrant(db, principal, entityRef, grantId, { now = new Date().toISOString() } = {}) {
  const revoke = db.transaction(() => {
    const membership = activeMembership(db, principal);
    if (membership.role === 'read_only') throw new NotFoundError();
    const entity = assertOwner(db, principal, entityRef);
    const grant = db.prepare(`SELECT grant_id, consent_id FROM record_grants WHERE grant_id = ? AND entity_ref = ? AND household_id = ? AND owner_id = ? AND revoked_at IS NULL`)
      .get(grantId, entityRef, principal.householdId, principal.userId);
    if (!grant) throw new NotFoundError();
    db.prepare('UPDATE record_grants SET revoked_at = ? WHERE grant_id = ? AND revoked_at IS NULL').run(now, grantId);
    db.prepare('UPDATE consents SET revoked_at = ? WHERE consent_id = ? AND revoked_at IS NULL').run(now, grant.consent_id);
    db.prepare('UPDATE entity_registry SET version = version + 1, updated_at = ? WHERE entity_ref = ? AND version = ?').run(now, entityRef, entity.version);
    db.prepare(`INSERT INTO audit_events (audit_id, household_id, actor_user_id, action, entity_ref, before_version, after_version, details_json, created_at) VALUES (?, ?, ?, 'record.grant_revoked', ?, ?, ?, '{}', ?)`)
      .run(randomUUID(), principal.householdId, principal.userId, entityRef, entity.version, entity.version + 1, now);
    return { entityRef, version: entity.version + 1 };
  });
  return revoke.immediate();
}

export function requireEntityWrite(db, principal, entityRef) {
  const membership = activeMembership(db, principal);
  const entity = loadEntity(db, principal, entityRef);
  if (membership.role === 'read_only') throw new NotFoundError();
  if (entity.owner_id === principal.userId || activeGrant(db, entity, principal.userId, 'write') || activeModuleGrant(db, entity, principal.userId, 'write')) {
    return entity;
  }
  throw new NotFoundError();
}

export function grantModuleAccess(db, principal, moduleId, { memberId, permission, confirmed = false, now = new Date().toISOString() }) {
  if (!['wallet', 'purchases'].includes(moduleId)) throw new TypeError('Unknown module');
  if (!['read_summary', 'read_full', 'write'].includes(permission)) throw new TypeError('Unsupported grant permission');
  if (confirmed !== true) throw new Error('Explicit owner confirmation is required to grant module access');
  const write = db.transaction(() => {
    const membership = activeMembership(db, principal);
    if (membership.role === 'read_only') throw new NotFoundError();
    const target = db.prepare(`SELECT user_id FROM household_memberships WHERE household_id = ? AND user_id = ? AND status = 'active'`)
      .get(principal.householdId, memberId);
    if (!target || memberId === principal.userId) throw new NotFoundError();
    const consentId = randomUUID();
    db.prepare(`INSERT INTO consents (consent_id, household_id, user_id, consent_type, resource_ref, scope_json, granted_at, created_at) VALUES (?, ?, ?, 'module_grant', NULL, ?, ?, ?)`)
      .run(consentId, principal.householdId, principal.userId, JSON.stringify({ moduleId, memberId, permission }), now, now);
    const grantId = randomUUID();
    db.prepare(`INSERT INTO module_grants (module_grant_id, household_id, module_id, owner_id, member_id, permission, consent_id, granted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(grantId, principal.householdId, moduleId, principal.userId, memberId, permission, consentId, now);
    db.prepare(`INSERT INTO audit_events (audit_id, household_id, actor_user_id, action, details_json, created_at) VALUES (?, ?, ?, 'module.grant', ?, ?)`)
      .run(randomUUID(), principal.householdId, principal.userId, JSON.stringify({ moduleId, memberId, permission }), now);
    return { grantId };
  });
  return write.immediate();
}

export function revokeModuleAccess(db, principal, moduleGrantId, { now = new Date().toISOString() } = {}) {
  const write = db.transaction(() => {
    const membership = activeMembership(db, principal);
    if (membership.role === 'read_only') throw new NotFoundError();
    const grant = db.prepare(`SELECT module_grant_id, consent_id, module_id, member_id FROM module_grants WHERE module_grant_id = ? AND household_id = ? AND owner_id = ? AND revoked_at IS NULL`)
      .get(moduleGrantId, principal.householdId, principal.userId);
    if (!grant) throw new NotFoundError();
    db.prepare('UPDATE module_grants SET revoked_at = ? WHERE module_grant_id = ? AND revoked_at IS NULL').run(now, moduleGrantId);
    db.prepare('UPDATE consents SET revoked_at = ? WHERE consent_id = ? AND revoked_at IS NULL').run(now, grant.consent_id);
    db.prepare(`INSERT INTO audit_events (audit_id, household_id, actor_user_id, action, details_json, created_at) VALUES (?, ?, ?, 'module.grant_revoked', ?, ?)`)
      .run(randomUUID(), principal.householdId, principal.userId, JSON.stringify({ moduleId: grant.module_id, memberId: grant.member_id }), now);
    return { moduleGrantId };
  });
  return write.immediate();
}

export function registerEntity(db, principal, {
  entityRef = randomUUID(), moduleId, entityType, shareScope = 'private', summary = null,
  status = 'active', now = new Date().toISOString(),
}) {
  if (!['platform', 'wallet', 'purchases'].includes(moduleId)) throw new TypeError('Unknown module');
  if (shareScope !== 'private') throw new Error('New entities must start private; share them through updateVisibility');
  const membership = activeMembership(db, principal);
  if (membership.role === 'read_only') throw new NotFoundError();
  db.prepare(`
    INSERT INTO entity_registry
      (entity_ref, household_id, module_id, entity_type, owner_id, share_scope, summary_json, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'private', ?, ?, ?, ?)
  `).run(entityRef, principal.householdId, moduleId, entityType, principal.userId, summary ? JSON.stringify(validateSummary(JSON.stringify(summary))) : null, status, now, now);
  return { entityRef, version: 1 };
}

export function listAccessibleEntities(db, principal, { moduleId = undefined, entityType = undefined, access = 'full', limit = 100 } = {}) {
  activeMembership(db, principal);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new TypeError('Invalid page size');
  const clauses = ['household_id = ?', 'deleted_at IS NULL'];
  const params = [principal.householdId];
  if (moduleId) { clauses.push('module_id = ?'); params.push(moduleId); }
  if (entityType) { clauses.push('entity_type = ?'); params.push(entityType); }
  params.push(limit);
  const rows = db.prepare(`SELECT entity_ref FROM entity_registry WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC, entity_ref LIMIT ?`).all(...params);
  const results = [];
  for (const row of rows) {
    try { results.push(getScopedEntity(db, principal, row.entity_ref, { access })); }
    catch (error) { if (!(error instanceof NotFoundError)) throw error; }
  }
  return results;
}
