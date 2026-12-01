import test from 'node:test';
import assert from 'node:assert/strict';
import { createGmailReadOnlyClient, GmailSourceError } from '../../packages/platform/connectors/gmail-readonly.mjs';

const accessToken = 'synthetic-short-lived-access-token-123';
const jsonResponse = (payload, { status = 200, headers = {} } = {}) => new Response(JSON.stringify(payload), {
  status,
  headers: { 'content-type': 'application/json', ...headers },
});

test('T-PL-GMAIL-01 PL036, PL043: reader verifies owner mailbox and returns list estimates as unverified', async () => {
  const calls = [];
  const client = createGmailReadOnlyClient({ fetchImpl: async (url, init) => {
    calls.push({ url: new URL(url), init });
    return calls.length === 1
      ? jsonResponse({ emailAddress: 'owner@example.test', historyId: '12345', messagesTotal: 2700, threadsTotal: 2600 })
      : jsonResponse({ messages: [{ id: 'a1b2c3', threadId: 'd4e5f6' }], nextPageToken: 'next_page.token-123=', resultSizeEstimate: 1 });
  } });
  const profile = await client.getProfile(accessToken);
  const page = await client.listMessages(accessToken, { query: '(from:amazon.com OR from:ups.com) after:2026/01/01', maxResults: 100 });

  assert.equal(profile.emailAddress, 'owner@example.test');
  assert.deepEqual(page, {
    messages: [{ id: 'a1b2c3', threadId: 'd4e5f6' }],
    nextPageToken: 'next_page.token-123=',
    resultSizeEstimate: 1,
    estimateStatus: 'unverified',
  });
  assert.equal(calls[0].url.pathname, '/gmail/v1/users/me/profile');
  assert.equal(calls[0].url.searchParams.get('fields'), 'emailAddress', 'profile access is limited to the one field needed for duplicate-source prevention');
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.headers.authorization, `Bearer ${accessToken}`);
  assert.equal(calls[0].init.redirect, 'error');
  assert.equal(calls[1].url.searchParams.get('q'), '(from:amazon.com OR from:ups.com) after:2026/01/01');
  assert.equal(calls[1].url.searchParams.get('fields'), 'messages(id,threadId),nextPageToken,resultSizeEstimate');
  assert.ok(calls.every((call) => call.init.method === 'GET'));
});

test('T-PL-GMAIL-02 PL046, PL047: raw message fetch returns bounded bytes for local preview without mutating the mailbox', async () => {
  const messageText = 'From: orders@amazon.com\r\nSubject: Synthetic order receipt\r\n\r\nDo not mark sender identity verified.\r\n';
  const raw = Buffer.from(messageText).toString('base64url');
  let call;
  const client = createGmailReadOnlyClient({ fetchImpl: async (url, init) => {
    call = { url: new URL(url), init };
    return jsonResponse({ id: 'a1b2c3', threadId: 'd4e5f6', internalDate: '1795700000000', sizeEstimate: 92, labelIds: ['INBOX'], raw });
  } });
  const result = await client.getRawMessage(accessToken, 'a1b2c3');
  assert.equal(result.id, 'a1b2c3');
  assert.equal(result.bytes.toString('utf8'), messageText);
  assert.equal(result.messageTrust, 'unverified');
  assert.equal(result.coverageStatus, 'unknown');
  assert.equal(call.url.searchParams.get('format'), 'raw');
  assert.equal(call.init.method, 'GET');
  assert.equal(call.url.origin, 'https://gmail.googleapis.com');
});

test('T-PL-GMAIL-03 PL043, PL047: token, query, message ID, page size, and page cursor inputs are bounded', async () => {
  const client = createGmailReadOnlyClient({ fetchImpl: async () => jsonResponse({ messages: [] }) });
  await assert.rejects(() => client.listMessages('too-short', { query: 'from:amazon.com' }), TypeError);
  await assert.rejects(() => client.listMessages(accessToken, { query: ' ' }), TypeError);
  await assert.rejects(() => client.listMessages(accessToken, { query: 'x'.repeat(513) }), TypeError);
  await assert.rejects(() => client.listMessages(accessToken, { query: 'from:amazon.com', pageToken: 'x'.repeat(4097) }), TypeError);
  await assert.rejects(() => client.listMessages(accessToken, { query: 'from:amazon.com', maxResults: 501 }), TypeError);
  await assert.rejects(() => client.getRawMessage(accessToken, '../other'), TypeError);
});

test('T-PL-GMAIL-04 PL047: provider errors are fixed codes and never include access tokens or response bodies', async () => {
  const secretBody = JSON.stringify({ error: { message: `leaked ${accessToken}`, errors: [{ reason: 'rateLimitExceeded' }] } });
  const client = createGmailReadOnlyClient({ fetchImpl: async () => new Response(secretBody, {
    status: 429,
    headers: { 'content-type': 'application/json', 'retry-after': '3' },
  }) });
  await assert.rejects(client.listMessages(accessToken, { query: 'from:amazon.com' }), (error) => {
    assert.ok(error instanceof GmailSourceError);
    assert.equal(error.code, 'provider_rate_limited');
    assert.equal(error.retryAfterMs, 3000);
    assert.equal(error.message.includes(accessToken), false);
    assert.equal(error.message.includes('leaked'), false);
    return true;
  });

  const userQuotaClient = createGmailReadOnlyClient({ fetchImpl: async () => jsonResponse({ error: {
    status: 'PERMISSION_DENIED', errors: [{ reason: 'userRateLimitExceeded' }],
  } }, { status: 403, headers: { 'retry-after': '5' } }) });
  await assert.rejects(userQuotaClient.listMessages(accessToken, { query: 'from:amazon.com' }), (error) => {
    assert.ok(error instanceof GmailSourceError);
    assert.equal(error.code, 'provider_rate_limited', 'a Gmail quota response must not trigger OAuth reauthorization');
    assert.equal(error.status, 429);
    assert.equal(error.retryAfterMs, 5000);
    return true;
  });
});

test('T-PL-GMAIL-05 PL043, PL047: revoked scope and expired tokens stop without retries', async () => {
  let calls = 0;
  const client = createGmailReadOnlyClient({ fetchImpl: async () => {
    calls += 1;
    return jsonResponse({ error: 'invalid_grant' }, { status: 401 });
  } });
  await assert.rejects(client.getProfile(accessToken), (error) => error.code === 'oauth_token_expired');
  assert.equal(calls, 1);
});

test('T-PL-GMAIL-06 PL047: a bounded list response larger than the cap fails before JSON parsing', async () => {
  const client = createGmailReadOnlyClient({ fetchImpl: async () => new Response('x'.repeat(2 * 1024 * 1024 + 1), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  }) });
  await assert.rejects(client.listMessages(accessToken, { query: 'from:amazon.com' }), (error) => error.code === 'response_too_large');
});
