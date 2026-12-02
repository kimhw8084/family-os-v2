import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addEntity, fixture, NOW } from './helpers.mjs';
import { createWorkerGmailOAuthService, createWorkerMicrosoftGraphOAuthService, createWorkerPlaidTransactionsService, runWorker, startWorkerFromEnvironment } from '../../apps/worker/index.mjs';
import { createKeyResolver, createPayloadCryptor, destroyKeyResolver } from '../../packages/platform/crypto/index.mjs';
import { claimJob, enqueueJob } from '../../packages/platform/jobs/index.mjs';
import { createAction } from '../../packages/platform/actions/index.mjs';
import { ACTION_CENTER_CONSUMER_ID, listActionInbox, processActionCenterOutbox } from '../../packages/platform/action-center/index.mjs';
import { changeConnectorState, registerConnector, createSourceAccount } from '../../packages/platform/sources/index.mjs';
import { GMAIL_DISCLOSURE_VERSION } from '../../packages/platform/connectors/gmail-oauth.mjs';
import { GmailSourceError } from '../../packages/platform/connectors/gmail-readonly.mjs';
import { MICROSOFT_GRAPH_DISCLOSURE_VERSION } from '../../packages/platform/connectors/microsoft-graph-oauth.mjs';
import { PLAID_DISCLOSURE_VERSION } from '../../packages/platform/connectors/plaid-transactions.mjs';

const GMAIL_ENV = Object.freeze({
  FAMILY_OS_ORIGIN: 'https://family.example.test',
  FAMILY_OS_GOOGLE_OAUTH_CLIENT_ID: 'synthetic-family-os.apps.googleusercontent.com',
  FAMILY_OS_GOOGLE_OAUTH_CLIENT_SECRET: 'synthetic-worker-oauth-secret',
  FAMILY_OS_GOOGLE_OAUTH_REDIRECT_URI: 'https://family.example.test/api/connectors/google-gmail/callback',
});
const OUTLOOK_ENV = Object.freeze({
  FAMILY_OS_ORIGIN: 'https://family.example.test',
  FAMILY_OS_MICROSOFT_OAUTH_CLIENT_ID: '11111111-2222-3333-4444-555555555555',
  FAMILY_OS_MICROSOFT_OAUTH_CLIENT_SECRET: 'synthetic-worker-outlook-secret',
  FAMILY_OS_MICROSOFT_OAUTH_REDIRECT_URI: 'https://family.example.test/api/connectors/microsoft-graph/callback',
});
const PLAID_ENV = Object.freeze({
  FAMILY_OS_ORIGIN: 'https://family.example.test',
  FAMILY_OS_PLAID_CLIENT_ID: 'synthetic-worker-plaid-client',
  FAMILY_OS_PLAID_SECRET: 'synthetic-worker-plaid-secret',
  FAMILY_OS_PLAID_REDIRECT_URI: 'https://family.example.test/api/connectors/plaid/oauth-return',
});

function createWorkerCryptor() {
  const key = Buffer.alloc(32, 0x3c);
  const resolver = createKeyResolver({ activeKeyId: 'synthetic-worker-v1', keys: { 'synthetic-worker-v1': key } });
  key.fill(0);
  return {
    cryptor: createPayloadCryptor({ activeKeyId: resolver.activeKeyId, resolveKey: resolver.resolveKey }),
    close: () => destroyKeyResolver(resolver),
  };
}

function addConnectedGmailAccount(db, owner, now = NOW) {
  const connector = registerConnector(db, owner, {
    provider: 'google-gmail', displayName: 'Gmail read-only import', authorizationKind: 'owner_oauth',
    capabilities: ['email.order'], permittedUseRef: 'gmail_readonly_import', costMinor: 0, confirmed: true, now,
  });
  const account = createSourceAccount(db, owner, {
    connectorId: connector.connectorId, sourceIdentity: 'src_google_gmail_worker_test', displayHint: 'Google mail', now,
  });
  db.prepare(`INSERT INTO gmail_connector_credentials
    (connector_id, source_account_id, household_id, owner_id, encrypted_token_bundle_json, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, '{}', 'connected', ?, ?)`)
    .run(connector.connectorId, account.sourceAccountId, owner.householdId, owner.userId, now, now);
  db.prepare(`INSERT INTO gmail_disclosure_consents
    (disclosure_consent_id, connector_id, household_id, owner_id, disclosure_version, accepted_at)
    VALUES (?, ?, ?, ?, ?, ?)`)
    .run('gmail-worker-disclosure-test-001', connector.connectorId, owner.householdId, owner.userId, GMAIL_DISCLOSURE_VERSION, now);
  return connector.connectorId;
}

function addConnectedOutlookAccount(db, owner, now = NOW, disclosureVersion = MICROSOFT_GRAPH_DISCLOSURE_VERSION) {
  const connector = registerConnector(db, owner, {
    provider: 'microsoft-graph-outlook', displayName: 'Outlook Inbox', authorizationKind: 'owner_oauth',
    capabilities: ['email.inbox_delta', 'email.message_mime'], permittedUseRef: 'microsoft-graph-mail-read', costMinor: 0, confirmed: true, now,
  });
  const account = createSourceAccount(db, owner, {
    connectorId: connector.connectorId, sourceIdentity: 'src_microsoft_graph_worker', displayHint: 'Outlook Inbox', now,
  });
  db.prepare(`INSERT INTO outlook_connector_credentials
    (connector_id, source_account_id, household_id, owner_id, encrypted_token_bundle_json, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, '{}', 'connected', ?, ?)`)
    .run(connector.connectorId, account.sourceAccountId, owner.householdId, owner.userId, now, now);
  db.prepare(`INSERT INTO outlook_disclosure_consents
    (disclosure_consent_id, connector_id, household_id, owner_id, disclosure_version, automatic_purchase_reviews, accepted_at)
    VALUES (?, ?, ?, ?, ?, 0, ?)`)
    .run(`outlook-worker-${owner.userId}`, connector.connectorId, owner.householdId, owner.userId, disclosureVersion, now);
  return connector.connectorId;
}

function runWorkerForTick(options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30);
  return runWorker({ ...options, signal: controller.signal, pollIntervalMs: 100 }).finally(() => clearTimeout(timer));
}

test('PL099, PL100: worker health is durable and the idle worker stops cleanly', async () => {
  const { db, close } = fixture();
  try {
    const controller = new AbortController();
    controller.abort();
    const result = await runWorker({ db, signal: controller.signal, clock: () => NOW });
    assert.deepEqual(result, { stopped: true, failedJobs: 0 });
    const health = db.prepare(`SELECT state, backlog_count, last_heartbeat_at FROM service_health WHERE service_id = 'family-os-worker'`).get();
    assert.deepEqual(health, { state: 'stopped', backlog_count: 0, last_heartbeat_at: NOW });
    assert.throws(() => startWorkerFromEnvironment({}), /FAMILY_OS_DATA_DIR/);
  } finally { close(); }
});

test('T-PL093-PLAID-WORKER-DISPATCH-01: the persistent worker dispatches a connected Plaid service to one bounded read', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createWorkerCryptor();
  const controller = new AbortController();
  const calls = [];
  const client = {
    async linkTokenCreate(input) {
      calls.push({ path: 'linkTokenCreate', input });
      return { link_token: 'synthetic-worker-link-token', expiration: '2026-11-26T16:30:00.000Z', hosted_link_url: 'https://secure.plaid.com/hl/synthetic-worker' };
    },
    async linkTokenGet() {
      calls.push({ path: 'linkTokenGet' });
      return { link_sessions: [{ finished_at: '2026-11-26T12:05:00.000Z', results: { item_add_results: [{
        public_token: 'synthetic-worker-public-token', institution: { name: 'Synthetic Bank' },
      }] } }] };
    },
    async exchangePublicToken(input) {
      calls.push({ path: 'exchangePublicToken', input });
      return { access_token: 'synthetic-worker-access-token', item_id: 'synthetic-worker-item' };
    },
    async transactionsSync(input) {
      calls.push({ path: 'transactionsSync', input });
      controller.abort();
      return {
        accounts: [{ account_id: 'synthetic-worker-account', name: 'Synthetic Card', mask: '4242', type: 'credit', subtype: 'credit card' }],
        added: [{ transaction_id: 'synthetic-worker-transaction', account_id: 'synthetic-worker-account',
          amount: 17.25, iso_currency_code: 'USD', name: 'Synthetic purchase', date: '2026-11-25', pending: false }],
        modified: [], removed: [], has_more: false, next_cursor: 'synthetic-worker-cursor',
      };
    },
    async removeItem(input) { calls.push({ path: 'removeItem', input }); return { request_id: 'synthetic-worker-remove' }; },
  };
  try {
    const owner = principal();
    const service = createWorkerPlaidTransactionsService(db, cryptor, PLAID_ENV, { client });
    assert.ok(service?.isConfigured());
    const started = await service.startLink(owner, {
      confirmed: true, disclosureVersion: PLAID_DISCLOSURE_VERSION,
      trialStatusOwnerVerified: true, noUpgradeOwnerConfirmed: true, now: NOW,
    });
    await service.resumeLinkSession(owner, started.sessionRef, { now: '2026-11-26T12:05:00.000Z' });

    const result = await runWorker({
      db, plaidTransactionsService: service, signal: controller.signal,
      workerId: 'plaid-worker-dispatch-01', pollIntervalMs: 100,
      clock: () => '2026-11-26T12:06:00.000Z',
    });
    assert.deepEqual(result, { stopped: true, failedJobs: 0 });
    assert.deepEqual(calls.filter((call) => call.path === 'transactionsSync').map((call) => call.input.cursor ?? null), [null]);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM plaid_transaction_observations WHERE provider_transaction_id = ?')
      .get('synthetic-worker-transaction').count, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM ledger_entries').get().count, 0,
      'the live worker loop persists issuer observations without promoting them to financial ledger effects');
    assert.equal(db.prepare("SELECT state FROM service_health WHERE service_id = 'family-os-worker'").get().state, 'stopped');
  } finally {
    closeCrypto();
    close();
  }
});

test('worker process remains alive while idle between polls', async () => {
  const helperUrl = new URL('./helpers.mjs', import.meta.url).href;
  const workerUrl = new URL('../../apps/worker/index.mjs', import.meta.url).href;
  const directory = mkdtempSync(join(tmpdir(), 'family-os-worker-idle-'));
  const tickFile = join(directory, 'tick');
  const source = `import { writeFileSync } from 'node:fs';
    import { fixture } from ${JSON.stringify(helperUrl)};
    import { runWorker } from ${JSON.stringify(workerUrl)};
    const { db } = fixture();
    const purchaseRepository = { scheduleDecisionReminders() { writeFileSync(${JSON.stringify(tickFile)}, 'tick'); return { considered: 0, created: 0 }; } };
    await runWorker({ db, purchaseRepository, pollIntervalMs: 100 });`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', source], { stdio: 'ignore' });
  let exitResult;
  const exited = new Promise((resolve) => child.once('exit', (code, signal) => { exitResult = { code, signal }; resolve(exitResult); }));
  try {
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    for (let attempt = 0; attempt < 1_000 && !existsSync(tickFile) && !exitResult; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(existsSync(tickFile), true, 'child reaches an idle poll tick before liveness is checked');
    await new Promise((resolve) => setTimeout(resolve, 250));
    let alive = true;
    try { process.kill(child.pid, 0); } catch { alive = false; }
    assert.equal(alive, true, 'an idle worker must retain its poll timer and not exit after the first tick');
    child.kill('SIGTERM');
    const result = await Promise.race([exited, new Promise((resolve) => setTimeout(() => resolve('worker_process_exit_timeout'), 2000))]);
    if (result === 'worker_process_exit_timeout') child.kill('SIGKILL');
    assert.notEqual(result, 'worker_process_exit_timeout', 'worker test process must terminate when stopped');
  } finally {
    if (!exitResult) child.kill('SIGKILL');
    rmSync(directory, { recursive: true, force: true });
  }
});

test('PR037: persistent worker invokes bounded return-decision scheduling on each tick', async () => {
  const { db, close } = fixture();
  const controller = new AbortController();
  let calls = 0;
  try {
    const purchaseRepository = {
      scheduleDecisionReminders({ now, limit }) {
        calls += 1;
        assert.equal(now, NOW);
        assert.equal(limit, 500);
        controller.abort();
        return { considered: 1, created: 1 };
      },
    };
    const result = await runWorker({ db, purchaseRepository, signal: controller.signal, clock: () => NOW });
    assert.deepEqual(result, { stopped: true, failedJobs: 0 });
    assert.equal(calls, 1, 'the persistent worker invokes bounded return-decision scheduling every tick');
  } finally { close(); }
});

test('T-PL041-WORKER-01: persistent worker retries owner-deleted source cleanup and records a safe backlog state', async () => {
  const { db, close } = fixture();
  const controller = new AbortController();
  let calls = 0;
  try {
    const artifactStore = {
      purgeDeletedSources({ limit, now }) {
        calls += 1;
        assert.equal(limit, 20);
        assert.equal(now, NOW);
        controller.abort();
        return { completed: 0, failed: 1 };
      },
    };
    const result = await runWorker({ db, artifactStore, signal: controller.signal, pollIntervalMs: 100, clock: () => NOW });
    assert.deepEqual(result, { stopped: true, failedJobs: 0 });
    assert.equal(calls, 1, 'worker performs durable artifact cleanup on its first poll');
    assert.equal(db.prepare("SELECT detail_code FROM service_health WHERE service_id = 'family-os-worker'").get().detail_code, 'artifact_cleanup_pending');
  } finally { close(); }
});

test('PL017, PL077, PL099: worker periodically projects new action events and inbox reads remain idempotent', async () => {
  const { db, principal, household, close } = fixture();
  try {
    const owner = principal();
    const subjectRef = 'worker-action-projection-subject-001';
    addEntity(db, owner, { entityRef: subjectRef, moduleId: 'platform', entityType: 'worker_test_subject', now: NOW });
    const job = enqueueJob(db, owner, {
      jobKey: 'worker-action-projection-tick-001', jobType: 'platform.action_projection_test',
      runAfter: NOW, now: NOW,
    });
    const controller = new AbortController();
    const clock = () => {
      const receiptCount = db.prepare('SELECT COUNT(*) AS count FROM consumer_receipts WHERE consumer_id = ?').get(ACTION_CENTER_CONSUMER_ID).count;
      if (receiptCount > 0) controller.abort();
      return NOW;
    };
    const result = await runWorker({
      db, workerId: 'worker-action-projection-001', signal: controller.signal, pollIntervalMs: 100, clock,
      handlers: {
        'platform.action_projection_test': ({ db: tx, principal: actor, now }) => createAction(tx, actor, {
          subjectRef, obligationKey: 'worker-action-projection-result-001', kind: 'platform.worker_projection',
          label: 'Worker generated action', now,
        }),
      },
    });

    assert.deepEqual(result, { stopped: true, failedJobs: 0 });
    assert.equal(db.prepare('SELECT state FROM jobs WHERE job_id = ?').get(job.jobId).state, 'succeeded');
    const event = db.prepare(`SELECT event_id FROM event_outbox WHERE event_type = 'action.changed' AND subject_ref IN
      (SELECT action_id FROM actions WHERE obligation_key = 'worker-action-projection-result-001')`).get();
    assert.ok(event);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM consumer_receipts WHERE consumer_id = ? AND event_id = ?').get(ACTION_CENTER_CONSUMER_ID, event.event_id).count, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM action_center_projection').get().count, 1);

    const inbox = listActionInbox(db, owner);
    assert.equal(inbox.actions.length, 1);
    assert.equal(inbox.actions[0].title, 'Review household task');
    assert.deepEqual(processActionCenterOutbox(db, household.householdId, { now: NOW }), { processed: 0, remaining: 0 });
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM action_center_projection').get().count, 1);
  } finally { close(); }
});

test('T-PL068 PL068: overdue work and private action projection recover once after worker outage and restart', async () => {
  const { db, principal, household, close } = fixture();
  try {
    const owner = principal();
    const subjectRef = 'worker-recovery-subject-001';
    addEntity(db, owner, { entityRef: subjectRef, moduleId: 'platform', entityType: 'worker_recovery_test', now: NOW });
    const action = createAction(db, owner, {
      subjectRef, obligationKey: 'worker-recovery-action-001', kind: 'platform.recovery_notice',
      label: 'Review delayed source sync', now: NOW,
    });
    const job = enqueueJob(db, owner, {
      jobKey: 'worker-recovery-overdue-001', jobType: 'platform.outage_recovery', subjectRef,
      payload: { import_batch_ref: 'batch_recovery_001' }, runAfter: NOW, now: NOW,
    });
    const crashedLease = claimJob(db, 'worker-before-outage', { now: NOW, leaseMs: 1000 });
    assert.equal(crashedLease.job_id, job.jobId);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM action_center_projection').get().count, 0);

    const afterSevenDaysOffline = new Date(Date.parse(NOW) + 7 * 24 * 60 * 60 * 1000).toISOString();
    let handlerCalls = 0;
    const handlers = {
      'platform.outage_recovery': ({ db: tx, job: recoveredJob, now }) => {
        handlerCalls += 1;
        tx.prepare(`INSERT INTO system_settings (setting_key, setting_value, updated_at) VALUES (?, 'recovered', ?)
          ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = excluded.updated_at`)
          .run(`worker_recovery_${recoveredJob.job_id}`, now);
      },
    };
    const recovered = await runWorkerForTick({
      db, workerId: 'worker-after-seven-day-outage', handlers, clock: () => afterSevenDaysOffline,
    });

    assert.deepEqual(recovered, { stopped: true, failedJobs: 0 });
    assert.equal(handlerCalls, 1, 'a queued job with an expired lease is recovered exactly once after the outage');
    assert.deepEqual(db.prepare('SELECT state, attempt_count FROM jobs WHERE job_id = ?').get(job.jobId), { state: 'succeeded', attempt_count: 2 });
    assert.deepEqual(db.prepare('SELECT outcome, error_code FROM job_attempts WHERE job_id = ? ORDER BY started_at').all(job.jobId), [
      { outcome: 'retry', error_code: 'lease_expired' },
      { outcome: 'succeeded', error_code: null },
    ]);
    assert.equal(db.prepare('SELECT setting_value FROM system_settings WHERE setting_key = ?').get(`worker_recovery_${job.jobId}`).setting_value, 'recovered');

    const actionEvent = db.prepare(`SELECT event_id FROM event_outbox WHERE event_type = 'action.changed' AND subject_ref = ?`).get(action.actionId);
    assert.ok(actionEvent);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM consumer_receipts WHERE consumer_id = ? AND event_id = ?').get(ACTION_CENTER_CONSUMER_ID, actionEvent.event_id).count, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM action_center_projection').get().count, 1);
    const inbox = listActionInbox(db, owner);
    assert.equal(inbox.actions.length, 1);
    assert.equal(inbox.projectionPending, false);

    await runWorkerForTick({ db, workerId: 'worker-after-restart-replay-check', handlers, clock: () => afterSevenDaysOffline });
    assert.equal(handlerCalls, 1, 'a later worker restart does not re-run settled work');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM consumer_receipts WHERE consumer_id = ? AND event_id = ?').get(ACTION_CENTER_CONSUMER_ID, actionEvent.event_id).count, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM action_center_projection').get().count, 1);
  } finally { close(); }
});

test('T-PL038-GMAIL-WORKER-01 PL038, PL093, PL099: optional Gmail service configuration fails closed on missing or mismatched origin', () => {
  const { db, close } = fixture();
  const cryptor = { sealJson() {}, openJson() {} };
  try {
    assert.equal(createWorkerGmailOAuthService(db, cryptor, null), null);
    assert.equal(createWorkerGmailOAuthService(db, cryptor, {}), null);
    assert.equal(createWorkerGmailOAuthService(db, cryptor, {
      ...GMAIL_ENV, FAMILY_OS_GOOGLE_OAUTH_REDIRECT_URI: 'https://attacker.example/api/connectors/google-gmail/callback',
    }), null);
    assert.equal(typeof createWorkerGmailOAuthService(db, cryptor, GMAIL_ENV).pollOneConnectedAccount, 'function');
  } finally { close(); }
});

test('T-PL093-OUTLOOK-WORKER-01: optional Outlook OAuth is disabled on missing or mismatched configuration', () => {
  const { db, close } = fixture();
  const cryptor = { sealJson() {}, openJson() {} };
  try {
    assert.equal(createWorkerMicrosoftGraphOAuthService(db, cryptor, null), null);
    assert.equal(createWorkerMicrosoftGraphOAuthService(db, cryptor, {}), null);
    assert.equal(createWorkerMicrosoftGraphOAuthService(db, cryptor, {
      ...OUTLOOK_ENV, FAMILY_OS_MICROSOFT_OAUTH_REDIRECT_URI: 'https://attacker.example/api/connectors/microsoft-graph/callback',
    }), null);
    assert.equal(typeof createWorkerMicrosoftGraphOAuthService(db, cryptor, OUTLOOK_ENV).pollOneConnectedAccount, 'function');
  } finally { close(); }
});

test('T-PL093-OUTLOOK-WORKER-02: Outlook polling is private, consent-gated and serialized across worker restarts', async () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const connectorId = addConnectedOutlookAccount(db, owner);
    const calls = [];
    const microsoftGraphOAuthService = {
      async pollOneConnectedAccount(options) {
        calls.push(options);
        db.prepare('UPDATE outlook_connector_credentials SET last_poll_at = ?, updated_at = ? WHERE connector_id = ?')
          .run(options.now, options.now, connectorId);
        return { state: 'completed', processed: 0, duplicates: 0, errors: 0, coverage: 'unknown' };
      },
    };
    await runWorkerForTick({ db, workerId: 'outlook-worker-first', microsoftGraphOAuthService, clock: () => NOW });
    assert.deepEqual(calls, [{ workerId: 'outlook-worker-first', maxMessages: 20, maxBytes: 25 * 1024 * 1024, now: NOW }]);
    assert.equal(db.prepare("SELECT setting_value FROM system_settings WHERE setting_key = 'worker_outlook_last_poll_tick'").get().setting_value, NOW);

    await runWorkerForTick({
      db, workerId: 'outlook-worker-restart', microsoftGraphOAuthService,
      clock: () => new Date(Date.parse(NOW) + 59_999).toISOString(),
    });
    assert.equal(calls.length, 1, 'worker restart respects the durable one-minute schedule');

    db.prepare("UPDATE consents SET revoked_at = ? WHERE resource_ref = ? AND consent_type = 'source_connector' AND revoked_at IS NULL")
      .run(new Date(Date.parse(NOW) + 60_000).toISOString(), connectorId);
    await runWorkerForTick({
      db, workerId: 'outlook-worker-revoked', microsoftGraphOAuthService,
      clock: () => new Date(Date.parse(NOW) + 16 * 60_000).toISOString(),
    });
    assert.equal(calls.length, 1, 'revoked account-holder consent prevents provider calls');
  } finally { close(); }
});

test('T-PL093-OUTLOOK-WORKER-03: stale Outlook v1 disclosure is not scheduled after the v2 consent update', async () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    addConnectedOutlookAccount(db, owner, NOW, 'microsoft-graph-mail-read-v1');
    const calls = [];
    const microsoftGraphOAuthService = { async pollOneConnectedAccount(options) { calls.push(options); } };
    const result = await runWorkerForTick({ db, workerId: 'outlook-worker-stale-v1', microsoftGraphOAuthService, clock: () => NOW });
    assert.deepEqual(result, { stopped: true, failedJobs: 0 });
    assert.equal(calls.length, 0, 'stale v1 consent cannot authorize polling after the v2 disclosure is required');
    assert.equal(db.prepare("SELECT setting_value FROM system_settings WHERE setting_key = 'worker_outlook_last_poll_tick'").get(), undefined,
      'a stale disclosure does not consume the durable polling schedule');
  } finally { close(); }
});

test('T-PL093-SOURCE-WORKER-REVOKE-01: revoked source connectors are not polled or rescheduled', async () => {
  for (const provider of ['gmail', 'outlook']) {
    const { db, principal, close } = fixture();
    try {
      const owner = principal();
      const connectorId = provider === 'gmail'
        ? addConnectedGmailAccount(db, owner)
        : addConnectedOutlookAccount(db, owner);
      const version = db.prepare('SELECT version FROM entity_registry WHERE entity_ref = ?').get(connectorId).version;
      changeConnectorState(db, owner, connectorId, {
        expectedVersion: version, clientActionId: `worker-revoke-${provider}-001`, state: 'revoked', now: NOW,
      });
      let calls = 0;
      const service = { async pollOneConnectedAccount() { calls += 1; } };
      await runWorkerForTick({
        db,
        workerId: `worker-revoke-${provider}-001`,
        ...(provider === 'gmail' ? { gmailOAuthService: service } : { microsoftGraphOAuthService: service }),
        clock: () => NOW,
      });

      assert.equal(calls, 0, `${provider} is not invoked after the source connector is revoked`);
      const setting = provider === 'gmail' ? 'worker_gmail_last_poll_tick' : 'worker_outlook_last_poll_tick';
      assert.equal(db.prepare('SELECT setting_value FROM system_settings WHERE setting_key = ?').get(setting), undefined,
        `${provider} revocation does not consume the persisted poll interval`);
    } finally { close(); }
  }
});

test('T-PL038-GMAIL-WORKER-02 PL038, PL093, PL099: Gmail worker ticks are bounded, serialized, and persisted across restarts', async () => {
  const { db, principal, close } = fixture();
  try {
    const member = principal('user_member_001');
    const connectorId = addConnectedGmailAccount(db, member);
    const calls = [];
    let active = 0;
    let maxActive = 0;
    const gmailOAuthService = {
      async pollOneConnectedAccount(options) {
        active += 1;
        maxActive = Math.max(maxActive, active);
        calls.push(options);
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 10));
        db.prepare(`UPDATE gmail_connector_credentials SET last_poll_at = ?, updated_at = ? WHERE connector_id = ?`)
          .run(options.now, options.now, connectorId);
        active -= 1;
        return { state: 'completed', processed: 0, duplicates: 0, errors: 0, coverage: 'unknown' };
      },
    };

    const firstRun = await runWorkerForTick({
      db, workerId: 'gmail-worker-restart-001', gmailOAuthService, clock: () => NOW,
    });
    assert.deepEqual(firstRun, { stopped: true, failedJobs: 0 });
    assert.deepEqual(calls, [{ workerId: 'gmail-worker-restart-001', maxMessages: 20, maxBytes: 25 * 1024 * 1024, now: NOW }]);
    assert.equal(db.prepare(`SELECT setting_value FROM system_settings WHERE setting_key = 'worker_gmail_last_poll_tick'`).get().setting_value, NOW);

    const justBeforeDue = new Date(Date.parse(NOW) + 59_999).toISOString();
    const restarted = await runWorkerForTick({
      db, workerId: 'gmail-worker-restart-002', gmailOAuthService, clock: () => justBeforeDue,
    });
    assert.deepEqual(restarted, { stopped: true, failedJobs: 0 });
    assert.equal(calls.length, 1, 'restart does not re-poll before the persisted interval expires');

    const oneMinuteLater = new Date(Date.parse(NOW) + 60_000).toISOString();
    const due = await runWorkerForTick({
      db, workerId: 'gmail-worker-restart-005', gmailOAuthService, clock: () => oneMinuteLater,
    });
    assert.deepEqual(due, { stopped: true, failedJobs: 0 });
    assert.equal(calls.length, 2, 'persisted source polling resumes at the one-minute boundary');
    assert.equal(calls[1].maxMessages, 20);

    const dueAt = new Date(Date.parse(NOW) + 16 * 60_000).toISOString();
    const runs = await Promise.all([
      runWorkerForTick({ db, workerId: 'gmail-worker-concurrent-003', gmailOAuthService, clock: () => dueAt }),
      runWorkerForTick({ db, workerId: 'gmail-worker-concurrent-004', gmailOAuthService, clock: () => dueAt }),
    ]);
    assert.deepEqual(runs, [{ stopped: true, failedJobs: 0 }, { stopped: true, failedJobs: 0 }]);
    assert.equal(calls.length, 3, 'the database tick claim permits only one Gmail call for the due interval');
    assert.equal(maxActive, 1, 'poll requests never overlap across concurrent worker loops');
    assert.equal(calls[2].now, dueAt);
    assert.equal(db.prepare('SELECT last_poll_at FROM gmail_connector_credentials WHERE connector_id = ?').get(connectorId).last_poll_at, dueAt);
  } finally { close(); }
});

test('T-PL038-GMAIL-WORKER-03 PL038, PL093, PL099: revoked consent and disabled configuration never invoke the injected Gmail service', async () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const connectorId = addConnectedGmailAccount(db, owner);
    db.prepare(`UPDATE consents SET revoked_at = ? WHERE resource_ref = ? AND consent_type = 'source_connector' AND revoked_at IS NULL`)
      .run(NOW, connectorId);
    let calls = 0;
    const gmailOAuthService = { async pollOneConnectedAccount() { calls += 1; } };
    await runWorkerForTick({ db, workerId: 'gmail-worker-revoked-001', gmailOAuthService, clock: () => NOW });
    assert.equal(calls, 0, 'revoked owner consent is excluded before the service is invoked');

    assert.equal(createWorkerGmailOAuthService(db, { sealJson() {}, openJson() {} }, {}), null, 'missing optional OAuth configuration disables polling');
    await runWorkerForTick({
      db, workerId: 'gmail-worker-disabled-002', gmailOAuthService: null,
      clock: () => new Date(Date.parse(NOW) + 16 * 60_000).toISOString(),
    });
    assert.equal(calls, 0, 'disabled configuration does not create or call a live service');
  } finally { close(); }
});

test('T-PL038-GMAIL-WORKER-04 PL038, PL093, PL099: only the latest accepted Gmail disclosure version authorizes polling', async () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const connectorId = addConnectedGmailAccount(db, owner);
    db.prepare(`INSERT INTO gmail_disclosure_consents
      (disclosure_consent_id, connector_id, household_id, owner_id, disclosure_version, accepted_at)
      VALUES (?, ?, ?, ?, 'superseded-gmail-disclosure-v0', ?)`)
      .run('gmail-worker-disclosure-stale-001', connectorId, owner.householdId, owner.userId,
        new Date(Date.parse(NOW) + 1000).toISOString());
    let calls = 0;
    await runWorkerForTick({
      db,
      workerId: 'gmail-worker-stale-disclosure-001',
      gmailOAuthService: { async pollOneConnectedAccount() { calls += 1; } },
      clock: () => NOW,
    });
    assert.equal(calls, 0, 'a historical current-version receipt cannot override a newer superseded disclosure');
  } finally { close(); }
});

test('T-PL038-GMAIL-WORKER-RETRY-01: transient source errors persist only a safe code and retry at the bounded poll interval', async () => {
  const { db, principal, close } = fixture();
  try {
    const connectorId = addConnectedGmailAccount(db, principal());
    const privateDiagnostic = 'synthetic access token must never be persisted or logged';
    const providerError = new GmailSourceError('provider_rate_limited');
    providerError.message = privateDiagnostic;
    let calls = 0;
    const gmailOAuthService = {
      async pollOneConnectedAccount({ now }) {
        calls += 1;
        if (calls === 1) throw providerError;
        db.prepare('UPDATE gmail_connector_credentials SET last_poll_at = ?, updated_at = ? WHERE connector_id = ?')
          .run(now, now, connectorId);
        return { state: 'completed', processed: 0, duplicates: 0, errors: 0, coverage: 'unknown' };
      },
    };

    await runWorkerForTick({ db, workerId: 'gmail-worker-safe-retry-001', gmailOAuthService, clock: () => NOW });
    const firstHealth = db.prepare("SELECT state, detail_code FROM service_health WHERE service_id = 'family-os-worker'").get();
    assert.deepEqual(firstHealth, { state: 'stopped', detail_code: 'provider_rate_limited' });
    assert.doesNotMatch(JSON.stringify(firstHealth), /synthetic access token/);
    assert.equal(db.prepare('SELECT last_poll_at FROM gmail_connector_credentials WHERE connector_id = ?').get(connectorId).last_poll_at, null);

    const beforeInterval = new Date(Date.parse(NOW) + 59_999).toISOString();
    await runWorkerForTick({ db, workerId: 'gmail-worker-safe-retry-002', gmailOAuthService, clock: () => beforeInterval });
    assert.equal(calls, 1, 'a transient failure does not cause a hot retry before the persisted interval');

    const nextInterval = new Date(Date.parse(NOW) + 60_000).toISOString();
    await runWorkerForTick({ db, workerId: 'gmail-worker-safe-retry-003', gmailOAuthService, clock: () => nextInterval });
    assert.equal(calls, 2, 'the bounded source poll is retried at the persisted one-minute boundary');
    assert.equal(db.prepare('SELECT last_poll_at FROM gmail_connector_credentials WHERE connector_id = ?').get(connectorId).last_poll_at, nextInterval);
    assert.equal(db.prepare("SELECT detail_code FROM service_health WHERE service_id = 'family-os-worker'").get().detail_code, null);
  } finally { close(); }
});

test('PL086, PL099: worker fails closed on a missing keyring before creating its data directory or database', () => {
  const root = mkdtempSync(join(tmpdir(), 'family-os-worker-key-test-'));
  const dataDirectory = join(root, 'private-data');
  try {
    assert.throws(() => startWorkerFromEnvironment({ FAMILY_OS_DATA_DIR: dataDirectory }), /FAMILY_OS_KEY_DIRECTORY is required/);
    assert.equal(existsSync(dataDirectory), false);
    assert.equal(existsSync(join(dataDirectory, 'family-os.sqlite3')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('T-PL100-WORKER-LOG-01: worker bootstrap failures emit only a generic error, never private configuration', () => {
  const root = mkdtempSync(join(tmpdir(), 'family-os-worker-private-log-'));
  const dataDirectory = join(root, 'private-data');
  const secret = 'synthetic-oauth-client-secret-do-not-log';
  const workerScript = fileURLToPath(new URL('../../apps/worker/index.mjs', import.meta.url));
  try {
    const result = spawnSync(process.execPath, [workerScript], {
      cwd: process.cwd(),
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        FAMILY_OS_DATA_DIR: dataDirectory,
        FAMILY_OS_GOOGLE_OAUTH_CLIENT_SECRET: secret,
      },
    });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, 'family_os_worker_start_failed\n');
    assert.equal(result.stderr.includes(secret), false);
    assert.equal(result.stderr.includes(dataDirectory), false);
    assert.equal(existsSync(dataDirectory), false, 'a rejected worker bootstrap leaves no database or private data directory');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
