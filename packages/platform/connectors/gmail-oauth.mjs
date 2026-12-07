import {
  createHash, randomBytes, randomUUID, timingSafeEqual,
} from 'node:crypto';
import { createAction } from '../actions/index.mjs';
import { getScopedEntity, NotFoundError, registerEntity, requireEntityWrite, resolvePrincipal } from '../authz/index.mjs';
import { applyVersionedCommand } from '../commands/index.mjs';
import { parseEnvelope, serializeEnvelope } from '../crypto/index.mjs';
import { inspectEmailArtifactRetention, inspectReturnEvidenceAttachment, normalizeAmazonGmailCandidate } from '../importers/index.mjs';
import { inspectReturnLabelJpegIsolated, inspectReturnLabelPdfIsolated, inspectReturnLabelPngIsolated, parseAuthorizedGmailMessageIsolated } from '../importers/process.mjs';
import {
  changeConnectorState, createImportBatch, createSourceAccount, registerConnector,
} from '../sources/index.mjs';
import { createGmailReadOnlyClient, GmailSourceError } from './gmail-readonly.mjs';

export const GMAIL_READONLY_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
export const GMAIL_DISCLOSURE_VERSION = 'gmail-readonly-data-use-v6';
export const GMAIL_RETURN_QR_DISCLOSURE_VERSION = 'gmail-return-qr-retention-v1';
export const GMAIL_RETURN_JPEG_QR_DISCLOSURE_VERSION = 'gmail-return-jpeg-qr-retention-v1';

const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const REQUEST_PURPOSE = 'gmail.oauth.request';
const TOKEN_PURPOSE = 'gmail.oauth.tokens';
const PREVIEW_PURPOSE = 'gmail.import.preview';
const SCHEMA_VERSION = 1;
const STATE_TTL_MS = 10 * 60 * 1000;
const POLL_LEASE_MS = 15 * 60 * 1000;
const MAX_POLL_MESSAGES = 20;
const MAX_POLL_BYTES = 25 * 1024 * 1024;
const MAX_AUTOMATIC_REVIEW_RETRIES = 6;
const MAX_AUTOMATIC_RETRIES_PER_POLL = 2;
const AUTOMATIC_RETRY_BASE_MS = 60_000;
const AUTOMATIC_RETRY_MAX_DELAY_MS = 60 * 60_000;
const AUTOMATIC_RETRYABLE_FAILURES = new Set([
  'local_processing_unavailable', 'scanner_unavailable', 'scanner_incomplete', 'scanner_timeout', 'scanner_error',
  'signature_database_stale_or_unrecognized', 'provider_rate_limited', 'provider_temporarily_unavailable',
  'provider_timeout', 'provider_unreachable',
]);
const MAX_PAGE_TOKEN = /^[A-Za-z0-9._~+/-]{1,4096}={0,2}$/;
const MAX_MESSAGE_ID = /^[A-Za-z0-9_-]{1,512}$/;
const UTC_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const TOKEN_VALUE = /^[\x21-\x7e]{20,4096}$/;
const GOOGLE_CLIENT_ID = /^[^\s\u0000-\u001f]{10,256}\.apps\.googleusercontent\.com$/;
const SAFE_CODE = /^[a-z0-9_]{1,64}$/;

export class GmailOAuthError extends Error {
  constructor(code, { status = 400 } = {}) {
    super(code);
    this.name = 'GmailOAuthError';
    this.code = code;
    this.status = status;
  }
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function instant(value, name = 'time') {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new TypeError(`${name} must be a UTC timestamp`);
  }
  return new Date(Date.parse(value)).toISOString();
}

function gmailReceivedInstant(rawMilliseconds) {
  if (typeof rawMilliseconds !== 'string' || !/^\d{1,16}$/.test(rawMilliseconds)) return null;
  const milliseconds = Number(rawMilliseconds);
  if (!Number.isSafeInteger(milliseconds) || milliseconds < 0 || milliseconds > 8_640_000_000_000_000) return null;
  try {
    const value = new Date(milliseconds).toISOString();
    return UTC_INSTANT.test(value) ? value : null;
  } catch {
    return null;
  }
}

function validateConfig(input, expectedOrigin = null) {
  if (!input || typeof input !== 'object') return null;
  const { clientId, clientSecret, redirectUri } = input;
  if (typeof clientId !== 'string' || !GOOGLE_CLIENT_ID.test(clientId) ||
      typeof clientSecret !== 'string' || clientSecret.length < 8 || clientSecret.length > 512 || /[\u0000-\u001f\u007f]/.test(clientSecret) ||
      typeof redirectUri !== 'string') return null;
  let redirect;
  try { redirect = new URL(redirectUri); } catch { return null; }
  const localHttp = redirect.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(redirect.hostname);
  if ((!localHttp && redirect.protocol !== 'https:') || redirect.username || redirect.password || redirect.search || redirect.hash ||
      !redirect.pathname.endsWith('/api/connectors/google-gmail/callback')) return null;
  if (expectedOrigin) {
    let expected;
    try { expected = new URL(expectedOrigin); } catch { return null; }
    if (redirect.origin !== expected.origin) return null;
  }
  return Object.freeze({ clientId, clientSecret, redirectUri: redirect.toString() });
}

function contextFor(principal, recordRef, purpose) {
  return {
    purpose,
    householdId: principal.householdId,
    ownerId: principal.userId,
    recordRef,
    schemaVersion: SCHEMA_VERSION,
  };
}

function assertCryptor(cryptor, { binary = false } = {}) {
  if (typeof cryptor?.sealJson !== 'function' || typeof cryptor?.openJson !== 'function' ||
      (binary && (typeof cryptor?.sealBytes !== 'function' || typeof cryptor?.openBytes !== 'function'))) {
    throw new GmailOAuthError('gmail_encryption_unavailable', { status: 503 });
  }
}

function sealJson(cryptor, value, context) {
  return serializeEnvelope(cryptor.sealJson(value, context));
}

function openJson(cryptor, value, context) {
  if (typeof value !== 'string' || value.length > 262144) throw new GmailOAuthError('gmail_encrypted_payload_invalid', { status: 503 });
  return cryptor.openJson(parseEnvelope(value), context);
}

function requireAccountHolder(db, principalInput) {
  const principal = resolvePrincipal(db, {
    userId: principalInput?.userId,
    householdId: principalInput?.householdId,
    sessionEpoch: principalInput?.sessionEpoch,
  });
  // Each household member may authorize only their own private mailbox. All
  // connector, consent, artifact, and import queries remain scoped to this
  // principal's owner_id; household administration does not grant mailbox access.
  if (!['owner', 'member'].includes(principal.role)) throw new NotFoundError();
  return principal;
}

function boundedQuery(value) {
  if (typeof value !== 'string' || value.trim() === '' || value.length > 512 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new TypeError('An account-holder-approved Gmail search query is required');
  }
  return value.trim();
}

function queryAfterCursor(bundle) {
  if (bundle.completedAfter === null || bundle.fullBackfillRequired) return bundle.query;
  // Gmail's after: accepts Unix seconds. Keep a one-second overlap so messages
  // sharing the timestamp boundary are re-read and safely deduplicated.
  const after = Math.max(0, bundle.completedAfter - 1);
  const incremental = `(${bundle.query}) after:${after}`;
  // Preserve the owner-approved query exactly if adding the cursor would exceed
  // the provider client's bounded query length. This is slower, but complete
  // within the configured search rather than silently narrowing it.
  return incremental.length <= 512 ? incremental : bundle.query;
}

function constantTimeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

function makeAuthorizationUrl(config, state, challenge) {
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('redirect_uri', config.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', GMAIL_READONLY_SCOPE);
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent select_account');
  url.searchParams.set('include_granted_scopes', 'false');
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

async function responseBytes(response, maximum = 64 * 1024) {
  const advertised = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(advertised) && advertised > maximum) throw new GmailOAuthError('google_oauth_response_too_large', { status: 502 });
  if (!response.body) return Buffer.alloc(0);
  if (typeof response.body.getReader !== 'function') throw new GmailOAuthError('google_oauth_response_invalid', { status: 502 });
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      total += chunk.byteLength;
      if (total > maximum) {
        chunk.fill(0);
        await reader.cancel().catch(() => {});
        throw new GmailOAuthError('google_oauth_response_too_large', { status: 502 });
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, total);
  } catch (error) {
    for (const chunk of chunks) chunk.fill(0);
    if (error instanceof GmailOAuthError) throw error;
    throw new GmailOAuthError('google_oauth_response_invalid', { status: 502 });
  } finally {
    for (const chunk of chunks) chunk.fill(0);
    reader.releaseLock();
  }
}

function parseProviderJson(bytes) {
  try {
    const value = JSON.parse(bytes.toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not_object');
    return value;
  } catch {
    throw new GmailOAuthError('google_oauth_response_invalid', { status: 502 });
  }
}

function providerErrorCode(payload) {
  const code = payload?.error;
  return typeof code === 'string' && SAFE_CODE.test(code) ? code : 'provider_error';
}

function validateScope(scope, { required = true } = {}) {
  if (typeof scope !== 'string') {
    if (!required) return;
    throw new GmailOAuthError('gmail_scope_missing', { status: 403 });
  }
  const scopes = [...new Set(scope.split(/\s+/).filter(Boolean))].sort();
  if (scopes.length !== 1 || scopes[0] !== GMAIL_READONLY_SCOPE) throw new GmailOAuthError('gmail_scope_mismatch', { status: 403 });
}

function normalizeMailboxAddress(value) {
  if (typeof value !== 'string' || value.length > 254 || /[\u0000-\u0020\u007f]/.test(value)) {
    throw new GmailOAuthError('gmail_mailbox_identity_invalid', { status: 502 });
  }
  const address = value.trim();
  const separator = address.indexOf('@');
  if (separator < 1 || separator !== address.lastIndexOf('@') || separator > 64 || separator === address.length - 1) {
    throw new GmailOAuthError('gmail_mailbox_identity_invalid', { status: 502 });
  }
  const local = address.slice(0, separator);
  const domain = address.slice(separator + 1);
  if (!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local) || local.startsWith('.') || local.endsWith('.') || local.includes('..') ||
      domain.length > 253 || domain.split('.').some((label) => !/^(?=.{1,63}$)[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label)) || !domain.includes('.')) {
    throw new GmailOAuthError('gmail_mailbox_identity_invalid', { status: 502 });
  }
  return address.toLowerCase();
}

function validateTokenReply(payload, { requireRefreshToken = false, previousRefreshToken = null, requireScope = true } = {}) {
  const accessToken = payload.access_token;
  const refreshToken = payload.refresh_token ?? previousRefreshToken;
  const expiresIn = Number(payload.expires_in);
  if (payload.token_type !== 'Bearer' || typeof accessToken !== 'string' || !TOKEN_VALUE.test(accessToken) ||
      typeof refreshToken !== 'string' || !TOKEN_VALUE.test(refreshToken) ||
      !Number.isInteger(expiresIn) || expiresIn < 60 || expiresIn > 86_400 ||
      (requireRefreshToken && typeof payload.refresh_token !== 'string')) {
    throw new GmailOAuthError(requireRefreshToken ? 'gmail_refresh_token_missing' : 'google_oauth_token_invalid', { status: 502 });
  }
  validateScope(payload.scope, { required: requireScope });
  return { accessToken, refreshToken, expiresIn };
}

function refreshExpiryAt(now, seconds) {
  if (seconds === undefined) return null;
  if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 315_576_000) {
    throw new GmailOAuthError('google_oauth_refresh_expiry_invalid', { status: 502 });
  }
  return new Date(Date.parse(now) + seconds * 1000).toISOString();
}

function validateBundle(bundle) {
  const legacyKeys = ['accessToken', 'accessTokenExpiresAt', 'grantedScopes', 'nextPageToken', 'pageToken', 'pendingMessageIds', 'pendingOffset', 'query', 'refreshToken', 'refreshTokenExpiresAt'];
  const currentKeys = [...legacyKeys, 'completedAfter', 'fullBackfillRequired', 'scanStartedAt'];
  const identifiedKeys = [...currentKeys, 'mailboxEmailAddress'];
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) {
    throw new GmailOAuthError('gmail_token_bundle_invalid', { status: 503 });
  }
  const keys = Object.keys(bundle).sort().join(',');
  const legacy = keys === legacyKeys.sort().join(',');
  if (legacy) {
    // Preserve pending IDs but force one fresh full search before trusting a
    // high-water cursor. A legacy page token may have been created before this
    // worker recorded the beginning of its scan.
    bundle = { ...bundle, completedAfter: null, fullBackfillRequired: true, scanStartedAt: null };
    bundle.mailboxEmailAddress = null;
  } else if (keys === currentKeys.sort().join(',')) {
    bundle = { ...bundle, mailboxEmailAddress: null };
  } else if (keys !== identifiedKeys.sort().join(',')) {
    throw new GmailOAuthError('gmail_token_bundle_invalid', { status: 503 });
  }
  if (!TOKEN_VALUE.test(bundle.accessToken ?? '') || !TOKEN_VALUE.test(bundle.refreshToken ?? '') ||
      bundle.grantedScopes?.length !== 1 || bundle.grantedScopes[0] !== GMAIL_READONLY_SCOPE) {
    throw new GmailOAuthError('gmail_token_bundle_invalid', { status: 503 });
  }
  boundedQuery(bundle.query);
  instant(bundle.accessTokenExpiresAt, 'accessTokenExpiresAt');
  if (bundle.refreshTokenExpiresAt !== null) instant(bundle.refreshTokenExpiresAt, 'refreshTokenExpiresAt');
  if (bundle.completedAfter !== null && (!Number.isSafeInteger(bundle.completedAfter) || bundle.completedAfter < 0) ||
      typeof bundle.fullBackfillRequired !== 'boolean') {
    throw new GmailOAuthError('gmail_cursor_invalid', { status: 503 });
  }
  if (bundle.scanStartedAt !== null) instant(bundle.scanStartedAt, 'scanStartedAt');
  if (bundle.mailboxEmailAddress !== null) {
    const normalized = normalizeMailboxAddress(bundle.mailboxEmailAddress);
    if (normalized !== bundle.mailboxEmailAddress) throw new GmailOAuthError('gmail_mailbox_identity_invalid', { status: 503 });
  }
  for (const token of [bundle.pageToken, bundle.nextPageToken]) {
    if (token !== null && (typeof token !== 'string' || !MAX_PAGE_TOKEN.test(token))) throw new GmailOAuthError('gmail_cursor_invalid', { status: 503 });
  }
  if (!Array.isArray(bundle.pendingMessageIds) || bundle.pendingMessageIds.length > MAX_POLL_MESSAGES ||
      bundle.pendingMessageIds.some((id) => typeof id !== 'string' || !MAX_MESSAGE_ID.test(id)) ||
      !Number.isInteger(bundle.pendingOffset) || bundle.pendingOffset < 0 || bundle.pendingOffset > bundle.pendingMessageIds.length) {
    throw new GmailOAuthError('gmail_cursor_invalid', { status: 503 });
  }
  return bundle;
}

function openBundle(cryptor, credential) {
  const row = credential;
  return validateBundle(openJson(cryptor, row.encrypted_token_bundle_json,
    contextFor({ householdId: row.household_id, userId: row.owner_id }, row.connector_id, TOKEN_PURPOSE)));
}

function bundleEnvelope(cryptor, principal, connectorId, bundle) {
  validateBundle(bundle);
  return sealJson(cryptor, bundle, contextFor(principal, connectorId, TOKEN_PURPOSE));
}

function connectorQuery(db, principal, connectorId) {
  const row = db.prepare(`SELECT g.connector_id, g.source_account_id, g.household_id, g.owner_id,
      g.encrypted_token_bundle_json, g.status AS credential_status, g.token_version,
      g.provider_revocation_status, g.coverage_status, g.last_poll_at, g.last_attempt_at,
      g.last_successful_read_at, g.poll_lease_id,
      g.poll_lease_until, c.entity_ref AS connector_ref, c.status AS connector_status,
      c.provider, c.authorization_kind, a.entity_ref AS account_ref, a.enabled,
      e.version AS connector_version, e.owner_id AS registry_owner, e.share_scope AS connector_share_scope,
      ae.owner_id AS account_owner, ae.share_scope AS account_share_scope
    FROM gmail_connector_credentials g
    JOIN source_connectors c ON c.connector_id = g.connector_id
    JOIN source_accounts a ON a.source_account_id = g.source_account_id
    JOIN entity_registry e ON e.entity_ref = c.entity_ref
    JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
    WHERE g.connector_id = ? AND g.household_id = ? AND g.owner_id = ? AND e.deleted_at IS NULL AND ae.deleted_at IS NULL`)
    .get(connectorId, principal.householdId, principal.userId);
  if (!row || row.registry_owner !== principal.userId || row.account_owner !== principal.userId ||
      row.connector_share_scope !== 'private' || row.account_share_scope !== 'private' ||
      row.provider !== 'google-gmail' || row.authorization_kind !== 'owner_oauth') throw new NotFoundError();
  getScopedEntity(db, principal, row.connector_ref, { access: 'full' });
  getScopedEntity(db, principal, row.account_ref, { access: 'full' });
  requireEntityWrite(db, principal, row.connector_ref);
  requireEntityWrite(db, principal, row.account_ref);
  return row;
}

function activeConsent(db, principal, connectorRef) {
  return Boolean(db.prepare(`SELECT 1 FROM consents WHERE household_id = ? AND user_id = ? AND resource_ref = ?
    AND consent_type = 'source_connector' AND revoked_at IS NULL LIMIT 1`)
    .get(principal.householdId, principal.userId, connectorRef));
}

function activeDisclosure(db, principal, connectorId) {
  const latest = db.prepare(`SELECT disclosure_version FROM gmail_disclosure_consents
    WHERE household_id = ? AND owner_id = ? AND connector_id = ?
    ORDER BY accepted_at DESC, disclosure_consent_id DESC LIMIT 1`)
    .get(principal.householdId, principal.userId, connectorId);
  return latest?.disclosure_version === GMAIL_DISCLOSURE_VERSION;
}

function amazonAccountMapping(db, principal, sourceAccountId) {
  return db.prepare(`SELECT mapping_ref AS mappingRef, amazon_account_label AS amazonAccountLabel,
      state, created_at AS createdAt, revoked_at AS revokedAt
    FROM gmail_amazon_account_mappings
    WHERE household_id = ? AND owner_id = ? AND source_account_id = ?
    ORDER BY created_at DESC, mapping_ref DESC LIMIT 1`)
    .get(principal.householdId, principal.userId, sourceAccountId) ?? null;
}

function normalizeAmazonAccountLabel(value) {
  if (typeof value !== 'string') throw new GmailOAuthError('gmail_amazon_account_label_invalid', { status: 400 });
  const normalized = value.trim().replace(/\s+/g, ' ');
  const digits = (normalized.match(/\d/g) ?? []).length;
  if (normalized.length < 2 || normalized.length > 40 || !/^[A-Za-z0-9][A-Za-z0-9 ._-]*$/.test(normalized) ||
      digits > 6 || /amazon\.com|https?:\/\//i.test(normalized)) {
    throw new GmailOAuthError('gmail_amazon_account_label_invalid', { status: 400 });
  }
  return normalized;
}

function clearGmailEventMatches(db, principal, sourceAccountId, now) {
  db.prepare(`UPDATE gmail_automatic_event_observations
    SET correlation_state = 'unmatched', matched_order_ref = NULL, updated_at = ?
    WHERE household_id = ? AND owner_id = ? AND correlation_state = 'matched_unverified'
      AND import_batch_id IN (
        SELECT import_batch_id FROM gmail_message_imports
        WHERE source_account_id = ? AND household_id = ? AND owner_id = ?
      )`)
    .run(now, principal.householdId, principal.userId, sourceAccountId, principal.householdId, principal.userId);
}

function assertCurrentPollAuthorization(db, principal, credential, leaseId) {
  const current = connectorQuery(db, principal, credential.connector_id);
  if (current.credential_status !== 'connected' || current.connector_status === 'revoked' || current.connector_status === 'blocked' ||
      current.enabled !== 1 || current.poll_lease_id !== leaseId || !activeConsent(db, principal, current.connector_ref) ||
      !activeDisclosure(db, principal, current.connector_id)) {
    throw new GmailSourceError('authorization_revoked', { status: 404 });
  }
  return current;
}

async function requestToken(fetchImpl, params) {
  let response;
  try {
    response = await fetchImpl(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams(params),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    throw new GmailOAuthError(error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'google_oauth_timeout' : 'google_oauth_unreachable', { status: 502 });
  }
  const payload = parseProviderJson(await responseBytes(response));
  if (!response.ok) throw new GmailOAuthError(`google_oauth_${providerErrorCode(payload)}`, { status: response.status >= 500 ? 503 : 400 });
  return payload;
}

function setConnectorStatus(db, principal, row, state, now, suffix) {
  if (row.connector_status === state) return;
  changeConnectorState(db, principal, row.connector_id, {
    expectedVersion: row.connector_version,
    clientActionId: `gmail_${suffix}_${sha256(`${row.connector_id}:${row.connector_version}:${state}`).slice(0, 28)}`,
    state,
    now,
  });
}

function createCredentialSource(db, principal, now) {
  const identityHash = sha256(`${principal.householdId}:${principal.userId}`).slice(0, 28);
  const connector = registerConnector(db, principal, {
    provider: 'google-gmail',
    displayName: 'Gmail read-only import',
    authorizationKind: 'owner_oauth',
    capabilities: ['email.order', 'email.refund', 'email.return', 'email.source_message'],
    permittedUseRef: 'gmail_readonly_import',
    costMinor: 0,
    confirmed: true,
    now,
  });
  const source = createSourceAccount(db, principal, {
    connectorId: connector.connectorId,
    sourceIdentity: `src_google_gmail_${identityHash}`,
    displayHint: 'Google mail',
    now,
  });
  db.prepare(`INSERT INTO gmail_connector_credentials
    (connector_id, source_account_id, household_id, owner_id, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'pending', ?, ?)`)
    .run(connector.connectorId, source.sourceAccountId, principal.householdId, principal.userId, now, now);
  return db.prepare('SELECT * FROM gmail_connector_credentials WHERE connector_id = ?').get(connector.connectorId);
}

function actionIdForMessage(messageId) {
  return `gmail-import:${sha256(messageId).slice(0, 40)}`;
}

function encodeImportCursor(row) {
  return Buffer.from(JSON.stringify({ createdAt: row.createdAt, importBatchId: row.importBatchId }), 'utf8').toString('base64url');
}

function decodeImportCursor(value) {
  if (typeof value !== 'string' || value.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new GmailOAuthError('gmail_cursor_invalid', { status: 400 });
  }
  let cursor;
  try { cursor = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')); } catch {
    throw new GmailOAuthError('gmail_cursor_invalid', { status: 400 });
  }
  if (!cursor || typeof cursor !== 'object' || Array.isArray(cursor) ||
      Object.keys(cursor).sort().join(',') !== 'createdAt,importBatchId' ||
      !UTC_INSTANT.test(cursor.createdAt ?? '') || !Number.isFinite(Date.parse(cursor.createdAt)) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(cursor.importBatchId ?? '')) {
    throw new GmailOAuthError('gmail_cursor_invalid', { status: 400 });
  }
  return { createdAt: new Date(Date.parse(cursor.createdAt)).toISOString(), importBatchId: cursor.importBatchId };
}

function unknownCount(preview) {
  let count = 0;
  const visit = (value) => {
    if (!value || typeof value !== 'object') return;
    if (!Array.isArray(value) && value.status === 'unknown') count += 1;
    if (Array.isArray(value)) for (const child of value) visit(child);
    else for (const child of Object.values(value)) visit(child);
  };
  visit(preview.observations);
  return count;
}

function previewContext(principal, importBatchId) {
  return contextFor(principal, importBatchId, PREVIEW_PURPOSE);
}

function assertConnectedBundle(row) {
  if (row.credential_status !== 'connected' || !row.encrypted_token_bundle_json) {
    throw new GmailOAuthError(row.credential_status === 'reauthorization_required' ? 'gmail_reauthorization_required' : 'gmail_not_connected', { status: 409 });
  }
}

function normalizeNow(now) {
  return instant(now ?? new Date().toISOString(), 'now');
}

function automaticRetryDelayMs(retryCount, retryAfterMs = null) {
  const exponential = Math.min(AUTOMATIC_RETRY_BASE_MS * (2 ** Math.max(0, retryCount - 1)), 30 * 60_000);
  const providerDelay = Number.isFinite(retryAfterMs) && retryAfterMs > 0 ? Math.min(retryAfterMs, AUTOMATIC_RETRY_MAX_DELAY_MS) : 0;
  return Math.max(exponential, providerDelay);
}

/** Per-account-holder optional OAuth lifecycle and bounded read-only Gmail poll service. */
export function createGmailOAuthService(db, {
  clientConfig = null,
  cryptor = null,
  artifactStore = null,
  scanArtifact = null,
  purchaseRepository = null,
  fetchImpl = globalThis.fetch,
  parseMessage = parseAuthorizedGmailMessageIsolated,
  gmailClient = undefined,
  timeoutMs = 10_000,
  expectedOrigin = null,
} = {}) {
  if (!db?.prepare) throw new TypeError('An initialized SQLite database is required');
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required');
  if (typeof parseMessage !== 'function') throw new TypeError('An EML parser is required');
  const config = validateConfig(clientConfig, expectedOrigin);
  const mail = gmailClient ?? createGmailReadOnlyClient({ fetchImpl, timeoutMs });
  const profileMail = typeof mail.getProfile === 'function' ? mail : createGmailReadOnlyClient({ fetchImpl, timeoutMs });

  function requireConfigured() {
    if (!config) throw new GmailOAuthError('gmail_oauth_not_configured', { status: 503 });
    assertCryptor(cryptor);
  }

  function readStateRequest(principal, stateRow) {
    return openJson(cryptor, stateRow.encrypted_request_json,
      contextFor(principal, stateRow.state_id, REQUEST_PURPOSE));
  }

  function readTokenBundle(principal, credential) {
    return openBundle(cryptor, { ...credential, household_id: principal.householdId, owner_id: principal.userId });
  }

  function persistBundle(principal, credential, leaseId, bundle, now) {
    const envelope = bundleEnvelope(cryptor, principal, credential.connector_id, bundle);
    const write = db.transaction(() => {
      assertCurrentPollAuthorization(db, principal, credential, leaseId);
      const result = db.prepare(`UPDATE gmail_connector_credentials SET encrypted_token_bundle_json = ?, token_version = token_version + 1, updated_at = ?
        WHERE connector_id = ? AND status = 'connected' AND token_version = ? AND poll_lease_id = ?`)
        .run(envelope, now, credential.connector_id, credential.token_version, leaseId);
      if (result.changes !== 1) throw new GmailSourceError('gmail_poll_lease_lost', { status: 409 });
      credential.token_version += 1;
      credential.encrypted_token_bundle_json = envelope;
    });
    write.immediate();
  }

  function markReauthorizationRequired(principal, credential, leaseId, now) {
    const tx = db.transaction(() => {
      const current = assertCurrentPollAuthorization(db, principal, credential, leaseId);
      db.prepare(`UPDATE gmail_connector_credentials SET encrypted_token_bundle_json = NULL, status = 'reauthorization_required',
        token_version = token_version + 1, poll_lease_id = NULL, poll_lease_until = NULL, updated_at = ?
        WHERE connector_id = ? AND status = 'connected' AND poll_lease_id = ?`)
        .run(now, credential.connector_id, leaseId);
      setConnectorStatus(db, principal, current, 'stale', now, 'reauth');
      return true;
    });
    return tx.immediate();
  }

  async function refreshBundle(principal, credential, leaseId, bundle, now) {
    if (bundle.refreshTokenExpiresAt && Date.parse(bundle.refreshTokenExpiresAt) <= Date.parse(now)) {
      markReauthorizationRequired(principal, credential, leaseId, now);
      throw new GmailOAuthError('gmail_reauthorization_required', { status: 401 });
    }
    let payload;
    try {
      payload = await requestToken(fetchImpl, {
        client_id: config.clientId,
        client_secret: config.clientSecret,
        grant_type: 'refresh_token',
        refresh_token: bundle.refreshToken,
      });
    } catch (error) {
      if (error instanceof GmailOAuthError && error.code === 'google_oauth_invalid_grant') {
        markReauthorizationRequired(principal, credential, leaseId, now);
        throw new GmailOAuthError('gmail_reauthorization_required', { status: 401 });
      }
      throw error;
    }
    let token;
    try {
      token = validateTokenReply(payload, { previousRefreshToken: bundle.refreshToken, requireScope: false });
    } catch (error) {
      if (error instanceof GmailOAuthError && ['gmail_scope_mismatch', 'gmail_scope_missing'].includes(error.code)) {
        markReauthorizationRequired(principal, credential, leaseId, now);
        throw new GmailOAuthError('gmail_reauthorization_required', { status: 403 });
      }
      throw error;
    }
    bundle.accessToken = token.accessToken;
    bundle.refreshToken = token.refreshToken;
    bundle.accessTokenExpiresAt = new Date(Date.parse(now) + token.expiresIn * 1000).toISOString();
    if (payload.refresh_token_expires_in !== undefined) bundle.refreshTokenExpiresAt = refreshExpiryAt(now, payload.refresh_token_expires_in);
    persistBundle(principal, credential, leaseId, bundle, now);
    return bundle;
  }

  function makePreview(bytes, sourceAccountId, messageId, now) {
    return parseMessage({
      bytes,
      source: {
        sourceId: sourceAccountId,
        evidenceId: `gmail-message-${sha256(messageId).slice(0, 32)}`,
        capturedAt: now,
      },
    }, { authorizedSource: 'owner-authorized-gmail-readonly' });
  }

  function automaticPurchaseReviewsEnabled(principal, connectorId) {
    const latest = db.prepare(`SELECT disclosure_version, automatic_purchase_reviews FROM gmail_disclosure_consents
      WHERE household_id = ? AND owner_id = ? AND connector_id = ?
      ORDER BY accepted_at DESC, disclosure_consent_id DESC LIMIT 1`)
      .get(principal.householdId, principal.userId, connectorId);
    return latest?.disclosure_version === GMAIL_DISCLOSURE_VERSION && latest.automatic_purchase_reviews === 1;
  }

  function automaticEventObservationsEnabled(principal, connectorId) {
    const latest = db.prepare(`SELECT disclosure_version, automatic_event_observations FROM gmail_disclosure_consents
      WHERE household_id = ? AND owner_id = ? AND connector_id = ?
      ORDER BY accepted_at DESC, disclosure_consent_id DESC LIMIT 1`)
      .get(principal.householdId, principal.userId, connectorId);
    return latest?.disclosure_version === GMAIL_DISCLOSURE_VERSION && latest.automatic_event_observations === 1;
  }

  function automaticReturnQrImagesEnabled(principal, connectorId) {
    if (!automaticEventObservationsEnabled(principal, connectorId)) return false;
    const latest = db.prepare(`SELECT disclosure_version, enabled FROM gmail_return_qr_consents
      WHERE household_id = ? AND owner_id = ? AND connector_id = ?
      ORDER BY accepted_at DESC, qr_consent_id DESC LIMIT 1`)
      .get(principal.householdId, principal.userId, connectorId);
    return latest?.disclosure_version === GMAIL_RETURN_QR_DISCLOSURE_VERSION && latest.enabled === 1;
  }

  function automaticReturnQrJpegsEnabled(principal, connectorId) {
    if (!automaticEventObservationsEnabled(principal, connectorId)) return false;
    const latest = db.prepare(`SELECT disclosure_version, enabled FROM gmail_return_jpeg_qr_consents
      WHERE household_id = ? AND owner_id = ? AND connector_id = ?
      ORDER BY accepted_at DESC, jpeg_qr_consent_id DESC LIMIT 1`)
      .get(principal.householdId, principal.userId, connectorId);
    return latest?.disclosure_version === GMAIL_RETURN_JPEG_QR_DISCLOSURE_VERSION && latest.enabled === 1;
  }

  function recordAutomaticReview(importBatchId, principal, state, detailCode, reviewRef, now, retryAfterMs = null,
    automaticallyObservedOrderCount = 0) {
    const prior = db.prepare(`SELECT retry_count FROM gmail_automatic_purchase_reviews
      WHERE import_batch_id = ? AND household_id = ? AND owner_id = ?`)
      .get(importBatchId, principal.householdId, principal.userId);
    const priorRetries = prior?.retry_count ?? 0;
    const retryScheduled = state === 'blocked' && AUTOMATIC_RETRYABLE_FAILURES.has(detailCode) && priorRetries < MAX_AUTOMATIC_REVIEW_RETRIES;
    const retryCount = retryScheduled ? priorRetries + 1 : priorRetries;
    const nextRetryAt = retryScheduled
      ? new Date(Date.parse(now) + automaticRetryDelayMs(retryCount, retryAfterMs)).toISOString()
      : null;
    db.prepare(`INSERT INTO gmail_automatic_purchase_reviews
      (import_batch_id, household_id, owner_id, state, detail_code, review_ref, updated_at, retry_count, next_retry_at,
       automatically_observed_order_count)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(import_batch_id) DO UPDATE SET state = excluded.state, detail_code = excluded.detail_code,
        review_ref = excluded.review_ref, updated_at = excluded.updated_at,
        retry_count = excluded.retry_count, next_retry_at = excluded.next_retry_at,
        automatically_observed_order_count = excluded.automatically_observed_order_count
      WHERE gmail_automatic_purchase_reviews.household_id = excluded.household_id
        AND gmail_automatic_purchase_reviews.owner_id = excluded.owner_id`)
      .run(importBatchId, principal.householdId, principal.userId, state, detailCode, reviewRef, now, retryCount, nextRetryAt,
        automaticallyObservedOrderCount);
  }

  async function automaticallyCreatePurchaseReview(principal, credential, leaseId, batch, preview, bytes, contentHash, now) {
    const candidate = preview?.observations?.[0]?.amazonOrderCandidate;
    if (!candidate || !automaticPurchaseReviewsEnabled(principal, credential.connector_id)) return null;
    assertCurrentPollAuthorization(db, principal, credential, leaseId);
    if (!automaticPurchaseReviewsEnabled(principal, credential.connector_id)) return null;
    if (!artifactStore || typeof artifactStore.store !== 'function' || typeof artifactStore.scan !== 'function' ||
        typeof scanArtifact !== 'function' || typeof purchaseRepository?.createImportReview !== 'function') {
      recordAutomaticReview(batch.importBatchId, principal, 'blocked', 'local_processing_unavailable', null, now);
      return { state: 'blocked', detailCode: 'local_processing_unavailable' };
    }
    const retention = await inspectEmailArtifactRetention(bytes);
    if (!retention.retainable) {
      recordAutomaticReview(batch.importBatchId, principal, 'blocked', retention.detailCode, null, now);
      return { state: 'blocked', detailCode: retention.detailCode };
    }
    let stored;
    let scan;
    try {
      stored = await artifactStore.store(principal, {
        bytes,
        idempotencyKey: `gmail_eml_${sha256(`${credential.source_account_id}:${batch.sourceMessageId}`).slice(0, 40)}`,
        sourceAccountId: credential.source_account_id,
        importBatchId: batch.importBatchId,
        sourceMessageId: batch.sourceMessageId,
        sniffedMimeType: 'message/rfc822',
        declaredMimeType: 'message/rfc822',
        receivedAt: now,
        capturedAt: now,
        originRef: `gmail-message-${sha256(batch.sourceMessageId).slice(0, 32)}`,
        now,
      });
      scan = { status: stored.status === 'clean' ? 'clean' : stored.status, detailCode: 'scan_required' };
      if (stored.status !== 'clean') scan = await artifactStore.scan(principal, stored.artifactId, scanArtifact);
      assertCurrentPollAuthorization(db, principal, credential, leaseId);
      if (!automaticPurchaseReviewsEnabled(principal, credential.connector_id)) {
        recordAutomaticReview(batch.importBatchId, principal, 'paused', 'owner_automation_consent_changed', null, now);
        return { state: 'paused', detailCode: 'owner_automation_consent_changed' };
      }
      if (scan.status !== 'clean' || !stored.artifactId) {
        const detailCode = typeof scan.detailCode === 'string' && SAFE_CODE.test(scan.detailCode) ? scan.detailCode : 'local_source_scan_blocked';
        recordAutomaticReview(batch.importBatchId, principal, 'blocked', detailCode, null, now);
        return { state: 'blocked', detailCode };
      }
      const normalized = normalizeAmazonGmailCandidate(preview, {
        sourceId: credential.source_account_id,
        evidenceId: stored.artifactId,
        contentSha256: contentHash,
        capturedAt: now,
      });
      const assertAuthorized = () => {
        assertCurrentPollAuthorization(db, principal, credential, leaseId);
        if (!automaticPurchaseReviewsEnabled(principal, credential.connector_id)) throw new GmailSourceError('gmail_automatic_import_consent_changed', { status: 403 });
      };
      const review = await purchaseRepository.createImportReview(principal, {
        importBatchId: batch.importBatchId,
        sourceArtifactId: stored.artifactId,
        normalizedObservations: normalized.normalizedObservations,
        orders: normalized.orders,
        automaticSourceKind: 'gmail_amazon_order_confirmation_v1',
        now,
      }, { assertSourceAuthorization: assertAuthorized });
      const observedOrderCount = review.automaticallyObservedOrderCount ?? (review.duplicate
        ? db.prepare(`SELECT COUNT(*) AS count FROM purchase_orders
            WHERE review_ref = ? AND household_id = ? AND owner_id = ? AND automatic_source_observed_at IS NOT NULL`)
          .get(review.reviewRef, principal.householdId, principal.userId).count
        : 0);
      recordAutomaticReview(batch.importBatchId, principal, 'created_pending_review', null, review.reviewRef, now, null, observedOrderCount);
      return { state: 'created_pending_review', reviewRef: review.reviewRef, duplicate: review.duplicate,
        automaticallyObservedOrderCount: observedOrderCount };
    } catch (error) {
      const detailCode = typeof error?.code === 'string' && SAFE_CODE.test(error.code) ? error.code : 'automatic_import_failed';
      recordAutomaticReview(batch.importBatchId, principal, 'blocked', detailCode, null, now);
      return { state: 'blocked', detailCode };
    }
  }

  async function retryDueAutomaticPurchaseReviews(principal, credential, leaseId, bundleState, now, counters, maxBytes) {
    if (!automaticPurchaseReviewsEnabled(principal, credential.connector_id) ||
        !artifactStore || typeof artifactStore.store !== 'function' || typeof artifactStore.scan !== 'function' ||
        typeof scanArtifact !== 'function' || typeof purchaseRepository?.createImportReview !== 'function') return bundleState;
    const due = db.prepare(`SELECT a.import_batch_id, m.source_message_id, m.content_sha256, m.encrypted_preview_json
      FROM gmail_automatic_purchase_reviews a
      JOIN gmail_message_imports m ON m.import_batch_id = a.import_batch_id
      JOIN import_batches b ON b.import_batch_id = m.import_batch_id
      JOIN entity_registry e ON e.entity_ref = b.entity_ref
      JOIN source_accounts s ON s.source_account_id = m.source_account_id
      JOIN entity_registry se ON se.entity_ref = s.entity_ref
      WHERE a.household_id = ? AND a.owner_id = ? AND a.state = 'blocked' AND a.next_retry_at <= ?
        AND a.retry_count BETWEEN 1 AND ? AND m.source_account_id = ? AND m.state = 'preview'
        AND e.household_id = ? AND e.owner_id = ? AND e.share_scope = 'private' AND e.deleted_at IS NULL
        AND se.household_id = ? AND se.owner_id = ? AND se.share_scope = 'private' AND se.deleted_at IS NULL AND s.enabled = 1
      ORDER BY a.next_retry_at, a.import_batch_id LIMIT ?`)
      .all(principal.householdId, principal.userId, now, MAX_AUTOMATIC_REVIEW_RETRIES,
        credential.source_account_id, principal.householdId, principal.userId, principal.householdId, principal.userId,
        MAX_AUTOMATIC_RETRIES_PER_POLL);
    for (const candidate of due) {
      assertCurrentPollAuthorization(db, principal, credential, leaseId);
      if (!automaticPurchaseReviewsEnabled(principal, credential.connector_id)) {
        recordAutomaticReview(candidate.import_batch_id, principal, 'paused', 'owner_automation_consent_changed', null, now);
        continue;
      }
      let raw;
      try {
        try {
          raw = await mail.getRawMessage(bundleState.accessToken, candidate.source_message_id);
        } catch (error) {
          if (!(error instanceof GmailSourceError) || error.code !== 'oauth_token_expired') throw error;
          bundleState.accessTokenExpiresAt = now;
          bundleState = await refreshBundle(principal, credential, leaseId, bundleState, now);
          raw = await mail.getRawMessage(bundleState.accessToken, candidate.source_message_id);
        }
        assertCurrentPollAuthorization(db, principal, credential, leaseId);
        if (!automaticPurchaseReviewsEnabled(principal, credential.connector_id)) {
          recordAutomaticReview(candidate.import_batch_id, principal, 'paused', 'owner_automation_consent_changed', null, now);
          continue;
        }
        const contentHash = createHash('sha256').update(raw.bytes).digest('hex');
        if (raw.sizeBytes > maxBytes || counters.bytes + raw.sizeBytes > maxBytes) {
          if (raw.sizeBytes > maxBytes) recordAutomaticReview(candidate.import_batch_id, principal, 'blocked', 'message_exceeds_poll_limit', null, now);
          break;
        }
        if (contentHash !== candidate.content_sha256) {
          recordAutomaticReview(candidate.import_batch_id, principal, 'blocked', 'gmail_message_changed', null, now);
          counters.errors += 1;
          continue;
        }
        const preview = openJson(cryptor, candidate.encrypted_preview_json,
          previewContext(principal, candidate.import_batch_id));
        if (!preview?.observations?.[0]?.amazonOrderCandidate) {
          recordAutomaticReview(candidate.import_batch_id, principal, 'blocked', 'automatic_candidate_missing', null, now);
          counters.errors += 1;
          continue;
        }
        await automaticallyCreatePurchaseReview(principal, credential, leaseId, {
          importBatchId: candidate.import_batch_id,
          sourceMessageId: candidate.source_message_id,
        }, preview, raw.bytes, contentHash, now);
        counters.bytes += raw.sizeBytes;
        counters.processed += 1;
      } catch (error) {
        assertCurrentPollAuthorization(db, principal, credential, leaseId);
        if (!automaticPurchaseReviewsEnabled(principal, credential.connector_id)) {
          recordAutomaticReview(candidate.import_batch_id, principal, 'paused', 'owner_automation_consent_changed', null, now);
          continue;
        }
        if (error instanceof GmailSourceError && error.code === 'oauth_scope_or_account_denied') {
          markReauthorizationRequired(principal, credential, leaseId, now);
          throw new GmailOAuthError('gmail_reauthorization_required', { status: 403 });
        }
        const code = typeof error?.code === 'string' && SAFE_CODE.test(error.code) ? error.code : 'automatic_retry_failed';
        recordAutomaticReview(candidate.import_batch_id, principal, 'blocked', code, null, now, error?.retryAfterMs ?? null);
        counters.errors += 1;
      } finally {
        raw?.bytes?.fill(0);
      }
    }
    return bundleState;
  }

  function recordAutomaticEventObservation(importBatchId, principal, state, detailCode, sourceArtifactId, now) {
    db.prepare(`INSERT INTO gmail_automatic_event_observations
      (import_batch_id, household_id, owner_id, state, detail_code, source_artifact_id, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(import_batch_id) DO UPDATE SET state = excluded.state, detail_code = excluded.detail_code,
        source_artifact_id = excluded.source_artifact_id, updated_at = excluded.updated_at
      WHERE gmail_automatic_event_observations.household_id = excluded.household_id
        AND gmail_automatic_event_observations.owner_id = excluded.owner_id`)
      .run(importBatchId, principal.householdId, principal.userId, state, detailCode, sourceArtifactId, now);
  }

  async function automaticallyCaptureEventObservation(principal, credential, leaseId, batch, preview, bytes, now) {
    const observation = preview?.observations?.[0];
    const candidate = observation?.amazonEventCandidate ?? observation?.returnReceiptCandidate;
    if (!candidate || !automaticEventObservationsEnabled(principal, credential.connector_id)) return null;
    assertCurrentPollAuthorization(db, principal, credential, leaseId);
    if (!automaticEventObservationsEnabled(principal, credential.connector_id)) return null;
    if (!artifactStore || typeof artifactStore.store !== 'function' || typeof artifactStore.scan !== 'function' || typeof scanArtifact !== 'function') {
      recordAutomaticEventObservation(batch.importBatchId, principal, 'blocked', 'local_processing_unavailable', null, now);
      return { state: 'blocked', detailCode: 'local_processing_unavailable' };
    }
    const retention = await inspectEmailArtifactRetention(bytes);
    let artifactBytes = bytes;
    let artifactMime = 'message/rfc822';
    let extractedEvidence = null;
    if (!retention.retainable) {
      const event = observation?.amazonEventCandidate;
      if (retention.detailCode === 'email_attachments_not_inspected_for_private_values' && event?.eventType?.value === 'return') {
        extractedEvidence = await inspectReturnEvidenceAttachment(bytes, event);
        if (extractedEvidence.retainable) {
          if (extractedEvidence.evidenceKind === 'pdf') {
            let pdfScreen;
            try { pdfScreen = await inspectReturnLabelPdfIsolated(extractedEvidence.bytes); }
            catch {
              extractedEvidence.bytes.fill(0);
              recordAutomaticEventObservation(batch.importBatchId, principal, 'blocked', 'return_attachment_content_screen_failed', null, now);
              return { state: 'blocked', detailCode: 'return_attachment_content_screen_failed' };
            }
            if (!pdfScreen.readableText || pdfScreen.containsSensitiveContent) {
              extractedEvidence.bytes.fill(0);
              const detailCode = pdfScreen.containsSensitiveContent
                ? 'return_attachment_sensitive_content'
                : 'return_attachment_text_unreadable';
              recordAutomaticEventObservation(batch.importBatchId, principal, 'blocked', detailCode, null, now);
              return { state: 'blocked', detailCode };
            }
          } else if (extractedEvidence.evidenceKind === 'png' || extractedEvidence.evidenceKind === 'jpeg') {
            const jpegImage = extractedEvidence.evidenceKind === 'jpeg';
            const consentEnabled = jpegImage
              ? automaticReturnQrJpegsEnabled(principal, credential.connector_id)
              : automaticReturnQrImagesEnabled(principal, credential.connector_id);
            if (!consentEnabled) {
              extractedEvidence.bytes.fill(0);
              const detailCode = jpegImage ? 'return_qr_jpeg_image_consent_required' : 'return_qr_image_consent_required';
              recordAutomaticEventObservation(batch.importBatchId, principal, 'blocked', detailCode, null, now);
              return { state: 'blocked', detailCode };
            }
            let imageScreen;
            try {
              imageScreen = jpegImage
                ? await inspectReturnLabelJpegIsolated(extractedEvidence.bytes)
                : await inspectReturnLabelPngIsolated(extractedEvidence.bytes);
            }
            catch {
              extractedEvidence.bytes.fill(0);
              const detailCode = jpegImage ? 'return_qr_jpeg_image_screen_failed' : 'return_qr_image_screen_failed';
              recordAutomaticEventObservation(batch.importBatchId, principal, 'blocked', detailCode, null, now);
              return { state: 'blocked', detailCode };
            }
            if (!imageScreen.qrDetected) {
              extractedEvidence.bytes.fill(0);
              recordAutomaticEventObservation(batch.importBatchId, principal, 'blocked', 'return_qr_not_detected', null, now);
              return { state: 'blocked', detailCode: 'return_qr_not_detected' };
            }
          }
          artifactBytes = extractedEvidence.bytes;
          artifactMime = extractedEvidence.mimeType;
        } else {
          recordAutomaticEventObservation(batch.importBatchId, principal, 'blocked', extractedEvidence.detailCode, null, now);
          return { state: 'blocked', detailCode: extractedEvidence.detailCode };
        }
      } else {
        recordAutomaticEventObservation(batch.importBatchId, principal, 'blocked', retention.detailCode, null, now);
        return { state: 'blocked', detailCode: retention.detailCode };
      }
    }
    try {
      const stored = await artifactStore.store(principal, {
        bytes: artifactBytes,
        idempotencyKey: extractedEvidence
          ? `gmail_return_${sha256(`${credential.source_account_id}:${batch.sourceMessageId}:${extractedEvidence.partOrdinal}:${extractedEvidence.sha256}`).slice(0, 40)}`
          : `gmail_eml_${sha256(`${credential.source_account_id}:${batch.sourceMessageId}`).slice(0, 40)}`,
        sourceAccountId: credential.source_account_id,
        importBatchId: batch.importBatchId,
        sourceMessageId: batch.sourceMessageId,
        sniffedMimeType: artifactMime,
        declaredMimeType: artifactMime,
        receivedAt: now,
        capturedAt: now,
        originRef: extractedEvidence
          ? `gmail-return-evidence-${sha256(`${batch.sourceMessageId}:${extractedEvidence.partOrdinal}:${extractedEvidence.sha256}`).slice(0, 32)}`
          : `gmail-message-${sha256(batch.sourceMessageId).slice(0, 32)}`,
        now,
      });
      let scan = { status: stored.status === 'clean' ? 'clean' : stored.status, detailCode: 'scan_required' };
      if (stored.status !== 'clean') scan = await artifactStore.scan(principal, stored.artifactId, scanArtifact);
      assertCurrentPollAuthorization(db, principal, credential, leaseId);
      if (!automaticEventObservationsEnabled(principal, credential.connector_id)) {
        recordAutomaticEventObservation(batch.importBatchId, principal, 'paused', 'owner_automation_consent_changed', null, now);
        return { state: 'paused', detailCode: 'owner_automation_consent_changed' };
      }
      if (extractedEvidence?.evidenceKind === 'png' && !automaticReturnQrImagesEnabled(principal, credential.connector_id)) {
        recordAutomaticEventObservation(batch.importBatchId, principal, 'paused', 'return_qr_image_consent_changed', null, now);
        return { state: 'paused', detailCode: 'return_qr_image_consent_changed' };
      }
      if (extractedEvidence?.evidenceKind === 'jpeg' && !automaticReturnQrJpegsEnabled(principal, credential.connector_id)) {
        recordAutomaticEventObservation(batch.importBatchId, principal, 'paused', 'return_qr_jpeg_image_consent_changed', null, now);
        return { state: 'paused', detailCode: 'return_qr_jpeg_image_consent_changed' };
      }
      if (scan.status !== 'clean' || !stored.artifactId) {
        const detailCode = typeof scan.detailCode === 'string' && SAFE_CODE.test(scan.detailCode) ? scan.detailCode : 'local_source_scan_blocked';
        recordAutomaticEventObservation(batch.importBatchId, principal, 'blocked', detailCode, null, now);
        return { state: 'blocked', detailCode };
      }
      recordAutomaticEventObservation(batch.importBatchId, principal, 'captured_unverified', null, stored.artifactId, now);
      return { state: 'captured_unverified', artifactId: stored.artifactId };
    } catch (error) {
      const detailCode = typeof error?.code === 'string' && SAFE_CODE.test(error.code) ? error.code : 'automatic_event_capture_failed';
      recordAutomaticEventObservation(batch.importBatchId, principal, 'blocked', detailCode, null, now);
      return { state: 'blocked', detailCode };
    } finally {
      extractedEvidence?.bytes?.fill(0);
    }
  }

  async function automaticallyCorrelateEventOrders(principal, credential, leaseId, now) {
    if (!automaticEventObservationsEnabled(principal, credential.connector_id) ||
        typeof purchaseRepository?.matchGmailEventToOrder !== 'function') return 0;
    assertCurrentPollAuthorization(db, principal, credential, leaseId);
    const pending = db.prepare(`SELECT m.import_batch_id, m.encrypted_preview_json
      FROM gmail_automatic_event_observations e
      JOIN gmail_message_imports m ON m.import_batch_id = e.import_batch_id
      WHERE e.household_id = ? AND e.owner_id = ? AND e.state = 'captured_unverified'
        AND e.correlation_state IN ('not_checked', 'unmatched', 'ambiguous')
        AND m.source_account_id = ? AND m.state = 'preview'
      ORDER BY e.updated_at, e.import_batch_id LIMIT 20`)
      .all(principal.householdId, principal.userId, credential.source_account_id);
    let reviewed = 0;
    for (const row of pending) {
      assertCurrentPollAuthorization(db, principal, credential, leaseId);
      if (!automaticEventObservationsEnabled(principal, credential.connector_id)) break;
      const preview = openJson(cryptor, row.encrypted_preview_json, previewContext(principal, row.import_batch_id));
      const candidate = preview?.observations?.[0]?.amazonEventCandidate ?? preview?.observations?.[0]?.returnReceiptCandidate;
      if (!candidate) {
        db.prepare(`UPDATE gmail_automatic_event_observations SET correlation_state = 'missing_reference', matched_order_ref = NULL, updated_at = ?
          WHERE import_batch_id = ? AND household_id = ? AND owner_id = ? AND state = 'captured_unverified'
            AND correlation_state IN ('not_checked', 'unmatched', 'ambiguous')`)
          .run(now, row.import_batch_id, principal.householdId, principal.userId);
        continue;
      }
      const outcome = await purchaseRepository.matchGmailEventToOrder(principal, {
        sourceAccountId: credential.source_account_id,
        orderReference: candidate?.orderReference?.value ?? null,
      });
      assertCurrentPollAuthorization(db, principal, credential, leaseId);
      if (!automaticEventObservationsEnabled(principal, credential.connector_id)) break;
      const update = db.prepare(`UPDATE gmail_automatic_event_observations
        SET correlation_state = ?, matched_order_ref = ?, updated_at = ?
        WHERE import_batch_id = ? AND household_id = ? AND owner_id = ?
          AND state = 'captured_unverified' AND correlation_state IN ('not_checked', 'unmatched', 'ambiguous')`)
        .run(outcome.state, outcome.matchedOrderRef, now, row.import_batch_id, principal.householdId, principal.userId);
      if (update.changes === 1) reviewed += 1;
    }
    return reviewed;
  }

  async function automaticallyCorrelateReturnReceipts(principal, credential, leaseId, now) {
    if (!automaticEventObservationsEnabled(principal, credential.connector_id) ||
        typeof purchaseRepository?.matchGmailReceiptToReturnPackage !== 'function') return 0;
    assertCurrentPollAuthorization(db, principal, credential, leaseId);
    const pending = db.prepare(`SELECT e.import_batch_id
      FROM gmail_automatic_event_observations e
      JOIN gmail_message_imports m ON m.import_batch_id = e.import_batch_id
      WHERE e.household_id = ? AND e.owner_id = ? AND e.state = 'captured_unverified'
        AND e.return_package_correlation_state IN ('not_checked', 'missing_order', 'no_package', 'tracking_unknown', 'ambiguous', 'tracking_mismatch')
        AND m.source_account_id = ? AND m.state = 'preview'
      ORDER BY e.updated_at, e.import_batch_id LIMIT 20`)
      .all(principal.householdId, principal.userId, credential.source_account_id);
    let reviewed = 0;
    for (const row of pending) {
      assertCurrentPollAuthorization(db, principal, credential, leaseId);
      if (!automaticEventObservationsEnabled(principal, credential.connector_id)) break;
      const outcome = await purchaseRepository.matchGmailReceiptToReturnPackage(principal, {
        importBatchId: row.import_batch_id, now,
      });
      assertCurrentPollAuthorization(db, principal, credential, leaseId);
      if (!automaticEventObservationsEnabled(principal, credential.connector_id)) break;
      const update = db.prepare(`UPDATE gmail_automatic_event_observations
        SET return_package_correlation_state = ?, matched_return_package_ref = ?, updated_at = ?
        WHERE import_batch_id = ? AND household_id = ? AND owner_id = ?
          AND state = 'captured_unverified' AND return_package_correlation_state IN
            ('not_checked', 'missing_order', 'no_package', 'tracking_unknown', 'ambiguous', 'tracking_mismatch')`)
        .run(outcome.state, outcome.packageRef, now, row.import_batch_id, principal.householdId, principal.userId);
      if (update.changes === 1) reviewed += 1;
    }
    return reviewed;
  }

  function persistMessagePreview(principal, credential, { messageId, contentHash, sizeBytes, preview, errorCode, providerTimestamp = null, now }) {
    const existing = db.prepare(`SELECT import_batch_id, content_sha256, state, action_id FROM gmail_message_imports
      WHERE source_account_id = ? AND source_message_id = ?`).get(credential.source_account_id, messageId);
    if (existing) {
      if (existing.content_sha256 !== contentHash) throw new GmailSourceError('gmail_message_changed', { status: 409 });
      return { importBatchId: existing.import_batch_id, actionId: existing.action_id, state: existing.state, duplicate: true };
    }
    const idempotencyKey = `gmail_${sha256(`${credential.source_account_id}:${messageId}`).slice(0, 40)}`;
    const result = db.transaction(() => {
      const prior = db.prepare(`SELECT import_batch_id, content_sha256, state, action_id FROM gmail_message_imports
        WHERE source_account_id = ? AND source_message_id = ?`).get(credential.source_account_id, messageId);
      if (prior) {
        if (prior.content_sha256 !== contentHash) throw new GmailSourceError('gmail_message_changed', { status: 409 });
        return { importBatchId: prior.import_batch_id, actionId: prior.action_id, state: prior.state, duplicate: true };
      }
      const parserId = 'rfc822-eml';
      const parserVersion = typeof preview?.parserVersion === 'string' ? preview.parserVersion : '0.1.0';
      const batch = createImportBatch(db, principal, {
        sourceAccountId: credential.source_account_id,
        idempotencyKey,
        contentSha256: contentHash,
        inputMime: 'message/rfc822',
        inputSizeBytes: sizeBytes,
        parserId,
        parserVersion,
        now,
      });
      const batchRow = db.prepare(`SELECT entity_ref FROM import_batches WHERE import_batch_id = ?`).get(batch.importBatchId);
      let encryptedPreview = null;
      let state = 'failed';
      let parserErrorCode = errorCode ?? 'email_preview_failed';
      let parsedCount = 0;
      let exceptions = 1;
      if (preview && !errorCode) {
        const text = JSON.stringify(preview);
        if (Buffer.byteLength(text, 'utf8') > 131_000) throw new GmailSourceError('gmail_preview_too_large', { status: 413 });
        encryptedPreview = sealJson(cryptor, preview, previewContext(principal, batch.importBatchId));
        state = 'preview';
        parserErrorCode = null;
        parsedCount = Array.isArray(preview.observations) ? preview.observations.length : 0;
        exceptions = unknownCount(preview);
      }
      applyVersionedCommand(db, principal, {
        entityRef: batchRow.entity_ref,
        expectedVersion: 1,
        clientActionId: `gmail_import_${sha256(`${credential.source_account_id}:${messageId}`).slice(0, 40)}`,
        actionType: 'source.gmail_imported',
        eventType: 'source.import_batch_updated',
        eventPayload: { status: state, parsed_count: parsedCount, exception_count: exceptions },
        now,
      }, ({ db: tx }) => {
        const update = tx.prepare(`UPDATE import_batches SET status = ?, parsed_count = ?, exception_count = ?, updated_at = ?
          WHERE import_batch_id = ? AND status = 'received'`)
          .run(state, parsedCount, exceptions, now, batch.importBatchId);
        if (update.changes !== 1) throw new GmailSourceError('gmail_import_batch_conflict', { status: 409 });
        return { result: { importBatchId: batch.importBatchId, status: state, parsedCount, exceptions } };
      });
      const action = createAction(db, principal, {
        subjectRef: batchRow.entity_ref,
        obligationKey: `gmail-import:${sha256(`${credential.source_account_id}:${messageId}`).slice(0, 40)}`,
        kind: 'source.import_review',
        label: state === 'preview' ? 'Review imported email' : 'Review email import issue',
        priority: 2,
        now,
      });
      db.prepare(`INSERT INTO gmail_message_imports
        (import_batch_id, source_account_id, household_id, owner_id, source_message_id, content_sha256,
         state, encrypted_preview_json, parser_error_code, action_id, coverage_status, created_at, provider_internal_date)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unknown', ?, ?)`)
        .run(batch.importBatchId, credential.source_account_id, principal.householdId, principal.userId,
          messageId, contentHash, state, encryptedPreview, parserErrorCode, action.actionId, now, providerTimestamp);
      return { importBatchId: batch.importBatchId, actionId: action.actionId, state, duplicate: false };
    });
    return result.immediate();
  }

  function advanceCursor(principal, credential, leaseId, bundle, now) {
    bundle.pendingOffset += 1;
    if (bundle.pendingOffset >= bundle.pendingMessageIds.length) {
      bundle.pendingMessageIds = [];
      bundle.pendingOffset = 0;
      if (bundle.fullBackfillRequired && bundle.scanStartedAt === null) {
        // Drain any legacy in-flight page, then restart from the top. This
        // avoids losing pending IDs while also avoiding a cursor inferred from
        // an incomplete pre-cursor backfill.
        bundle.pageToken = null;
        bundle.nextPageToken = null;
      } else {
        bundle.pageToken = bundle.nextPageToken;
        bundle.nextPageToken = null;
        if (bundle.pageToken === null && bundle.scanStartedAt !== null) {
          bundle.completedAfter = Math.floor(Date.parse(bundle.scanStartedAt) / 1000);
          bundle.scanStartedAt = null;
          bundle.fullBackfillRequired = false;
        }
      }
    }
    persistBundle(principal, credential, leaseId, bundle, now);
  }

  function releaseLease(credential, leaseId, now, successfulRead) {
    db.prepare(`UPDATE gmail_connector_credentials SET poll_lease_id = NULL, poll_lease_until = NULL, last_poll_at = ?,
      last_successful_read_at = CASE WHEN ? = 1 THEN ? ELSE last_successful_read_at END, updated_at = ?
      WHERE connector_id = ? AND poll_lease_id = ?`).run(now, successfulRead ? 1 : 0, now, now, credential.connector_id, leaseId);
  }

  return Object.freeze({
    /** Starts a private account-holder-confirmed OAuth flow. The caller must set `csrfCookieValue` as an HttpOnly, Secure, SameSite=Lax cookie. */
    isConfigured() {
      return config !== null;
    },

    /** Lists private Gmail sources; provider mailbox identities remain encrypted and are never returned. */
    listStatuses(principalInput) {
      const principal = requireAccountHolder(db, principalInput);
      return db.prepare(`SELECT g.connector_id, g.source_account_id, g.household_id, g.owner_id,
          g.encrypted_token_bundle_json, g.status, g.last_poll_at,
          g.last_attempt_at, g.last_successful_read_at,
          g.coverage_status, g.provider_revocation_status,
          c.provider, c.authorization_kind, c.capabilities_json, c.cost_minor, c.cost_currency,
          c.permitted_use_ref,
          EXISTS (SELECT 1 FROM consents cn WHERE cn.household_id = g.household_id AND cn.user_id = g.owner_id
            AND cn.resource_ref = c.entity_ref AND cn.consent_type = 'source_connector' AND cn.revoked_at IS NULL) AS source_consent_active,
          (SELECT d.disclosure_version FROM gmail_disclosure_consents d
            WHERE d.connector_id = g.connector_id ORDER BY d.accepted_at DESC, d.disclosure_consent_id DESC LIMIT 1) AS disclosure_version,
          (SELECT d.automatic_purchase_reviews FROM gmail_disclosure_consents d
            WHERE d.connector_id = g.connector_id ORDER BY d.accepted_at DESC, d.disclosure_consent_id DESC LIMIT 1) AS automatic_purchase_reviews,
          (SELECT d.automatic_event_observations FROM gmail_disclosure_consents d
            WHERE d.connector_id = g.connector_id ORDER BY d.accepted_at DESC, d.disclosure_consent_id DESC LIMIT 1) AS automatic_event_observations,
          (SELECT q.enabled FROM gmail_return_qr_consents q
            WHERE q.connector_id = g.connector_id ORDER BY q.accepted_at DESC, q.qr_consent_id DESC LIMIT 1) AS automatic_return_qr_images
        FROM gmail_connector_credentials g
        JOIN source_connectors c ON c.connector_id = g.connector_id
        JOIN entity_registry e ON e.entity_ref = c.entity_ref
        WHERE g.household_id = ? AND g.owner_id = ? AND c.provider = 'google-gmail' AND c.authorization_kind = 'owner_oauth'
          AND e.owner_id = ? AND e.share_scope = 'private' AND e.deleted_at IS NULL
        ORDER BY g.created_at DESC, g.connector_id DESC LIMIT 20`)
        .all(principal.householdId, principal.userId, principal.userId)
        .map((row) => ({
          connectorId: row.connector_id,
          sourceAccountId: row.source_account_id,
          sourceOwnerRole: principal.role,
          provider: row.provider,
          authorizationKind: row.authorization_kind,
          capabilities: JSON.parse(row.capabilities_json),
          permittedUseRef: row.permitted_use_ref,
          recordedCostMinor: row.cost_minor,
          recordedCostCurrency: row.cost_currency,
          sourceConsentActive: row.source_consent_active === 1,
          status: row.status,
          lastPollAt: row.last_poll_at,
          lastAttemptAt: row.last_attempt_at,
          lastSuccessfulReadAt: row.last_successful_read_at,
          coverage: row.coverage_status,
          providerRevocationStatus: row.provider_revocation_status,
          disclosureVersion: row.disclosure_version,
          automaticPurchaseReviews: row.automatic_purchase_reviews === 1,
          automaticEventObservations: row.automatic_event_observations === 1,
          automaticReturnQrImages: automaticReturnQrImagesEnabled(principal, row.connector_id),
          automaticReturnQrJpegs: automaticReturnQrJpegsEnabled(principal, row.connector_id),
          amazonAccountMapping: amazonAccountMapping(db, principal, row.source_account_id),
        }));
    },

    startConnect(principalInput, { confirmed = false, disclosureVersion, query,
      automaticPurchaseReviews = false, automaticEventObservations = false, automaticReturnQrImages = false,
      automaticReturnQrJpegs = false,
      now = new Date().toISOString() } = {}) {
      requireConfigured();
      const principal = requireAccountHolder(db, principalInput);
      if (confirmed !== true) throw new GmailOAuthError('gmail_owner_confirmation_required', { status: 403 });
      if (disclosureVersion !== GMAIL_DISCLOSURE_VERSION) throw new GmailOAuthError('gmail_disclosure_required', { status: 403 });
      if (typeof automaticPurchaseReviews !== 'boolean') throw new TypeError('automaticPurchaseReviews must be an explicit boolean');
      if (typeof automaticEventObservations !== 'boolean') throw new TypeError('automaticEventObservations must be an explicit boolean');
      if (typeof automaticReturnQrImages !== 'boolean') throw new TypeError('automaticReturnQrImages must be an explicit boolean');
      if (typeof automaticReturnQrJpegs !== 'boolean') throw new TypeError('automaticReturnQrJpegs must be an explicit boolean');
      if (automaticReturnQrImages && !automaticEventObservations) {
        throw new GmailOAuthError('gmail_return_qr_requires_event_consent', { status: 400 });
      }
      if (automaticReturnQrJpegs && !automaticEventObservations) {
        throw new GmailOAuthError('gmail_return_jpeg_qr_requires_event_consent', { status: 400 });
      }
      const approvedQuery = boundedQuery(query);
      const at = normalizeNow(now);
      const expiresAt = new Date(Date.parse(at) + STATE_TTL_MS).toISOString();
      const stateId = randomUUID();
      const state = randomBytes(32).toString('base64url');
      const stateHash = sha256(state);
      const verifier = randomBytes(32).toString('base64url');
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      const result = db.transaction(() => {
        db.prepare(`UPDATE gmail_oauth_states SET consumed_at = ?, encrypted_request_json = NULL
          WHERE consumed_at IS NULL AND expires_at <= ?`).run(at, at);
        db.prepare(`DELETE FROM gmail_oauth_states WHERE consumed_at IS NOT NULL AND expires_at < ?`)
          .run(new Date(Date.parse(at) - 86_400_000).toISOString());
        if (db.prepare(`SELECT 1 FROM gmail_connector_credentials
          WHERE household_id = ? AND owner_id = ? AND status = 'revocation_pending' LIMIT 1`)
          .get(principal.householdId, principal.userId)) throw new GmailOAuthError('gmail_revocation_pending', { status: 409 });
        let credential = db.prepare(`SELECT g.*, c.entity_ref AS connector_ref, c.status AS connector_status,
            e.version AS connector_version, e.owner_id AS registry_owner, e.share_scope AS connector_share_scope
          FROM gmail_connector_credentials g JOIN source_connectors c ON c.connector_id = g.connector_id
          JOIN entity_registry e ON e.entity_ref = c.entity_ref
          WHERE g.household_id = ? AND g.owner_id = ? AND g.status IN ('pending', 'reauthorization_required')
            AND e.deleted_at IS NULL
          ORDER BY g.updated_at DESC LIMIT 1`).get(principal.householdId, principal.userId);
        if (credential && (credential.registry_owner !== principal.userId || credential.connector_share_scope !== 'private' || credential.connector_status === 'revoked')) {
          credential = null;
        }
        if (!credential) {
          const legacySources = db.prepare(`SELECT g.* FROM gmail_connector_credentials g
            JOIN source_connectors c ON c.connector_id = g.connector_id
            JOIN entity_registry e ON e.entity_ref = c.entity_ref
            WHERE g.household_id = ? AND g.owner_id = ? AND g.status = 'connected'
              AND e.owner_id = ? AND e.share_scope = 'private' AND e.deleted_at IS NULL`)
            .all(principal.householdId, principal.userId, principal.userId);
          if (legacySources.some((source) => !openBundle(cryptor, source).mailboxEmailAddress)) {
            throw new GmailOAuthError('gmail_existing_mailbox_identity_unknown', { status: 409 });
          }
          credential = createCredentialSource(db, principal, at);
          credential.connector_ref = credential.connector_id;
          credential.connector_status = 'consented';
          credential.connector_version = db.prepare('SELECT version FROM entity_registry WHERE entity_ref = ?').get(credential.connector_id).version;
        } else {
          const row = connectorQuery(db, principal, credential.connector_id);
          if (row.credential_status === 'connected') throw new GmailOAuthError('gmail_already_connected', { status: 409 });
          if (row.credential_status === 'revoked' || row.connector_status === 'revoked') throw new GmailOAuthError('gmail_already_connected', { status: 409 });
          if (row.connector_status !== 'consented') setConnectorStatus(db, principal, row, 'consented', at, `start_${randomUUID().replaceAll('-', '')}`);
          db.prepare(`UPDATE gmail_connector_credentials SET status = 'pending', encrypted_token_bundle_json = NULL,
            token_version = token_version + 1, updated_at = ? WHERE connector_id = ? AND status IN ('pending', 'reauthorization_required')`)
            .run(at, credential.connector_id);
          credential = db.prepare('SELECT * FROM gmail_connector_credentials WHERE connector_id = ?').get(credential.connector_id);
        }
        const requestEnvelope = sealJson(cryptor, { codeVerifier: verifier, query: approvedQuery }, contextFor(principal, stateId, REQUEST_PURPOSE));
        db.prepare(`INSERT INTO gmail_oauth_states
          (state_id, state_sha256, connector_id, household_id, owner_id, encrypted_request_json, created_at, expires_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(stateId, stateHash, credential.connector_id, principal.householdId, principal.userId, requestEnvelope, at, expiresAt);
        db.prepare(`INSERT INTO gmail_disclosure_consents
          (disclosure_consent_id, connector_id, household_id, owner_id, disclosure_version, automatic_purchase_reviews, automatic_event_observations, accepted_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(randomUUID(), credential.connector_id, principal.householdId, principal.userId, GMAIL_DISCLOSURE_VERSION,
            automaticPurchaseReviews ? 1 : 0, automaticEventObservations ? 1 : 0, at);
        db.prepare(`INSERT INTO gmail_return_qr_consents
          (qr_consent_id, connector_id, household_id, owner_id, disclosure_version, enabled, accepted_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .run(randomUUID(), credential.connector_id, principal.householdId, principal.userId, GMAIL_RETURN_QR_DISCLOSURE_VERSION,
            automaticReturnQrImages ? 1 : 0, at);
        db.prepare(`INSERT INTO gmail_return_jpeg_qr_consents
          (jpeg_qr_consent_id, connector_id, household_id, owner_id, disclosure_version, enabled, accepted_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .run(randomUUID(), credential.connector_id, principal.householdId, principal.userId, GMAIL_RETURN_JPEG_QR_DISCLOSURE_VERSION,
            automaticReturnQrJpegs ? 1 : 0, at);
        return { connectorId: credential.connector_id, sourceAccountId: credential.source_account_id };
      }).immediate();
      return Object.freeze({
        ...result,
        authorizationUrl: makeAuthorizationUrl(config, state, challenge),
        csrfCookieValue: state,
        csrfCookieMaxAgeSeconds: STATE_TTL_MS / 1000,
        expiresAt,
        requestedScopes: Object.freeze([GMAIL_READONLY_SCOPE]),
        coverage: 'unknown',
      });
    },

    /** Consumes one owner-bound state/cookie pair before exchanging an authorization code. */
    async handleCallback(principalInput, { state, stateCookieValue, code, error, now = new Date().toISOString() } = {}) {
      requireConfigured();
      const principal = requireAccountHolder(db, principalInput);
      const at = normalizeNow(now);
      if (!constantTimeEqual(state, stateCookieValue) || typeof state !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(state)) {
        throw new GmailOAuthError('gmail_oauth_state_invalid', { status: 403 });
      }
      const stateHash = sha256(state);
      const stateRow = db.prepare(`SELECT * FROM gmail_oauth_states WHERE state_sha256 = ? AND household_id = ? AND owner_id = ?`)
        .get(stateHash, principal.householdId, principal.userId);
      if (!stateRow || stateRow.consumed_at !== null || stateRow.expires_at <= at) throw new GmailOAuthError('gmail_oauth_state_expired_or_used', { status: 403 });
      const request = readStateRequest(principal, stateRow);
      if (!request || Object.keys(request).sort().join(',') !== 'codeVerifier,query' ||
          typeof request.codeVerifier !== 'string' || !/^[A-Za-z0-9_-]{43,128}$/.test(request.codeVerifier)) {
        throw new GmailOAuthError('gmail_oauth_state_invalid', { status: 403 });
      }
      const consumed = db.transaction(() => {
        const row = connectorQuery(db, principal, stateRow.connector_id);
        if (row.credential_status !== 'pending' || !activeConsent(db, principal, row.connector_ref) ||
            !activeDisclosure(db, principal, row.connector_id)) throw new NotFoundError();
        const update = db.prepare(`UPDATE gmail_oauth_states SET consumed_at = ?, encrypted_request_json = NULL
          WHERE state_id = ? AND state_sha256 = ? AND consumed_at IS NULL AND expires_at > ?`)
          .run(at, stateRow.state_id, stateHash, at);
        if (update.changes !== 1) throw new GmailOAuthError('gmail_oauth_state_expired_or_used', { status: 403 });
        return row;
      }).immediate();
      if (typeof error === 'string' && error !== '') {
        return { status: 'not_connected', connectorId: consumed.connector_id, reason: 'owner_denied_or_provider_error', coverage: 'unknown' };
      }
      if (typeof code !== 'string' || code.length < 8 || code.length > 4096 || /[\u0000-\u001f\u007f]/.test(code)) {
        throw new GmailOAuthError('google_oauth_code_invalid', { status: 400 });
      }
      const payload = await requestToken(fetchImpl, {
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: config.redirectUri,
        grant_type: 'authorization_code',
        code_verifier: request.codeVerifier,
      });
      let token;
      try { token = validateTokenReply(payload, { requireRefreshToken: true, requireScope: true }); }
      catch (scopeOrTokenError) {
        const candidate = typeof payload.access_token === 'string' ? payload.access_token : null;
        if (candidate && TOKEN_VALUE.test(candidate)) await revokeGoogleToken(fetchImpl, candidate);
        throw scopeOrTokenError;
      }
      let mailboxEmailAddress;
      try {
        mailboxEmailAddress = normalizeMailboxAddress((await profileMail.getProfile(token.accessToken)).emailAddress);
      } catch {
        await revokeGoogleToken(fetchImpl, token.refreshToken);
        throw new GmailOAuthError('gmail_mailbox_identity_unavailable', { status: 502 });
      }
      const bundle = validateBundle({
        accessToken: token.accessToken,
        refreshToken: token.refreshToken,
        accessTokenExpiresAt: new Date(Date.parse(at) + token.expiresIn * 1000).toISOString(),
        refreshTokenExpiresAt: refreshExpiryAt(at, payload.refresh_token_expires_in),
        grantedScopes: [GMAIL_READONLY_SCOPE],
        query: boundedQuery(request.query),
        pageToken: null,
        nextPageToken: null,
        pendingMessageIds: [],
        pendingOffset: 0,
        completedAfter: null,
        fullBackfillRequired: false,
        scanStartedAt: null,
        mailboxEmailAddress,
      });
      const envelope = bundleEnvelope(cryptor, principal, consumed.connector_id, bundle);
      let connected;
      try {
        connected = db.transaction(() => {
          const row = connectorQuery(db, principal, consumed.connector_id);
          if (row.credential_status !== 'pending' || !activeConsent(db, principal, row.connector_ref) ||
              !activeDisclosure(db, principal, row.connector_id)) throw new NotFoundError();
          const existingMailboxes = db.prepare(`SELECT g.* FROM gmail_connector_credentials g
            JOIN source_connectors c ON c.connector_id = g.connector_id
            JOIN entity_registry e ON e.entity_ref = c.entity_ref
            WHERE g.household_id = ? AND g.owner_id = ? AND g.status = 'connected' AND g.connector_id != ?
              AND e.owner_id = ? AND e.share_scope = 'private' AND e.deleted_at IS NULL`)
            .all(principal.householdId, principal.userId, row.connector_id, principal.userId);
          for (const existing of existingMailboxes) {
            const existingAddress = openBundle(cryptor, existing).mailboxEmailAddress;
            if (!existingAddress) throw new GmailOAuthError('gmail_existing_mailbox_identity_unknown', { status: 409 });
            if (existingAddress === mailboxEmailAddress) throw new GmailOAuthError('gmail_mailbox_already_connected', { status: 409 });
          }
          const result = db.prepare(`UPDATE gmail_connector_credentials SET encrypted_token_bundle_json = ?, status = 'connected',
            token_version = token_version + 1, provider_revocation_status = 'not_requested', updated_at = ?
            WHERE connector_id = ? AND status = 'pending' AND encrypted_token_bundle_json IS NULL`)
            .run(envelope, at, consumed.connector_id);
          if (result.changes !== 1) throw new GmailOAuthError('gmail_oauth_callback_replayed', { status: 409 });
          return { connectorId: row.connector_id, sourceAccountId: row.source_account_id };
        }).immediate();
      } catch (error) {
        await revokeGoogleToken(fetchImpl, token.refreshToken);
        throw error;
      }
      return { ...connected, status: 'connected', scope: 'gmail.readonly', coverage: 'unknown' };
    },

    /** Owner-private connection state; provider mailbox identities remain encrypted and are never returned. */
    getStatus(principalInput, connectorId) {
      const principal = requireAccountHolder(db, principalInput);
      const row = connectorQuery(db, principal, connectorId);
      return {
        connectorId: row.connector_id,
        sourceAccountId: row.source_account_id,
        status: row.credential_status,
        lastPollAt: row.last_poll_at,
        lastAttemptAt: row.last_attempt_at,
        lastSuccessfulReadAt: row.last_successful_read_at,
        coverage: row.coverage_status,
        providerRevocationStatus: row.provider_revocation_status,
        disclosureVersion: db.prepare(`SELECT disclosure_version FROM gmail_disclosure_consents
          WHERE connector_id = ? AND household_id = ? AND owner_id = ?
          ORDER BY accepted_at DESC, disclosure_consent_id DESC LIMIT 1`)
          .get(row.connector_id, principal.householdId, principal.userId)?.disclosure_version ?? null,
        automaticEventObservations: automaticEventObservationsEnabled(principal, row.connector_id),
        automaticReturnQrImages: automaticReturnQrImagesEnabled(principal, row.connector_id),
        automaticReturnQrJpegs: automaticReturnQrJpegsEnabled(principal, row.connector_id),
        amazonAccountMapping: amazonAccountMapping(db, principal, row.source_account_id),
      };
    },

    /** The mailbox account holder asserts that all supported Amazon messages from this Gmail source belong to one labeled account. */
    setAmazonAccountMapping(principalInput, connectorId, { confirmed = false, accountLabel, now = new Date().toISOString() } = {}) {
      const principal = requireAccountHolder(db, principalInput);
      if (confirmed !== true) throw new GmailOAuthError('gmail_owner_confirmation_required', { status: 403 });
      const label = normalizeAmazonAccountLabel(accountLabel);
      const at = normalizeNow(now);
      return db.transaction(() => {
        const row = connectorQuery(db, principal, connectorId);
        if (row.credential_status !== 'connected' || row.connector_status === 'revoked' || row.connector_status === 'blocked' ||
            row.enabled !== 1 || !activeConsent(db, principal, row.connector_ref) || !activeDisclosure(db, principal, connectorId) ||
            !automaticEventObservationsEnabled(principal, connectorId)) {
          throw new GmailOAuthError('gmail_event_observation_consent_required', { status: 409 });
        }
        if (row.poll_lease_until && row.poll_lease_until > at) throw new GmailOAuthError('gmail_source_busy', { status: 409 });
        const current = amazonAccountMapping(db, principal, row.source_account_id);
        if (current?.state === 'active' && current.amazonAccountLabel.toLowerCase() === label.toLowerCase()) {
          return { connectorId, mappingRef: current.mappingRef, amazonAccountLabel: current.amazonAccountLabel, unchanged: true };
        }
        if (current?.state === 'active') {
          db.prepare(`UPDATE gmail_amazon_account_mappings SET state = 'revoked', revoked_at = ?
            WHERE mapping_ref = ? AND household_id = ? AND owner_id = ? AND state = 'active'`)
            .run(at, current.mappingRef, principal.householdId, principal.userId);
          clearGmailEventMatches(db, principal, row.source_account_id, at);
        }
        const mappingRef = randomUUID();
        registerEntity(db, principal, { entityRef: mappingRef, moduleId: 'purchases', entityType: 'gmail_amazon_account_mapping', now: at });
        db.prepare(`INSERT INTO gmail_amazon_account_mappings
          (mapping_ref, connector_id, source_account_id, household_id, owner_id, amazon_account_label, state, created_at, revoked_at)
          VALUES (?, ?, ?, ?, ?, ?, 'active', ?, NULL)`)
          .run(mappingRef, connectorId, row.source_account_id, principal.householdId, principal.userId, label, at);
        return { connectorId, mappingRef, amazonAccountLabel: label, unchanged: false };
      }).immediate();
    },

    /** Revokes the account holder's assertion and detaches event-to-order links; source evidence remains private. */
    revokeAmazonAccountMapping(principalInput, connectorId, { confirmed = false, now = new Date().toISOString() } = {}) {
      const principal = requireAccountHolder(db, principalInput);
      if (confirmed !== true) throw new GmailOAuthError('gmail_owner_confirmation_required', { status: 403 });
      const at = normalizeNow(now);
      return db.transaction(() => {
        const row = connectorQuery(db, principal, connectorId);
        const current = amazonAccountMapping(db, principal, row.source_account_id);
        if (!current || current.state !== 'active') return { connectorId, revoked: false };
        db.prepare(`UPDATE gmail_amazon_account_mappings SET state = 'revoked', revoked_at = ?
          WHERE mapping_ref = ? AND household_id = ? AND owner_id = ? AND state = 'active'`)
          .run(at, current.mappingRef, principal.householdId, principal.userId);
        clearGmailEventMatches(db, principal, row.source_account_id, at);
        return { connectorId, revoked: true, mappingRef: current.mappingRef };
      }).immediate();
    },

    /** Reads only the encrypted, normalized EML preview; raw message bytes are never retained. */
    readImportPreview(principalInput, importBatchId) {
      const principal = requireAccountHolder(db, principalInput);
      const row = db.prepare(`SELECT m.*, b.entity_ref FROM gmail_message_imports m
        JOIN import_batches b ON b.import_batch_id = m.import_batch_id
        WHERE m.import_batch_id = ? AND m.household_id = ? AND m.owner_id = ?`)
        .get(importBatchId, principal.householdId, principal.userId);
      if (!row) throw new NotFoundError();
      const entity = getScopedEntity(db, principal, row.entity_ref, { access: 'full' });
      if (entity.entity.owner_id !== principal.userId || entity.entity.share_scope !== 'private') throw new NotFoundError();
      if (row.state !== 'preview') return { importBatchId, state: row.state, errorCode: row.parser_error_code, coverage: 'unknown' };
      assertCryptor(cryptor);
      const preview = openJson(cryptor, row.encrypted_preview_json, previewContext(principal, importBatchId));
      return { importBatchId, state: 'preview', sourceMessageId: row.source_message_id, providerTimestamp: row.provider_internal_date,
        contentSha256: row.content_sha256, preview, coverage: 'unknown' };
    },

    /** Re-fetches one account-holder-selected message, retains its encrypted raw evidence and requires a fresh local scan. */
    async captureImportArtifact(principalInput, importBatchId, { confirmed = false, now = new Date().toISOString() } = {}) {
      requireConfigured();
      const principal = requireAccountHolder(db, principalInput);
      if (confirmed !== true) throw new GmailOAuthError('gmail_owner_confirmation_required', { status: 403 });
      if (typeof artifactStore?.store !== 'function' || typeof artifactStore?.scan !== 'function' || typeof scanArtifact !== 'function') {
        throw new GmailOAuthError('gmail_local_scanner_unavailable', { status: 503 });
      }
      const at = normalizeNow(now);
      const message = db.prepare(`SELECT m.import_batch_id, m.source_account_id, m.owner_id, m.household_id,
          m.source_message_id, m.content_sha256, m.provider_internal_date, m.state, b.entity_ref, g.connector_id, g.status AS credential_status
        FROM gmail_message_imports m JOIN import_batches b ON b.import_batch_id = m.import_batch_id
        JOIN gmail_connector_credentials g ON g.source_account_id = m.source_account_id
        WHERE m.import_batch_id = ? AND m.household_id = ? AND m.owner_id = ?`)
        .get(importBatchId, principal.householdId, principal.userId);
      if (!message || message.state !== 'preview') throw new NotFoundError();
      const scoped = getScopedEntity(db, principal, message.entity_ref, { access: 'full' });
      if (scoped.entity.owner_id !== principal.userId || scoped.entity.share_scope !== 'private') throw new NotFoundError();
      const initial = connectorQuery(db, principal, message.connector_id);
      if (message.credential_status !== 'connected' || !activeConsent(db, principal, initial.connector_ref) ||
          !activeDisclosure(db, principal, message.connector_id)) throw new NotFoundError();

      const leaseId = randomUUID();
      const leaseUntil = new Date(Date.parse(at) + POLL_LEASE_MS).toISOString();
      const acquired = db.transaction(() => {
        const current = connectorQuery(db, principal, message.connector_id);
        if (current.credential_status !== 'connected' || current.enabled !== 1 || !activeConsent(db, principal, current.connector_ref) ||
            !activeDisclosure(db, principal, message.connector_id) || (current.poll_lease_until && current.poll_lease_until > at)) return false;
        return db.prepare(`UPDATE gmail_connector_credentials SET poll_lease_id = ?, poll_lease_until = ?, updated_at = ?
          WHERE connector_id = ? AND status = 'connected' AND (poll_lease_until IS NULL OR poll_lease_until <= ?)`)
          .run(leaseId, leaseUntil, at, message.connector_id, at).changes === 1;
      }).immediate();
      if (!acquired) throw new GmailOAuthError('gmail_source_busy', { status: 409 });

      let raw;
      try {
        const credential = db.prepare('SELECT * FROM gmail_connector_credentials WHERE connector_id = ?').get(message.connector_id);
        assertCurrentPollAuthorization(db, principal, credential, leaseId);
        let bundle = readTokenBundle(principal, credential);
        if (Date.parse(bundle.accessTokenExpiresAt) <= Date.parse(at) + 60_000) bundle = await refreshBundle(principal, credential, leaseId, bundle, at);
        try {
          raw = await mail.getRawMessage(bundle.accessToken, message.source_message_id);
        } catch (error) {
          if (!(error instanceof GmailSourceError) || error.code !== 'oauth_token_expired') throw error;
          bundle.accessTokenExpiresAt = at;
          bundle = await refreshBundle(principal, credential, leaseId, bundle, at);
          raw = await mail.getRawMessage(bundle.accessToken, message.source_message_id);
        }
        assertCurrentPollAuthorization(db, principal, credential, leaseId);
        const contentHash = createHash('sha256').update(raw.bytes).digest('hex');
        if (contentHash !== message.content_sha256) throw new GmailSourceError('gmail_message_changed', { status: 409 });
        const retention = await inspectEmailArtifactRetention(raw.bytes);
        if (!retention.retainable) {
          return { status: 'blocked_sensitive_content', detailCode: retention.detailCode, artifactId: null, capturedAt: at, coverage: 'unknown' };
        }
        const stored = await artifactStore.store(principal, {
          bytes: raw.bytes,
          idempotencyKey: `gmail_eml_${sha256(`${message.source_account_id}:${message.source_message_id}`).slice(0, 40)}`,
          sourceAccountId: message.source_account_id,
          importBatchId: message.import_batch_id,
          sourceMessageId: message.source_message_id,
          sniffedMimeType: 'message/rfc822',
          declaredMimeType: 'message/rfc822',
          receivedAt: message.provider_internal_date ?? at,
          capturedAt: at,
          originRef: `gmail-message-${sha256(message.source_message_id).slice(0, 32)}`,
          now: at,
        });
        let scan = { status: stored.status === 'clean' ? 'clean' : stored.status, detailCode: 'scan_required' };
        if (stored.status !== 'clean') scan = await artifactStore.scan(principal, stored.artifactId, scanArtifact);
        assertCurrentPollAuthorization(db, principal, credential, leaseId);
        return { status: scan.status, detailCode: scan.detailCode ?? null,
          artifactId: scan.status === 'clean' ? stored.artifactId : null, capturedAt: at, coverage: 'unknown' };
      } finally {
        raw?.bytes?.fill(0);
        db.prepare(`UPDATE gmail_connector_credentials SET poll_lease_id = NULL, poll_lease_until = NULL, updated_at = ?
          WHERE connector_id = ? AND poll_lease_id = ?`).run(at, message.connector_id, leaseId);
      }
    },

    /** Rechecks current source consent immediately before a Gmail-derived purchase command. */
    assertImportAuthorizedForPurchase(principalInput, importBatchId) {
      const principal = requireAccountHolder(db, principalInput);
      const message = db.prepare(`SELECT m.source_account_id, m.source_message_id, m.content_sha256, m.state,
          g.connector_id, g.status AS credential_status
        FROM gmail_message_imports m JOIN gmail_connector_credentials g ON g.source_account_id = m.source_account_id
        WHERE m.import_batch_id = ? AND m.household_id = ? AND m.owner_id = ?`)
        .get(importBatchId, principal.householdId, principal.userId);
      if (!message || message.state !== 'preview') throw new NotFoundError();
      const connector = connectorQuery(db, principal, message.connector_id);
      if (message.credential_status !== 'connected' || connector.connector_status === 'revoked' || connector.enabled !== 1 ||
          !activeConsent(db, principal, connector.connector_ref) || !activeDisclosure(db, principal, message.connector_id)) throw new NotFoundError();
      return { sourceAccountId: message.source_account_id, sourceMessageId: message.source_message_id,
        contentSha256: message.content_sha256, coverage: 'unknown' };
    },

    listImportResults(principalInput, { limit = 25, cursor: rawCursor = null } = {}) {
      const principal = requireAccountHolder(db, principalInput);
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new RangeError('Result limit must be between 1 and 100');
      const cursor = rawCursor === null || rawCursor === undefined ? null : decodeImportCursor(rawCursor);
      const rows = cursor
        ? db.prepare(`SELECT import_batch_id AS importBatchId, state, parser_error_code AS errorCode,
            action_id AS actionId, coverage_status AS coverage, created_at AS createdAt, provider_internal_date AS providerTimestamp,
            (SELECT r.review_ref FROM purchase_import_reviews r WHERE r.import_batch_id = gmail_message_imports.import_batch_id
              AND r.household_id = gmail_message_imports.household_id AND r.owner_id = gmail_message_imports.owner_id) AS purchaseReviewRef,
            (SELECT a.state FROM gmail_automatic_purchase_reviews a WHERE a.import_batch_id = gmail_message_imports.import_batch_id
              AND a.household_id = gmail_message_imports.household_id AND a.owner_id = gmail_message_imports.owner_id) AS automaticPurchaseReviewState,
            (SELECT a.automatically_observed_order_count FROM gmail_automatic_purchase_reviews a WHERE a.import_batch_id = gmail_message_imports.import_batch_id
              AND a.household_id = gmail_message_imports.household_id AND a.owner_id = gmail_message_imports.owner_id) AS automaticallyObservedOrderCount,
            (SELECT a.retry_count FROM gmail_automatic_purchase_reviews a WHERE a.import_batch_id = gmail_message_imports.import_batch_id
              AND a.household_id = gmail_message_imports.household_id AND a.owner_id = gmail_message_imports.owner_id) AS automaticPurchaseReviewRetryCount,
            (SELECT a.next_retry_at FROM gmail_automatic_purchase_reviews a WHERE a.import_batch_id = gmail_message_imports.import_batch_id
              AND a.household_id = gmail_message_imports.household_id AND a.owner_id = gmail_message_imports.owner_id) AS automaticPurchaseReviewNextRetryAt,
            (SELECT a.state FROM gmail_automatic_event_observations a WHERE a.import_batch_id = gmail_message_imports.import_batch_id
              AND a.household_id = gmail_message_imports.household_id AND a.owner_id = gmail_message_imports.owner_id) AS automaticEventObservationState
            ,(SELECT a.correlation_state FROM gmail_automatic_event_observations a WHERE a.import_batch_id = gmail_message_imports.import_batch_id
              AND a.household_id = gmail_message_imports.household_id AND a.owner_id = gmail_message_imports.owner_id) AS eventOrderCorrelationState,
            (SELECT po.review_ref FROM gmail_automatic_event_observations a JOIN purchase_orders po ON po.order_ref = a.matched_order_ref
              WHERE a.import_batch_id = gmail_message_imports.import_batch_id AND a.household_id = gmail_message_imports.household_id
                AND a.owner_id = gmail_message_imports.owner_id AND po.household_id = a.household_id AND po.owner_id = a.owner_id) AS matchedPurchaseReviewRef
            ,(SELECT a.return_package_correlation_state FROM gmail_automatic_event_observations a WHERE a.import_batch_id = gmail_message_imports.import_batch_id
              AND a.household_id = gmail_message_imports.household_id AND a.owner_id = gmail_message_imports.owner_id) AS returnPackageCorrelationState
            ,(SELECT m.amazon_account_label FROM gmail_amazon_account_mappings m
              WHERE m.source_account_id = gmail_message_imports.source_account_id
                AND m.household_id = gmail_message_imports.household_id AND m.owner_id = gmail_message_imports.owner_id
                AND m.state = 'active' ORDER BY m.created_at DESC LIMIT 1) AS amazonAccountLabel
          FROM gmail_message_imports WHERE household_id = ? AND owner_id = ?
            AND (created_at < ? OR (created_at = ? AND import_batch_id < ?))
          ORDER BY created_at DESC, import_batch_id DESC LIMIT ?`)
          .all(principal.householdId, principal.userId, cursor.createdAt, cursor.createdAt, cursor.importBatchId, limit + 1)
        : db.prepare(`SELECT import_batch_id AS importBatchId, state, parser_error_code AS errorCode,
            action_id AS actionId, coverage_status AS coverage, created_at AS createdAt, provider_internal_date AS providerTimestamp,
            (SELECT r.review_ref FROM purchase_import_reviews r WHERE r.import_batch_id = gmail_message_imports.import_batch_id
              AND r.household_id = gmail_message_imports.household_id AND r.owner_id = gmail_message_imports.owner_id) AS purchaseReviewRef,
            (SELECT a.state FROM gmail_automatic_purchase_reviews a WHERE a.import_batch_id = gmail_message_imports.import_batch_id
              AND a.household_id = gmail_message_imports.household_id AND a.owner_id = gmail_message_imports.owner_id) AS automaticPurchaseReviewState,
            (SELECT a.automatically_observed_order_count FROM gmail_automatic_purchase_reviews a WHERE a.import_batch_id = gmail_message_imports.import_batch_id
              AND a.household_id = gmail_message_imports.household_id AND a.owner_id = gmail_message_imports.owner_id) AS automaticallyObservedOrderCount,
            (SELECT a.retry_count FROM gmail_automatic_purchase_reviews a WHERE a.import_batch_id = gmail_message_imports.import_batch_id
              AND a.household_id = gmail_message_imports.household_id AND a.owner_id = gmail_message_imports.owner_id) AS automaticPurchaseReviewRetryCount,
            (SELECT a.next_retry_at FROM gmail_automatic_purchase_reviews a WHERE a.import_batch_id = gmail_message_imports.import_batch_id
              AND a.household_id = gmail_message_imports.household_id AND a.owner_id = gmail_message_imports.owner_id) AS automaticPurchaseReviewNextRetryAt,
            (SELECT a.state FROM gmail_automatic_event_observations a WHERE a.import_batch_id = gmail_message_imports.import_batch_id
              AND a.household_id = gmail_message_imports.household_id AND a.owner_id = gmail_message_imports.owner_id) AS automaticEventObservationState
            ,(SELECT a.correlation_state FROM gmail_automatic_event_observations a WHERE a.import_batch_id = gmail_message_imports.import_batch_id
              AND a.household_id = gmail_message_imports.household_id AND a.owner_id = gmail_message_imports.owner_id) AS eventOrderCorrelationState,
            (SELECT po.review_ref FROM gmail_automatic_event_observations a JOIN purchase_orders po ON po.order_ref = a.matched_order_ref
              WHERE a.import_batch_id = gmail_message_imports.import_batch_id AND a.household_id = gmail_message_imports.household_id
                AND a.owner_id = gmail_message_imports.owner_id AND po.household_id = a.household_id AND po.owner_id = a.owner_id) AS matchedPurchaseReviewRef
            ,(SELECT a.return_package_correlation_state FROM gmail_automatic_event_observations a WHERE a.import_batch_id = gmail_message_imports.import_batch_id
              AND a.household_id = gmail_message_imports.household_id AND a.owner_id = gmail_message_imports.owner_id) AS returnPackageCorrelationState
            ,(SELECT m.amazon_account_label FROM gmail_amazon_account_mappings m
              WHERE m.source_account_id = gmail_message_imports.source_account_id
                AND m.household_id = gmail_message_imports.household_id AND m.owner_id = gmail_message_imports.owner_id
                AND m.state = 'active' ORDER BY m.created_at DESC LIMIT 1) AS amazonAccountLabel
          FROM gmail_message_imports WHERE household_id = ? AND owner_id = ?
          ORDER BY created_at DESC, import_batch_id DESC LIMIT ?`)
          .all(principal.householdId, principal.userId, limit + 1);
      const hasMore = rows.length > limit;
      const imports = rows.slice(0, limit);
      return { imports, nextCursor: hasMore ? encodeImportCursor(imports.at(-1)) : null };
    },

    /** Local revocation is immediate. Google revocation is attempted only by this explicit owner action. */
    async revoke(principalInput, connectorId, { confirmed = false, now = new Date().toISOString() } = {}) {
      const principal = requireAccountHolder(db, principalInput);
      if (confirmed !== true) throw new GmailOAuthError('gmail_owner_confirmation_required', { status: 403 });
      const at = normalizeNow(now);
      const row = connectorQuery(db, principal, connectorId);
      if (row.credential_status === 'revoked') {
        return { connectorId, status: 'revoked', providerRevocationStatus: row.provider_revocation_status };
      }
      let tokenToRevoke = null;
      let retryableProviderRevocation = false;
      if (row.encrypted_token_bundle_json) {
        try { tokenToRevoke = readTokenBundle(principal, row).refreshToken; } catch { tokenToRevoke = null; }
        retryableProviderRevocation = Boolean(tokenToRevoke);
      }
      db.transaction(() => {
        const current = connectorQuery(db, principal, connectorId);
        if (current.credential_status === 'revoked') return;
        setConnectorStatus(db, principal, current, 'revoked', at, 'revoke');
        db.prepare(`UPDATE gmail_connector_credentials SET
          encrypted_token_bundle_json = CASE WHEN ? = 1 THEN encrypted_token_bundle_json ELSE NULL END,
          status = CASE WHEN ? = 1 THEN 'revocation_pending' ELSE 'revoked' END,
          token_version = token_version + CASE WHEN status != CASE WHEN ? = 1 THEN 'revocation_pending' ELSE 'revoked' END THEN 1 ELSE 0 END,
          provider_revocation_status = CASE WHEN ? = 1 THEN 'pending' ELSE 'unconfirmed' END, poll_lease_id = NULL,
          poll_lease_until = NULL, updated_at = ? WHERE connector_id = ?`)
          .run(retryableProviderRevocation ? 1 : 0, retryableProviderRevocation ? 1 : 0,
            retryableProviderRevocation ? 1 : 0, retryableProviderRevocation ? 1 : 0, at, connectorId);
        db.prepare(`UPDATE source_accounts SET enabled = 0, updated_at = ? WHERE source_account_id = ?`)
          .run(at, row.source_account_id);
        db.prepare(`UPDATE gmail_amazon_account_mappings SET state = 'revoked', revoked_at = ?
          WHERE household_id = ? AND owner_id = ? AND source_account_id = ? AND state = 'active'`)
          .run(at, principal.householdId, principal.userId, row.source_account_id);
        clearGmailEventMatches(db, principal, row.source_account_id, at);
        db.prepare(`UPDATE consents SET revoked_at = ? WHERE household_id = ? AND user_id = ?
          AND resource_ref = ? AND consent_type = 'source_connector' AND revoked_at IS NULL`)
          .run(at, principal.householdId, principal.userId, row.connector_ref);
        db.prepare(`UPDATE gmail_oauth_states SET consumed_at = ?, encrypted_request_json = NULL
          WHERE connector_id = ? AND consumed_at IS NULL`)
          .run(at, connectorId);
      }).immediate();
      const providerRevocationStatus = tokenToRevoke ? await revokeGoogleToken(fetchImpl, tokenToRevoke) : 'unconfirmed';
      db.prepare(`UPDATE gmail_connector_credentials SET
        encrypted_token_bundle_json = CASE WHEN ? = 'confirmed' THEN NULL ELSE encrypted_token_bundle_json END,
        status = CASE WHEN ? = 'confirmed' THEN 'revoked' ELSE 'revocation_pending' END,
        token_version = token_version + CASE WHEN ? = 'confirmed' THEN 1 ELSE 0 END,
        provider_revocation_status = ?, updated_at = ? WHERE connector_id = ? AND status = 'revocation_pending'`)
        .run(providerRevocationStatus, providerRevocationStatus, providerRevocationStatus, providerRevocationStatus, at, connectorId);
      return {
        connectorId,
        status: providerRevocationStatus === 'confirmed' || !tokenToRevoke ? 'revoked' : 'revocation_pending',
        providerRevocationStatus,
      };
    },

    /** One bounded async worker tick: one connected owner account, one Gmail page, <=20 messages and <=25 MiB. */
    async pollOneConnectedAccount({ workerId = 'gmail-worker', maxMessages = 10, maxBytes = MAX_POLL_BYTES, now = new Date().toISOString() } = {}) {
      requireConfigured();
      assertCryptor(cryptor);
      if (typeof workerId !== 'string' || !/^[A-Za-z0-9:._/-]{8,120}$/.test(workerId)) throw new TypeError('Invalid worker ID');
      if (!Number.isInteger(maxMessages) || maxMessages < 1 || maxMessages > MAX_POLL_MESSAGES) throw new RangeError('Gmail poll limit must be between 1 and 20 messages');
      if (!Number.isInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_POLL_BYTES) throw new RangeError('Gmail poll byte limit must be between 1 and 25 MiB');
      const at = normalizeNow(now);
      const leaseId = randomUUID();
      const leaseUntil = new Date(Date.parse(at) + POLL_LEASE_MS).toISOString();
      const credential = db.transaction(() => {
        const candidate = db.prepare(`SELECT g.connector_id FROM gmail_connector_credentials g
          JOIN household_memberships m ON m.household_id = g.household_id AND m.user_id = g.owner_id AND m.status = 'active'
          JOIN source_connectors c ON c.connector_id = g.connector_id AND c.status NOT IN ('revoked', 'blocked')
          JOIN source_accounts a ON a.source_account_id = g.source_account_id AND a.enabled = 1
          JOIN entity_registry e ON e.entity_ref = c.entity_ref AND e.deleted_at IS NULL AND e.share_scope = 'private' AND e.owner_id = g.owner_id
          JOIN consents cn ON cn.resource_ref = c.entity_ref AND cn.household_id = g.household_id AND cn.user_id = g.owner_id
            AND cn.consent_type = 'source_connector' AND cn.revoked_at IS NULL
          WHERE g.status = 'connected' AND (g.poll_lease_until IS NULL OR g.poll_lease_until <= ?)
            AND (SELECT d.disclosure_version FROM gmail_disclosure_consents d
              WHERE d.connector_id = g.connector_id AND d.household_id = g.household_id AND d.owner_id = g.owner_id
              ORDER BY d.accepted_at DESC, d.disclosure_consent_id DESC LIMIT 1) = ?
          ORDER BY COALESCE(g.last_poll_at, '') ASC, g.created_at ASC LIMIT 1`).get(at, GMAIL_DISCLOSURE_VERSION);
        if (!candidate) return null;
        const update = db.prepare(`UPDATE gmail_connector_credentials SET poll_lease_id = ?, poll_lease_until = ?, last_attempt_at = ?, updated_at = ?
          WHERE connector_id = ? AND status = 'connected' AND (poll_lease_until IS NULL OR poll_lease_until <= ?)`)
          .run(leaseId, leaseUntil, at, at, candidate.connector_id, at);
        if (update.changes !== 1) return null;
        return db.prepare('SELECT * FROM gmail_connector_credentials WHERE connector_id = ?').get(candidate.connector_id);
      }).immediate();
      if (!credential) return { state: 'idle', processed: 0, duplicates: 0, errors: 0, coverage: 'unknown' };
      const principal = requireAccountHolder(db, { userId: credential.owner_id, householdId: credential.household_id });
      const counters = { processed: 0, duplicates: 0, errors: 0, bytes: 0 };
      let successfulRead = false;
      try {
        assertCurrentPollAuthorization(db, principal, credential, leaseId);
        let bundle = readTokenBundle(principal, credential);
        if (Date.parse(bundle.accessTokenExpiresAt) <= Date.parse(at) + 60_000) {
          bundle = await refreshBundle(principal, credential, leaseId, bundle, at);
        }
        if (!bundle.mailboxEmailAddress) {
          let profile;
          try {
            profile = await profileMail.getProfile(bundle.accessToken);
          } catch (error) {
            if (error instanceof GmailSourceError && error.code === 'oauth_token_expired') {
              bundle.accessTokenExpiresAt = at;
              bundle = await refreshBundle(principal, credential, leaseId, bundle, at);
              try { profile = await profileMail.getProfile(bundle.accessToken); }
              catch (retryError) {
                if (retryError instanceof GmailSourceError && ['oauth_token_expired', 'oauth_scope_or_account_denied'].includes(retryError.code)) {
                  markReauthorizationRequired(principal, credential, leaseId, at);
                  throw new GmailOAuthError('gmail_reauthorization_required', { status: 401 });
                }
                throw retryError;
              }
            } else if (error instanceof GmailSourceError && error.code === 'oauth_scope_or_account_denied') {
              markReauthorizationRequired(principal, credential, leaseId, at);
              throw new GmailOAuthError('gmail_reauthorization_required', { status: 403 });
            } else throw error;
          }
          bundle.mailboxEmailAddress = normalizeMailboxAddress(profile?.emailAddress);
          const otherSources = db.prepare(`SELECT g.* FROM gmail_connector_credentials g
            WHERE g.household_id = ? AND g.owner_id = ? AND g.status = 'connected' AND g.connector_id != ?`)
            .all(principal.householdId, principal.userId, credential.connector_id);
          for (const other of otherSources) {
            const otherAddress = openBundle(cryptor, other).mailboxEmailAddress;
            if (otherAddress === bundle.mailboxEmailAddress) {
              throw new GmailOAuthError('gmail_mailbox_already_connected', { status: 409 });
            }
          }
          persistBundle(principal, credential, leaseId, bundle, at);
        }
        bundle = await retryDueAutomaticPurchaseReviews(principal, credential, leaseId, bundle, at, counters, maxBytes);
        if (bundle.pendingMessageIds.length === 0) {
          if (bundle.fullBackfillRequired && bundle.pageToken !== null) {
            // The old page token predates round-start tracking. Start a safe
            // full pass rather than guessing which messages it may have skipped.
            bundle.pageToken = null;
            bundle.nextPageToken = null;
          }
          if (bundle.scanStartedAt === null) bundle.scanStartedAt = at;
          persistBundle(principal, credential, leaseId, bundle, at);
          const query = queryAfterCursor(bundle);
          let page;
          try {
            page = await mail.listMessages(bundle.accessToken, { query, pageToken: bundle.pageToken, maxResults: maxMessages });
          } catch (error) {
            if (error instanceof GmailSourceError && error.code === 'oauth_token_expired') {
              bundle.accessTokenExpiresAt = at;
              bundle = await refreshBundle(principal, credential, leaseId, bundle, at);
              try {
                page = await mail.listMessages(bundle.accessToken, { query, pageToken: bundle.pageToken, maxResults: maxMessages });
              } catch (retryError) {
                if (retryError instanceof GmailSourceError && ['oauth_token_expired', 'oauth_scope_or_account_denied'].includes(retryError.code)) {
                  markReauthorizationRequired(principal, credential, leaseId, at);
                  throw new GmailOAuthError('gmail_reauthorization_required', { status: 401 });
                }
                throw retryError;
              }
            } else if (error instanceof GmailSourceError && error.code === 'oauth_scope_or_account_denied') {
              markReauthorizationRequired(principal, credential, leaseId, at);
              throw new GmailOAuthError('gmail_reauthorization_required', { status: 403 });
            } else throw error;
          }
          bundle.pendingMessageIds = page.messages.map((message) => message.id);
          bundle.nextPageToken = page.nextPageToken;
          bundle.pendingOffset = 0;
          if (bundle.pendingMessageIds.length === 0) {
            bundle.pageToken = bundle.nextPageToken;
            bundle.nextPageToken = null;
            if (bundle.pageToken === null && bundle.scanStartedAt !== null) {
              bundle.completedAfter = Math.floor(Date.parse(bundle.scanStartedAt) / 1000);
              bundle.scanStartedAt = null;
              bundle.fullBackfillRequired = false;
            }
          }
          persistBundle(principal, credential, leaseId, bundle, at);
        }
        let processedInThisPage = 0;
        while (bundle.pendingOffset < bundle.pendingMessageIds.length && processedInThisPage < maxMessages) {
          assertCurrentPollAuthorization(db, principal, credential, leaseId);
          const messageId = bundle.pendingMessageIds[bundle.pendingOffset];
          const prior = db.prepare(`SELECT content_sha256 FROM gmail_message_imports WHERE source_account_id = ? AND source_message_id = ?`)
            .get(credential.source_account_id, messageId);
          if (prior) {
            counters.duplicates += 1;
            advanceCursor(principal, credential, leaseId, bundle, at);
            processedInThisPage += 1;
            continue;
          }
          let raw;
          try {
            raw = await mail.getRawMessage(bundle.accessToken, messageId);
          } catch (error) {
            if (error instanceof GmailSourceError && error.code === 'oauth_token_expired') {
              bundle.accessTokenExpiresAt = at;
              bundle = await refreshBundle(principal, credential, leaseId, bundle, at);
              try { raw = await mail.getRawMessage(bundle.accessToken, messageId); }
              catch (retryError) {
                if (retryError instanceof GmailSourceError && ['oauth_token_expired', 'oauth_scope_or_account_denied'].includes(retryError.code)) {
                  markReauthorizationRequired(principal, credential, leaseId, at);
                  throw new GmailOAuthError('gmail_reauthorization_required', { status: 401 });
                }
                throw retryError;
              }
            } else if (error instanceof GmailSourceError && error.code === 'oauth_scope_or_account_denied') {
              markReauthorizationRequired(principal, credential, leaseId, at);
              throw new GmailOAuthError('gmail_reauthorization_required', { status: 403 });
            } else if (error instanceof GmailSourceError && error.code === 'source_message_missing') {
              const missingHash = sha256(`unavailable:${credential.source_account_id}:${messageId}`);
              persistMessagePreview(principal, credential, { messageId, contentHash: missingHash, sizeBytes: 0, errorCode: 'source_message_missing', now: at });
              counters.errors += 1;
              advanceCursor(principal, credential, leaseId, bundle, at);
              processedInThisPage += 1;
              continue;
            } else throw error;
          }
          try {
            if (raw.sizeBytes > maxBytes) {
              const digest = createHash('sha256').update(raw.bytes).digest('hex');
              persistMessagePreview(principal, credential, { messageId, contentHash: digest, sizeBytes: raw.sizeBytes, errorCode: 'message_exceeds_poll_limit', now: at });
              counters.errors += 1;
              advanceCursor(principal, credential, leaseId, bundle, at);
              processedInThisPage += 1;
              continue;
            }
            if (counters.bytes + raw.sizeBytes > maxBytes) break;
            const contentHash = createHash('sha256').update(raw.bytes).digest('hex');
            let preview;
            let parserErrorCode = null;
            try { preview = await makePreview(raw.bytes, credential.source_account_id, messageId, at); }
            catch (error) {
              parserErrorCode = typeof error?.code === 'string' && SAFE_CODE.test(error.code) ? error.code : 'email_preview_failed';
            }
            assertCurrentPollAuthorization(db, principal, credential, leaseId);
            const saved = persistMessagePreview(principal, credential, {
              messageId, contentHash, sizeBytes: raw.sizeBytes, preview, errorCode: parserErrorCode,
              providerTimestamp: gmailReceivedInstant(raw.internalDate), now: at,
            });
            if (!saved.duplicate && saved.state === 'preview' && preview) {
              await automaticallyCreatePurchaseReview(principal, credential, leaseId, {
                importBatchId: saved.importBatchId,
                sourceMessageId: messageId,
              }, preview, raw.bytes, contentHash, at);
              await automaticallyCaptureEventObservation(principal, credential, leaseId, {
                importBatchId: saved.importBatchId,
                sourceMessageId: messageId,
              }, preview, raw.bytes, at);
            }
            if (saved.duplicate) counters.duplicates += 1;
            else if (saved.state === 'failed') counters.errors += 1;
            else counters.processed += 1;
            counters.bytes += raw.sizeBytes;
            advanceCursor(principal, credential, leaseId, bundle, at);
            processedInThisPage += 1;
          } finally {
            raw.bytes.fill(0);
          }
        }
        await automaticallyCorrelateEventOrders(principal, credential, leaseId, at);
        await automaticallyCorrelateReturnReceipts(principal, credential, leaseId, at);
        successfulRead = counters.errors === 0;
        return { state: 'completed', ...counters, coverage: 'unknown' };
      } finally {
        releaseLease(credential, leaseId, at, successfulRead);
      }
    },
  });
}

async function revokeGoogleToken(fetchImpl, token) {
  if (!TOKEN_VALUE.test(token ?? '')) return 'unconfirmed';
  try {
    const response = await fetchImpl(REVOKE_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    const bytes = await responseBytes(response, 8 * 1024);
    bytes.fill(0);
    return response.ok ? 'confirmed' : 'unconfirmed';
  } catch {
    return 'unconfirmed';
  }
}
