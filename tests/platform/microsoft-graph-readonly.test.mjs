import test from 'node:test';
import assert from 'node:assert/strict';
import { createMicrosoftGraphReadOnlyClient, MicrosoftGraphMailError } from '../../packages/platform/connectors/microsoft-graph-readonly.mjs';

const accessToken = 'synthetic-graph-access-token-value-123456789';
const inboxPath = '/v1.0/me/mailFolders/inbox/messages/delta';
const inboxIdPath = "/v1.0/me/mailfolders('AQMkInbox0001')/messages/delta";
const deltaPageUrl = `https://graph.microsoft.com${inboxIdPath}?%24skiptoken=synthetic-skip-token`;
const deltaNextUrl = `https://graph.microsoft.com${inboxIdPath}?%24skiptoken=synthetic-next-token`;
const deltaFinalUrl = `https://graph.microsoft.com${inboxIdPath}?%24deltatoken=synthetic-delta-token`;
const jsonResponse = (value, { status = 200, headers = {} } = {}) => new Response(JSON.stringify(value), {
  status,
  headers: { 'content-type': 'application/json', ...headers },
});

test('T-PL-GRAPH-01 PL source adapter: reads only the authorized profile fields and normalizes identity privately', async () => {
  let call;
  const client = createMicrosoftGraphReadOnlyClient({ fetchImpl: async (url, init) => {
    call = { url: new URL(url), init };
    return jsonResponse({ id: 'AAMkSyntheticId', mail: 'Owner+Receipts@Example.COM', userPrincipalName: 'unused@example.test', displayName: 'Must not escape' });
  } });

  const profile = await client.getProfile(accessToken);

  assert.deepEqual(profile, { accountId: 'aamksyntheticid', mailboxAddress: 'owner+receipts@example.com' });
  assert.equal(call.url.origin, 'https://graph.microsoft.com');
  assert.equal(call.url.pathname, '/v1.0/me');
  assert.equal(call.url.searchParams.get('$select'), 'id,mail,userPrincipalName');
  assert.equal(call.init.method, 'GET');
  assert.equal(call.init.headers.authorization, `Bearer ${accessToken}`);
  assert.equal(call.init.redirect, 'error');
  assert.equal(call.init.cache, 'no-store');
  assert.equal(call.init.credentials, 'omit');
  assert.match(call.init.headers.prefer, /IdType="ImmutableId"/);
  assert.equal(JSON.stringify(profile).includes('Must not escape'), false);
});

test('T-PL-GRAPH-02 PL source adapter: reads a bounded Inbox delta page and preserves only an opaque Graph cursor', async () => {
  const calls = [];
  const client = createMicrosoftGraphReadOnlyClient({ fetchImpl: async (url, init) => {
    calls.push({ url: new URL(url), init });
    return jsonResponse({
      value: [
        { id: 'AAMkMessage0001', internetMessageId: '<private@example.test>', from: { emailAddress: { address: 'Orders@Example.COM', name: 'Do not retain name' } }, receivedDateTime: '2026-11-30T21:08:04Z', subject: 'Do not retain subject' },
        { id: 'AAMkDeleted0002', '@removed': { reason: 'deleted' } },
      ],
      '@odata.nextLink': deltaNextUrl,
    });
  } });

  const page = await client.listInboxDelta(accessToken, { maxResults: 20 });

  assert.deepEqual(page, {
    messages: [
      { id: 'AAMkMessage0001', senderAddress: 'orders@example.com', subject: 'Do not retain subject', receivedDateTime: '2026-11-30T21:08:04.000Z', removed: false },
      { id: 'AAMkDeleted0002', senderAddress: null, subject: null, receivedDateTime: null, removed: true },
    ],
    nextPageUrl: deltaNextUrl,
    deltaUrl: null,
    coverage: 'unknown',
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.pathname, inboxPath);
  assert.equal(calls[0].url.searchParams.get('$select'), 'id,from,subject,receivedDateTime');
  assert.equal(calls[0].url.searchParams.get('$top'), '20');
  assert.equal(calls[0].init.method, 'GET');
  assert.match(calls[0].init.headers.prefer, /IdType="ImmutableId"/);
  assert.match(calls[0].init.headers.prefer, /odata\.maxpagesize=20/);
  const safeSerialization = JSON.stringify(page);
  assert.equal(safeSerialization.includes('private@example.test'), false);
  assert.equal(safeSerialization.includes('Do not retain name'), false);
});

test('T-PL-GRAPH-03 PL source adapter: follows exactly one same-host delta cursor per call', async () => {
  const urls = [];
  const client = createMicrosoftGraphReadOnlyClient({ fetchImpl: async (url) => {
    urls.push(new URL(url).toString());
    return urls.length === 1
      ? jsonResponse({ value: [], '@odata.nextLink': deltaPageUrl })
      : jsonResponse({ value: [], '@odata.deltaLink': deltaFinalUrl });
  } });

  const first = await client.listInboxDelta(accessToken, { maxResults: 3 });
  const second = await client.listInboxDelta(accessToken, { pageUrl: first.nextPageUrl, maxResults: 3 });

  assert.equal(urls.length, 2);
  assert.equal(urls[1], deltaPageUrl);
  assert.equal(second.nextPageUrl, null);
  assert.equal(second.deltaUrl, deltaFinalUrl);
  assert.equal(second.coverage, 'unknown');
});

test('T-PL-GRAPH-04 PL source adapter: rejects untrusted hosts, paths, and malformed cursor links before fetching', async () => {
  let calls = 0;
  const client = createMicrosoftGraphReadOnlyClient({ fetchImpl: async () => { calls += 1; return jsonResponse({ value: [], '@odata.deltaLink': deltaFinalUrl }); } });

  await assert.rejects(client.listInboxDelta(accessToken, { pageUrl: 'https://evil.example/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=x' }), TypeError);
  await assert.rejects(client.listInboxDelta(accessToken, { pageUrl: 'https://graph.microsoft.com/v1.0/users/another/messages/delta?$deltatoken=x' }), TypeError);
  await assert.rejects(client.listInboxDelta(accessToken, { pageUrl: 'https://user@graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=x' }), TypeError);
  await assert.rejects(client.listInboxDelta(accessToken, { pageUrl: `${deltaPageUrl}#fragment` }), TypeError);
  await assert.rejects(client.listInboxDelta(accessToken, { pageUrl: 'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$filter=receivedDateTime%20ge%202026-01-01' }), TypeError);
  await assert.rejects(client.listInboxDelta(accessToken, { pageUrl: 'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta' }), TypeError);
  assert.equal(calls, 0);
});

test('T-PL-GRAPH-05 PL source adapter: rejects provider-returned cursors outside the fixed Graph Inbox path', async () => {
  const maliciousLinks = [
    'https://evil.example/v1.0/me/mailFolders/inbox/messages/delta?$skiptoken=x',
    'https://graph.microsoft.com/v1.0/users/other/messages/delta?$skiptoken=x',
    'https://graph.microsoft.com/v1.0/me/messages?$skiptoken=x',
  ];
  for (const link of maliciousLinks) {
    const client = createMicrosoftGraphReadOnlyClient({ fetchImpl: async () => jsonResponse({ value: [], '@odata.nextLink': link }) });
    await assert.rejects(client.listInboxDelta(accessToken), (error) => error instanceof MicrosoftGraphMailError && error.code === 'invalid_delta_response');
  }
});

test('T-PL-GRAPH-06 PL source adapter: retrieves one encoded RFC822 message using a read-only fixed-host request', async () => {
  const mime = Buffer.from('From: orders@example.test\r\nSubject: Synthetic receipt\r\nMIME-Version: 1.0\r\n\r\nSynthetic body only.\r\n');
  let call;
  const client = createMicrosoftGraphReadOnlyClient({ fetchImpl: async (url, init) => {
    call = { url: new URL(url), init };
    return new Response(mime, { headers: { 'content-type': 'message/rfc822' } });
  } });

  const message = await client.getRawMessage(accessToken, 'AAMk/Message+id==');

  assert.equal(message.id, 'AAMk/Message+id==');
  assert.equal(message.bytes.toString('utf8'), mime.toString('utf8'));
  assert.equal(message.sizeBytes, mime.byteLength);
  assert.equal(message.messageTrust, 'unverified');
  assert.equal(message.coverage, 'unknown');
  assert.equal(call.url.origin, 'https://graph.microsoft.com');
  assert.equal(call.url.pathname, '/v1.0/me/messages/AAMk%2FMessage%2Bid%3D%3D/$value');
  assert.equal(call.init.method, 'GET');
  assert.equal(call.init.redirect, 'error');
  assert.equal(call.init.cache, 'no-store');
  assert.equal(call.init.credentials, 'omit');
  assert.equal(call.init.headers.accept, 'message/rfc822, application/octet-stream;q=0.9, */*;q=0.1');
  assert.match(call.init.headers.prefer, /IdType="ImmutableId"/);
  message.bytes.fill(0);
  assert.ok(message.bytes.every((byte) => byte === 0));

  const missing = createMicrosoftGraphReadOnlyClient({ fetchImpl: async () => new Response('private provider error', { status: 404 }) });
  await assert.rejects(missing.getRawMessage(accessToken, 'AAMkMissing'), (error) => error.code === 'source_message_missing');
});

test('T-PL-GRAPH-07 PL source adapter: token, identity, message ID, page size, and timeout configuration are bounded', async () => {
  const client = createMicrosoftGraphReadOnlyClient({ fetchImpl: async () => jsonResponse({ id: 'id-1', mail: null, userPrincipalName: 'person@example.test' }) });
  await assert.rejects(client.getProfile('short'), TypeError);
  await assert.rejects(client.getRawMessage(accessToken, '..'), TypeError);
  await assert.rejects(client.listInboxDelta(accessToken, { maxResults: 0 }), TypeError);
  await assert.rejects(client.listInboxDelta(accessToken, { maxResults: 101 }), TypeError);
  assert.throws(() => createMicrosoftGraphReadOnlyClient({ timeoutMs: 500 }), TypeError);
  assert.throws(() => createMicrosoftGraphReadOnlyClient({ maxResponseBytes: 25 * 1024 * 1024 + 1 }), TypeError);
  const badProfile = createMicrosoftGraphReadOnlyClient({ fetchImpl: async () => jsonResponse({ id: 'bad\nid', mail: 'person@example.test' }) });
  await assert.rejects(badProfile.getProfile(accessToken), (error) => error instanceof MicrosoftGraphMailError && error.code === 'invalid_profile_response');
});

test('T-PL-GRAPH-08 PL source adapter: maps revoked scope and provider failures to safe codes without body or token leakage', async () => {
  const cases = [
    [401, 'oauth_token_expired', null],
    [403, 'oauth_scope_or_account_denied', null],
    [404, 'provider_resource_missing', null],
    [429, 'provider_rate_limited', '2'],
    [503, 'provider_temporarily_unavailable', '3'],
  ];
  for (const [status, code, retryAfter] of cases) {
    const secret = `provider error containing ${accessToken}`;
    const client = createMicrosoftGraphReadOnlyClient({ fetchImpl: async () => new Response(secret, {
      status,
      headers: { ...(retryAfter ? { 'retry-after': retryAfter } : {}) },
    }) });
    await assert.rejects(client.getProfile(accessToken), (error) => {
      assert.ok(error instanceof MicrosoftGraphMailError);
      assert.equal(error.code, code);
      assert.equal(error.message.includes(accessToken), false);
      assert.equal(error.message.includes('provider error containing'), false);
      assert.equal(error.retryAfterMs, retryAfter ? Number(retryAfter) * 1000 : null);
      return true;
    });
  }
});

test('T-PL-GRAPH-09 PL source adapter: enforces response caps for advertised and streamed MIME payloads', async () => {
  const content = 'x'.repeat(2049);
  const advertised = createMicrosoftGraphReadOnlyClient({
    maxResponseBytes: 2048,
    fetchImpl: async () => new Response(content, { headers: { 'content-length': String(Buffer.byteLength(content)) } }),
  });
  await assert.rejects(advertised.getRawMessage(accessToken, 'AAMkLargeMessage'), (error) => error.code === 'response_too_large');

  const streamed = createMicrosoftGraphReadOnlyClient({
    maxResponseBytes: 2048,
    fetchImpl: async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('x'.repeat(1024)));
        controller.enqueue(new TextEncoder().encode('x'.repeat(1025)));
        controller.close();
      },
    })),
  });
  await assert.rejects(streamed.getRawMessage(accessToken, 'AAMkStreamedLargeMessage'), (error) => error.code === 'response_too_large');
});

test('T-PL-GRAPH-10 PL source adapter: times out safely and makes repeated reads with identical GET targets', async () => {
  const timeoutClient = createMicrosoftGraphReadOnlyClient({ fetchImpl: async () => { throw new DOMException('internal detail', 'TimeoutError'); } });
  await assert.rejects(timeoutClient.getProfile(accessToken), (error) => error.code === 'provider_timeout' && !error.message.includes('internal detail'));

  const requests = [];
  const repeatClient = createMicrosoftGraphReadOnlyClient({ fetchImpl: async (url, init) => {
    requests.push({ url: new URL(url).toString(), method: init.method });
    return jsonResponse({ value: [{ id: 'AAMkSame', receivedDateTime: '2026-11-29T12:00:00Z' }], '@odata.deltaLink': deltaFinalUrl });
  } });
  const first = await repeatClient.listInboxDelta(accessToken, { maxResults: 10 });
  const second = await repeatClient.listInboxDelta(accessToken, { maxResults: 10 });
  assert.deepEqual(first, second);
  assert.deepEqual(requests, [requests[0], requests[0]]);
  assert.ok(requests.every((request) => request.method === 'GET'));
});
