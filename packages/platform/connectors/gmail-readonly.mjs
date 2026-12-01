const GMAIL_API_ORIGIN = 'https://gmail.googleapis.com';
const TOKEN_SHAPE = /^[\x21-\x7e]{20,4096}$/;
const OPAQUE_ID = /^[A-Za-z0-9_-]{1,512}$/;
const PAGE_TOKEN = /^[A-Za-z0-9._~+/-]{1,4096}={0,2}$/;
const MAX_RAW_MESSAGE_BYTES = 25 * 1024 * 1024;
const MAX_API_RESPONSE_BYTES = Math.ceil(MAX_RAW_MESSAGE_BYTES * 4 / 3) + 128 * 1024;

export class GmailSourceError extends Error {
  constructor(code, { status = 502, retryAfterMs = null } = {}) {
    super(code);
    this.name = 'GmailSourceError';
    this.code = code;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

function readRetryAfter(value, now = Date.now()) {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(3_600_000, seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, Math.min(3_600_000, date - now)) : null;
}

async function readBoundedBytes(response, maximum) {
  const length = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(length) && length > maximum) throw new GmailSourceError('response_too_large', { status: 413 });
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maximum) {
          await reader.cancel();
          throw new GmailSourceError('response_too_large', { status: 413 });
        }
        chunks.push(Buffer.from(value));
      }
    } finally {
      reader.releaseLock?.();
    }
    return Buffer.concat(chunks, total);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.byteLength > maximum) throw new GmailSourceError('response_too_large', { status: 413 });
  return bytes;
}

function parseJson(bytes) {
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new GmailSourceError('invalid_provider_response');
  }
}

function validateAccessToken(accessToken) {
  if (typeof accessToken !== 'string' || !TOKEN_SHAPE.test(accessToken)) throw new TypeError('A short-lived OAuth access token is required');
}

function validateQuery(query) {
  if (typeof query !== 'string' || query.trim() === '' || query.length > 512 || /[\u0000-\u001f\u007f]/.test(query)) {
    throw new TypeError('An owner-approved Gmail search query is required');
  }
  return query.trim();
}

function validatePageToken(pageToken) {
  if (pageToken === null || pageToken === undefined) return null;
  if (typeof pageToken !== 'string' || !PAGE_TOKEN.test(pageToken)) throw new TypeError('Invalid Gmail page token');
  return pageToken;
}

function validateMessageId(messageId) {
  if (typeof messageId !== 'string' || !OPAQUE_ID.test(messageId)) throw new TypeError('Invalid Gmail message ID');
  return messageId;
}

function providerCode(payload) {
  const raw = payload?.error?.errors?.[0]?.reason ?? payload?.error?.status ?? payload?.error;
  return typeof raw === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(raw) ? raw.toLowerCase() : 'provider_error';
}

export function createGmailReadOnlyClient({ fetchImpl = globalThis.fetch, timeoutMs = 20_000 } = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60_000) throw new TypeError('Invalid Gmail request timeout');

  async function requestJson(path, accessToken, { query = undefined, responseLimit = 1024 * 1024 } = {}) {
    validateAccessToken(accessToken);
    const url = new URL(path, GMAIL_API_ORIGIN);
    if (query) for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    let response;
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (error instanceof GmailSourceError) throw error;
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw new GmailSourceError('provider_timeout', { status: 504 });
      throw new GmailSourceError('provider_unreachable', { status: 502 });
    }
    const responseBytes = await readBoundedBytes(response, response.ok ? responseLimit : 64 * 1024);
    if (response.status === 401) throw new GmailSourceError('oauth_token_expired', { status: 401 });
    if (response.status === 403) {
      const payload = parseJson(responseBytes);
      const reason = providerCode(payload);
      if (['userratelimitexceeded', 'ratelimitexceeded', 'resource_exhausted'].includes(reason)) {
        throw new GmailSourceError('provider_rate_limited', { status: 429, retryAfterMs: readRetryAfter(response.headers?.get?.('retry-after')) });
      }
      throw new GmailSourceError('oauth_scope_or_account_denied', { status: 403 });
    }
    if (response.status === 404) throw new GmailSourceError('source_message_missing', { status: 404 });
    if (response.status === 429) throw new GmailSourceError('provider_rate_limited', { status: 429, retryAfterMs: readRetryAfter(response.headers?.get?.('retry-after')) });
    if (response.status >= 500) throw new GmailSourceError('provider_temporarily_unavailable', { status: 503, retryAfterMs: readRetryAfter(response.headers?.get?.('retry-after')) });
    const payload = parseJson(responseBytes);
    if (!response.ok) throw new GmailSourceError(`provider_${providerCode(payload)}`, { status: 502 });
    return payload;
  }

  return Object.freeze({
    /** Verifies the authorized mailbox identity. Store the returned address only in encrypted owner-private source metadata. */
    async getProfile(accessToken) {
      const payload = await requestJson('/gmail/v1/users/me/profile', accessToken, {
        query: { fields: 'emailAddress' }, responseLimit: 64 * 1024,
      });
      if (typeof payload?.emailAddress !== 'string') throw new GmailSourceError('invalid_profile_response');
      return { emailAddress: payload.emailAddress };
    },

    /** Lists message references only. An estimate is not source-coverage evidence. */
    async listMessages(accessToken, { query, pageToken = null, maxResults = 100 } = {}) {
      const approvedQuery = validateQuery(query);
      const page = validatePageToken(pageToken);
      if (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > 500) throw new TypeError('Gmail page size must be between 1 and 500');
      const payload = await requestJson('/gmail/v1/users/me/messages', accessToken, {
        responseLimit: 2 * 1024 * 1024,
        query: { q: approvedQuery, pageToken: page, maxResults, fields: 'messages(id,threadId),nextPageToken,resultSizeEstimate' },
      });
      if (payload.messages !== undefined && !Array.isArray(payload.messages)) throw new GmailSourceError('invalid_message_list');
      const messages = (payload.messages ?? []).map((row) => {
        if (!row || typeof row.id !== 'string' || !OPAQUE_ID.test(row.id)) throw new GmailSourceError('invalid_message_reference');
        return { id: row.id, threadId: typeof row.threadId === 'string' && OPAQUE_ID.test(row.threadId) ? row.threadId : null };
      });
      const nextPageToken = payload.nextPageToken === undefined ? null : validatePageToken(payload.nextPageToken);
      return {
        messages,
        nextPageToken,
        resultSizeEstimate: Number.isSafeInteger(payload.resultSizeEstimate) && payload.resultSizeEstimate >= 0 ? payload.resultSizeEstimate : null,
        estimateStatus: 'unverified',
      };
    },

    /** Retrieves one original RFC 822 message for encrypted local processing. This method never mutates Gmail. */
    async getRawMessage(accessToken, messageId) {
      const id = validateMessageId(messageId);
      const payload = await requestJson(`/gmail/v1/users/me/messages/${encodeURIComponent(id)}`, accessToken, {
        responseLimit: MAX_API_RESPONSE_BYTES,
        query: { format: 'raw', fields: 'id,threadId,internalDate,sizeEstimate,labelIds,raw' },
      });
      if (payload.id !== id || typeof payload.raw !== 'string' || !/^[A-Za-z0-9_-]+={0,2}$/.test(payload.raw)) throw new GmailSourceError('invalid_raw_message');
      const bytes = Buffer.from(payload.raw, 'base64url');
      if (bytes.toString('base64url') !== payload.raw.replace(/=+$/, '')) throw new GmailSourceError('invalid_raw_message');
      if (bytes.byteLength === 0) throw new GmailSourceError('empty_raw_message');
      if (bytes.byteLength > MAX_RAW_MESSAGE_BYTES) throw new GmailSourceError('message_too_large', { status: 413 });
      return {
        id,
        threadId: typeof payload.threadId === 'string' && OPAQUE_ID.test(payload.threadId) ? payload.threadId : null,
        internalDate: typeof payload.internalDate === 'string' && /^\d+$/.test(payload.internalDate) ? payload.internalDate : null,
        sizeBytes: bytes.byteLength,
        bytes,
        messageTrust: 'unverified',
        coverageStatus: 'unknown',
      };
    },
  });
}
