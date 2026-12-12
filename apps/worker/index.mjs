import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as webPush from 'web-push';
import { openDatabase, closeDatabase } from '../../packages/platform/db/index.mjs';
import { runJobOnce } from '../../packages/platform/jobs/index.mjs';
import { createPayloadCryptoFromEnvironment } from '../../packages/platform/runtime/payload-crypto.mjs';
import { createEncryptedArtifactStore } from '../../packages/platform/artifacts/index.mjs';
import { scanWithClamAV } from '../../packages/platform/artifacts/clamav.mjs';
import { requirePrivateServiceLock } from '../../packages/platform/runtime/private-service.mjs';
import { createSourceWorkerHandlers } from '../../packages/platform/sources/worker.mjs';
import { ACTION_CENTER_CONSUMER_ID, processActionCenterOutbox } from '../../packages/platform/action-center/index.mjs';
import { createGmailOAuthService, GMAIL_DISCLOSURE_VERSION, GmailOAuthError } from '../../packages/platform/connectors/gmail-oauth.mjs';
import { GmailSourceError } from '../../packages/platform/connectors/gmail-readonly.mjs';
import { createMicrosoftGraphOAuthService, microsoftOAuthConfigFromEnvironment, MICROSOFT_GRAPH_DISCLOSURE_VERSION, MicrosoftGraphOAuthError, MicrosoftGraphSourceError } from '../../packages/platform/connectors/microsoft-graph-oauth.mjs';
import { createPlaidTransactionsService, PlaidTransactionsError, plaidConfigurationFromEnvironment } from '../../packages/platform/connectors/plaid-transactions.mjs';
import { createWalletRepository } from '../../packages/modules/wallet/persistence.mjs';
import { createIssuerBenefitIntelligenceWorker } from '../../packages/modules/wallet/issuer-benefit-worker.mjs';
import { createIssuerTransactionReconciler } from '../../packages/modules/wallet/issuer-transaction-reconciler.mjs';
import { createPurchaseRepository } from '../../packages/modules/purchases/repository.mjs';
import { processPendingPurchaseWalletEffects } from '../../packages/modules/purchases/refund-wallet-effects.mjs';
import { createWebPushTransport, deliverPushNotifications, schedulePushDeadlineNotifications } from '../../packages/platform/notifications/web-push.mjs';

const SERVICE_ID = 'family-os-worker';
const MAX_POLL_INTERVAL_MS = 60_000;
const PRODUCTION_IDLE_POLL_INTERVAL_MS = 5_000;
const ACTION_CENTER_BATCH_SIZE = 500;
const PAYMENT_RECOMMENDATION_LIMIT = 10_000;
const GMAIL_POLL_INTERVAL_MS = 60_000;
const GMAIL_MAX_MESSAGES = 20;
const GMAIL_MAX_BYTES = 25 * 1024 * 1024;
const GMAIL_POLL_SETTING = 'worker_gmail_last_poll_tick';
const OUTLOOK_POLL_INTERVAL_MS = 60_000;
const OUTLOOK_POLL_SETTING = 'worker_outlook_last_poll_tick';
const GOOGLE_CLIENT_ID = /^[^\s\u0000-\u001f]{10,256}\.apps\.googleusercontent\.com$/;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function gmailConfiguration(environment) {
  if (!environment || typeof environment !== 'object') return null;
  const clientId = environment.FAMILY_OS_GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = environment.FAMILY_OS_GOOGLE_OAUTH_CLIENT_SECRET;
  const redirectUri = environment.FAMILY_OS_GOOGLE_OAUTH_REDIRECT_URI;
  if (typeof clientId !== 'string' || !GOOGLE_CLIENT_ID.test(clientId) ||
      typeof clientSecret !== 'string' || clientSecret.length < 8 || clientSecret.length > 512 || /[\u0000-\u001f\u007f]/.test(clientSecret) ||
      typeof redirectUri !== 'string') return null;
  let redirect;
  let origin;
  try {
    redirect = new URL(redirectUri);
    origin = new URL(environment.FAMILY_OS_ORIGIN || 'http://localhost:3000');
  } catch { return null; }
  const localHttp = redirect.protocol === 'http:' && LOOPBACK_HOSTS.has(redirect.hostname);
  const validOrigin = ['http:', 'https:'].includes(origin.protocol) && !origin.username && !origin.password &&
    origin.pathname === '/' && !origin.search && !origin.hash &&
    (origin.protocol === 'https:' || LOOPBACK_HOSTS.has(origin.hostname));
  if (!validOrigin || (!localHttp && redirect.protocol !== 'https:') || redirect.username || redirect.password ||
      redirect.search || redirect.hash || !redirect.pathname.endsWith('/api/connectors/google-gmail/callback') ||
      redirect.origin !== origin.origin) return null;
  return { clientId, clientSecret, redirectUri: redirect.toString(), expectedOrigin: origin.origin };
}

/** Return no service unless the optional OAuth configuration passes the same origin/scope gates as the connector. */
export function createWorkerGmailOAuthService(db, cryptor, environment = process.env, {
  artifactStore = null,
  scanArtifact = scanWithClamAV,
  purchaseRepository = null,
} = {}) {
  const config = gmailConfiguration(environment);
  if (!config) return null;
  return createGmailOAuthService(db, {
    clientConfig: { clientId: config.clientId, clientSecret: config.clientSecret, redirectUri: config.redirectUri },
    cryptor,
    expectedOrigin: config.expectedOrigin,
    artifactStore,
    scanArtifact,
    purchaseRepository,
  });
}

export function createWorkerMicrosoftGraphOAuthService(db, cryptor, environment = process.env, {
  artifactStore = null,
  scanArtifact = scanWithClamAV,
  purchaseRepository = null,
} = {}) {
  const config = microsoftOAuthConfigFromEnvironment(environment);
  if (!config) return null;
  return createMicrosoftGraphOAuthService(db, {
    clientConfig: config,
    cryptor,
    expectedOrigin: config.expectedOrigin,
    artifactStore,
    scanArtifact,
    purchaseRepository,
  });
}

export function createWorkerPlaidTransactionsService(db, cryptor, environment = process.env, { client = null, fetchImpl = globalThis.fetch } = {}) {
  const config = plaidConfigurationFromEnvironment(environment);
  if (!config) return null;
  return createPlaidTransactionsService(db, {
    clientConfig: config,
    cryptor,
    ...(client ? { client } : {}),
    fetchImpl,
    expectedOrigin: config?.expectedOrigin ?? null,
  });
}

/** No push transport exists unless a complete, valid VAPID configuration is present. */
export function createWorkerWebPushNotificationService(db, cryptor, environment = process.env, { transport = undefined } = {}) {
  const sendPush = transport ?? createWebPushTransport(webPush, environment);
  if (!sendPush) return null;
  return Object.freeze({
    async runTick({ now = new Date().toISOString() } = {}) {
      const scheduled = schedulePushDeadlineNotifications(db, { now });
      const delivery = await deliverPushNotifications(db, cryptor, sendPush, { now });
      return { scheduled, delivery };
    },
  });
}

function processPendingActionCenterEvents(db, now) {
  const households = db.prepare(`SELECT DISTINCT o.household_id
    FROM event_outbox o LEFT JOIN consumer_receipts c
      ON c.consumer_id = ? AND c.event_id = o.event_id
    WHERE o.event_type IN ('action.changed', 'deadline.changed') AND c.event_id IS NULL
    ORDER BY o.household_id`).all(ACTION_CENTER_CONSUMER_ID);
  for (const { household_id: householdId } of households) {
    processActionCenterOutbox(db, householdId, { now, limit: ACTION_CENTER_BATCH_SIZE });
  }
}

function hasAuthorizedGmailAccount(db, now) {
  return Boolean(db.prepare(`SELECT 1
    FROM gmail_connector_credentials g
    JOIN household_memberships m ON m.household_id = g.household_id AND m.user_id = g.owner_id AND m.status = 'active'
    JOIN source_connectors c ON c.connector_id = g.connector_id AND c.provider = 'google-gmail'
      AND c.authorization_kind = 'owner_oauth' AND c.cost_minor = 0 AND c.status NOT IN ('revoked', 'blocked')
    JOIN source_accounts a ON a.source_account_id = g.source_account_id AND a.connector_id = c.connector_id AND a.enabled = 1
    JOIN entity_registry ce ON ce.entity_ref = c.entity_ref AND ce.household_id = g.household_id AND ce.owner_id = g.owner_id
      AND ce.share_scope = 'private' AND ce.deleted_at IS NULL
    JOIN entity_registry ae ON ae.entity_ref = a.entity_ref AND ae.household_id = g.household_id AND ae.owner_id = g.owner_id
      AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
    JOIN consents cn ON cn.household_id = g.household_id AND cn.user_id = g.owner_id AND cn.resource_ref = c.entity_ref
      AND cn.consent_type = 'source_connector' AND cn.revoked_at IS NULL
    JOIN gmail_disclosure_consents dc ON dc.connector_id = g.connector_id AND dc.household_id = g.household_id AND dc.owner_id = g.owner_id
      AND dc.disclosure_consent_id = (SELECT latest.disclosure_consent_id FROM gmail_disclosure_consents latest
        WHERE latest.connector_id = g.connector_id AND latest.household_id = g.household_id AND latest.owner_id = g.owner_id
        ORDER BY latest.accepted_at DESC, latest.disclosure_consent_id DESC LIMIT 1)
      AND dc.disclosure_version = ?
    WHERE g.status = 'connected' AND (g.poll_lease_until IS NULL OR g.poll_lease_until <= ?)
    LIMIT 1`).get(GMAIL_DISCLOSURE_VERSION, now));
}

function claimGmailPollTick(db, now) {
  const nowMs = Date.parse(now);
  if (!Number.isFinite(nowMs)) throw new TypeError('Worker time must be a valid timestamp');
  const claim = db.transaction(() => {
    const previous = db.prepare('SELECT setting_value FROM system_settings WHERE setting_key = ?').get(GMAIL_POLL_SETTING);
    if (previous) {
      const previousMs = Date.parse(previous.setting_value);
      if (!Number.isFinite(previousMs) || nowMs - previousMs < GMAIL_POLL_INTERVAL_MS) return false;
    }
    db.prepare(`INSERT INTO system_settings (setting_key, setting_value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = excluded.updated_at`)
      .run(GMAIL_POLL_SETTING, now, now);
    return true;
  });
  return claim.immediate();
}

async function pollGmailOneAccount(db, gmailOAuthService, workerId, now) {
  if (!gmailOAuthService || !hasAuthorizedGmailAccount(db, now) || !claimGmailPollTick(db, now)) return false;
  await gmailOAuthService.pollOneConnectedAccount({
    workerId, maxMessages: GMAIL_MAX_MESSAGES, maxBytes: GMAIL_MAX_BYTES, now,
  });
  return true;
}

function hasAuthorizedOutlookAccount(db, now) {
  return Boolean(db.prepare(`SELECT 1
    FROM outlook_connector_credentials g
    JOIN household_memberships m ON m.household_id = g.household_id AND m.user_id = g.owner_id AND m.status = 'active'
    JOIN source_connectors c ON c.connector_id = g.connector_id AND c.provider = 'microsoft-graph-outlook'
      AND c.authorization_kind = 'owner_oauth' AND c.cost_minor = 0 AND c.status NOT IN ('revoked', 'blocked')
    JOIN source_accounts a ON a.source_account_id = g.source_account_id AND a.connector_id = c.connector_id AND a.enabled = 1
    JOIN entity_registry ce ON ce.entity_ref = c.entity_ref AND ce.household_id = g.household_id AND ce.owner_id = g.owner_id
      AND ce.share_scope = 'private' AND ce.deleted_at IS NULL
    JOIN entity_registry ae ON ae.entity_ref = a.entity_ref AND ae.household_id = g.household_id AND ae.owner_id = g.owner_id
      AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
    JOIN consents cn ON cn.household_id = g.household_id AND cn.user_id = g.owner_id AND cn.resource_ref = c.entity_ref
      AND cn.consent_type = 'source_connector' AND cn.revoked_at IS NULL
    JOIN outlook_disclosure_consents dc ON dc.connector_id = g.connector_id AND dc.household_id = g.household_id AND dc.owner_id = g.owner_id
      AND dc.disclosure_consent_id = (SELECT latest.disclosure_consent_id FROM outlook_disclosure_consents latest
        WHERE latest.connector_id = g.connector_id AND latest.household_id = g.household_id AND latest.owner_id = g.owner_id
        ORDER BY latest.accepted_at DESC, latest.disclosure_consent_id DESC LIMIT 1)
      AND dc.disclosure_version = ?
    WHERE g.status = 'connected' AND (g.poll_lease_until IS NULL OR g.poll_lease_until <= ?)
    LIMIT 1`).get(MICROSOFT_GRAPH_DISCLOSURE_VERSION, now));
}

function claimOutlookPollTick(db, now) {
  const nowMs = Date.parse(now);
  if (!Number.isFinite(nowMs)) throw new TypeError('Worker time must be a valid timestamp');
  return db.transaction(() => {
    const previous = db.prepare('SELECT setting_value FROM system_settings WHERE setting_key = ?').get(OUTLOOK_POLL_SETTING);
    if (previous) {
      const previousMs = Date.parse(previous.setting_value);
      if (!Number.isFinite(previousMs) || nowMs - previousMs < OUTLOOK_POLL_INTERVAL_MS) return false;
    }
    db.prepare(`INSERT INTO system_settings (setting_key, setting_value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = excluded.updated_at`)
      .run(OUTLOOK_POLL_SETTING, now, now);
    return true;
  }).immediate();
}

async function pollOutlookOneAccount(db, service, workerId, now) {
  if (!service || !hasAuthorizedOutlookAccount(db, now) || !claimOutlookPollTick(db, now)) return false;
  await service.pollOneConnectedAccount({ workerId, maxMessages: GMAIL_MAX_MESSAGES, maxBytes: GMAIL_MAX_BYTES, now });
  return true;
}

function safeGmailErrorCode(error) {
  if (!(error instanceof GmailOAuthError) && !(error instanceof GmailSourceError)) return null;
  return typeof error.code === 'string' && /^[a-z0-9_]{1,64}$/i.test(error.code) ? error.code : 'gmail_poll_failed';
}

function safeOutlookErrorCode(error) {
  if (!(error instanceof MicrosoftGraphOAuthError) && !(error instanceof MicrosoftGraphSourceError)) return null;
  return typeof error.code === 'string' && /^[a-z0-9_]{1,64}$/i.test(error.code) ? error.code : 'outlook_poll_failed';
}

function safePlaidErrorCode(error) {
  return error instanceof PlaidTransactionsError && typeof error.code === 'string' && /^[a-z0-9_]{1,64}$/i.test(error.code)
    ? error.code : null;
}

function updateHealth(db, state, now, detailCode = null) {
  const backlogCount = db.prepare(`SELECT COUNT(*) AS count FROM jobs WHERE state = 'queued' AND effect_class = 'internal'`).get().count;
  db.prepare(`INSERT INTO service_health (service_id, state, last_heartbeat_at, backlog_count, detail_code, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(service_id) DO UPDATE SET state = excluded.state, last_heartbeat_at = excluded.last_heartbeat_at,
      backlog_count = excluded.backlog_count, detail_code = excluded.detail_code, updated_at = excluded.updated_at`)
    .run(SERVICE_ID, state, now, backlogCount, detailCode, now);
}

function delay(ms, signal) {
  return new Promise((resolveDelay) => {
    const timer = setTimeout(resolveDelay, ms);
    // This timer must keep an otherwise idle worker alive between polls.
    if (signal) {
      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        resolveDelay();
      }, { once: true });
    }
  });
}

/** Run the private internal-job worker until the supplied abort signal fires. */
export async function runWorker({
  db,
  workerId = `worker:${randomUUID()}`,
  handlers = createSourceWorkerHandlers(),
  artifactStore = null,
  gmailOAuthService = null,
  microsoftGraphOAuthService = null,
  plaidTransactionsService = null,
  purchaseRepository = null,
  walletRepository = null,
  purchaseWalletEffects = null,
  issuerBenefitIntelligenceService = null,
  issuerTransactionReconciler = null,
  pushNotificationService = null,
  pollIntervalMs = 1000,
  signal,
  clock = () => new Date().toISOString(),
}) {
  if (!db?.prepare) throw new TypeError('An initialized SQLite database is required');
  if (!Number.isInteger(pollIntervalMs) || pollIntervalMs < 100 || pollIntervalMs > MAX_POLL_INTERVAL_MS) throw new RangeError('Invalid worker polling interval');
  let failedJobs = 0;
  let gmailPollErrorCode = null;
  let outlookPollErrorCode = null;
  let plaidPollErrorCode = null;
  let purchaseReminderErrorCode = null;
  let purchasePaymentRecommendationErrorCode = null;
  let pushNotificationErrorCode = null;
  let artifactCleanupErrorCode = null;
  let issuerBenefitErrorCode = null;
  let issuerReconcileErrorCode = null;
  updateHealth(db, 'starting', clock());
  try {
    while (!signal?.aborted) {
      const tickAt = clock();
      if (artifactStore && typeof artifactStore.purgeDeletedSources === 'function') {
        try {
          const cleanup = artifactStore.purgeDeletedSources({ limit: 20, now: clock() });
          artifactCleanupErrorCode = cleanup.failed > 0 ? 'artifact_cleanup_pending' : null;
        } catch {
          artifactCleanupErrorCode = 'artifact_cleanup_pending';
        }
      }

      // Acquire authorized source changes before running their downstream projections.
      if (gmailOAuthService) {
        try {
          if (await pollGmailOneAccount(db, gmailOAuthService, workerId, clock())) gmailPollErrorCode = null;
        } catch (error) {
          gmailPollErrorCode = safeGmailErrorCode(error);
          if (!gmailPollErrorCode) throw error;
        }
      }
      if (microsoftGraphOAuthService) {
        try {
          if (await pollOutlookOneAccount(db, microsoftGraphOAuthService, workerId, clock())) outlookPollErrorCode = null;
        } catch (error) {
          outlookPollErrorCode = safeOutlookErrorCode(error);
          if (!outlookPollErrorCode) throw error;
        }
      }
      if (plaidTransactionsService) {
        try {
          await plaidTransactionsService.runOneWorkerTask({ workerId, now: clock() });
          plaidPollErrorCode = null;
        } catch (error) {
          plaidPollErrorCode = safePlaidErrorCode(error);
          if (!plaidPollErrorCode) throw error;
        }
      }

      // Same-tick order: imported purchase evidence feeds wallet effects; issuer
      // observations feed card/benefit reconciliation; generated actions feed inbox
      // projections and notifications before the worker sleeps again.
      if (purchaseWalletEffects) await processPendingPurchaseWalletEffects(db, purchaseWalletEffects, { now: clock() });
      if (issuerTransactionReconciler) {
        try {
          const result = issuerTransactionReconciler.runOneTick({ now: clock() });
          issuerReconcileErrorCode = result.success === false ? 'issuer_transaction_reconciliation_failed' : null;
        } catch {
          issuerReconcileErrorCode = 'issuer_transaction_reconciliation_failed';
        }
      }
      if (purchaseRepository && walletRepository && typeof purchaseRepository.preparePaymentRecommendations === 'function') {
        try {
          await purchaseRepository.preparePaymentRecommendations(walletRepository, { now: clock(), limit: PAYMENT_RECOMMENDATION_LIMIT });
          purchasePaymentRecommendationErrorCode = null;
        } catch {
          purchasePaymentRecommendationErrorCode = 'purchase_payment_recommendation_worker_failed';
        }
      }
      if (issuerBenefitIntelligenceService) {
        try {
          const result = await issuerBenefitIntelligenceService.runOneTick({ now: clock() });
          issuerBenefitErrorCode = result.success === false ? result.errorCode : null;
        } catch {
          issuerBenefitErrorCode = 'issuer_benefit_worker_failed';
        }
      }
      if (purchaseRepository && typeof purchaseRepository.scheduleDecisionReminders === 'function') {
        try {
          purchaseRepository.scheduleDecisionReminders({ now: clock(), limit: ACTION_CENTER_BATCH_SIZE });
          purchaseReminderErrorCode = null;
        } catch {
          purchaseReminderErrorCode = 'purchase_reminder_worker_failed';
        }
      }
      processPendingActionCenterEvents(db, clock());
      if (pushNotificationService) {
        try {
          await pushNotificationService.runTick({ now: clock() });
          pushNotificationErrorCode = null;
        } catch {
          pushNotificationErrorCode = 'push_notification_worker_failed';
        }
      }
      const result = runJobOnce(db, workerId, handlers, { now: clock(), clock });
      if (result.failed || result.retry) failedJobs += 1;
      updateHealth(db, 'healthy', clock(), purchasePaymentRecommendationErrorCode ?? purchaseReminderErrorCode ?? pushNotificationErrorCode ?? gmailPollErrorCode ?? outlookPollErrorCode ?? plaidPollErrorCode ?? artifactCleanupErrorCode ?? issuerBenefitErrorCode ?? issuerReconcileErrorCode);
      if (!result.claimed && !signal?.aborted) await delay(pollIntervalMs, signal);
    }
    return { stopped: true, failedJobs };
  } finally {
    updateHealth(db, 'stopped', clock(), purchasePaymentRecommendationErrorCode ?? purchaseReminderErrorCode ?? pushNotificationErrorCode ?? gmailPollErrorCode ?? outlookPollErrorCode ?? plaidPollErrorCode ?? artifactCleanupErrorCode ?? issuerBenefitErrorCode ?? issuerReconcileErrorCode);
  }
}

export function startWorkerFromEnvironment(environment = process.env) {
  const configuredDataDirectory = environment.FAMILY_OS_DATA_DIR;
  if (!configuredDataDirectory || configuredDataDirectory.trim() === '') {
    throw new Error('FAMILY_OS_DATA_DIR must point to the private application data directory');
  }
  const dataDirectory = resolve(configuredDataDirectory);
  const payloadCrypto = createPayloadCryptoFromEnvironment(environment);
  let db;
  let artifactStore;
  try {
    requirePrivateServiceLock(dataDirectory, environment);
    mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
    const databaseKey = payloadCrypto.databaseKey();
    try { db = openDatabase(join(dataDirectory, 'family-os.sqlite3'), { encryptionKey: databaseKey }); }
    finally { databaseKey.fill(0); }
    artifactStore = createEncryptedArtifactStore(db, { directory: join(dataDirectory, 'artifacts'), cryptor: payloadCrypto.cryptor });
  } catch (error) {
    payloadCrypto.close();
    throw error;
  }
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  const purchaseRepository = createPurchaseRepository(db, payloadCrypto.cryptor);
  const gmailOAuthService = createWorkerGmailOAuthService(db, payloadCrypto.cryptor, environment, {
    artifactStore,
    purchaseRepository,
    scanArtifact: (bytes) => scanWithClamAV(bytes, { environment }),
  });
  const microsoftGraphOAuthService = createWorkerMicrosoftGraphOAuthService(db, payloadCrypto.cryptor, environment, {
    artifactStore,
    purchaseRepository,
    scanArtifact: (bytes) => scanWithClamAV(bytes, { environment }),
  });
  const plaidTransactionsService = createWorkerPlaidTransactionsService(db, payloadCrypto.cryptor, environment);
  const walletRepository = createWalletRepository(db, payloadCrypto.cryptor);
  const purchaseWalletEffects = {
    purchaseRepository,
    walletRepository,
  };
  const issuerBenefitIntelligenceService = createIssuerBenefitIntelligenceWorker(db, { walletRepository });
  const issuerTransactionReconciler = plaidTransactionsService
    ? createIssuerTransactionReconciler(db, { walletRepository, plaidTransactionsService }) : null;
  const pushNotificationService = createWorkerWebPushNotificationService(db, payloadCrypto.cryptor, environment);
  return runWorker({ db, signal: controller.signal, artifactStore, gmailOAuthService, microsoftGraphOAuthService, plaidTransactionsService, purchaseRepository, walletRepository, purchaseWalletEffects, issuerBenefitIntelligenceService, issuerTransactionReconciler, pushNotificationService,
    pollIntervalMs: PRODUCTION_IDLE_POLL_INTERVAL_MS }).finally(() => {
    closeDatabase(db);
    payloadCrypto.close();
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  startWorkerFromEnvironment().catch(() => {
    process.stderr.write('family_os_worker_start_failed\n');
    process.exitCode = 1;
  });
}
