import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { ConflictError, NotFoundError, resolvePrincipal } from '../../packages/platform/authz/index.mjs';
import { createHousehold } from '../../packages/platform/household/index.mjs';
import { bindSessionHousehold } from '../../packages/platform/auth/session.mjs';
import { createArtifactMetadata, createImportBatch } from '../../packages/platform/sources/index.mjs';
import { fixture, NOW } from '../platform/helpers.mjs';
import { createPurchaseRepository, qualifiesForAutomaticAmazonOrderObservation } from '../../packages/modules/purchases/repository.mjs';
import { normalizeAmazonGmailCandidate, normalizeAmazonMicrosoftGraphCandidate, parseEml } from '../../packages/platform/importers/index.mjs';
import { createKeyResolver, createPayloadCryptor, destroyKeyResolver, parseEnvelope } from '../../packages/platform/crypto/index.mjs';
import { listPurchaseRefunds, reportRefundObservationHttp } from '../../apps/web/lib/purchase-refund-http.ts';
import { listPurchaseImportReviewRefs } from '../../packages/modules/purchases/review-queue.mjs';
import { getPurchaseTripWorkspace, savePurchaseTripPlan } from '../../apps/web/lib/purchase-trip-http.ts';
import { listActionInbox } from '../../packages/platform/action-center/index.mjs';
import { transitionAction } from '../../packages/platform/actions/index.mjs';

const OWNER = { userId: 'user_owner_001' };
const SOURCE_HASH = 'a'.repeat(64);
const SECRET_ITEM_NAME = 'Synthetic private travel kettle 7X';
const PRIVATE_REASON = 'Synthetic private household reason';

function markArtifactOwnerDeleted(db, principal, artifactId) {
  db.prepare(`INSERT INTO artifact_retention_events
    (retention_event_id, artifact_id, household_id, owner_id, sequence, from_state, to_state, occurred_at)
    SELECT ?, a.artifact_id, e.household_id, e.owner_id, a.retention_version + 1, a.retention_state, 'owner_deleted', ?
    FROM source_artifacts a JOIN entity_registry e ON e.entity_ref = a.entity_ref
    WHERE a.artifact_id = ? AND e.household_id = ? AND e.owner_id = ?`)
    .run(randomUUID(), NOW, artifactId, principal.householdId, principal.userId);
}

function markArtifactRetained(db, principal, artifactId) {
  db.prepare(`INSERT INTO artifact_retention_events
    (retention_event_id, artifact_id, household_id, owner_id, sequence, from_state, to_state, occurred_at)
    SELECT ?, a.artifact_id, e.household_id, e.owner_id, a.retention_version + 1, a.retention_state, 'retained', ?
    FROM source_artifacts a JOIN entity_registry e ON e.entity_ref = a.entity_ref
    WHERE a.artifact_id = ? AND e.household_id = ? AND e.owner_id = ?`)
    .run(randomUUID(), NOW, artifactId, principal.householdId, principal.userId);
}

function testOnlyPayloadCryptor() {
  const contexts = [];
  let sealCount = 0;
  const cryptor = {
    async sealJson(value, context) {
      contexts.push(structuredClone(context));
      sealCount += 1;
      const serialized = Buffer.from(JSON.stringify(value), 'utf8').toString('base64');
      return {
        algorithm: 'TEST_ONLY_BASE64_NOT_ENCRYPTION',
        version: 1,
        keyId: 'test-only-key',
        nonce: 'test-only-nonce',
        ciphertext: serialized,
        tag: 'test-only-tag',
      };
    },
    async openJson(envelope, context) {
      contexts.push(structuredClone(context));
      assert.equal(envelope.keyId, 'test-only-key');
      return JSON.parse(Buffer.from(envelope.ciphertext, 'base64').toString('utf8'));
    },
  };
  return { cryptor, contexts, get sealCount() { return sealCount; } };
}

function markSyntheticScanStatus(db, principal, artifactId, verdict) {
  const artifact = db.prepare(`SELECT a.content_sha256, e.household_id, e.owner_id FROM source_artifacts a
    JOIN entity_registry e ON e.entity_ref = a.entity_ref WHERE a.artifact_id = ?`).get(artifactId);
  db.prepare(`INSERT INTO artifact_scan_evidence
    (scan_id, artifact_id, household_id, owner_id, content_sha256, engine_id, engine_version, signature_version, verdict, detail_code, scanned_at)
    VALUES (?, ?, ?, ?, ?, 'test-av', '1.0', 'synthetic-1', ?, ?, ?)`) 
    .run(randomUUID(), artifactId, principal.householdId, principal.userId, artifact.content_sha256, verdict, `synthetic_test_fixture_${verdict}`, NOW);
  db.prepare(`UPDATE source_artifacts SET malware_scan_status = ? WHERE artifact_id = ?`).run(verdict, artifactId);
}

function markSyntheticScanClean(db, principal, artifactId) {
  markSyntheticScanStatus(db, principal, artifactId, 'clean');
}

function sourceAndRepository(db, principal, contentSha256 = SOURCE_HASH, fake = testOnlyPayloadCryptor(), {
  mimeType = 'text/csv', byteSize = 151, parserId = 'synthetic.amazon_csv', parserVersion = 'test-1',
} = {}) {
  const batch = createImportBatch(db, principal, {
    idempotencyKey: `orders-${randomUUID()}`,
    contentSha256,
    inputMime: mimeType,
    inputSizeBytes: byteSize,
    parserId,
    parserVersion,
    now: NOW,
  });
  const blobRef = `blob:${randomUUID()}`;
  const artifact = createArtifactMetadata(db, principal, {
    importBatchId: batch.importBatchId,
    contentSha256,
    sniffedMimeType: mimeType,
    declaredMimeType: mimeType,
    byteSize,
    receivedAt: NOW,
    capturedAt: NOW,
    encryptedBlobRef: blobRef,
    now: NOW,
  });
  db.prepare(`INSERT INTO encrypted_artifact_blobs
    (blob_ref, artifact_id, household_id, owner_id, idempotency_key, byte_size, file_name, storage_state, stored_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'present', ?)`)
    .run(blobRef, artifact.artifactId, principal.householdId, principal.userId,
      `fixture-${artifact.artifactId}`, byteSize, `blob-${randomUUID()}.json`, NOW);
  markSyntheticScanClean(db, principal, artifact.artifactId);
  return { batch, artifact, fake, repository: createPurchaseRepository(db, fake.cryptor) };
}

function cleanSyntheticEvidence(db, principal, sniffedMimeType = 'image/png') {
  const contentSha256 = 'b'.repeat(64);
  const batch = createImportBatch(db, principal, {
    idempotencyKey: `evidence-${randomUUID()}`, contentSha256, inputMime: sniffedMimeType,
    inputSizeBytes: 32, parserId: 'synthetic.return_evidence', parserVersion: 'test-1', now: NOW,
  });
  const blobRef = `blob:${randomUUID()}`;
  const artifact = createArtifactMetadata(db, principal, {
    importBatchId: batch.importBatchId, contentSha256, sniffedMimeType, byteSize: 32,
    receivedAt: NOW, capturedAt: NOW, encryptedBlobRef: blobRef, now: NOW,
  });
  db.prepare(`INSERT INTO encrypted_artifact_blobs
    (blob_ref, artifact_id, household_id, owner_id, idempotency_key, byte_size, file_name, storage_state, stored_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'present', ?)`)
    .run(blobRef, artifact.artifactId, principal.householdId, principal.userId,
      `fixture-${artifact.artifactId}`, 32, `blob-${randomUUID()}.json`, NOW);
  markSyntheticScanClean(db, principal, artifact.artifactId);
  return artifact;
}

function importPayload(artifactId, contentSha256 = SOURCE_HASH) {
  return {
    source: { evidenceId: artifactId, contentSha256, capturedAt: NOW },
    coverage: {
      expectedOrderCount: {
        value: null,
        status: 'unknown',
        reason: 'Source export does not include a complete order count',
        provenance: { sourceId: 'synthetic.amazon.export', evidenceId: artifactId, capturedAt: NOW },
      },
      policyFreshness: {
        value: 'last_observed_2026_10_01',
        status: 'stale',
        reason: 'Fixture represents an old merchant policy snapshot',
        provenance: { sourceId: 'synthetic.amazon.policy', evidenceId: artifactId, capturedAt: NOW },
      },
    },
  };
}

function importedOrder(itemName = SECRET_ITEM_NAME) {
  return [{
    payload: { merchantOrderId: 'SYN-ORDER-001', merchant: 'synthetic_amazon', purchaserRef: 'member-opaque-1' },
    items: [{ payload: { merchantLineId: 'LINE-1-UNIT-1', itemName, quantity: 1, currency: 'USD', totalMinor: 1550 } }],
  }];
}

async function createOne(db, principal, repository, artifactId, inputOrders = importedOrder(), sourceSha256 = SOURCE_HASH) {
  return repository.createImportReview(principal, {
    importBatchId: db.prepare('SELECT import_batch_id FROM source_artifacts WHERE artifact_id = ?').get(artifactId).import_batch_id,
    sourceArtifactId: artifactId,
    normalizedObservations: importPayload(artifactId, sourceSha256),
    orders: inputOrders,
    now: NOW,
  });
}

async function createAutomaticGmailOrder(db, principal, fake = testOnlyPayloadCryptor(), {
  returnByForCable = null, omitOrderDate = false, omitOrderTotal = false, omitLineTotals = false,
  orderReference = '123-1234567-1234567', orderTotal = '31.78', deskLampLineTotal = '20.00', cableLineTotal = '11.78',
} = {}) {
  const lines = [
    'From: orders@amazon.com',
    'Subject: Amazon.com order confirmation',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Amazon.com order confirmation',
    `Order # ${orderReference}`,
    ...(!omitOrderDate ? ['Order Date: 11/25/2026'] : []),
    ...(!omitOrderTotal ? [`Order Total: USD ${orderTotal}`] : []),
    'Item: Synthetic desk lamp',
    'Quantity: 2',
    ...(!omitLineTotals ? [`Line total: USD ${deskLampLineTotal}`] : []),
    'Item: Synthetic cable',
    'Quantity: 1',
    ...(!omitLineTotals ? [`Line total: USD ${cableLineTotal}`] : []),
  ];
  if (returnByForCable !== null) lines.push(`Return by: ${returnByForCable}`);
  const bytes = Buffer.from(lines.join('\r\n'));
  const sourceSha256 = createHash('sha256').update(bytes).digest('hex');
  const { batch, artifact, repository } = sourceAndRepository(db, principal, sourceSha256, fake);
  const preview = await parseEml({ bytes, source: { sourceId: 'synthetic-owner:synthetic-mailbox', evidenceId: 'synthetic-message-01', capturedAt: NOW } },
    { authorizedSource: 'owner-authorized-gmail-readonly' });
  const normalized = normalizeAmazonGmailCandidate(preview, {
    sourceId: 'synthetic-owner:synthetic-mailbox', evidenceId: artifact.artifactId, contentSha256: sourceSha256, capturedAt: NOW,
  });
  const review = await repository.createImportReview(principal, {
    importBatchId: batch.importBatchId,
    sourceArtifactId: artifact.artifactId,
    normalizedObservations: normalized.normalizedObservations,
    orders: normalized.orders,
    automaticSourceKind: 'gmail_amazon_order_confirmation_v1',
    now: NOW,
  }, { assertSourceAuthorization() {} });
  return { artifact, repository, review };
}

async function prepareRefundCase(db, principal, repository, artifactId, suffix = 'a') {
  const review = await createOne(db, principal, repository, artifactId);
  const [order] = await repository.listOrders(principal, review.reviewRef);
  repository.confirmOrder(principal, { orderRef: order.orderRef, expectedVersion: order.version, clientActionId: `refund-order-${suffix}`, now: NOW });
  const [item] = await repository.listItems(principal, order.orderRef);
  const decision = await repository.decideItem(principal, { itemRef: item.itemRef, expectedVersion: item.version, clientActionId: `refund-decision-${suffix}`, state: 'return', now: NOW });
  const [intent] = repository.returnIntents(principal, item.itemRef);
  const reported = await repository.createReturnCase(principal, {
    intentRef: intent.intentRef, expectedItemVersion: item.version + 1, clientActionId: `refund-case-${suffix}`,
    merchantReturnId: `SYN-RMA-${suffix}`, methods: [{ methodId: 'manual-mail', name: 'Owner-reported mail', kind: 'mail', feeMinor: null, feeCurrency: 'USD', packageRequired: true, labelRequired: true }], now: NOW,
  });
  assert.equal(reported.state, 'owner_reported');
  return { review, order, item, decision, intent, caseRef: reported.caseRef };
}

test('PR022 — same clean source hash creates one owner-private import review with encrypted observations and explicit stale/unknown provenance', async () => {
  const f = fixture();
  try {
    const owner = f.principal(OWNER.userId);
    const { artifact, fake, repository } = sourceAndRepository(f.db, owner);
    const first = await createOne(f.db, owner, repository, artifact.artifactId);
    const sealsAfterFirst = fake.sealCount;
    const duplicate = await createOne(f.db, owner, repository, artifact.artifactId);

    assert.equal(first.duplicate, false);
    assert.equal(first.reviewState, 'pending_review');
    assert.equal(first.orderCount, 1);
    assert.equal(first.itemCount, 1);
    assert.equal(first.unknownFactCount, 1);
    assert.equal(first.staleFactCount, 1);
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.reviewRef, first.reviewRef);
    assert.equal(fake.sealCount, sealsAfterFirst, 'duplicate source does not reseal or create additional records');

    const rows = f.db.prepare(`SELECT encrypted_observations_json FROM purchase_import_reviews WHERE review_ref = ?`).get(first.reviewRef);
    const orderRows = f.db.prepare(`SELECT encrypted_observation_json FROM purchase_orders WHERE review_ref = ?`).all(first.reviewRef);
    const itemRows = f.db.prepare(`SELECT encrypted_observation_json FROM purchase_order_items WHERE review_ref = ?`).all(first.reviewRef);
    const persisted = JSON.stringify({ rows, orderRows, itemRows });
    assert.equal(persisted.includes(SECRET_ITEM_NAME), false);
    assert.equal(persisted.includes('expectedOrderCount'), false);
    assert.equal(persisted.includes(PRIVATE_REASON), false);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM purchase_return_intents').get().n, 0);

    const review = await repository.getImportReview(owner, first.reviewRef);
    assert.equal(review.observations.coverage.expectedOrderCount.status, 'unknown');
    assert.equal(review.observations.coverage.expectedOrderCount.reason, 'Source export does not include a complete order count');
    assert.equal(review.observations.coverage.policyFreshness.status, 'stale');
    assert.equal(fake.contexts.some((context) => context.purpose === 'purchase_import_observations' && context.recordRef === first.reviewRef), true);
    assert.equal(fake.contexts.every((context) => context.householdId === owner.householdId && context.ownerId === owner.userId && context.schemaVersion === 1), true);
    await assert.rejects(repository.getImportReview(f.principal('user_member_001'), first.reviewRef), NotFoundError);
  } finally {
    f.close();
  }
});

test('PR022 — a source deleted during asynchronous encryption cannot commit an import or enrichment', async () => {
  const f = fixture();
  try {
    const owner = f.principal(OWNER.userId);
    const fake = testOnlyPayloadCryptor();
    const { batch, artifact } = sourceAndRepository(f.db, owner, SOURCE_HASH, fake);
    let deleted = false;
    const crypto = {
      openJson: fake.cryptor.openJson,
      async sealJson(value, context) {
        if (!deleted) {
          deleted = true;
          markArtifactOwnerDeleted(f.db, owner, artifact.artifactId);
        }
        return fake.cryptor.sealJson(value, context);
      },
    };
    const repository = createPurchaseRepository(f.db, crypto);
    await assert.rejects(repository.createImportReview(owner, {
      importBatchId: batch.importBatchId,
      sourceArtifactId: artifact.artifactId,
      normalizedObservations: importPayload(artifact.artifactId),
      orders: importedOrder(),
      now: NOW,
    }), NotFoundError);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM purchase_import_reviews').get().count, 0,
      'source retention is rechecked under the write transaction after awaited payload encryption');
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM purchase_orders').get().count, 0);
  } finally {
    f.close();
  }
});

test('A1 exception queue filters server-side, paginates within its queue, and stays owner-private', async () => {
  const f = fixture();
  try {
    const owner = f.principal(OWNER.userId);
    const fake = testOnlyPayloadCryptor();
    const automatic = await createAutomaticGmailOrder(f.db, owner, fake);
    const automaticRow = f.db.prepare(`SELECT unknown_fact_count AS unknownFacts, stale_fact_count AS staleFacts
      FROM purchase_import_reviews WHERE review_ref = ?`).get(automatic.review.reviewRef);
    assert.ok(automaticRow.unknownFacts > 0, 'the ordinary automatic observation includes unknown facts');
    assert.equal(automaticRow.staleFacts, 0);

    const exceptionRefs = [];
    for (const [suffix, digest] of [['one', 'c'], ['two', 'd']]) {
      const source = sourceAndRepository(f.db, owner, digest.repeat(64), fake);
      const review = await createOne(f.db, owner, source.repository, source.artifact.artifactId,
        importedOrder(`Synthetic exception ${suffix}`), digest.repeat(64));
      exceptionRefs.push(review.reviewRef);
    }

    const firstPage = listPurchaseImportReviewRefs(f.db, owner, { queue: 'exceptions', limit: 1 });
    assert.equal(firstPage.refs.length, 1);
    assert.equal(firstPage.queue, 'exceptions');
    assert.equal(firstPage.hasMore, true);
    assert.equal(exceptionRefs.includes(firstPage.refs[0].reviewRef), true);

    const secondPage = listPurchaseImportReviewRefs(f.db, owner, { queue: 'exceptions', limit: 1, cursor: firstPage.nextCursor });
    assert.equal(secondPage.refs.length, 1);
    assert.equal(exceptionRefs.includes(secondPage.refs[0].reviewRef), true);
    assert.notEqual(secondPage.refs[0].reviewRef, firstPage.refs[0].reviewRef);

    assert.throws(() => listPurchaseImportReviewRefs(f.db, owner, { queue: 'all', limit: 1, cursor: firstPage.nextCursor }), /cursor/,
      'a cursor cannot cross review queue boundaries');
    assert.throws(() => listPurchaseImportReviewRefs(f.db, owner, { queue: 'all-private' }), /queue/);
    const allPage = listPurchaseImportReviewRefs(f.db, owner, { queue: 'all', limit: 100 });
    const allRefs = allPage.refs.map((row) => row.reviewRef);
    assert.equal(allRefs.includes(automatic.review.reviewRef), true, 'ordinary missing fields remain visible in All orders');
    assert.equal(exceptionRefs.every((ref) => allRefs.includes(ref)), true);
    const memberPage = listPurchaseImportReviewRefs(f.db, f.principal('user_member_001'), { queue: 'exceptions' });
    assert.deepEqual(memberPage.refs, [], 'another household member cannot discover owner-private exception batches');
  } finally {
    f.close();
  }
});

test('T-PL042 SOURCE-01 — forwarded Amazon evidence and an export resolve to one order with both source references', async () => {
  const f = fixture();
  try {
    const owner = f.principal(OWNER.userId);
    const fake = testOnlyPayloadCryptor();
    const sourceA = sourceAndRepository(f.db, owner, 'c'.repeat(64), fake);
    const sourceB = sourceAndRepository(f.db, owner, 'd'.repeat(64), fake);
    const sourceC = sourceAndRepository(f.db, owner, 'e'.repeat(64), fake);
    const member = f.principal('user_member_001');
    const memberSource = sourceAndRepository(f.db, member, 'f'.repeat(64), fake);
    const orderReference = '111-1234567-1234567';
    const amazonOrder = (reference, totalMinor = 12_500) => [{
      payload: { sourceOrderId: reference, merchant: 'Amazon.com', orderDate: '2026-11-24', orderTotalMinor: totalMinor, currency: 'USD' },
      items: [{ payload: { merchantLineId: 'line-01', itemName: 'Synthetic headphones', quantity: 1, totalMinor } }],
    }];

    const first = await createOne(f.db, owner, sourceA.repository, sourceA.artifact.artifactId, amazonOrder(orderReference), 'c'.repeat(64));
    const forwarded = await createOne(f.db, owner, sourceB.repository, sourceB.artifact.artifactId, amazonOrder(orderReference), 'd'.repeat(64));
    assert.equal(first.duplicate, false);
    assert.equal(forwarded.duplicate, true);
    assert.equal(forwarded.reviewRef, first.reviewRef);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM purchase_orders WHERE household_id = ? AND owner_id = ?').get(owner.householdId, owner.userId).count, 1);
    const [canonical] = await sourceA.repository.listOrders(owner, first.reviewRef);
    assert.equal(canonical.sourceCount, 2);
    assert.deepEqual(canonical.sourceEvidence.map((entry) => entry.matchState), ['primary', 'duplicate']);
    assert.equal(new Set(canonical.sourceEvidence.map((entry) => entry.artifactId)).size, 2);

    const separate = await createOne(f.db, owner, sourceC.repository, sourceC.artifact.artifactId, amazonOrder('222-1234567-1234567'), 'e'.repeat(64));
    assert.equal(separate.duplicate, false, 'same amount and date do not merge orders with different merchant identities');
    assert.equal(separate.orderCount, 1);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM purchase_orders WHERE household_id = ? AND owner_id = ?').get(owner.householdId, owner.userId).count, 2);

    const contradiction = await createOne(f.db, owner, sourceC.repository, sourceC.artifact.artifactId, amazonOrder(orderReference, 12_501), 'e'.repeat(64));
    assert.equal(contradiction.duplicate, true, 'reusing the same source artifact remains idempotent');
    const changedSource = sourceAndRepository(f.db, owner, 'a'.repeat(64), fake);
    const conflicting = await createOne(f.db, owner, changedSource.repository, changedSource.artifact.artifactId, amazonOrder(orderReference, 12_501), 'a'.repeat(64));
    assert.equal(conflicting.duplicate, false, 'contradictory known totals are retained as a separate record for review');
    assert.equal(conflicting.orderCount, 1);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM purchase_orders WHERE household_id = ? AND owner_id = ?').get(owner.householdId, owner.userId).count, 3);
    assert.equal(f.db.prepare(`SELECT COUNT(*) AS count FROM purchase_order_source_refs WHERE order_ref IN (
      SELECT order_ref FROM purchase_orders WHERE household_id = ? AND owner_id = ? AND source_order_reference_sha256 = ?
    ) AND match_state = 'conflicting'`).get(owner.householdId, owner.userId, createHash('sha256').update(orderReference).digest('hex')).count, 2);

    const parallelSourceA = sourceAndRepository(f.db, owner, 'b'.repeat(64), fake);
    const parallelSourceB = sourceAndRepository(f.db, owner, '9'.repeat(64), fake);
    const parallelReference = '333-1234567-1234567';
    const parallel = await Promise.all([
      createOne(f.db, owner, parallelSourceA.repository, parallelSourceA.artifact.artifactId, amazonOrder(parallelReference), 'b'.repeat(64)),
      createOne(f.db, owner, parallelSourceB.repository, parallelSourceB.artifact.artifactId, amazonOrder(parallelReference), '9'.repeat(64)),
    ]);
    assert.equal(parallel.filter((result) => result.duplicate).length, 1, 'one concurrent source wins and the other links to it');
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM purchase_orders WHERE household_id = ? AND owner_id = ?').get(owner.householdId, owner.userId).count, 4);
    const [parallelCanonical] = await sourceA.repository.listOrders(owner, parallel.find((result) => !result.duplicate).reviewRef);
    assert.equal(parallelCanonical.sourceCount, 2);

    const unidentifiedSourceA = sourceAndRepository(f.db, owner, '8'.repeat(64), fake);
    const unidentifiedSourceB = sourceAndRepository(f.db, owner, '7'.repeat(64), fake);
    const unverifiedIdentity = [{ payload: { sourceOrderId: 'SYN-ORDER-001', orderDate: '2026-11-24', orderTotalMinor: 12_500, currency: 'USD' }, items: [] }];
    const unidentifiedA = await createOne(f.db, owner, unidentifiedSourceA.repository, unidentifiedSourceA.artifact.artifactId, unverifiedIdentity, '8'.repeat(64));
    const unidentifiedB = await createOne(f.db, owner, unidentifiedSourceB.repository, unidentifiedSourceB.artifact.artifactId, unverifiedIdentity, '7'.repeat(64));
    assert.equal(unidentifiedA.duplicate, false);
    assert.equal(unidentifiedB.duplicate, false, 'a source that lacks the strict merchant identity shape is never deduplicated by similar facts');

    const isolated = await createOne(f.db, member, memberSource.repository, memberSource.artifact.artifactId, amazonOrder(orderReference), 'f'.repeat(64));
    assert.equal(isolated.duplicate, false, 'private purchase identities never deduplicate across household owners');
    assert.equal(isolated.orderCount, 1);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM purchase_orders WHERE household_id = ? AND owner_id = ?').get(member.householdId, member.userId).count, 1);
  } finally {
    f.close();
  }
});

test('PR009 / PR010 / PR026 / Q7 — stable owner-scoped keyset pages traverse 10,000 orders and 50,000 unit observations without truncation', { timeout: 180_000 }, async (t) => {
  const f = fixture();
  const startedAt = performance.now();
  const resolver = createKeyResolver({ activeKeyId: 'q7-persisted-aes-v1', keys: { 'q7-persisted-aes-v1': Buffer.alloc(32, 0x7a) } });
  try {
    const owner = f.principal(OWNER.userId);
    const { artifact } = sourceAndRepository(f.db, owner);
    const cryptor = createPayloadCryptor({ activeKeyId: resolver.activeKeyId, resolveKey: (keyId) => resolver.resolveKey(keyId) });
    const repository = createPurchaseRepository(f.db, cryptor);
    const expectedOrders = 10_000;
    const expectedUnits = 50_000;
    const orders = Array.from({ length: expectedOrders }, (_, orderIndex) => ({
      payload: { merchantOrderId: `Q7-SYN-${String(orderIndex).padStart(5, '0')}` },
      items: Array.from({ length: 5 }, (_, itemIndex) => ({ payload: {
        merchantLineId: `Q7-${orderIndex}-${itemIndex}`, itemName: 'Synthetic test item', quantity: 1, currency: 'USD', totalMinor: 1,
      } })),
    }));
    const normalizedBytes = Buffer.byteLength(JSON.stringify(importPayload(artifact.artifactId)), 'utf8') + orders.reduce((total, order) =>
      total + Buffer.byteLength(JSON.stringify(order.payload), 'utf8') + order.items.reduce((itemTotal, item) =>
        itemTotal + Buffer.byteLength(JSON.stringify(item.payload), 'utf8'), 0), 0);
    assert.ok(normalizedBytes < 256 * 1024 * 1024, 'serialized fixture fits the persisted normalized-import cap');
    const review = await createOne(f.db, owner, repository, artifact.artifactId, orders);
    assert.equal(review.orderCount, expectedOrders);
    assert.equal(review.itemCount, expectedUnits);
    assert.equal(review.unknownFactCount, 1, 'missing source inventory remains explicitly unknown');
    assert.equal(review.staleFactCount, 1, 'the synthetic stale policy snapshot remains marked stale');
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM purchase_orders WHERE review_ref = ?').get(review.reviewRef).n, expectedOrders);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM purchase_order_items WHERE review_ref = ?').get(review.reviewRef).n, expectedUnits);

    const traversed = [];
    const sourceOrderIds = [];
    let cursor = null;
    let pageCount = 0;
    do {
      const page = await repository.listOrderPage(owner, review.reviewRef, { limit: 100, cursor });
      traversed.push(...page.orders.map((order) => order.orderRef));
      sourceOrderIds.push(...page.orders.map((order) => order.observation.merchantOrderId));
      cursor = page.nextCursor;
      pageCount += 1;
      if (!page.hasMore) assert.equal(cursor, null);
    } while (cursor);
    assert.equal(pageCount, 100);
    assert.equal(traversed.length, expectedOrders);
    assert.equal(new Set(traversed).size, expectedOrders, 'stable keyset cursor must not duplicate rows across pages');
    assert.equal(sourceOrderIds[0], 'Q7-SYN-00000');
    assert.equal(sourceOrderIds.at(-1), 'Q7-SYN-09999');

    const firstOrderPage = (await repository.listOrderPage(owner, review.reviewRef, { limit: 1 })).orders[0];
    assert.ok(firstOrderPage);
    const itemRefs = [];
    let itemCursor = null;
    do {
      const page = await repository.listItemPage(owner, review.reviewRef, firstOrderPage.orderRef, { limit: 2, cursor: itemCursor });
      itemRefs.push(...page.items.map((item) => item.itemRef));
      assert.ok(page.items.every((item) => item.observation.itemName === 'Synthetic test item' && item.observation.totalMinor === 1), 'encrypted unit payloads round-trip on every page');
      itemCursor = page.nextCursor;
    } while (itemCursor);
    assert.equal(itemRefs.length, 5);
    assert.equal(new Set(itemRefs).size, 5);
    assert.equal((await repository.listOrderPage(owner, review.reviewRef, { limit: 2 })).orders.length, 2);
    await assert.rejects(repository.listOrderPage(f.principal('user_member_001'), review.reviewRef, { limit: 2 }), NotFoundError);
    await assert.rejects(repository.listOrderPage(owner, review.reviewRef, {
      limit: 2, cursor: { ordinal: 0, orderRef: traversed.at(-1) },
    }), NotFoundError, 'an anchor from another sort position is rejected');
    await assert.rejects(repository.listOrderPage(owner, review.reviewRef, { limit: 101 }), RangeError);
    t.diagnostic(`synthetic persisted AES-GCM import + complete order traversal: ${(performance.now() - startedAt).toFixed(0)}ms on ${process.version}; normalized serialized payload=${normalizedBytes} bytes`);
  } finally {
    destroyKeyResolver(resolver);
    f.close();
  }
});

test('PR022 / PL086 — purchase repository stores real AES-GCM envelopes and binds decryption to owner, household, record, and purpose', async () => {
  const f = fixture();
  const resolver = createKeyResolver({ activeKeyId: 'purchase-test-v1', keys: { 'purchase-test-v1': Buffer.alloc(32, 0x62) } });
  const crypto = createPayloadCryptor({ activeKeyId: resolver.activeKeyId, resolveKey: (keyId) => resolver.resolveKey(keyId) });
  try {
    const owner = f.principal(OWNER.userId);
    const { artifact } = sourceAndRepository(f.db, owner);
    const repository = createPurchaseRepository(f.db, crypto);
    const result = await createOne(f.db, owner, repository, artifact.artifactId);
    const importRow = f.db.prepare('SELECT encrypted_observations_json FROM purchase_import_reviews WHERE review_ref = ?').get(result.reviewRef);
    const envelope = parseEnvelope(importRow.encrypted_observations_json);
    assert.equal(envelope.keyId, 'purchase-test-v1');
    assert.equal(importRow.encrypted_observations_json.includes(SECRET_ITEM_NAME), false);
    assert.equal(importRow.encrypted_observations_json.includes(PRIVATE_REASON), false);
    assert.deepEqual(await repository.getImportReview(owner, result.reviewRef).then((review) => review.observations), importPayload(artifact.artifactId));
    assert.throws(() => crypto.openJson(envelope, {
      purpose: 'purchase_import_observations',
      householdId: owner.householdId,
      ownerId: 'user_member_001',
      recordRef: result.reviewRef,
      schemaVersion: 1,
    }), /could not be opened/);
    const [order] = await repository.listOrders(owner, result.reviewRef);
    assert.equal(order.observation.merchantOrderId, 'SYN-ORDER-001');
  } finally {
    destroyKeyResolver(resolver);
    f.close();
  }
});

test('PR035 / PR038 / PR063 / PR064 / PR066 — owner records a per-unit outcome and keep suppresses reminders with retained history', async () => {
  const f = fixture();
  try {
    const owner = f.principal(OWNER.userId);
    const { artifact, repository } = sourceAndRepository(f.db, owner);
    const review = await createOne(f.db, owner, repository, artifact.artifactId);
    const [order] = await repository.listOrders(owner, review.reviewRef);
    assert.equal(order.reviewState, 'pending_review');
    const confirmed = repository.confirmOrder(owner, {
      orderRef: order.orderRef,
      expectedVersion: order.version,
      clientActionId: 'confirm-order-0001',
      now: NOW,
    });
    assert.equal(confirmed.reviewState, 'confirmed');
    assert.equal(confirmed.aggregateReviewState, 'confirmed');
    assert.equal(confirmed.deadlineReviewCount, 1, 'an item with unknown return timing immediately enters the action inbox');
    const replay = repository.confirmOrder(owner, {
      orderRef: order.orderRef,
      expectedVersion: order.version,
      clientActionId: 'confirm-order-0001',
      now: NOW,
    });
    assert.equal(replay.replayed, true);

    const [item] = await repository.listItems(owner, order.orderRef);
    const automaticTask = listActionInbox(f.db, owner).actions.find((action) => action.purchaseItemRef === item.itemRef);
    assert.ok(automaticTask);
    assert.equal(automaticTask.deadline.dateKind, 'unknown');
    assert.equal(automaticTask.sourceRef, artifact.artifactId);
    const decision = await repository.decideItem(owner, {
      itemRef: item.itemRef,
      expectedVersion: item.version,
      clientActionId: 'return-item-unit-01',
      state: 'return',
      reason: PRIVATE_REASON,
      sourceEvidenceRef: artifact.artifactId,
      now: NOW,
    });
    assert.equal(decision.decisionState, 'return');
    assert.ok(decision.returnIntentRef);
    assert.deepEqual(repository.returnIntents(owner, item.itemRef).map((intent) => ({
      desiredOutcome: intent.desiredOutcome,
      state: intent.state,
      externalActionSubmitted: intent.externalActionSubmitted,
      merchantReturnRef: intent.merchantReturnRef,
    })), [{ desiredOutcome: 'refund', state: 'owner_prepared', externalActionSubmitted: 0, merchantReturnRef: null }]);
    const history = await repository.decisionHistory(owner, item.itemRef);
    assert.equal(history.length, 1);
    assert.equal(history[0].detail.reason, PRIVATE_REASON);
    assert.equal(history[0].detail.reasonStatus, 'owner_asserted');
    assert.equal(history[0].detail.state, 'return');
    assert.equal(f.db.prepare(`SELECT count(*) AS n FROM purchase_return_intents WHERE external_action_submitted != 0 OR merchant_return_ref IS NOT NULL`).get().n, 0);

    await assert.rejects(repository.decideItem(owner, {
      itemRef: item.itemRef,
      expectedVersion: item.version,
      clientActionId: 'return-item-unit-02',
      state: 'keep',
      now: NOW,
    }), (error) => error instanceof ConflictError && error.currentVersion === item.version + 1);
    const after = await repository.listItems(owner, order.orderRef);
    assert.equal(after[0].decisionState, 'return');
    const stored = f.db.prepare('SELECT encrypted_observation_json FROM purchase_order_items WHERE item_ref = ?').get(item.itemRef).encrypted_observation_json;
    assert.equal(stored.includes(PRIVATE_REASON), false);
    const auditAndOutbox = JSON.stringify({
      events: f.db.prepare('SELECT payload_json FROM event_outbox').all(),
      audit: f.db.prepare('SELECT details_json FROM audit_events').all(),
      receipts: f.db.prepare('SELECT result_json FROM command_receipts').all(),
    });
    assert.equal(auditAndOutbox.includes(PRIVATE_REASON), false);
    assert.equal(auditAndOutbox.includes(SECRET_ITEM_NAME), false);

    await assert.rejects(repository.decideItem(owner, {
      itemRef: item.itemRef,
      expectedVersion: item.version + 1,
      clientActionId: 'keep-item-unsafe-password-reason',
      state: 'keep',
      reason: 'password: synthetic-example-only',
      now: NOW,
    }), /credentials or payment identifiers/);
    await assert.rejects(repository.decideItem(owner, {
      itemRef: item.itemRef,
      expectedVersion: item.version + 1,
      clientActionId: 'keep-item-unsafe-pan-reason',
      state: 'keep',
      reason: '4111111111111111',
      now: NOW,
    }), /payment card details/);

    await repository.decideItem(owner, {
      itemRef: item.itemRef,
      expectedVersion: item.version + 1,
      clientActionId: 'keep-item-unit-01',
      state: 'keep',
      reason: '   ',
      now: NOW,
    });
    assert.equal(f.db.prepare("SELECT count(*) AS n FROM actions WHERE kind = 'purchases.deadline_review' AND subject_ref = ? AND state = 'dismissed'")
      .get(item.itemRef).n, 1, 'an explicit keep dismisses the reminder while retaining its transition history');
    const keepDecision = (await repository.decisionHistory(owner, item.itemRef))[1].detail;
    assert.equal(keepDecision.reasonStatus, 'unknown');
    assert.equal(keepDecision.reason, null, 'blank owner input is normalized to an explicit unknown reason');
    assert.equal(repository.returnIntents(owner, item.itemRef)[0].isCurrent, 0, 'historical return intent is no longer current after a keep decision');
    await repository.decideItem(owner, {
      itemRef: item.itemRef,
      expectedVersion: item.version + 2,
      clientActionId: 'return-item-unit-03',
      state: 'return',
      now: NOW,
    });
    assert.equal(f.db.prepare("SELECT count(*) AS n FROM actions WHERE kind = 'purchases.deadline_review' AND subject_ref = ? AND state = 'open'")
      .get(item.itemRef).n, 1, 'a later return choice reopens timing review as a new versioned obligation');
    assert.equal(f.db.prepare("SELECT count(*) AS n FROM action_transitions t JOIN actions a ON a.action_id = t.action_id WHERE a.kind = 'purchases.deadline_review' AND a.subject_ref = ? AND t.to_state = 'dismissed'")
      .get(item.itemRef).n, 1);
    const intents = repository.returnIntents(owner, item.itemRef);
    assert.equal(intents.length, 2);
    assert.equal(intents.filter((intent) => intent.isCurrent === 1).length, 1, 'only the latest owner return choice is current');
  } finally {
    f.close();
  }
});

test('CX039 / PL-SYNC / PL-AUTH — concurrent household clients create one return and private family access stays denied', async () => {
  const f = fixture();
  try {
    const owner = f.principal(OWNER.userId);
    const member = f.principal('user_member_001');
    const base = sourceAndRepository(f.db, owner);
    const review = await createOne(f.db, owner, base.repository, base.artifact.artifactId);
    const [order] = await base.repository.listOrders(owner, review.reviewRef);
    const confirmed = base.repository.confirmOrder(owner, {
      orderRef: order.orderRef,
      expectedVersion: order.version,
      clientActionId: 'cx039-confirm-order-01',
      now: NOW,
    });
    const [item] = await base.repository.listItems(owner, order.orderRef);
    assert.equal(confirmed.reviewState, 'confirmed');
    assert.equal(item.version, 1, 'this newly confirmed item begins at version 1');

    let releaseDecisionWriters;
    let decisionWriterCount = 0;
    const bothDecisionWritersReady = new Promise((resolve) => { releaseDecisionWriters = resolve; });
    const racingCryptor = {
      async sealJson(value, context) {
        if (context.purpose === 'purchase_item_decision') {
          decisionWriterCount += 1;
          if (decisionWriterCount === 2) releaseDecisionWriters();
          await bothDecisionWritersReady;
        }
        return base.fake.cryptor.sealJson(value, context);
      },
      openJson: (envelope, context) => base.fake.cryptor.openJson(envelope, context),
    };
    const racingRepository = createPurchaseRepository(f.db, racingCryptor);
    const [clientA, clientB, secondMember] = await Promise.allSettled([
      racingRepository.decideItem(owner, {
        itemRef: item.itemRef,
        expectedVersion: item.version,
        clientActionId: 'cx039-owner-client-a',
        state: 'return',
        now: NOW,
      }),
      racingRepository.decideItem(owner, {
        itemRef: item.itemRef,
        expectedVersion: item.version,
        clientActionId: 'cx039-owner-client-b',
        state: 'return',
        now: NOW,
      }),
      racingRepository.decideItem(member, {
        itemRef: item.itemRef,
        expectedVersion: item.version,
        clientActionId: 'cx039-member-client-a',
        state: 'return',
        now: NOW,
      }),
    ]);

    assert.equal(decisionWriterCount, 2, 'both same-version client decisions reached the write barrier');
    const winningClient = clientA.status === 'fulfilled' ? clientA : clientB;
    const staleClient = clientA.status === 'rejected' ? clientA : clientB;
    assert.equal(winningClient.status, 'fulfilled');
    assert.equal(winningClient.value.version, item.version + 1);
    assert.equal(staleClient.status, 'rejected');
    assert.ok(staleClient.reason instanceof ConflictError);
    assert.equal(staleClient.reason.currentVersion, item.version + 1);
    assert.equal(secondMember.status, 'rejected');
    assert.ok(secondMember.reason instanceof NotFoundError, 'a household membership alone grants no access to a private purchase');

    const history = await racingRepository.decisionHistory(owner, item.itemRef);
    const intents = racingRepository.returnIntents(owner, item.itemRef);
    assert.equal(history.length, 1, 'one decision transition is appended for the racing version');
    assert.equal(intents.length, 1, 'only one return intent exists for the item');
    assert.equal(intents.filter((intent) => intent.isCurrent === 1).length, 1);
    assert.equal(intents[0].externalActionSubmitted, 0);
    assert.equal(intents[0].merchantReturnRef, null);
    assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM event_outbox WHERE event_type = 'purchases.item.decision_recorded'").get().n, 1);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM purchase_return_intents').get().n, 1);
    await assert.rejects(racingRepository.listItems(member, order.orderRef), NotFoundError,
      'member cannot retrieve private item details after the concurrent attempt');

    const winnerInput = clientA.status === 'fulfilled'
      ? { clientActionId: 'cx039-owner-client-a' }
      : { clientActionId: 'cx039-owner-client-b' };
    const replay = await racingRepository.decideItem(owner, {
      itemRef: item.itemRef,
      expectedVersion: item.version,
      ...winnerInput,
      state: 'return',
      now: NOW,
    });
    assert.equal(replay.replayed, true);
    assert.equal(racingRepository.returnIntents(owner, item.itemRef).length, 1, 'replay does not create a second return intent');
  } finally {
    f.close();
  }
});

test('PR057 — confirm creates item review tasks for unknown or disputed timing, reviews unverified dates, and leaves confirmed dates alone', async () => {
  const f = fixture();
  try {
    const owner = f.principal(OWNER.userId);
    const { artifact, repository } = sourceAndRepository(f.db, owner);
    const provenance = { sourceId: 'synthetic.amazon.export', evidenceId: artifact.artifactId, capturedAt: NOW };
    const sourceFact = (value, status, reason = null) => ({ value, status, reason, provenance });
    const items = [
      { payload: { merchantLineId: 'LINE-UNVERIFIED', itemName: 'Synthetic dated item', quantity: 1, currency: 'USD', totalMinor: 1200, returnDeadline: sourceFact('2026-12-15', 'unverified') } },
      { payload: { merchantLineId: 'LINE-DISPUTED', itemName: 'Synthetic disputed item', quantity: 1, currency: 'USD', totalMinor: 800, returnDeadline: sourceFact(null, 'disputed', 'conflicting_source_dates') } },
      { payload: { merchantLineId: 'LINE-CONFIRMED', itemName: 'Synthetic confirmed item', quantity: 1, currency: 'USD', totalMinor: 400, returnDeadline: sourceFact('2026-12-20', 'confirmed') } },
    ];
    const review = await createOne(f.db, owner, repository, artifact.artifactId, [{
      payload: { merchantOrderId: 'SYN-ORDER-DEADLINE-REVIEW', merchant: 'synthetic_amazon' }, items,
    }]);
    const [order] = await repository.listOrders(owner, review.reviewRef);
    const confirmed = repository.confirmOrder(owner, {
      orderRef: order.orderRef, expectedVersion: order.version,
      clientActionId: 'confirm-deadline-evidence-01', now: NOW,
    });
    assert.equal(confirmed.deadlineReviewCount, 2);

    const persistedItems = await repository.listItems(owner, order.orderRef);
    assert.deepEqual(persistedItems.map((item) => item.observation.returnDeadline.status), ['unverified', 'disputed', 'confirmed']);
    const tasks = listActionInbox(f.db, owner).actions.filter((action) => action.eventType === 'deadline_review');
    assert.equal(tasks.length, 2, 'only unverified or disputed item timing creates review obligations');
    for (const item of persistedItems.slice(0, 2)) {
      const task = tasks.find((action) => action.purchaseItemRef === item.itemRef);
      assert.ok(task, 'the task targets the exact private item');
      assert.equal(task.deadline.dateKind, 'unknown', 'a source date never becomes a countdown before confirmation');
      assert.equal(f.db.prepare('SELECT due_ref FROM actions WHERE action_id = ?').get(task.actionId).due_ref, null);
    }
    assert.equal(tasks.some((task) => task.purchaseItemRef === persistedItems[2].itemRef), false,
      'an explicitly confirmed item date needs no verification task');
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM deadlines').get().n, 0,
      'review tasks do not fabricate a platform calendar deadline');
  } finally { f.close(); }
});

test('PR037 — owner-private return-decision reminders use exact evidenced dates, fire three calendar days early, and replay safely', async () => {
  const f = fixture();
  try {
    const owner = f.principal(OWNER.userId);
    const { artifact, repository } = sourceAndRepository(f.db, owner);
    const invalidSource = sourceAndRepository(f.db, owner, 'c'.repeat(64));
    await assert.rejects(createOne(f.db, owner, invalidSource.repository, invalidSource.artifact.artifactId, [{
      payload: { merchantOrderId: 'SYN-ORDER-BAD-DEADLINE-PROVENANCE', merchant: 'synthetic_amazon' },
      items: [{ payload: { returnDeadline: {
        value: '2026-12-20', status: 'confirmed',
        provenance: { sourceId: 'synthetic.amazon.order_export', evidenceId: 'different-clean-artifact', capturedAt: NOW },
      } } }],
    }], 'c'.repeat(64)), /must cite this clean source artifact/,
    'a confirmed-looking date cannot cite another artifact');
    const provenance = { sourceId: 'synthetic.amazon.order_export', evidenceId: artifact.artifactId, capturedAt: NOW };
    const review = await createOne(f.db, owner, repository, artifact.artifactId, [{
      payload: { merchantOrderId: 'SYN-ORDER-RETURN-REMINDER', merchant: 'synthetic_amazon' },
      items: [
        { payload: {
          merchantLineId: 'LINE-REMINDER-EXACT', itemName: 'Synthetic return-decision reminder item', quantity: 1,
          currency: 'USD', totalMinor: 1800,
          returnDeadline: { value: '2026-12-20', status: 'confirmed', provenance },
        } },
        { payload: {
          merchantLineId: 'LINE-REMINDER-UNVERIFIED', itemName: 'Synthetic unverified deadline item', quantity: 1,
          currency: 'USD', totalMinor: 900,
          returnDeadline: { value: '2026-12-20', status: 'unverified', reason: 'needs item-level merchant confirmation', provenance },
        } },
      ],
    }]);
    const [order] = await repository.listOrders(owner, review.reviewRef);
    repository.confirmOrder(owner, {
      orderRef: order.orderRef, expectedVersion: order.version,
      clientActionId: 'confirm-return-reminder-order-01', now: NOW,
    });
    const [exactItem, unverifiedItem] = await repository.listItems(owner, order.orderRef);

    assert.deepEqual(repository.scheduleDecisionReminders({ now: '2026-12-16T12:00:00.000Z' }), { considered: 0, created: 0 },
      'the worker does not notify before the derived internal action date');
    assert.deepEqual(repository.scheduleDecisionReminders({ now: '2026-12-17T12:00:00.000Z' }), { considered: 1, created: 1 });
    assert.deepEqual(repository.scheduleDecisionReminders({ now: '2026-12-17T12:05:00.000Z' }), { considered: 0, created: 0 },
      'reprocessing the same due item cannot create duplicate obligations');

    const inbox = listActionInbox(f.db, owner).actions;
    const reminder = inbox.find((action) => action.purchaseItemRef === exactItem.itemRef && action.returnDecisionReminder);
    assert.ok(reminder, 'the reminder is projected into the owner action inbox for the exact item');
    assert.equal(reminder.title, 'Decide whether to return this item');
    assert.equal(reminder.deadline.localDate, '2026-12-17', 'independent date oracle: Dec 20 minus three calendar days is Dec 17');
    assert.deepEqual(reminder.returnDecisionReminder, { sourceDate: '2026-12-20', bufferDays: 3 });
    assert.equal(reminder.sourceRef, artifact.artifactId);
    assert.equal(listActionInbox(f.db, f.principal('user_member_001')).actions.some((action) => action.actionId === reminder.actionId), false,
      'the reminder and its exact item reference remain owner-private');
    assert.equal(inbox.some((action) => action.purchaseItemRef === unverifiedItem.itemRef && action.returnDecisionReminder), false,
      'an unverified date never creates a countdown/reminder');
    assert.equal(f.db.prepare("SELECT count(*) AS n FROM actions WHERE subject_ref = ? AND kind = 'purchases.return_decision_reminder'")
      .get(exactItem.itemRef).n, 1);

    await repository.decideItem(owner, {
      itemRef: exactItem.itemRef, expectedVersion: exactItem.version,
      clientActionId: 'keep-before-return-deadline-01', state: 'keep', now: '2026-12-18T12:00:00.000Z',
    });
    assert.equal(f.db.prepare("SELECT state FROM actions WHERE subject_ref = ? AND kind = 'purchases.return_decision_reminder'")
      .get(exactItem.itemRef).state, 'dismissed', 'an explicit decision retires the reminder without deleting history');
    assert.deepEqual(repository.scheduleDecisionReminders({ now: '2026-12-18T12:05:00.000Z' }), { considered: 0, created: 0 },
      'a decided item does not reopen reminder work');
  } finally { f.close(); }
});

test('PR042 / PR044 / PR055 / PR056 — item deadline evidence is owner-private, versioned, append-only, and never self-verifies', async () => {
  const f = fixture();
  const resolver = createKeyResolver({ activeKeyId: 'deadline-test-v1', keys: { 'deadline-test-v1': Buffer.alloc(32, 0x63) } });
  const crypto = createPayloadCryptor({ activeKeyId: resolver.activeKeyId, resolveKey: (keyId) => resolver.resolveKey(keyId) });
  try {
    const owner = f.principal(OWNER.userId);
    const member = f.principal('user_member_001');
    const { artifact } = sourceAndRepository(f.db, owner);
    const repository = createPurchaseRepository(f.db, crypto);
    const review = await createOne(f.db, owner, repository, artifact.artifactId);
    const [pendingOrder] = await repository.listOrders(owner, review.reviewRef);
    const [pendingItem] = await repository.listItems(owner, pendingOrder.orderRef);
    await assert.rejects(repository.recordItemDeadline(owner, {
      itemRef: pendingItem.itemRef, expectedVersion: pendingItem.version, clientActionId: 'deadline-before-confirm',
      kind: 'request_by', date: '2026-12-01', dateBasis: 'delivery', evidenceArtifactRef: artifact.artifactId,
      evidenceLocator: 'order detail > return option', now: NOW,
    }), NotFoundError);
    repository.confirmOrder(owner, { orderRef: pendingOrder.orderRef, expectedVersion: pendingOrder.version, clientActionId: 'deadline-confirm-order', now: NOW });
    const [item] = await repository.listItems(owner, pendingOrder.orderRef);
    const [automaticReview] = listActionInbox(f.db, owner).actions;
    assert.equal(automaticReview.title, 'Review item return timing');
    assert.equal(automaticReview.purchaseItemRef, item.itemRef);
    assert.equal(automaticReview.deadline.dateKind, 'unknown', 'missing source dates create a review task without a guessed deadline');
    assert.equal(automaticReview.sourceRef, artifact.artifactId);
    const input = {
      itemRef: item.itemRef, expectedVersion: item.version, clientActionId: 'deadline-owner-note-001',
      kind: 'request_by', date: '2026-12-01', dateBasis: 'delivery', timezone: null,
      evidenceArtifactRef: artifact.artifactId, evidenceLocator: 'order detail > return option', now: NOW,
    };
    await assert.rejects(repository.recordItemDeadline(owner, { ...input, clientActionId: 'deadline-invalid-date', date: '2026-02-30' }), TypeError);
    await assert.rejects(repository.recordItemDeadline(owner, { ...input, clientActionId: 'deadline-secret-locator', evidenceLocator: 'order detail password OTP 183726' }), TypeError);
    await assert.rejects(repository.recordItemDeadline(member, { ...input, clientActionId: 'deadline-member-attempt' }), NotFoundError);
    markSyntheticScanStatus(f.db, owner, artifact.artifactId, 'failed');
    await assert.rejects(repository.recordItemDeadline(owner, { ...input, clientActionId: 'deadline-unscanned-source' }), NotFoundError);
    markSyntheticScanClean(f.db, owner, artifact.artifactId);
    const saved = await repository.recordItemDeadline(owner, input);
    assert.equal(saved.version, item.version + 1);
    assert.equal(saved.verification, 'owner_asserted');
    assert.equal(saved.replayed, false);
    assert.equal(typeof saved.reviewActionRef, 'string');
    const replay = await repository.recordItemDeadline(owner, input);
    assert.equal(replay.replayed, true);
    assert.equal(f.db.prepare("SELECT count(*) AS n FROM actions WHERE kind = 'purchases.deadline_review' AND subject_ref = ?").get(item.itemRef).n, 1,
      'an owner-reported deadline opens one idempotent review task');
    const [reviewAction] = listActionInbox(f.db, owner).actions;
    assert.equal(reviewAction.actionId, saved.reviewActionRef);
    assert.equal(reviewAction.title, 'Review item return timing');
    assert.equal(reviewAction.eventType, 'deadline_review');
    assert.equal(reviewAction.deadline.dateKind, 'unknown', 'an owner assertion never becomes a task countdown');
    assert.equal(reviewAction.sourceRef, artifact.artifactId);
    assert.equal(reviewAction.purchaseItemRef, item.itemRef, 'the owner can jump directly to the exact item');
    const itemContext = await repository.itemReviewContext(owner, item.itemRef);
    assert.equal(itemContext.review.reviewRef, review.reviewRef);
    assert.equal(itemContext.order.items.length, 1);
    assert.equal(itemContext.order.items[0].itemRef, item.itemRef);
    assert.equal(itemContext.order.items[0].deadlineClaims[0].detail.date, '2026-12-01');
    await assert.rejects(repository.itemReviewContext(member, item.itemRef), NotFoundError);

    transitionAction(f.db, owner, reviewAction.actionId, {
      expectedVersion: reviewAction.version, clientActionId: 'purchase-deadline-share-01',
      command: 'delegate', assigneeUserId: member.userId, confirmedShareTask: true, now: NOW,
    });
    const delegatedReview = listActionInbox(f.db, member).actions[0];
    assert.equal(delegatedReview.title, 'Review item return timing');
    assert.equal(delegatedReview.purchaseItemRef, undefined, 'an explicitly shared task does not expose the owner-only item deep link');
    assert.equal(delegatedReview.sourceRef, null, 'private source evidence remains concealed from the assignee');
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM purchase_item_deadline_events WHERE item_ref = ?').get(item.itemRef).n, 1);
    const [firstClaim] = (await repository.listItems(owner, pendingOrder.orderRef))[0].deadlineClaims;
    assert.deepEqual({ kind: firstClaim.kind, version: firstClaim.version, date: firstClaim.detail.date, basis: firstClaim.detail.dateBasis, timezone: firstClaim.detail.timezone, verification: firstClaim.verification }, {
      kind: 'request_by', version: item.version + 1, date: '2026-12-01', basis: 'delivery', timezone: null, verification: 'owner_asserted',
    });
    assert.equal(firstClaim.detail.sourceLocator, 'order detail > return option');

    const revised = await repository.recordItemDeadline(owner, {
      ...input, expectedVersion: saved.version, clientActionId: 'deadline-owner-note-002', date: '2026-12-02',
    });
    assert.equal(revised.version, saved.version + 1);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM purchase_item_deadline_events WHERE item_ref = ?').get(item.itemRef).n, 2, 'correction is appended without deleting the prior date');
    assert.equal(f.db.prepare("SELECT count(*) AS n FROM actions WHERE kind = 'purchases.deadline_review' AND subject_ref = ? AND state = 'open'").get(item.itemRef).n, 1,
      'corrections reuse the existing unresolved review task');
    const [currentClaim] = (await repository.listItems(owner, pendingOrder.orderRef))[0].deadlineClaims;
    assert.equal(currentClaim.detail.date, '2026-12-02');
    assert.equal(currentClaim.detail.verification, 'owner_asserted');

    const deadlineRow = f.db.prepare('SELECT event_ref, encrypted_fact_json FROM purchase_item_deadline_events WHERE item_ref = ? ORDER BY entity_version DESC LIMIT 1').get(item.itemRef);
    const envelope = parseEnvelope(deadlineRow.encrypted_fact_json);
    assert.equal(envelope.keyId, 'deadline-test-v1');
    assert.equal(deadlineRow.encrypted_fact_json.includes('2026-12-02'), false);
    assert.equal(deadlineRow.encrypted_fact_json.includes('Order details'), false);
    assert.throws(() => crypto.openJson(envelope, {
      householdId: owner.householdId, ownerId: owner.userId, recordRef: deadlineRow.event_ref,
      purpose: 'purchase_item_observation', schemaVersion: 1,
    }), (error) => error?.code === 'payload_open_failed');
    const projected = JSON.stringify({ events: f.db.prepare('SELECT payload_json FROM event_outbox').all(), audit: f.db.prepare('SELECT details_json FROM audit_events').all() });
    assert.equal(projected.includes('2026-12-02'), false, 'event and audit records omit the private date value');
    assert.throws(() => f.db.prepare('UPDATE purchase_item_deadline_events SET recorded_at = ? WHERE item_ref = ?').run(NOW, item.itemRef), /append-only/);
  } finally { destroyKeyResolver(resolver); f.close(); }
});

test('PR022 — reject malformed provenance and do not accept artifacts outside the active owner household scope', async () => {
  const f = fixture();
  try {
    const owner = f.principal(OWNER.userId);
    const { artifact, repository } = sourceAndRepository(f.db, owner);
    const batchId = f.db.prepare('SELECT import_batch_id FROM source_artifacts WHERE artifact_id = ?').get(artifact.artifactId).import_batch_id;
    await assert.rejects(repository.createImportReview(owner, {
      importBatchId: batchId,
      sourceArtifactId: artifact.artifactId,
      normalizedObservations: {
        source: { evidenceId: artifact.artifactId, contentSha256: SOURCE_HASH },
        itemDeadline: { value: null, status: 'unknown', reason: 'Missing merchant source' },
      },
      orders: importedOrder(),
      now: NOW,
    }), /reason and source\/evidence\/captured-at provenance/);
    await assert.rejects(repository.createImportReview(f.principal('user_member_001'), {
      importBatchId: batchId,
      sourceArtifactId: artifact.artifactId,
      normalizedObservations: importPayload(artifact.artifactId),
      orders: importedOrder(),
      now: NOW,
    }), NotFoundError);
    assert.throws(() => f.db.prepare(`UPDATE source_artifacts SET malware_scan_status = 'pending' WHERE artifact_id = ?`).run(artifact.artifactId), /matching scan evidence/,
      'even an artifact owner cannot rewrite a clean verdict without a new append-only scan result');
    const pending = createArtifactMetadata(f.db, owner, {
      importBatchId: batchId, contentSha256: SOURCE_HASH, sniffedMimeType: 'text/csv', byteSize: 151,
      encryptedBlobRef: `blob:${randomUUID()}`, receivedAt: NOW, capturedAt: NOW, now: NOW,
    });
    await assert.rejects(repository.createImportReview(owner, {
      importBatchId: batchId,
      sourceArtifactId: pending.artifactId,
      normalizedObservations: importPayload(pending.artifactId),
      orders: importedOrder(),
      now: NOW,
    }), NotFoundError, 'a pending artifact scan cannot be imported into owner review');
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM purchase_import_reviews').get().n, 0);
  } finally {
    f.close();
  }
});

test('PR022 — refuse credential and raw QR/label fields before persistence', async () => {
  const f = fixture();
  try {
    const owner = f.principal(OWNER.userId);
    const { artifact, repository } = sourceAndRepository(f.db, owner);
    const batchId = f.db.prepare('SELECT import_batch_id FROM source_artifacts WHERE artifact_id = ?').get(artifact.artifactId).import_batch_id;
    await assert.rejects(repository.createImportReview(owner, {
      importBatchId: batchId,
      sourceArtifactId: artifact.artifactId,
      normalizedObservations: importPayload(artifact.artifactId),
      orders: [{ payload: { merchantOrderId: 'SYN-ORDER-SECRET' }, items: [{ payload: { merchantAuthToken: 'must-not-persist' } }] }],
      now: NOW,
    }), /credential, financial account identifier, raw file, QR, or label field/);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM purchase_import_reviews').get().n, 0);
    await assert.rejects(repository.createImportReview(owner, {
      importBatchId: batchId,
      sourceArtifactId: artifact.artifactId,
      normalizedObservations: importPayload(artifact.artifactId),
      orders: [{ payload: { merchantOrderId: 'SYN-ORDER-QR' }, items: [{ payload: { qrData: 'must-not-be-fabricated' } }] }],
      now: NOW,
    }), /credential, financial account identifier, raw file, QR, or label field/);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM purchase_orders').get().n, 0);

    const invalidEnvelopeRepository = createPurchaseRepository(f.db, {
      async sealJson() { return { algorithm: 'missing-tag', version: 1, keyId: 'test-key', nonce: 'n', ciphertext: 'c' }; },
      async openJson() { throw new Error('unreachable'); },
    });
    await assert.rejects(invalidEnvelopeRepository.createImportReview(owner, {
      importBatchId: batchId,
      sourceArtifactId: artifact.artifactId,
      normalizedObservations: importPayload(artifact.artifactId),
      orders: importedOrder(),
      now: NOW,
    }), /invalid envelope/);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM purchase_import_reviews').get().n, 0);
  } finally {
    f.close();
  }
});

test('PR035 — order rejection reason is encrypted and child item decisions stay blocked until owner confirmation', async () => {
  const f = fixture();
  try {
    const owner = f.principal(OWNER.userId);
    const { artifact, repository } = sourceAndRepository(f.db, owner);
    const review = await createOne(f.db, owner, repository, artifact.artifactId);
    const [order] = await repository.listOrders(owner, review.reviewRef);
    const [item] = await repository.listItems(owner, order.orderRef);
    await assert.rejects(repository.decideItem(owner, {
      itemRef: item.itemRef,
      expectedVersion: item.version,
      clientActionId: 'blocked-before-confirm',
      state: 'keep',
      now: NOW,
    }), /pending supported observation or an owner-confirmed order/);
    const rejected = await repository.rejectOrder(owner, {
      orderRef: order.orderRef,
      expectedVersion: order.version,
      clientActionId: 'reject-order-0001',
      reason: PRIVATE_REASON,
      now: NOW,
    });
    assert.equal(rejected.reviewState, 'rejected');
    assert.equal(rejected.aggregateReviewState, 'reviewed_with_rejections');
    const stored = f.db.prepare('SELECT encrypted_observation_json FROM purchase_orders WHERE order_ref = ?').get(order.orderRef).encrypted_observation_json;
    assert.equal(stored.includes(PRIVATE_REASON), false);
    const [opened] = await repository.listOrders(owner, review.reviewRef);
    assert.equal(opened.observation.ownerReview.reason, PRIVATE_REASON);
  } finally {
    f.close();
  }
});

test('T-PR-AUTO-OBS-06: owner-rejected automatic observations cannot create item outcomes or return work', async () => {
  const f = fixture();
  try {
    const owner = f.principal(OWNER.userId);
    const { repository, review } = await createAutomaticGmailOrder(f.db, owner, undefined, { returnByForCable: '2026-12-15' });
    const [order] = await repository.listOrders(owner, review.reviewRef);
    assert.equal(order.automaticSourceKind, 'gmail_amazon_order_confirmation_v1');
    const items = await repository.listItems(owner, order.orderRef);
    const item = items.find((entry) => entry.observation.itemName.value === 'Synthetic cable');
    assert.equal(f.db.prepare("SELECT count(*) AS count FROM actions WHERE kind = 'purchases.deadline_review' AND subject_ref = ? AND state = 'open'").get(item.itemRef).count, 1,
      'an explicitly observed date can surface a no-countdown review task');
    const rejected = await repository.rejectOrder(owner, {
      orderRef: order.orderRef,
      expectedVersion: order.version,
      clientActionId: 'reject-automatic-order-01',
      reason: 'Synthetic source mismatch',
      now: NOW,
    });
    assert.equal(rejected.reviewState, 'rejected');
    const [rejectedOrder] = await repository.listOrders(owner, review.reviewRef);
    assert.equal(rejectedOrder.reviewState, 'rejected');
    assert.equal(rejectedOrder.automaticSourceKind, 'gmail_amazon_order_confirmation_v1', 'immutable observation provenance remains for audit');
    assert.equal(f.db.prepare("SELECT count(*) AS count FROM actions WHERE kind = 'purchases.deadline_review' AND subject_ref = ? AND state = 'open'").get(item.itemRef).count, 0,
      'rejecting the order clears its automatic timing review task');

    await assert.rejects(repository.decideItem(owner, {
      itemRef: item.itemRef,
      expectedVersion: item.version,
      clientActionId: 'blocked-rejected-order-item-01',
      state: 'return',
      now: NOW,
    }), /pending supported observation or an owner-confirmed order/);
    assert.deepEqual(repository.returnIntents(owner, item.itemRef), []);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM purchase_decision_history WHERE item_ref = ?').get(item.itemRef).count, 0);
  } finally {
    f.close();
  }
});

test('T-PR-AUTO-OBS-PERSIST-01: partial exact order persists known units while missing money/date stay unknown', async () => {
  const f = fixture();
  try {
    const owner = f.principal(OWNER.userId);
    const { artifact, repository, review } = await createAutomaticGmailOrder(f.db, owner, undefined, {
      omitOrderDate: true, omitOrderTotal: true, omitLineTotals: true,
    });
    const [order] = await repository.listOrders(owner, review.reviewRef);
    assert.equal(order.automaticSourceKind, 'gmail_amazon_order_confirmation_v1');
    assert.equal(order.ownerConfirmationRequired, false);
    assert.equal(order.reviewState, 'pending_review', 'automatic observation does not assert owner confirmation');
    assert.equal(order.observation.merchantOrderId.value, '123-1234567-1234567');
    assert.equal(order.observation.orderDate.status, 'unknown');
    assert.equal(order.observation.orderTotalMinor.status, 'unknown');

    const items = await repository.listItems(owner, order.orderRef);
    assert.equal(items.length, 3);
    assert.deepEqual(items.map((item) => item.observation.itemName.value), [
      'Synthetic desk lamp', 'Synthetic desk lamp', 'Synthetic cable',
    ]);
    for (const item of items) {
      assert.equal(item.observation.amountMinor.status, 'unknown');
      assert.equal(item.observation.lineTotal.status, 'unknown');
      assert.equal(item.observation.currency.status, 'unknown');
      assert.ok(item.observation.amountMinor.reason);
      assert.equal(item.observation.amountMinor.provenance.sourceId, 'synthetic-owner:synthetic-mailbox');
      assert.equal(item.observation.amountMinor.provenance.evidenceId, artifact.artifactId);
    }

    const kept = await repository.decideItem(owner, {
      itemRef: items[0].itemRef, expectedVersion: items[0].version,
      clientActionId: 'partial-automatic-keep-01', state: 'keep', now: NOW,
    });
    assert.equal(kept.decisionState, 'keep', 'the exact item is actionable without a fabricated amount');
    assert.deepEqual(repository.returnIntents(owner, items[0].itemRef), []);
  } finally {
    f.close();
  }
});

test('T-PR-AUTO-OBS-PERSIST-PRICE-01: exact item prices persist without inventing an order total or date', async () => {
  const f = fixture();
  try {
    const owner = f.principal(OWNER.userId);
    const { repository, review } = await createAutomaticGmailOrder(f.db, owner, undefined, {
      omitOrderDate: true, omitOrderTotal: true,
    });
    const [order] = await repository.listOrders(owner, review.reviewRef);
    assert.equal(order.ownerConfirmationRequired, false);
    assert.equal(order.observation.orderDate.status, 'unknown');
    assert.equal(order.observation.orderTotalMinor.status, 'unknown');
    assert.equal(order.observation.currency.status, 'unknown');

    const items = await repository.listItems(owner, order.orderRef);
    assert.deepEqual(items.map((item) => item.observation.amountMinor.value), [1000, 1000, 1178]);
    assert.ok(items.every((item) => item.observation.amountMinor.status === 'unverified'));
    assert.ok(items.every((item) => item.observation.currency.value === 'USD'));
    const kept = await repository.decideItem(owner, {
      itemRef: items[0].itemRef, expectedVersion: items[0].version,
      clientActionId: 'partial-priced-keep-01', state: 'keep', now: NOW,
    });
    assert.equal(kept.decisionState, 'keep');
    assert.deepEqual(repository.returnIntents(owner, items[0].itemRef), []);
  } finally {
    f.close();
  }
});

test('A1/W1 — independent Amazon order fixtures persist and replay without creating duplicate orders', async (t) => {
  const challenge = JSON.parse(readFileSync(new URL('../fixtures/amazon-automation-evaluation.json', import.meta.url), 'utf8'));
  const orderCases = challenge.cases.filter((row) => row.workflow === 'order');
  assert.equal(orderCases.length, 7);
  const f = fixture();
  const fake = testOnlyPayloadCryptor();
  const persisted = [];
  const rejectedIds = [];
  let sourceReplaySuppressions = 0;
  try {
    const owner = f.principal(OWNER.userId);
    for (const [index, row] of orderCases.entries()) {
      const bytes = Buffer.from(row.eml, 'utf8');
      const contentSha256 = createHash('sha256').update(bytes).digest('hex');
      const sourceId = `synthetic-owner:amazon-order-fixture:${row.id}`;
      const { batch, artifact, repository } = sourceAndRepository(f.db, owner, contentSha256, fake, {
        mimeType: 'message/rfc822', byteSize: bytes.byteLength, parserId: 'synthetic.amazon_email',
      });
      const preview = await parseEml({ bytes, source: { sourceId, evidenceId: `synthetic-message-${index + 1}`, capturedAt: NOW } },
        { authorizedSource: 'owner-authorized-gmail-readonly' });
      let normalized;
      try {
        normalized = normalizeAmazonGmailCandidate(preview, {
          sourceId, evidenceId: artifact.artifactId, contentSha256, capturedAt: NOW,
        });
      } catch (error) {
        if (error?.code !== 'mailbox_candidate_unsupported') throw error;
        rejectedIds.push(row.id);
        continue;
      }
      const automaticSourceKind = 'gmail_amazon_order_confirmation_v1';
      const input = {
        importBatchId: batch.importBatchId,
        sourceArtifactId: artifact.artifactId,
        normalizedObservations: normalized.normalizedObservations,
        orders: normalized.orders,
        automaticSourceKind,
        now: NOW,
      };
      const eligible = qualifiesForAutomaticAmazonOrderObservation({
        automaticSourceKind, normalizedObservations: input.normalizedObservations, orders: input.orders,
        sourceArtifactId: artifact.artifactId, sourceSha256: contentSha256,
      });
      if (!eligible) {
        rejectedIds.push(row.id);
        continue;
      }

      const first = await repository.createImportReview(owner, input, { assertSourceAuthorization() {} });
      assert.equal(first.duplicate, false, `${row.id} creates its first exact sourced review`);
      assert.equal(first.automaticallyObservedOrderCount, 1, `${row.id} is stored as an unverified automatic observation`);
      const replay = await repository.createImportReview(owner, input, { assertSourceAuthorization() {} });
      assert.equal(replay.duplicate, true, `${row.id} is idempotent on the same-source replay`);
      sourceReplaySuppressions += 1;
      persisted.push({ row, bytes, reviewRef: first.reviewRef });
    }

    assert.equal(persisted.length, 4, 'current strict adapter accepts four of the seven independent order messages');
    assert.deepEqual(rejectedIds.sort(), [
      'ambiguous-order-conflict', 'sparse-order-confirmation-missing-facts', 'unrecognized-order-template',
    ], 'conflicting, sparse, and unsupported order cases remain unpersisted exceptions');
    assert.equal(sourceReplaySuppressions, 4);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM purchase_orders WHERE household_id = ? AND owner_id = ?')
      .get(f.principal(OWNER.userId).householdId, OWNER.userId).count, 4, 'same-source retries create no duplicate orders');
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM purchase_order_items WHERE household_id = ? AND owner_id = ?')
      .get(f.principal(OWNER.userId).householdId, OWNER.userId).count, 8, 'all eight explicitly identified fixture units are recorded');

    const source = persisted[0];
    const alternateBytes = Buffer.from(source.bytes.toString('utf8').replace(
      'Subject: Amazon.com order confirmation',
      'Subject: Amazon.com order confirmation\r\nMessage-ID: <independent-outlook-copy@example.test>',
    ), 'utf8');
    const alternateSha256 = createHash('sha256').update(alternateBytes).digest('hex');
    const alternateSourceId = 'synthetic-owner:amazon-outlook-copy';
    const { batch, artifact, repository } = sourceAndRepository(f.db, f.principal(OWNER.userId), alternateSha256, fake, {
      mimeType: 'message/rfc822', byteSize: alternateBytes.byteLength, parserId: 'synthetic.amazon_email',
    });
    const preview = await parseEml({ bytes: alternateBytes,
      source: { sourceId: alternateSourceId, evidenceId: 'synthetic-outlook-copy', capturedAt: NOW } },
    { authorizedSource: 'owner-authorized-microsoft-graph-readonly' });
    const normalized = normalizeAmazonMicrosoftGraphCandidate(preview, {
      sourceId: alternateSourceId, evidenceId: artifact.artifactId, contentSha256: alternateSha256, capturedAt: NOW,
    });
    const crossSource = await repository.createImportReview(f.principal(OWNER.userId), {
      importBatchId: batch.importBatchId,
      sourceArtifactId: artifact.artifactId,
      normalizedObservations: normalized.normalizedObservations,
      orders: normalized.orders,
      automaticSourceKind: 'outlook_microsoft_graph_order_confirmation_v1',
      now: NOW,
    }, { assertSourceAuthorization() {} });
    assert.equal(crossSource.duplicate, true, 'an exact second-provider copy links to the existing order');
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM purchase_orders WHERE household_id = ? AND owner_id = ?')
      .get(f.principal(OWNER.userId).householdId, OWNER.userId).count, 4, 'cross-provider exact match adds no order row');
    const [linkedOrder] = await repository.listOrders(f.principal(OWNER.userId), source.reviewRef);
    assert.equal(linkedOrder.sourceCount, 2, 'both independent source artifacts remain linked for provenance');

    t.diagnostic(JSON.stringify({
      dataClass: 'synthetic', orderFixtures: orderCases.length, automaticallyPersisted: persisted.length,
      heldForReview: rejectedIds.length, heldIds: rejectedIds.sort(), sameSourceReplayAttempts: sourceReplaySuppressions,
      sameSourceReplayDuplicates: sourceReplaySuppressions, crossProviderExactDuplicates: 1,
      duplicateOrderRowsCreated: 0,
    }));
  } finally {
    f.close();
  }
});

test('A1/W1 — exact Amazon order updates enrich only unknown facts, trigger deadline review, and preserve conflicts', async (t) => {
  const f = fixture();
  try {
    const owner = f.principal(OWNER.userId);
    const first = await createAutomaticGmailOrder(f.db, owner, undefined, {
      omitOrderDate: true, omitOrderTotal: true, omitLineTotals: true,
    });
    const [original] = await first.repository.listOrders(owner, first.review.reviewRef);
    const originalItems = await first.repository.listItems(owner, original.orderRef);
    assert.equal(original.observation.orderDate.status, 'unknown');
    assert.equal(original.observation.orderTotalMinor.status, 'unknown');
    assert.equal(originalItems.find((item) => item.observation.itemName.value === 'Synthetic cable').observation.amountMinor.status, 'unknown');
    assert.equal(original.version, 1);

    const update = await createAutomaticGmailOrder(f.db, owner, undefined, { returnByForCable: '2026-12-15' });
    assert.equal(update.review.duplicate, true, 'an exact second source updates the existing canonical observation');
    assert.ok(update.review.enrichedFactCount >= 8, 'new order and line facts are persisted through versioned commands');
    const [enriched] = await update.repository.listOrders(owner, first.review.reviewRef);
    assert.equal(enriched.orderRef, original.orderRef);
    assert.equal(enriched.observation.orderDate.value, '2026-11-25');
    assert.equal(enriched.observation.orderDate.status, 'unverified');
    assert.equal(enriched.observation.orderTotalMinor.value, 3178);
    assert.equal(enriched.observation.currency.value, 'USD');
    assert.equal(enriched.version, original.version + 1);
    assert.equal(enriched.sourceCount, 2, 'both source artifacts remain attached to the order');

    const enrichedItems = await update.repository.listItems(owner, original.orderRef);
    const lamp = enrichedItems.find((item) => item.observation.itemName.value === 'Synthetic desk lamp' && item.observation.unitOrdinal.value === 1);
    const cable = enrichedItems.find((item) => item.observation.itemName.value === 'Synthetic cable');
    assert.equal(lamp.observation.amountMinor.value, 1000);
    assert.equal(lamp.observation.amountMinor.status, 'unverified');
    assert.equal(cable.observation.amountMinor.value, 1178);
    assert.equal(cable.observation.returnDeadline.value, '2026-12-15');
    assert.equal(cable.observation.returnDeadline.status, 'unverified');
    assert.equal(cable.deadlineClaims.length, 0, 'an unverified imported deadline is not promoted to a confirmed deadline');
    assert.equal(f.db.prepare(`SELECT deadline_review_status FROM purchase_order_items WHERE item_ref = ?`).get(cable.itemRef).deadline_review_status, 'unverified');
    assert.equal(f.db.prepare("SELECT COUNT(*) AS count FROM actions WHERE kind = 'purchases.deadline_review' AND subject_ref = ? AND state = 'open'")
      .get(cable.itemRef).count, 1, 'newly discovered timing creates one owner review task');

    const auditBeforeReplay = f.db.prepare("SELECT COUNT(*) AS count FROM audit_events WHERE action LIKE 'purchases.%observation_enriched'").get().count;
    const replay = await createAutomaticGmailOrder(f.db, owner, undefined, { returnByForCable: '2026-12-15' });
    assert.equal(replay.review.duplicate, true);
    assert.equal(replay.review.enrichedFactCount, 0, 'replaying the same new evidence causes no second enrichment');
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM purchase_orders WHERE household_id = ? AND owner_id = ?')
      .get(owner.householdId, owner.userId).count, 1);
    assert.equal(f.db.prepare("SELECT COUNT(*) AS count FROM actions WHERE kind = 'purchases.deadline_review' AND subject_ref = ? AND state = 'open'")
      .get(cable.itemRef).count, 1);
    assert.equal(f.db.prepare("SELECT COUNT(*) AS count FROM audit_events WHERE action LIKE 'purchases.%observation_enriched'").get().count, auditBeforeReplay);

    const conflict = await createAutomaticGmailOrder(f.db, owner, undefined, {
      orderTotal: '32.78', returnByForCable: '2026-12-15',
    });
    assert.equal(conflict.review.duplicate, false, 'a source with conflicting exact-order money is retained as an exception');
    assert.equal(conflict.review.automaticallyObservedOrderCount, 0, 'conflicting order evidence cannot auto-populate another canonical order');
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM purchase_orders WHERE household_id = ? AND owner_id = ?')
      .get(owner.householdId, owner.userId).count, 2);
    const originalAgain = (await update.repository.listOrders(owner, first.review.reviewRef))[0];
    assert.equal(originalAgain.observation.orderTotalMinor.value, 3178, 'conflicting value never overwrites the prior evidence');
    assert.equal(f.db.prepare("SELECT COUNT(*) AS count FROM purchase_order_source_refs WHERE source_artifact_id = ? AND match_state = 'conflicting'")
      .get(f.db.prepare('SELECT source_artifact_id FROM purchase_import_reviews WHERE review_ref = ?').get(conflict.review.reviewRef).source_artifact_id).count, 2,
    'conflicting source is linked to both the prior order and its separate exception observation');

    const confirmedFirst = await createAutomaticGmailOrder(f.db, owner, undefined, {
      orderReference: '123-2222222-3333333', omitOrderDate: true, omitOrderTotal: true, omitLineTotals: true,
    });
    const [toPreserve] = await confirmedFirst.repository.listOrders(owner, confirmedFirst.review.reviewRef);
    confirmedFirst.repository.confirmOrder(owner, {
      orderRef: toPreserve.orderRef, expectedVersion: toPreserve.version,
      clientActionId: 'confirm-source-order-before-enrichment', now: NOW,
    });
    const postConfirmation = await createAutomaticGmailOrder(f.db, owner, undefined, {
      orderReference: '123-2222222-3333333', returnByForCable: '2026-12-15',
    });
    assert.equal(postConfirmation.review.duplicate, false, 'new data after owner confirmation is held as a separate source exception');
    assert.equal(postConfirmation.review.automaticallyObservedOrderCount, 0);
    const [preserved] = await confirmedFirst.repository.listOrders(owner, confirmedFirst.review.reviewRef);
    assert.equal(preserved.reviewState, 'confirmed');
    assert.equal(preserved.observation.orderDate.status, 'unknown', 'new sources never edit a previously confirmed order');

    t.diagnostic(JSON.stringify({
      dataClass: 'synthetic', lifecycle: 'exact_second_email', orderFactsEnriched: 3,
      itemUnitsEnriched: 3, deadlineReviewQueued: 1, replayDuplicates: 1,
      conflictingSourcesHeldForReview: 2, falseCanonicalOverwrites: 0,
    }));
  } finally {
    f.close();
  }
});

test('A1/W1 — automatic Amazon source enrichment survives real AES-GCM persistence', async () => {
  const f = fixture();
  const resolver = createKeyResolver({ activeKeyId: 'amazon-enrichment-test-v1', keys: { 'amazon-enrichment-test-v1': Buffer.alloc(32, 0x57) } });
  const crypto = createPayloadCryptor({ activeKeyId: resolver.activeKeyId, resolveKey: (keyId) => resolver.resolveKey(keyId) });
  try {
    const owner = f.principal(OWNER.userId);
    const encrypted = { cryptor: crypto };
    const first = await createAutomaticGmailOrder(f.db, owner, encrypted, {
      omitOrderDate: true, omitOrderTotal: true, omitLineTotals: true,
    });
    const update = await createAutomaticGmailOrder(f.db, owner, encrypted, { returnByForCable: '2026-12-15' });
    assert.ok(update.review.enrichedFactCount > 0);
    const [order] = await first.repository.listOrders(owner, first.review.reviewRef);
    const rawOrder = f.db.prepare('SELECT encrypted_observation_json FROM purchase_orders WHERE order_ref = ?').get(order.orderRef);
    const orderEnvelope = parseEnvelope(rawOrder.encrypted_observation_json);
    assert.equal(orderEnvelope.algorithm, 'A256GCM');
    assert.equal(rawOrder.encrypted_observation_json.includes('123-1234567-1234567'), false);
    assert.equal(rawOrder.encrypted_observation_json.includes('2026-11-25'), false);
    assert.equal(order.observation.orderTotalMinor.value, 3178, 'versioned source enrichment opens with the same owner and record AAD');
    const [item] = (await first.repository.listItems(owner, order.orderRef)).filter((entry) => entry.observation.itemName.value === 'Synthetic cable');
    const rawItem = f.db.prepare('SELECT encrypted_observation_json FROM purchase_order_items WHERE item_ref = ?').get(item.itemRef);
    assert.equal(parseEnvelope(rawItem.encrypted_observation_json).algorithm, 'A256GCM');
    assert.equal(rawItem.encrypted_observation_json.includes('Synthetic cable'), false);
    assert.equal(item.observation.returnDeadline.value, '2026-12-15');
  } finally {
    destroyKeyResolver(resolver);
    f.close();
  }
});

test('T-PR-AUTO-OBS-08: an exact unverified item return date opens only an owner review cue without a countdown', async () => {
  const f = fixture();
  try {
    const owner = f.principal(OWNER.userId);
    const { artifact, repository, review } = await createAutomaticGmailOrder(f.db, owner, undefined, { returnByForCable: '2026-12-15' });
    const [order] = await repository.listOrders(owner, review.reviewRef);
    const items = await repository.listItems(owner, order.orderRef);
    const cable = items.find((item) => item.observation.itemName.value === 'Synthetic cable');
    const lampUnits = items.filter((item) => item.observation.itemName.value === 'Synthetic desk lamp');
    assert.equal(cable.observation.returnDeadline.value, '2026-12-15');
    assert.equal(cable.observation.returnDeadline.status, 'unverified');
    assert.equal(cable.observation.returnDeadline.status, 'unverified');
    assert.equal(lampUnits.length, 2);

    const inbox = listActionInbox(f.db, owner).actions;
    assert.equal(inbox.length, 1, 'only the item with an exact source date needs review');
    assert.equal(inbox[0].title, 'Review item return timing');
    assert.equal(inbox[0].eventType, 'deadline_review');
    assert.equal(inbox[0].purchaseItemRef, cable.itemRef);
    assert.equal(inbox[0].sourceRef, artifact.artifactId);
    assert.equal(inbox[0].deadline.dateKind, 'unknown', 'an unverified source date never becomes a countdown');
    assert.equal(f.db.prepare('SELECT due_ref FROM actions WHERE action_id = ?').get(inbox[0].actionId).due_ref, null);
    for (const item of [...lampUnits, cable]) {
      assert.equal(f.db.prepare("SELECT count(*) AS count FROM actions WHERE kind = 'purchases.deadline_review' AND subject_ref = ?").get(item.itemRef).count,
        item === cable ? 1 : 0);
    }

    const decision = await repository.decideItem(owner, {
      itemRef: cable.itemRef,
      expectedVersion: cable.version,
      clientActionId: 'automatic-date-review-keep-01',
      state: 'keep',
      now: NOW,
    });
    assert.equal(decision.decisionState, 'keep');
    assert.equal(f.db.prepare("SELECT count(*) AS count FROM actions WHERE action_id = ? AND state = 'dismissed'").get(inbox[0].actionId).count, 1,
      'a keep decision clears the timing review cue');
    assert.equal((await repository.listOrders(owner, review.reviewRef))[0].automaticSourceKind, 'gmail_amazon_order_confirmation_v1');
  } finally {
    f.close();
  }
});

test('T-PR-AUTO-OBS-07: a rejection during decision preparation is caught by the transactional order-state recheck', async () => {
  const f = fixture();
  try {
    const owner = f.principal(OWNER.userId);
    const base = testOnlyPayloadCryptor();
    let repository;
    let reviewRef;
    let rejectBetweenChecks = false;
    let rejectionTriggered = false;
    const fake = {
      cryptor: {
        async sealJson(value, context) {
          const envelope = await base.cryptor.sealJson(value, context);
          if (rejectBetweenChecks && context.purpose === 'purchase_item_observation') {
            rejectBetweenChecks = false;
            rejectionTriggered = true;
            const [currentOrder] = await repository.listOrders(owner, reviewRef);
            await repository.rejectOrder(owner, {
              orderRef: currentOrder.orderRef,
              expectedVersion: currentOrder.version,
              clientActionId: 'reject-auto-during-item-decision',
              reason: 'Synthetic concurrent rejection',
              now: NOW,
            });
          }
          return envelope;
        },
        openJson: (...args) => base.cryptor.openJson(...args),
      },
    };
    const created = await createAutomaticGmailOrder(f.db, owner, fake);
    repository = created.repository;
    reviewRef = created.review.reviewRef;
    const [order] = await repository.listOrders(owner, reviewRef);
    const [item] = await repository.listItems(owner, order.orderRef);
    rejectBetweenChecks = true;

    await assert.rejects(repository.decideItem(owner, {
      itemRef: item.itemRef,
      expectedVersion: item.version,
      clientActionId: 'blocked-after-concurrent-rejection',
      state: 'return',
      now: NOW,
    }), NotFoundError);
    assert.equal(rejectionTriggered, true, 'the owner rejection occurred after the initial state check');
    assert.deepEqual(repository.returnIntents(owner, item.itemRef), []);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM purchase_decision_history WHERE item_ref = ?').get(item.itemRef).count, 0);
    assert.equal((await repository.listOrders(owner, reviewRef))[0].reviewState, 'rejected');
  } finally {
    f.close();
  }
});

test('PR067 / PR069 / PR070 / PR071 — persist owner-reported merchant options, reviewed dates, and versioned explicit method selection', async () => {
  const f = fixture();
  try {
    const owner = f.principal(OWNER.userId);
    const { artifact, repository } = sourceAndRepository(f.db, owner);
    const review = await createOne(f.db, owner, repository, artifact.artifactId);
    const [order] = await repository.listOrders(owner, review.reviewRef);
    repository.confirmOrder(owner, { orderRef: order.orderRef, expectedVersion: order.version, clientActionId: 'confirm-return-001', now: NOW });
    const [item] = await repository.listItems(owner, order.orderRef);
    const decision = await repository.decideItem(owner, { itemRef: item.itemRef, expectedVersion: item.version, clientActionId: 'return-intent-001', state: 'return', now: NOW });
    const [intent] = repository.returnIntents(owner, item.itemRef);
    const workspace = await repository.returnWorkspace(owner);
    assert.equal(workspace.intents[0].intentRef, decision.returnIntentRef);
    assert.equal(workspace.sourceCoverage, 'unknown');
    assert.equal(workspace.externalActionsSubmitted, false);

    const options = [
      { methodId: 'ups-dropoff', name: 'UPS Drop-off', terms: 'Synthetic condition recorded by owner', kind: 'drop_off', network: 'UPS', feeMinor: null, feeCurrency: 'USD', packageRequired: true, labelRequired: true },
      { methodId: 'store-counter', name: 'Retail counter', kind: 'store_counter', network: 'Synthetic Network', feeMinor: 0, feeCurrency: 'USD', packageRequired: true, labelRequired: false },
    ];
    const retainedEvidence = cleanSyntheticEvidence(f.db, owner, 'application/pdf');
    const beforeRetention = await repository.returnWorkspace(owner);
    assert.equal(beforeRetention.evidenceArtifacts.some((artifact) => artifact.artifactId === retainedEvidence.artifactId), true,
      'the owner can select a clean active artifact before its retention state changes');
    markArtifactRetained(f.db, owner, retainedEvidence.artifactId);
    assert.equal(f.db.prepare('SELECT retention_state AS state FROM source_artifacts WHERE artifact_id = ?').get(retainedEvidence.artifactId).state, 'retained');
    const retainedWorkspace = await repository.returnWorkspace(owner);
    assert.equal(retainedWorkspace.evidenceArtifacts.some((artifact) => artifact.artifactId === retainedEvidence.artifactId), false,
      'retained artifacts stay out of the generic active evidence picker');
    const authorizationEvidence = retainedEvidence;
    assert.equal(f.db.prepare('SELECT retention_state FROM source_artifacts WHERE artifact_id = ?').get(authorizationEvidence.artifactId).retention_state, 'retained');
    const deadlineEvidence = cleanSyntheticEvidence(f.db, owner, 'application/pdf');
    await assert.rejects(repository.createReturnCase(owner, {
      intentRef: intent.intentRef, expectedItemVersion: item.version + 1, clientActionId: 'return-case-date-unreviewed',
      merchantReturnId: 'RMA-SYNTHETIC-001', methods: options, returnAuthorizedOn: '2026-11-25',
      returnAuthorizedEvidenceRef: authorizationEvidence.artifactId, now: NOW,
    }), /review the extracted return dates/);
    await assert.rejects(repository.createReturnCase(owner, {
      intentRef: intent.intentRef, expectedItemVersion: item.version + 1, clientActionId: 'return-case-date-no-evidence',
      merchantReturnId: 'RMA-SYNTHETIC-001', methods: options, returnCompletionDeadline: '2026-12-10',
      returnDatesReviewed: true, now: NOW,
    }), /requires its own clean evidence artifact/);
    await assert.rejects(repository.createReturnCase(owner, {
      intentRef: intent.intentRef, expectedItemVersion: item.version + 1, clientActionId: 'return-case-date-order-invalid',
      merchantReturnId: 'RMA-SYNTHETIC-001', methods: options,
      returnAuthorizedOn: '2026-12-11', returnAuthorizedEvidenceRef: authorizationEvidence.artifactId,
      returnCompletionDeadline: '2026-12-10', returnCompletionEvidenceRef: deadlineEvidence.artifactId,
      returnDatesReviewed: true, now: NOW,
    }), /cannot precede authorization/);
    const reported = await repository.createReturnCase(owner, {
      intentRef: intent.intentRef, expectedItemVersion: item.version + 1, clientActionId: 'return-case-0001',
      merchantReturnId: 'RMA-SYNTHETIC-001', methods: options,
      returnAuthorizedOn: '2026-11-25', returnAuthorizedEvidenceRef: authorizationEvidence.artifactId,
      returnCompletionDeadline: '2026-12-10', returnCompletionEvidenceRef: deadlineEvidence.artifactId,
      returnDatesReviewed: true, now: NOW,
    });
    assert.equal(reported.state, 'owner_reported');
    assert.equal(reported.evidenceStatus, 'owner_asserted');
    assert.equal(reported.externalActionSubmitted, false);
    assert.equal(reported.version, 2);
    const savedCaseEventCount = f.db.prepare('SELECT count(*) AS n FROM purchase_return_case_events WHERE case_ref = ?').get(reported.caseRef).n;
    const duplicate = await repository.createReturnCase(owner, {
      intentRef: intent.intentRef, expectedItemVersion: item.version + 1, clientActionId: 'return-case-0002',
      merchantReturnId: 'RMA-SYNTHETIC-CHANGED', methods: options,
      returnAuthorizedOn: '2026-11-26', returnAuthorizedEvidenceRef: authorizationEvidence.artifactId,
      returnCompletionDeadline: '2026-12-11', returnCompletionEvidenceRef: deadlineEvidence.artifactId,
      returnDatesReviewed: true, now: NOW,
    });
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.caseRef, reported.caseRef);
    assert.equal(duplicate.outcome, 'conflict', 'changed dates are explicitly reported as not applied');
    assert.equal(duplicate.datesApplied, false);
    const unchangedDuplicate = await repository.createReturnCase(owner, {
      intentRef: intent.intentRef, expectedItemVersion: item.version + 1, clientActionId: 'return-case-0003',
      merchantReturnId: 'RMA-SYNTHETIC-001', methods: options,
      returnAuthorizedOn: '2026-11-25', returnAuthorizedEvidenceRef: authorizationEvidence.artifactId,
      returnCompletionDeadline: '2026-12-10', returnCompletionEvidenceRef: deadlineEvidence.artifactId,
      returnDatesReviewed: true, now: NOW,
    });
    assert.equal(unchangedDuplicate.duplicate, true);
    assert.equal(unchangedDuplicate.outcome, 'unchanged', 'an identical date replay is distinguished from conflicting dates');
    assert.equal(unchangedDuplicate.datesApplied, false);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM purchase_return_case_events WHERE case_ref = ?').get(reported.caseRef).n, savedCaseEventCount,
      'duplicate attempts append no case events and cannot silently revise saved dates');
    const changedIdempotentReplay = await repository.createReturnCase(owner, {
      intentRef: intent.intentRef, expectedItemVersion: item.version + 1, clientActionId: 'return-case-0001',
      merchantReturnId: 'RMA-SYNTHETIC-001', methods: options,
      returnAuthorizedOn: '2026-11-26', returnAuthorizedEvidenceRef: authorizationEvidence.artifactId,
      returnCompletionDeadline: '2026-12-10', returnCompletionEvidenceRef: deadlineEvidence.artifactId,
      returnDatesReviewed: true, now: NOW,
    });
    assert.equal(changedIdempotentReplay.outcome, 'conflict', 'reusing an idempotency key with changed dates cannot masquerade as the original saved payload');
    assert.equal(changedIdempotentReplay.datesApplied, false);
    assert.equal(changedIdempotentReplay.replayed, true);
    const replayedCase = await repository.createReturnCase(owner, {
      intentRef: intent.intentRef, expectedItemVersion: item.version + 1, clientActionId: 'return-case-0001',
      merchantReturnId: 'RMA-SYNTHETIC-001', methods: options,
      returnAuthorizedOn: '2026-11-25', returnAuthorizedEvidenceRef: authorizationEvidence.artifactId,
      returnCompletionDeadline: '2026-12-10', returnCompletionEvidenceRef: deadlineEvidence.artifactId,
      returnDatesReviewed: true, now: NOW,
    });
    assert.equal(replayedCase.replayed, true);
    assert.equal(replayedCase.outcome, 'unchanged');
    assert.equal(replayedCase.version, reported.version);

    await assert.rejects(repository.selectReturnMethod(owner, {
      caseRef: reported.caseRef, expectedVersion: reported.version, clientActionId: 'return-method-bad', methodId: 'not-present', now: NOW,
    }), /not presented/);
    const selected = await repository.selectReturnMethod(owner, {
      caseRef: reported.caseRef, expectedVersion: reported.version, clientActionId: 'return-method-0001', methodId: 'store-counter', now: NOW,
    });
    const replayedSelection = await repository.selectReturnMethod(owner, {
      caseRef: reported.caseRef, expectedVersion: reported.version, clientActionId: 'return-method-0001', methodId: 'store-counter', now: NOW,
    });
    assert.equal(replayedSelection.replayed, true);
    assert.equal(replayedSelection.version, selected.version);
    assert.equal(selected.selectedMethodId, 'store-counter');
    assert.equal(selected.evidenceStatus, 'owner_asserted');
    assert.equal(selected.tripReady, false);
    const persistedWorkspace = await repository.returnWorkspace(owner);
    assert.deepEqual(persistedWorkspace.intents[0].returnCase.details.methods.map((method) => method.methodId), ['ups-dropoff', 'store-counter']);
    assert.equal(persistedWorkspace.intents[0].returnCase.details.methods[0].terms, 'Synthetic condition recorded by owner');
    assert.equal(persistedWorkspace.intents[0].returnCase.details.merchantReturnId, 'RMA-SYNTHETIC-001');
    assert.deepEqual(persistedWorkspace.intents[0].returnCase.details.returnDates, {
      authorizedOn: { date: '2026-11-25', evidenceArtifactRef: authorizationEvidence.artifactId, evidenceStatus: 'owner_asserted', sourceFactStatus: 'unverified', datePrecision: 'date_only', timezone: null, ownerReviewedAt: NOW },
      completionDeadline: { date: '2026-12-10', evidenceArtifactRef: deadlineEvidence.artifactId, evidenceStatus: 'owner_asserted', sourceFactStatus: 'unverified', datePrecision: 'date_only', timezone: null, ownerReviewedAt: NOW },
    });
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM purchase_return_case_events WHERE case_ref = ?').get(reported.caseRef).n, 2);
    const stored = f.db.prepare('SELECT encrypted_details_json FROM purchase_return_cases WHERE case_ref = ?').get(reported.caseRef).encrypted_details_json;
    assert.equal(stored.includes('RMA-SYNTHETIC-001'), false, 'merchant return reference stays inside the encrypted envelope');
    assert.equal(stored.includes('2026-11-25'), false, 'authorization date stays inside the encrypted envelope');
    assert.equal(stored.includes('UPS Drop-off'), false, 'merchant method details stay inside the encrypted envelope');
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM purchase_return_intents WHERE external_action_submitted != 0 OR merchant_return_ref IS NOT NULL').get().n, 0);
    const selectedLabelMethod = await repository.selectReturnMethod(owner, {
      caseRef: reported.caseRef, expectedVersion: selected.version, clientActionId: 'return-method-label', methodId: 'ups-dropoff', now: NOW,
    });
    await assert.rejects(repository.createReturnPackage(owner, {
      caseRef: reported.caseRef, expectedVersion: selectedLabelMethod.version, clientActionId: 'csv-is-not-a-label',
      methodId: 'ups-dropoff', labelArtifactRef: artifact.artifactId, now: NOW,
    }), /PDF, PNG, or JPEG/);
  } finally { f.close(); }
});

test('PR109 / PR110 / PR111 / PR113 / PR124 — package checklist, receipt reference, and tracking correction stay owner-asserted', async () => {
  const f = fixture();
  try {
    const owner = f.principal(OWNER.userId);
    const { artifact, repository } = sourceAndRepository(f.db, owner);
    const receiptArtifact = cleanSyntheticEvidence(f.db, owner, 'image/jpeg');
    const review = await createOne(f.db, owner, repository, artifact.artifactId);
    const [order] = await repository.listOrders(owner, review.reviewRef);
    repository.confirmOrder(owner, { orderRef: order.orderRef, expectedVersion: order.version, clientActionId: 'confirm-return-002', now: NOW });
    const [item] = await repository.listItems(owner, order.orderRef);
    await repository.decideItem(owner, { itemRef: item.itemRef, expectedVersion: item.version, clientActionId: 'return-intent-002', state: 'return', now: NOW });
    const [intent] = repository.returnIntents(owner, item.itemRef);
    const reported = await repository.createReturnCase(owner, {
      intentRef: intent.intentRef, expectedItemVersion: item.version + 1, clientActionId: 'return-case-0003',
      methods: [{ methodId: 'owner-method', name: 'Owner entered method', kind: 'drop_off', feeMinor: null, feeCurrency: 'USD', packageRequired: true, labelRequired: false }], now: NOW,
    });
    const selected = await repository.selectReturnMethod(owner, {
      caseRef: reported.caseRef, expectedVersion: reported.version, clientActionId: 'return-method-0002', methodId: 'owner-method', now: NOW,
    });
    const created = await repository.createReturnPackage(owner, {
      caseRef: reported.caseRef, expectedVersion: selected.version, clientActionId: 'return-package-0001',
      methodId: 'owner-method', trackingNumber: 'SYN-TRACK-ORIGINAL', now: NOW,
    });
    assert.equal(created.state, 'unprepared');
    assert.equal(created.evidenceStatus, 'owner_asserted');
    assert.equal(created.tripReady, false);
    const replayedPackage = await repository.createReturnPackage(owner, {
      caseRef: reported.caseRef, expectedVersion: selected.version, clientActionId: 'return-package-0001',
      methodId: 'owner-method', trackingNumber: 'SYN-TRACK-ORIGINAL', now: NOW,
    });
    assert.equal(replayedPackage.replayed, true);
    assert.equal(replayedPackage.packageRef, created.packageRef);
    await assert.rejects(repository.recordReturnPackageEvent(owner, {
      packageRef: created.packageRef, expectedVersion: created.packageVersion, clientActionId: 'carrier-assertion-bad', nextState: 'accepted_evidenced', now: NOW,
    }), /Unsupported package event/);

    const packed = await repository.recordReturnPackageEvent(owner, { packageRef: created.packageRef, expectedVersion: 1, clientActionId: 'package-packed-01', nextState: 'packed', now: NOW });
    const loaded = await repository.recordReturnPackageEvent(owner, { packageRef: created.packageRef, expectedVersion: packed.version, clientActionId: 'package-loaded-01', nextState: 'loaded', now: NOW });
    const handedOver = await repository.recordReturnPackageEvent(owner, { packageRef: created.packageRef, expectedVersion: loaded.version, clientActionId: 'package-dropoff-01', nextState: 'handed_over_asserted', now: NOW });
    await assert.rejects(repository.recordReturnPackageEvent(owner, {
      packageRef: created.packageRef, expectedVersion: handedOver.version, clientActionId: 'csv-is-not-a-receipt-photo', nextState: 'receipt_attached', evidenceArtifactRef: artifact.artifactId, now: NOW,
    }), /PDF, PNG, or JPEG/);
    const receipt = await repository.recordReturnPackageEvent(owner, {
      packageRef: created.packageRef, expectedVersion: handedOver.version, clientActionId: 'package-receipt-01', nextState: 'receipt_attached', evidenceArtifactRef: receiptArtifact.artifactId, now: NOW,
    });
    assert.equal(receipt.state, 'receipt_attached');
    assert.equal(receipt.carrierAcceptance, 'unknown');
    assert.equal(receipt.evidenceStatus, 'owner_asserted');
    const corrected = await repository.recordReturnPackageEvent(owner, {
      packageRef: created.packageRef, expectedVersion: receipt.version, clientActionId: 'package-tracking-correction',
      nextState: 'tracking_corrected', trackingNumber: 'SYN-TRACK-CORRECTED', evidenceArtifactRef: receiptArtifact.artifactId, now: NOW,
    });
    const replayedCorrection = await repository.recordReturnPackageEvent(owner, {
      packageRef: created.packageRef, expectedVersion: receipt.version, clientActionId: 'package-tracking-correction',
      nextState: 'tracking_corrected', trackingNumber: 'SYN-TRACK-CORRECTED', evidenceArtifactRef: receiptArtifact.artifactId, now: NOW,
    });
    assert.equal(replayedCorrection.replayed, true);
    assert.equal(replayedCorrection.version, corrected.version);
    assert.equal(corrected.state, 'receipt_attached');
    assert.equal(corrected.evidenceStatus, 'owner_asserted');

    const packageRow = f.db.prepare('SELECT encrypted_details_json, state FROM purchase_return_packages WHERE package_ref = ?').get(created.packageRef);
    assert.equal(packageRow.state, 'receipt_attached');
    assert.equal(packageRow.encrypted_details_json.includes('SYN-TRACK-ORIGINAL'), false);
    assert.equal(packageRow.encrypted_details_json.includes('SYN-TRACK-CORRECTED'), false);
    const workspace = await repository.returnWorkspace(owner);
    const savedPackage = workspace.intents[0].returnCase.packages[0];
    assert.equal(savedPackage.details.trackingNumber, 'SYN-TRACK-CORRECTED');
    assert.deepEqual(savedPackage.details.trackingHistory.map((entry) => entry.trackingNumber), ['SYN-TRACK-ORIGINAL', 'SYN-TRACK-CORRECTED']);
    assert.deepEqual(savedPackage.details.trackingHistory.map((entry) => entry.active), [false, true]);
    assert.equal(savedPackage.details.receiptArtifactRefs[0], receiptArtifact.artifactId);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM purchase_return_package_events WHERE package_ref = ?').get(created.packageRef).n, 5);
    assert.throws(() => f.db.prepare('UPDATE purchase_return_package_events SET event_kind = event_kind WHERE package_ref = ?').run(created.packageRef), /append-only/);

    await assert.rejects(repository.recordReturnPackageEvent(f.principal('user_member_001'), {
      packageRef: created.packageRef, expectedVersion: corrected.version, clientActionId: 'other-member-edit', nextState: 'exception', now: NOW,
    }), NotFoundError);
    const foreignHousehold = createHousehold(f.db, { ownerUserId: 'user_other_owner_001', displayName: 'Other synthetic home', now: NOW });
    const foreignOwner = resolvePrincipal(f.db, { userId: foreignHousehold.ownerUserId, householdId: foreignHousehold.householdId });
    assert.deepEqual((await repository.returnWorkspace(foreignOwner)).intents, [], 'a different household cannot discover private return intents');
    await assert.rejects(repository.recordReturnPackageEvent(foreignOwner, {
      packageRef: created.packageRef, expectedVersion: corrected.version, clientActionId: 'foreign-household', nextState: 'exception', now: NOW,
    }), NotFoundError);
  } finally { f.close(); }
});

test('PR071 — return case creation rechecks the current item decision after asynchronous evidence encryption', async () => {
  const f = fixture();
  try {
    const owner = f.principal(OWNER.userId);
    const base = sourceAndRepository(f.db, owner);
    const review = await createOne(f.db, owner, base.repository, base.artifact.artifactId);
    const [order] = await base.repository.listOrders(owner, review.reviewRef);
    base.repository.confirmOrder(owner, { orderRef: order.orderRef, expectedVersion: order.version, clientActionId: 'date-race-confirm-01', now: NOW });
    const [item] = await base.repository.listItems(owner, order.orderRef);
    let resumeCaseEncryption;
    let notifyCaseEncryptionStarted;
    const caseEncryptionStarted = new Promise((resolve) => { notifyCaseEncryptionStarted = resolve; });
    const caseEncryptionGate = new Promise((resolve) => { resumeCaseEncryption = resolve; });
    let pauseCaseEncryption = true;
    const gatedCryptor = {
      async sealJson(value, context) {
        if (pauseCaseEncryption && context.purpose === 'purchase_return_case') {
          pauseCaseEncryption = false;
          notifyCaseEncryptionStarted();
          await caseEncryptionGate;
        }
        return base.fake.cryptor.sealJson(value, context);
      },
      openJson: (envelope, context) => base.fake.cryptor.openJson(envelope, context),
    };
    const repository = createPurchaseRepository(f.db, gatedCryptor);
    const decision = await repository.decideItem(owner, {
      itemRef: item.itemRef, expectedVersion: item.version, clientActionId: 'date-race-return-01', state: 'return', now: NOW,
    });
    const [intent] = repository.returnIntents(owner, item.itemRef);
    assert.equal(intent.intentRef, decision.returnIntentRef);
    const pendingCase = repository.createReturnCase(owner, {
      intentRef: intent.intentRef, expectedItemVersion: item.version + 1, clientActionId: 'date-race-case-01',
      methods: [{ methodId: 'race-method', name: 'Synthetic owner-presented mail', kind: 'mail', packageRequired: true, labelRequired: false }], now: NOW,
    });
    await caseEncryptionStarted;
    const currentItem = (await repository.listItems(owner, order.orderRef))[0];
    const supersedingDecision = await repository.decideItem(owner, {
      itemRef: item.itemRef, expectedVersion: currentItem.version, clientActionId: 'date-race-keep-01', state: 'keep', now: NOW,
    });
    assert.equal(supersedingDecision.decisionState, 'keep');
    resumeCaseEncryption();
    await assert.rejects(pendingCase, (error) => error instanceof NotFoundError || error instanceof ConflictError);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM purchase_return_cases WHERE intent_ref = ?').get(intent.intentRef).count, 0);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM purchase_return_case_events').get().count, 0,
      'a stale create after item intent changes persists neither case nor event');
  } finally { f.close(); }
});

test('PR098 / PR101 / PR104 — trip assignment requires explicit sharing, infeasible routes stay unknown, and Return Mode rechecks the exact private artifact expiry/retention', async () => {
  const f = fixture();
  try {
    const owner = f.principal(OWNER.userId);
    const assignee = f.principal('user_member_001');
    const foreignMember = f.principal('user_admin_001');
    const { artifact, repository } = sourceAndRepository(f.db, owner);
    const label = cleanSyntheticEvidence(f.db, owner, 'image/png');
    const review = await createOne(f.db, owner, repository, artifact.artifactId);
    const [order] = await repository.listOrders(owner, review.reviewRef);
    repository.confirmOrder(owner, { orderRef: order.orderRef, expectedVersion: order.version, clientActionId: 'trip-order-confirm-01', now: NOW });
    const [item] = await repository.listItems(owner, order.orderRef);
    await repository.decideItem(owner, { itemRef: item.itemRef, expectedVersion: item.version, clientActionId: 'trip-item-return-01', state: 'return', now: NOW });
    const [intent] = repository.returnIntents(owner, item.itemRef);
    const reported = await repository.createReturnCase(owner, {
      intentRef: intent.intentRef, expectedItemVersion: item.version + 1, clientActionId: 'trip-case-create-01',
      merchantReturnId: 'SYN-RMA-TRIP-01', methods: [{ methodId: 'owner-drop', name: 'Owner-reported drop-off', kind: 'drop_off', feeMinor: null, feeCurrency: 'USD', packageRequired: true, labelRequired: true }], now: NOW,
    });
    const selected = await repository.selectReturnMethod(owner, { caseRef: reported.caseRef, expectedVersion: reported.version, clientActionId: 'trip-method-select-01', methodId: 'owner-drop', now: NOW });
    const createdPackage = await repository.createReturnPackage(owner, {
      caseRef: reported.caseRef, expectedVersion: selected.version, clientActionId: 'trip-package-create-01',
      methodId: 'owner-drop', labelArtifactRef: label.artifactId, labelValidUntil: '2026-12-01T23:59:00-06:00', now: NOW,
    });
    await assert.rejects(repository.createReturnPackage(owner, {
      caseRef: reported.caseRef, expectedVersion: selected.version, clientActionId: 'trip-package-invalid-expiry',
      methodId: 'owner-drop', labelArtifactRef: label.artifactId, labelValidUntil: '2026-02-31T25:00:00Z', now: NOW,
    }), /exact RFC 3339 timestamp/, 'invalid calendar values and times cannot become a valid label expiry');

    await assert.rejects(repository.saveReturnTripPlan(assignee, {
      clientActionId: 'trip-not-owner', packageRefs: [createdPackage.packageRef], plannedDate: '2026-11-30', currency: 'USD',
      assigneeUserId: 'user_member_001', shareConfirmed: true, now: NOW,
    }), NotFoundError, 'an assignee cannot create a plan around another member’s private return package');
    await assert.rejects(repository.saveReturnTripPlan(owner, {
      clientActionId: 'trip-share-unconfirmed', packageRefs: [createdPackage.packageRef], plannedDate: '2026-11-30', currency: 'USD',
      assigneeUserId: 'user_member_001', shareConfirmed: false, now: NOW,
    }), /Explicit owner confirmation/);

    const createPlanInput = {
      clientActionId: 'trip-create-001', packageRefs: [createdPackage.packageRef], plannedDate: '2026-11-30', currency: 'USD',
      assigneeUserId: 'user_member_001', shareConfirmed: true, now: NOW,
    };
    const concurrentCreates = await Promise.all([
      repository.saveReturnTripPlan(owner, createPlanInput),
      repository.saveReturnTripPlan(owner, createPlanInput),
    ]);
    const plan = concurrentCreates[0];
    assert.equal(concurrentCreates[0].tripRef, concurrentCreates[1].tripRef, 'concurrent retries with the same action ID converge on one trip');
    assert.equal(concurrentCreates.filter((result) => result.replayed === true).length, 1, 'one concurrent create is persisted and the other replays');
    const replayedPlan = await repository.saveReturnTripPlan(owner, {
      ...createPlanInput,
    });
    assert.equal(replayedPlan.tripRef, plan.tripRef, 'retrying the same create action does not create a second plan');
    assert.equal(replayedPlan.replayed, true);
    assert.equal(replayedPlan.version, plan.version, 'replay reports the current version including the record grant');
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM purchase_return_trip_plans WHERE owner_id = ?').get(owner.userId).n, 1);
    assert.equal(plan.state, 'planned');
    assert.equal(plan.externalActionSubmitted, false);
    assert.ok(plan.version > 2, 'record-grant version is reflected after the owner explicitly assigns a member');
    const storedTrip = f.db.prepare('SELECT encrypted_details_json FROM purchase_return_trip_plans WHERE trip_ref = ?').get(plan.tripRef);
    assert.equal(storedTrip.encrypted_details_json.includes('SYNTHETIC PRIVATE TRAVEL KETTLE'), false, 'item descriptions remain in the encrypted trip plan envelope');
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM purchase_return_trip_packages WHERE trip_ref = ? AND assignment_state = \'assigned\'').get(plan.tripRef).n, 1);
    assert.throws(() => f.db.prepare('UPDATE purchase_return_trip_events SET event_kind = event_kind WHERE trip_ref = ?').run(plan.tripRef), /append-only/);

    const ownerWorkspace = await repository.returnTripWorkspace(owner);
    const ownerPlan = ownerWorkspace.plans.find((candidate) => candidate.tripRef === plan.tripRef);
    assert.ok(ownerPlan);
    assert.equal(ownerPlan.routeAssessment.state, 'no_feasible_plan');
    assert.deepEqual(ownerPlan.routeAssessment.feasibleStops, [], 'owner-reported options and absent exact location/deadline evidence never produce a feasible stop');
    assert.equal(ownerPlan.routeAssessment.blockers.length, 1, 'the existing planner reports no feasible candidate without verified location evidence');
    assert.equal(ownerPlan.routeAssessment.blockers[0].reason, 'No verified authorized route candidate');
    assert.equal(ownerPlan.canOpenMode, true);

    const memberWorkspace = await repository.returnTripWorkspace(assignee);
    const assignedPlan = memberWorkspace.plans.find((candidate) => candidate.tripRef === plan.tripRef);
    assert.ok(assignedPlan, 'the explicit record grant exposes only the assigned trip');
    assert.equal(assignedPlan.canAcknowledge, true);
    assert.equal(assignedPlan.canOpenMode, false, 'assignment does not grant access to the owner-private package artifact');
    assert.equal((await repository.returnTripWorkspace(foreignMember)).plans.some((candidate) => candidate.tripRef === plan.tripRef), false);
    const ack = await repository.acknowledgeReturnTrip(assignee, { tripRef: plan.tripRef, expectedVersion: assignedPlan.version, clientActionId: 'trip-ack-001', now: NOW });
    assert.equal(ack.acknowledged, true);
    assert.equal(ack.externalActionSubmitted, false);
    assert.equal((await repository.acknowledgeReturnTrip(assignee, { tripRef: plan.tripRef, expectedVersion: assignedPlan.version, clientActionId: 'trip-ack-001', now: NOW })).replayed, true);

    const mode = await repository.returnModeArtifact(owner, plan.tripRef, createdPackage.packageRef, NOW);
    assert.equal(mode.artifactId, label.artifactId);
    assert.equal(mode.mimeType, 'image/png');
    assert.equal(mode.expiryState, 'owner_asserted_unexpired');
    assert.equal(mode.validUntil, '2026-12-02T05:59:00.000Z');
    await assert.rejects(repository.returnModeArtifact(owner, plan.tripRef, createdPackage.packageRef, '2026-12-02T05:59:00.000Z'), NotFoundError, 'the exact stated label expiry closes Return Mode at its boundary');
    await assert.rejects(repository.returnModeArtifact(assignee, plan.tripRef, createdPackage.packageRef, NOW), NotFoundError, 'the assignee cannot read the private owner artifact');

    for (const userId of [OWNER.userId, assignee.userId]) {
      f.db.prepare(`INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 0, ?, ?)`).run(userId, userId, `${userId}@example.test`, NOW, NOW);
    }
    const ownerSession = { user: { id: OWNER.userId }, session: { id: 'session-trip-owner' } };
    const assigneeSession = { user: { id: assignee.userId }, session: { id: 'session-trip-assignee' } };
    for (const session of [ownerSession, assigneeSession]) {
      f.db.prepare(`INSERT INTO session (id, expiresAt, token, createdAt, updatedAt, userId) VALUES (?, ?, ?, ?, ?, ?)`).run(session.session.id, '2026-12-03T12:00:00.000Z', `synthetic-${session.session.id}`, NOW, NOW, session.user.id);
      bindSessionHousehold(f.db, session, owner.householdId, { now: NOW });
    }
    const sessions = new Map([['trip-owner-cookie', ownerSession], ['trip-assignee-cookie', assigneeSession]]);
    const runtime = {
      auth: { api: { getSession: async ({ headers }) => sessions.get(headers.get('cookie')) ?? null } },
      db: f.db, settings: { origin: 'https://family.test' }, purchaseRepository: repository,
    };
    const anonymous = await getPurchaseTripWorkspace(runtime, new Request('https://family.test/api/v1/purchases/trips'));
    assert.equal(anonymous.status, 401);
    const sharedTrip = await getPurchaseTripWorkspace(runtime, new Request('https://family.test/api/v1/purchases/trips', { headers: { cookie: 'trip-assignee-cookie' } }));
    assert.equal(sharedTrip.status, 200);
    assert.equal((await sharedTrip.json()).plans[0].tripRef, plan.tripRef, 'only the explicitly assigned member can read this shared trip');
    const csrf = await savePurchaseTripPlan(runtime, new Request('https://family.test/api/v1/purchases/trips', {
      method: 'POST', headers: { origin: 'https://attacker.test', 'content-type': 'application/json', cookie: 'trip-owner-cookie' }, body: '{}',
    }));
    assert.equal(csrf.status, 403);

    markArtifactOwnerDeleted(f.db, owner, label.artifactId);
    await assert.rejects(repository.returnModeArtifact(owner, plan.tripRef, createdPackage.packageRef, NOW), NotFoundError, 'a deleted original is no longer available in Return Mode');

    const beforeCancel = (await repository.returnTripWorkspace(owner)).plans.find((candidate) => candidate.tripRef === plan.tripRef);
    const cancelled = await repository.transitionReturnTrip(owner, { tripRef: plan.tripRef, expectedVersion: beforeCancel.version, clientActionId: 'trip-cancel-001', nextState: 'cancelled', now: NOW });
    assert.equal(cancelled.state, 'cancelled');
    assert.equal((await repository.returnTripWorkspace(assignee)).plans.some((candidate) => candidate.tripRef === plan.tripRef), false, 'cancelling the trip revokes the assignee grant');
    await assert.rejects(repository.returnModeArtifact(owner, plan.tripRef, createdPackage.packageRef, NOW), NotFoundError);
  } finally { f.close(); }
});

test('PR126 / PR127 / PR135 — owner refund expectation is encrypted, idempotent, and keeps merchant and bank timing unknown', async () => {
  const f = fixture();
  const resolver = createKeyResolver({ activeKeyId: 'refund-test-v1', keys: { 'refund-test-v1': Buffer.alloc(32, 0x73) } });
  const crypto = createPayloadCryptor({ activeKeyId: resolver.activeKeyId, resolveKey: (keyId) => resolver.resolveKey(keyId) });
  try {
    const owner = f.principal(OWNER.userId);
    const { artifact } = sourceAndRepository(f.db, owner);
    const repository = createPurchaseRepository(f.db, crypto);
    const refundEvidence = cleanSyntheticEvidence(f.db, owner, 'application/pdf');
    const source = await prepareRefundCase(f.db, owner, repository, artifact.artifactId, 'expect');
    const input = {
      caseRef: source.caseRef, clientActionId: 'refund-expectation-001', tenderKind: 'cash_card', tenderId: 'synthetic-tender-ref',
      currency: 'USD', expectedGrossMinor: 10_000, confirmedDeductionMinor: 2_000,
      merchantReturnId: 'SYN-RMA-expect', sourceTransactionId: 'SYN-ORIGINAL-PURCHASE-TXN',
      sourceEvidenceRef: refundEvidence.artifactId, now: NOW,
    };
    const created = await repository.createRefundExpectation(owner, input);
    const replay = await repository.createRefundExpectation(owner, input);
    assert.equal(created.duplicate, false);
    assert.equal(created.version, 2);
    assert.equal(replay.duplicate, true);
    assert.equal(replay.expectationRef, created.expectationRef);
    await assert.rejects(repository.createRefundExpectation(owner, { ...input, expectedGrossMinor: 10_100 }), ConflictError);

    const row = f.db.prepare('SELECT encrypted_details_json FROM purchase_refund_expectations WHERE expectation_ref = ?').get(created.expectationRef);
    assert.equal(row.encrypted_details_json.includes('SYN-ORIGINAL-PURCHASE-TXN'), false);
    assert.equal(row.encrypted_details_json.includes('SYN-RMA-expect'), false);
    const storedEnvelope = parseEnvelope(row.encrypted_details_json);
    assert.equal(storedEnvelope.keyId, 'refund-test-v1');
    const expectationColumns = f.db.prepare('PRAGMA table_info(purchase_refund_expectations)').all().map((column) => column.name);
    assert.equal(expectationColumns.some((column) => /amount|currency|tender_id|merchant_return_id|source_transaction_id|occurred_at/i.test(column)), false, 'financial values and source identifiers have no plaintext columns');
    assert.throws(() => f.db.prepare('UPDATE purchase_refund_expectations SET encrypted_details_json = encrypted_details_json WHERE expectation_ref = ?').run(created.expectationRef), /append-only/);
    assert.throws(() => f.db.prepare('DELETE FROM purchase_refund_expectations WHERE expectation_ref = ?').run(created.expectationRef), /append-only/);
    const workspace = await repository.refundWorkspace(owner);
    const expectation = workspace.expectations[0];
    assert.equal(expectation.expectedGrossMinor, 10_000);
    assert.equal(expectation.confirmedDeductionMinor, 2_000);
    assert.equal(workspace.reconciliation.expectations[0].expectedNetMinor, 8_000);
    assert.equal(expectation.processingDeadline.state, 'unknown');
    assert.equal(expectation.processingDeadline.date, null);
    assert.match(expectation.processingDeadline.reason, /No item-specific/);
    assert.equal(workspace.unknownFacts[0].refundTiming, 'unknown');
    assert.equal(workspace.sourceCoverage, 'owner_reported_only');
    assert.equal(workspace.externalActionsSubmitted, false);
    const outbox = f.db.prepare("SELECT event_type, payload_json FROM event_outbox WHERE subject_ref = ? ORDER BY recorded_at").all(created.expectationRef);
    assert.deepEqual(outbox.map((event) => event.event_type), ['purchases.refund.expectation_reported']);
    assert.equal(outbox[0].payload_json.includes('10000'), false, 'outbox carries references/status only, never refund principal');
    await assert.rejects(repository.reportRefundObservation(f.principal('user_member_001'), {
      expectationRef: created.expectationRef, clientActionId: 'foreign-refund-obs-001', kind: 'financial_posted', amountMinor: 8_000, currency: 'USD', sourceEvidenceRef: refundEvidence.artifactId,
    }), NotFoundError);
    assert.deepEqual((await repository.refundWorkspace(f.principal('user_member_001'))).expectations, []);
  } finally {
    destroyKeyResolver(resolver);
    f.close();
  }
});

test('CX026 — refund expectation and command receipt roll back together when its transactional outbox write fails', async () => {
  const f = fixture();
  try {
    const owner = f.principal(OWNER.userId);
    const { artifact, repository } = sourceAndRepository(f.db, owner);
    const source = await prepareRefundCase(f.db, owner, repository, artifact.artifactId, 'outbox-atomic');
    const before = {
      expectations: f.db.prepare("SELECT COUNT(*) AS count FROM purchase_refund_expectations WHERE case_ref = ?").get(source.caseRef).count,
      entities: f.db.prepare("SELECT COUNT(*) AS count FROM entity_registry WHERE module_id = 'purchases' AND entity_type = 'purchase_refund_expectation'").get().count,
      events: f.db.prepare("SELECT COUNT(*) AS count FROM event_outbox WHERE event_type LIKE 'purchases.refund.%'").get().count,
      audits: f.db.prepare("SELECT COUNT(*) AS count FROM audit_events WHERE action = 'purchases.refund.expectation_reported'").get().count,
      receipts: f.db.prepare("SELECT COUNT(*) AS count FROM command_receipts WHERE client_action_id = 'refund-outbox-atomic-01'").get().count,
    };
    f.db.exec(`CREATE TRIGGER reject_refund_outbox_for_atomicity_test
      BEFORE INSERT ON event_outbox
      WHEN NEW.event_type LIKE 'purchases.refund.%'
      BEGIN SELECT RAISE(ABORT, 'synthetic_outbox_failure'); END`);

    await assert.rejects(repository.createRefundExpectation(owner, {
      caseRef: source.caseRef, clientActionId: 'refund-outbox-atomic-01', tenderKind: 'cash_card',
      tenderId: 'synthetic-tender-ref', currency: 'USD', expectedGrossMinor: 10_000,
      confirmedDeductionMinor: 2_000, merchantReturnId: 'SYN-RMA-outbox-atomic', now: NOW,
    }), /synthetic_outbox_failure/);

    assert.deepEqual({
      expectations: f.db.prepare("SELECT COUNT(*) AS count FROM purchase_refund_expectations WHERE case_ref = ?").get(source.caseRef).count,
      entities: f.db.prepare("SELECT COUNT(*) AS count FROM entity_registry WHERE module_id = 'purchases' AND entity_type = 'purchase_refund_expectation'").get().count,
      events: f.db.prepare("SELECT COUNT(*) AS count FROM event_outbox WHERE event_type LIKE 'purchases.refund.%'").get().count,
      audits: f.db.prepare("SELECT COUNT(*) AS count FROM audit_events WHERE action = 'purchases.refund.expectation_reported'").get().count,
      receipts: f.db.prepare("SELECT COUNT(*) AS count FROM command_receipts WHERE client_action_id = 'refund-outbox-atomic-01'").get().count,
    }, before, 'the committed source record, command receipt, audit, entity version, and publication event share one transaction');
  } finally { f.close(); }
});

test('PR128 / PR130 / PR134 / CX003 — owner-posted partial refund needs evidence, source identity stays private, and replay does not double count', async () => {
  const f = fixture();
  const resolver = createKeyResolver({ activeKeyId: 'refund-post-test-v1', keys: { 'refund-post-test-v1': Buffer.alloc(32, 0x74) } });
  const crypto = createPayloadCryptor({ activeKeyId: resolver.activeKeyId, resolveKey: (keyId) => resolver.resolveKey(keyId) });
  try {
    const owner = f.principal(OWNER.userId);
    const { artifact } = sourceAndRepository(f.db, owner);
    const repository = createPurchaseRepository(f.db, crypto);
    const evidence = cleanSyntheticEvidence(f.db, owner, 'image/png');
    const source = await prepareRefundCase(f.db, owner, repository, artifact.artifactId, 'posted');
    const expected = await repository.createRefundExpectation(owner, {
      caseRef: source.caseRef, clientActionId: 'refund-expectation-posted', tenderKind: 'cash_card', tenderId: 'synthetic-tender-card',
      currency: 'USD', expectedGrossMinor: 10_000, confirmedDeductionMinor: 0, merchantReturnId: 'SYN-RMA-posted', now: NOW,
    });
    const pending = await repository.reportRefundObservation(owner, {
      expectationRef: expected.expectationRef, clientActionId: 'refund-pending-unknown', kind: 'pending_financial', amountMinor: null,
      currency: 'USD', sourceId: null, sourceAccountId: null, sourceTransactionId: null, occurredAt: null, now: NOW,
    });
    assert.equal(pending.sourceIdentityState, 'unknown');
    let workspace = await repository.refundWorkspace(owner);
    assert.equal(workspace.reconciliation.expectations[0].postedNetMinor, 0, 'pending is not financial receipt');
    assert.equal(workspace.reconciliation.unknownObservationAmountCount, 1);

    const reportInput = {
      expectationRef: expected.expectationRef, clientActionId: 'refund-posted-80-dollars', kind: 'financial_posted', amountMinor: 8_000,
      currency: 'USD', occurredOn: '2026-11-24', occurredTimezone: 'America/Chicago', sourceId: 'synthetic-bank-csv',
      sourceAccountId: 'synthetic-private-source', sourceTransactionId: 'SYN-REFUND-TXN-80', merchantReturnId: 'SYN-RMA-posted',
      tenderId: 'synthetic-tender-card', sourceEvidenceRef: evidence.artifactId, now: NOW,
    };
    const posted = await repository.reportRefundObservation(owner, reportInput);
    const replay = await repository.reportRefundObservation(owner, reportInput);
    assert.equal(posted.duplicate, false);
    assert.equal(posted.version, 2);
    assert.equal(replay.duplicate, true);
    assert.equal(replay.observationRef, posted.observationRef);
    await assert.rejects(repository.reportRefundObservation(owner, { ...reportInput, amountMinor: 8_100 }), ConflictError);
    const observationRow = f.db.prepare('SELECT encrypted_details_json, source_identity_sha256 FROM purchase_refund_observations WHERE observation_ref = ?').get(posted.observationRef);
    assert.equal(observationRow.encrypted_details_json.includes('SYN-REFUND-TXN-80'), false);
    assert.equal(observationRow.encrypted_details_json.includes('synthetic-private-source'), false);
    assert.equal(observationRow.source_identity_sha256.length, 64);
    workspace = await repository.refundWorkspace(owner);
    const observed = workspace.observations.find((item) => item.id === posted.observationRef);
    assert.equal(observed.occurredAt, null, 'date-only input is not coerced to midnight UTC');
    assert.equal(observed.occurredOn, '2026-11-24');
    assert.equal(observed.occurredTimezone, 'America/Chicago');

    const allocationEvidence = cleanSyntheticEvidence(f.db, owner, 'application/pdf');
    const allocated = await repository.allocateRefund(owner, {
      expectationRef: expected.expectationRef, observationRef: posted.observationRef, expectedVersion: posted.version,
      clientActionId: 'refund-allocation-confirm', amountMinor: 8_000, currency: 'USD', matchBasis: 'merchant_return_id',
      confirmedByOwner: true, evidenceArtifactRef: allocationEvidence.artifactId, now: NOW,
    });
    const allocationReplay = await repository.allocateRefund(owner, {
      expectationRef: expected.expectationRef, observationRef: posted.observationRef, expectedVersion: posted.version,
      clientActionId: 'refund-allocation-confirm', amountMinor: 8_000, currency: 'USD', matchBasis: 'merchant_return_id',
      confirmedByOwner: true, evidenceArtifactRef: allocationEvidence.artifactId, now: NOW,
    });
    assert.equal(allocated.revision, 1);
    assert.equal(allocationReplay.replayed, true);
    await assert.rejects(repository.allocateRefund(owner, {
      expectationRef: expected.expectationRef, observationRef: posted.observationRef, expectedVersion: posted.version,
      clientActionId: 'refund-allocation-confirm', amountMinor: 7_900, currency: 'USD', matchBasis: 'merchant_return_id',
      confirmedByOwner: true, evidenceArtifactRef: allocationEvidence.artifactId, now: NOW,
    }), ConflictError, 'reusing the same idempotency key with a different allocation conflicts');
    workspace = await repository.refundWorkspace(owner);
    assert.deepEqual({ state: workspace.reconciliation.expectations[0].state, expected: workspace.reconciliation.expectations[0].expectedNetMinor,
      posted: workspace.reconciliation.expectations[0].postedNetMinor, unresolved: workspace.reconciliation.expectations[0].unresolvedMinor,
      gain: workspace.reconciliation.incrementalGainMinor }, { state: 'partial', expected: 10_000, posted: 8_000, unresolved: 2_000, gain: 0 });
    assert.equal(workspace.reconciliation.cashPrincipalPostedMinor, 8_000);
    assert.equal(f.db.prepare("SELECT count(*) AS n FROM purchase_refund_allocations WHERE expectation_ref = ?").get(expected.expectationRef).n, 1);
    const allocationEvent = f.db.prepare("SELECT event_type, payload_json FROM event_outbox WHERE event_type = 'purchases.refund.allocation_confirmed'").get();
    assert.ok(allocationEvent);
    assert.equal(allocationEvent.payload_json.includes('8000'), false);
    assert.equal(workspace.externalActionsSubmitted, false);
  } finally {
    destroyKeyResolver(resolver);
    f.close();
  }
});

test('PR131 / PR133 / PR149 — duplicate source transactions are disputed; full advance refund reversal reopens the amount', async () => {
  const f = fixture();
  const resolver = createKeyResolver({ activeKeyId: 'refund-reversal-test-v1', keys: { 'refund-reversal-test-v1': Buffer.alloc(32, 0x75) } });
  const crypto = createPayloadCryptor({ activeKeyId: resolver.activeKeyId, resolveKey: (keyId) => resolver.resolveKey(keyId) });
  try {
    const owner = f.principal(OWNER.userId);
    const { artifact } = sourceAndRepository(f.db, owner);
    const evidence = cleanSyntheticEvidence(f.db, owner, 'image/jpeg');
    const allocationEvidence = cleanSyntheticEvidence(f.db, owner, 'application/pdf');
    const repository = createPurchaseRepository(f.db, crypto);
    const source = await prepareRefundCase(f.db, owner, repository, artifact.artifactId, 'reversal');
    const expected = await repository.createRefundExpectation(owner, {
      caseRef: source.caseRef, clientActionId: 'refund-expectation-reversal', tenderKind: 'cash_card', tenderId: 'synthetic-tender-reversal',
      currency: 'USD', expectedGrossMinor: 10_000, confirmedDeductionMinor: 0, merchantReturnId: 'SYN-RMA-reversal', now: NOW,
    });
    const posted = await repository.reportRefundObservation(owner, {
      expectationRef: expected.expectationRef, clientActionId: 'refund-posted-advance', kind: 'financial_posted', amountMinor: 10_000,
      currency: 'USD', merchantReturnId: 'SYN-RMA-reversal', sourceEvidenceRef: evidence.artifactId, now: NOW,
    });
    await repository.allocateRefund(owner, {
      expectationRef: expected.expectationRef, observationRef: posted.observationRef, expectedVersion: posted.version,
      clientActionId: 'refund-advance-allocate', amountMinor: 10_000, currency: 'USD', matchBasis: 'merchant_return_id',
      confirmedByOwner: true, evidenceArtifactRef: allocationEvidence.artifactId, now: NOW,
    });
    let workspace = await repository.refundWorkspace(owner);
    assert.equal(workspace.reconciliation.expectations[0].state, 'reconciled');
    assert.equal((await repository.returnWorkspace(owner)).intents[0].returnCase.packages.length, 0, 'advance refund does not complete physical return');

    const reversal = await repository.reportRefundObservation(owner, {
      expectationRef: expected.expectationRef, clientActionId: 'refund-reversal-full', kind: 'reversed', amountMinor: 10_000,
      currency: 'USD', occurredAt: null, sourceEvidenceRef: evidence.artifactId, reversalOfObservationRef: posted.observationRef, now: NOW,
    });
    assert.equal(reversal.evidenceStatus, 'owner_asserted');
    workspace = await repository.refundWorkspace(owner);
    assert.deepEqual({ state: workspace.reconciliation.expectations[0].state, received: workspace.reconciliation.expectations[0].postedNetMinor,
      unresolved: workspace.reconciliation.expectations[0].unresolvedMinor }, { state: 'reversed', received: 0, unresolved: 10_000 });

    const partialReversal = await repository.reportRefundObservation(owner, {
      expectationRef: expected.expectationRef, clientActionId: 'refund-reversal-partial', kind: 'reversed', amountMinor: 2_000,
      currency: 'USD', sourceEvidenceRef: evidence.artifactId, reversalOfObservationRef: posted.observationRef, now: NOW,
    });
    assert.equal(partialReversal.evidenceStatus, 'owner_asserted');
    workspace = await repository.refundWorkspace(owner);
    assert.equal(workspace.reconciliation.expectations[0].state, 'disputed', 'partial reversal is retained and flagged, not silently netted');
    assert.equal(workspace.reconciliation.cashPrincipalPostedMinor, 0);

    const another = await repository.reportRefundObservation(owner, {
      expectationRef: expected.expectationRef, clientActionId: 'refund-source-duplicate', kind: 'financial_posted', amountMinor: 2_000,
      currency: 'USD', sourceId: 'synthetic-bank', sourceAccountId: 'synthetic-account', sourceTransactionId: 'same-txn',
      merchantReturnId: 'SYN-RMA-reversal', sourceEvidenceRef: evidence.artifactId, now: NOW,
    });
    const secondSame = await repository.reportRefundObservation(owner, {
      expectationRef: expected.expectationRef, clientActionId: 'refund-source-duplicate-2', kind: 'financial_posted', amountMinor: 2_000,
      currency: 'USD', sourceId: 'synthetic-bank', sourceAccountId: 'synthetic-account', sourceTransactionId: 'same-txn',
      merchantReturnId: 'SYN-RMA-reversal', sourceEvidenceRef: evidence.artifactId, now: NOW,
    });
    assert.notEqual(another.observationRef, secondSame.observationRef);
    workspace = await repository.refundWorkspace(owner);
    assert.equal(workspace.reconciliation.duplicateSourceTransactions.length, 1);
    assert.equal(workspace.reconciliation.expectations[0].state, 'disputed');
  } finally {
    destroyKeyResolver(resolver);
    f.close();
  }
});

test('PR133 — a partial linked reversal remains disputed until its allocation is evidenced', async () => {
  const f = fixture();
  const resolver = createKeyResolver({ activeKeyId: 'refund-partial-reversal-test-v1', keys: { 'refund-partial-reversal-test-v1': Buffer.alloc(32, 0x76) } });
  const crypto = createPayloadCryptor({ activeKeyId: resolver.activeKeyId, resolveKey: (keyId) => resolver.resolveKey(keyId) });
  try {
    const owner = f.principal(OWNER.userId);
    const { artifact } = sourceAndRepository(f.db, owner);
    const evidence = cleanSyntheticEvidence(f.db, owner, 'image/png');
    const repository = createPurchaseRepository(f.db, crypto);
    const source = await prepareRefundCase(f.db, owner, repository, artifact.artifactId, 'partial-reversal');
    const expected = await repository.createRefundExpectation(owner, {
      caseRef: source.caseRef, clientActionId: 'refund-expectation-partial', tenderKind: 'cash_card', tenderId: 'synthetic-tender-partial',
      currency: 'USD', expectedGrossMinor: 10_000, confirmedDeductionMinor: 0, merchantReturnId: 'SYN-RMA-partial', now: NOW,
    });
    const posted = await repository.reportRefundObservation(owner, {
      expectationRef: expected.expectationRef, clientActionId: 'refund-posted-full-before-partial-reversal', kind: 'financial_posted', amountMinor: 10_000,
      currency: 'USD', merchantReturnId: 'SYN-RMA-partial', sourceEvidenceRef: evidence.artifactId, now: NOW,
    });
    const allocationEvidence = cleanSyntheticEvidence(f.db, owner, 'application/pdf');
    await repository.allocateRefund(owner, {
      expectationRef: expected.expectationRef, observationRef: posted.observationRef, expectedVersion: posted.version,
      clientActionId: 'refund-allocation-partial-reversal', amountMinor: 10_000, currency: 'USD', matchBasis: 'merchant_return_id',
      confirmedByOwner: true, evidenceArtifactRef: allocationEvidence.artifactId, now: NOW,
    });
    await repository.reportRefundObservation(owner, {
      expectationRef: expected.expectationRef, clientActionId: 'refund-reversal-4000', kind: 'reversed', amountMinor: 4_000,
      currency: 'USD', reversalOfObservationRef: posted.observationRef, sourceEvidenceRef: evidence.artifactId, now: NOW,
    });
    const workspace = await repository.refundWorkspace(owner);
    assert.equal(workspace.reconciliation.expectations[0].state, 'disputed');
    assert.equal(workspace.reconciliation.cashPrincipalPostedMinor, 0, 'the partial reversal is not silently netted to a fabricated remainder');
    assert.ok(workspace.reconciliation.exceptions.includes(`reversal_not_full_original_amount:${posted.observationRef}`));
  } finally {
    destroyKeyResolver(resolver);
    f.close();
  }
});

test('PR126 / PR130 — authenticated refund routes are no-store, same-origin, and hide another owner’s records', async () => {
  const f = fixture();
  try {
    const owner = f.principal(OWNER.userId);
    const { artifact } = sourceAndRepository(f.db, owner);
    const repository = createPurchaseRepository(f.db, testOnlyPayloadCryptor().cryptor);
    const source = await prepareRefundCase(f.db, owner, repository, artifact.artifactId, 'http');
    const expected = await repository.createRefundExpectation(owner, {
      caseRef: source.caseRef, clientActionId: 'refund-expectation-http', tenderKind: 'unknown',
      currency: 'USD', expectedGrossMinor: null, confirmedDeductionMinor: null, now: NOW,
    });
    const ownerSession = { user: { id: OWNER.userId }, session: { id: 'session-refund-owner' } };
    const memberSession = { user: { id: 'user_member_001' }, session: { id: 'session-refund-member' } };
    for (const id of [OWNER.userId, 'user_member_001']) f.db.prepare(`INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 0, ?, ?)`).run(id, id, `${id}@example.test`, NOW, NOW);
    for (const session of [ownerSession, memberSession]) f.db.prepare(`INSERT INTO session (id, expiresAt, token, createdAt, updatedAt, userId) VALUES (?, ?, ?, ?, ?, ?)`).run(session.session.id, '2026-12-03T12:00:00.000Z', `synthetic-${session.session.id}`, NOW, NOW, session.user.id);
    bindSessionHousehold(f.db, ownerSession, owner.householdId, { now: NOW });
    bindSessionHousehold(f.db, memberSession, owner.householdId, { now: NOW });
    const sessions = new Map([['owner-cookie', ownerSession], ['member-cookie', memberSession]]);
    const runtime = {
      auth: { api: { getSession: async ({ headers }) => sessions.get(headers.get('cookie')) ?? null } },
      db: f.db, settings: { origin: 'https://family.test' }, purchaseRepository: repository,
    };
    const ownerResponse = await listPurchaseRefunds(runtime, new Request('https://family.test/api/v1/purchases/refunds', { headers: { cookie: 'owner-cookie' } }));
    assert.equal(ownerResponse.status, 200);
    assert.equal(ownerResponse.headers.get('cache-control'), 'no-store, private');
    assert.equal((await ownerResponse.json()).expectations[0].id, expected.expectationRef);

    const memberResponse = await listPurchaseRefunds(runtime, new Request('https://family.test/api/v1/purchases/refunds', { headers: { cookie: 'member-cookie' } }));
    assert.equal(memberResponse.status, 200);
    assert.deepEqual((await memberResponse.json()).expectations, [], 'member cannot discover the owner private refund expectation');
    const unauthenticated = await listPurchaseRefunds(runtime, new Request('https://family.test/api/v1/purchases/refunds'));
    assert.equal(unauthenticated.status, 401);

    const requestBody = {
      expectationRef: expected.expectationRef, clientActionId: 'member-observation-http', kind: 'financial_posted',
      amountMinor: 8_000, currency: 'USD', sourceEvidenceRef: '00000000-0000-4000-8000-000000000001',
    };
    const foreignPost = await reportRefundObservationHttp(runtime, new Request('https://family.test/api/v1/purchases/refunds/observations', {
      method: 'POST', headers: { origin: 'https://family.test', 'content-type': 'application/json', cookie: 'member-cookie' }, body: JSON.stringify(requestBody),
    }));
    assert.equal(foreignPost.status, 404);
    const crossOrigin = await reportRefundObservationHttp(runtime, new Request('https://family.test/api/v1/purchases/refunds/observations', {
      method: 'POST', headers: { origin: 'https://attacker.test', 'content-type': 'application/json', cookie: 'owner-cookie' }, body: JSON.stringify(requestBody),
    }));
    assert.equal(crossOrigin.status, 403);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM purchase_refund_observations WHERE expectation_ref = ?').get(expected.expectationRef).n, 0);
  } finally { f.close(); }
});
