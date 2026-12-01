import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { normalizeOwnerOrderCsv, inspectOrderCsv, PurchaseCsvImportError } from '../../packages/modules/purchases/csv-import.mjs';
import { createPurchaseRepository } from '../../packages/modules/purchases/repository.mjs';
import { createImportBatch, createArtifactMetadata } from '../../packages/platform/sources/index.mjs';
import { createKeyResolver, createPayloadCryptor, destroyKeyResolver } from '../../packages/platform/crypto/index.mjs';
import { fixture, NOW } from '../platform/helpers.mjs';

const bytesFor = (value) => Buffer.from(value, 'utf8');
const mapping = { orderId: 'Order number', itemName: 'Product', amount: 'Item total', currency: 'Currency', quantity: 'Qty', orderDate: 'Purchased', deliveryDate: 'Delivered', returnDeadline: 'Return by', dateFormat: 'US_MDY' };

test('PR004, PR022: owner-mapped order CSV splits quantities in exact minor units and preserves unknown dates and authorization', () => {
  const bytes = bytesFor('Order number,Product,Item total,Currency,Qty,Purchased,Delivered,Return by\nA-100,Synthetic camera lens,10.00,USD,3,11/20/2026,,\nA-100,Synthetic cable,2.15,USD,1,11/20/2026,11/22/2026,11/29/2026\n');
  const source = { evidenceId: 'evidence-opaque-001', contentSha256: createHash('sha256').update(bytes).digest('hex'), capturedAt: NOW };
  assert.deepEqual(inspectOrderCsv(bytes), { headers: ['Order number', 'Product', 'Item total', 'Currency', 'Qty', 'Purchased', 'Delivered', 'Return by'], rowCount: 2 });
  const result = normalizeOwnerOrderCsv(bytes, { mapping, source });
  assert.deepEqual(result.counts, { rows: 2, orders: 1, units: 4, unknownFacts: result.counts.unknownFacts, staleFacts: 0, coverage: 'unknown' });
  assert.equal(result.orders.length, 1);
  assert.deepEqual(result.orders[0].items.slice(0, 3).map((item) => item.payload.amountMinor.value), [334, 333, 333]);
  assert.equal(result.orders[0].items[3].payload.amountMinor.value, 215);
  assert.equal(result.orders[0].items[0].payload.deliveryDate.status, 'unknown');
  assert.equal(result.orders[0].items[0].payload.returnDeadline.status, 'unknown');
  assert.equal(result.orders[0].items[0].payload.returnEligibility.status, 'unknown');
  assert.equal(result.orders[0].items[0].payload.dropOffEligibility.status, 'unknown');
  assert.equal(result.orders[0].items[3].payload.deliveryDate.value, '2026-11-22');
  assert.equal(result.orders[0].items[3].payload.returnDeadline.value, '2026-11-29');
  assert.equal(result.orders[0].items[3].payload.returnDeadline.status, 'unverified');
  assert.deepEqual(result.normalizedObservations.coverage, { status: 'unknown', reason: 'The file contains no complete expected order inventory.' });
  assert.equal(result.preview.length, 4);
});

test('Q7 / PR022: owner order CSV admits the complete 10k-order and 50k-item qualification load', { timeout: 60_000 }, () => {
  const lines = ['order,item,amount,currency,qty'];
  for (let index = 0; index < 10_000; index += 1) lines.push(`SYN-${String(index).padStart(5, '0')},Synthetic item,1.00,USD,5`);
  const bytes = bytesFor(`${lines.join('\n')}\n`);
  const source = { evidenceId: 'synthetic-q7-order-import', contentSha256: createHash('sha256').update(bytes).digest('hex'), capturedAt: NOW };
  const started = process.hrtime.bigint();
  const result = normalizeOwnerOrderCsv(bytes, {
    mapping: { orderId: 'order', itemName: 'item', amount: 'amount', currency: 'currency', quantity: 'qty' },
    source,
  });
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1_000_000;
  assert.deepEqual(result.counts, { rows: 10_000, orders: 10_000, units: 50_000, unknownFacts: result.counts.unknownFacts, staleFacts: 0, coverage: 'unknown' });
  assert.equal(result.orders.length, 10_000);
  assert.equal(result.orders.reduce((sum, order) => sum + order.items.length, 0), 50_000);
  assert.deepEqual(result.orders[0].items.map((item) => item.payload.amountMinor.value), [20, 20, 20, 20, 20]);
  assert.ok(elapsedMs < 30_000, `CSV normalize stage took ${elapsedMs.toFixed(1)}ms, over the Q7 30s target`);

  lines.push('SYN-10000,Synthetic item,1.00,USD,5');
  const overRowLimit = bytesFor(`${lines.join('\n')}\n`);
  assert.throws(() => inspectOrderCsv(overRowLimit), (error) => error instanceof PurchaseCsvImportError && error.code === 'csv_row_limit_exceeded');
  bytes.fill(0);
  overRowLimit.fill(0);
});

test('PR004: mapping gaps, malformed source facts, excessive rows, and invalid dates stay visible or fail closed', () => {
  const bytes = bytesFor('order,item,amount,currency,date\nB-1,Private mug,12.345,USD,02/30/2026\n');
  const source = { evidenceId: 'evidence-opaque-002', contentSha256: createHash('sha256').update(bytes).digest('hex'), capturedAt: NOW };
  const result = normalizeOwnerOrderCsv(bytes, { mapping: { orderId: 'order', itemName: 'item', amount: 'amount', currency: 'currency', orderDate: 'date', dateFormat: 'US_MDY' }, source });
  assert.equal(result.orders[0].items[0].payload.amountMinor.status, 'unknown');
  assert.equal(result.orders[0].items[0].payload.deliveryDate.status, 'unknown');
  assert.throws(() => normalizeOwnerOrderCsv(bytes, { mapping: { itemName: 'item' }, source }), (error) => error instanceof PurchaseCsvImportError && error.code === 'order_id_and_item_name_mapping_required');
  assert.throws(() => normalizeOwnerOrderCsv(bytes, { mapping: { ...mapping, orderId: 'missing' }, source }), (error) => error instanceof PurchaseCsvImportError && error.code === 'mapping_column_unavailable');
});

test('PR022, PL086: normalized CSV observations pass the encrypted repository boundary and remain owner scoped', async () => {
  const f = fixture();
  const owner = f.principal();
  const bytes = bytesFor('order,item,amount,currency,qty\nSYN-101,Synthetic private kettle,19.99,USD,2\n');
  const contentSha256 = createHash('sha256').update(bytes).digest('hex');
  const batch = createImportBatch(f.db, owner, { idempotencyKey: 'csv-orders-0001', contentSha256, inputMime: 'text/csv', inputSizeBytes: bytes.length, now: NOW });
  const artifact = createArtifactMetadata(f.db, owner, {
    importBatchId: batch.importBatchId, contentSha256, sniffedMimeType: 'text/csv', byteSize: bytes.length,
    encryptedBlobRef: `blob:${randomUUID()}`, capturedAt: NOW, receivedAt: NOW, now: NOW,
  });
  f.db.prepare(`INSERT INTO artifact_scan_evidence
    (scan_id, artifact_id, household_id, owner_id, content_sha256, engine_id, engine_version, signature_version, verdict, detail_code, scanned_at)
    VALUES (?, ?, ?, ?, ?, 'test-av', '1.0', 'synthetic-1', 'clean', 'synthetic_test_fixture', ?)`)
    .run(randomUUID(), artifact.artifactId, owner.householdId, owner.userId, contentSha256, NOW);
  f.db.prepare(`UPDATE source_artifacts SET malware_scan_status = 'clean' WHERE artifact_id = ?`).run(artifact.artifactId);
  const resolver = createKeyResolver({ activeKeyId: 'purchase-csv-test-v1', keys: { 'purchase-csv-test-v1': Buffer.alloc(32, 0x42) } });
  const cryptor = createPayloadCryptor({ activeKeyId: resolver.activeKeyId, resolveKey: (keyId) => resolver.resolveKey(keyId) });
  try {
    const normalized = normalizeOwnerOrderCsv(bytes, {
      mapping: { orderId: 'order', itemName: 'item', amount: 'amount', currency: 'currency', quantity: 'qty' },
      source: { evidenceId: artifact.artifactId, contentSha256, capturedAt: NOW },
    });
    const repository = createPurchaseRepository(f.db, cryptor);
    const review = await repository.createImportReview(owner, { importBatchId: batch.importBatchId, sourceArtifactId: artifact.artifactId,
      normalizedObservations: normalized.normalizedObservations, orders: normalized.orders, now: NOW });
    assert.equal(review.reviewState, 'pending_review');
    assert.equal(review.orderCount, 1);
    assert.equal(review.itemCount, 2);
    const orders = await repository.listOrders(owner, review.reviewRef);
    assert.equal(orders.length, 1);
    const items = await repository.listItems(owner, orders[0].orderRef);
    assert.deepEqual(items.map((item) => item.observation.amountMinor.value), [1000, 999]);
    assert.equal(items[0].observation.returnDeadline.status, 'unknown');
    await assert.rejects(repository.listOrders(f.principal('user_member_001'), review.reviewRef), /not found/i);
    assert.equal(f.db.prepare('SELECT encrypted_observation_json FROM purchase_order_items').all().some((row) => row.encrypted_observation_json.includes('Synthetic private kettle')), false);
  } finally { destroyKeyResolver(resolver); f.close(); bytes.fill(0); }
});
