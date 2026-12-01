import test from 'node:test';
import assert from 'node:assert/strict';
import * as webPush from 'web-push';
import { createPayloadCryptor } from '../../packages/platform/crypto/index.mjs';
import { createAction } from '../../packages/platform/actions/index.mjs';
import { processActionCenterOutbox } from '../../packages/platform/action-center/index.mjs';
import { bindSessionHousehold } from '../../packages/platform/auth/session.mjs';
import { resolvePrincipal } from '../../packages/platform/authz/index.mjs';
import {
  GENERIC_PUSH_PAYLOAD, PUSH_CONSENT_VERSION, activePushSubscriptionCount, createWebPushTransport,
  deliverPushNotifications, pushConfigurationFromEnvironment, pushStatus, registerPushSubscription,
  revokePushSubscription, schedulePushDeadlineNotifications,
} from '../../packages/platform/notifications/web-push.mjs';
import { createWorkerWebPushNotificationService, runWorker } from '../../apps/worker/index.mjs';
import { getPushSettingsHttp, registerPushHttp, revokePushHttp } from '../../apps/web/lib/notification-http.ts';
import { fixture, NOW } from './helpers.mjs';

const DELIVERY_NOW = '2026-11-26T16:00:00.000Z';
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/synthetic-private-subscription-marker';
const VAPID_KEYS = webPush.generateVAPIDKeys();
const PUBLIC_KEY = VAPID_KEYS.publicKey;
const PRIVATE_KEY = VAPID_KEYS.privateKey;
const SUBSCRIPTION = Object.freeze({ endpoint: ENDPOINT, keys: {
  p256dh: Buffer.alloc(65, 17).toString('base64url'),
  auth: Buffer.alloc(16, 23).toString('base64url'),
} });

function cryptoForTest() {
  return createPayloadCryptor({ activeKeyId: 'push-test-v1', resolveKey: () => Buffer.alloc(32, 61) });
}

function fakeEnvironment() {
  return {
    FAMILY_OS_WEB_PUSH_VAPID_PUBLIC_KEY: PUBLIC_KEY,
    FAMILY_OS_WEB_PUSH_VAPID_PRIVATE_KEY: PRIVATE_KEY,
    FAMILY_OS_WEB_PUSH_VAPID_SUBJECT: 'mailto:family-os@example.test',
  };
}

async function withPushEnvironment(callback) {
  const names = ['FAMILY_OS_WEB_PUSH_VAPID_PUBLIC_KEY', 'FAMILY_OS_WEB_PUSH_VAPID_PRIVATE_KEY', 'FAMILY_OS_WEB_PUSH_VAPID_SUBJECT'];
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  Object.assign(process.env, fakeEnvironment());
  try { return await callback(); }
  finally {
    for (const name of names) {
      if (previous.get(name) === undefined) delete process.env[name];
      else process.env[name] = previous.get(name);
    }
  }
}

function addEntity(db, principal, entityRef, entityType = 'evidence') {
  db.prepare(`INSERT INTO entity_registry (entity_ref, household_id, module_id, entity_type, owner_id, share_scope, created_at, updated_at)
    VALUES (?, ?, 'platform', ?, ?, 'private', ?, ?)`).run(entityRef, principal.householdId, entityType, principal.userId, NOW, NOW);
}

function addConfirmedDeadline(db, principal, { deadlineRef = 'push-deadline-synthetic-01', dateKind = 'local_date', localDate = '2026-11-26', instantUtc = null, verificationStatus = 'confirmed' } = {}) {
  const evidenceRef = deadlineRef + '-evidence';
  addEntity(db, principal, evidenceRef);
  addEntity(db, principal, deadlineRef, 'deadline');
  db.prepare(`INSERT INTO deadlines
    (deadline_id, entity_ref, obligation_ref, deadline_kind, date_kind, local_date, instant_utc, timezone, evidence_ref,
     confidence, verification_status, state, version, created_at, updated_at)
    VALUES (?, ?, ?, 'return_dropoff_by', ?, ?, ?, 'America/Chicago', ?, 1, ?, 'active', 1, ?, ?)`)
    .run(deadlineRef + '-id', deadlineRef, deadlineRef + '-obligation', dateKind, dateKind === 'local_date' ? localDate : null,
      dateKind === 'instant' ? instantUtc : null, evidenceRef, verificationStatus, NOW, NOW);
  return { deadlineRef, evidenceRef };
}

function addActionForDeadline(db, principal, deadlineRef, label = 'Synthetic action $900 order marker') {
  const subjectRef = 'push-private-order-' + deadlineRef;
  addEntity(db, principal, subjectRef, 'purchase_order');
  return createAction(db, principal, {
    subjectRef, dueRef: deadlineRef, obligationKey: 'push-action-obligation-0001', kind: 'purchases.return_review',
    label, priority: 1, now: NOW,
  });
}

function addApiSession(db, householdId, userId, cookieId) {
  const now = NOW;
  db.prepare(`INSERT OR IGNORE INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?)`)
    .run(userId, 'Synthetic user', userId + '@synthetic.test', now, now);
  const sessionId = 'session-' + cookieId;
  db.prepare(`INSERT INTO session (id, expiresAt, token, createdAt, updatedAt, userId) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(sessionId, '2030-01-01T00:00:00.000Z', 'token-' + cookieId, now, now, userId);
  const session = { user: { id: userId }, session: { id: sessionId } };
  bindSessionHousehold(db, session, householdId, { now });
  return session;
}

function apiRuntime(db, householdId) {
  const sessions = new Map();
  const ownerCookie = 'push-owner-cookie';
  const owner = addApiSession(db, householdId, 'user_owner_001', ownerCookie);
  sessions.set(ownerCookie, owner);
  const memberCookie = 'push-member-cookie';
  const member = addApiSession(db, householdId, 'user_member_001', memberCookie);
  sessions.set(memberCookie, member);
  return {
    ownerCookie,
    memberCookie,
    runtime: {
      db,
      settings: { origin: 'http://localhost:3000' },
      payloadCryptor: cryptoForTest(),
      auth: { api: { getSession: async ({ headers }) => sessions.get(headers.get('cookie')?.replace(/^family_session=/, '')) ?? null } },
    },
  };
}

function apiRequest(path, { cookie, method = 'GET', body = undefined, origin = undefined } = {}) {
  const headers = new Headers();
  if (cookie) headers.set('cookie', 'family_session=' + cookie);
  if (origin) headers.set('origin', origin);
  if (body !== undefined) headers.set('content-type', 'application/json');
  return new Request('http://localhost:3000' + path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

function registerOwnerSubscription(db, owner, cryptor = cryptoForTest(), endpoint = SUBSCRIPTION) {
  return registerPushSubscription(db, owner, cryptor, endpoint, { consent: true, now: NOW });
}

function storedSubscription(db, owner) {
  return db.prepare(`SELECT * FROM push_subscriptions WHERE household_id = ? AND owner_id = ? AND state = 'active'`).get(owner.householdId, owner.userId);
}

function scheduleOne(db, owner) {
  addConfirmedDeadline(db, owner);
  const action = addActionForDeadline(db, owner, 'push-deadline-synthetic-01');
  processActionCenterOutbox(db, owner.householdId, { now: NOW });
  return action.actionId;
}

test('T-PL066-PUSH-01 S009, PL011, PL066: encrypted opt-in is owner-scoped, idempotent, and revocable', () => {
  const { db, principal, close } = fixture();
  const cryptor = cryptoForTest();
  try {
    const owner = principal();
    const member = principal('user_member_001');
    assert.throws(() => registerPushSubscription(db, owner, cryptor, SUBSCRIPTION, { consent: false, now: NOW }), /consent/i);
    assert.deepEqual(registerOwnerSubscription(db, owner, cryptor), { state: 'active', subscriptionCount: 1 });
    assert.deepEqual(registerOwnerSubscription(db, owner, cryptor), { state: 'active', subscriptionCount: 1 });
    assert.throws(() => registerPushSubscription(db, owner, cryptor, {
      ...SUBSCRIPTION, endpoint: 'https://attacker.example/push/synthetic',
    }, { consent: true, now: NOW }), /supported browser push/i);
    assert.equal(activePushSubscriptionCount(db, member), 0);
    assert.deepEqual(revokePushSubscription(db, member, { endpoint: ENDPOINT }, { now: DELIVERY_NOW }), { state: 'revoked', revoked: 0, subscriptionCount: 0 });
    const row = storedSubscription(db, owner);
    assert.ok(row);
    assert.equal(row.encrypted_subscription_json.includes(ENDPOINT), false);
    assert.equal(row.encrypted_subscription_json.includes(SUBSCRIPTION.keys.p256dh), false);
    assert.equal(row.state, 'active');
    const consent = db.prepare(`SELECT * FROM consents WHERE resource_ref = ? AND consent_type = 'web_push' AND revoked_at IS NULL`).get(row.entity_ref);
    assert.ok(consent);
    assert.equal(consent.user_id, owner.userId);
    assert.equal(consent.scope_json.includes('generic_household_action_alerts'), true);
    assert.equal(PUSH_CONSENT_VERSION, row.consent_version);
    assert.deepEqual(revokePushSubscription(db, owner, { endpoint: ENDPOINT }, { now: DELIVERY_NOW }), { state: 'revoked', revoked: 1, subscriptionCount: 0 });
    assert.equal(db.prepare('SELECT state FROM push_subscriptions WHERE subscription_id = ?').get(row.subscription_id).state, 'revoked');
    assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM consents WHERE resource_ref = ? AND revoked_at IS NULL`).get(row.entity_ref).count, 0);
  } finally { close(); }
});

test('T-PL066-PUSH-02 PR106 PL011, PL056, S009: only exact confirmed deadlines schedule one generic owner alert', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    registerOwnerSubscription(db, owner);
    const actionId = scheduleOne(db, owner);
    const first = schedulePushDeadlineNotifications(db, { now: DELIVERY_NOW });
    const replay = schedulePushDeadlineNotifications(db, { now: DELIVERY_NOW });
    assert.deepEqual(first, { considered: 1, created: 1 });
    assert.deepEqual(replay, { considered: 1, created: 0 });
    const row = db.prepare('SELECT * FROM notification_attempts WHERE obligation_ref = ?').get(actionId);
    assert.equal(row.channel, 'web_push');
    assert.equal(row.state, 'scheduled');
    assert.equal(row.recipient_user_id, owner.userId);
    assert.deepEqual(JSON.parse(row.generic_payload_json), { kind: 'household_action', path: '/actions' });
    for (const privateText of [
      'Synthetic action', '900', 'push-private-order', ENDPOINT, SUBSCRIPTION.keys.p256dh,
      '4111111111111111', 'PRIVATE_QR_PAYLOAD_SYNTHETIC', 'private-merchant-return-label',
    ]) {
      assert.equal(row.generic_payload_json.includes(privateText), false);
    }
    const unknownDeadline = addConfirmedDeadline(db, owner, {
      deadlineRef: 'push-deadline-unknown-02', dateKind: 'unknown', localDate: null, verificationStatus: 'unknown',
    });
    addActionForDeadline(db, owner, unknownDeadline.deadlineRef);
    processActionCenterOutbox(db, owner.householdId, { now: NOW });
    assert.deepEqual(schedulePushDeadlineNotifications(db, { now: DELIVERY_NOW }), { considered: 1, created: 0 });
  } finally { close(); }
});

test('T-PL066-PUSH-09 PL011, PL075: date-only deadlines use the evidenced timezone across a DST boundary', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    registerOwnerSubscription(db, owner);
    const deadline = addConfirmedDeadline(db, owner, { deadlineRef: 'push-deadline-dst-synthetic-01', localDate: '2027-03-14' });
    const action = addActionForDeadline(db, owner, deadline.deadlineRef, 'Synthetic DST deadline');
    processActionCenterOutbox(db, owner.householdId, { now: NOW });
    const scheduled = schedulePushDeadlineNotifications(db, { now: '2027-03-13T16:00:00.000Z' });
    assert.deepEqual(scheduled, { considered: 1, created: 1 });
    const attempt = db.prepare('SELECT scheduled_at FROM notification_attempts WHERE obligation_ref = ?').get(action.actionId);
    assert.equal(attempt.scheduled_at, '2027-03-14T14:00:00.000Z', '09:00 America/Chicago falls under daylight time on the due date');
  } finally { close(); }
});

test('T-PL066-PUSH-03 PL011, PL056, S009: delivery decrypts only server-side, rechecks owner access, and replays once', async () => {
  const { db, principal, close } = fixture();
  const cryptor = cryptoForTest();
  try {
    const owner = principal();
    registerOwnerSubscription(db, owner, cryptor);
    const actionId = scheduleOne(db, owner);
    schedulePushDeadlineNotifications(db, { now: DELIVERY_NOW });
    const payloads = [];
    const sender = async (subscription, payload) => { payloads.push({ subscription, payload }); };
    const first = await deliverPushNotifications(db, cryptor, sender, { now: DELIVERY_NOW });
    const replay = await deliverPushNotifications(db, cryptor, sender, { now: DELIVERY_NOW });
    assert.deepEqual(first, { considered: 1, delivered: 1, retried: 0, failed: 0, cancelled: 0 });
    assert.deepEqual(replay, { considered: 0, delivered: 0, retried: 0, failed: 0, cancelled: 0 });
    assert.equal(payloads.length, 1);
    assert.deepEqual(payloads[0].subscription, SUBSCRIPTION);
    assert.deepEqual(payloads[0].payload, GENERIC_PUSH_PAYLOAD);
    assert.deepEqual(GENERIC_PUSH_PAYLOAD, { title: 'Family OS', body: 'You have a household action to review.', url: '/actions' });
    assert.equal(JSON.stringify(payloads[0].payload).includes('Synthetic action'), false);
    assert.equal(db.prepare('SELECT state FROM notification_attempts WHERE obligation_ref = ?').get(actionId).state, 'delivered');
  } finally { close(); }
});

test('T-PL066-PUSH-04 PL011, PL066: transient worker outage retries once, then delivers without changing the generic payload', async () => {
  const { db, principal, close } = fixture();
  const cryptor = cryptoForTest();
  try {
    const owner = principal();
    registerOwnerSubscription(db, owner, cryptor);
    scheduleOne(db, owner);
    schedulePushDeadlineNotifications(db, { now: DELIVERY_NOW });
    let calls = 0;
    const sender = async (_subscription, payload) => {
      calls += 1;
      assert.deepEqual(payload, GENERIC_PUSH_PAYLOAD);
      if (calls === 1) throw Object.assign(new Error('private provider response must not be retained'), { statusCode: 503 });
    };
    const outage = await deliverPushNotifications(db, cryptor, sender, { now: DELIVERY_NOW });
    assert.deepEqual(outage, { considered: 1, delivered: 0, retried: 1, failed: 0, cancelled: 0 });
    const row = db.prepare('SELECT * FROM notification_attempts').get();
    assert.equal(row.state, 'scheduled');
    assert.equal(row.failure_code, 'push_service_unavailable');
    assert.equal(row.attempt_count, 1);
    assert.equal(row.scheduled_at, '2026-11-26T16:00:30.000Z');
    assert.equal(pushStatus(db, owner, fakeEnvironment()).deliveryNeedsAttention, true);
    const retry = await deliverPushNotifications(db, cryptor, sender, { now: row.scheduled_at });
    assert.deepEqual(retry, { considered: 1, delivered: 1, retried: 0, failed: 0, cancelled: 0 });
    assert.equal(calls, 2);
    assert.equal(pushStatus(db, owner, fakeEnvironment()).deliveryNeedsAttention, false);
  } finally { close(); }
});

test('T-PL066-PUSH-05 PL011, PL066: missing and revoked subscriptions never reach transport; gone endpoints are invalidated', async () => {
  const { db, principal, close } = fixture();
  const cryptor = cryptoForTest();
  try {
    const owner = principal();
    registerOwnerSubscription(db, owner, cryptor);
    const actionId = scheduleOne(db, owner);
    schedulePushDeadlineNotifications(db, { now: DELIVERY_NOW });
    const subscription = storedSubscription(db, owner);
    revokePushSubscription(db, owner, { endpoint: ENDPOINT }, { now: DELIVERY_NOW });
    let sends = 0;
    const revoked = await deliverPushNotifications(db, cryptor, async () => { sends += 1; }, { now: DELIVERY_NOW });
    assert.equal(revoked.cancelled, 0, 'revocation cancels queued work before the worker claims it');
    assert.equal(sends, 0);
    assert.equal(db.prepare('SELECT state FROM notification_attempts WHERE obligation_ref = ?').get(actionId).state, 'cancelled');

    registerOwnerSubscription(db, owner, cryptor);
    const secondAction = createAction(db, owner, {
      subjectRef: 'push-private-order-push-deadline-synthetic-01', dueRef: 'push-deadline-synthetic-01',
      obligationKey: 'push-action-obligation-0002', kind: 'purchases.return_review', label: 'Other synthetic action', priority: 2, now: NOW,
    });
    processActionCenterOutbox(db, owner.householdId, { now: NOW });
    schedulePushDeadlineNotifications(db, { now: DELIVERY_NOW });
    const next = db.prepare('SELECT * FROM notification_attempts WHERE obligation_ref = ?').get(secondAction.actionId);
    db.prepare('UPDATE notification_attempts SET push_subscription_id = NULL WHERE notification_id = ?').run(next.notification_id);
    db.prepare(`UPDATE notification_attempts SET state = 'cancelled' WHERE obligation_ref = ? AND notification_id != ? AND state = 'scheduled'`)
      .run(actionId, next.notification_id);
    const missing = await deliverPushNotifications(db, cryptor, async () => { sends += 1; }, { now: DELIVERY_NOW });
    assert.equal(missing.cancelled, 1);
    assert.equal(sends, 0);
    db.prepare(`UPDATE action_center_projection SET state = 'dismissed' WHERE action_id = ?`).run(secondAction.actionId);

    // A fresh owner subscription and a new exact deadline version exercises the permanent gone endpoint path.
    const freshSubscription = storedSubscription(db, owner);
    db.prepare(`UPDATE deadlines SET version = 2, updated_at = ? WHERE entity_ref = ?`).run(DELIVERY_NOW, 'push-deadline-synthetic-01');
    db.prepare(`UPDATE entity_registry SET version = 2, updated_at = ? WHERE entity_ref = ?`).run(DELIVERY_NOW, 'push-deadline-synthetic-01');
    processActionCenterOutbox(db, owner.householdId, { now: DELIVERY_NOW });
    schedulePushDeadlineNotifications(db, { now: DELIVERY_NOW });
    const third = db.prepare('SELECT * FROM notification_attempts WHERE obligation_ref = ? AND deadline_version = 2').get(actionId);
    const gone = await deliverPushNotifications(db, cryptor, async () => { throw Object.assign(new Error('synthetic'), { statusCode: 410 }); }, { now: DELIVERY_NOW });
    assert.equal(gone.failed, 1);
    assert.equal(db.prepare('SELECT state FROM push_subscriptions WHERE subscription_id = ?').get(freshSubscription.subscription_id).state, 'invalid');
    assert.equal(db.prepare('SELECT state, failure_code FROM notification_attempts WHERE notification_id = ?').get(third.notification_id).state, 'failed');
    assert.equal(pushStatus(db, owner, fakeEnvironment()).deliveryNeedsAttention, true);
  } finally { close(); }
});

test('T-PL066-PUSH-06 PL011, PL066: API status is private, consent is explicit, origin is checked, and subscriptions cannot cross owners', async () => {
  const { db, household, principal, close } = fixture();
  const api = apiRuntime(db, household.householdId);
  try {
    await withPushEnvironment(async () => {
      const status = await getPushSettingsHttp(api.runtime, apiRequest('/api/v1/notifications/push', { cookie: api.ownerCookie }));
      assert.equal(status.status, 200);
      const statusBody = await status.json();
      assert.equal(statusBody.configured, true);
      assert.equal(statusBody.publicKey, PUBLIC_KEY);
      assert.equal(Object.hasOwn(statusBody, 'endpoint'), false);

      const wrongOrigin = await registerPushHttp(api.runtime, apiRequest('/api/v1/notifications/push', {
        cookie: api.ownerCookie, method: 'POST', origin: 'https://attacker.example', body: { consent: true, subscription: SUBSCRIPTION },
      }));
      assert.equal(wrongOrigin.status, 403);
      const missingConsent = await registerPushHttp(api.runtime, apiRequest('/api/v1/notifications/push', {
        cookie: api.ownerCookie, method: 'POST', origin: 'http://localhost:3000', body: { consent: false, subscription: SUBSCRIPTION },
      }));
      assert.equal(missingConsent.status, 400);
      const saved = await registerPushHttp(api.runtime, apiRequest('/api/v1/notifications/push', {
        cookie: api.ownerCookie, method: 'POST', origin: 'http://localhost:3000', body: { consent: true, subscription: SUBSCRIPTION },
      }));
      assert.equal(saved.status, 201);
      const savedBody = await saved.json();
      assert.deepEqual(savedBody, { state: 'active', subscriptionCount: 1 });
      assert.equal(JSON.stringify(savedBody).includes(ENDPOINT), false);

      const otherStatus = await getPushSettingsHttp(api.runtime, apiRequest('/api/v1/notifications/push', { cookie: api.memberCookie }));
      assert.equal((await otherStatus.json()).subscriptionCount, 0);
      const otherRevoke = await revokePushHttp(api.runtime, apiRequest('/api/v1/notifications/push', {
        cookie: api.memberCookie, method: 'DELETE', origin: 'http://localhost:3000', body: { endpoint: ENDPOINT },
      }));
      assert.deepEqual(await otherRevoke.json(), { state: 'revoked', revoked: 0, subscriptionCount: 0 });
      assert.equal(activePushSubscriptionCount(db, principal()), 1);

      const ownRevoke = await revokePushHttp(api.runtime, apiRequest('/api/v1/notifications/push', {
        cookie: api.ownerCookie, method: 'DELETE', origin: 'http://localhost:3000', body: { endpoint: ENDPOINT },
      }));
      assert.equal(ownRevoke.status, 200);
      assert.deepEqual(await ownRevoke.json(), { state: 'revoked', revoked: 1, subscriptionCount: 0 });
    });
  } finally { close(); }
});

test('T-PL066-PUSH-07 PL011, PL066: VAPID omissions disable transport and unconfigured worker stays inert', async () => {
  const { db, principal, close } = fixture();
  const cryptor = cryptoForTest();
  try {
    assert.equal(pushConfigurationFromEnvironment({}), null);
    assert.equal(pushConfigurationFromEnvironment({
      ...fakeEnvironment(), FAMILY_OS_WEB_PUSH_VAPID_PUBLIC_KEY: Buffer.alloc(65, 7).toString('base64url'),
    }), null, 'a syntactically valid but mismatched VAPID pair must fail closed');
    assert.equal(createWebPushTransport({}, {}), null);
    assert.equal(typeof createWebPushTransport(webPush, fakeEnvironment()), 'function', 'the pinned transport is ready only with a valid synthetic VAPID pair');
    assert.deepEqual(pushStatus(db, principal(), {}), { configured: false, subscriptionCount: 0, deliveryNeedsAttention: false, consentVersion: PUSH_CONSENT_VERSION });
    let sends = 0;
    assert.equal(createWorkerWebPushNotificationService(db, cryptor, {}), null);
    const injected = createWorkerWebPushNotificationService(db, cryptor, {}, { transport: async () => { sends += 1; } });
    assert.equal(typeof injected.runTick, 'function', 'tests may inject a non-networking transport');
    await injected.runTick({ now: NOW });
    assert.equal(sends, 0);
  } finally { close(); }
});

test('T-PL066-PUSH-08 PL011, PL066: the long-lived worker invokes the configured push delivery service on its persisted loop', async () => {
  const { db, close } = fixture();
  try {
    const controller = new AbortController();
    const stop = setTimeout(() => controller.abort(), 20);
    let ticks = 0;
    const result = await runWorker({
      db,
      workerId: 'push-worker-synthetic-001',
      pushNotificationService: { async runTick({ now }) { assert.equal(now, NOW); ticks += 1; } },
      pollIntervalMs: 100,
      signal: controller.signal,
      clock: () => NOW,
    }).finally(() => clearTimeout(stop));
    assert.deepEqual(result, { stopped: true, failedJobs: 0 });
    assert.equal(ticks, 1);
    assert.equal(db.prepare(`SELECT state FROM service_health WHERE service_id = 'family-os-worker'`).get().state, 'stopped');
  } finally { close(); }
});
