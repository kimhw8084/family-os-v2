import { createHash, randomUUID } from 'node:crypto';
import { NotFoundError, registerEntity, resolvePrincipal } from '../authz/index.mjs';
import { parseEnvelope, serializeEnvelope } from '../crypto/index.mjs';
import { changeConnectorState } from '../sources/index.mjs';

export const PLAID_DISCLOSURE_VERSION = 'plaid-transactions-trial-v1';
export const PLAID_DISCLOSURE_TEXT = Object.freeze([
  'This optional connection uses Plaid Production to read transaction observations for financial accounts you choose.',
  'It is available only if you personally verified that your Plaid account is on the free Trial plan and accepted Plaid’s terms.',
  'The Trial is limited to ten created Items across this installation. Removing a connection does not restore a slot.',
  'Do not upgrade to a paid plan. Family OS will not request or store your institution password and will not submit payments or other financial actions.',
  'Transaction observations may be delayed or incomplete. Coverage remains unknown until account and date ranges are reconciled.',
  'Disconnecting stops local polling immediately; a queued worker removes the Plaid Item and then erases the local access token.',
]);

const PLAID_ORIGIN = 'https://production.plaid.com';
const API_PATHS = new Set([
  '/link/token/create', '/link/token/get', '/item/public_token/exchange',
  '/transactions/sync', '/item/remove',
]);
const TOKEN_PURPOSE = 'plaid_item_credentials';
const LINK_PURPOSE = 'plaid_link_session';
const SCHEMA_VERSION = 1;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const MAX_SYNC_PAGES = 100;
const MAX_SYNC_TRANSACTIONS = 50_000;
const POLL_INTERVAL_MS = 4 * 60 * 60 * 1000;
const LEASE_MS = 2 * 60 * 1000;
const SAFE_DETAIL = /^[a-z0-9_]{1,64}$/;
const OPAQUE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,179}$/;
const ISO_CURRENCY = /^[A-Z]{3}$/;
const SUPPORTED_CURRENCIES = new Set(Intl.supportedValuesOf('currency'));

export class PlaidTransactionsError extends Error {
  constructor(code = 'plaid_connector_unavailable', { status = 503, retryable = false } = {}) {
    super('Plaid issuer transaction source is unavailable.');
    this.name = 'PlaidTransactionsError';
    this.code = SAFE_DETAIL.test(code) ? code : 'plaid_connector_unavailable';
    this.status = status;
    this.retryable = retryable;
  }
}

function validTimestamp(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) && Number.isFinite(Date.parse(value));
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

function providerText(value, maxLength) {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return clean ? clean.slice(0, maxLength) : null;
}

function currencyExponent(code) {
  if (typeof code !== 'string' || !ISO_CURRENCY.test(code) || !SUPPORTED_CURRENCIES.has(code)) return null;
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits;
  } catch { return null; }
}

function canonicalDecimal(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1_000_000_000_000) {
    throw new PlaidTransactionsError('plaid_transaction_amount_invalid', { status: 422 });
  }
  const source = value.toString().toLowerCase();
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(source);
  if (!match) throw new PlaidTransactionsError('plaid_transaction_amount_invalid', { status: 422 });
  const [, sign, whole, fraction = '', exponentText = '0'] = match;
  const exponent = Number(exponentText);
  if (!Number.isInteger(exponent) || Math.abs(exponent) > 12) throw new PlaidTransactionsError('plaid_transaction_amount_invalid', { status: 422 });
  const digits = `${whole}${fraction}`.replace(/^0+(?=\d)/, '');
  const scale = fraction.length - exponent;
  let normalized;
  if (scale <= 0) normalized = digits + '0'.repeat(-scale);
  else if (scale >= digits.length) normalized = `0.${'0'.repeat(scale - digits.length)}${digits}`;
  else normalized = `${digits.slice(0, digits.length - scale)}.${digits.slice(digits.length - scale)}`;
  const [intPart, fractionPart = ''] = normalized.split('.');
  const trimmedFraction = fractionPart.replace(/0+$/, '');
  const unsigned = trimmedFraction ? `${intPart}.${trimmedFraction}` : intPart;
  const result = `${sign && !/^0(?:\.0*)?$/.test(unsigned) ? '-' : ''}${unsigned}`;
  if (result.length > 48) throw new PlaidTransactionsError('plaid_transaction_amount_invalid', { status: 422 });
  return result;
}

export function plaidAmountToMinorUnits(amount, currency) {
  const amountDecimal = canonicalDecimal(amount);
  const exponent = currencyExponent(currency);
  if (exponent === null) return { amountDecimal, amountMinor: null, minorUnitExponent: null };
  const negative = amountDecimal.startsWith('-');
  const unsigned = negative ? amountDecimal.slice(1) : amountDecimal;
  const [whole, fraction = ''] = unsigned.split('.');
  if (fraction.length > exponent) throw new PlaidTransactionsError('plaid_transaction_precision_unsupported', { status: 422 });
  const scale = 10n ** BigInt(exponent);
  const paddedFraction = fraction.padEnd(exponent, '0');
  const minor = BigInt(whole) * scale + BigInt(paddedFraction || '0');
  const signed = negative ? -minor : minor;
  if (signed > BigInt(Number.MAX_SAFE_INTEGER) || signed < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new PlaidTransactionsError('plaid_transaction_amount_out_of_range', { status: 422 });
  }
  return { amountDecimal, amountMinor: Number(signed), minorUnitExponent: exponent };
}

export function normalizePlaidTransaction(raw, accountById = new Map()) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
      typeof raw.transaction_id !== 'string' || !OPAQUE_ID.test(raw.transaction_id) ||
      typeof raw.account_id !== 'string' || !OPAQUE_ID.test(raw.account_id) || typeof raw.pending !== 'boolean') {
    throw new PlaidTransactionsError('plaid_transaction_shape_invalid', { status: 422 });
  }
  const currency = typeof raw.iso_currency_code === 'string' && ISO_CURRENCY.test(raw.iso_currency_code) ? raw.iso_currency_code : null;
  const amount = plaidAmountToMinorUnits(raw.amount, currency);
  const account = accountById.get(raw.account_id) ?? null;
  return Object.freeze({
    transactionId: raw.transaction_id,
    accountId: raw.account_id,
    accountName: providerText(account?.official_name ?? account?.name, 160),
    accountMask: typeof account?.mask === 'string' && /^[A-Za-z0-9* -]{1,16}$/.test(account.mask) ? account.mask : null,
    accountType: providerText(account?.type, 32),
    accountSubtype: providerText(account?.subtype, 48),
    ...amount,
    currency,
    transactionName: providerText(raw.name, 240),
    merchantName: providerText(raw.merchant_name, 160),
    transactionDate: validDate(raw.date),
    authorizedDate: validDate(raw.authorized_date),
    pending: raw.pending,
    pendingTransactionId: typeof raw.pending_transaction_id === 'string' && OPAQUE_ID.test(raw.pending_transaction_id)
      ? raw.pending_transaction_id : null,
  });
}

/**
 * Return a review-only annual-fee signal for an explicitly described, posted
 * card debit. Plaid Transactions uses positive amounts for money leaving the
 * account; the signal does not confirm a card mapping or create ledger state.
 * https://plaid.com/docs/api/products/transactions/
 */
export function classifyPlaidReviewSignal({ accountType, amountMinor, transactionName, pending, state } = {}) {
  if (accountType !== 'credit' || !Number.isSafeInteger(amountMinor) || amountMinor <= 0 ||
      pending !== false || state !== 'active' || typeof transactionName !== 'string') return null;
  const description = transactionName.replace(/\s+/g, ' ').trim().toUpperCase();
  if (!/(?:^|[^A-Z0-9])ANNUAL(?:\s+(?:CARD|MEMBERSHIP))?\s+FEE(?:$|[^A-Z0-9])/.test(description) ||
      /(?:^|[^A-Z0-9])(?:CREDIT|REFUND|REVERSAL|REVERSED|WAIVED|ADJUSTMENT)(?:$|[^A-Z0-9])/.test(description)) return null;
  return Object.freeze({
    kind: 'possible_annual_fee',
    matchBasis: 'explicit_annual_fee_transaction_description',
    status: 'unverified',
    reviewRequired: true,
    canonicalLedgerEffect: false,
  });
}

async function readJsonBounded(response) {
  const length = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(length) && length > MAX_RESPONSE_BYTES) throw new PlaidTransactionsError('plaid_response_too_large', { status: 502 });
  const reader = response.body?.getReader?.();
  if (!reader) throw new PlaidTransactionsError('plaid_response_invalid', { status: 502 });
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      for (const chunk of chunks) chunk.fill(0);
      value.fill(0);
      throw new PlaidTransactionsError('plaid_response_too_large', { status: 502 });
    }
    chunks.push(Buffer.from(value));
  }
  const bytes = Buffer.concat(chunks, total);
  try {
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid');
    return value;
  } catch { throw new PlaidTransactionsError('plaid_response_invalid', { status: 502 }); }
  finally { bytes.fill(0); for (const chunk of chunks) chunk.fill(0); }
}

function normalizedPlaidErrorCode(value) {
  if (typeof value !== 'string') return 'plaid_request_failed';
  const code = value.toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 64);
  return SAFE_DETAIL.test(code) ? code : 'plaid_request_failed';
}

export function createPlaidTransactionsClient({ clientId, secret, fetchImpl = globalThis.fetch, timeoutMs = 10_000 } = {}) {
  if (typeof clientId !== 'string' || clientId.length < 1 || clientId.length > 256 || /[\u0000-\u001f\u007f]/.test(clientId) ||
      typeof secret !== 'string' || secret.length < 8 || secret.length > 512 || /[\u0000-\u001f\u007f]/.test(secret) ||
      typeof fetchImpl !== 'function' || !Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 30_000) {
    throw new PlaidTransactionsError('plaid_configuration_invalid', { status: 503 });
  }
  async function post(path, payload) {
    if (!API_PATHS.has(path)) throw new PlaidTransactionsError('plaid_path_not_allowed', { status: 500 });
    let response;
    try {
      response = await fetchImpl(`${PLAID_ORIGIN}${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'PLAID-CLIENT-ID': clientId,
          'PLAID-SECRET': secret,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'error',
      });
    } catch {
      throw new PlaidTransactionsError('plaid_network_failed', { status: 502, retryable: true });
    }
    const body = await readJsonBounded(response);
    if (!response.ok) {
      const status = response.status === 401 ? 503 : response.status === 429 ? 503 : 502;
      throw new PlaidTransactionsError(normalizedPlaidErrorCode(body.error_code), { status, retryable: status === 503 });
    }
    return body;
  }
  return Object.freeze({
    linkTokenCreate: (input) => post('/link/token/create', input),
    linkTokenGet: (input) => post('/link/token/get', input),
    exchangePublicToken: (input) => post('/item/public_token/exchange', input),
    transactionsSync: (input) => post('/transactions/sync', input),
    removeItem: (input) => post('/item/remove', input),
  });
}

export function plaidConfigurationFromEnvironment(environment = process.env) {
  const clientId = environment?.FAMILY_OS_PLAID_CLIENT_ID;
  const secret = environment?.FAMILY_OS_PLAID_SECRET;
  const redirectUri = environment?.FAMILY_OS_PLAID_REDIRECT_URI;
  const originText = environment?.FAMILY_OS_ORIGIN || 'http://localhost:3000';
  if (typeof clientId !== 'string' || clientId.length < 1 || clientId.length > 256 || /[\u0000-\u001f\u007f]/.test(clientId) ||
      typeof secret !== 'string' || secret.length < 8 || secret.length > 512 || /[\u0000-\u001f\u007f]/.test(secret)) return null;
  let origin;
  let redirect;
  try { origin = new URL(originText); redirect = new URL(redirectUri); } catch { return null; }
  const localHttp = origin.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  if (!['https:', 'http:'].includes(origin.protocol) || (!localHttp && origin.protocol !== 'https:') ||
      origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash ||
      redirect.origin !== origin.origin || redirect.username || redirect.password || redirect.search || redirect.hash ||
      redirect.pathname !== '/api/connectors/plaid/oauth-return' || (redirect.protocol !== 'https:' && !localHttp)) return null;
  return Object.freeze({ clientId, secret, redirectUri: redirect.toString(), expectedOrigin: origin.origin });
}

function resolveOwner(db, input) {
  try {
    return resolvePrincipal(db, {
      userId: input?.userId,
      householdId: input?.householdId,
      sessionEpoch: input?.sessionEpoch,
    });
  } catch { throw new NotFoundError(); }
}

function payloadContext(principal, recordRef, purpose) {
  return { purpose, householdId: principal.householdId, ownerId: principal.userId, recordRef, schemaVersion: SCHEMA_VERSION };
}

function sealPayload(cryptor, payload, context) {
  return serializeEnvelope(cryptor.sealJson(payload, context));
}

function openPayload(cryptor, value, context) {
  try {
    if (typeof value !== 'string' || value.length > 262_144) throw new Error('invalid');
    return cryptor.openJson(parseEnvelope(value), context);
  } catch { throw new PlaidTransactionsError('plaid_encrypted_payload_invalid', { status: 503 }); }
}

function validateItemBundle(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).sort().join(',') !== 'accessToken,cursor,itemId' ||
      typeof value.accessToken !== 'string' || value.accessToken.length < 8 || value.accessToken.length > 2048 ||
      typeof value.itemId !== 'string' || !OPAQUE_ID.test(value.itemId) ||
      (value.cursor !== null && (typeof value.cursor !== 'string' || value.cursor.length > 4096))) {
    throw new PlaidTransactionsError('plaid_token_bundle_invalid', { status: 503 });
  }
  return value;
}

function safeHostedLinkUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'secure.plaid.com' && url.pathname.startsWith('/hl/') &&
      !url.username && !url.password && !url.search && !url.hash ? url.toString() : null;
  } catch { return null; }
}

function apiErrorCode(error) {
  return error instanceof PlaidTransactionsError ? error.code : 'plaid_task_failed';
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function latestDisclosure(db, principal, sessionRef) {
  return db.prepare(`SELECT disclosure_version AS disclosureVersion, trial_status_owner_verified AS trialVerified,
      no_upgrade_owner_confirmed AS noUpgradeConfirmed
    FROM plaid_disclosure_consents WHERE session_ref = ? AND household_id = ? AND owner_id = ?
    ORDER BY accepted_at DESC, disclosure_consent_id DESC LIMIT 1`).get(sessionRef, principal.householdId, principal.userId);
}

function assertCurrentAuthorization(db, credential, now) {
  const row = db.prepare(`SELECT c.status AS connectorStatus, a.enabled, m.status AS membershipStatus
    FROM plaid_connector_credentials p
    JOIN source_connectors c ON c.connector_id = p.connector_id
    JOIN source_accounts a ON a.source_account_id = p.source_account_id
    JOIN household_memberships m ON m.household_id = p.household_id AND m.user_id = p.owner_id
    JOIN consents consent ON consent.resource_ref = c.entity_ref AND consent.household_id = p.household_id
      AND consent.user_id = p.owner_id AND consent.consent_type = 'source_connector' AND consent.revoked_at IS NULL
    JOIN plaid_disclosure_consents d ON d.session_ref = p.session_ref AND d.household_id = p.household_id AND d.owner_id = p.owner_id
      AND d.disclosure_version = ? AND d.trial_status_owner_verified = 1 AND d.no_upgrade_owner_confirmed = 1
      AND d.disclosure_consent_id = (SELECT latest.disclosure_consent_id FROM plaid_disclosure_consents latest
        WHERE latest.session_ref = p.session_ref ORDER BY latest.accepted_at DESC, latest.disclosure_consent_id DESC LIMIT 1)
    WHERE p.connector_id = ? AND p.household_id = ? AND p.owner_id = ? AND p.status = 'connected'`).get(
    PLAID_DISCLOSURE_VERSION, credential.connector_id, credential.household_id, credential.owner_id);
  if (!row || !['consented', 'healthy', 'degraded', 'stale'].includes(row.connectorStatus) || row.enabled !== 1 || row.membershipStatus !== 'active') {
    throw new PlaidTransactionsError('plaid_source_authorization_changed', { status: 403 });
  }
  return true;
}

function encryptLinkSession(cryptor, principal, sessionRef, linkToken, expiration) {
  return sealPayload(cryptor, { expiration, linkToken }, payloadContext(principal, sessionRef, LINK_PURPOSE));
}

function openLinkSession(cryptor, row) {
  const value = openPayload(cryptor, row.encrypted_link_token_json,
    payloadContext({ householdId: row.household_id, userId: row.owner_id }, row.session_ref, LINK_PURPOSE));
  if (!value || Object.keys(value).sort().join(',') !== 'expiration,linkToken' ||
      typeof value.linkToken !== 'string' || value.linkToken.length < 8 || value.linkToken.length > 2048 ||
      !validTimestamp(value.expiration)) throw new PlaidTransactionsError('plaid_link_session_invalid', { status: 503 });
  return value;
}

function accountMapFromPages(pages) {
  const map = new Map();
  for (const page of pages) {
    if (!Array.isArray(page.accounts)) continue;
    for (const account of page.accounts) {
      if (typeof account?.account_id === 'string' && OPAQUE_ID.test(account.account_id)) map.set(account.account_id, account);
    }
  }
  return map;
}

export async function collectPlaidSyncPages(client, { accessToken, cursor, maxPages = MAX_SYNC_PAGES, maxTransactions = MAX_SYNC_TRANSACTIONS } = {}) {
  if (!client || typeof client.transactionsSync !== 'function' || typeof accessToken !== 'string' ||
      (cursor !== null && cursor !== undefined && (typeof cursor !== 'string' || cursor.length > 4096)) ||
      !Number.isInteger(maxPages) || maxPages < 1 || maxPages > 200 || !Number.isInteger(maxTransactions) || maxTransactions < 1) {
    throw new PlaidTransactionsError('plaid_sync_arguments_invalid', { status: 400 });
  }
  const startingCursor = cursor ?? null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const pages = [];
    let nextCursor = startingCursor;
    let hasMore = true;
    let changeCount = 0;
    try {
      for (let pageNo = 0; hasMore; pageNo += 1) {
        if (pageNo >= maxPages) throw new PlaidTransactionsError('plaid_sync_page_limit', { status: 502 });
        const page = await client.transactionsSync({ access_token: accessToken, cursor: nextCursor ?? undefined, count: 500 });
        if (!page || typeof page !== 'object' || typeof page.has_more !== 'boolean' || typeof page.next_cursor !== 'string' || page.next_cursor.length > 4096 ||
            !Array.isArray(page.added) || !Array.isArray(page.modified) || !Array.isArray(page.removed)) {
          throw new PlaidTransactionsError('plaid_sync_response_invalid', { status: 502 });
        }
        if (page.has_more && page.next_cursor === nextCursor) throw new PlaidTransactionsError('plaid_sync_cursor_stalled', { status: 502 });
        pages.push(page);
        changeCount += page.added.length + page.modified.length + page.removed.length;
        if (changeCount > maxTransactions) throw new PlaidTransactionsError('plaid_sync_transaction_limit', { status: 502 });
        nextCursor = page.next_cursor;
        hasMore = page.has_more;
      }
      return Object.freeze({ pages, cursor: nextCursor });
    } catch (error) {
      if (error instanceof PlaidTransactionsError && error.code === 'transactions_sync_mutation_during_pagination' && attempt < 2) continue;
      throw error;
    }
  }
  throw new PlaidTransactionsError('plaid_sync_retry_exhausted', { status: 502, retryable: true });
}

function validAmountOrNull(raw) {
  const currency = typeof raw.iso_currency_code === 'string' && ISO_CURRENCY.test(raw.iso_currency_code) ? raw.iso_currency_code : null;
  return { currency, ...plaidAmountToMinorUnits(raw.amount, currency) };
}

function insertOrUpdateObservation(db, source, tx, now) {
  const accountById = new Map(source.accounts ?? []);
  if (!accountById.has(tx.account_id)) {
    const previous = db.prepare(`SELECT account_name AS name, account_mask AS mask, account_type AS type, account_subtype AS subtype
      FROM plaid_transaction_observations WHERE source_account_id = ? AND provider_account_id = ?
      ORDER BY observed_at DESC, observation_ref DESC LIMIT 1`).get(source.source_account_id, tx.account_id);
    if (previous) accountById.set(tx.account_id, previous);
  }
  const normalized = normalizePlaidTransaction(tx, accountById);
  db.prepare(`INSERT INTO plaid_transaction_observations (
      observation_ref, source_account_id, household_id, owner_id, provider_transaction_id, provider_account_id,
      account_name, account_mask, account_type, account_subtype, amount_minor, amount_source_decimal,
      minor_unit_exponent, currency, transaction_name, merchant_name, transaction_date, authorized_date,
      pending, pending_transaction_id, state, observed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)
    ON CONFLICT(source_account_id, provider_transaction_id) DO UPDATE SET
      provider_account_id = excluded.provider_account_id, account_name = excluded.account_name,
      account_mask = excluded.account_mask, account_type = excluded.account_type, account_subtype = excluded.account_subtype,
      amount_minor = excluded.amount_minor, amount_source_decimal = excluded.amount_source_decimal,
      minor_unit_exponent = excluded.minor_unit_exponent, currency = excluded.currency,
      transaction_name = excluded.transaction_name, merchant_name = excluded.merchant_name,
      transaction_date = excluded.transaction_date, authorized_date = excluded.authorized_date,
      pending = excluded.pending, pending_transaction_id = excluded.pending_transaction_id,
      state = 'active', observed_at = excluded.observed_at`)
    .run(randomUUID(), source.source_account_id, source.household_id, source.owner_id,
      normalized.transactionId, normalized.accountId, normalized.accountName, normalized.accountMask,
      normalized.accountType, normalized.accountSubtype, normalized.amountMinor, normalized.amountDecimal,
      normalized.minorUnitExponent, normalized.currency, normalized.transactionName, normalized.merchantName,
      normalized.transactionDate, normalized.authorizedDate, normalized.pending ? 1 : 0,
      normalized.pendingTransactionId, now);
}

function markRemovedObservation(db, source, removed, now) {
  if (!removed || typeof removed.transaction_id !== 'string' || !OPAQUE_ID.test(removed.transaction_id)) {
    throw new PlaidTransactionsError('plaid_removed_transaction_invalid', { status: 502 });
  }
  db.prepare(`INSERT INTO plaid_transaction_observations (
      observation_ref, source_account_id, household_id, owner_id, provider_transaction_id, amount_source_decimal,
      state, observed_at)
    VALUES (?, ?, ?, ?, ?, NULL, 'removed', ?)
    ON CONFLICT(source_account_id, provider_transaction_id) DO UPDATE SET state = 'removed', observed_at = excluded.observed_at`)
    .run(randomUUID(), source.source_account_id, source.household_id, source.owner_id, removed.transaction_id, now);
}

function createConnectorAndCredential(db, cryptor, principal, session, slotNo, exchange, institution, now) {
  if (!exchange || typeof exchange.access_token !== 'string' || exchange.access_token.length < 8 || exchange.access_token.length > 2048 ||
      typeof exchange.item_id !== 'string' || !OPAQUE_ID.test(exchange.item_id)) {
    throw new PlaidTransactionsError('plaid_exchange_response_invalid', { status: 502 });
  }
  const connectorId = randomUUID();
  const sourceAccountId = randomUUID();
  const entityConnector = connectorId;
  const entityAccount = sourceAccountId;
  const sourceIdentity = `src_plaid_${randomUUID().replaceAll('-', '')}`;
  const institutionName = providerText(institution?.name, 120);
  const displayHint = institutionName ? `Plaid · ${institutionName}` : 'Plaid transaction source';
  const payload = sealPayload(cryptor, { accessToken: exchange.access_token, cursor: null, itemId: exchange.item_id },
    payloadContext(principal, connectorId, TOKEN_PURPOSE));
  const create = db.transaction(() => {
    registerEntity(db, principal, { entityRef: entityConnector, moduleId: 'platform', entityType: 'source_connector', now });
    const scope = JSON.stringify({ provider: 'plaid-transactions', authorizationKind: 'owner_oauth', capabilities: ['issuer.transaction.read'] });
    db.prepare(`INSERT INTO consents (consent_id, household_id, user_id, consent_type, resource_ref, scope_json, granted_at, created_at)
      VALUES (?, ?, ?, 'source_connector', ?, ?, ?, ?)`).run(randomUUID(), principal.householdId, principal.userId, entityConnector, scope, now, now);
    db.prepare(`INSERT INTO source_connectors (connector_id, entity_ref, provider, authorization_kind, capabilities_json,
      credential_key_ref, permitted_use_ref, cost_minor, status, created_at, updated_at)
      VALUES (?, ?, 'plaid-transactions', 'owner_oauth', ?, NULL, 'plaid_transactions_trial', 0, 'consented', ?, ?)`)
      .run(connectorId, entityConnector, JSON.stringify(['issuer.transaction.read']), now, now);
    registerEntity(db, principal, { entityRef: entityAccount, moduleId: 'platform', entityType: 'source_account', now });
    db.prepare(`INSERT INTO source_accounts (source_account_id, entity_ref, connector_id, source_identity, display_hint, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(sourceAccountId, entityAccount, connectorId, sourceIdentity, displayHint, now, now);
    db.prepare(`INSERT INTO plaid_connector_credentials (connector_id, source_account_id, session_ref, household_id, owner_id,
      encrypted_token_bundle_json, status, trial_slot_no, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'connected', ?, ?, ?)`)
      .run(connectorId, sourceAccountId, session.session_ref, principal.householdId, principal.userId, payload, slotNo, now, now);
    db.prepare(`UPDATE plaid_trial_item_slots SET state = 'consumed', updated_at = ? WHERE slot_no = ? AND state = 'reserved'`)
      .run(now, slotNo);
    db.prepare(`UPDATE plaid_link_sessions SET state = 'completed', encrypted_link_token_json = NULL, processing_lease_id = NULL,
      processing_lease_until = NULL, detail_code = NULL, updated_at = ? WHERE session_ref = ? AND state = 'pending'`)
      .run(now, session.session_ref);
    db.prepare(`UPDATE source_connectors SET status = 'consented', updated_at = ? WHERE connector_id = ?`)
      .run(now, connectorId);
  });
  create.immediate();
  return { connectorId, sourceAccountId, status: 'connected', coverage: 'unknown' };
}

export function createPlaidTransactionsService(db, {
  clientConfig = null,
  cryptor,
  fetchImpl = globalThis.fetch,
  client = null,
  expectedOrigin = null,
  minPollIntervalMs = POLL_INTERVAL_MS,
  clock = () => new Date().toISOString(),
} = {}) {
  if (!db?.prepare) throw new TypeError('An initialized SQLite database is required');
  if (typeof cryptor?.sealJson !== 'function' || typeof cryptor?.openJson !== 'function') {
    throw new PlaidTransactionsError('plaid_encryption_unavailable', { status: 503 });
  }
  if (!Number.isInteger(minPollIntervalMs) || minPollIntervalMs < 0 || minPollIntervalMs > 24 * 60 * 60 * 1000) throw new RangeError('Invalid Plaid poll interval');
  let configured = null;
  if (clientConfig && typeof clientConfig === 'object') {
    const config = plaidConfigurationFromEnvironment({
      FAMILY_OS_PLAID_CLIENT_ID: clientConfig.clientId,
      FAMILY_OS_PLAID_SECRET: clientConfig.secret,
      FAMILY_OS_PLAID_REDIRECT_URI: clientConfig.redirectUri,
      FAMILY_OS_ORIGIN: expectedOrigin ?? clientConfig.expectedOrigin,
    });
    if (config) configured = config;
  }
  const plaidClient = client ?? (configured ? createPlaidTransactionsClient({
    clientId: configured.clientId, secret: configured.secret, fetchImpl,
  }) : null);

  function requireConfigured() {
    if (!configured || !plaidClient) throw new PlaidTransactionsError('plaid_not_configured', { status: 503 });
  }

  function getOwnedSession(principal, sessionRef) {
    if (typeof sessionRef !== 'string' || !/^[0-9a-f-]{36}$/i.test(sessionRef)) throw new PlaidTransactionsError('plaid_session_not_found', { status: 404 });
    const row = db.prepare(`SELECT * FROM plaid_link_sessions WHERE session_ref = ? AND household_id = ? AND owner_id = ?`)
      .get(sessionRef, principal.householdId, principal.userId);
    if (!row) throw new NotFoundError();
    return row;
  }

  async function startLink(principalInput, {
    confirmed = false,
    disclosureVersion,
    trialStatusOwnerVerified = false,
    noUpgradeOwnerConfirmed = false,
    now = clock(),
  } = {}) {
    const principal = resolveOwner(db, principalInput);
    if (confirmed !== true) throw new PlaidTransactionsError('plaid_owner_confirmation_required', { status: 400 });
    if (disclosureVersion !== PLAID_DISCLOSURE_VERSION) throw new PlaidTransactionsError('plaid_disclosure_required', { status: 400 });
    if (trialStatusOwnerVerified !== true || noUpgradeOwnerConfirmed !== true) {
      throw new PlaidTransactionsError('plaid_trial_attestation_required', { status: 400 });
    }
    if (!validTimestamp(now)) throw new PlaidTransactionsError('plaid_time_invalid', { status: 400 });
    requireConfigured();
    const sessionRef = randomUUID();
    let slotNo = null;
    const reserve = db.transaction(() => {
      const alreadyPending = db.prepare(`SELECT 1 FROM plaid_link_sessions WHERE household_id = ? AND owner_id = ? AND state IN ('creating', 'pending')`).get(principal.householdId, principal.userId);
      if (alreadyPending) throw new PlaidTransactionsError('plaid_link_already_pending', { status: 409 });
      const used = new Set(db.prepare(`SELECT slot_no AS slotNo FROM plaid_trial_item_slots`).all().map((row) => row.slotNo));
      slotNo = Array.from({ length: 10 }, (_, index) => index + 1).find((value) => !used.has(value)) ?? null;
      if (slotNo === null) throw new PlaidTransactionsError('plaid_trial_item_limit', { status: 409 });
      db.prepare(`INSERT INTO plaid_link_sessions (session_ref, household_id, owner_id, encrypted_link_token_json, state,
        expires_at, created_at, updated_at) VALUES (?, ?, ?, NULL, 'creating', ?, ?, ?)`)
        .run(sessionRef, principal.householdId, principal.userId, new Date(Date.parse(now) + 30 * 60_000).toISOString(), now, now);
      db.prepare(`INSERT INTO plaid_trial_item_slots (slot_no, session_ref, state, household_id, owner_id, created_at, updated_at)
        VALUES (?, ?, 'reserved', ?, ?, ?, ?)`).run(slotNo, sessionRef, principal.householdId, principal.userId, now, now);
      db.prepare(`INSERT INTO plaid_disclosure_consents (disclosure_consent_id, session_ref, household_id, owner_id,
        disclosure_version, trial_status_owner_verified, no_upgrade_owner_confirmed, accepted_at)
        VALUES (?, ?, ?, ?, ?, 1, 1, ?)`)
        .run(randomUUID(), sessionRef, principal.householdId, principal.userId, PLAID_DISCLOSURE_VERSION, now);
    });
    reserve.immediate();

    try {
      const completion = new URL('/wallet/transactions', configured.expectedOrigin);
      completion.searchParams.set('plaidComplete', sessionRef);
      const token = await plaidClient.linkTokenCreate({
        client_name: 'Family OS',
        country_codes: ['US'],
        language: 'en',
        client_user_id: `${principal.householdId}:${principal.userId}`,
        products: ['transactions'],
        transactions: { days_requested: 730 },
        redirect_uri: configured.redirectUri,
        hosted_link: { completion_redirect_uri: completion.toString(), is_mobile_app: false, url_lifetime_seconds: 1800 },
      });
      const hostedLinkUrl = safeHostedLinkUrl(token.hosted_link_url);
      if (!hostedLinkUrl || typeof token.link_token !== 'string' || token.link_token.length < 8 || token.link_token.length > 2048 || !validTimestamp(token.expiration)) {
        throw new PlaidTransactionsError('plaid_link_response_invalid', { status: 502 });
      }
      db.prepare(`UPDATE plaid_link_sessions SET state = 'pending', encrypted_link_token_json = ?, expires_at = ?, updated_at = ?
        WHERE session_ref = ? AND state = 'creating'`)
        .run(encryptLinkSession(cryptor, principal, sessionRef, token.link_token, token.expiration), token.expiration, now, sessionRef);
      return { sessionRef, hostedLinkUrl, expiresAt: token.expiration, status: 'pending', coverage: 'unknown' };
    } catch (error) {
      const code = apiErrorCode(error);
      const fail = db.transaction(() => {
        db.prepare(`DELETE FROM plaid_trial_item_slots WHERE slot_no = ? AND state = 'reserved'`).run(slotNo);
        db.prepare(`UPDATE plaid_link_sessions SET state = 'blocked', encrypted_link_token_json = NULL, detail_code = ?, updated_at = ?
          WHERE session_ref = ? AND state = 'creating'`).run(code, now, sessionRef);
      });
      fail.immediate();
      throw error;
    }
  }

  function finishLinkWithoutItem(principal, session, state, now) {
    const slot = db.prepare('SELECT slot_no AS slotNo FROM plaid_trial_item_slots WHERE session_ref = ? AND state = ?')
      .get(session.session_ref, 'reserved');
    const finish = db.transaction(() => {
      db.prepare(`UPDATE plaid_link_sessions SET state = ?, encrypted_link_token_json = NULL, processing_lease_id = NULL,
        processing_lease_until = NULL, detail_code = NULL, last_checked_at = ?, updated_at = ? WHERE session_ref = ? AND state = 'pending'`)
        .run(state, now, now, session.session_ref);
      if (slot) db.prepare(`DELETE FROM plaid_trial_item_slots WHERE slot_no = ? AND state = 'reserved'`).run(slot.slotNo);
    });
    finish.immediate();
    return { sessionRef: session.session_ref, status: state, coverage: 'unknown' };
  }

  async function resumeLinkSession(principalInput, sessionRef, { now = clock() } = {}) {
    const principal = resolveOwner(db, principalInput);
    if (!validTimestamp(now)) throw new PlaidTransactionsError('plaid_time_invalid', { status: 400 });
    requireConfigured();
    let session = getOwnedSession(principal, sessionRef);
    if (session.state === 'completed') {
      const connection = db.prepare(`SELECT connector_id AS connectorId, source_account_id AS sourceAccountId, status
        FROM plaid_connector_credentials WHERE session_ref = ? AND household_id = ? AND owner_id = ?`)
        .get(sessionRef, principal.householdId, principal.userId);
      return connection ? { sessionRef, status: 'completed', connection } : { sessionRef, status: 'completed', connection: null };
    }
    if (session.state !== 'pending') return { sessionRef, status: session.state, coverage: 'unknown' };
    const leaseId = randomUUID();
    const leaseUntil = new Date(Date.parse(now) + LEASE_MS).toISOString();
    const claim = db.prepare(`UPDATE plaid_link_sessions SET processing_lease_id = ?, processing_lease_until = ?, last_checked_at = ?, updated_at = ?
      WHERE session_ref = ? AND household_id = ? AND owner_id = ? AND state = 'pending'
        AND (processing_lease_until IS NULL OR processing_lease_until <= ?)`)
      .run(leaseId, leaseUntil, now, now, sessionRef, principal.householdId, principal.userId, now);
    if (claim.changes !== 1) return { sessionRef, status: 'pending', processing: true, coverage: 'unknown' };
    session = getOwnedSession(principal, sessionRef);
    try {
      const link = openLinkSession(cryptor, session);
      const result = await plaidClient.linkTokenGet({ link_token: link.linkToken });
      if (!Array.isArray(result.link_sessions)) throw new PlaidTransactionsError('plaid_link_status_invalid', { status: 502 });
      const finishedSessions = result.link_sessions.filter((item) => item && typeof item.finished_at === 'string' && validTimestamp(item.finished_at));
      const itemAdds = finishedSessions.flatMap((item) => Array.isArray(item.results?.item_add_results) ? item.results.item_add_results : []);
      const successful = itemAdds.filter((item) => typeof item?.public_token === 'string' && item.public_token.length >= 8 && item.public_token.length <= 2048);
      if (successful.length === 0) {
        if (!finishedSessions.length) {
          db.prepare(`UPDATE plaid_link_sessions SET processing_lease_id = NULL, processing_lease_until = NULL,
            last_checked_at = ?, updated_at = ? WHERE session_ref = ? AND processing_lease_id = ?`)
            .run(now, now, sessionRef, leaseId);
          return { sessionRef, status: 'pending', processing: false, coverage: 'unknown' };
        }
        return finishLinkWithoutItem(principal, session, 'cancelled', now);
      }
      if (successful.length !== 1) {
        db.prepare(`UPDATE plaid_link_sessions SET state = 'blocked', encrypted_link_token_json = NULL, detail_code = 'multiple_items_not_allowed',
          processing_lease_id = NULL, processing_lease_until = NULL, last_checked_at = ?, updated_at = ?
          WHERE session_ref = ? AND processing_lease_id = ?`)
          .run(now, now, sessionRef, leaseId);
        return { sessionRef, status: 'blocked', detailCode: 'multiple_items_not_allowed', coverage: 'unknown' };
      }
      const item = successful[0];
      const exchange = await plaidClient.exchangePublicToken({ public_token: item.public_token });
      const sessionMetadata = finishedSessions.find((entry) => (entry.results?.item_add_results ?? []).includes(item));
      const connection = createConnectorAndCredential(db, cryptor, principal, session, Number(db.prepare(
        'SELECT slot_no AS slotNo FROM plaid_trial_item_slots WHERE session_ref = ? AND state = ?').get(sessionRef, 'reserved')?.slotNo),
      exchange, item.institution ?? sessionMetadata?.institution ?? null, now);
      return { sessionRef, status: 'completed', connection, coverage: 'unknown' };
    } catch (error) {
      const code = apiErrorCode(error);
      db.prepare(`UPDATE plaid_link_sessions SET processing_lease_id = NULL, processing_lease_until = NULL,
        last_checked_at = ?, detail_code = ?, updated_at = ? WHERE session_ref = ? AND state = 'pending' AND processing_lease_id = ?`)
        .run(now, code, now, sessionRef, leaseId);
      if (error instanceof PlaidTransactionsError) throw error;
      const failure = new PlaidTransactionsError('plaid_link_processing_failed', { status: 502, retryable: true });
      failure.cause = error;
      throw failure;
    }
  }

  function listStatuses(principalInput) {
    const principal = resolveOwner(db, principalInput);
    const links = db.prepare(`SELECT session_ref AS sessionRef, state, expires_at AS expiresAt, detail_code AS detailCode,
        created_at AS createdAt, last_checked_at AS lastCheckedAt
      FROM plaid_link_sessions WHERE household_id = ? AND owner_id = ? ORDER BY created_at DESC LIMIT 20`)
      .all(principal.householdId, principal.userId);
    const connectors = db.prepare(`SELECT p.connector_id AS connectorId, p.source_account_id AS sourceAccountId, p.status,
        p.coverage_status AS coverage, p.last_attempt_at AS lastAttemptAt,
        p.last_successful_read_at AS lastSuccessfulReadAt, p.last_error_code AS lastErrorCode,
        p.trial_slot_no AS trialSlotNo, a.display_hint AS sourceLabel
      FROM plaid_connector_credentials p JOIN source_accounts a ON a.source_account_id = p.source_account_id
      JOIN source_connectors c ON c.connector_id = p.connector_id
      JOIN entity_registry ce ON ce.entity_ref = c.entity_ref
      JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
      WHERE p.household_id = ? AND p.owner_id = ? AND ce.share_scope = 'private' AND ae.share_scope = 'private'
        AND ce.deleted_at IS NULL AND ae.deleted_at IS NULL ORDER BY p.created_at DESC`)
      .all(principal.householdId, principal.userId);
    const usedSlots = db.prepare(`SELECT COUNT(*) AS count FROM plaid_trial_item_slots`).get().count;
    return Object.freeze({ configured: Boolean(configured && plaidClient), disclosureVersion: PLAID_DISCLOSURE_VERSION,
      itemLimit: 10, usedOrReservedSlots: usedSlots, remainingSlots: Math.max(0, 10 - usedSlots), coverage: 'unknown', links, connectors });
  }

  function listTransactions(principalInput, { limit = 50, cursor = null, observationRef = null } = {}) {
    const principal = resolveOwner(db, principalInput);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new PlaidTransactionsError('plaid_page_limit_invalid', { status: 400 });
    if (cursor !== null && (typeof cursor !== 'string' || !/^[A-Za-z0-9_-]{1,2048}$/.test(cursor))) throw new PlaidTransactionsError('plaid_cursor_invalid', { status: 400 });
    if (observationRef !== null && (typeof observationRef !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(observationRef))) {
      throw new PlaidTransactionsError('plaid_observation_ref_invalid', { status: 400 });
    }
    if (observationRef !== null && cursor !== null) throw new PlaidTransactionsError('plaid_query_invalid', { status: 400 });
    let after = null;
    if (cursor) {
      try {
        const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
        const { date, ref } = value;
        if (!(date === '' || validDate(date)) || !OPAQUE_ID.test(ref)) throw new Error('bad cursor');
        after = { date, ref };
      } catch { throw new PlaidTransactionsError('plaid_cursor_invalid', { status: 400 }); }
    }
    const selectColumns = `SELECT t.observation_ref AS observationRef, t.provider_transaction_id AS sourceTransactionId,
          t.account_name AS accountName, t.account_mask AS accountMask, t.account_type AS accountType,
          t.account_subtype AS accountSubtype, t.amount_minor AS amountMinor, t.amount_source_decimal AS amountSourceDecimal,
          t.minor_unit_exponent AS minorUnitExponent, t.currency, t.transaction_name AS name, t.merchant_name AS merchantName,
          t.transaction_date AS transactionDate, t.authorized_date AS authorizedDate, t.pending, t.pending_transaction_id AS pendingTransactionId,
          t.state, t.observed_at AS observedAt, a.display_hint AS sourceLabel
        FROM plaid_transaction_observations t JOIN source_accounts a ON a.source_account_id = t.source_account_id`;
    const rows = observationRef !== null
      ? db.prepare(`${selectColumns}
        WHERE t.household_id = ? AND t.owner_id = ? AND t.observation_ref = ? LIMIT 1`)
        .all(principal.householdId, principal.userId, observationRef)
      : after
      ? db.prepare(`${selectColumns}
        WHERE t.household_id = ? AND t.owner_id = ? AND (COALESCE(t.transaction_date, '') < ? OR (COALESCE(t.transaction_date, '') = ? AND t.observation_ref < ?))
        ORDER BY COALESCE(t.transaction_date, '') DESC, t.observation_ref DESC LIMIT ?`)
        .all(principal.householdId, principal.userId, after.date, after.date, after.ref, limit + 1)
      : db.prepare(`${selectColumns}
        WHERE t.household_id = ? AND t.owner_id = ? ORDER BY COALESCE(t.transaction_date, '') DESC, t.observation_ref DESC LIMIT ?`)
        .all(principal.householdId, principal.userId, limit + 1);
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit).map((row) => ({
      ...row,
      pending: row.pending === null ? null : row.pending === 1,
      reviewSignal: classifyPlaidReviewSignal({ accountType: row.accountType, amountMinor: row.amountMinor,
        transactionName: row.name, pending: row.pending === null ? null : row.pending === 1, state: row.state }),
      sourceTrust: 'provider_observation_unverified',
      coverage: 'unknown',
      cardMapping: 'unknown',
      canonicalLedgerEffect: false,
    }));
    const last = items.at(-1);
    const nextCursor = hasMore && last ? Buffer.from(JSON.stringify({ date: last.transactionDate ?? '', ref: last.observationRef })).toString('base64url') : null;
    return Object.freeze({ items, nextCursor: observationRef !== null ? null : nextCursor, coverage: 'unknown', sourceTrust: 'unverified' });
  }

  function revokeConnector(principalInput, connectorId, { confirmed = false, now = clock() } = {}) {
    const principal = resolveOwner(db, principalInput);
    if (confirmed !== true || !validTimestamp(now)) throw new PlaidTransactionsError('plaid_disconnect_confirmation_required', { status: 400 });
    const row = db.prepare(`SELECT p.connector_id FROM plaid_connector_credentials p JOIN source_connectors c ON c.connector_id = p.connector_id
      JOIN entity_registry e ON e.entity_ref = c.entity_ref WHERE p.connector_id = ? AND p.household_id = ? AND p.owner_id = ?
        AND e.owner_id = ? AND e.share_scope = 'private' AND e.deleted_at IS NULL`).get(connectorId, principal.householdId, principal.userId, principal.userId);
    if (!row) throw new NotFoundError();
    const update = db.transaction(() => {
      db.prepare(`UPDATE consents SET revoked_at = ? WHERE household_id = ? AND user_id = ? AND resource_ref = ?
        AND consent_type = 'source_connector' AND revoked_at IS NULL`)
        .run(now, principal.householdId, principal.userId, connectorId);
      db.prepare(`UPDATE source_accounts SET enabled = 0, updated_at = ? WHERE connector_id = ? AND enabled = 1`).run(now, connectorId);
      db.prepare(`UPDATE source_connectors SET status = 'revoked', updated_at = ? WHERE connector_id = ? AND status NOT IN ('revoked', 'blocked')`)
        .run(now, connectorId);
      db.prepare(`UPDATE plaid_connector_credentials SET status = 'revocation_pending', poll_lease_id = NULL,
        poll_lease_until = NULL, updated_at = ? WHERE connector_id = ? AND status = 'connected'`).run(now, connectorId);
    });
    update.immediate();
    return { connectorId, status: 'revocation_pending', pollingStopped: true, providerRevocation: 'queued' };
  }

  function claimCredential(now, workerId) {
    const leaseId = `${workerId}:${randomUUID()}`.slice(0, 180);
    const leaseUntil = new Date(Date.parse(now) + LEASE_MS).toISOString();
    const claim = db.transaction(() => {
      const row = db.prepare(`SELECT p.connector_id AS connectorId FROM plaid_connector_credentials p
        JOIN household_memberships m ON m.household_id = p.household_id AND m.user_id = p.owner_id AND m.status = 'active'
        JOIN source_connectors c ON c.connector_id = p.connector_id AND c.provider = 'plaid-transactions'
          AND c.cost_minor = 0 AND c.status NOT IN ('revoked', 'blocked')
        JOIN source_accounts a ON a.source_account_id = p.source_account_id AND a.enabled = 1
        JOIN entity_registry ce ON ce.entity_ref = c.entity_ref AND ce.household_id = p.household_id AND ce.owner_id = p.owner_id
          AND ce.share_scope = 'private' AND ce.deleted_at IS NULL
        JOIN entity_registry ae ON ae.entity_ref = a.entity_ref AND ae.household_id = p.household_id AND ae.owner_id = p.owner_id
          AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
        JOIN consents consent ON consent.resource_ref = c.entity_ref AND consent.household_id = p.household_id
          AND consent.user_id = p.owner_id AND consent.consent_type = 'source_connector' AND consent.revoked_at IS NULL
        JOIN plaid_disclosure_consents d ON d.session_ref = p.session_ref AND d.household_id = p.household_id
          AND d.owner_id = p.owner_id AND d.disclosure_version = ? AND d.trial_status_owner_verified = 1 AND d.no_upgrade_owner_confirmed = 1
          AND d.disclosure_consent_id = (SELECT latest.disclosure_consent_id FROM plaid_disclosure_consents latest
            WHERE latest.session_ref = p.session_ref ORDER BY latest.accepted_at DESC, latest.disclosure_consent_id DESC LIMIT 1)
        WHERE p.status = 'connected' AND (p.last_attempt_at IS NULL OR p.last_attempt_at <= ?)
          AND (p.poll_lease_until IS NULL OR p.poll_lease_until <= ?) ORDER BY p.last_attempt_at, p.created_at LIMIT 1`).get(
        PLAID_DISCLOSURE_VERSION, new Date(Date.parse(now) - minPollIntervalMs).toISOString(), now);
      if (!row) return null;
      const updated = db.prepare(`UPDATE plaid_connector_credentials SET poll_lease_id = ?, poll_lease_until = ?,
        last_attempt_at = ?, updated_at = ? WHERE connector_id = ? AND status = 'connected'
        AND (poll_lease_until IS NULL OR poll_lease_until <= ?)`)
        .run(leaseId, leaseUntil, now, now, row.connectorId, now);
      return updated.changes === 1 ? { connectorId: row.connectorId, leaseId, leaseUntil } : null;
    });
    return claim.immediate();
  }

  function readCredential(connectorId, status = 'connected') {
    if (!['connected', 'revocation_pending'].includes(status)) throw new PlaidTransactionsError('plaid_credential_unavailable', { status: 404 });
    const row = db.prepare(`SELECT * FROM plaid_connector_credentials WHERE connector_id = ? AND status = ?`).get(connectorId, status);
    if (!row) throw new PlaidTransactionsError('plaid_credential_unavailable', { status: 404 });
    const bundle = validateItemBundle(openPayload(cryptor, row.encrypted_token_bundle_json,
      payloadContext({ householdId: row.household_id, userId: row.owner_id }, row.connector_id, TOKEN_PURPOSE)));
    return { row, bundle };
  }

  function persistPollFailure(claimed, code, now) {
    const persist = db.transaction(() => {
      const row = db.prepare(`SELECT p.*, e.version AS connector_version
        FROM plaid_connector_credentials p
        JOIN source_connectors c ON c.connector_id = p.connector_id
        JOIN entity_registry e ON e.entity_ref = c.entity_ref
        WHERE p.connector_id = ? AND p.status = 'connected' AND p.poll_lease_id = ?`)
        .get(claimed.connectorId, claimed.leaseId);
      if (!row) return false;
      try {
        assertCurrentAuthorization(db, row, now);
      } catch {
        return false;
      }
      const principal = resolvePrincipal(db, { householdId: row.household_id, userId: row.owner_id });
      changeConnectorState(db, principal, row.connector_id, {
        expectedVersion: row.connector_version,
        clientActionId: `plaid_${sha256(`${row.connector_id}:${claimed.leaseId}:${code}`).slice(0, 48)}`,
        state: 'degraded',
        safeErrorCode: code,
        now,
      });
      const updated = db.prepare(`UPDATE plaid_connector_credentials
        SET last_error_code = ?, poll_lease_id = NULL, poll_lease_until = NULL, updated_at = ?
        WHERE connector_id = ? AND status = 'connected' AND poll_lease_id = ?`)
        .run(code, now, claimed.connectorId, claimed.leaseId);
      if (updated.changes !== 1) throw new PlaidTransactionsError('plaid_poll_lease_lost', { status: 409 });
      return true;
    });
    return persist.immediate();
  }

  async function syncOneConnectedAccount({ workerId = 'family-os-worker', now = clock() } = {}) {
    requireConfigured();
    if (!validTimestamp(now) || typeof workerId !== 'string' || !OPAQUE_ID.test(workerId)) throw new PlaidTransactionsError('plaid_worker_arguments_invalid', { status: 400 });
    const claimed = claimCredential(now, workerId);
    if (!claimed) return { processed: false };
    let credential;
    try {
      credential = readCredential(claimed.connectorId);
      assertCurrentAuthorization(db, credential.row, now);
      const sync = await collectPlaidSyncPages(plaidClient, { accessToken: credential.bundle.accessToken, cursor: credential.bundle.cursor });
      const accounts = accountMapFromPages(sync.pages);
      const added = [];
      const modified = [];
      const removed = [];
      for (const page of sync.pages) {
        added.push(...page.added);
        modified.push(...page.modified);
        removed.push(...page.removed);
      }
      const nextBundle = validateItemBundle({ ...credential.bundle, cursor: sync.cursor });
      const encrypted = sealPayload(cryptor, nextBundle,
        payloadContext({ householdId: credential.row.household_id, userId: credential.row.owner_id }, credential.row.connector_id, TOKEN_PURPOSE));
      const commit = db.transaction(() => {
        const current = db.prepare(`SELECT * FROM plaid_connector_credentials WHERE connector_id = ? AND status = 'connected' AND poll_lease_id = ?`)
          .get(credential.row.connector_id, claimed.leaseId);
        if (!current) throw new PlaidTransactionsError('plaid_source_authorization_changed', { status: 403 });
        assertCurrentAuthorization(db, current, now);
        const source = { ...current, accounts };
        for (const tx of added) insertOrUpdateObservation(db, source, { ...tx, iso_currency_code: tx.iso_currency_code }, now);
        for (const tx of modified) insertOrUpdateObservation(db, source, { ...tx, iso_currency_code: tx.iso_currency_code }, now);
        for (const tx of removed) markRemovedObservation(db, source, tx, now);
        const syncKey = `plaid_${sha256(`${current.source_account_id}:${credential.bundle.cursor ?? 'initial'}:${sync.cursor}`).slice(0, 40)}`;
        const syncExists = db.prepare('SELECT 1 FROM source_sync_runs WHERE source_account_id = ? AND sync_key = ?')
          .get(current.source_account_id, syncKey);
        if (!syncExists) {
          const syncEntityRef = randomUUID();
          registerEntity(db, { householdId: current.household_id, userId: current.owner_id }, {
            entityRef: syncEntityRef, moduleId: 'platform', entityType: 'source_sync_run', now,
          });
          const count = added.length + modified.length + removed.length;
          db.prepare(`INSERT INTO source_sync_runs (sync_run_id, entity_ref, source_account_id, sync_key,
            started_at, finished_at, state, records_seen, records_accepted, records_ambiguous,
            coverage_start, coverage_end, evidence_ref, cursor_before_ref, cursor_after_ref, error_code, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 'partial', ?, ?, 0, NULL, NULL, NULL, ?, ?, NULL, ?)`)
            .run(randomUUID(), syncEntityRef, current.source_account_id, syncKey, current.last_attempt_at ?? now, now,
              count, count, credential.bundle.cursor ? sha256(credential.bundle.cursor) : null, sha256(sync.cursor), now);
        }
        db.prepare(`UPDATE plaid_connector_credentials SET encrypted_token_bundle_json = ?, last_successful_read_at = ?,
          last_error_code = NULL, poll_lease_id = NULL, poll_lease_until = NULL, updated_at = ?
          WHERE connector_id = ? AND status = 'connected' AND poll_lease_id = ?`)
          .run(encrypted, now, now, credential.row.connector_id, claimed.leaseId);
        db.prepare(`UPDATE source_connectors SET last_attempt_at = ?, status = 'degraded', updated_at = ? WHERE connector_id = ?`)
          .run(now, now, credential.row.connector_id);
      });
      commit.immediate();
      return { processed: true, added: added.length, modified: modified.length, removed: removed.length, coverage: 'unknown' };
    } catch (error) {
      const code = apiErrorCode(error);
      try { persistPollFailure(claimed, code, now); } catch {
        // Preserve the provider failure; a still-leased account can be retried after lease expiry.
      }
      if (error instanceof PlaidTransactionsError) throw error;
      const failure = new PlaidTransactionsError('plaid_sync_failed', { status: 502, retryable: true });
      failure.cause = error;
      throw failure;
    }
  }

  async function processRevocation(now = clock()) {
    requireConfigured();
    const row = db.prepare(`SELECT * FROM plaid_connector_credentials WHERE status = 'revocation_pending'
      AND (last_attempt_at IS NULL OR last_attempt_at <= ?) ORDER BY created_at LIMIT 1`)
      .get(new Date(Date.parse(now) - 60_000).toISOString());
    if (!row) return false;
    const current = readCredential(row.connector_id, 'revocation_pending');
    try {
      await plaidClient.removeItem({ access_token: current.bundle.accessToken });
      const erase = db.prepare(`UPDATE plaid_connector_credentials SET encrypted_token_bundle_json = NULL, status = 'revoked',
        last_error_code = NULL, poll_lease_id = NULL, poll_lease_until = NULL, updated_at = ? WHERE connector_id = ? AND status = 'revocation_pending'`)
        .run(now, row.connector_id);
      return erase.changes === 1;
    } catch (error) {
      const code = apiErrorCode(error);
      try {
        const persistFailure = db.transaction(() => {
          const connector = db.prepare(`SELECT c.entity_ref, e.version AS connector_version
            FROM source_connectors c JOIN entity_registry e ON e.entity_ref = c.entity_ref
            WHERE c.connector_id = ? AND e.household_id = ? AND e.owner_id = ? AND e.share_scope = 'private' AND e.deleted_at IS NULL`)
            .get(row.connector_id, row.household_id, row.owner_id);
          if (!connector) return false;
          const updated = db.prepare(`UPDATE plaid_connector_credentials SET last_error_code = ?, last_attempt_at = ?, updated_at = ?
            WHERE connector_id = ? AND status = 'revocation_pending'`)
            .run(code, now, now, row.connector_id);
          if (updated.changes !== 1) return false;
          const principal = resolvePrincipal(db, { householdId: row.household_id, userId: row.owner_id });
          changeConnectorState(db, principal, row.connector_id, {
            expectedVersion: connector.connector_version,
            clientActionId: `plaid_revoke_${sha256(`${row.connector_id}:${now}:${code}`).slice(0, 40)}`,
            state: 'revoked',
            safeErrorCode: code,
            now,
          });
          return true;
        });
        persistFailure.immediate();
      } catch {
        // Keep local revocation complete even when provider-cleanup reporting cannot be persisted.
      }
      throw error;
    }
  }

  async function processPendingLink(now = clock()) {
    requireConfigured();
    const row = db.prepare(`SELECT session_ref AS sessionRef, household_id AS householdId, owner_id AS ownerId
      FROM plaid_link_sessions WHERE state = 'pending' AND (processing_lease_until IS NULL OR processing_lease_until <= ?)
      AND (last_checked_at IS NULL OR last_checked_at <= ?) ORDER BY created_at LIMIT 1`)
      .get(now, new Date(Date.parse(now) - 60_000).toISOString());
    if (!row) return false;
    try {
      await resumeLinkSession({ householdId: row.householdId, userId: row.ownerId }, row.sessionRef, { now });
      return true;
    } catch (error) {
      if (!(error instanceof PlaidTransactionsError) || !error.retryable) throw error;
      return true;
    }
  }

  async function runOneWorkerTask({ workerId = 'family-os-worker', now = clock() } = {}) {
    requireConfigured();
    if (!validTimestamp(now)) throw new PlaidTransactionsError('plaid_time_invalid', { status: 400 });
    if (await processPendingLink(now)) return { task: 'link_session', processed: true };
    if (await processRevocation(now)) return { task: 'revocation', processed: true };
    const result = await syncOneConnectedAccount({ workerId, now });
    return result.processed ? { task: 'transactions_sync', ...result } : { task: 'idle', processed: false };
  }

  return Object.freeze({
    isConfigured: () => Boolean(configured && plaidClient),
    startLink,
    resumeLinkSession,
    listStatuses,
    listTransactions,
    revokeConnector,
    syncOneConnectedAccount,
    runOneWorkerTask,
  });
}
