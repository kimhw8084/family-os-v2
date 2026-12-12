import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import QRCode from 'qrcode';
import JPEG from 'jpeg-js';
import { PNG } from 'pngjs';
import { chmodSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createKeyResolver, createPayloadCryptor, destroyKeyResolver, parseEnvelope, serializeEnvelope, PayloadOpenError,
} from '../../packages/platform/crypto/index.mjs';
import { createGmailOAuthService, GMAIL_DISCLOSURE_VERSION, GMAIL_READONLY_SCOPE, GmailOAuthError } from '../../packages/platform/connectors/gmail-oauth.mjs';
import { createMicrosoftGraphOAuthService, MICROSOFT_GRAPH_DISCLOSURE_VERSION } from '../../packages/platform/connectors/microsoft-graph-oauth.mjs';
import { NotFoundError, resolvePrincipal } from '../../packages/platform/authz/index.mjs';
import { createHousehold } from '../../packages/platform/household/index.mjs';
import { openDatabase } from '../../packages/platform/db/index.mjs';
import { createEncryptedArtifactStore } from '../../packages/platform/artifacts/index.mjs';
import { registerConnector, createSourceAccount, createImportBatch } from '../../packages/platform/sources/index.mjs';
import { createPurchaseRepository } from '../../packages/modules/purchases/repository.mjs';
import { normalizeAmazonGmailCandidate, parseEml } from '../../packages/platform/importers/index.mjs';
import { inspectReturnLabelPdfIsolated } from '../../packages/platform/importers/process.mjs';
import { fixture, NOW } from './helpers.mjs';
import { makeZipArchive } from '../helpers/zip-archive.mjs';

const CONFIG = Object.freeze({
  clientId: 'synthetic-family-os.apps.googleusercontent.com',
  clientSecret: 'synthetic-google-oauth-client-secret-do-not-persist',
  redirectUri: 'https://family.example.test/api/connectors/google-gmail/callback',
});
const OUTLOOK_CONFIG = Object.freeze({
  clientId: '11111111-2222-3333-4444-555555555555',
  clientSecret: 'synthetic-microsoft-oauth-secret-do-not-persist',
  redirectUri: 'https://family.example.test/api/connectors/microsoft-graph/callback',
});
const ACCESS = 'synthetic-gmail-access-token-0001';
const REFRESH = 'synthetic-gmail-refresh-token-0001';
const MESSAGE_ID = 'synthetic-gmail-message-0001';
const EML = Buffer.from([
  'From: order-update@amazon.com',
  'To: synthetic-owner@example.test',
  'Subject: Amazon.com order confirmation',
  'Date: Thu, 26 Nov 2026 12:00:00 +0000',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Your order confirmation is ready.',
  'Order # 111-2222222-3333333',
  'Order Date: 11/26/2026',
  'Order Total: USD 12.34',
  'Item: Synthetic headphones',
  'Quantity: 2',
  'Line total: USD 10.00',
  'Delivered on: 2026-11-27',
  'Return by: 2026-12-04',
  'Item: Synthetic charging cable',
  'Quantity: 1',
  'Line total: USD 2.34',
  'Arriving by: 2026-12-01',
  'Merchant password: SyntheticMerchantPasswordNoStore',
  'One time code: 902184',
  'Payment card: 4111111111111111 CVV: 321',
].join('\r\n'));
const SAFE_EML = Buffer.from(EML.toString('utf8').split('\r\n')
  .filter((line) => !/^(?:Merchant password|One time code|Payment card):/i.test(line))
  .join('\r\n'));
const SHIPMENT_EML = Buffer.from([
  'From: attacker.invalid',
  'To: synthetic-owner@example.test',
  'Subject: Your package shipped',
  'Date: Thu, 26 Nov 2026 12:00:00 +0000',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Your package shipped on: 2026-11-27.',
  'Order # 111-2222222-3333333',
  'Tracking number: TBA123456789012',
  'Carrier: USPS',
].join('\r\n'));
const CANCELLED_ORDER_EML = Buffer.from([
  'From: order-update@amazon.com',
  'To: synthetic-owner@example.test',
  'Subject: Your Amazon.com order was cancelled',
  'Date: Sat, 28 Nov 2026 12:00:00 +0000',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Your Amazon.com order was cancelled on: 2026-11-28',
  'Order # 123-1010101-0101010',
].join('\r\n'));
const CROSS_PROVIDER_EVENT_EML = Buffer.from([
  'From: returns@ups.com',
  'Subject: UPS return drop-off receipt',
  'Message-ID: <synthetic-cross-provider-event@example.invalid>',
  'Date: Thu, 26 Nov 2026 12:00:00 +0000',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Your return package was dropped off.',
  'Receipt timestamp: 2026-11-28T14:03:12-06:00',
  'Drop-off location: UPS Store #412',
  'Carrier: UPS',
  'Tracking number: 1Z999AA10123456784',
  'Order # 111-2222222-3333333',
].join('\r\n'));

function syntheticPdf(lines) {
  const operations = lines.map((line, index) => `BT /F1 12 Tf 72 ${720 - index * 18} Td (${line}) Tj ET`).join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(operations, 'ascii')} >>\nstream\n${operations}\nendstream`,
  ];
  let document = '%PDF-1.4\n';
  const offsets = [0];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(Buffer.byteLength(document, 'ascii'));
    document += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(document, 'ascii');
  document += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) document += `${String(offset).padStart(10, '0')} 00000 n \n`;
  document += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(document, 'ascii');
}

function amazonReturnLabelEmail(labelPdf, { orderReference = '111-2222222-3333333' } = {}) {
  const boundary = 'family-os-return-label';
  return Buffer.from([
    'From: order-update@amazon.com', 'To: synthetic-owner@example.test',
    'Subject: Amazon.com Your return label is ready', 'Date: Thu, 26 Nov 2026 12:00:00 +0000',
    'MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${boundary}"`, '',
    `--${boundary}`, 'Content-Type: text/plain; charset=utf-8', '',
    `Amazon.com Return label for Order # ${orderReference}`,
    `--${boundary}`, 'Content-Type: application/pdf; name="amazon-return-label.pdf"',
    'Content-Disposition: attachment; filename="amazon-return-label.pdf"', 'Content-Transfer-Encoding: base64', '',
    labelPdf.toString('base64'), `--${boundary}--`, '',
  ].join('\r\n'), 'utf8');
}

function jpegFromPng(pngBytes, quality = 96) {
  const raster = PNG.sync.read(pngBytes);
  try { return JPEG.encode({ width: raster.width, height: raster.height, data: raster.data }, quality).data; }
  finally { raster.data.fill(0); }
}

function amazonReturnQrLabelEmail(labelBytes, {
  orderReference = '111-2222222-3333333', mimeType = 'image/png', fileName = 'amazon-return-qr.png',
} = {}) {
  const boundary = 'family-os-return-qr-label';
  return Buffer.from([
    'From: order-update@amazon.com', 'To: synthetic-owner@example.test',
    'Subject: Amazon.com Your return label with QR code is ready', 'Date: Thu, 26 Nov 2026 12:00:00 +0000',
    'MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${boundary}"`, '',
    `--${boundary}`, 'Content-Type: text/plain; charset=utf-8', '',
    `Amazon.com Return label with QR code for Order # ${orderReference}`,
    `--${boundary}`, `Content-Type: ${mimeType}; name="${fileName}"`,
    `Content-Disposition: attachment; filename="${fileName}"`, 'Content-Transfer-Encoding: base64', '',
    labelBytes.toString('base64'), `--${boundary}--`, '',
  ].join('\r\n'), 'utf8');
}

function createTestCryptor() {
  const key = Buffer.alloc(32, 0x4b);
  const resolver = createKeyResolver({ activeKeyId: 'synthetic-gmail-v1', keys: { 'synthetic-gmail-v1': key } });
  key.fill(0);
  return {
    cryptor: createPayloadCryptor({ activeKeyId: resolver.activeKeyId, resolveKey: resolver.resolveKey }),
    close: () => destroyKeyResolver(resolver),
  };
}

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
}

function tokenReply(accessToken = ACCESS, refreshToken = REFRESH, expiresIn = 3600, scope = GMAIL_READONLY_SCOPE) {
  return { access_token: accessToken, refresh_token: refreshToken, token_type: 'Bearer', expires_in: expiresIn, scope };
}

function makeGoogleStub({ messages = [MESSAGE_ID], raw = EML, rawById = {}, internalDate = '1795694400000',
  profileEmailAddress = 'synthetic-owner@example.test', scope = GMAIL_READONLY_SCOPE,
  refresh = tokenReply('synthetic-gmail-access-token-0002', REFRESH), auth = tokenReply(), revokeStatus = 200, onCall = () => {} } = {}) {
  const calls = [];
  let revokeCallCount = 0;
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method ?? 'GET';
    const body = new URLSearchParams(init.body ?? '');
    const call = { url, method, headers: new Headers(init.headers), body };
    calls.push(call);
    onCall(call);
    if (url.origin === 'https://oauth2.googleapis.com' && url.pathname === '/token') {
      if (body.get('grant_type') === 'authorization_code') return jsonResponse({ ...auth, scope });
      if (body.get('grant_type') === 'refresh_token') return jsonResponse(refresh, refresh.error ? 400 : 200);
    }
    if (url.origin === 'https://oauth2.googleapis.com' && url.pathname === '/revoke') {
      const status = Array.isArray(revokeStatus) ? revokeStatus[Math.min(revokeCallCount, revokeStatus.length - 1)] : revokeStatus;
      revokeCallCount += 1;
      return new Response(null, { status });
    }
    if (url.origin === 'https://gmail.googleapis.com' && url.pathname === '/gmail/v1/users/me/profile') {
      const emailAddress = typeof profileEmailAddress === 'function' ? profileEmailAddress() : profileEmailAddress;
      return jsonResponse({ emailAddress, historyId: 'synthetic-history-0001', messagesTotal: null, threadsTotal: null });
    }
    if (url.origin === 'https://gmail.googleapis.com' && url.pathname === '/gmail/v1/users/me/messages') {
      return jsonResponse({ messages: messages.map((id) => ({ id, threadId: `thread-${id}` })), nextPageToken: null, resultSizeEstimate: messages.length });
    }
    if (url.origin === 'https://gmail.googleapis.com' && url.pathname.startsWith('/gmail/v1/users/me/messages/')) {
      const id = decodeURIComponent(url.pathname.split('/').at(-1));
      const messageRaw = rawById[id] ?? raw;
      return jsonResponse({ id, threadId: `thread-${id}`, ...(internalDate === undefined ? {} : { internalDate }), sizeEstimate: messageRaw.byteLength, raw: messageRaw.toString('base64url') });
    }
    return jsonResponse({ error: { status: 'NOT_FOUND' } }, 404);
  };
  return { fetchImpl, calls };
}

function buildService(db, cryptor, options = {}) {
  const google = options.google ?? makeGoogleStub(options.stubOptions);
  const service = createGmailOAuthService(db, {
    clientConfig: options.clientConfig === undefined ? CONFIG : options.clientConfig,
    cryptor,
    fetchImpl: google.fetchImpl,
    ...(options.gmailClient ? { gmailClient: options.gmailClient } : {}),
    ...(options.artifactStore ? { artifactStore: options.artifactStore } : {}),
    ...(options.scanArtifact ? { scanArtifact: options.scanArtifact } : {}),
    ...(options.purchaseRepository ? { purchaseRepository: options.purchaseRepository } : {}),
    ...(options.parseMessage ? { parseMessage: options.parseMessage } : {}),
  });
  return { service, google };
}

function privateTempDirectory() {
  const directory = mkdtempSync(join(realpathSync(tmpdir()), 'family-os-gmail-handoff-'));
  chmodSync(directory, 0o700);
  return directory;
}

function removeTempDirectory(directory) {
  try { chmodSync(directory, 0o700); } catch {}
  rmSync(directory, { recursive: true, force: true });
}

function start(service, owner, options = {}) {
  return service.startConnect(owner, { disclosureVersion: GMAIL_DISCLOSURE_VERSION, ...options });
}

async function connect(service, owner, { now = NOW, query = 'from:amazon.com', stateCookie = undefined, automaticPurchaseReviews = false, automaticEventObservations = false, automaticReturnQrImages = false, automaticReturnQrJpegs = false } = {}) {
  const started = start(service, owner, { confirmed: true, query, automaticPurchaseReviews, automaticEventObservations, automaticReturnQrImages, automaticReturnQrJpegs, now });
  const authorizationUrl = new URL(started.authorizationUrl);
  const state = authorizationUrl.searchParams.get('state');
  const result = await service.handleCallback(owner, {
    state,
    stateCookieValue: stateCookie ?? started.csrfCookieValue,
    code: 'synthetic-authorization-code-0001',
    now,
  });
  return { started, state, result };
}

function buildOutlookEventService(db, cryptor, { artifactStore, purchaseRepository, scanArtifact }) {
  const graphClient = {
    async getProfile() { return { accountId: 'synthetic-outlook-account-cross-source', mailboxAddress: 'synthetic-outlook@example.test' }; },
    async listInboxDelta() {
      return {
        messages: [{ id: 'AAMkSyntheticCrossProviderEvent0001', senderAddress: 'order-update@amazon.com',
          subject: 'Amazon.com refund issued', receivedDateTime: NOW, removed: false }],
        nextPageUrl: null, deltaUrl: 'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?%24deltatoken=synthetic-cross-source', coverage: 'unknown',
      };
    },
    async getRawMessage(accessToken, messageId) {
      assert.equal(accessToken, 'synthetic-outlook-access-token-123456789');
      assert.equal(messageId, 'AAMkSyntheticCrossProviderEvent0001');
      const bytes = Buffer.from(CROSS_PROVIDER_EVENT_EML);
      return { id: messageId, bytes, sizeBytes: bytes.byteLength, messageTrust: 'unverified', coverage: 'unknown' };
    },
  };
  return createMicrosoftGraphOAuthService(db, {
    clientConfig: OUTLOOK_CONFIG,
    cryptor,
    expectedOrigin: 'https://family.example.test',
    fetchImpl: async () => jsonResponse({ token_type: 'Bearer', access_token: 'synthetic-outlook-access-token-123456789',
      refresh_token: 'synthetic-outlook-refresh-token-123456789', expires_in: 3600, scope: 'Mail.Read User.Read' }),
    graphClient,
    artifactStore,
    purchaseRepository,
    scanArtifact,
  });
}

async function connectOutlookEvents(service, owner, now) {
  const started = service.startConnect(owner, {
    confirmed: true,
    disclosureVersion: MICROSOFT_GRAPH_DISCLOSURE_VERSION,
    senderRules: ['amazon.com', 'ups.com'],
    automaticEventObservations: true,
    now,
  });
  const state = new URL(started.authorizationUrl).searchParams.get('state');
  return service.handleCallback(owner, { state, stateCookieValue: started.csrfCookieValue,
    code: 'synthetic-outlook-authorization-code-cross-source', now });
}

test('T-PL093-GMAIL-OAUTH-01 PL038, PL093: account-holder consent gates OAuth and each member can authorize only their private source', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  try {
    const owner = principal();
    const disabled = buildService(db, cryptor, { clientConfig: null }).service;
    assert.throws(() => disabled.startConnect(owner, { confirmed: true, query: 'from:amazon.com', now: NOW }),
      { name: 'GmailOAuthError', code: 'gmail_oauth_not_configured' });
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM source_connectors WHERE provider = ?').get('google-gmail').count, 0);

    const invalidRedirect = buildService(db, cryptor, {
      clientConfig: { ...CONFIG, redirectUri: 'https://attacker.example/callback' },
    }).service;
    assert.throws(() => invalidRedirect.startConnect(owner, { confirmed: true, query: 'from:amazon.com', now: NOW }),
      { name: 'GmailOAuthError', code: 'gmail_oauth_not_configured' });

    const { service } = buildService(db, cryptor);
    assert.throws(() => service.startConnect(owner, { query: 'from:amazon.com', now: NOW }),
      { name: 'GmailOAuthError', code: 'gmail_owner_confirmation_required' });
    assert.throws(() => service.startConnect(owner, { confirmed: true, query: 'from:amazon.com', now: NOW }),
      { name: 'GmailOAuthError', code: 'gmail_disclosure_required' });
    const member = principal('user_member_001');
    const memberConnection = await connect(service, member, { now: NOW, automaticPurchaseReviews: true, automaticEventObservations: true });
    assert.equal(memberConnection.result.coverage, 'unknown');
    assert.equal(service.listStatuses(member).length, 1);
    assert.equal(service.listStatuses(member)[0].sourceOwnerRole, 'member');
    assert.equal(service.listStatuses(member)[0].status, 'connected');
    assert.equal(JSON.stringify(service.listStatuses(member)).includes('synthetic-owner@example.test'), false,
      'provider mailbox identity remains private even from the account holder UI');
    service.setAmazonAccountMapping(member, memberConnection.result.connectorId, {
      confirmed: true, accountLabel: 'Member Amazon', now: NOW,
    });
    assert.equal(service.listStatuses(member)[0].amazonAccountMapping.amazonAccountLabel, 'Member Amazon');
    assert.equal(service.listStatuses(owner).length, 0);
    assert.throws(() => service.getStatus(owner, memberConnection.result.connectorId), NotFoundError);
    assert.throws(() => service.getStatus(principal('user_readonly_001'), memberConnection.result.connectorId), NotFoundError);
    assert.throws(() => service.revokeAmazonAccountMapping(owner, memberConnection.result.connectorId, { confirmed: true, now: NOW }), NotFoundError);
    assert.throws(() => service.startConnect(principal('user_readonly_001'), { confirmed: true, query: 'from:amazon.com', now: NOW }), NotFoundError);
    assert.throws(() => service.listStatuses(principal('user_readonly_001')), NotFoundError);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM source_connectors WHERE provider = ?').get('google-gmail').count, 1);

    const poll = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 1 });
    assert.equal(poll.state, 'completed', 'the worker processes an active member-owned source');
    assert.equal(poll.processed, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM gmail_message_imports WHERE household_id = ? AND owner_id = ?')
      .get(member.householdId, member.userId).count, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM gmail_message_imports WHERE household_id = ? AND owner_id = ?')
      .get(owner.householdId, owner.userId).count, 0, 'member source messages never enter the household owner account');
    assert.equal(service.listImportResults(member).imports.length, 1);
    assert.equal(service.listImportResults(owner).imports.length, 0);
  } finally {
    closeCrypto();
    close();
  }
});

test('T-PL093-GMAIL-DISCLOSURE-02 PL038, PL093: a superseded disclosure blocks callback exchange and background mailbox polling', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const { service, google } = buildService(db, cryptor);
  try {
    const owner = principal();
    const started = start(service, owner, { confirmed: true, query: 'from:amazon.com', now: NOW });
    db.prepare(`INSERT INTO gmail_disclosure_consents
      (disclosure_consent_id, connector_id, household_id, owner_id, disclosure_version, accepted_at)
      VALUES (?, ?, ?, ?, ?, ?)`)
      .run('synthetic-stale-disclosure-0001', started.connectorId, owner.householdId, owner.userId,
        'gmail-readonly-data-use-v0', new Date(Date.parse(NOW) + 1_000).toISOString());
    await assert.rejects(() => service.handleCallback(owner, {
      state: new URL(started.authorizationUrl).searchParams.get('state'),
      stateCookieValue: started.csrfCookieValue,
      code: 'synthetic-authorization-code-0001',
      now: new Date(Date.parse(NOW) + 2_000).toISOString(),
    }), NotFoundError);
    assert.equal(google.calls.length, 0, 'stale disclosure must block before a provider token exchange');

    const connected = await connect(service, owner, { now: new Date(Date.parse(NOW) + 3_000).toISOString() });
    assert.equal(connected.result.status, 'connected');
    db.prepare(`INSERT INTO gmail_disclosure_consents
      (disclosure_consent_id, connector_id, household_id, owner_id, disclosure_version, accepted_at)
      VALUES (?, ?, ?, ?, ?, ?)`)
      .run('synthetic-stale-disclosure-0002', connected.result.connectorId, owner.householdId, owner.userId,
        'gmail-readonly-data-use-v0', new Date(Date.parse(NOW) + 4_000).toISOString());
    const poll = await service.pollOneConnectedAccount({ now: new Date(Date.parse(NOW) + 5_000).toISOString(), maxMessages: 1 });
    assert.deepEqual(poll, { state: 'idle', processed: 0, duplicates: 0, errors: 0, coverage: 'unknown' });
    assert.equal(google.calls.some((call) => call.url.pathname.includes('/messages')), false,
      'stale disclosure must block before a Gmail mailbox request');
  } finally {
    closeCrypto();
    close();
  }
});

test('T-PL093-GMAIL-MULTI-ACCOUNT-01: multiple private Gmail mailboxes poll independently and duplicate OAuth identities are rejected', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  let profileEmailAddress = 'orders@example.test';
  const { service, google } = buildService(db, cryptor, { stubOptions: { profileEmailAddress: () => profileEmailAddress } });
  try {
    const owner = principal();
    const first = await connect(service, owner, { now: NOW, automaticPurchaseReviews: true });
    profileEmailAddress = 'receipts@example.test';
    const atSecond = new Date(Date.parse(NOW) + 1_000).toISOString();
    const second = await connect(service, owner, { now: atSecond, automaticPurchaseReviews: true });
    assert.notEqual(first.result.sourceAccountId, second.result.sourceAccountId);
    assert.deepEqual(new Set(service.listStatuses(owner).map((source) => source.amazonAccountMapping?.amazonAccountLabel ?? source.sourceAccountId)),
      new Set([first.result.sourceAccountId, second.result.sourceAccountId]));
    assert.equal(JSON.stringify(service.listStatuses(owner)).includes('orders@example.test'), false,
      'provider mailbox identity is never returned by the private source register');
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM gmail_connector_credentials WHERE owner_id = ? AND status = 'connected'")
      .get(owner.userId).count, 2);

    profileEmailAddress = 'ORDERS@example.test';
    const duplicate = start(service, owner, { confirmed: true, query: 'from:amazon.com', automaticPurchaseReviews: true, now: atSecond });
    await assert.rejects(() => service.handleCallback(owner, {
      state: new URL(duplicate.authorizationUrl).searchParams.get('state'),
      stateCookieValue: duplicate.csrfCookieValue,
      code: 'synthetic-authorization-code-0001',
      now: atSecond,
    }), { name: 'GmailOAuthError', code: 'gmail_mailbox_already_connected' });
    const pending = db.prepare('SELECT status, encrypted_token_bundle_json FROM gmail_connector_credentials WHERE connector_id = ?')
      .get(duplicate.connectorId);
    assert.equal(pending.status, 'pending');
    assert.equal(pending.encrypted_token_bundle_json, null, 'duplicate identity tokens are never persisted');
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM gmail_connector_credentials WHERE owner_id = ? AND status = 'connected'")
      .get(owner.userId).count, 2);
    assert.ok(google.calls.some((call) => call.url.pathname === '/revoke'), 'the duplicate provider grant is revoked');
    assert.equal(JSON.stringify(service.listStatuses(owner)).includes(ACCESS), false);
    assert.equal(JSON.stringify(db.prepare('SELECT * FROM gmail_connector_credentials').all()).includes('orders@example.test'), false,
      'mailbox identities remain encrypted at rest');
  } finally {
    closeCrypto();
    close();
  }
});

test('T-PL093-GMAIL-LEGACY-01: v4 consent and bundles without a verified identity cannot authorize a second mailbox', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const { service, google } = buildService(db, cryptor);
  try {
    const owner = principal();
    const connected = await connect(service, owner, { now: NOW });
    const context = { purpose: 'gmail.oauth.tokens', householdId: owner.householdId, ownerId: owner.userId,
      recordRef: connected.result.connectorId, schemaVersion: 1 };
    const row = db.prepare('SELECT encrypted_token_bundle_json FROM gmail_connector_credentials WHERE connector_id = ?')
      .get(connected.result.connectorId);
    const legacyBundle = cryptor.openJson(parseEnvelope(row.encrypted_token_bundle_json), context);
    delete legacyBundle.mailboxEmailAddress;
    db.prepare('UPDATE gmail_connector_credentials SET encrypted_token_bundle_json = ? WHERE connector_id = ?')
      .run(serializeEnvelope(cryptor.sealJson(legacyBundle, context)), connected.result.connectorId);
    db.prepare(`INSERT INTO gmail_disclosure_consents
      (disclosure_consent_id, connector_id, household_id, owner_id, disclosure_version, accepted_at)
      VALUES (?, ?, ?, ?, 'gmail-readonly-data-use-v4', ?)`).run(
      'synthetic-v4-consent-before-profile-identity', connected.result.connectorId, owner.householdId, owner.userId,
      new Date(Date.parse(NOW) + 1_000).toISOString());

    const callsBeforeSecondAuthorization = google.calls.length;
    assert.throws(() => start(service, owner, {
      confirmed: true, query: 'from:amazon.com', now: new Date(Date.parse(NOW) + 2_000).toISOString(),
    }), { name: 'GmailOAuthError', code: 'gmail_existing_mailbox_identity_unknown' });
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM gmail_connector_credentials WHERE household_id = ? AND owner_id = ?')
      .get(owner.householdId, owner.userId).count, 1, 'no second source is created until the legacy source is explicitly revoked');
    assert.equal(google.calls.length, callsBeforeSecondAuthorization,
      'the prior source consent is never silently upgraded by a new OAuth request');
  } finally {
    closeCrypto();
    close();
  }
});

test('T-PL093-GMAIL-OAUTH-02 PL038, PL093: state cookie, PKCE, one-time callback and exact gmail.readonly scope protect encrypted tokens', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const { service, google } = buildService(db, cryptor);
  try {
    const owner = principal();
    const started = start(service, owner, { confirmed: true, query: 'from:amazon.com', now: NOW });
    const authorization = new URL(started.authorizationUrl);
    const state = authorization.searchParams.get('state');
    assert.equal(authorization.origin + authorization.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
    assert.deepEqual(authorization.searchParams.get('scope'), GMAIL_READONLY_SCOPE);
    assert.equal(authorization.searchParams.get('include_granted_scopes'), 'false');
    assert.equal(authorization.searchParams.get('prompt'), 'consent select_account', 'the owner can add another mailbox without silently reusing the first Google account');
    assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256');
    assert.match(authorization.searchParams.get('code_challenge'), /^[A-Za-z0-9_-]{43}$/);
    assert.equal(started.csrfCookieMaxAgeSeconds, 600);
    assert.equal(authorization.searchParams.has('from:amazon.com'), false);
    assert.equal(authorization.toString().includes('from%3Aamazon.com'), false);
    assert.equal(google.calls.length, 0);
    const disclosure = db.prepare('SELECT * FROM gmail_disclosure_consents WHERE connector_id = ?').get(started.connectorId);
    assert.equal(disclosure.disclosure_version, GMAIL_DISCLOSURE_VERSION);
    assert.equal(disclosure.accepted_at, NOW);
    assert.throws(() => db.prepare('UPDATE gmail_disclosure_consents SET disclosure_version = ? WHERE disclosure_consent_id = ?')
      .run('rewritten', disclosure.disclosure_consent_id), /append-only/);
    assert.throws(() => db.prepare('DELETE FROM gmail_disclosure_consents WHERE disclosure_consent_id = ?')
      .run(disclosure.disclosure_consent_id), /retained/);
    assert.deepEqual(service.listStatuses(owner).map((item) => ({ disclosureVersion: item.disclosureVersion, coverage: item.coverage })), [
      { disclosureVersion: GMAIL_DISCLOSURE_VERSION, coverage: 'unknown' },
    ]);

    await assert.rejects(() => service.handleCallback(owner, {
      state, stateCookieValue: 'attacker-state-cookie', code: 'synthetic-authorization-code-0001', now: NOW,
    }), { name: 'GmailOAuthError', code: 'gmail_oauth_state_invalid' });
    await assert.rejects(() => service.handleCallback(principal('user_member_001'), {
      state, stateCookieValue: started.csrfCookieValue, code: 'synthetic-authorization-code-0001', now: NOW,
    }), { name: 'GmailOAuthError', code: 'gmail_oauth_state_expired_or_used' });

    const connected = await service.handleCallback(owner, {
      state, stateCookieValue: started.csrfCookieValue, code: 'synthetic-authorization-code-0001', now: NOW,
    });
    assert.equal(connected.status, 'connected');
    assert.equal(connected.scope, 'gmail.readonly');
    assert.equal(connected.coverage, 'unknown');
    const grantCall = google.calls.find((call) => call.url.pathname === '/token');
    const verifier = grantCall.body.get('code_verifier');
    assert.ok(verifier);
    assert.equal(createHash('sha256').update(verifier).digest('base64url'), authorization.searchParams.get('code_challenge'));
    assert.equal(grantCall.body.get('client_secret'), CONFIG.clientSecret);
    assert.equal(grantCall.url.origin, 'https://oauth2.googleapis.com');

    const stored = db.prepare('SELECT * FROM gmail_connector_credentials WHERE connector_id = ?').get(connected.connectorId);
    assert.equal(stored.status, 'connected');
    assert.equal(stored.coverage_status, 'unknown');
    assert.doesNotMatch(stored.encrypted_token_bundle_json, /synthetic-gmail-access-token-0001/);
    assert.doesNotMatch(stored.encrypted_token_bundle_json, /synthetic-gmail-refresh-token-0001/);
    assert.doesNotMatch(stored.encrypted_token_bundle_json, /from:amazon\.com/);
    assert.equal(db.prepare('SELECT credential_key_ref FROM source_connectors WHERE connector_id = ?').get(connected.connectorId).credential_key_ref, null);
    const stateRow = db.prepare('SELECT * FROM gmail_oauth_states WHERE connector_id = ?').get(connected.connectorId);
    assert.equal(stateRow.state_sha256, createHash('sha256').update(state).digest('hex'));
    assert.equal(stateRow.encrypted_request_json, null);
    assert.equal(stateRow.consumed_at, NOW);
    await assert.rejects(() => service.handleCallback(owner, {
      state, stateCookieValue: started.csrfCookieValue, code: 'synthetic-authorization-code-0001', now: NOW,
    }), { name: 'GmailOAuthError', code: 'gmail_oauth_state_expired_or_used' });
  } finally {
    closeCrypto();
    close();
  }
});

test('T-PL053: Gmail source health separates the last attempt from the last successful read and never promotes coverage', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const { service } = buildService(db, cryptor);
  try {
    const owner = principal();
    const { result } = await connect(service, owner);
    const successAt = new Date(Date.parse(NOW) + 5_000).toISOString();
    const success = await service.pollOneConnectedAccount({ now: successAt, maxMessages: 1 });
    assert.equal(success.state, 'completed');
    assert.equal(success.errors, 0);
    let status = service.listStatuses(owner)[0];
    assert.equal(status.lastAttemptAt, successAt);
    assert.equal(status.lastSuccessfulReadAt, successAt);
    assert.equal(status.lastPollAt, successAt);
    assert.equal(status.coverage, 'unknown', 'a successful provider page does not prove complete mailbox coverage');
    assert.equal(service.listStatuses(principal('user_member_001')).length, 0,
      'a member sees only their own private Gmail connections');

    const failedAt = new Date(Date.parse(successAt) + 60_000).toISOString();
    const failingGoogle = makeGoogleStub({ onCall: (call) => {
      if (call.url.origin === 'https://gmail.googleapis.com' && call.url.pathname === '/gmail/v1/users/me/messages') {
        throw new Error('synthetic transient provider failure');
      }
    } });
    const failingWorker = buildService(db, cryptor, { google: failingGoogle }).service;
    await assert.rejects(() => failingWorker.pollOneConnectedAccount({ now: failedAt, maxMessages: 1 }), { name: 'GmailSourceError', code: 'provider_unreachable' });
    status = service.listStatuses(owner)[0];
    assert.equal(status.lastAttemptAt, failedAt);
    assert.equal(status.lastSuccessfulReadAt, successAt, 'failed retry cannot overwrite the prior successful read');
    assert.equal(status.lastPollAt, failedAt, 'legacy poll finish time remains separate from successful read time');
    assert.equal(status.coverage, 'unknown');
    assert.equal(JSON.stringify(status).includes(ACCESS), false);
    assert.equal(JSON.stringify(status).includes(REFRESH), false);
    assert.equal(status.connectorId, result.connectorId);
  } finally {
    closeCrypto();
    close();
  }
});

test('T-PR006 / T-PL040-GMAIL-SOURCE-01: automatic Gmail import preserves unverified RFC identifiers only inside the owner-encrypted preview', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const attachmentBytes = 'synthetic-label-bytes-01';
  const raw = Buffer.from([
    'From: synthetic@example.test', 'Message-ID: <synthetic-order-01@amazon.example>',
    'In-Reply-To: <synthetic-thread-01@amazon.example>', 'Subject: Synthetic receipt attachment', 'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="source-proof"', '',
    '--source-proof', 'Content-Type: text/plain; charset=utf-8', '',
    'Order # 111-2222222-3333333', 'Order Date: 11/26/2026', 'Order Total: USD 12.34',
    '--source-proof', 'Content-Type: application/octet-stream',
    'Content-Disposition: attachment; filename="private-label.txt"', 'Content-Transfer-Encoding: base64', '',
    Buffer.from(attachmentBytes).toString('base64'), '--source-proof--',
  ].join('\r\n'));
  const { service } = buildService(db, cryptor, { stubOptions: { raw, internalDate: '1795694400000' } });
  try {
    const owner = principal();
    const { result } = await connect(service, owner);
    const poll = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 1 });
    assert.equal(poll.processed, 1);
    const row = db.prepare(`SELECT source_account_id, source_message_id, content_sha256, provider_internal_date,
        encrypted_preview_json, household_id, owner_id FROM gmail_message_imports WHERE source_account_id = ?`)
      .get(result.sourceAccountId);
    assert.equal(row.source_account_id, result.sourceAccountId);
    assert.equal(row.source_message_id, MESSAGE_ID);
    assert.equal(row.content_sha256, createHash('sha256').update(raw).digest('hex'));
    assert.equal(row.provider_internal_date, '2026-11-26T12:00:00.000Z', 'independent UTC oracle for Gmail internalDate milliseconds');
    assert.equal(row.household_id, owner.householdId);
    assert.equal(row.owner_id, owner.userId);
    assert.doesNotMatch(row.encrypted_preview_json, /private-label\.txt|synthetic-label-bytes-01|43c65c60d9ebb4425a691a259156ae5442685d705e645a276c7fc920c45b6f63|synthetic-order-01|synthetic-thread-01/,
      'attachment data and RFC message identifiers remain inside the owner-encrypted preview envelope');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM source_artifacts WHERE import_batch_id = ?')
      .get(service.listImportResults(owner).imports[0].importBatchId).count, 0,
    'uninspected attachment bytes are not retained as an artifact');

    const listed = service.listImportResults(owner).imports[0];
    assert.doesNotMatch(JSON.stringify(listed), /synthetic-order-01|synthetic-thread-01/,
      'RFC identifiers are absent from the ordinary import list');
    assert.equal(listed.providerTimestamp, row.provider_internal_date);
    const preview = service.readImportPreview(owner, listed.importBatchId);
    assert.equal(preview.providerTimestamp, row.provider_internal_date);
    assert.equal(preview.sourceMessageId, MESSAGE_ID);
    assert.equal(preview.contentSha256, row.content_sha256);
    assert.equal(preview.preview.source.sourceId, result.sourceAccountId);
    assert.equal(preview.preview.source.evidenceId, `gmail-message-${createHash('sha256').update(MESSAGE_ID).digest('hex').slice(0, 32)}`);
    assert.equal(preview.preview.source.contentSha256, row.content_sha256);
    const identity = preview.preview.observations[0].messageIdentity;
    assert.equal(identity.sourceTrust, 'unverified');
    assert.equal(identity.messageId.value, '<synthetic-order-01@amazon.example>');
    assert.equal(identity.inReplyTo.value[0], '<synthetic-thread-01@amazon.example>');
    assert.equal(identity.messageId.provenance.sourceId, result.sourceAccountId);
    assert.equal(identity.messageId.provenance.evidenceId, preview.preview.source.evidenceId);
    assert.deepEqual(preview.preview.observations[0].attachmentEvidence.fingerprints.map(({ ordinal, sha256, byteLength, status }) => ({ ordinal, sha256, byteLength, status })), [
      { ordinal: 1, sha256: '43c65c60d9ebb4425a691a259156ae5442685d705e645a276c7fc920c45b6f63', byteLength: 24, status: 'unverified' },
    ]);
    assert.equal(preview.preview.observations[0].attachmentEvidence.fingerprints[0].provenance.sourceId, result.sourceAccountId);
    assert.equal(preview.preview.observations[0].attachmentEvidence.fingerprints[0].provenance.evidenceId,
      `gmail-message-${createHash('sha256').update(MESSAGE_ID).digest('hex').slice(0, 32)}`);
    assert.throws(() => service.readImportPreview(principal('user_member_001'), listed.importBatchId), NotFoundError);
    assert.deepEqual(service.listImportResults(principal('user_member_001')).imports, [],
      'a member cannot see another account holder’s import history');
  } finally {
    closeCrypto();
    close();
  }
});

test('T-PL040-GMAIL-SOURCE-02 PL040: missing or invalid provider timestamps stay unknown instead of using the email Date header', async () => {
  for (const internalDate of [null, '9007199254740992']) {
    const { db, principal, close } = fixture();
    const { cryptor, close: closeCrypto } = createTestCryptor();
    const { service } = buildService(db, cryptor, { stubOptions: { raw: SAFE_EML, internalDate } });
    try {
      const owner = principal();
      await connect(service, owner);
      assert.equal((await service.pollOneConnectedAccount({ now: NOW, maxMessages: 1 })).processed, 1);
      const imported = service.listImportResults(owner).imports[0];
      assert.equal(imported.providerTimestamp, null);
      assert.equal(service.readImportPreview(owner, imported.importBatchId).providerTimestamp, null);
      assert.equal(db.prepare('SELECT provider_internal_date FROM gmail_message_imports WHERE import_batch_id = ?')
        .get(imported.importBatchId).provider_internal_date, null);
    } finally {
      closeCrypto();
      close();
    }
  }
});

test('T-PL038-GMAIL-INGEST-01 PL036, PL038, PL093, PR002, PR022, PR028: authorized Amazon item candidates persist privately and stay idempotent', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  const purchaseRepository = createPurchaseRepository(db, cryptor);
  let scannerCalls = 0;
  const { service, google } = buildService(db, cryptor, {
    artifactStore,
    scanArtifact: async () => { scannerCalls += 1; throw new Error('event retention is off by default'); },
  });
  try {
    const owner = principal();
    const { result } = await connect(service, owner);
    const poll = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5, maxBytes: 25 * 1024 * 1024 });
    assert.deepEqual({ state: poll.state, processed: poll.processed, duplicates: poll.duplicates, errors: poll.errors, coverage: poll.coverage }, {
      state: 'completed', processed: 1, duplicates: 0, errors: 0, coverage: 'unknown',
    });
    const tableRow = db.prepare('SELECT * FROM gmail_message_imports WHERE source_account_id = ?').get(result.sourceAccountId);
    assert.equal(tableRow.state, 'preview');
    assert.equal(tableRow.coverage_status, 'unknown');
    assert.doesNotMatch(tableRow.encrypted_preview_json, /111-2222222-3333333/);
    assert.doesNotMatch(tableRow.encrypted_preview_json, /SyntheticMerchantPasswordNoStore/);
    assert.doesNotMatch(tableRow.encrypted_preview_json, /Synthetic headphones|Synthetic charging cable/);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM import_batches WHERE source_account_id = ?').get(result.sourceAccountId).count, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM actions WHERE obligation_key LIKE 'gmail-import:%'").get().count, 1);
    assert.equal(service.listImportResults(owner).imports[0].automaticEventObservationState, null);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM source_artifacts WHERE import_batch_id = ?').get(tableRow.import_batch_id).count, 0);
    assert.equal(scannerCalls, 0);

    const previewResult = service.readImportPreview(owner, tableRow.import_batch_id);
    assert.equal(previewResult.state, 'preview');
    assert.equal(previewResult.coverage, 'unknown');
    const observation = previewResult.preview.observations[0];
    assert.equal(observation.state, 'unverified_preview');
    assert.equal(observation.orderId.value, '111-2222222-3333333');
    assert.equal(observation.orderId.status, 'unverified');
    assert.equal(observation.orderId.provenance.sourceId, result.sourceAccountId);
    assert.match(observation.orderId.provenance.evidenceId, /^gmail-message-[a-f0-9]{32}$/);
    assert.deepEqual(observation.orderDate.value, '2026-11-26');
    assert.equal(observation.orderTotal.value.minor, 1234);
    assert.equal(observation.orderTotal.value.currency, 'USD');
    const amazonCandidate = observation.amazonOrderCandidate;
    assert.equal(amazonCandidate.kind, 'amazon_order_confirmation_candidate');
    assert.equal(amazonCandidate.state, 'owner_review_required');
    assert.equal(amazonCandidate.sourceTrust, 'unverified');
    assert.equal(amazonCandidate.coverageStatus, 'unknown');
    assert.equal(amazonCandidate.orderReference.value, '111-2222222-3333333');
    assert.equal(amazonCandidate.orderReference.provenance.sourceId, result.sourceAccountId);
    assert.equal(amazonCandidate.orderDate.value, '2026-11-26');
    assert.deepEqual(amazonCandidate.orderTotal.value, { minor: 1234, currency: 'USD' });
    assert.equal(amazonCandidate.items.value.length, 2);
    assert.equal(amazonCandidate.items.status, 'unverified');
    assert.equal(amazonCandidate.items.value[0].itemName.value, 'Synthetic headphones');
    assert.equal(amazonCandidate.items.value[0].quantity.value, 2);
    assert.deepEqual(amazonCandidate.items.value[0].lineTotal.value, { minor: 1000, currency: 'USD' });
    assert.equal(amazonCandidate.items.value[0].deliveredOn.value, '2026-11-27');
    assert.equal(amazonCandidate.items.value[0].returnBy.value, '2026-12-04');
    assert.equal(amazonCandidate.items.value[1].deliveredOn.value, null, 'an arrival estimate is not delivery evidence');
    assert.equal(amazonCandidate.items.value[1].returnBy.value, null, 'a date without an item-specific return label remains unknown');
    assert.equal(amazonCandidate.itemsCoverage.status, 'unknown');
    assert.equal(amazonCandidate.returnDeadline.value, null);
    assert.equal(amazonCandidate.eligibleReturnMethods.value, null);
    const eventObservation = observation.amazonEventCandidate;
    assert.equal(eventObservation.kind, 'amazon_message_event_candidate');
    assert.equal(eventObservation.eventType.value, 'delivery');
    assert.equal(eventObservation.sourceTrust, 'unverified');
    assert.equal(eventObservation.coverageStatus, 'unknown');
    assert.equal(eventObservation.canonicalEffects.value, false);
    assert.equal(eventObservation.orderReference.value, '111-2222222-3333333');
    assert.equal(eventObservation.eventDate.value, '2026-11-27', 'the delivery notice has its own explicit date, independent from the order date');
    assert.equal(eventObservation.eligibleReturnMethods.value, null);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_import_reviews WHERE import_batch_id = ?').get(tableRow.import_batch_id).count, 0,
      'Gmail message candidates are not copied into artifact-backed purchase reviews without the required source artifact contract');
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM actions WHERE obligation_key LIKE 'gmail-import:%'").get().count, 1,
      'mail ingestion creates one source import review action, not a purchase-order action');
    assert.equal(previewResult.preview.coverage.status, 'unknown');
    assert.equal(previewResult.preview.observations.some((item) => JSON.stringify(item).includes('SyntheticMerchantPasswordNoStore')), false);
    assert.equal(previewResult.preview.observations.some((item) => JSON.stringify(item).includes('902184')), false);
    assert.equal(previewResult.preview.observations.some((item) => JSON.stringify(item).includes('4111111111111111')), false);

    const outsider = principal('user_member_001');
    assert.throws(() => service.readImportPreview(outsider, tableRow.import_batch_id), NotFoundError);
    assert.deepEqual(service.listImportResults(outsider).imports, []);
    assert.throws(() => service.getStatus(outsider, result.connectorId), NotFoundError);
    const other = createHousehold(db, { ownerUserId: 'user_other_household_001', displayName: 'Other Synthetic Home', now: NOW });
    const foreignPrincipal = { userId: 'user_other_household_001', householdId: other.householdId };
    assert.throws(() => service.getStatus(foreignPrincipal, result.connectorId), NotFoundError);

    const secondPoll = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(secondPoll.duplicates, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM gmail_message_imports WHERE source_account_id = ?').get(result.sourceAccountId).count, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM import_batches WHERE source_account_id = ?').get(result.sourceAccountId).count, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM actions WHERE obligation_key LIKE 'gmail-import:%'").get().count, 1);
    assert.equal(service.getStatus(owner, result.connectorId).coverage, 'unknown');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM source_sync_runs WHERE source_account_id = ?').get(result.sourceAccountId).count, 0);
    assert.ok(google.calls.filter((call) => call.url.origin === 'https://gmail.googleapis.com').every((call) => call.method === 'GET'));
    assert.ok(google.calls.filter((call) => call.url.origin === 'https://gmail.googleapis.com').every((call) => call.headers.get('authorization') === `Bearer ${ACCESS}`));
    assert.ok(google.calls.every((call) => ['https://accounts.google.com', 'https://oauth2.googleapis.com', 'https://gmail.googleapis.com'].includes(call.url.origin)));
    const serializedState = JSON.stringify({
      credentials: db.prepare('SELECT * FROM gmail_connector_credentials').all(),
      messages: db.prepare('SELECT * FROM gmail_message_imports').all(),
      consents: db.prepare('SELECT scope_json FROM consents').all(),
    });
    for (const privateString of [ACCESS, REFRESH, CONFIG.clientSecret, 'from:amazon.com', 'SyntheticMerchantPasswordNoStore', '902184', '4111111111111111']) {
      assert.equal(serializedState.includes(privateString), false, `SQLite must not expose ${privateString}`);
    }
  } finally {
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('T-PL039-GMAIL-CURSOR-01 PL039: independent bounded backfill advances to overlap-safe incremental search without duplicate reviews', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const listCalls = [];
  const message2 = 'synthetic-gmail-message-0002';
  const gmailClient = {
    async getProfile() {
      return { emailAddress: 'synthetic-owner@example.test', historyId: 'synthetic-history-0001', messagesTotal: null, threadsTotal: null };
    },
    async listMessages(_token, request) {
      listCalls.push({ ...request });
      if (listCalls.length === 1) return { messages: [{ id: MESSAGE_ID }], nextPageToken: 'synthetic-page-token-0001', resultSizeEstimate: 2 };
      if (listCalls.length === 2) return { messages: [{ id: message2 }], nextPageToken: null, resultSizeEstimate: 2 };
      if (listCalls.length === 3) return { messages: [{ id: message2 }], nextPageToken: null, resultSizeEstimate: 1 };
      return { messages: [], nextPageToken: null, resultSizeEstimate: 0 };
    },
    async getRawMessage(_token, id) {
      return { bytes: Buffer.from(SAFE_EML), sizeBytes: SAFE_EML.byteLength, messageId: id };
    },
  };
  const { service } = buildService(db, cryptor, { gmailClient });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, { now: NOW, query: 'from:amazon.com' });
    const at = (offset) => new Date(Date.parse(NOW) + offset * 1000).toISOString();

    const first = await service.pollOneConnectedAccount({ now: at(0), maxMessages: 1 });
    assert.equal(first.state, 'completed');
    assert.equal(listCalls[0].query, 'from:amazon.com', 'first pass is the owner-approved full backfill');
    assert.equal(listCalls[0].pageToken, null);

    const second = await service.pollOneConnectedAccount({ now: at(1), maxMessages: 1 });
    assert.equal(second.state, 'completed');
    assert.equal(listCalls[1].query, 'from:amazon.com', 'backfill pages preserve the exact approved query');
    assert.equal(listCalls[1].pageToken, 'synthetic-page-token-0001');

    const third = await service.pollOneConnectedAccount({ now: at(2), maxMessages: 1 });
    assert.equal(third.state, 'completed');
    assert.equal(third.duplicates, 1, 'one-second overlap is harmless and deduplicated by source message ID');
    const afterInitialBackfill = Math.floor(Date.parse(NOW) / 1000) - 1;
    assert.equal(listCalls[2].query, `(from:amazon.com) after:${afterInitialBackfill}`);
    assert.equal(listCalls[2].pageToken, null, 'a new incremental cycle starts with its own cursor');

    const fourth = await service.pollOneConnectedAccount({ now: at(3), maxMessages: 1 });
    assert.equal(fourth.state, 'completed');
    assert.equal(listCalls[3].query, `(from:amazon.com) after:${Math.floor(Date.parse(at(2)) / 1000) - 1}`,
      'completion advances the mailbox cursor to this independently scanned round');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM gmail_message_imports WHERE source_account_id = ?').get(result.sourceAccountId).count, 2);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM actions WHERE obligation_key LIKE \'gmail-import:%\'').get().count, 2,
      'the overlap must not create a second owner review');
    assert.equal(db.prepare('SELECT DISTINCT coverage_status FROM gmail_message_imports WHERE source_account_id = ?').get(result.sourceAccountId).coverage_status, 'unknown');
    const encrypted = db.prepare('SELECT encrypted_token_bundle_json FROM gmail_connector_credentials WHERE connector_id = ?').get(result.connectorId).encrypted_token_bundle_json;
    assert.doesNotMatch(encrypted, /from:amazon\.com|completedAfter|fullBackfillRequired/,
      'query and cursor metadata remain encrypted at rest');
  } finally {
    closeCrypto();
    close();
  }
});

test('T-PL039-GMAIL-CURSOR-02 PL039: legacy in-flight cursor drains safely then replays a full backfill before enabling incrementals', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const listCalls = [];
  const message2 = 'synthetic-gmail-message-0003';
  const gmailClient = {
    async getProfile() {
      return { emailAddress: 'synthetic-owner@example.test', historyId: 'synthetic-history-0001', messagesTotal: null, threadsTotal: null };
    },
    async listMessages(_token, request) {
      listCalls.push({ ...request });
      return { messages: [{ id: MESSAGE_ID }, { id: message2 }], nextPageToken: null, resultSizeEstimate: 2 };
    },
    async getRawMessage(_token, id) {
      return { bytes: Buffer.from(SAFE_EML), sizeBytes: SAFE_EML.byteLength, messageId: id };
    },
  };
  const { service } = buildService(db, cryptor, { gmailClient });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, { now: NOW, query: 'from:amazon.com' });
    const credential = db.prepare('SELECT encrypted_token_bundle_json FROM gmail_connector_credentials WHERE connector_id = ?').get(result.connectorId);
    const context = {
      purpose: 'gmail.oauth.tokens', householdId: owner.householdId, ownerId: owner.userId,
      recordRef: result.connectorId, schemaVersion: 1,
    };
    const current = cryptor.openJson(parseEnvelope(credential.encrypted_token_bundle_json), context);
    const legacyKeys = ['accessToken', 'accessTokenExpiresAt', 'grantedScopes', 'nextPageToken', 'pageToken', 'pendingMessageIds', 'pendingOffset', 'query', 'refreshToken', 'refreshTokenExpiresAt'];
    const legacy = Object.fromEntries(legacyKeys.map((key) => [key, current[key]]));
    legacy.pageToken = 'synthetic-legacy-page-token';
    legacy.nextPageToken = 'synthetic-legacy-next-page-token';
    legacy.pendingMessageIds = [MESSAGE_ID];
    legacy.pendingOffset = 0;
    db.prepare('UPDATE gmail_connector_credentials SET encrypted_token_bundle_json = ? WHERE connector_id = ?')
      .run(serializeEnvelope(cryptor.sealJson(legacy, context)), result.connectorId);

    const first = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 1 });
    assert.equal(first.processed, 1, 'the already-fetched legacy message is retained and drained');
    assert.equal(listCalls.length, 0, 'the old continuation token is not trusted as a completed backfill');

    const at = new Date(Date.parse(NOW) + 1_000).toISOString();
    const second = await service.pollOneConnectedAccount({ now: at, maxMessages: 2 });
    assert.equal(second.duplicates, 1);
    assert.equal(second.processed, 1);
    assert.deepEqual(listCalls, [{ query: 'from:amazon.com', pageToken: null, maxResults: 2 }],
      'the next bounded cycle replays the full approved search before it can store a cursor');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM gmail_message_imports WHERE source_account_id = ?').get(result.sourceAccountId).count, 2);
    const stored = db.prepare('SELECT encrypted_token_bundle_json FROM gmail_connector_credentials WHERE connector_id = ?').get(result.connectorId);
    assert.doesNotMatch(stored.encrypted_token_bundle_json, /synthetic-legacy-page-token|completedAfter/);
  } finally {
    closeCrypto();
    close();
  }
});

test('T-PL039-GMAIL-CURSOR-03 PL039: concurrent owner connectors retain separate queries, cursors, and private imports', async () => {
  const { db, household, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const firstOwner = principal();
  const secondUserId = 'user_owner_second_001';
  const secondHousehold = createHousehold(db, { ownerUserId: secondUserId, displayName: 'Synthetic Second Home', now: NOW });
  const secondOwner = resolvePrincipal(db, { userId: secondUserId, householdId: secondHousehold.householdId });
  const at = (offset) => new Date(Date.parse(NOW) + offset * 1000).toISOString();
  const firstMessage = 'synthetic-gmail-owner-one-0001';
  const secondMessage = 'synthetic-gmail-owner-two-0001';
  const listCalls = [];
  const gmailClient = {
    async getProfile() {
      return { emailAddress: 'synthetic-owner@example.test', historyId: 'synthetic-history-0001', messagesTotal: null, threadsTotal: null };
    },
    async listMessages(_token, request) {
      listCalls.push({ ...request });
      if (request.query === 'from:amazon.com') return { messages: [{ id: firstMessage }], nextPageToken: null, resultSizeEstimate: 1 };
      if (request.query === 'from:amazon.co.uk') return { messages: [{ id: secondMessage }], nextPageToken: null, resultSizeEstimate: 1 };
      if (request.query.startsWith('(from:amazon.com) after:') || request.query.startsWith('(from:amazon.co.uk) after:')) {
        return { messages: [], nextPageToken: null, resultSizeEstimate: 0 };
      }
      assert.fail(`unexpected owner query: ${request.query}`);
    },
    async getRawMessage(_token, id) {
      return { bytes: Buffer.from(SAFE_EML), sizeBytes: SAFE_EML.byteLength, messageId: id };
    },
  };
  const { service } = buildService(db, cryptor, { gmailClient });
  try {
    const firstConnection = await connect(service, firstOwner, { now: NOW, query: 'from:amazon.com' });
    const secondConnection = await connect(service, secondOwner, { now: at(1), query: 'from:amazon.co.uk' });

    assert.equal((await service.pollOneConnectedAccount({ now: at(2), maxMessages: 1 })).processed, 1);
    assert.equal((await service.pollOneConnectedAccount({ now: at(3), maxMessages: 1 })).processed, 1);
    assert.equal((await service.pollOneConnectedAccount({ now: at(4), maxMessages: 1 })).state, 'completed');
    assert.equal((await service.pollOneConnectedAccount({ now: at(5), maxMessages: 1 })).state, 'completed');

    assert.deepEqual(listCalls, [
      { query: 'from:amazon.com', pageToken: null, maxResults: 1 },
      { query: 'from:amazon.co.uk', pageToken: null, maxResults: 1 },
      { query: `(from:amazon.com) after:${Math.floor(Date.parse(at(2)) / 1000) - 1}`, pageToken: null, maxResults: 1 },
      { query: `(from:amazon.co.uk) after:${Math.floor(Date.parse(at(3)) / 1000) - 1}`, pageToken: null, maxResults: 1 },
    ], 'each connector advances only from its own approved query and completed scan time');
    assert.equal(service.listImportResults(firstOwner).imports.length, 1);
    assert.equal(service.listImportResults(secondOwner).imports.length, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM gmail_message_imports WHERE source_account_id = ?').get(firstConnection.result.sourceAccountId).count, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM gmail_message_imports WHERE source_account_id = ?').get(secondConnection.result.sourceAccountId).count, 1);
    assert.equal(household.householdId === secondHousehold.householdId, false);
  } finally {
    closeCrypto();
    close();
  }
});

test('T-PL038-GMAIL-AUTO-01 PR002, PR022, PR028: explicit automation consent creates encrypted, scanned, owner-private pending order reviews', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  const purchaseRepository = createPurchaseRepository(db, cryptor);
  let scanCount = 0;
  const scanArtifact = async (bytes) => {
    scanCount += 1;
    assert.deepEqual(bytes, SAFE_EML);
    return { engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' };
  };
  const { service } = buildService(db, cryptor, {
    artifactStore, purchaseRepository, scanArtifact,
    stubOptions: { raw: SAFE_EML },
  });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, { automaticPurchaseReviews: true });
    assert.equal(service.listStatuses(owner)[0].automaticPurchaseReviews, true);
    const poll = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(poll.processed, 1);
    assert.equal(scanCount, 1);

    const message = db.prepare('SELECT import_batch_id FROM gmail_message_imports WHERE source_account_id = ?').get(result.sourceAccountId);
    const automatic = db.prepare('SELECT * FROM gmail_automatic_purchase_reviews WHERE import_batch_id = ?').get(message.import_batch_id);
    assert.equal(automatic.state, 'created_pending_review', automatic.detail_code ?? 'no detail code');
    assert.equal(automatic.detail_code, null);
    assert.ok(automatic.review_ref);
    assert.equal(automatic.automatically_observed_order_count, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_import_reviews WHERE import_batch_id = ?').get(message.import_batch_id).count, 1);
    const review = await purchaseRepository.getImportReview(owner, automatic.review_ref);
    assert.equal(review.reviewState, 'pending_review');
    assert.equal(review.observations.coverage.status, 'unknown');
    assert.equal(review.automaticallyObservedOrderCount, 1);
    assert.equal(review.ownerConfirmationRequiredCount, 0);
    const [order] = await purchaseRepository.listOrders(owner, automatic.review_ref);
    assert.equal(order.reviewState, 'pending_review');
    assert.equal(order.automaticSourceKind, 'gmail_amazon_order_confirmation_v1');
    assert.equal(order.ownerConfirmationRequired, false);
    assert.equal(order.reviewedAt, null, 'automatic source observation is not represented as an owner confirmation');
    assert.equal(order.observation.orderDate.status, 'unverified');
    assert.equal(order.observation.sourceCoverage.value, null);
    const itemRows = await purchaseRepository.listItems(owner, order.orderRef);
    assert.equal(itemRows[0].observation.returnEligibility.value, null);
    assert.equal(itemRows[0].observation.eligibleReturnMethods.value, null);
    assert.equal(itemRows[0].observation.dropOffEligibility.value, null);
    assert.equal(service.listImportResults(owner).imports[0].automaticPurchaseReviewState, 'created_pending_review');
    assert.equal(service.listImportResults(owner).imports[0].automaticallyObservedOrderCount, 1);
    const itemDecision = await purchaseRepository.decideItem(owner, {
      itemRef: itemRows[0].itemRef, expectedVersion: itemRows[0].version,
      clientActionId: 'automatic-observation-keep-01', state: 'keep', now: NOW,
    });
    assert.equal(itemDecision.decisionState, 'keep', 'owner item disposition can follow without a redundant order-confirmation action');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_return_intents WHERE household_id = ?').get(owner.householdId).count, 0,
      'keeping an auto-observed item creates no merchant action');

    const secondPoll = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(secondPoll.duplicates, 1);
    assert.equal(scanCount, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_import_reviews WHERE import_batch_id = ?').get(message.import_batch_id).count, 1);
    await assert.rejects(() => purchaseRepository.getImportReview(principal('user_member_001'), automatic.review_ref), NotFoundError);
  } finally {
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('A1-GMAIL-LIFECYCLE-FIXTURE-DB-01: representative synthetic orders and lifecycle emails persist once through the authorized worker path', async (t) => {
  const fixtureSets = [
    JSON.parse(readFileSync(new URL('../fixtures/amazon-automation-evaluation.json', import.meta.url), 'utf8')),
    JSON.parse(readFileSync(new URL('../fixtures/amazon-email-template-expansion-v1.json', import.meta.url), 'utf8')),
  ];
  const cases = fixtureSets.flatMap((set) => set.cases.map((fixtureCase) => ({ fixtureSet: set.fixtureSet, ...fixtureCase })));
  assert.equal(cases.length, 26);
  const candidatePreviews = await Promise.all(cases.map((fixtureCase) => parseEml({
    bytes: Buffer.from(fixtureCase.eml, 'utf8'),
    source: { sourceId: 'synthetic-owner:fixture-mailbox', evidenceId: `synthetic-fixture-${fixtureCase.id}`, capturedAt: NOW },
  }, { authorizedSource: 'owner-authorized-gmail-readonly' })));
  const expectedEventCount = candidatePreviews.filter(({ observations = [] }) =>
    observations[0]?.amazonEventCandidate || observations[0]?.returnReceiptCandidate).length;
  const expectedArtifactCount = candidatePreviews.filter(({ observations = [] }) =>
    observations[0]?.amazonOrderCandidate || observations[0]?.amazonEventCandidate || observations[0]?.returnReceiptCandidate).length;
  assert.equal(expectedEventCount, 21, 'the fixture oracle identifies 21 order/lifecycle event candidates for persistence');
  assert.equal(expectedArtifactCount, 21, 'the fixture oracle identifies 21 source messages eligible for evidence retention');
  const messages = cases.map((fixtureCase, index) => `synthetic-amazon-${index}-${fixtureCase.id}`);
  const rawById = Object.fromEntries(cases.map((fixtureCase, index) => [messages[index], Buffer.from(fixtureCase.eml, 'utf8')]));
  const nextPageToken = 'synthetic-amazon-fixture-page-0001';
  const gmailClient = {
    async getProfile() {
      return { emailAddress: 'synthetic-owner@example.test', historyId: 'synthetic-history-0001', messagesTotal: null, threadsTotal: null };
    },
    async listMessages(_token, request) {
      const page = request.pageToken === nextPageToken ? messages.slice(20) : messages.slice(0, 20);
      return {
        messages: page.map((id) => ({ id, threadId: `thread-${id}` })),
        nextPageToken: request.pageToken === nextPageToken ? null : nextPageToken,
        resultSizeEstimate: cases.length,
      };
    },
    async getRawMessage(_token, id) {
      const bytes = Buffer.from(rawById[id]);
      return { bytes, sizeBytes: bytes.byteLength, messageId: id };
    },
  };

  const root = privateTempDirectory();
  const databasePath = join(root, 'family-os.sqlite3');
  const databaseKey = Buffer.alloc(32, 0x6d);
  const { cryptor, close: closeCrypto } = createTestCryptor();
  let db;
  let service;
  let owner;
  let scanCount = 0;
  const scanArtifact = async () => {
    scanCount += 1;
    return { engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' };
  };
  try {
    db = openDatabase(databasePath, { encryptionKey: databaseKey });
    const household = createHousehold(db, { ownerUserId: 'user_owner_001', displayName: 'Synthetic Home', now: NOW });
    owner = resolvePrincipal(db, { userId: 'user_owner_001', householdId: household.householdId });
    const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
    const purchaseRepository = createPurchaseRepository(db, cryptor);
    service = buildService(db, cryptor, { gmailClient, artifactStore, purchaseRepository, scanArtifact }).service;
    const { result } = await connect(service, owner, {
      automaticPurchaseReviews: true,
      automaticEventObservations: true,
      now: NOW,
    });
    const first = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 20 });
    assert.equal(first.state, 'completed');
    assert.equal(first.processed, 20, 'the worker respects its bounded twenty-message poll limit');
    const second = await service.pollOneConnectedAccount({ now: new Date(Date.parse(NOW) + 1_000).toISOString(), maxMessages: 20 });
    assert.equal(second.processed, cases.length - first.processed, 'the next poll drains the retained backfill page');

    const importCount = db.prepare('SELECT COUNT(*) AS count FROM gmail_message_imports WHERE source_account_id = ?')
      .get(result.sourceAccountId).count;
    const orderAutomation = db.prepare(`SELECT COUNT(*) AS caseCount, SUM(a.automatically_observed_order_count) AS observedOrderCount
      FROM gmail_automatic_purchase_reviews a JOIN gmail_message_imports m ON m.import_batch_id = a.import_batch_id
      WHERE m.source_account_id = ?`).get(result.sourceAccountId);
    const eventAutomation = db.prepare(`SELECT COUNT(*) AS caseCount,
      SUM(CASE WHEN e.state = 'captured_unverified' THEN 1 ELSE 0 END) AS capturedCount,
      SUM(CASE WHEN e.correlation_state = 'matched' THEN 1 ELSE 0 END) AS matchedCount
      FROM gmail_automatic_event_observations e JOIN gmail_message_imports m ON m.import_batch_id = e.import_batch_id
      WHERE m.source_account_id = ?`).get(result.sourceAccountId);
    const artifactCount = db.prepare('SELECT COUNT(*) AS count FROM source_artifacts WHERE source_account_id = ?')
      .get(result.sourceAccountId).count;

    assert.equal(importCount, cases.length, 'each source message remains represented in the private import ledger');
    assert.equal(orderAutomation.caseCount, 11, 'all recognized order candidates receive a persisted automated review result');
    assert.equal(orderAutomation.observedOrderCount, 8,
      'only the eight exact, unambiguous orders pass automatic observation eligibility');
    assert.equal(eventAutomation.caseCount, expectedEventCount,
      'every independently parsed order/lifecycle event candidate receives a persisted observation');
    assert.equal(eventAutomation.capturedCount, expectedEventCount,
      'every text-only event candidate passes the synthetic scanner boundary');
    assert.equal(eventAutomation.matchedCount, 0,
      'these isolated fixtures contain no exact order records for their lifecycle references, so no cross-order match is invented');
    assert.equal(artifactCount, expectedArtifactCount, 'only recognized order and lifecycle evidence receives a private artifact');
    assert.equal(scanCount, artifactCount);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_return_intents WHERE household_id = ?').get(owner.householdId).count, 0,
      'evidence ingestion does not make a return or merchant commitment');

    assert.notEqual(readFileSync(databasePath).subarray(0, 15).toString('utf8'), 'SQLite format 3',
      'the persisted fixture uses an encrypted SQLCipher database file');
    db.close();
    db = openDatabase(databasePath, { encryptionKey: databaseKey });
    owner = resolvePrincipal(db, { userId: owner.userId, householdId: owner.householdId });
    const resumedArtifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
    const resumedPurchaseRepository = createPurchaseRepository(db, cryptor);
    service = buildService(db, cryptor, {
      gmailClient, artifactStore: resumedArtifactStore, purchaseRepository: resumedPurchaseRepository, scanArtifact,
    }).service;
    const replayFirst = await service.pollOneConnectedAccount({ now: new Date(Date.parse(NOW) + 2_000).toISOString(), maxMessages: 20 });
    const replaySecond = await service.pollOneConnectedAccount({ now: new Date(Date.parse(NOW) + 3_000).toISOString(), maxMessages: 20 });
    assert.equal(replayFirst.duplicates + replaySecond.duplicates, cases.length,
      'same provider messages replay without creating duplicate observations');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM gmail_message_imports WHERE source_account_id = ?')
      .get(result.sourceAccountId).count, importCount);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM gmail_automatic_event_observations').get().count, eventAutomation.caseCount);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM source_artifacts WHERE source_account_id = ?')
      .get(result.sourceAccountId).count, artifactCount);
    assert.equal(scanCount, artifactCount, 'replay reuses already scanned evidence instead of rescanning or duplicating it');
    t.diagnostic(JSON.stringify({
      dataClass: 'synthetic',
      sourceCoverage: 'unknown',
      fixtureMessages: cases.length,
      persistedOrderReviewCandidates: orderAutomation.caseCount,
      automaticallyObservedOrders: orderAutomation.observedOrderCount,
      persistedEventCandidates: eventAutomation.caseCount,
      capturedEvents: eventAutomation.capturedCount,
      crossMessageMatches: eventAutomation.matchedCount,
      privateArtifacts: artifactCount,
      cleanScanCount: scanCount,
      replayDeduplicatedMessages: replayFirst.duplicates + replaySecond.duplicates,
      returnIntentsCreated: 0,
    }));
  } finally {
    if (db?.open) db.close();
    databaseKey.fill(0);
    closeCrypto();
    removeTempDirectory(root);
  }
});

test('A1-GMAIL-HTML-ASIN-RETURN-01: HTML product evidence persists and exact return evidence follows the owner-controlled item decision', async (t) => {
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const databasePath = join(root, 'family-os.sqlite3');
  const databaseKey = Buffer.alloc(32, 0x6d);
  const lifecycleFixture = JSON.parse(readFileSync(new URL('../fixtures/amazon-order-update-lifecycle-v1.json', import.meta.url), 'utf8'));
  assert.equal(lifecycleFixture.dataClass, 'synthetic');
  assert.equal(lifecycleFixture.sourceCoverage, 'unknown');
  assert.equal(lifecycleFixture.cases.length, 3);
  const [orderCase, updateCase, returnCase] = lifecycleFixture.cases;
  const orderId = orderCase.messageId;
  const orderUpdateId = updateCase.messageId;
  const returnId = returnCase.messageId;
  const returnQrId = 'synthetic-amazon-return-qr-04';
  const messages = [orderId];
  const htmlOrder = Buffer.from(orderCase.eml, 'utf8');
  const orderUpdate = Buffer.from(updateCase.eml, 'utf8');
  const returnEmail = Buffer.from(returnCase.eml, 'utf8');
  const qrPayload = 'SYNTHETIC-QR-AUTHORIZATION-NEVER-STORE-OR-LOG';
  const returnQrPng = await QRCode.toBuffer(qrPayload, { type: 'png', width: 384, margin: 4 });
  const returnQrEmail = amazonReturnQrLabelEmail(returnQrPng, { orderReference: orderCase.expected.orderReference });
  const rawById = { [orderId]: htmlOrder, [orderUpdateId]: orderUpdate, [returnId]: returnEmail, [returnQrId]: returnQrEmail };
  const stubOptions = { messages, rawById };
  let db;
  let owner;
  let service;
  let purchaseRepository;
  let scanCount = 0;
  let qrScanCount = 0;
  const scanArtifact = async (bytes) => {
    scanCount += 1;
    if (bytes.equals(returnQrPng)) {
      qrScanCount += 1;
      assert.deepEqual(bytes, returnQrPng, 'the malware scanner receives the original QR label bytes');
    }
    return { engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' };
  };
  const reopen = () => {
    db = openDatabase(databasePath, { encryptionKey: databaseKey });
    owner = resolvePrincipal(db, { userId: 'user_owner_001', householdId: owner.householdId });
    const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
    purchaseRepository = createPurchaseRepository(db, cryptor);
    service = buildService(db, cryptor, { artifactStore, purchaseRepository, scanArtifact, stubOptions }).service;
  };
  try {
    db = openDatabase(databasePath, { encryptionKey: databaseKey });
    const household = createHousehold(db, { ownerUserId: 'user_owner_001', displayName: 'Synthetic Home', now: NOW });
    owner = resolvePrincipal(db, { userId: 'user_owner_001', householdId: household.householdId });
    const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
    purchaseRepository = createPurchaseRepository(db, cryptor);
    service = buildService(db, cryptor, { artifactStore, purchaseRepository, scanArtifact, stubOptions }).service;
    const { result } = await connect(service, owner, {
      automaticPurchaseReviews: true, automaticEventObservations: true, automaticReturnQrImages: true,
    });
    service.setAmazonAccountMapping(owner, result.connectorId, {
      confirmed: true, accountLabel: 'Household Amazon', now: NOW,
    });
    const orderPoll = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(orderPoll.processed, 1);
    const orderImport = db.prepare('SELECT import_batch_id FROM gmail_message_imports WHERE source_message_id = ?').get(orderId);
    const automaticOrder = db.prepare('SELECT review_ref, state FROM gmail_automatic_purchase_reviews WHERE import_batch_id = ?').get(orderImport.import_batch_id);
    assert.equal(automaticOrder.state, 'created_pending_review');
    const [order] = await purchaseRepository.listOrders(owner, automaticOrder.review_ref);
    assert.equal(order.observation.sourceOrderId.value, orderCase.expected.orderReference);
    assert.equal(order.observation.orderDate.status, orderCase.expected.initialOrderDate, 'the first source may omit date and price fields');
    assert.equal(order.observation.orderTotalMinor.status, orderCase.expected.initialOrderTotalMinor);
    assert.equal(order.observation.sourceCoverage.status, lifecycleFixture.sourceCoverage);
    let [item] = await purchaseRepository.listItems(owner, order.orderRef);
    assert.equal(item.observation.asin.value, orderCase.expected.asin);
    assert.equal(item.observation.asin.status, 'unverified');
    assert.equal(item.observation.asin.provenance.extraction, 'amazon_html_product_link_path');

    messages.push(orderUpdateId);
    const updatePoll = await service.pollOneConnectedAccount({ now: '2026-11-27T12:01:00.000Z', maxMessages: 5 });
    assert.equal(updatePoll.processed, 1, 'the later mailbox message is independently fetched, scanned, and reconciled');
    const afterUpdate = (await purchaseRepository.listOrders(owner, automaticOrder.review_ref))[0];
    assert.equal(afterUpdate.orderRef, order.orderRef);
    assert.equal(afterUpdate.observation.orderDate.value, updateCase.expected.orderDate);
    assert.equal(afterUpdate.observation.orderTotalMinor.value, updateCase.expected.orderTotalMinor);
    assert.equal(afterUpdate.version, order.version + 1);
    assert.equal(afterUpdate.sourceCount, 2);
    [item] = await purchaseRepository.listItems(owner, order.orderRef);
    assert.equal(item.observation.amountMinor.value, updateCase.expected.amountMinor);
    assert.equal(item.observation.asin.value, orderCase.expected.asin, 'earlier exact HTML product evidence is retained during enrichment');
    const enrichmentEvents = db.prepare(`SELECT payload_json FROM event_outbox
      WHERE event_type IN ('purchases.order.observation_enriched', 'purchases.item.observation_enriched')
        AND subject_ref IN (?, ?)`).all(order.orderRef, item.itemRef);
    const enrichedFactCount = enrichmentEvents.reduce((sum, row) => sum + JSON.parse(row.payload_json).enriched_field_count, 0);
    assert.ok(enrichedFactCount >= 6, 'date, total, currency, and per-unit amount evidence are independently recorded');
    assert.deepEqual(purchaseRepository.returnIntents(owner, item.itemRef), [],
      'mail evidence alone does not record a keep/return decision or create a merchant action');

    messages.push(returnId);
    const returnPoll = await service.pollOneConnectedAccount({ now: '2026-11-28T12:01:00.000Z', maxMessages: 5 });
    assert.equal(returnPoll.processed, 1);
    messages.push(returnQrId);
    const returnQrPoll = await service.pollOneConnectedAccount({ now: '2026-11-28T12:02:00.000Z', maxMessages: 5 });
    assert.equal(returnQrPoll.processed, 1, 'the exact-order QR return label is acquired through the authorized mailbox worker');
    const preRestartQrImport = db.prepare('SELECT import_batch_id FROM gmail_message_imports WHERE source_message_id = ?').get(returnQrId);
    const preRestartQrEvent = preRestartQrImport && db.prepare(`SELECT state, detail_code, source_artifact_id
      FROM gmail_automatic_event_observations WHERE import_batch_id = ?`).get(preRestartQrImport.import_batch_id);
    assert.equal(preRestartQrEvent.state, 'captured_unverified');
    assert.equal(preRestartQrEvent.detail_code, null);
    assert.equal(qrScanCount, 1, 'the original private return label is screened once before retention');
    assert.equal(scanCount, 4, 'each retained source artifact is screened before persistence');

    assert.notEqual(readFileSync(databasePath).subarray(0, 15).toString('utf8'), 'SQLite format 3',
      'source imports, canonical order facts, and lifecycle evidence are stored in an encrypted SQLCipher database');
    const householdId = owner.householdId;
    db.close();
    db = undefined;
    reopen();

    const returnImport = db.prepare('SELECT import_batch_id FROM gmail_message_imports WHERE source_message_id = ?').get(returnId);
    const persistedEvent = db.prepare(`SELECT state, correlation_state, matched_order_ref
      FROM gmail_automatic_event_observations WHERE import_batch_id = ?`).get(returnImport.import_batch_id);
    assert.equal(persistedEvent.state, 'captured_unverified');
    assert.equal(persistedEvent.correlation_state, returnCase.expected.returnEventState);
    assert.equal(persistedEvent.matched_order_ref, order.orderRef);
    assert.equal(owner.householdId, householdId);
    const correlatedOrder = (await purchaseRepository.listOrders(owner, automaticOrder.review_ref))[0];
    const returnLifecycle = correlatedOrder.lifecycleObservations.find((event) =>
      event.eventType.value === 'return' && event.itemReference.value === 'B012345678');
    assert.ok(returnLifecycle);
    assert.equal(returnLifecycle.canonicalEffects, returnCase.expected.canonicalReturnEffect);
    assert.equal(returnLifecycle.itemReference.value, 'B012345678');
    const returnQrImport = db.prepare('SELECT import_batch_id FROM gmail_message_imports WHERE source_message_id = ?').get(returnQrId);
    const returnQrEvent = db.prepare(`SELECT state, correlation_state, matched_order_ref, source_artifact_id
      FROM gmail_automatic_event_observations WHERE import_batch_id = ?`).get(returnQrImport.import_batch_id);
    assert.equal(returnQrEvent.state, 'captured_unverified');
    assert.equal(returnQrEvent.correlation_state, 'matched_unverified', 'order identity is correlated without promoting unverified sender or payload facts');
    assert.equal(returnQrEvent.matched_order_ref, order.orderRef);
    assert.ok(returnQrEvent.source_artifact_id);
    const artifactMetadata = db.prepare(`SELECT mime_type, byte_size, malware_scan_status, retention_state
      FROM source_artifacts WHERE artifact_id = ?`).get(returnQrEvent.source_artifact_id);
    assert.deepEqual(artifactMetadata, {
      mime_type: 'image/png', byte_size: returnQrPng.byteLength, malware_scan_status: 'clean', retention_state: 'active',
    });
    const openedQr = await createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor })
      .read(owner, returnQrEvent.source_artifact_id);
    assert.deepEqual(openedQr.bytes, returnQrPng, 'the encrypted exact-order evidence retains the original imported QR label');
    openedQr.bytes.fill(0);
    assert.equal(JSON.stringify([returnQrEvent, artifactMetadata]).includes(qrPayload), false,
      'the decoded authorization payload never enters plaintext event or artifact metadata');

    const decision = await purchaseRepository.decideItem(owner, {
      itemRef: item.itemRef, expectedVersion: item.version,
      clientActionId: 'html-as-in-owner-return-choice-01', state: 'return', now: '2026-11-28T12:02:00.000Z',
    });
    assert.equal(decision.decisionState, 'return');
    const workspace = await purchaseRepository.returnWorkspace(owner);
    const intent = workspace.intents.find((entry) => entry.itemRef === item.itemRef);
    assert.ok(intent);
    assert.ok(workspace.evidenceArtifacts.some((entry) => entry.artifactId === returnQrEvent.source_artifact_id));
    assert.equal(intent.returnDateCandidates.length, 2);
    assert.ok(intent.returnDateCandidates.every((candidate) => candidate.matchScope === 'exact_order_reference_unique_item_asin'));
    assert.deepEqual(intent.returnDateCandidates.map((candidate) => candidate.date).sort(), ['2026-11-28', '2026-12-12']);
    assert.ok(intent.returnDateCandidates.every((candidate) => candidate.status === 'unverified' && candidate.evidenceArtifactRef));
    assert.equal(workspace.externalActionsSubmitted, false);

    db.close();
    db = undefined;
    reopen();
    const restoredOrder = (await purchaseRepository.listOrders(owner, automaticOrder.review_ref))[0];
    const [restoredItem] = await purchaseRepository.listItems(owner, restoredOrder.orderRef);
    assert.equal(restoredItem.decisionState, 'return', 'the owner disposition survives a second database restart');
    const restoredWorkspace = await purchaseRepository.returnWorkspace(owner);
    const restoredIntent = restoredWorkspace.intents.find((entry) => entry.itemRef === restoredItem.itemRef);
    assert.ok(restoredIntent);
    assert.equal(restoredIntent.returnDateCandidates.length, 2);

    const replay = await service.pollOneConnectedAccount({ now: '2026-11-28T12:03:00.000Z', maxMessages: 5 });
    assert.equal(replay.duplicates, 4);
    assert.equal(scanCount, 4, 'restart replay reuses previously scanned artifacts and does not duplicate or rescan them');
    assert.equal(qrScanCount, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_import_reviews').get().count, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM gmail_automatic_event_observations').get().count, 4,
      'the initial confirmation, exact order update, return event, and QR label remain single idempotent observations');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_return_cases').get().count, 0);
    t.diagnostic(JSON.stringify({
      dataClass: 'synthetic', sourceCoverage: lifecycleFixture.sourceCoverage,
      fixtureMessages: lifecycleFixture.cases.length, exactOrderQrMessages: 1, cleanScans: scanCount,
      canonicalOrdersPersisted: 1, exactOrderSourceUpdatesPersisted: 1,
      additionalOrderAndItemFactsPersisted: enrichedFactCount,
      returnEvidenceMatchedUnverified: true, privateQrArtifactPersisted: true, ownerDataEntryActions: 0,
      ownerDispositionDecisions: 1, duplicateMessagesSuppressedOnReplay: replay.duplicates,
      encryptedDatabaseRestarts: 2,
      externalMerchantActionsSubmitted: false,
    }));
  } finally {
    if (db?.open) db.close();
    databaseKey.fill(0);
    closeCrypto();
    removeTempDirectory(root);
  }
});

test('A1-GMAIL-PARTIAL-01: worker persists exact order/item identity when purchase date and prices are absent', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  const purchaseRepository = createPurchaseRepository(db, cryptor);
  const partialOrder = Buffer.from([
    'From: orders@amazon.com',
    'To: synthetic-owner@example.test',
    'Subject: Amazon.com order confirmation',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Amazon.com order confirmation',
    'Order # 111-2222222-3333333',
    'Item: Synthetic storage bin',
    'Quantity: 2',
  ].join('\r\n'));
  let scanCount = 0;
  const { service } = buildService(db, cryptor, {
    artifactStore,
    purchaseRepository,
    scanArtifact: async (bytes) => {
      scanCount += 1;
      assert.deepEqual(bytes, partialOrder);
      return { engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' };
    },
    stubOptions: { raw: partialOrder },
  });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, { automaticPurchaseReviews: true });
    const firstPoll = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(firstPoll.processed, 1);
    assert.equal(scanCount, 1);

    const message = db.prepare('SELECT import_batch_id FROM gmail_message_imports WHERE source_account_id = ?').get(result.sourceAccountId);
    const automatic = db.prepare('SELECT * FROM gmail_automatic_purchase_reviews WHERE import_batch_id = ?').get(message.import_batch_id);
    assert.equal(automatic.state, 'created_pending_review');
    assert.equal(automatic.detail_code, null);
    assert.equal(automatic.automatically_observed_order_count, 1);
    const [order] = await purchaseRepository.listOrders(owner, automatic.review_ref);
    assert.equal(order.ownerConfirmationRequired, false);
    assert.equal(order.observation.orderDate.status, 'unknown');
    assert.equal(order.observation.orderTotalMinor.status, 'unknown');
    const items = await purchaseRepository.listItems(owner, order.orderRef);
    assert.equal(items.length, 2);
    assert.ok(items.every((item) => item.observation.amountMinor.status === 'unknown'));
    const itemDecision = await purchaseRepository.decideItem(owner, {
      itemRef: items[0].itemRef, expectedVersion: items[0].version,
      clientActionId: 'partial-worker-keep-01', state: 'keep', now: NOW,
    });
    assert.equal(itemDecision.decisionState, 'keep');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_return_intents WHERE household_id = ?').get(owner.householdId).count, 0);

    const secondPoll = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(secondPoll.duplicates, 1);
    assert.equal(scanCount, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_import_reviews WHERE import_batch_id = ?').get(message.import_batch_id).count, 1);
  } finally {
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('A1-GMAIL-QUOTED-ORDER-01: quoted support text is not retained or promoted to an Amazon purchase', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  let scannerCalls = 0;
  const quotedSupport = Buffer.from([
    'From: support@example.test',
    'Subject: Question about Amazon',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'The Amazon.com order confirmation was pasted into support chat as an example. No purchase was made and no order reference or total is present.',
  ].join('\r\n'));
  const { service } = buildService(db, cryptor, {
    artifactStore,
    purchaseRepository: createPurchaseRepository(db, cryptor),
    scanArtifact: async () => { scannerCalls += 1; throw new Error('quoted support text must not reach artifact retention'); },
    stubOptions: { raw: quotedSupport },
  });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, { automaticPurchaseReviews: true, automaticEventObservations: true });
    const poll = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(poll.processed, 1);
    const imported = db.prepare('SELECT import_batch_id FROM gmail_message_imports WHERE source_account_id = ?').get(result.sourceAccountId);
    assert.ok(imported, 'message remains represented by its encrypted owner-private preview');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM gmail_automatic_purchase_reviews WHERE import_batch_id = ?').get(imported.import_batch_id).count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM gmail_automatic_event_observations WHERE import_batch_id = ?').get(imported.import_batch_id).count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_import_reviews WHERE import_batch_id = ?').get(imported.import_batch_id).count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_orders').get().count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM source_artifacts WHERE import_batch_id = ?').get(imported.import_batch_id).count, 0);
    assert.equal(scannerCalls, 0);
    const resultRow = service.listImportResults(owner).imports[0];
    assert.equal(resultRow.automaticPurchaseReviewState, null);
    assert.equal(resultRow.automaticEventObservationState, null);
  } finally {
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('A1-GMAIL-SPARSE-ORDER-01: a confirmation with missing facts remains an owner-review exception', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  let scanCount = 0;
  const sparseConfirmation = Buffer.from([
    'From: orders@example.test',
    'Subject: Amazon.com order confirmation',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Amazon.com order confirmation',
  ].join('\r\n'));
  const purchaseRepository = createPurchaseRepository(db, cryptor);
  const { service } = buildService(db, cryptor, {
    artifactStore,
    purchaseRepository,
    scanArtifact: async () => {
      scanCount += 1;
      return { engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' };
    },
    stubOptions: { raw: sparseConfirmation },
  });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, { automaticPurchaseReviews: true });
    const poll = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(poll.processed, 1);
    assert.equal(scanCount, 1);
    const imported = db.prepare('SELECT import_batch_id FROM gmail_message_imports WHERE source_account_id = ?').get(result.sourceAccountId);
    const automatic = db.prepare('SELECT * FROM gmail_automatic_purchase_reviews WHERE import_batch_id = ?').get(imported.import_batch_id);
    assert.equal(automatic.state, 'created_pending_review', automatic.detail_code ?? 'no detail code');
    assert.equal(automatic.automatically_observed_order_count, 0);
    const [order] = await purchaseRepository.listOrders(owner, automatic.review_ref);
    assert.equal(order.reviewState, 'pending_review');
    assert.equal(order.ownerConfirmationRequired, true);
    assert.equal(order.automaticSourceObservedAt, null);
    assert.equal(order.observation.merchantOrderId.value, null);
    assert.equal(order.observation.orderDate.value, null);
    assert.equal(order.observation.orderTotalMinor.value, null);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_payment_allocations').get().count, 0);
  } finally {
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('T-PL038-GMAIL-AUTO-07: incomplete item quantity remains an owner-review exception', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  const purchaseRepository = createPurchaseRepository(db, cryptor);
  const incomplete = Buffer.from(SAFE_EML.toString('utf8').replace('Quantity: 2', 'Quantity: uncertain'));
  const { service } = buildService(db, cryptor, {
    artifactStore,
    purchaseRepository,
    scanArtifact: async () => ({ engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' }),
    stubOptions: { raw: incomplete },
  });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, { automaticPurchaseReviews: true });
    await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    const message = db.prepare('SELECT import_batch_id FROM gmail_message_imports WHERE source_account_id = ?').get(result.sourceAccountId);
    const automatic = db.prepare('SELECT * FROM gmail_automatic_purchase_reviews WHERE import_batch_id = ?').get(message.import_batch_id);
    assert.equal(automatic.state, 'created_pending_review');
    assert.equal(automatic.automatically_observed_order_count, 0);
    const order = (await purchaseRepository.listOrders(owner, automatic.review_ref))[0];
    assert.equal(order.automaticSourceObservedAt, null);
    assert.equal(order.ownerConfirmationRequired, true);
    const item = (await purchaseRepository.listItems(owner, order.orderRef))[0];
    assert.equal(item.observation.sourceQuantity.status, 'unknown');
    await assert.rejects(() => purchaseRepository.decideItem(owner, {
      itemRef: item.itemRef, expectedVersion: item.version,
      clientActionId: 'incomplete-item-decision-01', state: 'keep', now: NOW,
    }), /pending supported observation or an owner-confirmed order/);
  } finally {
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('T-PL038-GMAIL-AUTO-03 PR002, PR004, PL038: transient local scan failure retries the exact Gmail message automatically with bounded backoff', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  const purchaseRepository = createPurchaseRepository(db, cryptor);
  let scannerAvailable = false;
  let scanCount = 0;
  const { service, google } = buildService(db, cryptor, {
    artifactStore,
    purchaseRepository,
    scanArtifact: async (bytes) => {
      scanCount += 1;
      assert.deepEqual(bytes, SAFE_EML);
      return scannerAvailable
        ? { engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' }
        : { engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'failed', detailCode: 'scanner_unavailable' };
    },
    stubOptions: { raw: SAFE_EML },
  });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, { automaticPurchaseReviews: true });
    const first = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(first.processed, 1);
    const [message] = db.prepare(`SELECT import_batch_id FROM gmail_message_imports WHERE source_account_id = ?`).all(result.sourceAccountId);
    let automatic = db.prepare('SELECT * FROM gmail_automatic_purchase_reviews WHERE import_batch_id = ?').get(message.import_batch_id);
    assert.equal(automatic.state, 'blocked');
    assert.equal(automatic.detail_code, 'scanner_unavailable');
    assert.equal(automatic.retry_count, 1);
    assert.equal(automatic.next_retry_at, new Date(Date.parse(NOW) + 60_000).toISOString());
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_import_reviews WHERE import_batch_id = ?').get(message.import_batch_id).count, 0);

    const beforeDue = new Date(Date.parse(NOW) + 59_999).toISOString();
    await service.pollOneConnectedAccount({ now: beforeDue, maxMessages: 5 });
    assert.equal(scanCount, 1, 'the worker does not retry before its persisted due time');

    scannerAvailable = true;
    const due = new Date(Date.parse(NOW) + 60_000).toISOString();
    await service.pollOneConnectedAccount({ now: due, maxMessages: 5 });
    assert.equal(scanCount, 2, 'a subsequent worker tick re-scans the encrypted idempotent artifact');
    const rawFetches = google.calls.filter((call) => call.url.origin === 'https://gmail.googleapis.com' && call.url.pathname.endsWith(`/messages/${MESSAGE_ID}`));
    assert.equal(rawFetches.length, 2, 'the retry re-fetches exactly the original provider message');
    automatic = db.prepare('SELECT * FROM gmail_automatic_purchase_reviews WHERE import_batch_id = ?').get(message.import_batch_id);
    assert.equal(automatic.state, 'created_pending_review');
    assert.equal(automatic.retry_count, 1);
    assert.equal(automatic.next_retry_at, null);
    assert.ok(automatic.review_ref);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_import_reviews WHERE import_batch_id = ?').get(message.import_batch_id).count, 1);
    const review = await purchaseRepository.getImportReview(owner, automatic.review_ref);
    assert.equal(review.reviewState, 'pending_review');
    assert.equal(review.observations.coverage.status, 'unknown');
    assert.equal(service.listImportResults(owner).imports[0].automaticPurchaseReviewNextRetryAt, null);
    assert.deepEqual(service.listImportResults(principal('user_member_001')).imports, [],
      'retry timing stays inside the source owner’s private Gmail import view');
  } finally {
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('T-PL038-GMAIL-AUTO-05 PR002, PL038: a changed provider message cannot inherit a prior automatic retry or review', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  let currentBytes = Buffer.from(SAFE_EML);
  let scannerCalls = 0;
  const gmailClient = {
    async listMessages() { return { messages: [{ id: MESSAGE_ID }], nextPageToken: null, resultSizeEstimate: 1 }; },
    async getRawMessage(_accessToken, id) {
      const bytes = Buffer.from(currentBytes);
      return { id, threadId: `thread-${id}`, internalDate: '1795694400000', sizeBytes: bytes.byteLength, bytes };
    },
  };
  const { service } = buildService(db, cryptor, {
    gmailClient,
    artifactStore,
    purchaseRepository: createPurchaseRepository(db, cryptor),
    scanArtifact: async () => {
      scannerCalls += 1;
      return { engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'failed', detailCode: 'scanner_unavailable' };
    },
  });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, { automaticPurchaseReviews: true });
    await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    const imported = db.prepare('SELECT import_batch_id FROM gmail_message_imports WHERE source_account_id = ?').get(result.sourceAccountId);
    let automatic = db.prepare('SELECT * FROM gmail_automatic_purchase_reviews WHERE import_batch_id = ?').get(imported.import_batch_id);
    assert.equal(automatic.retry_count, 1);
    assert.ok(automatic.next_retry_at);

    currentBytes = Buffer.concat([SAFE_EML, Buffer.from('\r\nNew merchant content')]);
    const due = new Date(Date.parse(NOW) + 60_000).toISOString();
    await service.pollOneConnectedAccount({ now: due, maxMessages: 5 });
    automatic = db.prepare('SELECT * FROM gmail_automatic_purchase_reviews WHERE import_batch_id = ?').get(imported.import_batch_id);
    assert.equal(automatic.state, 'blocked');
    assert.equal(automatic.detail_code, 'gmail_message_changed');
    assert.equal(automatic.next_retry_at, null);
    assert.equal(scannerCalls, 1, 'changed bytes never reach the malware scanner as an authorized retry');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_import_reviews WHERE import_batch_id = ?').get(imported.import_batch_id).count, 0);
  } finally {
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('T-PL038-GMAIL-AUTO-06 PL038: automatic review retry stops after six persisted attempts and leaves owner fallback available', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  let scannerCalls = 0;
  const { service } = buildService(db, cryptor, {
    artifactStore,
    purchaseRepository: createPurchaseRepository(db, cryptor),
    scanArtifact: async () => {
      scannerCalls += 1;
      return { engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'failed', detailCode: 'scanner_unavailable' };
    },
    stubOptions: { raw: SAFE_EML },
  });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, { automaticPurchaseReviews: true });
    await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    const imported = db.prepare('SELECT import_batch_id FROM gmail_message_imports WHERE source_account_id = ?').get(result.sourceAccountId);
    let automatic = db.prepare('SELECT * FROM gmail_automatic_purchase_reviews WHERE import_batch_id = ?').get(imported.import_batch_id);
    assert.equal(automatic.retry_count, 1);
    for (let retry = 1; retry <= 6; retry += 1) {
      assert.ok(automatic.next_retry_at, `retry ${retry} has one persisted due time`);
      await service.pollOneConnectedAccount({ now: automatic.next_retry_at, maxMessages: 5 });
      automatic = db.prepare('SELECT * FROM gmail_automatic_purchase_reviews WHERE import_batch_id = ?').get(imported.import_batch_id);
      assert.equal(automatic.state, 'blocked');
      assert.equal(automatic.detail_code, 'scanner_unavailable');
      if (retry < 6) {
        assert.equal(automatic.retry_count, retry + 1);
        assert.ok(automatic.next_retry_at);
      }
    }
    assert.equal(automatic.retry_count, 6);
    assert.equal(automatic.next_retry_at, null, 'the six-attempt limit is terminal until owner intervention');
    assert.equal(scannerCalls, 7, 'one initial scan plus six bounded retries');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_import_reviews WHERE import_batch_id = ?').get(imported.import_batch_id).count, 0);
    assert.equal(service.listImportResults(owner).imports[0].automaticPurchaseReviewNextRetryAt, null);
  } finally {
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('T-PL038-GMAIL-AUTO-04 PL038, PL093: revoking the authorized source pauses queued retries immediately', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const { service } = buildService(db, cryptor, { stubOptions: { raw: SAFE_EML } });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, { automaticPurchaseReviews: true });
    await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    const imported = db.prepare('SELECT import_batch_id FROM gmail_message_imports WHERE source_account_id = ?').get(result.sourceAccountId);
    let automatic = db.prepare('SELECT * FROM gmail_automatic_purchase_reviews WHERE import_batch_id = ?').get(imported.import_batch_id);
    assert.equal(automatic.state, 'blocked');
    assert.equal(automatic.detail_code, 'local_processing_unavailable');
    assert.ok(automatic.next_retry_at);

    const revoked = await service.revoke(owner, result.connectorId, { confirmed: true, now: new Date(Date.parse(NOW) + 1_000).toISOString() });
    assert.equal(revoked.status, 'revoked');
    automatic = db.prepare('SELECT * FROM gmail_automatic_purchase_reviews WHERE import_batch_id = ?').get(imported.import_batch_id);
    assert.equal(automatic.state, 'paused');
    assert.equal(automatic.detail_code, 'owner_automation_consent_changed');
    assert.equal(automatic.next_retry_at, null);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_import_reviews WHERE import_batch_id = ?').get(imported.import_batch_id).count, 0);
  } finally {
    closeCrypto();
    close();
  }
});

test('T-PL038-GMAIL-AUTO-02 PL092, PR002, PR022: automatic ingestion rejects sensitive mail before any retained artifact or purchase review', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  let scannerCalls = 0;
  const { service } = buildService(db, cryptor, {
    artifactStore,
    purchaseRepository: createPurchaseRepository(db, cryptor),
    scanArtifact: async () => { scannerCalls += 1; throw new Error('sensitive mail must not reach scanner'); },
  });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, { automaticPurchaseReviews: true, automaticEventObservations: true });
    await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    const imported = db.prepare('SELECT import_batch_id FROM gmail_message_imports WHERE source_account_id = ?').get(result.sourceAccountId);
    const automatic = db.prepare('SELECT * FROM gmail_automatic_purchase_reviews WHERE import_batch_id = ?').get(imported.import_batch_id);
    assert.equal(automatic.state, 'blocked');
    assert.equal(automatic.detail_code, 'email_sensitive_credential_or_payment_field');
    assert.equal(automatic.review_ref, null);
    const eventObservation = db.prepare('SELECT * FROM gmail_automatic_event_observations WHERE import_batch_id = ?').get(imported.import_batch_id);
    assert.equal(eventObservation.state, 'blocked');
    assert.equal(eventObservation.detail_code, 'email_sensitive_credential_or_payment_field');
    assert.equal(eventObservation.source_artifact_id, null);
    assert.equal(scannerCalls, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM source_artifacts WHERE import_batch_id = ?').get(imported.import_batch_id).count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_import_reviews WHERE import_batch_id = ?').get(imported.import_batch_id).count, 0);
    const preview = service.readImportPreview(owner, imported.import_batch_id);
    assert.equal(JSON.stringify(preview.preview).includes('SyntheticMerchantPasswordNoStore'), false);
    assert.equal(JSON.stringify(preview.preview).includes('902184'), false);
    assert.equal(JSON.stringify(preview.preview).includes('4111111111111111'), false);
  } finally {
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('T-PR004-GMAIL-AUTO-EVENT-01 PL043, PL045, PR004, PR022, PR028: opted-in lifecycle email evidence is captured once without asserting merchant or purchase state', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  let scanCount = 0;
  const { service } = buildService(db, cryptor, {
    artifactStore,
    purchaseRepository: createPurchaseRepository(db, cryptor),
    scanArtifact: async (bytes) => {
      scanCount += 1;
      assert.deepEqual(bytes, SHIPMENT_EML);
      return { engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' };
    },
    stubOptions: { raw: SHIPMENT_EML },
  });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, { automaticEventObservations: true });
    assert.equal(service.listStatuses(owner)[0].automaticEventObservations, true);
    assert.equal(service.listStatuses(owner)[0].automaticPurchaseReviews, false);
    const firstPoll = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(firstPoll.processed, 1);
    assert.equal(scanCount, 1);

    const imported = db.prepare('SELECT import_batch_id FROM gmail_message_imports WHERE source_account_id = ?').get(result.sourceAccountId);
    const event = db.prepare('SELECT * FROM gmail_automatic_event_observations WHERE import_batch_id = ?').get(imported.import_batch_id);
    assert.equal(event.state, 'captured_unverified');
    assert.equal(event.detail_code, null);
    assert.ok(event.source_artifact_id);
    const evidence = db.prepare('SELECT malware_scan_status, retention_state FROM source_artifacts WHERE artifact_id = ?').get(event.source_artifact_id);
    assert.equal(evidence.malware_scan_status, 'clean');
    assert.ok(['active', 'retained'].includes(evidence.retention_state));
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_import_reviews WHERE import_batch_id = ?').get(imported.import_batch_id).count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_orders WHERE review_state = ?').get('confirmed').count, 0);
    assert.equal(service.listImportResults(owner).imports[0].automaticEventObservationState, 'captured_unverified');
    const preview = service.readImportPreview(owner, imported.import_batch_id).preview;
    const candidate = preview.observations[0].amazonEventCandidate;
    assert.equal(candidate.eventType.value, 'shipment');
    assert.equal(candidate.requiresExactOrderMatch, true);
    assert.equal(candidate.sourceTrust, 'unverified');
    assert.equal(candidate.canonicalEffects.value, false);
    assert.equal(candidate.eventDate.value, '2026-11-27');
    assert.equal(candidate.eventDate.status, 'unverified');
    assert.equal(candidate.trackingIdentifier.value, 'TBA123456789012');
    assert.equal(candidate.carrier.value, 'USPS');
    assert.equal(candidate.deliveryStatus?.value ?? null, null);

    assert.throws(() => db.prepare(`INSERT INTO gmail_automatic_event_observations
      (import_batch_id, household_id, owner_id, state, detail_code, source_artifact_id, updated_at)
      VALUES (?, ?, ?, 'blocked', 'owner_scope_test', NULL, ?)`)
      .run(imported.import_batch_id, owner.householdId, 'user_member_001', NOW), /owner scope mismatch/);

    const secondPoll = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(secondPoll.duplicates, 1);
    assert.equal(scanCount, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM gmail_automatic_event_observations WHERE import_batch_id = ?').get(imported.import_batch_id).count, 1);
  } finally {
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('A1-GMAIL-CANCELLATION-01: natural cancellation wording persists one unverified lifecycle observation idempotently', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  let scanCount = 0;
  const { service } = buildService(db, cryptor, {
    artifactStore,
    purchaseRepository: createPurchaseRepository(db, cryptor),
    scanArtifact: async (bytes) => {
      scanCount += 1;
      assert.deepEqual(bytes, CANCELLED_ORDER_EML);
      return { engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' };
    },
    stubOptions: { raw: CANCELLED_ORDER_EML },
  });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, { automaticEventObservations: true });
    const firstPoll = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(firstPoll.processed, 1);
    assert.equal(scanCount, 1);

    const imported = db.prepare('SELECT import_batch_id FROM gmail_message_imports WHERE source_account_id = ?').get(result.sourceAccountId);
    const event = db.prepare('SELECT state, detail_code, source_artifact_id FROM gmail_automatic_event_observations WHERE import_batch_id = ?').get(imported.import_batch_id);
    assert.equal(event.state, 'captured_unverified');
    assert.equal(event.detail_code, null);
    assert.ok(event.source_artifact_id);
    const preview = service.readImportPreview(owner, imported.import_batch_id).preview;
    const candidate = preview.observations[0].amazonEventCandidate;
    assert.equal(preview.observations[0].amazonOrderCandidate, undefined);
    assert.equal(candidate.eventType.value, 'cancellation');
    assert.equal(candidate.eventDate.value, '2026-11-28');
    assert.equal(candidate.orderReference.value, '123-1010101-0101010');
    assert.equal(candidate.sourceTrust, 'unverified');
    assert.equal(candidate.canonicalEffects.value, false);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_orders').get().count, 0);

    const replay = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(replay.duplicates, 1);
    assert.equal(scanCount, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM gmail_automatic_event_observations WHERE import_batch_id = ?').get(imported.import_batch_id).count, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM source_artifacts WHERE import_batch_id = ?').get(imported.import_batch_id).count, 1);
  } finally {
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('T-PR112-GMAIL-RETURN-RECEIPT-01 PL043, PL045, PR112, PR114: authorized return receipt is encrypted, scanned, idempotent and state-neutral', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  const receipt = Buffer.from([
    'From: returns@ups.example', 'Subject: UPS return drop-off receipt',
    'Content-Type: text/plain; charset=utf-8', '', 'Your return package was dropped off.',
    'Receipt timestamp: 2026-11-28T14:03:12-06:00', 'Drop-off location: UPS Store #412',
    'Carrier: UPS', 'Tracking number: 1Z999AA10123456784', 'Order # 123-1234567-1234567',
  ].join('\r\n'), 'utf8');
  let scanCount = 0;
  const { service } = buildService(db, cryptor, {
    artifactStore,
    purchaseRepository: createPurchaseRepository(db, cryptor),
    scanArtifact: async (bytes) => {
      scanCount += 1;
      assert.deepEqual(bytes, receipt);
      return { engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' };
    },
    stubOptions: { raw: receipt },
  });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, { automaticEventObservations: true });
    const firstPoll = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(firstPoll.processed, 1);
    assert.equal(scanCount, 1);
    const imported = db.prepare('SELECT import_batch_id FROM gmail_message_imports WHERE source_account_id = ?').get(result.sourceAccountId);
    const stored = db.prepare('SELECT * FROM gmail_automatic_event_observations WHERE import_batch_id = ?').get(imported.import_batch_id);
    assert.equal(stored.state, 'captured_unverified');
    assert.equal(stored.correlation_state, 'unmatched', 'an exact order reference still needs an owner-labeled source mapping');
    assert.equal(stored.return_package_correlation_state, 'missing_order');
    assert.ok(stored.source_artifact_id);
    const preview = service.readImportPreview(owner, imported.import_batch_id).preview;
    const candidate = preview.observations[0].returnReceiptCandidate;
    assert.equal(candidate.receiptTimestamp.value, '2026-11-28T20:03:12.000Z');
    assert.equal(candidate.receiptLocation.value, 'UPS Store #412');
    assert.equal(candidate.trackingIdentifier.value, '1Z999AA10123456784');
    assert.equal(candidate.returnPackageMatch.value, null);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_return_packages').get().count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_orders').get().count, 0);

    const replay = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(replay.duplicates, 1);
    assert.equal(scanCount, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM gmail_automatic_event_observations WHERE import_batch_id = ?').get(imported.import_batch_id).count, 1);
  } finally {
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('A1-RETURN-GMAIL-ATTACHMENT-01: opted-in exact-order return label becomes private scanned Return Mode evidence', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  const purchaseRepository = createPurchaseRepository(db, cryptor);
  const labelPdf = syntheticPdf(['Synthetic Amazon return label QR code']);
  const eml = amazonReturnLabelEmail(labelPdf);
  let scanCount = 0;
  const { service } = buildService(db, cryptor, {
    artifactStore,
    purchaseRepository,
    scanArtifact: async (bytes) => {
      scanCount += 1;
      assert.deepEqual(bytes, labelPdf, 'the original label is scanned without retaining the full EML');
      return { engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' };
    },
    stubOptions: { raw: eml },
  });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, { automaticEventObservations: true });
    const firstPoll = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(firstPoll.processed, 1);
    assert.equal(scanCount, 1);

    const imported = db.prepare('SELECT import_batch_id FROM gmail_message_imports WHERE source_account_id = ?')
      .get(result.sourceAccountId);
    const event = db.prepare('SELECT * FROM gmail_automatic_event_observations WHERE import_batch_id = ?')
      .get(imported.import_batch_id);
    assert.equal(event.state, 'captured_unverified');
    assert.equal(event.correlation_state, 'unmatched');
    assert.ok(event.source_artifact_id);
    const metadata = db.prepare('SELECT mime_type, byte_size, malware_scan_status, retention_state, content_sha256 FROM source_artifacts WHERE artifact_id = ?')
      .get(event.source_artifact_id);
    assert.equal(metadata.mime_type, 'application/pdf');
    assert.equal(metadata.byte_size, labelPdf.byteLength);
    assert.equal(metadata.malware_scan_status, 'clean');
    assert.ok(['active', 'retained'].includes(metadata.retention_state));
    assert.equal(metadata.content_sha256, createHash('sha256').update(labelPdf).digest('hex'));
    const opened = await artifactStore.read(owner, event.source_artifact_id);
    assert.deepEqual(opened.bytes, labelPdf);
    assert.equal(opened.mimeType, 'application/pdf');
    opened.bytes.fill(0);
    const returnWorkspace = await purchaseRepository.returnWorkspace(owner);
    assert.equal(returnWorkspace.evidenceArtifacts.some((item) => item.artifactId === event.source_artifact_id && item.scanStatus === 'clean'), true,
      'the clean owner-private artifact appears in the existing Return Mode evidence picker');
    await assert.rejects(() => artifactStore.read(principal('user_member_001'), event.source_artifact_id), NotFoundError);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM source_artifacts WHERE import_batch_id = ?').get(imported.import_batch_id).count, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_return_packages').get().count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_orders').get().count, 0);
    const candidate = service.readImportPreview(owner, imported.import_batch_id).preview.observations[0].amazonEventCandidate;
    assert.equal(candidate.eventType.value, 'return');
    assert.equal(candidate.sourceTrust, 'unverified');
    assert.equal(candidate.canonicalEffects.value, false);

    const replay = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(replay.duplicates, 1);
    assert.equal(scanCount, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM source_artifacts WHERE import_batch_id = ?').get(imported.import_batch_id).count, 1);
  } finally {
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('A1-RETURN-GMAIL-QR-01: separately opted-in exact-order PNG is scanned, privately retained, and payload-neutral', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  const purchaseRepository = createPurchaseRepository(db, cryptor);
  const qrPayload = 'SYNTHETIC-QR-AUTHORIZATION-NEVER-STORE-OR-LOG';
  const labelPng = await QRCode.toBuffer(qrPayload, { type: 'png', width: 384, margin: 4 });
  const eml = amazonReturnQrLabelEmail(labelPng);
  let scanCount = 0;
  const { service } = buildService(db, cryptor, {
    artifactStore,
    purchaseRepository,
    scanArtifact: async (bytes) => {
      scanCount += 1;
      assert.deepEqual(bytes, labelPng, 'the original PNG is scanned after isolated QR-presence screening');
      return { engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' };
    },
    stubOptions: { raw: eml },
  });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, { automaticEventObservations: true, automaticReturnQrImages: true });
    assert.equal(service.listStatuses(owner).find((row) => row.connectorId === result.connectorId).automaticReturnQrImages, true);
    const firstPoll = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(firstPoll.processed, 1);
    assert.equal(scanCount, 1);
    const imported = db.prepare('SELECT import_batch_id FROM gmail_message_imports WHERE source_account_id = ?').get(result.sourceAccountId);
    const event = db.prepare('SELECT * FROM gmail_automatic_event_observations WHERE import_batch_id = ?').get(imported.import_batch_id);
    assert.equal(event.state, 'captured_unverified');
    assert.ok(event.source_artifact_id);
    const metadata = db.prepare('SELECT mime_type, byte_size, malware_scan_status, retention_state FROM source_artifacts WHERE artifact_id = ?')
      .get(event.source_artifact_id);
    assert.deepEqual(metadata, { mime_type: 'image/png', byte_size: labelPng.byteLength, malware_scan_status: 'clean', retention_state: 'active' });
    const opened = await artifactStore.read(owner, event.source_artifact_id);
    assert.deepEqual(opened.bytes, labelPng);
    opened.bytes.fill(0);
    assert.equal((await purchaseRepository.returnWorkspace(owner)).evidenceArtifacts.some((item) => item.artifactId === event.source_artifact_id), true);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_return_packages').get().count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_orders').get().count, 0);
    const encryptedPreview = db.prepare('SELECT encrypted_preview_json FROM gmail_message_imports WHERE import_batch_id = ?').get(imported.import_batch_id);
    assert.equal(JSON.stringify([event, metadata, encryptedPreview]).includes(qrPayload), false, 'no decoded return authorization is written to plaintext database fields');
    const replay = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(replay.duplicates, 1);
    assert.equal(scanCount, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM source_artifacts WHERE import_batch_id = ?').get(imported.import_batch_id).count, 1);
  } finally {
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('A1-RETURN-GMAIL-JPEG-QR-01: separately opted-in exact-order JPEG is scanned, privately retained, and payload-neutral', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  const purchaseRepository = createPurchaseRepository(db, cryptor);
  const qrPayload = 'SYNTHETIC-JPEG-QR-AUTHORIZATION-NEVER-STORE-OR-LOG';
  const labelPng = await QRCode.toBuffer(qrPayload, { type: 'png', width: 384, margin: 4 });
  const labelJpeg = jpegFromPng(labelPng);
  const eml = amazonReturnQrLabelEmail(labelJpeg, { mimeType: 'image/jpeg', fileName: 'amazon-return-qr.jpg' });
  let scanCount = 0;
  const { service } = buildService(db, cryptor, {
    artifactStore,
    purchaseRepository,
    scanArtifact: async (bytes) => {
      scanCount += 1;
      assert.deepEqual(bytes, labelJpeg, 'the original JPEG is scanned after isolated QR-presence screening');
      return { engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' };
    },
    stubOptions: { raw: eml },
  });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, { automaticEventObservations: true, automaticReturnQrJpegs: true });
    const status = service.listStatuses(owner).find((row) => row.connectorId === result.connectorId);
    assert.equal(status.automaticReturnQrImages, false, 'JPEG consent does not turn on PNG retention');
    assert.equal(status.automaticReturnQrJpegs, true);
    const firstPoll = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(firstPoll.processed, 1);
    assert.equal(scanCount, 1);
    const imported = db.prepare('SELECT import_batch_id FROM gmail_message_imports WHERE source_account_id = ?').get(result.sourceAccountId);
    const event = db.prepare('SELECT * FROM gmail_automatic_event_observations WHERE import_batch_id = ?').get(imported.import_batch_id);
    assert.equal(event.state, 'captured_unverified');
    assert.ok(event.source_artifact_id);
    const metadata = db.prepare('SELECT mime_type, byte_size, malware_scan_status, retention_state FROM source_artifacts WHERE artifact_id = ?')
      .get(event.source_artifact_id);
    assert.deepEqual(metadata, { mime_type: 'image/jpeg', byte_size: labelJpeg.byteLength, malware_scan_status: 'clean', retention_state: 'active' });
    const opened = await artifactStore.read(owner, event.source_artifact_id);
    assert.deepEqual(opened.bytes, labelJpeg);
    opened.bytes.fill(0);
    assert.equal((await purchaseRepository.returnWorkspace(owner)).evidenceArtifacts.some((item) => item.artifactId === event.source_artifact_id), true);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_return_packages').get().count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_orders').get().count, 0);
    const encryptedPreview = db.prepare('SELECT encrypted_preview_json FROM gmail_message_imports WHERE import_batch_id = ?').get(imported.import_batch_id);
    assert.equal(JSON.stringify([event, metadata, encryptedPreview]).includes(qrPayload), false);
    const replay = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(replay.duplicates, 1);
    assert.equal(scanCount, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM source_artifacts WHERE import_batch_id = ?').get(imported.import_batch_id).count, 1);
  } finally {
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('A1-RETURN-GMAIL-JPEG-QR-02: PNG consent does not authorize JPEG retention', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  const png = await QRCode.toBuffer('SYNTHETIC-JPEG-CONSENT-BOUNDARY', { type: 'png', width: 256, margin: 4 });
  const jpeg = jpegFromPng(png);
  let scanCount = 0;
  const { service } = buildService(db, cryptor, {
    artifactStore,
    scanArtifact: async () => { scanCount += 1; throw new Error('JPEG without its own consent must not be scanned or retained'); },
    stubOptions: { raw: amazonReturnQrLabelEmail(jpeg, { mimeType: 'image/jpeg', fileName: 'return-code.jpeg' }) },
  });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, { automaticEventObservations: true, automaticReturnQrImages: true });
    const status = service.listStatuses(owner).find((row) => row.connectorId === result.connectorId);
    assert.equal(status.automaticReturnQrImages, true);
    assert.equal(status.automaticReturnQrJpegs, false);
    const poll = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(poll.processed, 1);
    assert.equal(scanCount, 0);
    const imported = db.prepare('SELECT import_batch_id FROM gmail_message_imports WHERE source_account_id = ?').get(result.sourceAccountId);
    const event = db.prepare('SELECT state, detail_code, source_artifact_id FROM gmail_automatic_event_observations WHERE import_batch_id = ?').get(imported.import_batch_id);
    assert.deepEqual(event, { state: 'blocked', detail_code: 'return_qr_jpeg_image_consent_required', source_artifact_id: null });
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM source_artifacts WHERE source_account_id = ?').get(result.sourceAccountId).count, 0);
  } finally {
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('A1-RETURN-GMAIL-QR-02: image capture stays off without its separate owner consent', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  const qr = await QRCode.toBuffer('SYNTHETIC-QR-DO-NOT-STORE', { type: 'png', width: 256, margin: 4 });
  let scanCount = 0;
  const { service } = buildService(db, cryptor, {
    artifactStore,
    scanArtifact: async () => { scanCount += 1; throw new Error('a PNG without separate consent must not be scanned or retained'); },
    stubOptions: { raw: amazonReturnQrLabelEmail(qr) },
  });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, { automaticEventObservations: true });
    assert.equal(service.listStatuses(owner).find((row) => row.connectorId === result.connectorId).automaticReturnQrImages, false);
    const poll = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(poll.processed, 1);
    assert.equal(scanCount, 0);
    const imported = db.prepare('SELECT import_batch_id FROM gmail_message_imports WHERE source_account_id = ?').get(result.sourceAccountId);
    const event = db.prepare('SELECT state, detail_code, source_artifact_id FROM gmail_automatic_event_observations WHERE import_batch_id = ?').get(imported.import_batch_id);
    assert.deepEqual(event, { state: 'blocked', detail_code: 'return_qr_image_consent_required', source_artifact_id: null });
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM source_artifacts WHERE source_account_id = ?').get(result.sourceAccountId).count, 0);
  } finally {
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('A1-RETURN-GMAIL-ATTACHMENT-02: unreadable or credential-bearing PDF labels never reach artifact storage', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  const secretPdf = syntheticPdf(['Amazon.com return label', 'Order # 111-2222222-3333333', 'Retailer password: never-store-this']);
  const unreadablePdf = syntheticPdf([]);
  let scanCount = 0;
  const messageIds = ['return-label-secret-pdf', 'return-label-unreadable-pdf'];
  const { service } = buildService(db, cryptor, {
    artifactStore,
    scanArtifact: async () => { scanCount += 1; throw new Error('blocked PDFs must not reach malware scan or storage'); },
    stubOptions: { messages: messageIds, rawById: {
      [messageIds[0]]: amazonReturnLabelEmail(secretPdf),
      [messageIds[1]]: amazonReturnLabelEmail(unreadablePdf),
    } },
  });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, { automaticEventObservations: true });
    const poll = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(poll.processed, 2);
    assert.equal(scanCount, 0);
    const imports = db.prepare('SELECT import_batch_id FROM gmail_message_imports WHERE source_account_id = ? ORDER BY source_message_id')
      .all(result.sourceAccountId);
    const events = imports.map(({ import_batch_id }) => db.prepare('SELECT state, detail_code FROM gmail_automatic_event_observations WHERE import_batch_id = ?')
      .get(import_batch_id));
    assert.deepEqual(events, [
      { state: 'blocked', detail_code: 'return_attachment_sensitive_content' },
      { state: 'blocked', detail_code: 'return_attachment_text_unreadable' },
    ]);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM source_artifacts WHERE source_account_id = ?').get(result.sourceAccountId).count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM artifact_scan_evidence WHERE household_id = ?').get(owner.householdId).count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_return_packages').get().count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_orders').get().count, 0);
    const sensitiveScreen = await inspectReturnLabelPdfIsolated(secretPdf);
    const unreadableScreen = await inspectReturnLabelPdfIsolated(unreadablePdf);
    assert.deepEqual(sensitiveScreen, { readableText: true, containsSensitiveContent: true });
    assert.deepEqual(unreadableScreen, { readableText: false, containsSensitiveContent: false });
  } finally {
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('T-PR115-GMAIL-RECEIPT-PACKAGE-01 PR112, PR115: a private exact-order receipt mismatch opens one owner task and never advances package state', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  const receipt = Buffer.from([
    'From: returns@ups.example', 'Subject: UPS return drop-off receipt',
    'Content-Type: text/plain; charset=utf-8', '', 'Your return package was dropped off.',
    'Receipt timestamp: 2026-11-28T14:03:12-06:00', 'Drop-off location: UPS Store #412',
    'Carrier: UPS', 'Tracking number: 1Z999AA10123456784', 'Order # 111-2222222-3333333',
  ].join('\r\n'), 'utf8');
  const receiptId = 'synthetic-carrier-receipt-01';
  const orderId = 'synthetic-amazon-order-01';
  const purchaseRepository = createPurchaseRepository(db, cryptor);
  const { service } = buildService(db, cryptor, {
    artifactStore,
    purchaseRepository,
    scanArtifact: async () => ({ engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' }),
    stubOptions: { messages: [orderId, receiptId], rawById: { [orderId]: SAFE_EML, [receiptId]: receipt } },
  });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, { automaticPurchaseReviews: true, automaticEventObservations: true });
    await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    const review = db.prepare(`SELECT review_ref FROM purchase_import_reviews
      WHERE import_batch_id = (SELECT import_batch_id FROM gmail_message_imports WHERE source_message_id = ?)`)
      .get(orderId);
    assert.ok(review?.review_ref, 'authorized order confirmation should enter the existing private review flow');
    const order = (await purchaseRepository.listOrders(owner, review.review_ref))[0];
    const confirmed = await purchaseRepository.confirmOrder(owner, {
      orderRef: order.orderRef, expectedVersion: order.version, clientActionId: 'receipt-order-confirm-01', now: NOW,
    });
    const [item] = await purchaseRepository.listItems(owner, order.orderRef);
    await purchaseRepository.decideItem(owner, {
      itemRef: item.itemRef, expectedVersion: item.version, clientActionId: 'receipt-item-return-01', state: 'return', now: NOW,
    });
    const [intent] = purchaseRepository.returnIntents(owner, item.itemRef);
    const reported = await purchaseRepository.createReturnCase(owner, {
      intentRef: intent.intentRef, expectedItemVersion: item.version + 1, clientActionId: 'receipt-case-create-01',
      methods: [{ methodId: 'owner-ups', name: 'Owner reported UPS', kind: 'drop_off', network: 'UPS', packageRequired: true, labelRequired: false }], now: NOW,
    });
    const selected = await purchaseRepository.selectReturnMethod(owner, {
      caseRef: reported.caseRef, expectedVersion: reported.version, clientActionId: 'receipt-method-select-01', methodId: 'owner-ups', now: NOW,
    });
    const pkg = await purchaseRepository.createReturnPackage(owner, {
      caseRef: reported.caseRef, expectedVersion: selected.version, clientActionId: 'receipt-package-create-01',
      methodId: 'owner-ups', trackingNumber: '1Z000AA10123456784', now: NOW,
    });
    assert.ok(pkg.packageRef, JSON.stringify(pkg));
    assert.ok(db.prepare('SELECT package_ref FROM purchase_return_packages WHERE package_ref = ?').get(pkg.packageRef), JSON.stringify(pkg));
    const packageLink = db.prepare(`SELECT p.package_ref, p.state, c.state AS case_state, i.order_ref,
        pe.share_scope AS package_scope, ce.share_scope AS case_scope, item_entity.share_scope AS item_scope
      FROM purchase_return_packages p LEFT JOIN purchase_return_cases c ON c.case_ref = p.case_ref
      LEFT JOIN purchase_return_intents intent ON intent.intent_ref = c.intent_ref
      LEFT JOIN purchase_order_items i ON i.item_ref = intent.item_ref
      LEFT JOIN entity_registry pe ON pe.entity_ref = p.package_ref LEFT JOIN entity_registry ce ON ce.entity_ref = c.case_ref
      LEFT JOIN entity_registry item_entity ON item_entity.entity_ref = i.item_ref
      WHERE p.package_ref = ?`).get(pkg.packageRef);
    assert.equal(packageLink.order_ref, order.orderRef);
    const mapping = service.setAmazonAccountMapping(owner, result.connectorId, {
      confirmed: true, accountLabel: 'Household Amazon', now: NOW,
    });
    assert.ok(mapping.mappingRef);
    assert.equal(service.listStatuses(owner)[0].amazonAccountMapping.state, 'active');

    await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    const batch = db.prepare('SELECT import_batch_id FROM gmail_message_imports WHERE source_message_id = ?').get(receiptId);
    const diagnostic = await purchaseRepository.matchGmailReceiptToReturnPackage(owner, { importBatchId: batch.import_batch_id, now: NOW });
    const linked = db.prepare(`SELECT correlation_state, matched_order_ref, return_package_correlation_state, matched_return_package_ref
      FROM gmail_automatic_event_observations WHERE import_batch_id = ?`).get(batch.import_batch_id);
    assert.equal(linked.correlation_state, 'matched_unverified');
    assert.equal(linked.return_package_correlation_state, 'tracking_mismatch', JSON.stringify({ linked, diagnostic, packageLink }));
    assert.equal(linked.matched_return_package_ref, pkg.packageRef);
    assert.equal(db.prepare('SELECT state FROM purchase_return_packages WHERE package_ref = ?').get(pkg.packageRef).state, 'unprepared');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_return_package_events WHERE package_ref = ?').get(pkg.packageRef).count, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM actions WHERE kind = 'purchases.gmail_receipt_review' AND subject_ref = ? AND state = 'open'").get(pkg.packageRef).count, 1);
    const listed = service.listImportResults(owner).imports.find((row) => row.importBatchId === batch.import_batch_id);
    assert.equal(listed.returnPackageCorrelationState, 'tracking_mismatch');

    await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM actions WHERE kind = 'purchases.gmail_receipt_review' AND subject_ref = ?").get(pkg.packageRef).count, 1,
      'receipt replay must not duplicate the resolution task');
    await assert.rejects(purchaseRepository.matchGmailReceiptToReturnPackage(principal('user_member_001'), {
      importBatchId: batch.import_batch_id, now: NOW,
    }), NotFoundError);

    await purchaseRepository.recordReturnPackageEvent(owner, {
      packageRef: pkg.packageRef, expectedVersion: pkg.packageVersion, clientActionId: 'receipt-track-correction-01',
      nextState: 'tracking_corrected', trackingNumber: '1Z999AA10123456784', now: NOW,
    });
    await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    const corrected = db.prepare(`SELECT return_package_correlation_state, matched_return_package_ref
      FROM gmail_automatic_event_observations WHERE import_batch_id = ?`).get(batch.import_batch_id);
    assert.deepEqual(corrected, { return_package_correlation_state: 'matched_unverified', matched_return_package_ref: pkg.packageRef });
    assert.equal(db.prepare("SELECT state FROM actions WHERE kind = 'purchases.gmail_receipt_review' AND subject_ref = ?").get(pkg.packageRef).state, 'open',
      'the source remains unverified, so owner review stays open even after the locally stored tracking value is corrected');

    service.revokeAmazonAccountMapping(owner, result.connectorId, { confirmed: true, now: NOW });
    const detached = db.prepare(`SELECT correlation_state, matched_order_ref, return_package_correlation_state, matched_return_package_ref
      FROM gmail_automatic_event_observations WHERE import_batch_id = ?`).get(batch.import_batch_id);
    assert.deepEqual(detached, { correlation_state: 'unmatched', matched_order_ref: null, return_package_correlation_state: 'missing_order', matched_return_package_ref: null });
    assert.equal(db.prepare("SELECT state FROM actions WHERE kind = 'purchases.gmail_receipt_review' AND subject_ref = ?").get(pkg.packageRef).state, 'dismissed');
    assert.equal(db.prepare('SELECT state FROM purchase_return_packages WHERE package_ref = ?').get(pkg.packageRef).state, 'unprepared');
    assert.throws(() => db.prepare(`UPDATE gmail_automatic_event_observations SET correlation_state = 'matched_unverified',
      matched_order_ref = ?, return_package_correlation_state = 'tracking_mismatch', matched_return_package_ref = ?
      WHERE import_batch_id = ?`).run(order.orderRef, pkg.packageRef, batch.import_batch_id), /Gmail (?:event correlation|return package match) requires|Gmail return package match/);
    assert.ok(confirmed.version);
  } finally {
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('T-PR004-GMAIL-CORRELATION-01 PL043, PR004, PR022, PR028: same-account mailboxes link one exact order and stay unverified', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  const purchaseRepository = createPurchaseRepository(db, cryptor);
  let profileEmailAddress = 'synthetic-owner@example.test';
  const scanArtifact = async (bytes) => {
    assert.ok(bytes.equals(SAFE_EML) || bytes.equals(CROSS_PROVIDER_EVENT_EML), 'only expected synthetic email fixtures are scanned');
    return { engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' };
  };
  const { service } = buildService(db, cryptor, {
    artifactStore,
    purchaseRepository,
    scanArtifact,
    stubOptions: { raw: SAFE_EML, profileEmailAddress: () => profileEmailAddress },
  });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, { automaticEventObservations: true });
    await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    const batch = db.prepare('SELECT import_batch_id FROM gmail_message_imports WHERE source_account_id = ?').get(result.sourceAccountId);
    let event = db.prepare('SELECT state, correlation_state, matched_order_ref FROM gmail_automatic_event_observations WHERE import_batch_id = ?').get(batch.import_batch_id);
    assert.equal(event.state, 'captured_unverified');
    assert.equal(event.correlation_state, 'unmatched');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_import_reviews').get().count, 0);

    const message = db.prepare(`SELECT source_account_id, content_sha256 FROM gmail_message_imports WHERE import_batch_id = ?`).get(batch.import_batch_id);
    const evidence = db.prepare(`SELECT source_artifact_id FROM gmail_automatic_event_observations WHERE import_batch_id = ?`).get(batch.import_batch_id);
    const preview = service.readImportPreview(owner, batch.import_batch_id).preview;
    const normalized = normalizeAmazonGmailCandidate(preview, {
      sourceId: message.source_account_id,
      evidenceId: evidence.source_artifact_id,
      contentSha256: message.content_sha256,
      capturedAt: NOW,
    });
    const review = await purchaseRepository.createImportReview(owner, {
      importBatchId: batch.import_batch_id,
      sourceArtifactId: evidence.source_artifact_id,
      normalizedObservations: normalized.normalizedObservations,
      orders: normalized.orders,
      now: NOW,
    });
    const order = db.prepare('SELECT order_ref, review_state, source_order_reference_sha256 FROM purchase_orders WHERE review_ref = ?').get(review.reviewRef);
    await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    event = db.prepare('SELECT state, correlation_state, matched_order_ref FROM gmail_automatic_event_observations WHERE import_batch_id = ?').get(batch.import_batch_id);

    assert.equal(order.review_state, 'pending_review');
    assert.match(order.source_order_reference_sha256, /^[a-f0-9]{64}$/);
    assert.equal(event.state, 'captured_unverified');
    assert.equal(event.correlation_state, 'unmatched', 'a same-mailbox order is not linked until the owner labels this source');

    const otherOwner = principal('user_member_001');
    assert.throws(() => service.setAmazonAccountMapping(otherOwner, result.connectorId, {
      confirmed: true, accountLabel: 'Household Amazon', now: NOW,
    }), NotFoundError);
    assert.throws(() => service.setAmazonAccountMapping(owner, result.connectorId, {
      confirmed: false, accountLabel: 'Household Amazon', now: NOW,
    }), { name: 'GmailOAuthError', code: 'gmail_owner_confirmation_required' });
    assert.throws(() => service.setAmazonAccountMapping(owner, result.connectorId, {
      confirmed: true, accountLabel: 'amazon.com', now: NOW,
    }), { name: 'GmailOAuthError', code: 'gmail_amazon_account_label_invalid' });
    const mapping = service.setAmazonAccountMapping(owner, result.connectorId, {
      confirmed: true, accountLabel: 'Household Amazon', now: NOW,
    });
    assert.equal(mapping.amazonAccountLabel, 'Household Amazon');
    assert.equal(service.listStatuses(owner)[0].amazonAccountMapping.state, 'active');
    assert.equal(service.listStatuses(owner)[0].amazonAccountMapping.amazonAccountLabel, 'Household Amazon');

    await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    event = db.prepare('SELECT state, correlation_state, matched_order_ref FROM gmail_automatic_event_observations WHERE import_batch_id = ?').get(batch.import_batch_id);
    assert.equal(event.correlation_state, 'matched_unverified');
    assert.equal(event.matched_order_ref, order.order_ref);
    assert.equal(service.listImportResults(owner).imports[0].amazonAccountLabel, 'Household Amazon');
    assert.equal(service.listImportResults(owner).imports[0].matchedPurchaseReviewRef, review.reviewRef);
    assert.equal(service.listImportResults(owner).imports[0].eventOrderCorrelationState, 'matched_unverified');
    const linkedOrder = (await purchaseRepository.listOrders(owner, review.reviewRef))[0];
    assert.equal(linkedOrder.lifecycleObservations.length, 1);
    assert.equal(linkedOrder.lifecycleObservations[0].state, 'matched_unverified');
    assert.equal(linkedOrder.lifecycleObservations[0].eventType.value, 'delivery');
    assert.equal(linkedOrder.lifecycleObservations[0].eventDate.value, '2026-11-27');
    assert.equal(linkedOrder.lifecycleObservations[0].canonicalEffects, false);
    assert.equal(linkedOrder.lifecycleObservations[0].coverage, 'unknown');
    await assert.rejects(() => purchaseRepository.listOrders(otherOwner, review.reviewRef), NotFoundError);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM purchase_orders WHERE review_state = 'confirmed'").get().count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_return_cases').get().count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_refund_observations').get().count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM ledger_entries').get().count, 0);

    // A second private Gmail mailbox can reconcile the same exact order after
    // the owner maps both sources to one Amazon account. An unmatched label
    // remains unmatched, even when the order reference is exact.
    profileEmailAddress = 'synthetic-owner-secondary@example.test';
    const secondConnection = await connect(service, owner, {
      now: '2026-11-26T12:02:00.000Z', automaticEventObservations: true,
    });
    service.setAmazonAccountMapping(owner, secondConnection.result.connectorId, {
      confirmed: true, accountLabel: 'Different Amazon Account', now: '2026-11-26T12:02:01.000Z',
    });
    const wrongAccountPoll = await service.pollOneConnectedAccount({ now: '2026-11-26T12:02:02.000Z', maxMessages: 5 });
    assert.equal(wrongAccountPoll.processed, 1);
    const secondBatch = db.prepare('SELECT import_batch_id FROM gmail_message_imports WHERE source_account_id = ?')
      .get(secondConnection.result.sourceAccountId);
    assert.ok(secondBatch);
    let secondEvent = db.prepare(`SELECT correlation_state, matched_order_ref FROM gmail_automatic_event_observations
      WHERE import_batch_id = ?`).get(secondBatch.import_batch_id);
    assert.deepEqual(secondEvent, { correlation_state: 'unmatched', matched_order_ref: null });
    assert.throws(() => db.prepare(`UPDATE gmail_automatic_event_observations
      SET correlation_state = 'matched_unverified', matched_order_ref = ? WHERE import_batch_id = ?`)
      .run(order.order_ref, secondBatch.import_batch_id), /same owner-mapped Amazon account/,
    'the database rejects an exact order reference across differently mapped Amazon accounts');

    service.revokeAmazonAccountMapping(owner, secondConnection.result.connectorId, {
      confirmed: true, now: '2026-11-26T12:03:00.000Z',
    });
    service.setAmazonAccountMapping(owner, secondConnection.result.connectorId, {
      confirmed: true, accountLabel: 'household amazon', now: '2026-11-26T12:04:00.000Z',
    });
    const crossMailboxMatch = await purchaseRepository.matchGmailEventToOrder(owner, {
      sourceAccountId: secondConnection.result.sourceAccountId, orderReference: '111-2222222-3333333',
    });
    assert.deepEqual(crossMailboxMatch, { state: 'matched_unverified', matchedOrderRef: order.order_ref, reviewRef: review.reviewRef });
    await service.pollOneConnectedAccount({ now: '2026-11-26T12:04:01.000Z', maxMessages: 5 });
    await service.pollOneConnectedAccount({ now: '2026-11-26T12:04:02.000Z', maxMessages: 5 });
    secondEvent = db.prepare(`SELECT correlation_state, matched_order_ref
      FROM gmail_automatic_event_observations WHERE import_batch_id = ?`).get(secondBatch.import_batch_id);
    assert.deepEqual(secondEvent, {
      correlation_state: 'matched_unverified', matched_order_ref: order.order_ref,
    }, 'case-insensitive owner mapping enables exact cross-mailbox matching without financial effects');
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM purchase_orders WHERE review_state = 'confirmed'").get().count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM ledger_entries').get().count, 0);

    const returnOrder = (await purchaseRepository.listOrders(owner, review.reviewRef))[0];
    const confirmedReturnOrder = await purchaseRepository.confirmOrder(owner, {
      orderRef: returnOrder.orderRef, expectedVersion: returnOrder.version,
      clientActionId: 'cross-provider-return-order-confirm-01', now: '2026-11-26T12:04:02.100Z',
    });
    const [returnItem] = await purchaseRepository.listItems(owner, returnOrder.orderRef);
    await purchaseRepository.decideItem(owner, {
      itemRef: returnItem.itemRef, expectedVersion: returnItem.version,
      clientActionId: 'cross-provider-return-decision-01', state: 'return', now: '2026-11-26T12:04:02.200Z',
    });
    const [returnIntent] = purchaseRepository.returnIntents(owner, returnItem.itemRef);
    const returnCase = await purchaseRepository.createReturnCase(owner, {
      intentRef: returnIntent.intentRef, expectedItemVersion: returnItem.version + 1,
      clientActionId: 'cross-provider-return-case-01',
      methods: [{ methodId: 'owner-ups-cross-provider', name: 'Owner reported UPS', kind: 'drop_off', network: 'UPS', packageRequired: true, labelRequired: false }],
      now: '2026-11-26T12:04:02.300Z',
    });
    const returnMethod = await purchaseRepository.selectReturnMethod(owner, {
      caseRef: returnCase.caseRef, expectedVersion: returnCase.version,
      clientActionId: 'cross-provider-return-method-01', methodId: 'owner-ups-cross-provider', now: '2026-11-26T12:04:02.400Z',
    });
    const returnPackage = await purchaseRepository.createReturnPackage(owner, {
      caseRef: returnCase.caseRef, expectedVersion: returnMethod.version,
      clientActionId: 'cross-provider-return-package-01', methodId: 'owner-ups-cross-provider',
      trackingNumber: '1Z999AA10123456784', now: '2026-11-26T12:04:02.500Z',
    });
    assert.ok(returnPackage.packageRef);
    assert.equal(confirmedReturnOrder.reviewState, 'confirmed');

    const outlookService = buildOutlookEventService(db, cryptor, { artifactStore, purchaseRepository, scanArtifact });
    const outlookConnection = await connectOutlookEvents(outlookService, owner, '2026-11-26T12:04:03.000Z');
    outlookService.setAmazonAccountMapping(owner, outlookConnection.connectorId, {
      confirmed: true, accountLabel: 'Different Amazon Account', now: '2026-11-26T12:04:04.000Z',
    });
    await outlookService.pollOneConnectedAccount({ now: '2026-11-26T12:04:05.000Z', maxMessages: 5 });
    const outlookImport = db.prepare('SELECT import_batch_id FROM outlook_message_imports WHERE source_account_id = ?')
      .get(outlookConnection.sourceAccountId);
    assert.ok(outlookImport);
    let outlookEvent = db.prepare(`SELECT correlation_state, matched_order_ref, return_package_correlation_state,
        matched_return_package_ref, canonical_effects
      FROM outlook_automatic_event_observations WHERE import_batch_id = ?`).get(outlookImport.import_batch_id);
    assert.deepEqual(outlookEvent, {
      correlation_state: 'unmatched', matched_order_ref: null,
      return_package_correlation_state: 'missing_order', matched_return_package_ref: null, canonical_effects: 0,
    }, 'an exact cross-provider order reference is insufficient when the owner labels identify different accounts');
    assert.throws(() => db.prepare(`UPDATE outlook_automatic_event_observations
      SET correlation_state = 'matched_unverified', matched_order_ref = ?,
          return_package_correlation_state = 'matched_unverified', matched_return_package_ref = ?
      WHERE import_batch_id = ?`).run(order.order_ref, returnPackage.packageRef, outlookImport.import_batch_id),
    /same owner-mapped Amazon account/, 'the database rejects a cross-provider link when owner labels differ');

    outlookService.revokeAmazonAccountMapping(owner, outlookConnection.connectorId, {
      confirmed: true, now: '2026-11-26T12:04:06.000Z',
    });
    outlookService.setAmazonAccountMapping(owner, outlookConnection.connectorId, {
      confirmed: true, accountLabel: 'HOUSEHOLD AMAZON', now: '2026-11-26T12:04:07.000Z',
    });
    await outlookService.pollOneConnectedAccount({ now: '2026-11-26T12:04:08.000Z', maxMessages: 5 });
    outlookEvent = db.prepare(`SELECT correlation_state, matched_order_ref, return_package_correlation_state,
        matched_return_package_ref, canonical_effects
      FROM outlook_automatic_event_observations WHERE import_batch_id = ?`).get(outlookImport.import_batch_id);
    assert.deepEqual(outlookEvent, {
      correlation_state: 'matched_unverified', matched_order_ref: order.order_ref,
      return_package_correlation_state: 'matched_unverified', matched_return_package_ref: returnPackage.packageRef,
      canonical_effects: 0,
    }, 'Gmail order/package evidence and Outlook carrier receipt reconcile only after both owners map the same account');
    const crossProviderTimeline = (await purchaseRepository.listOrders(owner, review.reviewRef))[0].lifecycleObservations;
    assert.ok(crossProviderTimeline.some((item) => item.source === 'outlook' && item.eventType.value === 'drop_off_receipt'),
      'the purchase timeline surfaces the same private Outlook evidence that was cross-source matched');
    const { entity_ref: outlookConnectorEntity } = db.prepare('SELECT entity_ref FROM source_connectors WHERE connector_id = ?')
      .get(outlookConnection.connectorId);
    db.prepare(`UPDATE consents SET revoked_at = ? WHERE household_id = ? AND user_id = ? AND resource_ref = ?
      AND consent_type = 'source_connector' AND revoked_at IS NULL`)
      .run('2026-11-26T12:04:08.500Z', owner.householdId, owner.userId, outlookConnectorEntity);
    assert.equal(db.prepare('SELECT state FROM outlook_amazon_account_mappings WHERE connector_id = ?')
      .get(outlookConnection.connectorId).state, 'revoked');
    outlookEvent = db.prepare(`SELECT correlation_state, matched_order_ref, return_package_correlation_state,
        matched_return_package_ref FROM outlook_automatic_event_observations WHERE import_batch_id = ?`).get(outlookImport.import_batch_id);
    assert.deepEqual(outlookEvent, {
      correlation_state: 'unmatched', matched_order_ref: null,
      return_package_correlation_state: 'missing_order', matched_return_package_ref: null,
    }, 'revoking underlying Outlook source consent detaches cross-provider order and package associations');
    assert.equal((await purchaseRepository.listOrders(owner, review.reviewRef))[0].lifecycleObservations
      .some((item) => item.source === 'outlook'), false,
    'revoked Outlook source consent hides its previously linked lifecycle evidence immediately');
    assert.equal(db.prepare('SELECT state FROM purchase_return_packages WHERE package_ref = ?').get(returnPackage.packageRef).state, 'unprepared');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_return_package_events WHERE package_ref = ?').get(returnPackage.packageRef).count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM ledger_entries').get().count, 0);

    const secondMailboxConnector = registerConnector(db, owner, {
      provider: 'google-gmail', displayName: 'Second synthetic Gmail', authorizationKind: 'owner_oauth',
      capabilities: ['purchase.order'], permittedUseRef: 'consent:gmail-second-mailbox', confirmed: true, now: NOW,
    });
    const secondMailbox = createSourceAccount(db, owner, {
      connectorId: secondMailboxConnector.connectorId, sourceIdentity: 'src_owner_second_gmail_001', now: NOW,
    });
    assert.deepEqual(await purchaseRepository.matchGmailEventToOrder(owner, {
      sourceAccountId: secondMailbox.sourceAccountId,
      orderReference: '111-2222222-3333333',
    }), { state: 'unmatched', matchedOrderRef: null, reviewRef: null });

    await assert.rejects(() => purchaseRepository.matchGmailEventToOrder(otherOwner, {
      sourceAccountId: result.sourceAccountId,
      orderReference: '111-2222222-3333333',
    }), NotFoundError);
    assert.throws(() => db.prepare(`UPDATE gmail_automatic_event_observations
      SET matched_order_ref = ? WHERE import_batch_id = ?`).run('missing-order-ref', batch.import_batch_id));

    const revokedMapping = service.revokeAmazonAccountMapping(owner, result.connectorId, { confirmed: true, now: '2026-11-26T12:05:00.000Z' });
    assert.equal(revokedMapping.revoked, true);
    event = db.prepare('SELECT correlation_state, matched_order_ref FROM gmail_automatic_event_observations WHERE import_batch_id = ?').get(batch.import_batch_id);
    assert.deepEqual(event, { correlation_state: 'unmatched', matched_order_ref: null });
    assert.equal((await purchaseRepository.listOrders(owner, review.reviewRef))[0].lifecycleObservations.length, 0,
      'revoking the source-to-Amazon mapping must immediately hide its linked timeline evidence');
    assert.equal(service.listImportResults(owner).imports.find((row) => row.importBatchId === batch.import_batch_id).amazonAccountLabel, null);
    assert.deepEqual(db.prepare(`SELECT correlation_state, matched_order_ref FROM outlook_automatic_event_observations
      WHERE import_batch_id = ?`).get(outlookImport.import_batch_id), {
      correlation_state: 'unmatched', matched_order_ref: null,
    }, 'revoking the order source mapping detaches cross-provider lifecycle evidence immediately');
    await service.pollOneConnectedAccount({ now: '2026-11-26T12:05:01.000Z', maxMessages: 5 });
    event = db.prepare('SELECT correlation_state, matched_order_ref FROM gmail_automatic_event_observations WHERE import_batch_id = ?').get(batch.import_batch_id);
    assert.deepEqual(event, { correlation_state: 'unmatched', matched_order_ref: null }, 'revoked mapping must not be reacquired by a worker retry');
  } finally {
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('T-PL-CROSS-MAILBOX-REVOKE-01: Outlook Amazon mappings revoke at every source authorization boundary', async () => {
  for (const [index, boundary] of ['source_consent', 'source_account_disabled', 'connector_revoked'].entries()) {
    const { db, principal, close } = fixture();
    const { cryptor, close: closeCrypto } = createTestCryptor();
    const directory = privateTempDirectory();
    const artifactStore = createEncryptedArtifactStore(db, { directory: join(directory, 'artifacts'), cryptor });
    const purchaseRepository = createPurchaseRepository(db, cryptor);
    const owner = principal();
    const outlookService = buildOutlookEventService(db, cryptor, {
      artifactStore,
      purchaseRepository,
      scanArtifact: async () => ({ engineId: 'synthetic-av', engineVersion: '1', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' }),
    });

    try {
      const now = new Date(Date.UTC(2026, 10, 26, 12, 6, index)).toISOString();
      const connection = await connectOutlookEvents(outlookService, owner, now);
      outlookService.setAmazonAccountMapping(owner, connection.connectorId, {
        confirmed: true,
        accountLabel: `Owner Amazon ${boundary}`,
        now,
      });
      assert.equal(db.prepare('SELECT state FROM outlook_amazon_account_mappings WHERE connector_id = ?')
        .get(connection.connectorId).state, 'active');

      if (boundary === 'source_consent') {
        const { entity_ref: resourceRef } = db.prepare('SELECT entity_ref FROM source_connectors WHERE connector_id = ?')
          .get(connection.connectorId);
        const revoked = db.prepare(`UPDATE consents SET revoked_at = ?
          WHERE household_id = ? AND user_id = ? AND resource_ref = ? AND consent_type = 'source_connector' AND revoked_at IS NULL`)
          .run(now, owner.householdId, owner.userId, resourceRef);
        assert.equal(revoked.changes, 1);
      } else if (boundary === 'source_account_disabled') {
        const disabled = db.prepare('UPDATE source_accounts SET enabled = 0, updated_at = ? WHERE source_account_id = ? AND enabled = 1')
          .run(now, connection.sourceAccountId);
        assert.equal(disabled.changes, 1);
      } else {
        const revoked = db.prepare(`UPDATE source_connectors SET status = 'revoked', updated_at = ?
          WHERE connector_id = ? AND status NOT IN ('revoked', 'blocked')`)
          .run(now, connection.connectorId);
        assert.equal(revoked.changes, 1);
      }

      const mapping = db.prepare('SELECT state, revoked_at FROM outlook_amazon_account_mappings WHERE connector_id = ?')
        .get(connection.connectorId);
      assert.deepEqual(mapping, { state: 'revoked', revoked_at: now }, `${boundary} must invalidate the owner mapping`);
      assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM outlook_amazon_account_mappings
        WHERE connector_id = ? AND state = 'active'`).get(connection.connectorId).count, 0);
    } finally {
      closeCrypto();
      close();
      removeTempDirectory(directory);
    }
  }
});

test('T-PL036-GMAIL-INBOX-01 PL036: imported email review history uses owner-scoped stable keyset pages', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const { service } = buildService(db, cryptor, { stubOptions: { messages: [MESSAGE_ID, `${MESSAGE_ID}-2`, `${MESSAGE_ID}-3`] } });
  try {
    const owner = principal();
    await connect(service, owner, { now: NOW, query: 'from:amazon.com' });
    const poll = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.deepEqual({ state: poll.state, processed: poll.processed, duplicates: poll.duplicates, coverage: poll.coverage }, {
      state: 'completed', processed: 3, duplicates: 0, coverage: 'unknown',
    });

    const first = service.listImportResults(owner, { limit: 2 });
    assert.equal(first.imports.length, 2);
    assert.ok(first.nextCursor);
    assert.equal(first.imports.every((item) => item.coverage === 'unknown'), true);
    assert.equal(Object.hasOwn(first.imports[0], 'sourceMessageId'), false);
    assert.equal(Object.hasOwn(first.imports[0], 'contentSha256'), false);

    const second = service.listImportResults(owner, { limit: 2, cursor: first.nextCursor });
    assert.equal(second.imports.length, 1);
    assert.equal(second.nextCursor, null);
    const allIds = [...first.imports, ...second.imports].map((item) => item.importBatchId);
    assert.equal(new Set(allIds).size, 3);
    assert.throws(() => service.listImportResults(owner, { cursor: 'not-a-cursor' }), {
      name: 'GmailOAuthError', code: 'gmail_cursor_invalid',
    });
    assert.deepEqual(service.listImportResults(principal('user_member_001')).imports, []);
  } finally {
    closeCrypto();
    close();
  }
});

test('T-PL093-GMAIL-OAUTH-03 PL093: an invalid refresh grant clears local OAuth state and requests owner reauthorization', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const google = makeGoogleStub({
    auth: tokenReply(ACCESS, REFRESH, 60),
    refresh: { error: 'invalid_grant' },
  });
  const { service } = buildService(db, cryptor, { google });
  try {
    const owner = principal();
    const { result } = await connect(service, owner);
    await assert.rejects(() => service.pollOneConnectedAccount({ now: NOW }), {
      name: 'GmailOAuthError', code: 'gmail_reauthorization_required',
    });
    const row = db.prepare('SELECT status, encrypted_token_bundle_json, coverage_status FROM gmail_connector_credentials WHERE connector_id = ?')
      .get(result.connectorId);
    assert.equal(row.status, 'reauthorization_required');
    assert.equal(row.encrypted_token_bundle_json, null);
    assert.equal(row.coverage_status, 'unknown');
    assert.equal(db.prepare('SELECT status FROM source_connectors WHERE connector_id = ?').get(result.connectorId).status, 'stale');
    assert.ok(google.calls.some((call) => call.url.pathname === '/token' && call.body.get('grant_type') === 'refresh_token'));
    assert.equal(google.calls.some((call) => call.url.pathname.includes('/messages')), false);
  } finally {
    closeCrypto();
    close();
  }
});

test('T-PL093-GMAIL-OAUTH-04 PL038, PL093: explicit revoke clears local tokens, disables polling and records provider outcome', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const { service, google } = buildService(db, cryptor);
  try {
    const owner = principal();
    const { result } = await connect(service, owner);
    await assert.rejects(() => service.revoke(owner, result.connectorId, { now: NOW }), {
      name: 'GmailOAuthError', code: 'gmail_owner_confirmation_required',
    });
    const revoked = await service.revoke(owner, result.connectorId, { confirmed: true, now: NOW });
    assert.deepEqual(revoked, { connectorId: result.connectorId, status: 'revoked', providerRevocationStatus: 'confirmed' });
    assert.equal(service.getStatus(owner, result.connectorId).status, 'revoked');
    const credential = db.prepare('SELECT encrypted_token_bundle_json, status, provider_revocation_status, poll_lease_id FROM gmail_connector_credentials WHERE connector_id = ?')
      .get(result.connectorId);
    assert.equal(credential.encrypted_token_bundle_json, null);
    assert.equal(credential.status, 'revoked');
    assert.equal(credential.provider_revocation_status, 'confirmed');
    assert.equal(credential.poll_lease_id, null);
    assert.equal(db.prepare('SELECT enabled FROM source_accounts WHERE source_account_id = ?').get(result.sourceAccountId).enabled, 0);
    assert.equal(db.prepare('SELECT status FROM source_connectors WHERE connector_id = ?').get(result.connectorId).status, 'revoked');
    assert.ok(google.calls.some((call) => call.url.origin === 'https://oauth2.googleapis.com' && call.url.pathname === '/revoke' && call.body.get('token') === REFRESH));
    const before = google.calls.length;
    const idle = await service.pollOneConnectedAccount({ now: NOW });
    assert.equal(idle.state, 'idle');
    assert.equal(google.calls.length, before);
    assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM consents WHERE resource_ref = ? AND revoked_at IS NULL`)
      .get(result.connectorId).count, 0);
  } finally {
    closeCrypto();
    close();
  }
});

test('T-PL093-GMAIL-OAUTH-07 PL093: provider revocation is retry-safe while local access stops immediately', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  let service;
  let connectorId;
  let sawPendingRevocation = false;
  const google = makeGoogleStub({
    revokeStatus: [503, 200],
    onCall(call) {
      if (call.url.pathname !== '/revoke') return;
      const row = db.prepare('SELECT status, encrypted_token_bundle_json, poll_lease_id FROM gmail_connector_credentials WHERE connector_id = ?')
        .get(connectorId);
      assert.equal(row.status, 'revocation_pending');
      assert.ok(row.encrypted_token_bundle_json);
      assert.equal(row.poll_lease_id, null);
      assert.equal(db.prepare('SELECT enabled FROM source_accounts WHERE connector_id = ?').get(connectorId).enabled, 0);
      assert.throws(() => start(service, principal(), { confirmed: true, query: 'from:amazon.com', now: NOW }),
        { name: 'GmailOAuthError', code: 'gmail_revocation_pending' });
      sawPendingRevocation = true;
    },
  });
  ({ service } = buildService(db, cryptor, { google }));
  try {
    const owner = principal();
    const { result } = await connect(service, owner);
    connectorId = result.connectorId;
    const pending = await service.revoke(owner, connectorId, { confirmed: true, now: NOW });
    assert.deepEqual(pending, { connectorId, status: 'revocation_pending', providerRevocationStatus: 'unconfirmed' });
    assert.equal(sawPendingRevocation, true);
    const after = db.prepare('SELECT status, encrypted_token_bundle_json, provider_revocation_status FROM gmail_connector_credentials WHERE connector_id = ?')
      .get(connectorId);
    assert.equal(after.status, 'revocation_pending');
    assert.ok(after.encrypted_token_bundle_json);
    assert.equal(after.provider_revocation_status, 'unconfirmed');
    const retried = await service.revoke(owner, connectorId, { confirmed: true, now: NOW });
    assert.deepEqual(retried, { connectorId, status: 'revoked', providerRevocationStatus: 'confirmed' });
    const revoked = db.prepare('SELECT status, encrypted_token_bundle_json, provider_revocation_status FROM gmail_connector_credentials WHERE connector_id = ?')
      .get(connectorId);
    assert.equal(revoked.status, 'revoked');
    assert.equal(revoked.encrypted_token_bundle_json, null);
    assert.equal(revoked.provider_revocation_status, 'confirmed');
    const calls = google.calls.length;
    assert.deepEqual(await service.revoke(owner, connectorId, { confirmed: true, now: NOW }), retried);
    assert.equal(google.calls.length, calls, 'repeat local revoke must not downgrade or retry a completed outcome');
  } finally {
    closeCrypto();
    close();
  }
});

test('T-PL093-GMAIL-OAUTH-05 PL038, PL093: widened scopes are rejected and provider grant is revoked without persisting a token', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const google = makeGoogleStub({ scope: `${GMAIL_READONLY_SCOPE} https://www.googleapis.com/auth/gmail.modify` });
  const { service } = buildService(db, cryptor, { google });
  try {
    const owner = principal();
    const started = start(service, owner, { confirmed: true, query: 'from:amazon.com', now: NOW });
    const state = new URL(started.authorizationUrl).searchParams.get('state');
    await assert.rejects(() => service.handleCallback(owner, {
      state, stateCookieValue: started.csrfCookieValue, code: 'synthetic-authorization-code-0001', now: NOW,
    }), { name: 'GmailOAuthError', code: 'gmail_scope_mismatch' });
    assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM gmail_connector_credentials WHERE status = 'connected'`).get().count, 0);
    assert.ok(google.calls.some((call) => call.url.pathname === '/revoke'));
    assert.equal(google.calls.some((call) => call.url.origin === 'https://gmail.googleapis.com'), false);
  } finally {
    closeCrypto();
    close();
  }
});

test('T-PL093-GMAIL-OAUTH-06 PL093: encrypted payload context mismatch, expired state and poll bounds fail closed', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const { service } = buildService(db, cryptor);
  try {
    const owner = principal();
    const started = start(service, owner, { confirmed: true, query: 'from:amazon.com', now: NOW });
    const state = new URL(started.authorizationUrl).searchParams.get('state');
    const stateId = db.prepare('SELECT state_id FROM gmail_oauth_states WHERE connector_id = ?').get(started.connectorId).state_id;
    const encryptedRequest = db.prepare('SELECT encrypted_request_json FROM gmail_oauth_states WHERE state_id = ?').get(stateId).encrypted_request_json;
    assert.throws(() => cryptor.openJson(parseEnvelope(encryptedRequest), {
      purpose: 'gmail.oauth.request', householdId: owner.householdId, ownerId: owner.userId,
      recordRef: 'other-state-reference', schemaVersion: 1,
    }), PayloadOpenError);
    await assert.rejects(() => service.handleCallback(owner, {
      state, stateCookieValue: started.csrfCookieValue, code: 'synthetic-authorization-code-0001',
      now: new Date(Date.parse(NOW) + 11 * 60_000).toISOString(),
    }), { name: 'GmailOAuthError', code: 'gmail_oauth_state_expired_or_used' });
    await assert.rejects(() => service.pollOneConnectedAccount({ now: NOW, maxMessages: 21 }), RangeError);
    await assert.rejects(() => service.pollOneConnectedAccount({ now: NOW, maxBytes: 25 * 1024 * 1024 + 1 }), RangeError);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM gmail_message_imports').get().count, 0);
  } finally {
    closeCrypto();
    close();
  }
});

test('T-PL093-GMAIL-OAUTH-08 PL093: oversized token response is bounded before JSON parsing or token persistence', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const google = makeGoogleStub({ auth: { ...tokenReply(), oversized_provider_field: 'x'.repeat(70 * 1024) } });
  const { service } = buildService(db, cryptor, { google });
  try {
    const owner = principal();
    const started = start(service, owner, { confirmed: true, query: 'from:amazon.com', now: NOW });
    const state = new URL(started.authorizationUrl).searchParams.get('state');
    await assert.rejects(() => service.handleCallback(owner, {
      state, stateCookieValue: started.csrfCookieValue, code: 'synthetic-authorization-code-0001', now: NOW,
    }), { name: 'GmailOAuthError', code: 'google_oauth_response_too_large' });
    const row = db.prepare('SELECT status, encrypted_token_bundle_json FROM gmail_connector_credentials WHERE connector_id = ?').get(started.connectorId);
    assert.equal(row.status, 'pending');
    assert.equal(row.encrypted_token_bundle_json, null);
    assert.equal(google.calls.some((call) => call.url.origin === 'https://gmail.googleapis.com'), false);
  } finally {
    closeCrypto();
    close();
  }
});

test('T-PR007/PR008/PR009-GMAIL-01: authorized order capture preserves separate identities and stable sourced item-line identifiers', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const owner = principal();
  const directory = join(root, 'artifacts');
  const artifactStore = createEncryptedArtifactStore(db, { directory, cryptor });
  const scannerCalls = [];
  const scanArtifact = async (bytes) => {
    scannerCalls.push(Buffer.from(bytes));
    return { engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' };
  };
  const { service, google } = buildService(db, cryptor, { artifactStore, scanArtifact, stubOptions: { raw: SAFE_EML } });
  try {
    await connect(service, owner, { now: NOW });
    const poll = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 2 });
    assert.equal(poll.processed, 1);
    const batchId = service.listImportResults(owner, { limit: 10 }).imports[0].importBatchId;

    await assert.rejects(() => service.captureImportArtifact(owner, batchId, { now: NOW }),
      { name: 'GmailOAuthError', code: 'gmail_owner_confirmation_required' });
    await assert.rejects(() => service.captureImportArtifact(principal('user_member_001'), batchId, { confirmed: true, now: NOW }), NotFoundError);
    const capturedAt = new Date(Date.parse(NOW) + 5_000).toISOString();
    const artifact = await service.captureImportArtifact(owner, batchId, { confirmed: true, now: capturedAt });
    assert.equal(artifact.status, 'clean');
    assert.equal(artifact.coverage, 'unknown');
    assert.equal(artifact.capturedAt, capturedAt);
    assert.ok(artifact.artifactId);
    assert.equal(scannerCalls.length, 1, 'the injected synthetic scanner observes the exact re-fetched source bytes');
    assert.deepEqual(scannerCalls[0], SAFE_EML);
    assert.ok(google.calls.some((call) => call.url.pathname.endsWith(`/messages/${MESSAGE_ID}`)), 'owner confirmation re-fetches the source message');

    const artifactRow = db.prepare(`SELECT a.content_sha256 AS contentSha256, a.malware_scan_status AS scanStatus,
        a.source_message_id AS sourceMessageId, b.file_name AS fileName
      FROM source_artifacts a JOIN encrypted_artifact_blobs b ON b.artifact_id = a.artifact_id WHERE a.artifact_id = ?`).get(artifact.artifactId);
    assert.equal(artifactRow.scanStatus, 'clean');
    assert.equal(artifactRow.sourceMessageId, MESSAGE_ID);
    const envelopeText = readFileSync(join(directory, artifactRow.fileName), 'utf8');
    assert.equal(envelopeText.includes(EML.toString('utf8')), false, 'raw source bytes are encrypted at rest');
    assert.equal(JSON.stringify(db.prepare('SELECT * FROM gmail_message_imports').all()).includes(EML.toString('utf8')), false);

    const preview = service.readImportPreview(owner, batchId);
    const source = service.assertImportAuthorizedForPurchase(owner, batchId);
    assert.equal(source.contentSha256, artifactRow.contentSha256);
    const normalized = normalizeAmazonGmailCandidate(preview.preview, {
      sourceId: source.sourceAccountId,
      evidenceId: artifact.artifactId,
      contentSha256: source.contentSha256,
      capturedAt: artifact.capturedAt,
    });
    const normalizedOrder = normalized.orders[0].payload;
    assert.equal(normalizedOrder.sourceOrderId.value, '111-2222222-3333333');
    assert.equal(normalizedOrder.merchantOrderId.value, '111-2222222-3333333');
    assert.equal(normalizedOrder.evidence.sourceAccountId, source.sourceAccountId);
    assert.equal(normalizedOrder.merchant.value, 'Amazon.com');
    assert.equal(normalizedOrder.purchaser.value, null);
    assert.equal(normalizedOrder.purchaser.reason, 'mailbox_owner_does_not_establish_who_placed_the_order');
    assert.equal(normalizedOrder.seller.value, null);
    assert.equal(normalizedOrder.paymentReference.value, null);
    assert.equal(normalizedOrder.carrierTrackingReference.value, null);
    assert.equal(normalizedOrder.retailerAccount.value, null);
    assert.equal(normalizedOrder.sourceCoverage.value, null);
    const [lampUnitA, lampUnitB, cableUnit] = normalized.orders[0].items.map(({ payload }) => payload);
    assert.equal(lampUnitA.sourceLineId.value, lampUnitB.sourceLineId.value, 'quantity units share the same stable source line identity');
    assert.notEqual(lampUnitA.sourceLineId.value, cableUnit.sourceLineId.value, 'different email line rows remain distinct');
    assert.equal(lampUnitA.sourceLineOrdinal.value, 1);
    assert.equal(lampUnitB.unitOrdinal.value, 2);
    assert.equal(cableUnit.sourceLineOrdinal.value, 2);
    for (const item of [lampUnitA, lampUnitB, cableUnit]) {
      for (const field of ['variant', 'sku', 'asin', 'seller']) {
        assert.equal(item[field].value, null, `${field} must remain unknown when the supported email does not provide it`);
        assert.match(item[field].reason, /not_supplied_by_supported_email/);
        assert.equal(item[field].provenance.evidenceId, artifact.artifactId);
      }
    }
    const purchaseRepository = createPurchaseRepository(db, cryptor);
    const created = await purchaseRepository.createImportReview(owner, {
      importBatchId: batchId, sourceArtifactId: artifact.artifactId,
      normalizedObservations: normalized.normalizedObservations, orders: normalized.orders, now: capturedAt,
    }, { assertSourceAuthorization: () => service.assertImportAuthorizedForPurchase(owner, batchId) });
    assert.equal(created.reviewState, 'pending_review');
    assert.equal(created.orderCount, 1);
    assert.equal(created.itemCount, 3);
    const review = await purchaseRepository.getImportReview(owner, created.reviewRef);
    assert.equal(review.sourceArtifactId, artifact.artifactId);
    assert.equal(review.observations.coverage.status, 'unknown');
    const orders = await purchaseRepository.listOrders(owner, created.reviewRef);
    assert.equal(orders[0].reviewState, 'pending_review');
    assert.equal(orders[0].observation.orderDate.status, 'unverified');
    assert.equal(orders[0].observation.merchantOrderId.value, orders[0].observation.sourceOrderId.value);
    assert.equal(orders[0].observation.paymentReference.value, null);
    assert.equal(orders[0].observation.carrierTrackingReference.value, null);
    assert.equal(orders[0].observation.retailerAccount.value, null);
    assert.equal(orders[0].observation.sourceCoverage.value, null);
    const items = await purchaseRepository.listItems(owner, orders[0].orderRef);
    assert.equal(items.length, 3);
    assert.equal(items[0].observation.amountMinor.value, 500);
    assert.equal(items[0].observation.returnDeadline.value, '2026-12-04');
    assert.equal(items[0].observation.returnDeadline.status, 'unverified');
    assert.equal(items[0].observation.returnEligibility.value, null);
    assert.equal(items[0].observation.eligibleReturnMethods.value, null);
    assert.equal(items[0].observation.sourceLineId.value, items[1].observation.sourceLineId.value);
    assert.notEqual(items[1].observation.sourceLineId.value, items[2].observation.sourceLineId.value);
    assert.equal(items[0].observation.sku.value, null);
    assert.equal(items[0].observation.asin.value, null);
    assert.equal(items[0].observation.variant.value, null);
    await assert.rejects(() => purchaseRepository.getImportReview(principal('user_member_001'), created.reviewRef), NotFoundError);

    const duplicateCapture = await service.captureImportArtifact(owner, batchId, { confirmed: true, now: capturedAt });
    assert.equal(duplicateCapture.artifactId, artifact.artifactId);
    assert.equal(duplicateCapture.status, 'clean');
    const duplicateReview = await purchaseRepository.createImportReview(owner, {
      importBatchId: batchId, sourceArtifactId: artifact.artifactId,
      normalizedObservations: normalized.normalizedObservations, orders: normalized.orders, now: capturedAt,
    }, { assertSourceAuthorization: () => service.assertImportAuthorizedForPurchase(owner, batchId) });
    assert.equal(duplicateReview.duplicate, true);
    assert.equal(duplicateReview.reviewRef, created.reviewRef);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_import_reviews').get().count, 1);

    const messageRow = db.prepare(`SELECT g.connector_id FROM gmail_message_imports m
      JOIN gmail_connector_credentials g ON g.source_account_id = m.source_account_id WHERE m.import_batch_id = ?`).get(batchId);
    db.prepare(`UPDATE consents SET revoked_at = ? WHERE household_id = ? AND user_id = ? AND resource_ref = ? AND consent_type = 'source_connector' AND revoked_at IS NULL`)
      .run(capturedAt, owner.householdId, owner.userId, messageRow.connector_id);
    assert.throws(() => service.assertImportAuthorizedForPurchase(owner, batchId), NotFoundError);
    await assert.rejects(() => service.captureImportArtifact(owner, batchId, { confirmed: true, now: capturedAt }), NotFoundError);
  } finally {
    for (const bytes of scannerCalls) bytes.fill(0);
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('T-PL-AMZ-HANDOFF-05 PR002, PR022, PL093: consent revoked during review encryption is rechecked inside the commit transaction', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const owner = principal();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  const { service } = buildService(db, cryptor, {
    artifactStore,
    scanArtifact: async () => ({ engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' }),
    stubOptions: { raw: SAFE_EML },
  });
  try {
    await connect(service, owner, { now: NOW });
    await service.pollOneConnectedAccount({ now: NOW, maxMessages: 2 });
    const batchId = service.listImportResults(owner, { limit: 10 }).imports[0].importBatchId;
    const capturedAt = new Date(Date.parse(NOW) + 5_000).toISOString();
    const artifact = await service.captureImportArtifact(owner, batchId, { confirmed: true, now: capturedAt });
    const preview = service.readImportPreview(owner, batchId);
    const source = service.assertImportAuthorizedForPurchase(owner, batchId);
    const normalized = normalizeAmazonGmailCandidate(preview.preview, {
      sourceId: source.sourceAccountId, evidenceId: artifact.artifactId,
      contentSha256: source.contentSha256, capturedAt,
    });
    const connectorId = db.prepare('SELECT connector_id FROM gmail_connector_credentials').get().connector_id;
    let consentRevoked = false;
    const revokingCryptor = {
      openJson: (...args) => cryptor.openJson(...args),
      sealJson: async (...args) => {
        const envelope = await cryptor.sealJson(...args);
        if (!consentRevoked) {
          consentRevoked = true;
          db.prepare(`UPDATE consents SET revoked_at = ? WHERE household_id = ? AND user_id = ? AND resource_ref = ? AND consent_type = 'source_connector' AND revoked_at IS NULL`)
            .run(capturedAt, owner.householdId, owner.userId, connectorId);
        }
        return envelope;
      },
    };
    const repository = createPurchaseRepository(db, revokingCryptor);
    let authorizationChecks = 0;
    const assertSourceAuthorization = () => {
      authorizationChecks += 1;
      service.assertImportAuthorizedForPurchase(owner, batchId);
    };
    await assert.rejects(() => repository.createImportReview(owner, {
      importBatchId: batchId, sourceArtifactId: artifact.artifactId,
      normalizedObservations: normalized.normalizedObservations, orders: normalized.orders, now: capturedAt,
    }, { assertSourceAuthorization }), NotFoundError);
    assert.equal(authorizationChecks, 2, 'authorization is checked before encryption and inside the SQLite commit transaction');
    assert.equal(consentRevoked, true, 'the simulated external revocation persists before the transaction begins');
    assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM consents WHERE household_id = ? AND user_id = ? AND resource_ref = ? AND consent_type = 'source_connector' AND revoked_at IS NOT NULL`)
      .get(owner.householdId, owner.userId, connectorId).count, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_import_reviews').get().count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_orders').get().count, 0);
  } finally {
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('T-PL-AMZ-HANDOFF-03 PR002, PR022, PL093: failed local scan keeps encrypted evidence blocked and creates no purchase review', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const owner = principal();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  const scannerCalls = [];
  const scanArtifact = async (bytes) => {
    scannerCalls.push(Buffer.from(bytes));
    return { engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'failed', detailCode: 'scanner_unavailable' };
  };
  const { service } = buildService(db, cryptor, { artifactStore, scanArtifact, stubOptions: { raw: SAFE_EML } });
  try {
    await connect(service, owner, { now: NOW });
    await service.pollOneConnectedAccount({ now: NOW, maxMessages: 2 });
    const batchId = service.listImportResults(owner, { limit: 10 }).imports[0].importBatchId;
    const artifact = await service.captureImportArtifact(owner, batchId, { confirmed: true, now: new Date(Date.parse(NOW) + 5_000).toISOString() });
    assert.equal(artifact.status, 'failed');
    assert.equal(artifact.artifactId, null);
    assert.equal(scannerCalls.length, 1);
    assert.deepEqual(scannerCalls[0], SAFE_EML);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_import_reviews').get().count, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM source_artifacts WHERE malware_scan_status = 'failed'").get().count, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM artifact_scan_evidence WHERE verdict = 'failed'").get().count, 1);
  } finally {
    for (const bytes of scannerCalls) bytes.fill(0);
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('T-PL-AMZ-HANDOFF-06 PR002, PR022, PL092: credential-bearing Gmail source is rejected before artifact storage', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const owner = principal();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  let scannerCalls = 0;
  const { service } = buildService(db, cryptor, {
    artifactStore,
    scanArtifact: async () => { scannerCalls += 1; return { engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' }; },
  });
  try {
    await connect(service, owner, { now: NOW });
    await service.pollOneConnectedAccount({ now: NOW, maxMessages: 2 });
    const batchId = service.listImportResults(owner, { limit: 10 }).imports[0].importBatchId;
    const capturedAt = new Date(Date.parse(NOW) + 5_000).toISOString();
    const result = await service.captureImportArtifact(owner, batchId, { confirmed: true, now: capturedAt });
    assert.deepEqual(result, {
      status: 'blocked_sensitive_content',
      detailCode: 'email_sensitive_credential_or_payment_field',
      artifactId: null,
      capturedAt,
      coverage: 'unknown',
    });
    assert.equal(scannerCalls, 0, 'sensitive source is rejected before artifact storage or malware scanning');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM source_artifacts').get().count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM encrypted_artifact_blobs').get().count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_import_reviews').get().count, 0);
  } finally {
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('T-PL-AMZ-HANDOFF-04 PR002, PR022, PL093: consent revoked during exact Gmail re-fetch blocks artifact capture', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const owner = principal();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  let revokeDuringMessageRead = false;
  const { service, google } = buildService(db, cryptor, {
    artifactStore,
    scanArtifact: async () => ({ engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' }),
    stubOptions: {
      onCall(call) {
        if (!revokeDuringMessageRead || !call.url.pathname.endsWith(`/messages/${MESSAGE_ID}`)) return;
        revokeDuringMessageRead = false;
        const connectorId = db.prepare('SELECT connector_id FROM gmail_connector_credentials').get().connector_id;
        db.prepare(`UPDATE consents SET revoked_at = ? WHERE household_id = ? AND user_id = ? AND resource_ref = ? AND consent_type = 'source_connector' AND revoked_at IS NULL`)
          .run(new Date(Date.parse(NOW) + 5_000).toISOString(), owner.householdId, owner.userId, connectorId);
      },
    },
  });
  try {
    await connect(service, owner, { now: NOW });
    await service.pollOneConnectedAccount({ now: NOW, maxMessages: 2 });
    const batchId = service.listImportResults(owner, { limit: 10 }).imports[0].importBatchId;
    revokeDuringMessageRead = true;
    await assert.rejects(() => service.captureImportArtifact(owner, batchId, { confirmed: true, now: new Date(Date.parse(NOW) + 5_000).toISOString() }),
      { code: 'authorization_revoked' });
    assert.ok(google.calls.some((call) => call.url.pathname.endsWith(`/messages/${MESSAGE_ID}`)));
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM source_artifacts').get().count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM encrypted_artifact_blobs').get().count, 0);
  } finally {
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('T-PL054-COVERAGE-01 PL035, PL054, PR025: persisted archive reconciliation compares authorized mailbox orders and keeps coverage unknown', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const owner = principal();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  const purchaseRepository = createPurchaseRepository(db, cryptor);
  const scanner = async () => ({ engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' });
  const { service } = buildService(db, cryptor, {
    artifactStore, purchaseRepository, scanArtifact: scanner,
    stubOptions: { raw: SAFE_EML },
  });
  try {
    const { result: connection } = await connect(service, owner, {
      now: NOW, automaticPurchaseReviews: true, automaticEventObservations: true,
    });
    service.setAmazonAccountMapping(owner, connection.connectorId, { confirmed: true, accountLabel: 'Home Amazon', now: NOW });
    await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });

    const expectedPresent = '111-2222222-3333333';
    const expectedMissing = '222-3333333-4444444';
    const expectedUndated = '333-4444444-5555555';
    const archive = makeZipArchive([{ name: 'Retail.OrderHistory.1.json', body: JSON.stringify({ orders: [
      { OrderId: expectedPresent, OrderDate: '2026-11-26', CurrencyCode: 'USD', OrderTotal: '12.34', Items: [{ ItemName: 'Synthetic item', Quantity: 1, ItemTotal: '12.34', Currency: 'USD' }] },
      { OrderId: expectedMissing, OrderDate: '2026-11-28', CurrencyCode: 'USD', OrderTotal: '2.00', Items: [{ ItemName: 'Not mailed', Quantity: 1, ItemTotal: '2.00', Currency: 'USD' }] },
      { OrderId: expectedUndated, CurrencyCode: 'USD', OrderTotal: '1.00', Items: [{ ItemName: 'Date omitted', Quantity: 1, ItemTotal: '1.00', Currency: 'USD' }] },
    ] }) }]);
    const archiveHash = createHash('sha256').update(archive).digest('hex');
    const batch = createImportBatch(db, owner, {
      idempotencyKey: 'coverage-archive-batch-01', contentSha256: archiveHash,
      inputMime: 'application/zip', inputSizeBytes: archive.byteLength,
      parserId: 'amazon-shopping-history-archive', parserVersion: '1.0.0', now: NOW,
    });
    const stored = await artifactStore.store(owner, {
      bytes: archive, idempotencyKey: 'coverage-archive-blob-01', importBatchId: batch.importBatchId,
      sniffedMimeType: 'application/zip', declaredMimeType: 'application/zip', now: NOW,
    });
    await artifactStore.scan(owner, stored.artifactId, scanner);

    const workspace = purchaseRepository.sourceCoverageWorkspace(owner);
    assert.equal(workspace.sources.length, 1);
    assert.equal(workspace.sources[0].amazonAccountLabel, 'Home Amazon');
    assert.equal(workspace.archives.some((item) => item.artifactId === stored.artifactId), true);
    const input = {
      sourceAccountId: connection.sourceAccountId,
      inventoryArtifactId: stored.artifactId,
      expectedOrders: [
        { orderId: expectedPresent, orderDate: '2026-11-26' },
        { orderId: expectedMissing, orderDate: '2026-11-28' },
        { orderId: expectedUndated, orderDate: null },
      ],
      startDate: '2026-11-26', endDate: '2026-11-28',
      sameAmazonAccountConfirmed: true,
      clientActionId: 'coverage-owner-action-0001', now: NOW,
    };
    const report = await purchaseRepository.createSourceCoverageReconciliation(owner, input);
    assert.equal(report.inventoryState, 'gaps');
    assert.equal(report.sourceCoverage, 'unknown');
    assert.equal(report.expectedCount, 2);
    assert.equal(report.importedCount, 1);
    assert.equal(report.missingCount, 1);
    assert.equal(report.unresolvedOrderCount, 1);
    assert.deepEqual(report.details.missingOrderIds, [expectedMissing]);
    assert.deepEqual(report.details.unresolvedOrderIds, [expectedUndated]);
    assert.deepEqual(await purchaseRepository.createSourceCoverageReconciliation(owner, input).then(({ replayed, coverageRef }) => ({ replayed, coverageRef })), {
      replayed: true, coverageRef: report.coverageRef,
    });
    await assert.rejects(() => purchaseRepository.createSourceCoverageReconciliation(owner, {
      ...input, expectedOrders: [...input.expectedOrders, { orderId: '444-5555555-6666666', orderDate: '2026-11-27' }],
    }), { name: 'ConflictError' });
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_source_coverage_reconciliations').get().count, 1);
    const storedReport = db.prepare('SELECT encrypted_result_json FROM purchase_source_coverage_reconciliations WHERE coverage_ref = ?').get(report.coverageRef);
    assert.doesNotMatch(storedReport.encrypted_result_json, new RegExp(expectedMissing), 'order references stay encrypted at rest');
    await assert.rejects(() => purchaseRepository.sourceCoverageDetail(principal('user_member_001'), report.coverageRef), NotFoundError);
    assert.deepEqual(purchaseRepository.sourceCoverageWorkspace(principal('user_member_001')).sources, []);
    assert.throws(() => db.prepare('UPDATE purchase_source_coverage_reconciliations SET inventory_state = ? WHERE coverage_ref = ?').run('matched', report.coverageRef), /immutable/);
    assert.throws(() => db.prepare('DELETE FROM purchase_source_coverage_reconciliations WHERE coverage_ref = ?').run(report.coverageRef), /immutable/);

    service.revokeAmazonAccountMapping(owner, connection.connectorId, { confirmed: true, now: NOW });
    assert.throws(() => purchaseRepository.sourceCoverageArtifact(owner, connection.sourceAccountId, stored.artifactId), NotFoundError);
  } finally {
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});

test('T-PL035-SOURCE-REGISTER-01 PL035: owner source register exposes consent, capabilities, cost and freshness without mailbox identity', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const { service } = buildService(db, cryptor);
  try {
    const owner = principal();
    const connected = await connect(service, owner, { now: NOW });
    const [source] = service.listStatuses(owner);
    assert.equal(source.connectorId, connected.result.connectorId);
    assert.equal(source.sourceOwnerRole, 'owner');
    assert.equal(source.provider, 'google-gmail');
    assert.equal(source.authorizationKind, 'owner_oauth');
    assert.deepEqual(source.capabilities, ['email.order', 'email.refund', 'email.return', 'email.source_message']);
    assert.equal(source.permittedUseRef, 'gmail_readonly_import');
    assert.equal(source.sourceConsentActive, true);
    assert.equal(source.recordedCostMinor, 0);
    assert.equal(source.recordedCostCurrency, 'USD');
    assert.equal(source.lastAttemptAt, null);
    assert.equal(source.lastSuccessfulReadAt, null);
    assert.equal(source.coverage, 'unknown');
    assert.equal(Object.hasOwn(source, 'mailboxEmailAddress'), false);
    assert.equal(JSON.stringify(source).includes('synthetic-owner@example.test'), false);
    assert.equal(Object.hasOwn(source, 'sourceIdentity'), false);
    assert.equal(Object.hasOwn(source, 'encrypted_token_bundle_json'), false);
    assert.deepEqual(service.listStatuses(principal('user_member_001')), [],
      'another household member cannot inspect this account holder’s source register');
  } finally {
    closeCrypto();
    close();
  }
});

test('A1: exact owner-mapped Amazon refund mail pre-fills only a private merchant notice review', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createTestCryptor();
  const root = privateTempDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(root, 'artifacts'), cryptor });
  const purchaseRepository = createPurchaseRepository(db, cryptor);
  const refundMessage = Buffer.from([
    'From: notice@example.test',
    'To: synthetic-owner@example.test',
    'Subject: Amazon.com refund issued',
    'Date: Sat, 28 Nov 2026 12:00:00 +0000',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Amazon.com refund issued on: 2026-11-28',
    'Refund amount: USD 12.34',
    'Order # 111-2222222-3333333',
  ].join('\r\n'));
  const orderId = 'synthetic-order-refund-review-01';
  const refundId = 'synthetic-refund-review-01';
  const { service } = buildService(db, cryptor, {
    artifactStore,
    purchaseRepository,
    scanArtifact: async (bytes) => {
      assert.ok(bytes.equals(SAFE_EML) || bytes.equals(refundMessage), 'only fixed synthetic mailbox messages are scanned');
      return { engineId: 'test-av', engineVersion: '1.0', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' };
    },
    stubOptions: {
      messages: [orderId, refundId],
      rawById: { [orderId]: SAFE_EML, [refundId]: refundMessage },
      profileEmailAddress: 'synthetic-owner@example.test',
    },
  });
  try {
    const owner = principal();
    const connection = await connect(service, owner, { automaticEventObservations: true });
    await service.pollOneConnectedAccount({ now: NOW, maxMessages: 10 });
    const imports = service.listImportResults(owner).imports;
    assert.equal(imports.length, 2);

    let normalizedOrder = null;
    let orderBatch = null;
    for (const imported of imports) {
      const preview = service.readImportPreview(owner, imported.importBatchId).preview;
      if (preview.observations?.[0]?.amazonOrderCandidate?.kind !== 'amazon_order_confirmation_candidate') continue;
      const row = db.prepare('SELECT source_account_id, content_sha256 FROM gmail_message_imports WHERE import_batch_id = ?').get(imported.importBatchId);
      const evidence = db.prepare('SELECT source_artifact_id FROM gmail_automatic_event_observations WHERE import_batch_id = ?').get(imported.importBatchId);
      const normalized = normalizeAmazonGmailCandidate(preview, {
        sourceId: row.source_account_id, evidenceId: evidence.source_artifact_id,
        contentSha256: row.content_sha256, capturedAt: NOW,
      });
      if (normalized.orders.length === 1) {
        normalizedOrder = { normalized, evidenceId: evidence.source_artifact_id, sourceAccountId: row.source_account_id };
        orderBatch = imported;
      }
    }
    assert.ok(normalizedOrder, 'the order-confirmation message produces one candidate purchase');
    const review = await purchaseRepository.createImportReview(owner, {
      importBatchId: orderBatch.importBatchId,
      sourceArtifactId: normalizedOrder.evidenceId,
      normalizedObservations: normalizedOrder.normalized.normalizedObservations,
      orders: normalizedOrder.normalized.orders,
      now: NOW,
    });
    service.setAmazonAccountMapping(owner, connection.result.connectorId, {
      confirmed: true, accountLabel: 'Home Amazon', now: NOW,
    });
    await service.pollOneConnectedAccount({ now: NOW, maxMessages: 10 });

    const [pendingOrder] = await purchaseRepository.listOrders(owner, review.reviewRef);
    await purchaseRepository.confirmOrder(owner, {
      orderRef: pendingOrder.orderRef, expectedVersion: pendingOrder.version,
      clientActionId: 'synthetic-mailbox-refund-order-confirmation-01', now: NOW,
    });
    const [order] = await purchaseRepository.listOrders(owner, review.reviewRef);
    const [item] = await purchaseRepository.listItems(owner, order.orderRef);
    await purchaseRepository.decideItem(owner, {
      itemRef: item.itemRef, expectedVersion: item.version,
      clientActionId: 'synthetic-mailbox-refund-item-decision-01', state: 'return', now: NOW,
    });
    const [intent] = purchaseRepository.returnIntents(owner, item.itemRef);
    const returnCase = await purchaseRepository.createReturnCase(owner, {
      intentRef: intent.intentRef, expectedItemVersion: item.version + 1,
      clientActionId: 'synthetic-mailbox-refund-return-case-01', merchantReturnId: 'SYN-RMA-REFUND-001',
      methods: [{ methodId: 'owner-mail', name: 'Owner-reported mail', kind: 'mail', feeMinor: null,
        feeCurrency: 'USD', packageRequired: true, labelRequired: true }],
      now: NOW,
    });
    const expectation = await purchaseRepository.createRefundExpectation(owner, {
      caseRef: returnCase.caseRef, clientActionId: 'synthetic-mailbox-refund-expectation-01',
      tenderKind: 'cash_card', currency: 'USD', expectedGrossMinor: 1234,
      confirmedDeductionMinor: 0, merchantReturnId: 'SYN-RMA-REFUND-001', now: NOW,
    });

    const workspace = await purchaseRepository.refundWorkspace(owner);
    const [signal] = workspace.mailboxRefundSignals;
    assert.equal(workspace.mailboxRefundSignals.length, 1);
    assert.deepEqual({
      expectationRef: signal.expectationRef,
      orderReference: signal.orderReference,
      refundAmountMinor: signal.refundAmountMinor,
      currency: signal.currency,
      eventDate: signal.eventDate,
      sourceTrust: signal.sourceTrust,
      canonicalEffects: signal.canonicalEffects,
      canPrefill: signal.canPrefill,
    }, {
      expectationRef: expectation.expectationRef,
      orderReference: '111-2222222-3333333',
      refundAmountMinor: 1234,
      currency: 'USD',
      eventDate: '2026-11-28',
      sourceTrust: 'unverified',
      canonicalEffects: false,
      canPrefill: true,
    });
    assert.equal(db.prepare('SELECT correlation_state FROM gmail_automatic_event_observations WHERE import_batch_id != ?')
      .get(orderBatch.importBatchId).correlation_state, 'matched_unverified');
    assert.equal(workspace.reconciliation.expectations[0].postedNetMinor, 0,
      'a refund email remains a claim and does not reconcile posted funds');
    assert.equal(JSON.stringify(workspace).includes('synthetic-owner@example.test'), false,
      'mailbox identity stays private and absent from the refund workspace projection');
    const memberWorkspace = await purchaseRepository.refundWorkspace(principal('user_member_001'));
    assert.deepEqual(memberWorkspace.mailboxRefundSignals, [], 'another family account cannot see this private refund source');
    service.revokeAmazonAccountMapping(owner, connection.result.connectorId, { confirmed: true, now: NOW });
    const detachedWorkspace = await purchaseRepository.refundWorkspace(owner);
    assert.deepEqual(detachedWorkspace.mailboxRefundSignals, [], 'revoking the owner mapping removes mailbox hints from the workflow');
  } finally {
    closeCrypto();
    close();
    removeTempDirectory(root);
  }
});
