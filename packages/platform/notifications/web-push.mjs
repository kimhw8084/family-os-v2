import { createECDH, createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { getScopedEntity, resolvePrincipal } from '../authz/index.mjs';

export const PUSH_CONSENT_VERSION = 'family-os-web-push-v1';
export const PUSH_RULE_ID = 'generic-action-deadline-v1';
export const GENERIC_PUSH_PAYLOAD = Object.freeze({
  title: 'Family OS',
  body: 'You have a household action to review.',
  url: '/actions',
});

const PURPOSE = 'web_push_subscription';
const OPEN_ACTION_STATES = ['proposed', 'open', 'acknowledged', 'deferred', 'ready_for_owner', 'human_asserted', 'blocked'];
const MAX_SCHEDULE_HORIZON_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 4;
const ATTEMPT_LEASE_MS = 2 * 60 * 1000;
const SUBSCRIPTION_KEYS = new Set(['p256dh', 'auth']);
const PUSH_HOSTS = ['fcm.googleapis.com', 'web.push.apple.com', 'push.services.mozilla.com'];

function requiredInstant(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new TypeError('A UTC worker timestamp is required');
  }
  return value;
}

function contextFor(row) {
  return {
    purpose: PURPOSE,
    householdId: row.household_id,
    ownerId: row.owner_id,
    recordRef: row.subscription_id,
    schemaVersion: 1,
  };
}

function digestEndpoint(householdId, ownerId, endpoint) {
  return createHash('sha256').update(householdId).update('\0').update(ownerId).update('\0').update(endpoint).digest('hex');
}

function validBase64Url(value, minimum, maximum) {
  if (typeof value !== 'string' || value.length < minimum || value.length > maximum || !/^[A-Za-z0-9_-]+$/.test(value)) return false;
  try { return Buffer.from(value, 'base64url').toString('base64url') === value; } catch { return false; }
}

function validVapidKeyPair(publicKey, privateKey) {
  try {
    const suppliedPublic = Buffer.from(publicKey, 'base64url');
    const secret = Buffer.from(privateKey, 'base64url');
    if (suppliedPublic.length !== 65 || suppliedPublic[0] !== 4 || secret.length !== 32) return false;
    const ecdh = createECDH('prime256v1');
    ecdh.setPrivateKey(secret);
    const derivedPublic = ecdh.getPublicKey(undefined, 'uncompressed');
    return derivedPublic.length === suppliedPublic.length && timingSafeEqual(derivedPublic, suppliedPublic);
  } catch { return false; }
}

function allowedEndpoint(raw) {
  if (typeof raw !== 'string' || raw.length > 2048) return false;
  let url;
  try { url = new URL(raw); } catch { return false; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port && url.port !== '443' || url.hash || url.search.length > 1024) return false;
  const hostname = url.hostname.toLowerCase();
  return PUSH_HOSTS.some((host) => hostname === host || hostname.endsWith('.' + host));
}

function normalizedSubscription(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !allowedEndpoint(input.endpoint)) throw new TypeError('A supported browser push subscription is required');
  const keys = input.keys;
  if (!keys || typeof keys !== 'object' || Array.isArray(keys) || Object.keys(keys).some((key) => !SUBSCRIPTION_KEYS.has(key)) ||
      !validBase64Url(keys.p256dh, 80, 120) || !validBase64Url(keys.auth, 16, 64)) {
    throw new TypeError('A supported browser push key set is required');
  }
  return { endpoint: input.endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}

function requireCryptor(cryptor) {
  if (typeof cryptor?.sealJson !== 'function' || typeof cryptor?.openJson !== 'function') {
    throw new TypeError('An initialized payload cryptor is required');
  }
}

function seal(cryptor, value, context) {
  const envelope = cryptor.sealJson(value, context);
  if (envelope && typeof envelope.then === 'function') throw new TypeError('Web Push subscription encryption must be synchronous');
  return JSON.stringify(envelope);
}

function open(cryptor, raw, context) {
  let envelope;
  try { envelope = JSON.parse(raw); } catch { throw new Error('subscription_unavailable'); }
  const value = cryptor.openJson(envelope, context);
  if (!value || typeof value.endpoint !== 'string' || !value.keys) throw new Error('subscription_unavailable');
  return normalizedSubscription(value);
}

/**
 * Save a subscription only after the signed-in member has made an explicit
 * browser permission choice. Endpoint, key material and expiration are never
 * returned to the browser from this service or stored in plaintext.
 * @param {{ consent: boolean, now?: string }} options
 */
export function registerPushSubscription(db, principalInput, cryptor, input, options = {}) {
  const { consent, now = new Date().toISOString() } = options;
  requireCryptor(cryptor);
  const principal = resolvePrincipal(db, principalInput);
  const at = requiredInstant(now);
  if (consent !== true) throw new TypeError('Explicit push consent is required');
  const subscription = normalizedSubscription(input);
  const endpointHash = digestEndpoint(principal.householdId, principal.userId, subscription.endpoint);
  const existing = db.prepare(`SELECT * FROM push_subscriptions
    WHERE household_id = ? AND owner_id = ? AND endpoint_hash = ? AND state = 'active'`).get(principal.householdId, principal.userId, endpointHash);
  if (existing) {
    const encrypted = seal(cryptor, subscription, contextFor(existing));
    db.transaction(() => {
      db.prepare(`UPDATE push_subscriptions SET encrypted_subscription_json = ?, consent_version = ?, consented_at = ?,
        revoked_at = NULL, last_failure_code = NULL, updated_at = ? WHERE subscription_id = ? AND household_id = ? AND owner_id = ? AND state = 'active'`)
        .run(encrypted, PUSH_CONSENT_VERSION, at, at, existing.subscription_id, principal.householdId, principal.userId);
      db.prepare(`INSERT INTO consents (consent_id, household_id, user_id, consent_type, resource_ref, scope_json, granted_at, created_at)
        VALUES (?, ?, ?, 'web_push', ?, ?, ?, ?)`)
        .run(randomUUID(), principal.householdId, principal.userId, existing.entity_ref,
          JSON.stringify({ purpose: 'generic_household_action_alerts', consentVersion: PUSH_CONSENT_VERSION, notificationPreview: 'generic' }), at, at);
    }).immediate();
    return { state: 'active', subscriptionCount: activePushSubscriptionCount(db, principal) };
  }

  const subscriptionId = 'push-subscription:' + randomUUID();
  const entityRef = 'entity:' + randomUUID();
  const row = { subscription_id: subscriptionId, household_id: principal.householdId, owner_id: principal.userId };
  const encrypted = seal(cryptor, subscription, contextFor(row));
  db.transaction(() => {
    db.prepare(`INSERT INTO entity_registry
      (entity_ref, household_id, module_id, entity_type, owner_id, share_scope, created_at, updated_at)
      VALUES (?, ?, 'platform', 'push_subscription', ?, 'private', ?, ?)`).run(entityRef, principal.householdId, principal.userId, at, at);
    db.prepare(`INSERT INTO push_subscriptions
      (subscription_id, entity_ref, household_id, owner_id, endpoint_hash, encrypted_subscription_json, state, consent_version, consented_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`)
      .run(subscriptionId, entityRef, principal.householdId, principal.userId, endpointHash, encrypted, PUSH_CONSENT_VERSION, at, at, at);
    db.prepare(`INSERT INTO consents (consent_id, household_id, user_id, consent_type, resource_ref, scope_json, granted_at, created_at)
      VALUES (?, ?, ?, 'web_push', ?, ?, ?, ?)`)
      .run(randomUUID(), principal.householdId, principal.userId, entityRef,
        JSON.stringify({ purpose: 'generic_household_action_alerts', consentVersion: PUSH_CONSENT_VERSION, notificationPreview: 'generic' }), at, at);
  }).immediate();
  return { state: 'active', subscriptionCount: activePushSubscriptionCount(db, principal) };
}

export function activePushSubscriptionCount(db, principalInput) {
  const principal = resolvePrincipal(db, principalInput);
  return db.prepare(`SELECT COUNT(*) AS count FROM push_subscriptions
    WHERE household_id = ? AND owner_id = ? AND state = 'active'`).get(principal.householdId, principal.userId).count;
}

export function revokePushSubscription(db, principalInput, input = {}, { now = new Date().toISOString() } = {}) {
  const principal = resolvePrincipal(db, principalInput);
  const at = requiredInstant(now);
  const endpoint = input?.endpoint;
  let endpointHash = null;
  if (endpoint !== undefined) {
    if (!allowedEndpoint(endpoint)) throw new TypeError('A supported browser push endpoint is required');
    endpointHash = digestEndpoint(principal.householdId, principal.userId, endpoint);
  }
  const revoke = db.transaction(() => {
    const rows = endpointHash
      ? db.prepare(`SELECT subscription_id FROM push_subscriptions WHERE household_id = ? AND owner_id = ? AND endpoint_hash = ? AND state = 'active'`).all(principal.householdId, principal.userId, endpointHash)
      : db.prepare(`SELECT subscription_id FROM push_subscriptions WHERE household_id = ? AND owner_id = ? AND state = 'active'`).all(principal.householdId, principal.userId);
    for (const { subscription_id: subscriptionId } of rows) {
      db.prepare(`UPDATE push_subscriptions SET state = 'revoked', revoked_at = ?, updated_at = ?, last_failure_code = NULL
        WHERE subscription_id = ? AND household_id = ? AND owner_id = ? AND state = 'active'`)
        .run(at, at, subscriptionId, principal.householdId, principal.userId);
      db.prepare(`UPDATE consents SET revoked_at = ? WHERE household_id = ? AND user_id = ? AND resource_ref = ? AND consent_type = 'web_push' AND revoked_at IS NULL`)
        .run(at, principal.householdId, principal.userId,
          db.prepare('SELECT entity_ref FROM push_subscriptions WHERE subscription_id = ?').get(subscriptionId).entity_ref);
      db.prepare(`UPDATE notification_attempts SET state = 'cancelled', attempt_lease_until = NULL, failure_code = 'subscription_revoked'
        WHERE push_subscription_id = ? AND state IN ('scheduled', 'attempted')`)
        .run(subscriptionId);
    }
    return rows.length;
  });
  const revoked = revoke.immediate();
  return { state: 'revoked', revoked, subscriptionCount: activePushSubscriptionCount(db, principal) };
}

function validTimezone(value) {
  if (typeof value !== 'string' || !value) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: value }).format(0); return true; } catch { return false; }
}

function zonedParts(instant, timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(instant));
  return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
}

function localDateAt(instant, timezone) {
  const parts = zonedParts(instant, timezone);
  return parts.year + '-' + parts.month + '-' + parts.day;
}

function zonedWallTimeToUtc(localDate, hour, timezone) {
  if (!validTimezone(timezone) || !/^\d{4}-\d{2}-\d{2}$/.test(localDate)) return null;
  const [year, month, day] = localDate.split('-').map(Number);
  const targetWallTime = Date.UTC(year, month - 1, day, hour, 0, 0);
  let guess = targetWallTime;
  for (let index = 0; index < 3; index += 1) {
    const p = zonedParts(guess, timezone);
    const rendered = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
    guess += targetWallTime - rendered;
  }
  const check = zonedParts(guess, timezone);
  if (check.year !== String(year).padStart(4, '0') || check.month !== String(month).padStart(2, '0') ||
      check.day !== String(day).padStart(2, '0') || Number(check.hour) !== hour) return null;
  return new Date(guess).toISOString();
}

function notificationScheduledAt(action, now) {
  const nowMs = Date.parse(now);
  if (action.date_kind === 'instant' && typeof action.instant_utc === 'string') {
    const dueMs = Date.parse(action.instant_utc);
    if (!Number.isFinite(dueMs) || dueMs <= nowMs || dueMs - nowMs > MAX_SCHEDULE_HORIZON_MS) return null;
    return new Date(Math.max(nowMs, dueMs - 24 * 60 * 60 * 1000)).toISOString();
  }
  if (action.date_kind === 'local_date' && typeof action.local_date === 'string' && validTimezone(action.timezone)) {
    const today = localDateAt(now, action.timezone);
    if (action.local_date < today) return null;
    const dueDay = Date.parse(action.local_date + 'T00:00:00.000Z');
    const todayDay = Date.parse(today + 'T00:00:00.000Z');
    if (!Number.isFinite(dueDay) || dueDay - todayDay > MAX_SCHEDULE_HORIZON_MS) return null;
    const scheduled = zonedWallTimeToUtc(action.local_date, 9, action.timezone);
    if (!scheduled) return null;
    return Date.parse(scheduled) <= nowMs ? now : scheduled;
  }
  return null;
}

function insertAttempt(db, action, subscriptionId, scheduledAt, now) {
  const existing = db.prepare(`SELECT notification_id FROM notification_attempts
    WHERE recipient_user_id = ? AND obligation_ref = ? AND rule_id = ? AND deadline_version = ?
      AND channel = 'web_push' AND push_subscription_id = ?`)
    .get(action.owner_id, action.action_id, PUSH_RULE_ID, action.deadline_version, subscriptionId);
  if (existing) return false;
  const notificationId = 'notification:' + randomUUID();
  const entityRef = 'entity:' + randomUUID();
  db.transaction(() => {
    db.prepare(`INSERT INTO entity_registry
      (entity_ref, household_id, module_id, entity_type, owner_id, share_scope, created_at, updated_at)
      VALUES (?, ?, 'platform', 'notification_attempt', ?, 'private', ?, ?)`).run(entityRef, action.household_id, action.owner_id, now, now);
    db.prepare(`INSERT INTO notification_attempts
      (notification_id, entity_ref, recipient_user_id, obligation_ref, rule_id, deadline_version, push_subscription_id,
       channel, scheduled_at, state, generic_payload_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'web_push', ?, 'scheduled', ?, ?)`)
      .run(notificationId, entityRef, action.owner_id, action.action_id, PUSH_RULE_ID, action.deadline_version,
        subscriptionId, scheduledAt, JSON.stringify({ kind: 'household_action', path: '/actions' }), now);
  }).immediate();
  return true;
}

/**
 * Project only owner-owned, active, explicitly confirmed deadlines into
 * generic push jobs. Date-only facts use 09:00 in their evidenced timezone;
 * instants use a 24-hour reminder. Unknown/estimated/stale dates are skipped.
 */
export function schedulePushDeadlineNotifications(db, { now = new Date().toISOString(), limit = 1000 } = {}) {
  const at = requiredInstant(now);
  if (!Number.isInteger(limit) || limit < 1 || limit > 5000) throw new RangeError('Invalid push notification schedule limit');
  const placeholders = OPEN_ACTION_STATES.map(() => '?').join(',');
  const rows = db.prepare(`SELECT p.action_id, p.household_id, p.owner_id, p.state, p.deadline_ref,
      p.date_kind, p.local_date, p.instant_utc, p.timezone, p.deadline_status,
      d.version AS deadline_version, a.entity_ref AS action_entity_ref, s.subscription_id
    FROM action_center_projection p
    JOIN actions a ON a.action_id = p.action_id
    JOIN entity_registry ae ON ae.entity_ref = a.entity_ref AND ae.household_id = p.household_id AND ae.owner_id = p.owner_id AND ae.deleted_at IS NULL
    JOIN entity_registry de ON de.entity_ref = p.deadline_ref AND de.household_id = p.household_id AND de.deleted_at IS NULL
    JOIN deadlines d ON d.entity_ref = de.entity_ref AND d.state IN ('active', 'acknowledged')
    JOIN household_memberships m ON m.household_id = p.household_id AND m.user_id = p.owner_id AND m.status = 'active'
    JOIN push_subscriptions s ON s.household_id = p.household_id AND s.owner_id = p.owner_id AND s.state = 'active'
    JOIN consents c ON c.household_id = s.household_id AND c.user_id = s.owner_id AND c.resource_ref = s.entity_ref
      AND c.consent_type = 'web_push' AND c.revoked_at IS NULL
    WHERE p.state IN (${placeholders}) AND p.deadline_ref IS NOT NULL AND p.deadline_status = 'confirmed'
      AND d.verification_status = 'confirmed' AND p.owner_id = ae.owner_id
    ORDER BY p.action_id, s.subscription_id LIMIT ?`).all(...OPEN_ACTION_STATES, limit);
  let created = 0;
  for (const row of rows) {
    const scheduledAt = notificationScheduledAt(row, at);
    if (scheduledAt) created += Number(insertAttempt(db, row, row.subscription_id, scheduledAt, at));
  }
  return { considered: rows.length, created };
}

function safeFailure(error) {
  const status = Number(error?.statusCode ?? error?.status);
  if (status === 404 || status === 410) return { code: 'push_endpoint_gone', permanent: true };
  if (status === 401 || status === 403) return { code: 'push_authorization_failed', permanent: true };
  if (status === 429) return { code: 'push_rate_limited', permanent: false };
  if (status >= 500 && status <= 599) return { code: 'push_service_unavailable', permanent: false };
  if (typeof error?.code === 'string' && ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND'].includes(error.code)) {
    return { code: 'push_network_unavailable', permanent: false };
  }
  return { code: 'push_delivery_failed', permanent: true };
}

function currentActionIsAuthorized(db, attempt, subscription, now) {
  const membership = db.prepare(`SELECT status FROM household_memberships WHERE household_id = ? AND user_id = ?`)
    .get(subscription.household_id, subscription.owner_id);
  if (membership?.status !== 'active' || attempt.recipient_user_id !== subscription.owner_id) return false;
  const hasActiveConsent = db.prepare(`SELECT 1 FROM consents c JOIN push_subscriptions s
    ON s.entity_ref = c.resource_ref AND s.household_id = c.household_id AND s.owner_id = c.user_id
    WHERE s.subscription_id = ? AND s.state = 'active' AND c.consent_type = 'web_push' AND c.revoked_at IS NULL
      AND c.scope_json = ? LIMIT 1`).get(subscription.subscription_id,
    JSON.stringify({ purpose: 'generic_household_action_alerts', consentVersion: PUSH_CONSENT_VERSION, notificationPreview: 'generic' }));
  if (!hasActiveConsent) return false;
  const action = db.prepare(`SELECT p.*, d.verification_status, d.state AS deadline_state, d.version AS deadline_version
    FROM action_center_projection p
    JOIN actions a ON a.action_id = p.action_id
    JOIN entity_registry ae ON ae.entity_ref = a.entity_ref AND ae.household_id = p.household_id AND ae.owner_id = p.owner_id AND ae.deleted_at IS NULL
    JOIN entity_registry de ON de.entity_ref = p.deadline_ref AND de.household_id = p.household_id AND de.deleted_at IS NULL
    JOIN deadlines d ON d.entity_ref = de.entity_ref
    WHERE p.action_id = ? AND p.household_id = ? AND p.owner_id = ?`).get(attempt.obligation_ref, subscription.household_id, subscription.owner_id);
  if (!action || !OPEN_ACTION_STATES.includes(action.state) || action.deadline_status !== 'confirmed' ||
      action.verification_status !== 'confirmed' || !['active', 'acknowledged'].includes(action.deadline_state) ||
      action.deadline_version !== attempt.deadline_version) return false;
  try {
    const principal = resolvePrincipal(db, { userId: subscription.owner_id, householdId: subscription.household_id });
    const scoped = getScopedEntity(db, principal, action.action_id, { access: 'summary' });
    if (scoped.access !== 'full') return false;
  } catch { return false; }
  // The deadline must still be in the future for an instant, and no later than
  // the evidenced local date. This prevents stale jobs surviving edits.
  if (action.date_kind === 'instant' && Date.parse(action.instant_utc) <= Date.parse(now)) return false;
  if (action.date_kind === 'local_date' && validTimezone(action.timezone) && action.local_date < localDateAt(now, action.timezone)) return false;
  return true;
}

function finishAttempt(db, notificationId, state, now, failureCode = null) {
  db.prepare(`UPDATE notification_attempts SET state = ?, attempt_lease_until = NULL,
      delivered_at = CASE WHEN ? = 'delivered' THEN ? ELSE delivered_at END,
      failure_code = ?, attempted_at = COALESCE(attempted_at, ?)
    WHERE notification_id = ? AND state = 'attempted'`)
    .run(state, state, now, failureCode, now, notificationId);
}

function retryAt(now, attemptCount) {
  const delayMs = Math.min(15 * 60 * 1000, 30_000 * (2 ** Math.max(0, attemptCount - 1)));
  return new Date(Date.parse(now) + delayMs).toISOString();
}

/** Deliver bounded generic jobs with a SQLite lease and bounded retry policy. */
export async function deliverPushNotifications(db, cryptor, sendPush, { now = new Date().toISOString(), limit = 50 } = {}) {
  requireCryptor(cryptor);
  const at = requiredInstant(now);
  if (typeof sendPush !== 'function') throw new TypeError('An explicit Web Push transport is required');
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new RangeError('Invalid push delivery batch size');
  const due = db.prepare(`SELECT n.notification_id FROM notification_attempts n
    WHERE n.channel = 'web_push' AND n.scheduled_at <= ?
      AND (n.state = 'scheduled' OR (n.state = 'attempted' AND n.attempt_lease_until <= ?))
    ORDER BY n.scheduled_at, n.notification_id LIMIT ?`).all(at, at, limit);
  let delivered = 0;
  let retried = 0;
  let failed = 0;
  let cancelled = 0;
  for (const { notification_id: notificationId } of due) {
    const claim = db.transaction(() => {
      const row = db.prepare(`SELECT n.*, s.subscription_id, s.household_id, s.owner_id, s.encrypted_subscription_json,
          s.state AS subscription_state, s.entity_ref AS subscription_entity_ref
        FROM notification_attempts n LEFT JOIN push_subscriptions s ON s.subscription_id = n.push_subscription_id
        WHERE n.notification_id = ? AND n.channel = 'web_push' AND n.scheduled_at <= ?
          AND (n.state = 'scheduled' OR (n.state = 'attempted' AND n.attempt_lease_until <= ?))`).get(notificationId, at, at);
      if (!row) return null;
      const nextCount = row.attempt_count + 1;
      db.prepare(`UPDATE notification_attempts SET state = 'attempted', attempted_at = ?, attempt_count = ?, attempt_lease_until = ?
        WHERE notification_id = ? AND (state = 'scheduled' OR (state = 'attempted' AND attempt_lease_until <= ?))`)
        .run(at, nextCount, new Date(Date.parse(at) + ATTEMPT_LEASE_MS).toISOString(), notificationId, at);
      return { ...row, attempt_count: nextCount };
    });
    const attempt = claim.immediate();
    if (!attempt) continue;
    if (!attempt.subscription_id || attempt.subscription_state !== 'active' || attempt.subscription_owner_id && attempt.subscription_owner_id !== attempt.recipient_user_id) {
      finishAttempt(db, notificationId, 'cancelled', at, 'subscription_unavailable');
      cancelled += 1;
      continue;
    }
    if (attempt.owner_id !== attempt.recipient_user_id || !currentActionIsAuthorized(db, attempt, attempt, at)) {
      finishAttempt(db, notificationId, 'cancelled', at, 'permission_or_deadline_changed');
      cancelled += 1;
      continue;
    }
    let subscription;
    try { subscription = open(cryptor, attempt.encrypted_subscription_json, contextFor(attempt)); }
    catch {
      db.prepare(`UPDATE push_subscriptions SET state = 'invalid', revoked_at = ?, last_failure_code = 'subscription_unavailable', updated_at = ?
        WHERE subscription_id = ? AND state = 'active'`).run(at, at, attempt.subscription_id);
      finishAttempt(db, notificationId, 'failed', at, 'subscription_unavailable');
      failed += 1;
      continue;
    }
    try {
      await sendPush(subscription, GENERIC_PUSH_PAYLOAD, notificationId);
      db.prepare(`UPDATE push_subscriptions SET last_delivery_at = ?, last_failure_code = NULL, updated_at = ?
        WHERE subscription_id = ? AND state = 'active'`).run(at, at, attempt.subscription_id);
      finishAttempt(db, notificationId, 'delivered', at);
      delivered += 1;
    } catch (error) {
      const failure = safeFailure(error);
      db.prepare(`UPDATE push_subscriptions SET last_failure_code = ?, updated_at = ? WHERE subscription_id = ? AND state = 'active'`)
        .run(failure.code, at, attempt.subscription_id);
      if (failure.permanent || attempt.attempt_count >= MAX_ATTEMPTS) {
        db.transaction(() => {
          db.prepare(`UPDATE push_subscriptions SET state = 'invalid', revoked_at = ?, last_failure_code = ?, updated_at = ?
            WHERE subscription_id = ? AND state = 'active'`).run(at, failure.code, at, attempt.subscription_id);
          db.prepare(`UPDATE notification_attempts SET state = 'cancelled', attempt_lease_until = NULL, failure_code = 'subscription_unavailable'
            WHERE push_subscription_id = ? AND notification_id != ? AND state IN ('scheduled', 'attempted')`)
            .run(attempt.subscription_id, notificationId);
          finishAttempt(db, notificationId, 'failed', at, failure.code);
        }).immediate();
        failed += 1;
      } else {
        db.prepare(`UPDATE notification_attempts SET state = 'scheduled', scheduled_at = ?, attempt_lease_until = NULL, failure_code = ?
          WHERE notification_id = ? AND state = 'attempted'`).run(retryAt(at, attempt.attempt_count), failure.code, notificationId);
        retried += 1;
      }
    }
  }
  return { considered: due.length, delivered, retried, failed, cancelled };
}

export function pushConfigurationFromEnvironment(environment = process.env) {
  const publicKey = environment.FAMILY_OS_WEB_PUSH_VAPID_PUBLIC_KEY;
  const privateKey = environment.FAMILY_OS_WEB_PUSH_VAPID_PRIVATE_KEY;
  const subject = environment.FAMILY_OS_WEB_PUSH_VAPID_SUBJECT;
  if (![publicKey, privateKey, subject].every((value) => typeof value === 'string' && value.trim())) return null;
  const cleanPublic = publicKey.trim();
  const cleanPrivate = privateKey.trim();
  const cleanSubject = subject.trim();
  let subjectUrl;
  try { subjectUrl = new URL(cleanSubject); } catch { return null; }
  const validSubject = cleanSubject === cleanSubject.trim() && !/[\u0000-\u0020\u007f]/.test(cleanSubject) &&
    ((subjectUrl.protocol === 'https:' && !subjectUrl.username && !subjectUrl.password && subjectUrl.hostname !== 'localhost') ||
      (subjectUrl.protocol === 'mailto:' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(subjectUrl.pathname)));
  if (!validBase64Url(cleanPublic, 80, 120) || !validBase64Url(cleanPrivate, 40, 64) || !validVapidKeyPair(cleanPublic, cleanPrivate) ||
      !validSubject) return null;
  return { publicKey: cleanPublic, privateKey: cleanPrivate, subject: cleanSubject };
}

export function createWebPushTransport(webPush, environment = process.env) {
  const config = pushConfigurationFromEnvironment(environment);
  if (!config || typeof webPush?.setVapidDetails !== 'function' || typeof webPush?.sendNotification !== 'function') return null;
  try { webPush.setVapidDetails(config.subject, config.publicKey, config.privateKey); }
  catch { return null; }
  return async (subscription, payload, notificationId) => {
    const topic = createHash('sha256').update(notificationId).digest('base64url').slice(0, 32);
    await webPush.sendNotification(subscription, JSON.stringify(payload), { TTL: 60, urgency: 'normal', topic });
  };
}

export function pushStatus(db, principalInput, environment = process.env) {
  const principal = resolvePrincipal(db, principalInput);
  const deliveryFailures = db.prepare(`SELECT COUNT(*) AS count FROM push_subscriptions
    WHERE household_id = ? AND owner_id = ? AND last_failure_code IS NOT NULL AND state IN ('active', 'invalid')`)
    .get(principal.householdId, principal.userId).count;
  return {
    configured: Boolean(pushConfigurationFromEnvironment(environment)),
    subscriptionCount: activePushSubscriptionCount(db, principal),
    deliveryNeedsAttention: deliveryFailures > 0,
    consentVersion: PUSH_CONSENT_VERSION,
  };
}
