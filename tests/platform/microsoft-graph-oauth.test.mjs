import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createKeyResolver, createPayloadCryptor, destroyKeyResolver,
} from '../../packages/platform/crypto/index.mjs';
import {
  createMicrosoftGraphOAuthService, MICROSOFT_GRAPH_DISCLOSURE_VERSION,
} from '../../packages/platform/connectors/microsoft-graph-oauth.mjs';
import { createHousehold } from '../../packages/platform/household/index.mjs';
import { resolvePrincipal, NotFoundError } from '../../packages/platform/authz/index.mjs';
import { createEncryptedArtifactStore } from '../../packages/platform/artifacts/index.mjs';
import { createPurchaseRepository } from '../../packages/modules/purchases/repository.mjs';
import { openDatabase } from '../../packages/platform/db/index.mjs';
import { acceptInvite, issueInvite } from '../../packages/platform/household/index.mjs';
import { listActions } from '../../packages/platform/actions/index.mjs';
import { runJobOnce } from '../../packages/platform/jobs/index.mjs';
import { createSourceWorkerHandlers } from '../../packages/platform/sources/worker.mjs';
import { MicrosoftGraphMailError } from '../../packages/platform/connectors/microsoft-graph-readonly.mjs';

const NOW = '2026-11-26T12:00:00.000Z';
const CONFIG = Object.freeze({
  clientId: '11111111-2222-3333-4444-555555555555',
  clientSecret: 'synthetic-microsoft-oauth-secret-do-not-persist',
  redirectUri: 'https://family.example.test/api/connectors/microsoft-graph/callback',
});
const ACCESS = 'synthetic-microsoft-access-token-value-123456789';
const REFRESH = 'synthetic-microsoft-refresh-token-value-123456789';
const MESSAGE_ID = 'AAMkSyntheticOutlookMessage0001';
const DELTA_URL = 'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?%24deltatoken=synthetic-cursor-token';
const SAFE_EML = Buffer.from([
  'From: order-update@amazon.com',
  'Subject: Amazon.com order confirmation',
  'Message-ID: <synthetic-outlook-order-01@example.invalid>',
  'Date: Thu, 26 Nov 2026 12:00:00 +0000',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Amazon.com order confirmation',
  'Order # 111-2222222-3333333',
  'Order Date: 11/26/2026',
  'Order Total: USD 12.34',
  'Item: Synthetic headphones',
  'Quantity: 2',
  'Line total: USD 10.00',
  'Item: Synthetic charging cable',
  'Quantity: 1',
  'Line total: USD 2.34',
].join('\r\n'));
const SAFE_EVENT_EML = Buffer.from([
  'From: order-update@amazon.com',
  'Subject: Amazon.com refund issued',
  'Message-ID: <synthetic-outlook-event-01@example.invalid>',
  'Date: Thu, 26 Nov 2026 12:00:00 +0000',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Amazon.com refund issued on: 2026-11-28',
  'Refund amount: USD 12.34',
  'Order # 111-2222222-3333333',
].join('\r\n'));
const SAFE_RECEIPT_EML = Buffer.from([
  'From: returns@ups.com',
  'Subject: UPS return drop-off receipt',
  'Message-ID: <synthetic-outlook-receipt-01@example.invalid>',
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

function fixture() {
  const db = openDatabase(':memory:');
  const household = createHousehold(db, { ownerUserId: 'user_owner_001', displayName: 'Synthetic Home', now: NOW });
  const invited = (userId, role = 'member') => {
    const expiresAt = new Date(Date.parse(NOW) + 86_400_000).toISOString();
    const invitation = issueInvite(db, resolvePrincipal(db, { userId: 'user_owner_001', householdId: household.householdId }), {
      intendedUserId: userId, role, expiresAt, now: NOW,
    });
    acceptInvite(db, { token: invitation.token, userId, now: NOW });
  };
  invited('user_member_001');
  invited('user_readonly_001', 'read_only');
  const principal = (userId = 'user_owner_001') => resolvePrincipal(db, { userId, householdId: household.householdId });
  return { db, household, principal, close: () => db.close() };
}

function testCryptor() {
  const key = Buffer.alloc(32, 0x5c);
  const resolver = createKeyResolver({ activeKeyId: 'synthetic-outlook-key-v1', keys: { 'synthetic-outlook-key-v1': key } });
  key.fill(0);
  return {
    cryptor: createPayloadCryptor({ activeKeyId: resolver.activeKeyId, resolveKey: resolver.resolveKey }),
    close: () => destroyKeyResolver(resolver),
  };
}

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
}

function graphStub({ mailboxAddress = 'owner@example.test', messages = null, rawBytes = SAFE_EML, rawById = {}, deltaError = null } = {}) {
  const calls = { delta: 0, raw: 0, returnedBuffers: [] };
  return {
    calls,
    client: {
      async getProfile() { return { accountId: 'synthetic-ms-account-001', mailboxAddress }; },
      async listInboxDelta() {
        calls.delta += 1;
        if (typeof deltaError === 'function') await deltaError();
        else if (deltaError) throw deltaError;
        return {
          messages: messages ?? [{
            id: MESSAGE_ID,
            senderAddress: 'order-update@amazon.com',
            subject: 'Private mailbox subject',
            receivedDateTime: NOW,
            removed: false,
          }],
          nextPageUrl: null,
          deltaUrl: DELTA_URL,
          coverage: 'unknown',
        };
      },
      async getRawMessage(accessToken, messageId) {
        calls.raw += 1;
        assert.equal(accessToken, ACCESS);
        const bytes = Buffer.from(rawById[messageId] ?? rawBytes);
        calls.returnedBuffers.push(bytes);
        return { id: messageId, bytes, sizeBytes: bytes.byteLength, messageTrust: 'unverified', coverage: 'unknown' };
      },
    },
  };
}

function serviceFor(db, cryptor, options = {}) {
  const graph = options.graph ?? graphStub(options.graphOptions);
  const fetchImpl = options.fetchImpl ?? (async (input, init = {}) => {
    const url = new URL(input);
    assert.equal(url.origin, 'https://login.microsoftonline.com');
    assert.equal(url.pathname, '/common/oauth2/v2.0/token');
    assert.equal(init.method, 'POST');
    const form = new URLSearchParams(init.body);
    if (form.get('grant_type') === 'authorization_code') {
      assert.ok(form.get('code_verifier'));
      assert.equal(form.get('scope'), 'openid profile email offline_access User.Read Mail.Read');
      return jsonResponse({
        token_type: 'Bearer',
        access_token: ACCESS,
        refresh_token: REFRESH,
        expires_in: 3600,
        scope: 'Mail.Read User.Read',
      });
    }
    throw new Error('Unexpected synthetic Microsoft token request');
  });
  const service = createMicrosoftGraphOAuthService(db, {
    clientConfig: options.clientConfig === undefined ? CONFIG : options.clientConfig,
    cryptor,
    fetchImpl,
    graphClient: graph.client,
    expectedOrigin: 'https://family.example.test',
    ...(options.artifactStore ? { artifactStore: options.artifactStore } : {}),
    ...(options.purchaseRepository ? { purchaseRepository: options.purchaseRepository } : {}),
    ...(options.scanArtifact ? { scanArtifact: options.scanArtifact } : {}),
    ...(options.parseMessage ? { parseMessage: options.parseMessage } : {}),
  });
  return { service, graph };
}

async function connect(service, principal, options = {}) {
  const started = service.startConnect(principal, {
    confirmed: true,
    disclosureVersion: MICROSOFT_GRAPH_DISCLOSURE_VERSION,
    senderRules: options.senderRules ?? ['amazon.com'],
    automaticPurchaseReviews: options.automaticPurchaseReviews ?? false,
    automaticEventObservations: options.automaticEventObservations ?? false,
    now: options.now ?? NOW,
  });
  const authorizationUrl = new URL(started.authorizationUrl);
  const state = authorizationUrl.searchParams.get('state');
  const result = await service.handleCallback(principal, {
    state,
    stateCookieValue: started.csrfCookieValue,
    code: 'synthetic-microsoft-authorization-code-001',
    now: options.now ?? NOW,
  });
  return { started, result };
}

function privateDirectory() {
  const path = mkdtempSync(join(realpathSync(tmpdir()), 'family-os-outlook-'));
  chmodSync(path, 0o700);
  return path;
}

test('T-PL093-OUTLOOK-01 PL093: owner consent and PKCE gate a least-privilege Microsoft mailbox connection', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = testCryptor();
  try {
    const owner = principal();
    const { service } = serviceFor(db, cryptor, { graphOptions: { mailboxAddress: null } });
    const readonly = principal('user_readonly_001');
    assert.throws(() => service.startConnect(readonly, {
      confirmed: true, disclosureVersion: MICROSOFT_GRAPH_DISCLOSURE_VERSION,
      senderRules: ['amazon.com'], now: NOW,
    }), NotFoundError);
    assert.throws(() => service.startConnect(owner, {
      confirmed: true, disclosureVersion: 'obsolete', senderRules: ['amazon.com'], now: NOW,
    }), { code: 'outlook_disclosure_required' });
    assert.throws(() => service.startConnect(owner, {
      confirmed: true, disclosureVersion: MICROSOFT_GRAPH_DISCLOSURE_VERSION,
      senderRules: ['amazon..com'], now: NOW,
    }), { name: 'TypeError' });
    const { started, result } = await connect(service, owner);
    const auth = new URL(started.authorizationUrl);
    assert.equal(auth.origin, 'https://login.microsoftonline.com');
    assert.equal(auth.searchParams.get('scope'), 'openid profile email offline_access User.Read Mail.Read');
    assert.ok(auth.searchParams.get('code_challenge'));
    assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
    assert.deepEqual(started.requestedScopes, ['Mail.Read', 'User.Read']);
    assert.equal(result.status, 'connected');
    const status = service.getStatus(owner, result.connectorId);
    assert.equal(status.coverage, 'unknown');
    assert.equal(status.senderRuleCount, 1);
    assert.equal(JSON.stringify(status).includes('owner@example.test'), false);
    assert.equal(JSON.stringify(status).includes(ACCESS), false);
    assert.equal(JSON.stringify(status).includes('synthetic-ms-account-001'), false);
    const stored = db.prepare('SELECT encrypted_token_bundle_json FROM outlook_connector_credentials WHERE connector_id = ?').get(result.connectorId);
    assert.ok(stored.encrypted_token_bundle_json);
    assert.equal(stored.encrypted_token_bundle_json.includes(ACCESS), false);
    assert.equal(stored.encrypted_token_bundle_json.includes(REFRESH), false);
    assert.equal(db.prepare('SELECT encrypted_request_json FROM outlook_oauth_states WHERE connector_id = ?').get(result.connectorId).encrypted_request_json, null);
  } finally {
    closeCrypto();
    close();
  }
});

test('T-PL038-OUTLOOK-AUTO-01 PR002, PR022: Inbox delta automatically creates one encrypted unverified purchase review', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = testCryptor();
  const directory = privateDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(directory, 'artifacts'), cryptor });
  const purchaseRepository = createPurchaseRepository(db, cryptor);
  const graph = graphStub();
  let scanCount = 0;
  const { service } = serviceFor(db, cryptor, {
    graph,
    artifactStore,
    purchaseRepository,
    scanArtifact: async (bytes) => {
      scanCount += 1;
      assert.deepEqual(bytes, SAFE_EML);
      return { engineId: 'synthetic-av', engineVersion: '1', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' };
    },
  });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, { automaticPurchaseReviews: true });
    const first = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(first.state, 'completed');
    assert.equal(first.processed, 1);
    assert.equal(first.coverage, 'unknown');
    assert.equal(scanCount, 1);
    assert.equal(graph.calls.raw, 1);
    assert.ok(graph.calls.returnedBuffers[0].every((byte) => byte === 0), 'raw MIME is zeroed after parsing/retention');
    const row = db.prepare('SELECT import_batch_id FROM outlook_message_imports WHERE source_account_id = ?').get(result.sourceAccountId);
    assert.ok(row);
    const automatic = db.prepare('SELECT * FROM outlook_automatic_purchase_reviews WHERE import_batch_id = ?').get(row.import_batch_id);
    assert.equal(automatic.state, 'created_pending_review');
    assert.ok(automatic.review_ref);
    const review = await purchaseRepository.getImportReview(owner, automatic.review_ref);
    assert.equal(review.reviewState, 'pending_review');
    assert.equal(review.observations.coverage.status, 'unknown');
    const [order] = await purchaseRepository.listOrders(owner, automatic.review_ref);
    assert.equal(order.reviewState, 'pending_review');
    assert.equal(order.observation.orderTotalMinor.status, 'unverified');
    assert.equal(order.observation.orderTotalMinor.value, 1234);
    assert.equal(order.observation.currency.value, 'USD');
    const second = await service.pollOneConnectedAccount({ now: '2026-11-26T12:01:00.000Z', maxMessages: 5 });
    assert.equal(second.duplicates, 1);
    assert.equal(graph.calls.raw, 1, 'a replayed delta message does not fetch MIME twice');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM outlook_message_imports WHERE source_account_id = ?').get(result.sourceAccountId).count, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_import_reviews WHERE import_batch_id = ?').get(row.import_batch_id).count, 1);
  } finally {
    closeCrypto();
    close();
    try { chmodSync(directory, 0o700); } catch {}
    rmSync(directory, { recursive: true, force: true });
  }
});

test('T-PL-OUTLOOK-EVENT-01: lifecycle capture stays off unless its separate consent is enabled', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = testCryptor();
  const graph = graphStub({ rawBytes: SAFE_EVENT_EML });
  try {
    const owner = principal();
    const { service } = serviceFor(db, cryptor, { graph });
    const { result } = await connect(service, owner);
    const imported = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(imported.processed, 1);
    const batch = db.prepare('SELECT import_batch_id FROM outlook_message_imports WHERE source_account_id = ?').get(result.sourceAccountId);
    assert.ok(batch);
    assert.equal(service.getStatus(owner, result.connectorId).automaticEventObservations, false);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM outlook_automatic_event_observations WHERE import_batch_id = ?').get(batch.import_batch_id).count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM source_artifacts WHERE import_batch_id = ?').get(batch.import_batch_id).count, 0);
    assert.equal(service.listImportResults(owner).imports[0].automaticEventObservationState, null);
  } finally { closeCrypto(); close(); }
});

test('T-PL-OUTLOOK-EVENT-02: clean lifecycle evidence is captured once, remains unverified, and owner mapping is scoped', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = testCryptor();
  const directory = privateDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(directory, 'artifacts'), cryptor });
  const graph = graphStub({ rawBytes: SAFE_EVENT_EML });
  let scanCount = 0;
  const repository = createPurchaseRepository(db, cryptor);
  const { service } = serviceFor(db, cryptor, {
    graph, artifactStore, purchaseRepository: repository,
    scanArtifact: async (bytes) => {
      scanCount += 1;
      assert.deepEqual(bytes, SAFE_EVENT_EML);
      return { engineId: 'synthetic-av', engineVersion: '1', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' };
    },
  });
  try {
    const owner = principal();
    const member = principal('user_member_001');
    const { result } = await connect(service, owner, { automaticEventObservations: true });
    assert.equal(service.getStatus(owner, result.connectorId).automaticPurchaseReviews, false, 'event consent is independent of purchase-review consent');
    assert.equal(service.getStatus(owner, result.connectorId).automaticEventObservations, true);
    assert.throws(() => service.setAmazonAccountMapping(member, result.connectorId, { confirmed: true, accountLabel: 'Household', now: NOW }), NotFoundError);
    const mapping = service.setAmazonAccountMapping(owner, result.connectorId, { confirmed: true, accountLabel: 'Household Amazon', now: NOW });
    assert.ok(mapping.mappingRef);
    const polled = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(polled.processed, 1);
    const imported = db.prepare('SELECT import_batch_id FROM outlook_message_imports WHERE source_account_id = ?').get(result.sourceAccountId);
    const event = db.prepare('SELECT * FROM outlook_automatic_event_observations WHERE import_batch_id = ?').get(imported.import_batch_id);
    assert.equal(event.state, 'captured_unverified');
    assert.equal(event.candidate_kind, 'amazon_message_event_candidate');
    assert.equal(event.correlation_state, 'unmatched', 'the exact order reference has no order evidence in this source yet');
    assert.equal(event.source_trust, 'unverified');
    assert.equal(event.coverage_status, 'unknown');
    assert.equal(event.canonical_effects, 0);
    assert.ok(event.source_artifact_id);
    const scan = db.prepare('SELECT malware_scan_status, retention_state FROM source_artifacts WHERE artifact_id = ?').get(event.source_artifact_id);
    assert.equal(scan.malware_scan_status, 'clean');
    assert.ok(['active', 'retained'].includes(scan.retention_state));
    assert.equal(service.listImportResults(owner).imports[0].automaticEventObservationState, 'captured_unverified');
    assert.throws(() => service.readImportPreview(member, imported.import_batch_id), NotFoundError);
    await assert.rejects(repository.matchMicrosoftGraphEventToOrder(member, { sourceAccountId: result.sourceAccountId, orderReference: '111-2222222-3333333' }), NotFoundError);
    const second = await service.pollOneConnectedAccount({ now: '2026-11-26T12:01:00.000Z', maxMessages: 5 });
    assert.equal(second.duplicates, 1);
    assert.equal(graph.calls.raw, 1);
    assert.equal(scanCount, 1, 'replayed delta does not scan or persist duplicate source evidence');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM outlook_automatic_event_observations WHERE import_batch_id = ?').get(imported.import_batch_id).count, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM source_artifacts WHERE import_batch_id = ?').get(imported.import_batch_id).count, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_orders').get().count, 0, 'event capture does not create a purchase order');
    const otherHousehold = createHousehold(db, { ownerUserId: 'user_other_household_001', displayName: 'Other Home', now: NOW });
    assert.deepEqual(service.listImportResults({ userId: 'user_other_household_001', householdId: otherHousehold.householdId }).imports, []);
  } finally {
    closeCrypto(); close();
    try { chmodSync(directory, 0o700); } catch {}
    rmSync(directory, { recursive: true, force: true });
  }
});

test('T-PL-OUTLOOK-EVENT-03: same-source receipt correlation stays state-neutral and mismatch creates one review action', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = testCryptor();
  const directory = privateDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(directory, 'artifacts'), cryptor });
  const orderMessageId = 'AAMkSyntheticOutlookOrderForReceipt001';
  const receiptMessageId = 'AAMkSyntheticOutlookReceiptForOrder001';
  const graph = graphStub({
    messages: [
      { id: orderMessageId, senderAddress: 'order-update@amazon.com', receivedDateTime: NOW, removed: false },
      { id: receiptMessageId, senderAddress: 'returns@ups.com', receivedDateTime: NOW, removed: false },
    ],
    rawById: { [orderMessageId]: SAFE_EML, [receiptMessageId]: SAFE_RECEIPT_EML },
  });
  const repository = createPurchaseRepository(db, cryptor);
  const { service } = serviceFor(db, cryptor, {
    graph, artifactStore, purchaseRepository: repository,
    scanArtifact: async () => ({ engineId: 'synthetic-av', engineVersion: '1', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' }),
  });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, {
      automaticPurchaseReviews: true,
      automaticEventObservations: true,
      senderRules: ['amazon.com', 'ups.com'],
    });
    service.setAmazonAccountMapping(owner, result.connectorId, { confirmed: true, accountLabel: 'Amazon household', now: NOW });
    const first = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(first.processed, 2);
    const receiptRow = db.prepare(`SELECT e.*, m.import_batch_id FROM outlook_automatic_event_observations e
      JOIN outlook_message_imports m ON m.import_batch_id = e.import_batch_id WHERE m.source_message_id = ?`).get(receiptMessageId);
    assert.equal(receiptRow.state, 'captured_unverified');
    assert.equal(receiptRow.correlation_state, 'matched_unverified');
    assert.ok(receiptRow.matched_order_ref);
    assert.equal(receiptRow.return_package_correlation_state, 'no_package');
    assert.equal(receiptRow.matched_return_package_ref, null);
    assert.equal(receiptRow.source_trust, 'unverified');
    assert.equal(receiptRow.canonical_effects, 0);
    const preview = service.readImportPreview(owner, receiptRow.import_batch_id).preview;
    assert.equal(preview.observations[0].returnReceiptCandidate.orderReference.value, '111-2222222-3333333');
    assert.equal(preview.observations[0].returnReceiptCandidate.canonicalEffects.value, false);
    const order = db.prepare('SELECT review_state, review_ref FROM purchase_orders WHERE order_ref = ?').get(receiptRow.matched_order_ref);
    assert.equal(order.review_state, 'pending_review', 'email evidence does not confirm or advance a purchase');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_return_packages').get().count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM actions WHERE kind LIKE \'purchases.outlook%\'').get().count, 0);
    await assert.rejects(repository.matchMicrosoftGraphReceiptToReturnPackage(principal('user_member_001'), { importBatchId: receiptRow.import_batch_id, now: NOW }), NotFoundError);

    const [pendingOrder] = await repository.listOrders(owner, order.review_ref);
    const confirmed = repository.confirmOrder(owner, {
      orderRef: pendingOrder.orderRef, expectedVersion: pendingOrder.version,
      clientActionId: 'outlook-receipt-order-confirm-01', now: '2026-11-26T12:01:00.000Z',
    });
    assert.equal(confirmed.reviewState, 'confirmed');
    const [item] = await repository.listItems(owner, pendingOrder.orderRef);
    await repository.decideItem(owner, {
      itemRef: item.itemRef, expectedVersion: item.version, clientActionId: 'outlook-receipt-return-01',
      state: 'return', now: '2026-11-26T12:01:01.000Z',
    });
    const [intent] = repository.returnIntents(owner, item.itemRef);
    const reported = await repository.createReturnCase(owner, {
      intentRef: intent.intentRef, expectedItemVersion: item.version + 1,
      clientActionId: 'outlook-receipt-case-01',
      methods: [{ methodId: 'outlook-owner-ups', name: 'Owner reported UPS', kind: 'drop_off', network: 'UPS', packageRequired: true, labelRequired: false }],
      now: '2026-11-26T12:01:02.000Z',
    });
    const selected = await repository.selectReturnMethod(owner, {
      caseRef: reported.caseRef, expectedVersion: reported.version, clientActionId: 'outlook-receipt-method-01',
      methodId: 'outlook-owner-ups', now: '2026-11-26T12:01:03.000Z',
    });
    const pkg = await repository.createReturnPackage(owner, {
      caseRef: reported.caseRef, expectedVersion: selected.version, clientActionId: 'outlook-receipt-package-01',
      methodId: 'outlook-owner-ups', trackingNumber: '1Z000AA10123456784', now: '2026-11-26T12:01:04.000Z',
    });
    assert.ok(pkg.packageRef);
    await service.pollOneConnectedAccount({ now: '2026-11-26T12:01:05.000Z', maxMessages: 5 });
    const mismatch = db.prepare(`SELECT return_package_correlation_state, matched_return_package_ref
      FROM outlook_automatic_event_observations WHERE import_batch_id = ?`).get(receiptRow.import_batch_id);
    assert.deepEqual(mismatch, { return_package_correlation_state: 'tracking_mismatch', matched_return_package_ref: null },
      'mismatch is retained without violating Outlook’s verified-unique package-reference constraint');
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM actions WHERE kind = 'purchases.outlook_receipt_review' AND subject_ref = ? AND state = 'open'")
      .get(pkg.packageRef).count, 1);
    assert.equal(db.prepare('SELECT state FROM purchase_return_packages WHERE package_ref = ?').get(pkg.packageRef).state, 'unprepared');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_return_package_events WHERE package_ref = ?').get(pkg.packageRef).count, 0);
    await service.pollOneConnectedAccount({ now: '2026-11-26T12:01:06.000Z', maxMessages: 5 });
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM actions WHERE kind = 'purchases.outlook_receipt_review' AND subject_ref = ?")
      .get(pkg.packageRef).count, 1, 'replayed mismatch does not duplicate the owner review task');

    const revoked = service.revoke(owner, result.connectorId, { confirmed: true, now: '2026-11-26T12:02:00.000Z' });
    assert.equal(revoked.localAccessStopped, true);
    const detached = db.prepare(`SELECT state, detail_code, source_artifact_id, correlation_state, matched_order_ref,
      return_package_correlation_state, matched_return_package_ref FROM outlook_automatic_event_observations WHERE import_batch_id = ?`)
      .get(receiptRow.import_batch_id);
    assert.equal(detached.state, 'paused');
    assert.equal(detached.detail_code, 'owner_connector_revoked');
    assert.equal(detached.source_artifact_id, null);
    assert.equal(detached.matched_order_ref, null);
    assert.equal(detached.matched_return_package_ref, null);
    assert.equal((await service.pollOneConnectedAccount({ now: '2026-11-26T12:03:00.000Z' })).state, 'idle');
  } finally {
    closeCrypto(); close();
    try { chmodSync(directory, 0o700); } catch {}
    rmSync(directory, { recursive: true, force: true });
  }
});

test('T-PL-OUTLOOK-EVENT-04: scanner failure blocks lifecycle evidence retention', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = testCryptor();
  const directory = privateDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(directory, 'artifacts'), cryptor });
  const graph = graphStub({ rawBytes: SAFE_EVENT_EML });
  const { service } = serviceFor(db, cryptor, {
    graph, artifactStore, purchaseRepository: createPurchaseRepository(db, cryptor),
    scanArtifact: async () => ({ engineId: 'synthetic-av', engineVersion: '1', signatureVersion: 'synthetic-1', verdict: 'failed', detailCode: 'scanner_unavailable' }),
  });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, { automaticEventObservations: true });
    await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    const batch = db.prepare('SELECT import_batch_id FROM outlook_message_imports WHERE source_account_id = ?').get(result.sourceAccountId);
    const blocked = db.prepare('SELECT * FROM outlook_automatic_event_observations WHERE import_batch_id = ?').get(batch.import_batch_id);
    assert.equal(blocked.state, 'blocked');
    assert.equal(blocked.detail_code, 'scanner_unavailable');
    assert.equal(blocked.source_artifact_id, null);
    assert.equal(blocked.canonical_effects, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM source_artifacts WHERE import_batch_id = ? AND malware_scan_status = 'clean'").get(batch.import_batch_id).count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_orders').get().count, 0);
    assert.ok(graph.calls.returnedBuffers[0].every((byte) => byte === 0));
  } finally {
    closeCrypto(); close();
    try { chmodSync(directory, 0o700); } catch {}
    rmSync(directory, { recursive: true, force: true });
  }
});

test('T-PL-OUTLOOK-EVENT-05: ambiguous order and return matches remain diagnostic and canonical-effect free', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = testCryptor();
  const directory = privateDirectory();
  const artifactStore = createEncryptedArtifactStore(db, { directory: join(directory, 'artifacts'), cryptor });
  const graph = graphStub({ rawBytes: SAFE_EVENT_EML });
  const repository = {
    matchMicrosoftGraphEventToOrder: async () => ({ state: 'ambiguous', matchedOrderRef: null }),
    matchMicrosoftGraphReceiptToReturnPackage: async () => ({ state: 'ambiguous', packageRef: null }),
  };
  const { service } = serviceFor(db, cryptor, {
    graph, artifactStore, purchaseRepository: repository,
    scanArtifact: async () => ({ engineId: 'synthetic-av', engineVersion: '1', signatureVersion: 'synthetic-1', verdict: 'clean', detailCode: 'no_detection' }),
  });
  try {
    const owner = principal();
    const { result } = await connect(service, owner, { automaticEventObservations: true });
    await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    const batch = db.prepare('SELECT import_batch_id FROM outlook_message_imports WHERE source_account_id = ?').get(result.sourceAccountId);
    const event = db.prepare('SELECT * FROM outlook_automatic_event_observations WHERE import_batch_id = ?').get(batch.import_batch_id);
    assert.equal(event.state, 'captured_unverified');
    assert.equal(event.correlation_state, 'ambiguous');
    assert.equal(event.matched_order_ref, null);
    assert.equal(event.canonical_effects, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_orders').get().count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM purchase_return_packages').get().count, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM actions WHERE kind LIKE 'purchases.%receipt_review'").get().count, 0);
  } finally {
    closeCrypto(); close();
    try { chmodSync(directory, 0o700); } catch {}
    rmSync(directory, { recursive: true, force: true });
  }
});

test('T-PL093-OUTLOOK-04: a denied or failed OAuth attempt is cleaned up so the owner can retry', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = testCryptor();
  try {
    const owner = principal();
    const { service } = serviceFor(db, cryptor);
    const started = service.startConnect(owner, {
      confirmed: true, disclosureVersion: MICROSOFT_GRAPH_DISCLOSURE_VERSION,
      senderRules: ['amazon.com'], now: NOW,
    });
    const state = new URL(started.authorizationUrl).searchParams.get('state');
    const result = await service.handleCallback(owner, {
      state, stateCookieValue: started.csrfCookieValue, error: 'access_denied', now: NOW,
    });
    assert.equal(result.status, 'not_connected');
    assert.equal(service.getStatus(owner, result.connectorId).status, 'revoked');
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM consents WHERE resource_ref = ? AND consent_type = 'source_connector' AND revoked_at IS NULL")
      .get(result.connectorId).count, 0);
    const retry = service.startConnect(owner, {
      confirmed: true, disclosureVersion: MICROSOFT_GRAPH_DISCLOSURE_VERSION,
      senderRules: ['amazon.com'], now: '2026-11-26T12:01:00.000Z',
    });
    assert.ok(retry.connectorId);
    assert.notEqual(retry.connectorId, result.connectorId);
    const canceled = service.revoke(owner, retry.connectorId, { confirmed: true, now: '2026-11-26T12:02:00.000Z' });
    assert.equal(canceled.providerConsentRemoval, 'not_granted');
    assert.equal(service.getStatus(owner, retry.connectorId).status, 'revoked');
  } finally { closeCrypto(); close(); }
});

test('T-PL093-OUTLOOK-05: sender suffix lookalikes never cause message MIME retrieval', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = testCryptor();
  const graph = graphStub({ messages: [{
    id: 'AAMkLookalikeMessage0001', senderAddress: 'orders@amazon.com.evil.test',
    subject: 'Synthetic lookalike', receivedDateTime: NOW, removed: false,
  }] });
  try {
    const { service } = serviceFor(db, cryptor, { graph });
    await connect(service, principal());
    const result = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(result.state, 'completed');
    assert.equal(result.filtered, 1);
    assert.equal(result.processed, 0);
    assert.equal(graph.calls.raw, 0);
    assert.equal(service.listImportResults(principal()).imports.length, 0);
  } finally { closeCrypto(); close(); }
});

test('T-PL093-OUTLOOK-02 S011: member mailbox records remain private and local revoke stops the worker', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = testCryptor();
  try {
    const { service } = serviceFor(db, cryptor);
    const owner = principal();
    const member = principal('user_member_001');
    const ownerConnect = await connect(service, owner);
    const imported = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(imported.processed, 1);
    assert.throws(() => service.getStatus(member, ownerConnect.result.connectorId), NotFoundError);
    assert.equal(service.listImportResults(owner).imports.length, 1);
    assert.deepEqual(service.listImportResults(member).imports, [], 'a household member cannot list the owner mailbox imports');
    const revoke = service.revoke(owner, ownerConnect.result.connectorId, { confirmed: true, now: '2026-11-26T12:01:00.000Z' });
    assert.equal(revoke.localAccessStopped, true);
    assert.equal(revoke.providerConsentRemoval, 'account_holder_action_required');
    assert.equal(service.getStatus(owner, ownerConnect.result.connectorId).status, 'revoked');
    const polled = await service.pollOneConnectedAccount({ now: '2026-11-26T12:02:00.000Z' });
    assert.equal(polled.state, 'idle');
  } finally {
    closeCrypto();
    close();
  }
});

test('T-PL093-OUTLOOK-03: local disconnect clears encrypted tokens and revokes connector consent', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = testCryptor();
  try {
    const { service } = serviceFor(db, cryptor);
    const owner = principal();
    const { result } = await connect(service, owner);
    const revoked = service.revoke(owner, result.connectorId, { confirmed: true, now: NOW });
    const stored = db.prepare('SELECT status, encrypted_token_bundle_json, poll_lease_id FROM outlook_connector_credentials WHERE connector_id = ?')
      .get(result.connectorId);
    assert.equal(stored.status, 'revoked');
    assert.equal(stored.encrypted_token_bundle_json, null);
    assert.equal(stored.poll_lease_id, null);
    assert.equal(revoked.providerConsentRemoval, 'account_holder_action_required');
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM consents WHERE resource_ref = ? AND revoked_at IS NULL")
      .get(result.connectorId).count, 0);
    assert.equal((await service.pollOneConnectedAccount({ now: '2026-11-26T12:01:00.000Z' })).state, 'idle');
  } finally {
    closeCrypto();
    close();
  }
});

test('T-PL093-OUTLOOK-07: provider poll failures create one persistent owner-only source review', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = testCryptor();
  const graph = graphStub({ deltaError: new MicrosoftGraphMailError('provider_temporarily_unavailable', { status: 503 }) });
  try {
    const owner = principal();
    const member = principal('user_member_001');
    const { service } = serviceFor(db, cryptor, { graph });
    const { result } = await connect(service, owner);
    const poll = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(poll.state, 'degraded');
    assert.equal(db.prepare('SELECT status FROM source_connectors WHERE connector_id = ?').get(result.connectorId).status, 'degraded');
    const job = db.prepare(`SELECT job_id, payload_json FROM jobs WHERE job_type = 'platform.source_health_review' AND state = 'queued'`).get();
    assert.ok(job);
    assert.deepEqual(JSON.parse(job.payload_json), {
      source_connector_ref: result.connectorId,
      observed_state: 'degraded',
    });
    assert.equal(runJobOnce(db, 'outlook-source-health-01', createSourceWorkerHandlers(), {
      now: NOW, clock: () => NOW,
    }).completed, true);
    assert.equal(listActions(db, owner).length, 1);
    assert.equal(listActions(db, member).length, 0, 'the source review is assigned only to its mailbox owner');
  } finally {
    closeCrypto();
    close();
  }
});

test('T-PL093-OUTLOOK-08: a provider error arriving after owner revoke cannot restore a degraded connector', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = testCryptor();
  const owner = principal();
  let service;
  let connectorId;
  const graph = graphStub({ deltaError: async () => {
    service.revoke(owner, connectorId, { confirmed: true, now: '2026-11-26T12:01:00.000Z' });
    throw new MicrosoftGraphMailError('provider_temporarily_unavailable', { status: 503 });
  } });
  try {
    service = serviceFor(db, cryptor, { graph }).service;
    const connected = await connect(service, owner);
    connectorId = connected.result.connectorId;
    const poll = await service.pollOneConnectedAccount({ now: NOW, maxMessages: 5 });
    assert.equal(poll.state, 'authorization_changed');
    assert.equal(db.prepare('SELECT status FROM source_connectors WHERE connector_id = ?').get(connectorId).status, 'revoked');
    assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM jobs WHERE job_type = 'platform.source_health_review'`).get().count, 0,
      'a provider error after consent revocation cannot enqueue an owner review');
    assert.equal(listActions(db, owner).length, 0);
  } finally {
    closeCrypto();
    close();
  }
});

test('T-PL093-OUTLOOK-09: transient OAuth token endpoint failures create a persistent source review', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = testCryptor();
  try {
    const owner = principal();
    const member = principal('user_member_001');
    const fetchImpl = async (_input, init) => {
      const form = new URLSearchParams(init.body);
      if (form.get('grant_type') === 'authorization_code') {
        return jsonResponse({
          token_type: 'Bearer', access_token: ACCESS, refresh_token: REFRESH, expires_in: 60,
          scope: 'Mail.Read User.Read',
        });
      }
      if (form.get('grant_type') === 'refresh_token') return jsonResponse({ error: 'temporarily_unavailable' }, 429);
      throw new Error('Unexpected synthetic OAuth grant');
    };
    const { service } = serviceFor(db, cryptor, { fetchImpl });
    const { result } = await connect(service, owner);
    const poll = await service.pollOneConnectedAccount({ now: '2026-11-26T12:02:00.000Z', maxMessages: 5 });
    assert.equal(poll.state, 'degraded');
    assert.equal(db.prepare('SELECT status FROM source_connectors WHERE connector_id = ?').get(result.connectorId).status, 'degraded');
    const job = db.prepare(`SELECT payload_json FROM jobs WHERE job_type = 'platform.source_health_review' AND state = 'queued'`).get();
    assert.ok(job);
    assert.deepEqual(JSON.parse(job.payload_json), { source_connector_ref: result.connectorId, observed_state: 'degraded' });
    assert.equal(runJobOnce(db, 'outlook-oauth-health-01', createSourceWorkerHandlers(), {
      now: '2026-11-26T12:02:00.000Z', clock: () => '2026-11-26T12:02:00.000Z',
    }).completed, true);
    assert.equal(listActions(db, owner).length, 1);
    assert.equal(listActions(db, member).length, 0);
  } finally {
    closeCrypto();
    close();
  }
});

test('T-PL093-OUTLOOK-06: every generic source revocation path revokes the Amazon mapping', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = testCryptor();
  try {
    const owner = principal();
    const paths = ['consent', 'account', 'connector'];
    for (const [index, path] of paths.entries()) {
      const at = new Date(Date.parse(NOW) + index * 60_000).toISOString();
      const graph = { client: {
        async getProfile() { return { accountId: `synthetic-ms-account-${index + 1}`, mailboxAddress: `owner${index + 1}@example.test` }; },
        async listInboxDelta() { return { messages: [], nextPageUrl: null, deltaUrl: null, coverage: 'unknown' }; },
        async getRawMessage() { throw new Error('this revocation fixture has no messages'); },
      } };
      const { service } = serviceFor(db, cryptor, { graph });
      const { result } = await connect(service, owner, { automaticEventObservations: true, now: at });
      const mapping = service.setAmazonAccountMapping(owner, result.connectorId, {
        confirmed: true, accountLabel: `Synthetic household ${index + 1}`, now: at,
      });
      assert.ok(mapping.mappingRef);
      assert.equal(db.prepare('SELECT state FROM outlook_amazon_account_mappings WHERE mapping_ref = ?')
        .get(mapping.mappingRef).state, 'active');

      if (path === 'consent') {
        const consent = db.prepare(`SELECT consent_id FROM consents
          WHERE household_id = ? AND user_id = ? AND resource_ref =
            (SELECT entity_ref FROM source_connectors WHERE connector_id = ?)
            AND consent_type = 'source_connector' AND revoked_at IS NULL`)
          .get(owner.householdId, owner.userId, result.connectorId);
        assert.ok(consent, 'fixture has a current source consent');
        db.prepare('UPDATE consents SET revoked_at = ? WHERE consent_id = ?').run(at, consent.consent_id);
      } else if (path === 'account') {
        db.prepare('UPDATE source_accounts SET enabled = 0, updated_at = ? WHERE source_account_id = ?')
          .run(at, result.sourceAccountId);
      } else {
        db.prepare("UPDATE source_connectors SET status = 'revoked', updated_at = ? WHERE connector_id = ?")
          .run(at, result.connectorId);
      }

      const revoked = db.prepare(`SELECT state, revoked_at FROM outlook_amazon_account_mappings
        WHERE mapping_ref = ?`).get(mapping.mappingRef);
      assert.deepEqual(revoked, { state: 'revoked', revoked_at: at }, `${path} revocation removes the active Amazon mapping`);
    }
  } finally {
    closeCrypto();
    close();
  }
});
