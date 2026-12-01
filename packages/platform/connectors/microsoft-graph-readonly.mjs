const GRAPH_ORIGIN = 'https://graph.microsoft.com';
const DELTA_PATH = '/v1.0/me/mailFolders/inbox/messages/delta';
const MESSAGE_PATH = '/v1.0/me/messages/';
const PROFILE_PATH = '/v1.0/me';
const ACCESS_TOKEN = /^[\x21-\x7e]{20,4096}$/;
const GRAPH_ID = /^[\x21-\x7e]{1,512}$/;
const MAX_LINK_LENGTH = 8192;
const MAX_JSON_BYTES = 1024 * 1024;
const MAX_ERROR_BYTES = 64 * 1024;
const DEFAULT_MAX_RESPONSE_BYTES = 25 * 1024 * 1024;

export class MicrosoftGraphMailError extends Error {
  constructor(code, { status = 502, retryAfterMs = null } = {}) {
    super(code);
    this.name = 'MicrosoftGraphMailError';
    this.code = code;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

function retryAfterMs(value, now = Date.now()) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(3_600_000, Math.round(seconds * 1000));
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, Math.min(3_600_000, date - now)) : null;
}

function validateAccessToken(value) {
  if (typeof value !== 'string' || !ACCESS_TOKEN.test(value)) throw new TypeError('A short-lived OAuth access token is required');
}

function validateMessageId(value) {
  if (typeof value !== 'string' || !GRAPH_ID.test(value) || value === '.' || value === '..') {
    throw new TypeError('Invalid Microsoft Graph message ID');
  }
  return value;
}

function validateMaxResults(value) {
  if (!Number.isInteger(value) || value < 1 || value > 100) throw new TypeError('Microsoft Graph page size must be between 1 and 100');
}

function validateDeltaUrl(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || value.length < 1 || value.length > MAX_LINK_LENGTH || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new TypeError('Invalid Microsoft Graph delta cursor');
  }
  let url;
  try { url = new URL(value); } catch { throw new TypeError('Invalid Microsoft Graph delta cursor'); }
  const validPath = url.pathname.toLowerCase() === DELTA_PATH.toLowerCase() ||
    /^\/v1\.0\/me\/mailfolders(?:\/[^/]{1,512}|\('[^/]{1,510}'\))\/messages\/delta$/i.test(url.pathname);
  const queryKeys = [...url.searchParams.keys()];
  const deltaState = queryKeys.length === 1 ? url.searchParams.get(queryKeys[0]) : null;
  const hasDeltaState = queryKeys.length === 1 && (queryKeys[0] === '$skiptoken' || queryKeys[0] === '$deltatoken') &&
    typeof deltaState === 'string' && deltaState.length > 0 && deltaState.length <= 4096 && !/[\u0000-\u001f\u007f]/.test(deltaState);
  if (url.protocol !== 'https:' || url.origin !== GRAPH_ORIGIN || url.username || url.password || url.hash ||
      !validPath || url.search.length > MAX_LINK_LENGTH || !hasDeltaState) {
    throw new TypeError('Invalid Microsoft Graph delta cursor');
  }
  return url;
}

function validateProviderDeltaUrl(value) {
  try { return validateDeltaUrl(value)?.toString() ?? null; }
  catch { throw new MicrosoftGraphMailError('invalid_delta_response'); }
}

function normalizeMailboxAddress(value) {
  if (typeof value !== 'string' || value.length > 320 || /[\u0000-\u0020\u007f]/.test(value)) return null;
  const normalized = value.trim().toLowerCase();
  if (!/^[^<>@,;:\\"\s]{1,64}@[^<>@,;:\\"\s]{1,255}$/.test(normalized)) return null;
  return normalized;
}

async function readBoundedBytes(response, maximum) {
  const advertised = response.headers?.get?.('content-length');
  if (advertised !== null && advertised !== undefined) {
    const length = Number(advertised);
    if (Number.isFinite(length) && length >= 0 && length > maximum) {
      try { await response.body?.cancel?.(); } catch { /* no body remains to consume */ }
      throw new MicrosoftGraphMailError('response_too_large', { status: 413 });
    }
  }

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
          for (const chunk of chunks) chunk.fill(0);
          await reader.cancel().catch(() => {});
          throw new MicrosoftGraphMailError('response_too_large', { status: 413 });
        }
        chunks.push(Buffer.from(value));
      }
      const bytes = Buffer.concat(chunks, total);
      for (const chunk of chunks) chunk.fill(0);
      return bytes;
    } catch (error) {
      for (const chunk of chunks) chunk.fill(0);
      if (error instanceof MicrosoftGraphMailError) throw error;
      throw new MicrosoftGraphMailError('invalid_provider_response');
    } finally {
      reader.releaseLock?.();
    }
  }

  let bytes;
  try { bytes = Buffer.from(await response.arrayBuffer()); }
  catch { throw new MicrosoftGraphMailError('invalid_provider_response'); }
  if (bytes.byteLength > maximum) {
    bytes.fill(0);
    throw new MicrosoftGraphMailError('response_too_large', { status: 413 });
  }
  return bytes;
}

function parseJson(bytes) {
  try {
    const value = JSON.parse(bytes.toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid_json_shape');
    return value;
  } catch {
    throw new MicrosoftGraphMailError('invalid_provider_response');
  }
}

function normalizeReceivedAt(value) {
  if (typeof value !== 'string' || value.length > 64 || !Number.isFinite(Date.parse(value))) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
}

function normalizeSubject(value) {
  if (typeof value !== 'string' || value.length > 512 || /[\u0000-\u001f\u007f-\u009f]/.test(value)) return null;
  return value.normalize('NFC');
}

function normalizeSender(value) {
  const address = value?.emailAddress?.address;
  return normalizeMailboxAddress(address);
}

export function createMicrosoftGraphReadOnlyClient({
  fetchImpl = globalThis.fetch,
  timeoutMs = 10_000,
  maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60_000) throw new TypeError('Invalid Microsoft Graph request timeout');
  if (!Number.isSafeInteger(maxResponseBytes) || maxResponseBytes < 1024 || maxResponseBytes > DEFAULT_MAX_RESPONSE_BYTES) {
    throw new TypeError('Invalid Microsoft Graph response limit');
  }

  async function request(url, accessToken, {
    accept = 'application/json',
    responseLimit = MAX_JSON_BYTES,
    prefer = 'IdType="ImmutableId"',
    notFoundCode = 'provider_resource_missing',
  } = {}) {
    validateAccessToken(accessToken);
    if (!(url instanceof URL) || url.origin !== GRAPH_ORIGIN || url.protocol !== 'https:' || url.username || url.password || url.hash) {
      throw new TypeError('Microsoft Graph requests must use the fixed HTTPS service');
    }
    let response;
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        headers: {
          authorization: `Bearer ${accessToken}`,
          accept,
          prefer,
        },
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (error instanceof MicrosoftGraphMailError) throw error;
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
        throw new MicrosoftGraphMailError('provider_timeout', { status: 504 });
      }
      throw new MicrosoftGraphMailError('provider_unreachable', { status: 502 });
    }

    const discardBody = async () => {
      try { (await readBoundedBytes(response, MAX_ERROR_BYTES)).fill(0); } catch { /* fixed error below */ }
    };
    if (response.status === 401) {
      await discardBody();
      throw new MicrosoftGraphMailError('oauth_token_expired', { status: 401 });
    }
    if (response.status === 403) {
      await discardBody();
      throw new MicrosoftGraphMailError('oauth_scope_or_account_denied', { status: 403 });
    }
    if (response.status === 404) {
      await discardBody();
      throw new MicrosoftGraphMailError(notFoundCode, { status: 404 });
    }
    if (response.status === 429) {
      const delay = retryAfterMs(response.headers?.get?.('retry-after'));
      await discardBody();
      throw new MicrosoftGraphMailError('provider_rate_limited', { status: 429, retryAfterMs: delay });
    }
    if (response.status >= 500) {
      const delay = retryAfterMs(response.headers?.get?.('retry-after'));
      await discardBody();
      throw new MicrosoftGraphMailError('provider_temporarily_unavailable', { status: 503, retryAfterMs: delay });
    }

    const bytes = await readBoundedBytes(response, responseLimit);
    if (!response.ok) {
      bytes.fill(0);
      throw new MicrosoftGraphMailError('provider_rejected_request', { status: 400 });
    }
    return bytes;
  }

  async function requestJson(url, accessToken, responseLimit = MAX_JSON_BYTES, options = {}) {
    const bytes = await request(url, accessToken, { ...options, responseLimit });
    try { return parseJson(bytes); }
    finally { bytes.fill(0); }
  }

  async function requestJsonWithPrefer(url, accessToken, responseLimit, prefer) {
    const bytes = await request(url, accessToken, { responseLimit, prefer, notFoundCode: 'source_inbox_missing' });
    try { return parseJson(bytes); }
    finally { bytes.fill(0); }
  }

  function buildInitialDeltaUrl(maxResults) {
    const url = new URL(DELTA_PATH, GRAPH_ORIGIN);
    url.searchParams.set('$select', 'id,from,subject,receivedDateTime');
    url.searchParams.set('$top', String(maxResults));
    return url;
  }

  return Object.freeze({
    /** Returns only a normalized mailbox identity for encrypted duplicate-source checks. */
    async getProfile(accessToken) {
      const url = new URL(PROFILE_PATH, GRAPH_ORIGIN);
      url.searchParams.set('$select', 'id,mail,userPrincipalName');
      const payload = await requestJson(url, accessToken, 64 * 1024);
      if (typeof payload.id !== 'string' || payload.id.length < 1 || payload.id.length > 256 || /[\u0000-\u001f\u007f]/.test(payload.id)) {
        throw new MicrosoftGraphMailError('invalid_profile_response');
      }
      return Object.freeze({
        accountId: payload.id.trim().toLowerCase(),
        mailboxAddress: normalizeMailboxAddress(payload.mail || payload.userPrincipalName),
      });
    },

    /** Reads Inbox changes only. Delta links are opaque, private cursors; source coverage stays unknown. */
    async listInboxDelta(accessToken, { pageUrl = null, maxResults = 20 } = {}) {
      validateMaxResults(maxResults);
      const url = validateDeltaUrl(pageUrl) ?? buildInitialDeltaUrl(maxResults);
      const payload = await requestJsonWithPrefer(url, accessToken, MAX_JSON_BYTES, `IdType="ImmutableId", odata.maxpagesize=${maxResults}`);
      if (!Array.isArray(payload.value) || payload.value.length > 100) throw new MicrosoftGraphMailError('invalid_message_list');
      if (payload['@odata.nextLink'] !== undefined && payload['@odata.deltaLink'] !== undefined) {
        throw new MicrosoftGraphMailError('invalid_delta_response');
      }
      const nextPageUrl = payload['@odata.nextLink'] === undefined ? null : validateProviderDeltaUrl(payload['@odata.nextLink']);
      const deltaUrl = payload['@odata.deltaLink'] === undefined ? null : validateProviderDeltaUrl(payload['@odata.deltaLink']);
      if (!nextPageUrl && !deltaUrl) throw new MicrosoftGraphMailError('invalid_delta_response');
      const messages = payload.value.map((row) => {
        if (!row || typeof row !== 'object' || Array.isArray(row)) throw new MicrosoftGraphMailError('invalid_message_reference');
        let id;
        try { id = validateMessageId(row.id); } catch { throw new MicrosoftGraphMailError('invalid_message_reference'); }
        const removed = row['@removed'] !== undefined;
        if (removed && (!row['@removed'] || typeof row['@removed'] !== 'object' || Array.isArray(row['@removed']))) {
          throw new MicrosoftGraphMailError('invalid_message_reference');
        }
        return Object.freeze({
          id,
          senderAddress: removed ? null : normalizeSender(row.from),
          subject: removed ? null : normalizeSubject(row.subject),
          receivedDateTime: removed ? null : normalizeReceivedAt(row.receivedDateTime),
          removed,
        });
      });
      return Object.freeze({ messages, nextPageUrl, deltaUrl, coverage: 'unknown' });
    },

    /** Returns one MIME payload for local parsing; callers must zero `bytes` after use. */
    async getRawMessage(accessToken, messageId) {
      const id = validateMessageId(messageId);
      const url = new URL(`${MESSAGE_PATH}${encodeURIComponent(id)}/$value`, GRAPH_ORIGIN);
      const bytes = await request(url, accessToken, {
        accept: 'message/rfc822, application/octet-stream;q=0.9, */*;q=0.1',
        responseLimit: maxResponseBytes,
        notFoundCode: 'source_message_missing',
      });
      if (bytes.byteLength === 0) {
        bytes.fill(0);
        throw new MicrosoftGraphMailError('empty_raw_message');
      }
      return Object.freeze({
        id,
        bytes,
        sizeBytes: bytes.byteLength,
        messageTrust: 'unverified',
        coverage: 'unknown',
      });
    },
  });

}
