import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { NotFoundError, getScopedEntity, registerEntity, requireEntityWrite, resolvePrincipal } from '../authz/index.mjs';
import { applyVersionedCommand } from '../commands/index.mjs';
import { parseEnvelope, serializeEnvelope } from '../crypto/index.mjs';
import { inspectEmailArtifactRetention, normalizeAmazonGmailCandidate } from '../importers/index.mjs';
import { parseAuthorizedMicrosoftGraphMessageIsolated } from '../importers/process.mjs';
import { changeConnectorState, createImportBatch, createSourceAccount, registerConnector } from '../sources/index.mjs';
import { createMicrosoftGraphReadOnlyClient, MicrosoftGraphMailError } from './microsoft-graph-readonly.mjs';

export const MICROSOFT_GRAPH_MAIL_SCOPE = 'Mail.Read';
export const MICROSOFT_GRAPH_PROFILE_SCOPE = 'User.Read';
export const MICROSOFT_GRAPH_DISCLOSURE_VERSION = 'microsoft-graph-mail-read-v2';

const AUTHORIZE_URL = 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize';
const TOKEN_URL = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';
const PROVIDER = 'microsoft-graph-outlook';
const REQUEST_PURPOSE = 'outlook.oauth.request';
const TOKEN_PURPOSE = 'outlook.oauth.tokens';
const PREVIEW_PURPOSE = 'outlook.import.preview';
const STATE_TTL_MS = 10 * 60 * 1000;
const POLL_LEASE_MS = 15 * 60 * 1000;
const MAX_POLL_MESSAGES = 20;
const MAX_POLL_BYTES = 25 * 1024 * 1024;
const MAX_SENDER_RULES = 32;
const TOKEN_VALUE = /^[\x21-\x7e]{20,4096}$/;
const SAFE_CODE = /^[a-z0-9_]{1,64}$/i;
const EMAIL_ADDRESS = /^[^<>@,;:"\s]{1,64}@[^<>@,;:"\s]{1,255}$/;
const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const RETRYABLE_REVIEW_FAILURES = new Set([
  'local_processing_unavailable', 'scanner_unavailable', 'scanner_incomplete', 'scanner_timeout',
  'scanner_error', 'signature_database_stale_or_unrecognized', 'provider_rate_limited',
  'provider_temporarily_unavailable', 'provider_timeout', 'provider_unreachable',
]);

export class MicrosoftGraphOAuthError extends Error {
  constructor(code, { status = 400, retryAfterMs = null } = {}) {
    super(code);
    this.name = 'MicrosoftGraphOAuthError';
    this.code = code;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

export class MicrosoftGraphSourceError extends Error {
  constructor(code, { status = 502, retryAfterMs = null } = {}) {
    super(code);
    this.name = 'MicrosoftGraphSourceError';
    this.code = code;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function normalizeNow(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) ||
      !Number.isFinite(Date.parse(value))) throw new TypeError('A UTC timestamp is required');
  return new Date(Date.parse(value)).toISOString();
}

function normalizeInstant(value) {
  if (typeof value !== 'string' || value.length > 64 || !Number.isFinite(Date.parse(value))) return null;
  return new Date(Date.parse(value)).toISOString();
}

function normalizeMailboxAddress(value) {
  if (typeof value !== 'string' || value.length > 320 || /[\u0000-\u0020\u007f]/.test(value)) return null;
  const normalized = value.trim().toLowerCase();
  return EMAIL_ADDRESS.test(normalized) ? normalized : null;
}

function validateSenderRules(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_SENDER_RULES) {
    throw new TypeError('Choose one to 32 sender email addresses or domains');
  }
  const rules = [];
  for (const item of value) {
    if (typeof item !== 'string' || item.length > 320 || /[\u0000-\u0020\u007f]/.test(item)) {
      throw new TypeError('Invalid sender rule');
    }
    const rule = item.trim().toLowerCase().replace(/^@/, '');
    const normalizedAddress = normalizeMailboxAddress(rule);
    if (normalizedAddress) {
      rules.push(normalizedAddress);
      continue;
    }
    if (!DOMAIN.test(rule) || rule.split('.').length < 2) throw new TypeError('Sender rules must be email addresses or domains');
    rules.push(rule);
  }
  return [...new Set(rules)].sort();
}

function normalizeAmazonAccountLabel(value) {
  if (typeof value !== 'string') throw new TypeError('An Amazon account label is required');
  const label = value.trim().replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ');
  if (label.length < 1 || label.length > 80) throw new TypeError('Amazon account label must be between 1 and 80 characters');
  return label;
}

function senderMatches(address, rules) {
  const normalized = normalizeMailboxAddress(address);
  if (!normalized) return false;
  const domain = normalized.slice(normalized.lastIndexOf('@') + 1);
  return rules.some((rule) => rule.includes('@')
    ? normalized === rule
    : domain === rule || domain.endsWith('.' + rule));
}

function constantTimeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.byteLength === b.byteLength && timingSafeEqual(a, b);
}

function validateConfig(input, expectedOrigin) {
  if (!input || typeof input !== 'object') return null;
  const { clientId, clientSecret, redirectUri } = input;
  if (typeof clientId !== 'string' || !/^[0-9a-f-]{36}$/i.test(clientId) ||
      typeof clientSecret !== 'string' || clientSecret.length < 8 || clientSecret.length > 512 ||
      /[\u0000-\u001f\u007f]/.test(clientSecret) || typeof redirectUri !== 'string') return null;
  let redirect;
  try { redirect = new URL(redirectUri); } catch { return null; }
  let expected;
  try { expected = new URL(expectedOrigin); } catch { return null; }
  const localHttp = redirect.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(redirect.hostname);
  const expectedLocalHttp = expected.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(expected.hostname);
  if ((!localHttp && redirect.protocol !== 'https:') || redirect.username || redirect.password || redirect.search || redirect.hash ||
      expected.username || expected.password || expected.pathname !== '/' || expected.search || expected.hash ||
      redirect.origin !== expected.origin || localHttp !== expectedLocalHttp ||
      redirect.pathname !== '/api/connectors/microsoft-graph/callback') return null;
  return Object.freeze({ clientId, clientSecret, redirectUri: redirect.toString() });
}

function contextFor(principal, recordRef, purpose) {
  return { purpose, householdId: principal.householdId, ownerId: principal.userId, recordRef, schemaVersion: 1 };
}

function assertCryptor(cryptor) {
  if (typeof cryptor?.sealJson !== 'function' || typeof cryptor?.openJson !== 'function') {
    throw new MicrosoftGraphOAuthError('outlook_encryption_unavailable', { status: 503 });
  }
}

function sealJson(cryptor, value, context) {
  return serializeEnvelope(cryptor.sealJson(value, context));
}

function openJson(cryptor, value, context) {
  if (typeof value !== 'string' || value.length > 262144) throw new MicrosoftGraphOAuthError('outlook_encrypted_payload_invalid', { status: 503 });
  return cryptor.openJson(parseEnvelope(value), context);
}

function requestToken(fetchImpl, config, params, timeoutMs) {
  return fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, ...params }),
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  });
}

async function exchangeToken(fetchImpl, config, params, timeoutMs) {
  let response;
  try { response = await requestToken(fetchImpl, config, params, timeoutMs); }
  catch (error) {
    throw new MicrosoftGraphOAuthError(error?.name === 'TimeoutError' || error?.name === 'AbortError'
      ? 'microsoft_oauth_timeout' : 'microsoft_oauth_unreachable', { status: 502 });
  }
  let bytes;
  try {
    if (Number(response.headers?.get?.('content-length')) > 64 * 1024) throw new Error('large');
    bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.byteLength > 64 * 1024) throw new Error('large');
  } catch {
    bytes?.fill(0);
    throw new MicrosoftGraphOAuthError('microsoft_oauth_response_invalid', { status: 502 });
  }
  let payload;
  try {
    payload = JSON.parse(bytes.toString('utf8'));
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('shape');
  } catch {
    throw new MicrosoftGraphOAuthError('microsoft_oauth_response_invalid', { status: 502 });
  } finally { bytes.fill(0); }
  if (!response.ok) {
    const code = typeof payload.error === 'string' && SAFE_CODE.test(payload.error) ? payload.error.toLowerCase() : 'provider_error';
    throw new MicrosoftGraphOAuthError('microsoft_oauth_' + code, { status: response.status === 429 || response.status >= 500 ? 503 : 400 });
  }
  return payload;
}

function validateTokenReply(payload, { requireRefreshToken = false, priorRefreshToken = null } = {}) {
  const accessToken = payload?.access_token;
  const refreshToken = payload?.refresh_token ?? priorRefreshToken;
  const expiresIn = Number(payload?.expires_in);
  const scope = typeof payload?.scope === 'string' ? payload.scope.split(/\s+/).filter(Boolean) : [];
  const apiScopes = scope.filter((item) => item === MICROSOFT_GRAPH_MAIL_SCOPE || item === MICROSOFT_GRAPH_PROFILE_SCOPE);
  if (payload?.token_type !== 'Bearer' || typeof accessToken !== 'string' || !TOKEN_VALUE.test(accessToken) ||
      typeof refreshToken !== 'string' || !TOKEN_VALUE.test(refreshToken) ||
      !Number.isInteger(expiresIn) || expiresIn < 60 || expiresIn > 86_400 ||
      (requireRefreshToken && typeof payload?.refresh_token !== 'string') ||
      !apiScopes.includes(MICROSOFT_GRAPH_MAIL_SCOPE) || !apiScopes.includes(MICROSOFT_GRAPH_PROFILE_SCOPE) ||
      apiScopes.some((item) => ![MICROSOFT_GRAPH_MAIL_SCOPE, MICROSOFT_GRAPH_PROFILE_SCOPE].includes(item))) {
    throw new MicrosoftGraphOAuthError(requireRefreshToken ? 'microsoft_refresh_token_missing' : 'microsoft_oauth_token_invalid', { status: 502 });
  }
  return { accessToken, refreshToken, expiresIn };
}

function validateBundle(value) {
  const keys = ['accessToken', 'accessTokenExpiresAt', 'accountId', 'deltaUrl', 'mailboxAddress',
    'pendingDeltaUrl', 'pendingMessages', 'pendingNextPageUrl', 'pendingOffset', 'refreshToken', 'senderRules'];
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join(',') !== [...keys].sort().join(',')) {
    throw new MicrosoftGraphOAuthError('outlook_token_bundle_invalid', { status: 503 });
  }
  if (!TOKEN_VALUE.test(value.accessToken ?? '') || !TOKEN_VALUE.test(value.refreshToken ?? '') ||
      typeof value.accountId !== 'string' || value.accountId.length < 1 || value.accountId.length > 256 ||
      /[\u0000-\u001f\u007f]/.test(value.accountId) || normalizeInstant(value.accessTokenExpiresAt) !== value.accessTokenExpiresAt ||
      (value.mailboxAddress !== null && normalizeMailboxAddress(value.mailboxAddress) !== value.mailboxAddress)) {
    throw new MicrosoftGraphOAuthError('outlook_token_bundle_invalid', { status: 503 });
  }
  value.senderRules = validateSenderRules(value.senderRules);
  for (const cursor of [value.deltaUrl, value.pendingNextPageUrl, value.pendingDeltaUrl]) {
    if (cursor !== null && cursor !== undefined) {
      if (typeof cursor !== 'string' || cursor.length > 8192) throw new MicrosoftGraphOAuthError('outlook_cursor_invalid', { status: 503 });
      let parsed;
      try { parsed = new URL(cursor); } catch { throw new MicrosoftGraphOAuthError('outlook_cursor_invalid', { status: 503 }); }
      const path = parsed.pathname.toLowerCase();
      const pathIsInboxDelta = path === '/v1.0/me/mailfolders/inbox/messages/delta' ||
        /^\/v1\.0\/me\/mailfolders(?:\/[^/]{1,512}|\('[^/]{1,510}'\))\/messages\/delta$/.test(path);
      const keys = [...parsed.searchParams.keys()];
      const token = keys.length === 1 ? parsed.searchParams.get(keys[0]) : null;
      if (parsed.protocol !== 'https:' || parsed.origin !== 'https://graph.microsoft.com' ||
          parsed.username || parsed.password || parsed.hash || !pathIsInboxDelta ||
          keys.length !== 1 || !['$skiptoken', '$deltatoken'].includes(keys[0]) ||
          typeof token !== 'string' || token.length < 1 || token.length > 4096) {
        throw new MicrosoftGraphOAuthError('outlook_cursor_invalid', { status: 503 });
      }
    }
  }
  if (!Array.isArray(value.pendingMessages) || value.pendingMessages.length > 100 ||
      value.pendingMessages.some((message) => !message || typeof message !== 'object' ||
        typeof message.id !== 'string' || message.id.length < 1 || message.id.length > 512 ||
        (message.senderAddress !== null && normalizeMailboxAddress(message.senderAddress) !== message.senderAddress) ||
        typeof message.removed !== 'boolean') ||
      !Number.isInteger(value.pendingOffset) || value.pendingOffset < 0 || value.pendingOffset > value.pendingMessages.length) {
    throw new MicrosoftGraphOAuthError('outlook_cursor_invalid', { status: 503 });
  }
  return value;
}

function tokenContext(cryptor, principal, connectorId, bundle) {
  validateBundle(bundle);
  return sealJson(cryptor, bundle, contextFor(principal, connectorId, TOKEN_PURPOSE));
}

function openBundle(cryptor, row) {
  const principal = { householdId: row.household_id, userId: row.owner_id };
  const bundle = openJson(cryptor, row.encrypted_token_bundle_json, contextFor(principal, row.connector_id, TOKEN_PURPOSE));
  return validateBundle(bundle);
}

function safeSummary(value) {
  if (typeof value !== 'string' || value.length > 120 || /@|:\/\//.test(value)) {
    throw new TypeError('Source label must not contain an email address or URL');
  }
  return value.trim();
}

function requireAccountHolder(db, principalInput) {
  const principal = resolvePrincipal(db, {
    userId: principalInput?.userId,
    householdId: principalInput?.householdId,
    sessionEpoch: principalInput?.sessionEpoch,
  });
  if (!['owner', 'member'].includes(principal.role)) throw new NotFoundError();
  return principal;
}

function connectorQuery(db, principal, connectorId) {
  const row = db.prepare("SELECT g.*, g.status AS credential_status, c.entity_ref AS connector_ref, c.status AS connector_status, c.provider, c.authorization_kind,\n" +
    "a.enabled, a.entity_ref AS account_ref, e.version AS connector_version, e.owner_id AS registry_owner,\n" +
    "e.share_scope AS connector_share_scope, ae.owner_id AS account_owner, ae.share_scope AS account_share_scope\n" +
    "FROM outlook_connector_credentials g JOIN source_connectors c ON c.connector_id = g.connector_id\n" +
    "JOIN source_accounts a ON a.source_account_id = g.source_account_id\n" +
    "JOIN entity_registry e ON e.entity_ref = c.entity_ref JOIN entity_registry ae ON ae.entity_ref = a.entity_ref\n" +
    "WHERE g.connector_id = ? AND g.household_id = ? AND g.owner_id = ? AND e.deleted_at IS NULL AND ae.deleted_at IS NULL")
    .get(connectorId, principal.householdId, principal.userId);
  if (!row || row.registry_owner !== principal.userId || row.account_owner !== principal.userId ||
      row.connector_share_scope !== 'private' || row.account_share_scope !== 'private' ||
      row.provider !== PROVIDER || row.authorization_kind !== 'owner_oauth') throw new NotFoundError();
  getScopedEntity(db, principal, row.connector_ref, { access: 'full' });
  getScopedEntity(db, principal, row.account_ref, { access: 'full' });
  requireEntityWrite(db, principal, row.connector_ref);
  requireEntityWrite(db, principal, row.account_ref);
  return row;
}

function activeConsent(db, principal, connectorRef) {
  return Boolean(db.prepare("SELECT 1 FROM consents WHERE household_id = ? AND user_id = ? AND resource_ref = ?\n" +
    "AND consent_type = 'source_connector' AND revoked_at IS NULL LIMIT 1")
    .get(principal.householdId, principal.userId, connectorRef));
}

function disclosure(db, principal, connectorId) {
  return db.prepare("SELECT disclosure_version, automatic_purchase_reviews, automatic_event_observations FROM outlook_disclosure_consents\n" +
    "WHERE household_id = ? AND owner_id = ? AND connector_id = ?\n" +
    "ORDER BY accepted_at DESC, disclosure_consent_id DESC LIMIT 1")
    .get(principal.householdId, principal.userId, connectorId) ?? null;
}

function assertAuthorized(db, principal, row, leaseId = null) {
  const current = connectorQuery(db, principal, row.connector_id);
  const d = disclosure(db, principal, row.connector_id);
  if (current.credential_status !== 'connected' || current.connector_status === 'revoked' ||
      current.connector_status === 'blocked' || current.enabled !== 1 ||
      (leaseId !== null && current.poll_lease_id !== leaseId) ||
      !activeConsent(db, principal, current.connector_ref) ||
      d?.disclosure_version !== MICROSOFT_GRAPH_DISCLOSURE_VERSION) {
    throw new MicrosoftGraphSourceError('authorization_revoked', { status: 404 });
  }
  return current;
}

function automaticPurchaseReviewsEnabled(db, principal, connectorId) {
  const d = disclosure(db, principal, connectorId);
  return d?.disclosure_version === MICROSOFT_GRAPH_DISCLOSURE_VERSION && d.automatic_purchase_reviews === 1;
}

function automaticEventObservationsEnabled(db, principal, connectorId) {
  const d = disclosure(db, principal, connectorId);
  return d?.disclosure_version === MICROSOFT_GRAPH_DISCLOSURE_VERSION && d.automatic_event_observations === 1;
}

function amazonAccountMapping(db, principal, sourceAccountId) {
  return db.prepare("SELECT mapping_ref AS mappingRef, amazon_account_label AS amazonAccountLabel, state, created_at AS createdAt\n" +
    "FROM outlook_amazon_account_mappings WHERE source_account_id = ? AND household_id = ? AND owner_id = ?\n" +
    "ORDER BY created_at DESC, mapping_ref DESC LIMIT 1")
    .get(sourceAccountId, principal.householdId, principal.userId) ?? null;
}

function discardPendingAuthorization(db, principal, connectorId, now) {
  const initial = connectorQuery(db, principal, connectorId);
  if (initial.credential_status !== 'pending') return false;
  return db.transaction(() => {
    const row = connectorQuery(db, principal, connectorId);
    if (row.credential_status !== 'pending') return false;
    if (row.connector_status !== 'revoked') {
      applyVersionedCommand(db, principal, {
        entityRef: row.connector_ref,
        expectedVersion: row.connector_version,
        clientActionId: 'outlook_pending_cancel_' + sha256(connectorId + ':' + now).slice(0, 28),
        actionType: 'source.connector_state_changed',
        eventType: 'source.coverage_changed',
        now,
        eventPayload: { source_ref: connectorId, status: 'revoked' },
      }, ({ db: tx }) => {
        tx.prepare("UPDATE source_connectors SET status = 'revoked', last_attempt_at = ?, updated_at = ? WHERE connector_id = ?")
          .run(now, now, connectorId);
        tx.prepare('UPDATE source_accounts SET enabled = 0, updated_at = ? WHERE source_account_id = ?')
          .run(now, row.source_account_id);
        tx.prepare("UPDATE consents SET revoked_at = ? WHERE household_id = ? AND user_id = ? AND resource_ref = ? AND consent_type = 'source_connector' AND revoked_at IS NULL")
          .run(now, principal.householdId, principal.userId, row.connector_ref);
        return { result: { connectorId, status: 'revoked' } };
      });
    }
    db.prepare("UPDATE outlook_connector_credentials SET status = 'revoked', encrypted_token_bundle_json = NULL,\n" +
      "token_version = token_version + 1, poll_lease_id = NULL, poll_lease_until = NULL, updated_at = ?\n" +
      "WHERE connector_id = ? AND household_id = ? AND owner_id = ? AND status = 'pending'")
      .run(now, connectorId, principal.householdId, principal.userId);
    return true;
  }).immediate();
}

function createAuthorizationUrl(config, state, challenge) {
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('redirect_uri', config.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('response_mode', 'query');
  url.searchParams.set('scope', 'openid profile email offline_access User.Read Mail.Read');
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('prompt', 'select_account');
  return url.toString();
}

function createRetryAt(now, retryCount, retryAfterMs = null) {
  const base = retryAfterMs ?? Math.min(3_600_000, 60_000 * (2 ** Math.max(0, retryCount - 1)));
  return new Date(Date.parse(now) + Math.max(60_000, Math.min(3_600_000, base))).toISOString();
}

function retryable(error) {
  return error && typeof error.code === 'string' && RETRYABLE_REVIEW_FAILURES.has(error.code);
}

export function createMicrosoftGraphOAuthService(db, {
  clientConfig = null,
  cryptor = null,
  artifactStore = null,
  scanArtifact = null,
  purchaseRepository = null,
  fetchImpl = globalThis.fetch,
  parseMessage = parseAuthorizedMicrosoftGraphMessageIsolated,
  graphClient = undefined,
  timeoutMs = 10_000,
  expectedOrigin = 'http://localhost:3000',
} = {}) {
  if (!db?.prepare) throw new TypeError('An initialized SQLite database is required');
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required');
  if (typeof parseMessage !== 'function') throw new TypeError('An isolated RFC822 parser is required');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60_000) throw new TypeError('Invalid OAuth request timeout');
  const config = validateConfig(clientConfig, expectedOrigin);
  const graph = graphClient ?? createMicrosoftGraphReadOnlyClient({ fetchImpl, timeoutMs });

  function requireConfigured() {
    if (!config) throw new MicrosoftGraphOAuthError('microsoft_oauth_not_configured', { status: 503 });
    assertCryptor(cryptor);
  }

  function readStateRequest(principal, row) {
    return openJson(cryptor, row.encrypted_request_json, contextFor(principal, row.state_id, REQUEST_PURPOSE));
  }

  function readTokenBundle(principal, row) {
    return openBundle(cryptor, { ...row, household_id: principal.householdId, owner_id: principal.userId });
  }

  function persistBundle(principal, row, leaseId, bundle, now) {
    const envelope = tokenContext(cryptor, principal, row.connector_id, bundle);
    const current = assertAuthorized(db, principal, row, leaseId);
    const result = db.prepare("UPDATE outlook_connector_credentials SET encrypted_token_bundle_json = ?, token_version = token_version + 1, updated_at = ?\n" +
      "WHERE connector_id = ? AND status = 'connected' AND token_version = ? AND poll_lease_id = ?")
      .run(envelope, now, row.connector_id, current.token_version, leaseId);
    if (result.changes !== 1) throw new MicrosoftGraphSourceError('outlook_poll_lease_lost', { status: 409 });
    row.token_version = current.token_version + 1;
    row.encrypted_token_bundle_json = envelope;
  }

  function setSourceHealth(principal, row, state, now, { leaseId = null } = {}) {
    if (!['consented', 'stale', 'degraded', 'revoked', 'blocked'].includes(state)) return false;
    try {
      const update = db.transaction(() => {
        const current = connectorQuery(db, principal, row.connector_id);
        const disclosureRecord = disclosure(db, principal, current.connector_id);
        const reauthorizationPending = state === 'stale' && current.credential_status === 'reauthorization_required';
        if ((!reauthorizationPending && current.credential_status !== 'connected') ||
            current.connector_status === 'revoked' || current.connector_status === 'blocked' || current.enabled !== 1 ||
            !activeConsent(db, principal, current.connector_ref) ||
            disclosureRecord?.disclosure_version !== MICROSOFT_GRAPH_DISCLOSURE_VERSION ||
            (leaseId !== null && !reauthorizationPending && current.poll_lease_id !== leaseId) ||
            current.connector_status === state) {
          return {
            authorized: current.credential_status === 'connected' || reauthorizationPending,
            changed: false,
          };
        }
        changeConnectorState(db, principal, current.connector_id, {
          expectedVersion: current.connector_version,
          clientActionId: 'outlook_' + sha256(current.connector_id + ':' + current.connector_version + ':' + state).slice(0, 32),
          state,
          now,
        });
        return { authorized: true, changed: true };
      });
      return update.immediate();
    } catch {
      // A best-effort health transition must not hide the original provider result.
      return { authorized: false, changed: false };
    }
  }

  async function refreshBundle(principal, row, leaseId, bundle, now) {
    let payload;
    try {
      payload = await exchangeToken(fetchImpl, config, {
        grant_type: 'refresh_token',
        refresh_token: bundle.refreshToken,
        scope: 'openid profile email offline_access User.Read Mail.Read',
      }, timeoutMs);
    } catch (error) {
      if (error instanceof MicrosoftGraphOAuthError && /invalid_grant|interaction_required/i.test(error.code)) {
        const current = assertAuthorized(db, principal, row, leaseId);
        db.prepare("UPDATE outlook_connector_credentials SET status = 'reauthorization_required', encrypted_token_bundle_json = NULL,\n" +
          "token_version = token_version + 1, poll_lease_id = NULL, poll_lease_until = NULL, updated_at = ? WHERE connector_id = ? AND poll_lease_id = ?")
          .run(now, row.connector_id, leaseId);
        setSourceHealth(principal, current, 'stale', now);
        throw new MicrosoftGraphOAuthError('microsoft_reauthorization_required', { status: 401 });
      }
      throw error;
    }
    const token = validateTokenReply(payload, { priorRefreshToken: bundle.refreshToken });
    bundle.accessToken = token.accessToken;
    bundle.refreshToken = token.refreshToken;
    bundle.accessTokenExpiresAt = new Date(Date.parse(now) + token.expiresIn * 1000).toISOString();
    persistBundle(principal, row, leaseId, bundle, now);
    return bundle;
  }

  function recordAutomaticReview(batchId, principal, state, detailCode, reviewRef, now, retryAfterMs = null) {
    const prior = db.prepare('SELECT retry_count FROM outlook_automatic_purchase_reviews WHERE import_batch_id = ? AND household_id = ? AND owner_id = ?')
      .get(batchId, principal.householdId, principal.userId);
    const previous = prior?.retry_count ?? 0;
    const shouldRetry = state === 'blocked' && RETRYABLE_REVIEW_FAILURES.has(detailCode) && previous < 6;
    const retryCount = shouldRetry ? previous + 1 : previous;
    const nextRetryAt = shouldRetry ? createRetryAt(now, retryCount, retryAfterMs) : null;
    db.prepare("INSERT INTO outlook_automatic_purchase_reviews\n" +
      "(import_batch_id, household_id, owner_id, state, detail_code, review_ref, updated_at, retry_count, next_retry_at)\n" +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)\n" +
      "ON CONFLICT(import_batch_id) DO UPDATE SET state = excluded.state, detail_code = excluded.detail_code,\n" +
      "review_ref = excluded.review_ref, updated_at = excluded.updated_at, retry_count = excluded.retry_count,\n" +
      "next_retry_at = excluded.next_retry_at\n" +
      "WHERE outlook_automatic_purchase_reviews.household_id = excluded.household_id AND outlook_automatic_purchase_reviews.owner_id = excluded.owner_id")
      .run(batchId, principal.householdId, principal.userId, state, detailCode, reviewRef, now, retryCount, nextRetryAt);
  }

  function recordAutomaticEventObservation(batchId, principal, candidateKind, state, detailCode, sourceArtifactId, now) {
    db.prepare("INSERT INTO outlook_automatic_event_observations\n" +
      "(import_batch_id, household_id, owner_id, candidate_kind, state, detail_code, source_artifact_id, updated_at)\n" +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?)\n" +
      "ON CONFLICT(import_batch_id) DO UPDATE SET state = excluded.state, detail_code = excluded.detail_code,\n" +
      "source_artifact_id = excluded.source_artifact_id, updated_at = excluded.updated_at\n" +
      "WHERE outlook_automatic_event_observations.household_id = excluded.household_id\n" +
      "AND outlook_automatic_event_observations.owner_id = excluded.owner_id")
      .run(batchId, principal.householdId, principal.userId, candidateKind, state, detailCode, sourceArtifactId, now);
  }

  async function automaticallyCaptureEventObservation(principal, row, leaseId, batchId, preview, bytes, now) {
    const observation = preview?.observations?.[0];
    const candidate = observation?.amazonEventCandidate ?? observation?.returnReceiptCandidate;
    if (!candidate || !automaticEventObservationsEnabled(db, principal, row.connector_id)) return null;
    const candidateKind = candidate.kind;
    const existing = db.prepare("SELECT state, detail_code, source_artifact_id FROM outlook_automatic_event_observations\n" +
      "WHERE import_batch_id = ? AND household_id = ? AND owner_id = ?")
      .get(batchId, principal.householdId, principal.userId);
    if (existing) return existing;
    assertAuthorized(db, principal, row, leaseId);
    if (!automaticEventObservationsEnabled(db, principal, row.connector_id)) return null;
    if (!['amazon_message_event_candidate', 'carrier_return_receipt_candidate'].includes(candidateKind) ||
        candidate.sourceTrust !== 'unverified' || candidate.coverageStatus !== 'unknown' || candidate.canonicalEffects?.value !== false) {
      recordAutomaticEventObservation(batchId, principal, 'amazon_message_event_candidate', 'blocked', 'candidate_safety_check_failed', null, now);
      return { state: 'blocked', detail_code: 'candidate_safety_check_failed' };
    }
    if (!artifactStore || typeof artifactStore.store !== 'function' || typeof artifactStore.scan !== 'function' || typeof scanArtifact !== 'function') {
      recordAutomaticEventObservation(batchId, principal, candidateKind, 'blocked', 'local_processing_unavailable', null, now);
      return { state: 'blocked', detail_code: 'local_processing_unavailable' };
    }
    const retention = await inspectEmailArtifactRetention(bytes);
    if (!retention.retainable) {
      recordAutomaticEventObservation(batchId, principal, candidateKind, 'blocked', retention.detailCode, null, now);
      return { state: 'blocked', detail_code: retention.detailCode };
    }
    const message = db.prepare('SELECT source_message_id FROM outlook_message_imports WHERE import_batch_id = ? AND source_account_id = ? AND household_id = ? AND owner_id = ?')
      .get(batchId, row.source_account_id, principal.householdId, principal.userId);
    if (!message) {
      recordAutomaticEventObservation(batchId, principal, candidateKind, 'blocked', 'source_message_unavailable', null, now);
      return { state: 'blocked', detail_code: 'source_message_unavailable' };
    }
    try {
      const opaqueMessageId = 'outlook_' + sha256(message.source_message_id).slice(0, 32);
      const stored = await artifactStore.store(principal, {
        bytes,
        idempotencyKey: 'outlook_eml_' + sha256(row.source_account_id + ':' + message.source_message_id).slice(0, 40),
        sourceAccountId: row.source_account_id,
        importBatchId: batchId,
        sourceMessageId: opaqueMessageId,
        sniffedMimeType: 'message/rfc822',
        declaredMimeType: 'message/rfc822',
        receivedAt: now,
        capturedAt: now,
        originRef: 'outlook-message-' + sha256(message.source_message_id).slice(0, 32),
        now,
      });
      let scan = { status: stored.status === 'clean' ? 'clean' : stored.status, detailCode: 'scan_required' };
      if (stored.status !== 'clean') scan = await artifactStore.scan(principal, stored.artifactId, scanArtifact);
      assertAuthorized(db, principal, row, leaseId);
      if (!automaticEventObservationsEnabled(db, principal, row.connector_id)) {
        recordAutomaticEventObservation(batchId, principal, candidateKind, 'paused', 'owner_automation_consent_changed', null, now);
        return { state: 'paused', detail_code: 'owner_automation_consent_changed' };
      }
      if (scan.status !== 'clean' || !stored.artifactId) {
        const detailCode = typeof scan.detailCode === 'string' && SAFE_CODE.test(scan.detailCode) ? scan.detailCode : 'local_source_scan_blocked';
        recordAutomaticEventObservation(batchId, principal, candidateKind, 'blocked', detailCode, null, now);
        return { state: 'blocked', detail_code: detailCode };
      }
      recordAutomaticEventObservation(batchId, principal, candidateKind, 'captured_unverified', null, stored.artifactId, now);
      return { state: 'captured_unverified', source_artifact_id: stored.artifactId };
    } catch (error) {
      const detailCode = typeof error?.code === 'string' && SAFE_CODE.test(error.code) ? error.code : 'automatic_event_capture_failed';
      recordAutomaticEventObservation(batchId, principal, candidateKind, 'blocked', detailCode, null, now);
      return { state: 'blocked', detail_code: detailCode };
    }
  }

  async function correlateOutlookEvents(principal, row, leaseId, now) {
    if (!automaticEventObservationsEnabled(db, principal, row.connector_id) ||
        typeof purchaseRepository?.matchMicrosoftGraphEventToOrder !== 'function') return 0;
    assertAuthorized(db, principal, row, leaseId);
    const pending = db.prepare("SELECT e.import_batch_id, m.encrypted_preview_json FROM outlook_automatic_event_observations e\n" +
      "JOIN outlook_message_imports m ON m.import_batch_id = e.import_batch_id\n" +
      "WHERE e.household_id = ? AND e.owner_id = ? AND e.state = 'captured_unverified'\n" +
      "AND e.correlation_state IN ('not_checked', 'unmatched', 'ambiguous') AND m.source_account_id = ? AND m.state = 'preview'\n" +
      "ORDER BY e.updated_at, e.import_batch_id LIMIT 20")
      .all(principal.householdId, principal.userId, row.source_account_id);
    let reviewed = 0;
    for (const item of pending) {
      assertAuthorized(db, principal, row, leaseId);
      if (!automaticEventObservationsEnabled(db, principal, row.connector_id)) break;
      const preview = openJson(cryptor, item.encrypted_preview_json, contextFor(principal, item.import_batch_id, PREVIEW_PURPOSE));
      const candidate = preview?.observations?.[0]?.amazonEventCandidate ?? preview?.observations?.[0]?.returnReceiptCandidate;
      const orderReference = candidate?.orderReference?.status === 'unverified' ? candidate.orderReference.value : null;
      const outcome = typeof orderReference === 'string'
        ? await purchaseRepository.matchMicrosoftGraphEventToOrder(principal, { sourceAccountId: row.source_account_id, orderReference })
        : { state: 'missing_reference', matchedOrderRef: null };
      assertAuthorized(db, principal, row, leaseId);
      if (!automaticEventObservationsEnabled(db, principal, row.connector_id)) break;
      const update = db.prepare("UPDATE outlook_automatic_event_observations SET correlation_state = ?, matched_order_ref = ?, updated_at = ?\n" +
        "WHERE import_batch_id = ? AND household_id = ? AND owner_id = ? AND state = 'captured_unverified'\n" +
        "AND correlation_state IN ('not_checked', 'unmatched', 'ambiguous')")
        .run(outcome.state, outcome.matchedOrderRef ?? null, now, item.import_batch_id, principal.householdId, principal.userId);
      if (update.changes === 1) reviewed += 1;
    }
    if (typeof purchaseRepository?.matchMicrosoftGraphReceiptToReturnPackage !== 'function') return reviewed;
    const receipts = db.prepare("SELECT e.import_batch_id FROM outlook_automatic_event_observations e\n" +
      "JOIN outlook_message_imports m ON m.import_batch_id = e.import_batch_id\n" +
      "WHERE e.household_id = ? AND e.owner_id = ? AND e.candidate_kind = 'carrier_return_receipt_candidate'\n" +
      "AND e.state = 'captured_unverified' AND e.return_package_correlation_state IN\n" +
      "('not_checked', 'missing_order', 'no_package', 'tracking_unknown', 'ambiguous', 'tracking_mismatch')\n" +
      "AND m.source_account_id = ? AND m.state = 'preview' ORDER BY e.updated_at, e.import_batch_id LIMIT 20")
      .all(principal.householdId, principal.userId, row.source_account_id);
    for (const item of receipts) {
      assertAuthorized(db, principal, row, leaseId);
      if (!automaticEventObservationsEnabled(db, principal, row.connector_id)) break;
      const outcome = await purchaseRepository.matchMicrosoftGraphReceiptToReturnPackage(principal, { importBatchId: item.import_batch_id, now });
      assertAuthorized(db, principal, row, leaseId);
      if (!automaticEventObservationsEnabled(db, principal, row.connector_id)) break;
      const update = db.prepare("UPDATE outlook_automatic_event_observations SET return_package_correlation_state = ?, matched_return_package_ref = ?, updated_at = ?\n" +
        "WHERE import_batch_id = ? AND household_id = ? AND owner_id = ? AND state = 'captured_unverified'\n" +
        "AND return_package_correlation_state IN ('not_checked', 'missing_order', 'no_package', 'tracking_unknown', 'ambiguous', 'tracking_mismatch')")
        .run(outcome.state, outcome.packageRef ?? null, now, item.import_batch_id, principal.householdId, principal.userId);
      if (update.changes === 1) reviewed += 1;
    }
    return reviewed;
  }

  async function createAutomaticPurchaseReview(principal, row, leaseId, batchId, preview, bytes, contentHash, now) {
    const candidate = preview?.observations?.[0]?.amazonOrderCandidate;
    if (!candidate || !automaticPurchaseReviewsEnabled(db, principal, row.connector_id)) return null;
    assertAuthorized(db, principal, row, leaseId);
    if (!automaticPurchaseReviewsEnabled(db, principal, row.connector_id)) return null;
    if (!artifactStore || typeof artifactStore.store !== 'function' || typeof artifactStore.scan !== 'function' ||
        typeof scanArtifact !== 'function' || typeof purchaseRepository?.createImportReview !== 'function') {
      recordAutomaticReview(batchId, principal, 'blocked', 'local_processing_unavailable', null, now);
      return { state: 'blocked', detailCode: 'local_processing_unavailable' };
    }
    const retention = await inspectEmailArtifactRetention(bytes);
    if (!retention.retainable) {
      recordAutomaticReview(batchId, principal, 'blocked', retention.detailCode, null, now);
      return { state: 'blocked', detailCode: retention.detailCode };
    }
    const importedMessage = db.prepare('SELECT source_message_id FROM outlook_message_imports WHERE import_batch_id = ? AND source_account_id = ? AND household_id = ? AND owner_id = ?')
      .get(batchId, row.source_account_id, principal.householdId, principal.userId);
    if (!importedMessage) {
      recordAutomaticReview(batchId, principal, 'blocked', 'source_message_unavailable', null, now);
      return { state: 'blocked', detailCode: 'source_message_unavailable' };
    }
    const opaqueMessageRef = 'outlook_' + sha256(importedMessage.source_message_id).slice(0, 32);
    let stored;
    try {
      stored = await artifactStore.store(principal, {
        bytes,
        idempotencyKey: 'outlook_eml_' + sha256(row.source_account_id + ':' + importedMessage.source_message_id).slice(0, 40),
        sourceAccountId: row.source_account_id,
        importBatchId: batchId,
        sourceMessageId: opaqueMessageRef,
        sniffedMimeType: 'message/rfc822',
        declaredMimeType: 'message/rfc822',
        receivedAt: now,
        capturedAt: now,
        originRef: 'outlook-message-' + sha256(importedMessage.source_message_id).slice(0, 32),
        now,
      });
      let scan = { status: stored.status === 'clean' ? 'clean' : stored.status, detailCode: 'scan_required' };
      if (stored.status !== 'clean') scan = await artifactStore.scan(principal, stored.artifactId, scanArtifact);
      assertAuthorized(db, principal, row, leaseId);
      if (!automaticPurchaseReviewsEnabled(db, principal, row.connector_id)) {
        recordAutomaticReview(batchId, principal, 'paused', 'owner_automation_consent_changed', null, now);
        return { state: 'paused', detailCode: 'owner_automation_consent_changed' };
      }
      if (scan.status !== 'clean' || !stored.artifactId) {
        const detailCode = typeof scan.detailCode === 'string' && SAFE_CODE.test(scan.detailCode) ? scan.detailCode : 'local_source_scan_blocked';
        recordAutomaticReview(batchId, principal, 'blocked', detailCode, null, now, scan.retryAfterMs ?? null);
        return { state: 'blocked', detailCode };
      }
      const normalized = normalizeAmazonGmailCandidate(preview, {
        sourceId: row.source_account_id,
        evidenceId: stored.artifactId,
        contentSha256: contentHash,
        capturedAt: now,
      });
      const assertSourceAuthorization = () => {
        assertAuthorized(db, principal, row, leaseId);
        if (!automaticPurchaseReviewsEnabled(db, principal, row.connector_id)) {
          throw new MicrosoftGraphSourceError('owner_automation_consent_changed', { status: 403 });
        }
      };
      const review = await purchaseRepository.createImportReview(principal, {
        importBatchId: batchId,
        sourceArtifactId: stored.artifactId,
        normalizedObservations: normalized.normalizedObservations,
        orders: normalized.orders,
        now,
      }, { assertSourceAuthorization });
      recordAutomaticReview(batchId, principal, 'created_pending_review', null, review.reviewRef, now);
      return { state: 'created_pending_review', reviewRef: review.reviewRef, duplicate: review.duplicate };
    } catch (error) {
      const detailCode = typeof error?.code === 'string' && SAFE_CODE.test(error.code) ? error.code : 'automatic_import_failed';
      recordAutomaticReview(batchId, principal, 'blocked', detailCode, null, now, error?.retryAfterMs ?? null);
      return { state: 'blocked', detailCode };
    }
  }

  function persistMessage(principal, row, message, rawBytes, parsed, parseError, now) {
    const contentHash = sha256(rawBytes);
    const existing = db.prepare('SELECT import_batch_id, content_sha256 FROM outlook_message_imports WHERE source_account_id = ? AND source_message_id = ?')
      .get(row.source_account_id, message.id);
    if (existing) return { duplicate: true, importBatchId: existing.import_batch_id, contentHash: existing.content_sha256 };
    const idempotencyKey = 'outlook_' + sha256(row.source_account_id + ':' + message.id).slice(0, 40);
    const batch = db.transaction(() => {
      const created = createImportBatch(db, principal, {
        sourceAccountId: row.source_account_id,
        idempotencyKey,
        contentSha256: contentHash,
        inputMime: 'message/rfc822',
        inputSizeBytes: rawBytes.byteLength,
        parserId: 'rfc822_email',
        parserVersion: '0.1.0',
        now,
      });
      if (created.duplicate) {
        const prior = db.prepare('SELECT import_batch_id FROM outlook_message_imports WHERE import_batch_id = ?').get(created.importBatchId);
        if (prior) return { ...created, alreadyMapped: true };
      }
      const encryptedPreview = parsed
        ? sealJson(cryptor, parsed, contextFor(principal, created.importBatchId, PREVIEW_PURPOSE))
        : null;
      db.prepare("INSERT INTO outlook_message_imports\n" +
        "(import_batch_id, source_account_id, household_id, owner_id, source_message_id, content_sha256,\n" +
        "state, encrypted_preview_json, parser_error_code, provider_received_at, created_at)\n" +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(created.importBatchId, row.source_account_id, principal.householdId, principal.userId, message.id,
          contentHash, parsed ? 'preview' : 'failed', encryptedPreview, parsed ? null : parseError,
          normalizeInstant(message.receivedDateTime), now);
      return created;
    }).immediate();
    return { ...batch, contentHash, duplicate: batch.alreadyMapped === true };
  }

  function persistFailedMessage(principal, row, message, errorCode, now) {
    const contentHash = sha256('unavailable:' + row.source_account_id + ':' + message.id + ':' + errorCode);
    const idempotencyKey = 'outlook_' + sha256(row.source_account_id + ':' + message.id).slice(0, 40);
    return db.transaction(() => {
      const created = createImportBatch(db, principal, {
        sourceAccountId: row.source_account_id,
        idempotencyKey,
        contentSha256: contentHash,
        inputMime: 'message/rfc822',
        inputSizeBytes: 0,
        parserId: 'rfc822_email',
        parserVersion: '0.1.0',
        now,
      });
      if (created.duplicate && db.prepare('SELECT 1 FROM outlook_message_imports WHERE import_batch_id = ?').get(created.importBatchId)) {
        return { duplicate: true, importBatchId: created.importBatchId };
      }
      db.prepare("INSERT INTO outlook_message_imports\n" +
        "(import_batch_id, source_account_id, household_id, owner_id, source_message_id, content_sha256,\n" +
        "state, encrypted_preview_json, parser_error_code, provider_received_at, created_at)\n" +
        "VALUES (?, ?, ?, ?, ?, ?, 'failed', NULL, ?, ?, ?)")
        .run(created.importBatchId, row.source_account_id, principal.householdId, principal.userId,
          message.id, contentHash, errorCode, normalizeInstant(message.receivedDateTime), now);
      return { duplicate: false, importBatchId: created.importBatchId };
    }).immediate();
  }

  async function processMessage(principal, row, leaseId, bundle, message, now, remainingBytes = MAX_POLL_BYTES) {
    assertAuthorized(db, principal, row, leaseId);
    if (message.removed || !senderMatches(message.senderAddress, bundle.senderRules)) return { state: 'filtered' };
    let raw;
    try { raw = await graph.getRawMessage(bundle.accessToken, message.id); }
    catch (error) {
      if (error instanceof MicrosoftGraphMailError && error.code === 'source_message_missing') {
        const saved = persistFailedMessage(principal, row, message, 'source_message_missing', now);
        return { state: saved.duplicate ? 'duplicate' : 'failed', importBatchId: saved.importBatchId };
      }
      if (error instanceof MicrosoftGraphMailError && error.code === 'response_too_large') {
        const saved = persistFailedMessage(principal, row, message, 'message_exceeds_poll_limit', now);
        return { state: saved.duplicate ? 'duplicate' : 'failed', importBatchId: saved.importBatchId };
      }
      throw error;
    }
    try {
      if (raw.sizeBytes > remainingBytes) return { state: 'poll_byte_limit', sizeBytes: raw.sizeBytes };
      let preview = null;
      let parseError = null;
      try {
        preview = await parseMessage({
          bytes: raw.bytes,
          source: {
            sourceId: row.source_account_id,
            evidenceId: 'outlook-message-' + sha256(message.id).slice(0, 32),
            capturedAt: now,
          },
        }, { authorizedSource: 'owner-authorized-microsoft-graph-readonly' });
      } catch (error) {
        parseError = typeof error?.code === 'string' && SAFE_CODE.test(error.code) ? error.code : 'email_preview_failed';
      }
      assertAuthorized(db, principal, row, leaseId);
      const imported = persistMessage(principal, row, message, raw.bytes, preview, parseError, now);
      if (imported.duplicate) {
        if (sha256(raw.bytes) !== imported.contentHash) {
          recordAutomaticReview(imported.importBatchId, principal, 'blocked', 'source_message_changed', null, now);
          return { state: 'changed', importBatchId: imported.importBatchId, sizeBytes: raw.sizeBytes };
        }
        const retry = db.prepare("SELECT state, next_retry_at FROM outlook_automatic_purchase_reviews\n" +
          "WHERE import_batch_id = ? AND household_id = ? AND owner_id = ?")
          .get(imported.importBatchId, principal.householdId, principal.userId);
        if (retry?.state === 'blocked' && retry.next_retry_at !== null && retry.next_retry_at <= now &&
            preview && automaticPurchaseReviewsEnabled(db, principal, row.connector_id)) {
          await createAutomaticPurchaseReview(principal, row, leaseId, imported.importBatchId, preview, raw.bytes, imported.contentHash, now);
          return { state: 'review_retried', importBatchId: imported.importBatchId, sizeBytes: raw.sizeBytes };
        }
        return { state: 'duplicate', importBatchId: imported.importBatchId, sizeBytes: raw.sizeBytes };
      }
      if (preview) {
        await createAutomaticPurchaseReview(principal, row, leaseId, imported.importBatchId, preview, raw.bytes, imported.contentHash, now);
        await automaticallyCaptureEventObservation(principal, row, leaseId, imported.importBatchId, preview, raw.bytes, now);
        await correlateOutlookEvents(principal, row, leaseId, now);
      }
      return { state: preview ? 'imported' : 'failed', importBatchId: imported.importBatchId, sizeBytes: raw.sizeBytes };
    } finally {
      raw.bytes.fill(0);
    }
  }

  async function retryDueAutomaticReviews(principal, row, leaseId, bundle, now, maxBytes, counts) {
    if (!automaticPurchaseReviewsEnabled(db, principal, row.connector_id) ||
        !artifactStore || typeof artifactStore.store !== 'function' || typeof artifactStore.scan !== 'function' ||
        typeof scanArtifact !== 'function' || typeof purchaseRepository?.createImportReview !== 'function') return;
    const due = db.prepare("SELECT r.import_batch_id, m.source_message_id, m.content_sha256, m.encrypted_preview_json\n" +
      "FROM outlook_automatic_purchase_reviews r JOIN outlook_message_imports m ON m.import_batch_id = r.import_batch_id\n" +
      "JOIN import_batches b ON b.import_batch_id = m.import_batch_id JOIN entity_registry e ON e.entity_ref = b.entity_ref\n" +
      "WHERE r.household_id = ? AND r.owner_id = ? AND r.state = 'blocked' AND r.next_retry_at <= ?\n" +
      "AND r.retry_count BETWEEN 1 AND 6 AND m.source_account_id = ? AND m.state = 'preview'\n" +
      "AND e.household_id = ? AND e.owner_id = ? AND e.share_scope = 'private' AND e.deleted_at IS NULL\n" +
      "ORDER BY r.next_retry_at, r.import_batch_id LIMIT 2")
      .all(principal.householdId, principal.userId, now, row.source_account_id, principal.householdId, principal.userId);
    for (const item of due) {
      if (counts.bytes >= maxBytes) break;
      assertAuthorized(db, principal, row, leaseId);
      if (!automaticPurchaseReviewsEnabled(db, principal, row.connector_id)) return;
      const preview = openJson(cryptor, item.encrypted_preview_json,
        contextFor(principal, item.import_batch_id, PREVIEW_PURPOSE));
      let raw;
      try {
        raw = await graph.getRawMessage(bundle.accessToken, item.source_message_id);
        if (raw.sizeBytes > maxBytes - counts.bytes) break;
        if (sha256(raw.bytes) !== item.content_sha256) {
          recordAutomaticReview(item.import_batch_id, principal, 'blocked', 'source_message_changed', null, now);
          continue;
        }
        await createAutomaticPurchaseReview(principal, row, leaseId, item.import_batch_id, preview, raw.bytes, item.content_sha256, now);
        counts.reviewsRetried += 1;
        counts.bytes += raw.sizeBytes;
      } catch (error) {
        const detailCode = typeof error?.code === 'string' && SAFE_CODE.test(error.code) ? error.code : 'automatic_import_failed';
        recordAutomaticReview(item.import_batch_id, principal, 'blocked', detailCode, null, now, error?.retryAfterMs ?? null);
      } finally {
        raw?.bytes?.fill(0);
      }
    }
  }

  function advanceBundle(principal, row, leaseId, bundle, now) {
    bundle.pendingOffset += 1;
    if (bundle.pendingOffset >= bundle.pendingMessages.length) {
      bundle.deltaUrl = bundle.pendingNextPageUrl ?? bundle.pendingDeltaUrl ?? bundle.deltaUrl;
      bundle.pendingMessages = [];
      bundle.pendingOffset = 0;
      bundle.pendingNextPageUrl = null;
      bundle.pendingDeltaUrl = null;
    }
    persistBundle(principal, row, leaseId, bundle, now);
  }

  function releaseLease(row, leaseId, now, successfulRead) {
    db.prepare("UPDATE outlook_connector_credentials SET poll_lease_id = NULL, poll_lease_until = NULL,\n" +
      "last_poll_at = ?, last_successful_read_at = CASE WHEN ? = 1 THEN ? ELSE last_successful_read_at END, updated_at = ?\n" +
      "WHERE connector_id = ? AND poll_lease_id = ?")
      .run(now, successfulRead ? 1 : 0, now, now, row.connector_id, leaseId);
    // A successful Inbox request does not establish account-wide coverage or
    // satisfy the platform's evidence-backed sync contract. Keep read freshness
    // on the private connector record and leave source last_success_at untouched.
    db.prepare('UPDATE source_connectors SET last_attempt_at = ?, updated_at = ? WHERE connector_id = ?')
      .run(now, now, row.connector_id);
  }

  return Object.freeze({
    isConfigured() { return config !== null; },

    listStatuses(principalInput) {
      const principal = requireAccountHolder(db, principalInput);
      return db.prepare("SELECT connector_id FROM outlook_connector_credentials WHERE household_id = ? AND owner_id = ?\n" +
        "ORDER BY created_at DESC, connector_id")
        .all(principal.householdId, principal.userId)
        .map(({ connector_id: connectorId }) => this.getStatus(principal, connectorId));
    },

    getStatus(principalInput, connectorId) {
      const principal = requireAccountHolder(db, principalInput);
      const row = connectorQuery(db, principal, connectorId);
      const d = disclosure(db, principal, connectorId);
      let ruleCount = null;
      if (row.credential_status === 'connected' && row.encrypted_token_bundle_json) ruleCount = readTokenBundle(principal, row).senderRules.length;
      return Object.freeze({
        connectorId: row.connector_id,
        sourceAccountId: row.source_account_id,
        status: row.credential_status,
        lastPollAt: row.last_poll_at,
        lastAttemptAt: row.last_attempt_at,
        lastSuccessfulReadAt: row.last_successful_read_at,
        coverage: 'unknown',
        providerRevocationStatus: row.provider_revocation_status,
        disclosureVersion: d?.disclosure_version ?? null,
        automaticPurchaseReviews: d?.disclosure_version === MICROSOFT_GRAPH_DISCLOSURE_VERSION && d.automatic_purchase_reviews === 1,
        automaticEventObservations: d?.disclosure_version === MICROSOFT_GRAPH_DISCLOSURE_VERSION && d.automatic_event_observations === 1,
        amazonAccountMapping: amazonAccountMapping(db, principal, row.source_account_id),
        recentEventObservations: db.prepare("SELECT e.import_batch_id AS importBatchId, e.candidate_kind AS candidateKind, e.state,\n" +
          "e.detail_code AS detailCode, e.correlation_state AS correlationState,\n" +
          "e.return_package_correlation_state AS returnPackageCorrelationState, e.source_trust AS sourceTrust,\n" +
          "e.coverage_status AS coverage, e.canonical_effects AS canonicalEffects, e.updated_at AS updatedAt\n" +
          "FROM outlook_automatic_event_observations e JOIN outlook_message_imports m ON m.import_batch_id = e.import_batch_id\n" +
          "WHERE e.household_id = ? AND e.owner_id = ? AND m.source_account_id = ?\n" +
          "ORDER BY e.updated_at DESC, e.import_batch_id DESC LIMIT 5")
          .all(principal.householdId, principal.userId, row.source_account_id),
        senderRuleCount: ruleCount,
        sourceLabel: 'Outlook Inbox',
      });
    },

    setAmazonAccountMapping(principalInput, connectorId, { confirmed = false, accountLabel, now = new Date().toISOString() } = {}) {
      const principal = requireAccountHolder(db, principalInput);
      if (confirmed !== true) throw new MicrosoftGraphOAuthError('outlook_owner_confirmation_required', { status: 403 });
      const label = normalizeAmazonAccountLabel(accountLabel);
      const at = normalizeNow(now);
      return db.transaction(() => {
        const row = connectorQuery(db, principal, connectorId);
        if (row.credential_status !== 'connected' || row.connector_status === 'revoked' || row.connector_status === 'blocked' ||
            row.enabled !== 1 || !activeConsent(db, principal, row.connector_ref) ||
            !automaticEventObservationsEnabled(db, principal, connectorId)) {
          throw new MicrosoftGraphOAuthError('outlook_event_observation_consent_required', { status: 409 });
        }
        if (row.poll_lease_until && row.poll_lease_until > at) throw new MicrosoftGraphOAuthError('outlook_source_busy', { status: 409 });
        const current = amazonAccountMapping(db, principal, row.source_account_id);
        if (current?.state === 'active' && current.amazonAccountLabel.toLowerCase() === label.toLowerCase()) {
          return { connectorId, mappingRef: current.mappingRef, amazonAccountLabel: current.amazonAccountLabel, unchanged: true };
        }
        if (current?.state === 'active') {
          db.prepare("UPDATE outlook_amazon_account_mappings SET state = 'revoked', revoked_at = ?\n" +
            "WHERE mapping_ref = ? AND household_id = ? AND owner_id = ? AND state = 'active'")
            .run(at, current.mappingRef, principal.householdId, principal.userId);
        }
        const mappingRef = randomUUID();
        registerEntity(db, principal, { entityRef: mappingRef, moduleId: 'purchases', entityType: 'outlook_amazon_account_mapping', now: at });
        db.prepare("INSERT INTO outlook_amazon_account_mappings\n" +
          "(mapping_ref, connector_id, source_account_id, household_id, owner_id, amazon_account_label, state, created_at, revoked_at)\n" +
          "VALUES (?, ?, ?, ?, ?, ?, 'active', ?, NULL)")
          .run(mappingRef, connectorId, row.source_account_id, principal.householdId, principal.userId, label, at);
        return { connectorId, mappingRef, amazonAccountLabel: label, unchanged: false };
      }).immediate();
    },

    revokeAmazonAccountMapping(principalInput, connectorId, { confirmed = false, now = new Date().toISOString() } = {}) {
      const principal = requireAccountHolder(db, principalInput);
      if (confirmed !== true) throw new MicrosoftGraphOAuthError('outlook_owner_confirmation_required', { status: 403 });
      const at = normalizeNow(now);
      return db.transaction(() => {
        const row = connectorQuery(db, principal, connectorId);
        const current = amazonAccountMapping(db, principal, row.source_account_id);
        if (!current || current.state !== 'active') return { connectorId, revoked: false };
        db.prepare("UPDATE outlook_amazon_account_mappings SET state = 'revoked', revoked_at = ?\n" +
          "WHERE mapping_ref = ? AND household_id = ? AND owner_id = ? AND state = 'active'")
          .run(at, current.mappingRef, principal.householdId, principal.userId);
        return { connectorId, revoked: true, mappingRef: current.mappingRef };
      }).immediate();
    },

    startConnect(principalInput, {
      confirmed = false,
      disclosureVersion,
      senderRules,
      automaticPurchaseReviews = false,
      automaticEventObservations = false,
      now = new Date().toISOString(),
    } = {}) {
      requireConfigured();
      const principal = requireAccountHolder(db, principalInput);
      if (confirmed !== true) throw new MicrosoftGraphOAuthError('outlook_owner_confirmation_required', { status: 403 });
      if (disclosureVersion !== MICROSOFT_GRAPH_DISCLOSURE_VERSION) throw new MicrosoftGraphOAuthError('outlook_disclosure_required', { status: 403 });
      if (typeof automaticPurchaseReviews !== 'boolean') throw new TypeError('Automatic purchase review consent must be explicit');
      if (typeof automaticEventObservations !== 'boolean') throw new TypeError('Automatic event observation consent must be explicit');
      const rules = validateSenderRules(senderRules);
      const at = normalizeNow(now);
      const expiresAt = new Date(Date.parse(at) + STATE_TTL_MS).toISOString();
      const stateId = randomUUID();
      const state = randomBytes(32).toString('base64url');
      const verifier = randomBytes(32).toString('base64url');
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      const connector = db.transaction(() => {
        const pending = db.prepare("SELECT connector_id FROM outlook_connector_credentials WHERE household_id = ? AND owner_id = ? AND status = 'pending' LIMIT 1")
          .get(principal.householdId, principal.userId);
        if (pending) throw new MicrosoftGraphOAuthError('outlook_connection_pending', { status: 409 });
        const registered = registerConnector(db, principal, {
          provider: PROVIDER,
          displayName: 'Outlook Inbox',
          authorizationKind: 'owner_oauth',
          capabilities: ['email.inbox_delta', 'email.message_mime', 'purchase.amazon_order_candidate'],
          permittedUseRef: 'microsoft-graph-mail-read',
          costMinor: 0,
          confirmed: true,
          now: at,
        });
        const source = createSourceAccount(db, principal, {
          connectorId: registered.connectorId,
          sourceIdentity: 'src_' + randomUUID().replaceAll('-', ''),
          displayHint: safeSummary('Outlook Inbox'),
          now: at,
        });
        db.prepare("INSERT INTO outlook_connector_credentials (connector_id, source_account_id, household_id, owner_id,\n" +
          "status, created_at, updated_at) VALUES (?, ?, ?, ?, 'pending', ?, ?)")
          .run(registered.connectorId, source.sourceAccountId, principal.householdId, principal.userId, at, at);
        const encryptedRequest = sealJson(cryptor, {
          codeVerifier: verifier,
          senderRules: rules,
          automaticPurchaseReviews,
          automaticEventObservations,
        }, contextFor(principal, stateId, REQUEST_PURPOSE));
        db.prepare("INSERT INTO outlook_oauth_states (state_id, state_sha256, connector_id, household_id, owner_id,\n" +
          "encrypted_request_json, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
          .run(stateId, sha256(state), registered.connectorId, principal.householdId, principal.userId, encryptedRequest, at, expiresAt);
        db.prepare("INSERT INTO outlook_disclosure_consents\n" +
          "(disclosure_consent_id, connector_id, household_id, owner_id, disclosure_version, automatic_purchase_reviews, automatic_event_observations, accepted_at)\n" +
          "VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
          .run(randomUUID(), registered.connectorId, principal.householdId, principal.userId, MICROSOFT_GRAPH_DISCLOSURE_VERSION,
            automaticPurchaseReviews ? 1 : 0, automaticEventObservations ? 1 : 0, at);
        return { connectorId: registered.connectorId, sourceAccountId: source.sourceAccountId };
      }).immediate();
      return Object.freeze({
        ...connector,
        authorizationUrl: createAuthorizationUrl(config, state, challenge),
        csrfCookieValue: state,
        csrfCookieMaxAgeSeconds: STATE_TTL_MS / 1000,
        requestedScopes: Object.freeze(['Mail.Read', 'User.Read']),
        expiresAt,
        coverage: 'unknown',
      });
    },

    async handleCallback(principalInput, { state, stateCookieValue, code, error, now = new Date().toISOString() } = {}) {
      requireConfigured();
      const principal = requireAccountHolder(db, principalInput);
      const at = normalizeNow(now);
      if (!constantTimeEqual(state, stateCookieValue) || typeof state !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(state)) {
        throw new MicrosoftGraphOAuthError('outlook_oauth_state_invalid', { status: 403 });
      }
      const stateHash = sha256(state);
      const stateRow = db.prepare("SELECT * FROM outlook_oauth_states WHERE state_sha256 = ? AND household_id = ? AND owner_id = ?")
        .get(stateHash, principal.householdId, principal.userId);
      if (!stateRow || stateRow.consumed_at !== null || stateRow.expires_at <= at) throw new MicrosoftGraphOAuthError('outlook_oauth_state_expired_or_used', { status: 403 });
      const request = readStateRequest(principal, stateRow);
      if (!request || Object.keys(request).sort().join(',') !== 'automaticEventObservations,automaticPurchaseReviews,codeVerifier,senderRules' ||
          typeof request.codeVerifier !== 'string' || !/^[A-Za-z0-9_-]{43,128}$/.test(request.codeVerifier)) {
        throw new MicrosoftGraphOAuthError('outlook_oauth_state_invalid', { status: 403 });
      }
      const consumed = db.transaction(() => {
        const row = connectorQuery(db, principal, stateRow.connector_id);
        if (row.credential_status !== 'pending' || !activeConsent(db, principal, row.connector_ref) ||
            disclosure(db, principal, row.connector_id)?.disclosure_version !== MICROSOFT_GRAPH_DISCLOSURE_VERSION) throw new NotFoundError();
        const update = db.prepare("UPDATE outlook_oauth_states SET consumed_at = ?, encrypted_request_json = NULL\n" +
          "WHERE state_id = ? AND state_sha256 = ? AND consumed_at IS NULL AND expires_at > ?")
          .run(at, stateRow.state_id, stateHash, at);
        if (update.changes !== 1) throw new MicrosoftGraphOAuthError('outlook_oauth_state_expired_or_used', { status: 403 });
        return row;
      }).immediate();
      if (typeof error === 'string' && error !== '') {
        discardPendingAuthorization(db, principal, consumed.connector_id, at);
        return { status: 'not_connected', connectorId: consumed.connector_id, reason: 'owner_denied_or_provider_error', coverage: 'unknown' };
      }
      try {
        if (typeof code !== 'string' || code.length < 8 || code.length > 4096 || /[\u0000-\u001f\u007f]/.test(code)) {
          throw new MicrosoftGraphOAuthError('microsoft_oauth_code_invalid', { status: 400 });
        }
        const payload = await exchangeToken(fetchImpl, config, {
          code,
          redirect_uri: config.redirectUri,
          grant_type: 'authorization_code',
          code_verifier: request.codeVerifier,
          scope: 'openid profile email offline_access User.Read Mail.Read',
        }, timeoutMs);
        const token = validateTokenReply(payload, { requireRefreshToken: true });
        let profile;
        try { profile = await graph.getProfile(token.accessToken); }
        catch { throw new MicrosoftGraphOAuthError('microsoft_mailbox_identity_unavailable', { status: 502 }); }
        if (!profile || typeof profile.accountId !== 'string' || profile.accountId.length < 1 || profile.accountId.length > 256) {
          throw new MicrosoftGraphOAuthError('microsoft_mailbox_identity_unavailable', { status: 502 });
        }
        const others = db.prepare("SELECT * FROM outlook_connector_credentials WHERE household_id = ? AND owner_id = ? AND status = 'connected' AND connector_id != ?")
          .all(principal.householdId, principal.userId, consumed.connector_id);
        for (const other of others) {
          const existing = openBundle(cryptor, other);
          if (existing.accountId === profile.accountId ||
              (profile.mailboxAddress && existing.mailboxAddress && existing.mailboxAddress === profile.mailboxAddress)) {
            throw new MicrosoftGraphOAuthError('outlook_mailbox_already_connected', { status: 409 });
          }
        }
        const bundle = validateBundle({
          accessToken: token.accessToken,
          refreshToken: token.refreshToken,
          accessTokenExpiresAt: new Date(Date.parse(at) + token.expiresIn * 1000).toISOString(),
          accountId: profile.accountId.trim().toLowerCase(),
          mailboxAddress: profile.mailboxAddress ? normalizeMailboxAddress(profile.mailboxAddress) : null,
          senderRules: validateSenderRules(request.senderRules),
          deltaUrl: null,
          pendingMessages: [],
          pendingOffset: 0,
          pendingNextPageUrl: null,
          pendingDeltaUrl: null,
        });
        const envelope = tokenContext(cryptor, principal, consumed.connector_id, bundle);
        const connected = db.transaction(() => {
          const current = connectorQuery(db, principal, consumed.connector_id);
          if (current.credential_status !== 'pending' || !activeConsent(db, principal, current.connector_ref) ||
              disclosure(db, principal, current.connector_id)?.disclosure_version !== MICROSOFT_GRAPH_DISCLOSURE_VERSION) throw new NotFoundError();
          const result = db.prepare("UPDATE outlook_connector_credentials SET encrypted_token_bundle_json = ?, status = 'connected',\n" +
            "token_version = token_version + 1, updated_at = ? WHERE connector_id = ? AND status = 'pending' AND encrypted_token_bundle_json IS NULL")
            .run(envelope, at, consumed.connector_id);
          if (result.changes !== 1) throw new MicrosoftGraphOAuthError('outlook_oauth_callback_replayed', { status: 409 });
          return { connectorId: current.connector_id, sourceAccountId: current.source_account_id };
        }).immediate();
        return Object.freeze({ ...connected, status: 'connected', coverage: 'unknown' });
      } catch (cause) {
        try { discardPendingAuthorization(db, principal, consumed.connector_id, at); }
        catch { throw new MicrosoftGraphOAuthError('outlook_connection_cleanup_required', { status: 503 }); }
        throw cause;
      }
    },

    revoke(principalInput, connectorId, { confirmed = false, now = new Date().toISOString() } = {}) {
      if (confirmed !== true) throw new MicrosoftGraphOAuthError('outlook_owner_confirmation_required', { status: 403 });
      const principal = requireAccountHolder(db, principalInput);
      const at = normalizeNow(now);
      const row = connectorQuery(db, principal, connectorId);
      return db.transaction(() => {
        if (row.connector_status !== 'revoked') {
          applyVersionedCommand(db, principal, {
            entityRef: row.connector_ref,
            expectedVersion: row.connector_version,
            clientActionId: 'outlook_revoke_' + sha256(connectorId + ':' + at).slice(0, 28),
            actionType: 'source.connector_state_changed',
            eventType: 'source.coverage_changed',
            now: at,
            eventPayload: { source_ref: connectorId, status: 'revoked' },
          }, ({ db: tx }) => {
            tx.prepare("UPDATE source_connectors SET status = 'revoked', last_attempt_at = ?, updated_at = ? WHERE connector_id = ?")
              .run(at, at, connectorId);
            tx.prepare('UPDATE source_accounts SET enabled = 0, updated_at = ? WHERE source_account_id = ?').run(at, row.source_account_id);
            tx.prepare("UPDATE consents SET revoked_at = ? WHERE household_id = ? AND user_id = ? AND resource_ref = ? AND consent_type = 'source_connector' AND revoked_at IS NULL")
              .run(at, principal.householdId, principal.userId, row.connector_ref);
            tx.prepare("UPDATE outlook_amazon_account_mappings SET state = 'revoked', revoked_at = ?\n" +
              "WHERE connector_id = ? AND household_id = ? AND owner_id = ? AND state = 'active'")
              .run(at, connectorId, principal.householdId, principal.userId);
            tx.prepare("UPDATE outlook_automatic_event_observations SET state = 'paused', detail_code = 'owner_connector_revoked',\n" +
              "source_artifact_id = NULL, correlation_state = 'not_checked', matched_order_ref = NULL,\n" +
              "return_package_correlation_state = 'not_checked', matched_return_package_ref = NULL, updated_at = ?\n" +
              "WHERE household_id = ? AND owner_id = ? AND import_batch_id IN\n" +
              "(SELECT import_batch_id FROM outlook_message_imports WHERE source_account_id = ?)\n" +
              "AND state IN ('captured_unverified', 'blocked')")
              .run(at, principal.householdId, principal.userId, row.source_account_id);
            return { result: { connectorId, status: 'revoked' } };
          });
        }
        db.prepare("UPDATE outlook_connector_credentials SET encrypted_token_bundle_json = NULL, status = 'revoked',\n" +
          "token_version = token_version + 1, poll_lease_id = NULL, poll_lease_until = NULL, provider_revocation_status = 'user_action_required', updated_at = ?\n" +
          "WHERE connector_id = ? AND household_id = ? AND owner_id = ?")
          .run(at, connectorId, principal.householdId, principal.userId);
        return Object.freeze({
          connectorId,
          revoked: true,
          localAccessStopped: true,
          providerConsentRemoval: row.credential_status === 'pending' ? 'not_granted' : 'account_holder_action_required',
          coverage: 'unknown',
        });
      }).immediate();
    },

    listImportResults(principalInput, { limit = 25 } = {}) {
      const principal = requireAccountHolder(db, principalInput);
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new TypeError('Invalid import page size');
      const imports = db.prepare("SELECT m.import_batch_id AS importBatchId, m.source_account_id AS sourceAccountId,\n" +
        "m.source_message_id AS sourceMessageId, m.state, m.parser_error_code AS errorCode, m.provider_received_at AS providerReceivedAt,\n" +
        "m.created_at AS createdAt, m.coverage_status AS coverage, r.state AS automaticPurchaseReviewState,\n" +
        "r.detail_code AS automaticPurchaseReviewError, e.state AS automaticEventObservationState,\n" +
        "e.detail_code AS automaticEventObservationError, e.candidate_kind AS eventCandidateKind,\n" +
        "e.correlation_state AS eventOrderCorrelationState, e.return_package_correlation_state AS eventReturnPackageCorrelationState,\n" +
        "e.source_trust AS eventSourceTrust, e.canonical_effects AS eventCanonicalEffects\n" +
        "FROM outlook_message_imports m LEFT JOIN outlook_automatic_purchase_reviews r ON r.import_batch_id = m.import_batch_id\n" +
        "LEFT JOIN outlook_automatic_event_observations e ON e.import_batch_id = m.import_batch_id\n" +
        "WHERE m.household_id = ? AND m.owner_id = ? ORDER BY m.created_at DESC, m.import_batch_id DESC LIMIT ?")
        .all(principal.householdId, principal.userId, limit);
      return Object.freeze({ imports, coverage: 'unknown' });
    },

    readImportPreview(principalInput, importBatchId) {
      const principal = requireAccountHolder(db, principalInput);
      const row = db.prepare("SELECT m.*, b.entity_ref FROM outlook_message_imports m JOIN import_batches b ON b.import_batch_id = m.import_batch_id\n" +
        "WHERE m.import_batch_id = ? AND m.household_id = ? AND m.owner_id = ?")
        .get(importBatchId, principal.householdId, principal.userId);
      if (!row) throw new NotFoundError();
      const scoped = getScopedEntity(db, principal, row.entity_ref, { access: 'full' });
      if (scoped.entity.owner_id !== principal.userId || scoped.entity.share_scope !== 'private') throw new NotFoundError();
      if (row.state !== 'preview') return Object.freeze({ importBatchId, state: row.state, errorCode: row.parser_error_code, coverage: 'unknown' });
      const preview = openJson(cryptor, row.encrypted_preview_json, contextFor(principal, importBatchId, PREVIEW_PURPOSE));
      return Object.freeze({
        importBatchId,
        state: 'preview',
        sourceMessageId: row.source_message_id,
        providerReceivedAt: row.provider_received_at,
        contentSha256: row.content_sha256,
        preview,
        coverage: 'unknown',
      });
    },

    assertImportAuthorizedForPurchase(principalInput, importBatchId) {
      const principal = requireAccountHolder(db, principalInput);
      const row = db.prepare("SELECT m.source_account_id, m.household_id, m.owner_id, c.connector_id, c.entity_ref AS connector_ref\n" +
        "FROM outlook_message_imports m JOIN outlook_connector_credentials c ON c.source_account_id = m.source_account_id\n" +
        "WHERE m.import_batch_id = ? AND m.household_id = ? AND m.owner_id = ?")
        .get(importBatchId, principal.householdId, principal.userId);
      if (!row || row.owner_id !== principal.userId || row.household_id !== principal.householdId) throw new NotFoundError();
      const connector = connectorQuery(db, principal, row.connector_id);
      if (!activeConsent(db, principal, connector.connector_ref) ||
          !automaticPurchaseReviewsEnabled(db, principal, connector.connector_id) ||
          connector.credential_status !== 'connected') throw new NotFoundError();
      return { sourceAccountId: row.source_account_id, contentSha256: db.prepare('SELECT content_sha256 FROM outlook_message_imports WHERE import_batch_id = ?').get(importBatchId).content_sha256 };
    },

    async pollOneConnectedAccount({
      workerId = 'family-os-outlook-worker',
      maxMessages = MAX_POLL_MESSAGES,
      maxBytes = MAX_POLL_BYTES,
      now = new Date().toISOString(),
    } = {}) {
      requireConfigured();
      if (typeof workerId !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(workerId)) throw new TypeError('Invalid worker ID');
      if (!Number.isInteger(maxMessages) || maxMessages < 1 || maxMessages > MAX_POLL_MESSAGES) throw new RangeError('Outlook poll limit must be between 1 and 20 messages');
      if (!Number.isInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_POLL_BYTES) throw new RangeError('Outlook poll byte limit must be between 1 and 25 MiB');
      const at = normalizeNow(now);
      const leaseId = randomUUID();
      const leaseUntil = new Date(Date.parse(at) + POLL_LEASE_MS).toISOString();
      const row = db.transaction(() => {
        const candidate = db.prepare("SELECT g.connector_id FROM outlook_connector_credentials g\n" +
          "JOIN household_memberships m ON m.household_id = g.household_id AND m.user_id = g.owner_id AND m.status = 'active'\n" +
          "JOIN source_connectors c ON c.connector_id = g.connector_id AND c.status NOT IN ('revoked', 'blocked')\n" +
          "JOIN source_accounts a ON a.source_account_id = g.source_account_id AND a.enabled = 1\n" +
          "JOIN entity_registry e ON e.entity_ref = c.entity_ref AND e.deleted_at IS NULL AND e.share_scope = 'private' AND e.owner_id = g.owner_id\n" +
          "JOIN entity_registry ae ON ae.entity_ref = a.entity_ref AND ae.deleted_at IS NULL AND ae.share_scope = 'private' AND ae.owner_id = g.owner_id\n" +
          "JOIN consents cn ON cn.resource_ref = c.entity_ref AND cn.household_id = g.household_id AND cn.user_id = g.owner_id\n" +
          "AND cn.consent_type = 'source_connector' AND cn.revoked_at IS NULL\n" +
          "WHERE g.status = 'connected' AND (g.poll_lease_until IS NULL OR g.poll_lease_until <= ?)\n" +
          "AND (SELECT d.disclosure_version FROM outlook_disclosure_consents d WHERE d.connector_id = g.connector_id\n" +
          "AND d.household_id = g.household_id AND d.owner_id = g.owner_id\n" +
          "ORDER BY d.accepted_at DESC, d.disclosure_consent_id DESC LIMIT 1) = ?\n" +
          "ORDER BY COALESCE(g.last_poll_at, '') ASC, g.created_at ASC LIMIT 1")
          .get(at, MICROSOFT_GRAPH_DISCLOSURE_VERSION);
        if (!candidate) return null;
        const updated = db.prepare("UPDATE outlook_connector_credentials SET poll_lease_id = ?, poll_lease_until = ?, last_attempt_at = ?, updated_at = ?\n" +
          "WHERE connector_id = ? AND status = 'connected' AND (poll_lease_until IS NULL OR poll_lease_until <= ?)")
          .run(leaseId, leaseUntil, at, at, candidate.connector_id, at);
        if (updated.changes !== 1) return null;
        return db.prepare('SELECT * FROM outlook_connector_credentials WHERE connector_id = ?').get(candidate.connector_id);
      }).immediate();
      if (!row) return { state: 'idle', processed: 0, duplicates: 0, filtered: 0, errors: 0, coverage: 'unknown' };
      const principal = requireAccountHolder(db, { userId: row.owner_id, householdId: row.household_id });
      const counts = { processed: 0, duplicates: 0, filtered: 0, errors: 0, reviewsRetried: 0, bytes: 0 };
      let successfulRead = false;
      try {
        assertAuthorized(db, principal, row, leaseId);
        let bundle = readTokenBundle(principal, row);
        if (Date.parse(bundle.accessTokenExpiresAt) <= Date.parse(at) + 60_000) {
          bundle = await refreshBundle(principal, row, leaseId, bundle, at);
        }
        await retryDueAutomaticReviews(principal, row, leaseId, bundle, at, maxBytes, counts);
        await correlateOutlookEvents(principal, row, leaseId, at);
        if (bundle.pendingMessages.length === 0) {
          let page;
          try { page = await graph.listInboxDelta(bundle.accessToken, { pageUrl: bundle.deltaUrl, maxResults: maxMessages }); }
          catch (error) {
            if (!(error instanceof MicrosoftGraphMailError) || error.code !== 'oauth_token_expired') throw error;
            bundle.accessTokenExpiresAt = at;
            bundle = await refreshBundle(principal, row, leaseId, bundle, at);
            page = await graph.listInboxDelta(bundle.accessToken, { pageUrl: bundle.deltaUrl, maxResults: maxMessages });
          }
          bundle.pendingMessages = page.messages.map(({ id, senderAddress, receivedDateTime, removed }) => ({
            id, senderAddress, receivedDateTime, removed,
          }));
          bundle.pendingOffset = 0;
          bundle.pendingNextPageUrl = page.nextPageUrl;
          bundle.pendingDeltaUrl = page.deltaUrl;
          persistBundle(principal, row, leaseId, bundle, at);
        }
        let processed = 0;
        while (bundle.pendingOffset < bundle.pendingMessages.length && processed < maxMessages) {
          assertAuthorized(db, principal, row, leaseId);
          const message = bundle.pendingMessages[bundle.pendingOffset];
          const already = db.prepare('SELECT import_batch_id FROM outlook_message_imports WHERE source_account_id = ? AND source_message_id = ?')
            .get(row.source_account_id, message.id);
          if (already) counts.duplicates += 1;
          else if (!message.removed && senderMatches(message.senderAddress, bundle.senderRules)) {
            try {
              const result = await processMessage(principal, row, leaseId, bundle, message, at, maxBytes - counts.bytes);
              if (result.state === 'poll_byte_limit') {
                counts.morePending = true;
                break;
              }
              if (result.state === 'imported') counts.processed += 1;
              else if (result.state === 'duplicate') counts.duplicates += 1;
              else if (result.state === 'filtered') counts.filtered += 1;
              else counts.errors += 1;
              counts.bytes += result.sizeBytes ?? 0;
            } catch (error) {
              if (error instanceof MicrosoftGraphMailError && error.code === 'oauth_token_expired') {
                bundle.accessTokenExpiresAt = at;
                bundle = await refreshBundle(principal, row, leaseId, bundle, at);
                const result = await processMessage(principal, row, leaseId, bundle, message, at, maxBytes - counts.bytes);
                if (result.state === 'poll_byte_limit') {
                  counts.morePending = true;
                  break;
                }
                if (result.state === 'imported') counts.processed += 1;
                else if (result.state === 'duplicate') counts.duplicates += 1;
                else counts.errors += 1;
                counts.bytes += result.sizeBytes ?? 0;
              } else if (error instanceof MicrosoftGraphMailError && error.code === 'oauth_scope_or_account_denied') {
                throw new MicrosoftGraphOAuthError('microsoft_reauthorization_required', { status: 403 });
              } else throw error;
            }
          } else counts.filtered += 1;
          advanceBundle(principal, row, leaseId, bundle, at);
          processed += 1;
        }
        successfulRead = counts.errors === 0;
        return { state: 'completed', ...counts, morePending: counts.morePending === true || bundle.pendingMessages.length > 0, coverage: 'unknown' };
      } catch (error) {
        if (error instanceof MicrosoftGraphMailError && ['oauth_token_expired', 'oauth_scope_or_account_denied'].includes(error.code)) {
          db.prepare("UPDATE outlook_connector_credentials SET status = 'reauthorization_required', encrypted_token_bundle_json = NULL,\n" +
            "token_version = token_version + 1, poll_lease_id = NULL, poll_lease_until = NULL, updated_at = ? WHERE connector_id = ? AND poll_lease_id = ?")
            .run(at, row.connector_id, leaseId);
          const current = connectorQuery(db, principal, row.connector_id);
          setSourceHealth(principal, current, 'stale', at);
          throw new MicrosoftGraphOAuthError('microsoft_reauthorization_required', { status: 401 });
        }
        if (error instanceof MicrosoftGraphOAuthError && error.status >= 500 && error.code.startsWith('microsoft_oauth_')) {
          const current = connectorQuery(db, principal, row.connector_id);
          try { assertAuthorized(db, principal, current, leaseId); }
          catch (authorizationError) {
            if (authorizationError instanceof MicrosoftGraphSourceError && authorizationError.code === 'authorization_revoked') {
              return { state: 'authorization_changed', ...counts, coverage: 'unknown' };
            }
            throw authorizationError;
          }
          const health = setSourceHealth(principal, current, 'degraded', at, { leaseId });
          if (!health.authorized) return { state: 'authorization_changed', ...counts, coverage: 'unknown' };
          counts.errors += 1;
          return { state: 'degraded', ...counts, errorCode: error.code, coverage: 'unknown' };
        }
        if (error instanceof MicrosoftGraphOAuthError) throw error;
        if (error instanceof MicrosoftGraphMailError) {
          if (error.code === 'provider_rate_limited') counts.errors += 1;
          else counts.errors += 1;
          const current = connectorQuery(db, principal, row.connector_id);
          try { assertAuthorized(db, principal, current, leaseId); }
          catch (authorizationError) {
            if (authorizationError instanceof MicrosoftGraphSourceError && authorizationError.code === 'authorization_revoked') {
              return { state: 'authorization_changed', ...counts, coverage: 'unknown' };
            }
            throw authorizationError;
          }
          const health = setSourceHealth(principal, current, 'degraded', at, { leaseId });
          if (!health.authorized) return { state: 'authorization_changed', ...counts, coverage: 'unknown' };
          return { state: 'degraded', ...counts, errorCode: error.code, retryAfterMs: error.retryAfterMs, coverage: 'unknown' };
        }
        throw error;
      } finally {
        releaseLease(row, leaseId, at, successfulRead);
      }
    },
  });
}

export function microsoftOAuthConfigFromEnvironment(environment = process.env) {
  if (!environment || typeof environment !== 'object') return null;
  const origin = environment.FAMILY_OS_ORIGIN ?? 'http://localhost:3000';
  const config = validateConfig({
    clientId: environment.FAMILY_OS_MICROSOFT_OAUTH_CLIENT_ID,
    clientSecret: environment.FAMILY_OS_MICROSOFT_OAUTH_CLIENT_SECRET,
    redirectUri: environment.FAMILY_OS_MICROSOFT_OAUTH_REDIRECT_URI,
  }, origin);
  return config ? { ...config, expectedOrigin: new URL(origin).origin } : null;
}
