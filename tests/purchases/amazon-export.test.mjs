import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { AmazonExportError, normalizeAmazonOrderExportArchive } from '../../packages/modules/purchases/amazon-export.mjs';
import { createPurchaseRepository } from '../../packages/modules/purchases/repository.mjs';
import { createArtifactMetadata, createImportBatch } from '../../packages/platform/sources/index.mjs';
import { fixture } from '../platform/helpers.mjs';
import { makeZipArchive } from '../helpers/zip-archive.mjs';

const NOW = '2026-11-28T15:30:00.000Z';
const orderA = '123-1234567-1234567';
const orderB = '123-7654321-7654321';

function normalized(archive) {
  return normalizeAmazonOrderExportArchive(archive, {
    source: { evidenceId: 'synthetic-amazon-export-01', contentSha256: createHash('sha256').update(archive).digest('hex'), capturedAt: NOW },
  });
}

function testOnlyCryptor() {
  return {
    async sealJson(value) {
      return { algorithm: 'TEST_ONLY_BASE64_NOT_ENCRYPTION', version: 1, keyId: 'test-only', nonce: 'test-only', ciphertext: Buffer.from(JSON.stringify(value)).toString('base64'), tag: 'test-only' };
    },
    async openJson(envelope) {
      assert.equal(envelope.algorithm, 'TEST_ONLY_BASE64_NOT_ENCRYPTION');
      return JSON.parse(Buffer.from(envelope.ciphertext, 'base64').toString('utf8'));
    },
  };
}

test('PR005 — Amazon shopping-history JSON archive expands into exact unverified order and per-unit observations', async () => {
  const json = JSON.stringify({
    schemaVersion: 'synthetic-owner-export-shape-v1',
    orders: [
      {
        OrderId: orderA,
        OrderDate: '2026-11-20',
        OrderTotal: '31.78',
        CurrencyCode: 'USD',
        shippingAddress: 'Private synthetic address must not appear in preview',
        Items: [
          { ASIN: 'B000SYN001', Title: 'Synthetic household mugs', Quantity: 2, ItemTotal: '20.00', Currency: 'USD', DeliveredOn: '2026-11-21', ReturnBy: '2026-12-05' },
          { ASIN: 'B000SYN002', Title: 'Synthetic USB cable', Quantity: 1, ItemTotal: '11.78', Currency: 'USD' },
        ],
      },
      { AmazonOrderId: orderB, ItemName: 'Synthetic quantity unknown item', ItemTotal: '12.00', Currency: 'USD' },
    ],
  });
  const archive = makeZipArchive([
    { name: 'Retail.OrderHistory.1.json', body: json },
    { name: 'Profile/Addresses.json', body: JSON.stringify([{ address: 'Private ignored data' }]) },
  ]);
  const output = await normalized(archive);

  assert.deepEqual(output.counts, {
    archiveEntries: 2, recognizedFiles: 1, ignoredFiles: 1, rows: 2,
    orders: 2, units: 4, unknownFacts: 23, staleFacts: 0, coverage: 'unknown',
  });
  assert.equal(output.orders.length, 2);
  const first = output.orders[0];
  assert.equal(first.payload.sourceOrderId.value, orderA);
  assert.equal(first.payload.sourceOrderId.status, 'unverified');
  assert.equal(first.payload.orderDate.value, '2026-11-20');
  assert.equal(first.payload.orderTotalMinor.value, 3178);
  assert.equal(first.items.length, 3);
  assert.deepEqual(first.items.slice(0, 2).map((item) => item.payload.amountMinor.value), [1000, 1000]);
  assert.deepEqual(first.items.slice(0, 2).map((item) => item.payload.unitOrdinal.value), [1, 2]);
  assert.equal(first.items[0].payload.deliveryDate.value, '2026-11-21');
  assert.equal(first.items[0].payload.returnDeadline.value, '2026-12-05');
  assert.equal(first.items[0].payload.returnEligibility.status, 'unknown');
  assert.equal(first.items[0].payload.eligibleReturnMethods.status, 'unknown');
  assert.equal(first.items[0].payload.dropOffEligibility.status, 'unknown');
  assert.equal(first.items[0].payload.itemName.provenance.locator.memberPath, 'Retail.OrderHistory.1.json');
  assert.equal(first.items[0].payload.itemName.provenance.sourceId, 'owner-amazon-export');

  const second = output.orders[1];
  assert.equal(second.payload.sourceOrderId.value, orderB);
  assert.equal(second.items.length, 1, 'one line observation is retained without claiming its actual unit count');
  assert.equal(second.items[0].payload.sourceQuantity.status, 'unknown');
  assert.equal(second.items[0].payload.unitOrdinal.status, 'unknown');
  assert.equal(second.items[0].payload.amountMinor.status, 'unknown', 'line totals are not misrepresented as per-unit money when quantity is unknown');
  assert.equal(second.payload.sourceCoverage.status, 'unknown');
  assert.equal(output.normalizedObservations.coverage.status, 'unknown');
  assert.doesNotMatch(JSON.stringify(output), /Private synthetic address|Private ignored data/);
});

test('PR005 — legacy item CSV inside an archive uses recognized columns without inferring authorization or coverage', async () => {
  const csv = [
    'Amazon Order ID,Order Date,Title,Quantity,Currency,Item Total,Delivered Date',
    `${orderA},2026-11-20,Synthetic desk lamp,1,USD,49.99,2026-11-22`,
  ].join('\n');
  const output = await normalized(makeZipArchive([{ name: 'Retail.OrderHistory.1.csv', body: csv }]));
  assert.equal(output.counts.orders, 1);
  assert.equal(output.counts.units, 1);
  assert.equal(output.orders[0].payload.sourceOrderId.value, orderA);
  assert.equal(output.orders[0].items[0].payload.itemName.value, 'Synthetic desk lamp');
  assert.equal(output.orders[0].items[0].payload.amountMinor.value, 4999);
  assert.equal(output.orders[0].items[0].payload.deliveryDate.value, '2026-11-22');
  assert.equal(output.orders[0].items[0].payload.returnDeadline.value, null);
  assert.equal(output.orders[0].items[0].payload.returnEligibility.status, 'unknown');
});

test('PR005 — Amazon structured Physical Orders schema preserves its marketplace and only its explicitly described fields', async () => {
  const amazonSchemaRows = [
    { eventDate: '2026-11-21T08:10:00.000Z', orderDate: '2026-11-20T08:10:00.000Z', marketplace: 'DE', productName: 'Synthetic European reader', website: 'Amazon.de', orderId: '781-7195934-7803458', currencyCode: 'EUR', quantity: 2, productCondition: 'New', totalOwed: 21.39 },
    { eventDate: '2026-11-21T08:10:00.000Z', orderDate: '2026-11-20T08:10:00.000Z', marketplace: 'DE', productName: 'Synthetic charging cable', website: 'Amazon.de', orderId: '781-7195934-7803458', currencyCode: 'EUR', quantity: 1, productCondition: 'New', totalOwed: 21.39 },
  ];
  const output = await normalized(makeZipArchive([{ name: 'Your Shopping History/Physical Orders.1.json', body: JSON.stringify(amazonSchemaRows) }]));
  assert.equal(output.orders.length, 1);
  assert.equal(output.orders[0].payload.merchant.value, 'amazon.de');
  assert.equal(output.orders[0].payload.orderDate.value, '2026-11-20');
  assert.equal(output.orders[0].payload.orderTotalMinor.value, 2139);
  assert.equal(output.orders[0].items.length, 3);
  assert.equal(output.orders[0].items[0].payload.itemName.value, 'Synthetic European reader');
  assert.equal(output.orders[0].items[0].payload.currency.value, 'EUR');
  assert.equal(output.orders[0].items[0].payload.amountMinor.status, 'unknown', 'totalOwed is an order total, not a per-product amount');
  assert.equal(output.orders[0].items[0].payload.returnDeadline.status, 'unknown');
  assert.equal(output.orders[0].items[0].payload.returnEligibility.status, 'unknown');
  assert.equal(output.normalizedObservations.coverage.status, 'unknown');
});

test('PR005 — conflicting facts repeated across archive rows are not silently resolved by row order', async () => {
  const output = await normalized(makeZipArchive([{ name: 'Physical Orders.json', body: JSON.stringify([
    { orderId: orderA, orderDate: '2026-11-20', website: 'Amazon.com', currencyCode: 'USD', totalOwed: 31.78, productName: 'Synthetic first line', quantity: 1 },
    { orderId: orderA, orderDate: '2026-11-21', website: 'Amazon.de', currencyCode: 'USD', totalOwed: 32.78, productName: 'Synthetic second line', quantity: 1 },
  ]) }]));
  assert.equal(output.orders.length, 1);
  assert.equal(output.orders[0].payload.orderDate.value, null);
  assert.equal(output.orders[0].payload.orderDate.reason, 'conflicting_or_invalid_order_dates_in_archive');
  assert.equal(output.orders[0].payload.orderTotalMinor.value, null);
  assert.equal(output.orders[0].payload.orderTotalMinor.reason, 'conflicting_or_invalid_order_totals_in_archive');
  assert.equal(output.orders[0].payload.merchant.value, null);
  assert.equal(output.orders[0].payload.merchant.reason, 'conflicting_or_invalid_marketplace_domains_in_archive');
  assert.equal(output.orders[0].items.length, 2);
});

test('PR005, PR022 — owner import review persists parsed archive observations privately and identical archive replay is idempotent', async () => {
  const archive = makeZipArchive([{ name: 'Retail.OrderHistory.1.json', body: JSON.stringify([
    { OrderId: orderA, OrderDate: '2026-11-20', OrderTotal: '31.80', CurrencyCode: 'USD', Items: [
      { Title: 'Synthetic persisted archive item', Quantity: 2, ItemTotal: '31.80', Currency: 'USD' },
    ] },
  ]) }]);
  const contentSha256 = createHash('sha256').update(archive).digest('hex');
  const f = fixture();
  try {
    const owner = f.principal('user_owner_001');
    const batch = createImportBatch(f.db, owner, {
      idempotencyKey: 'synthetic-amazon-zip-001', contentSha256, inputMime: 'application/zip', inputSizeBytes: archive.byteLength,
      parserId: 'amazon-shopping-history-archive', parserVersion: '1.0.0', now: NOW,
    });
    const blobId = randomUUID();
    const blobRef = `blob:${blobId}`;
    const artifact = createArtifactMetadata(f.db, owner, {
      importBatchId: batch.importBatchId, contentSha256, sniffedMimeType: 'application/zip', declaredMimeType: 'application/zip', byteSize: archive.byteLength,
      receivedAt: NOW, capturedAt: NOW, encryptedBlobRef: blobRef, now: NOW,
    });
    assert.equal(artifact.status, 'pending_scan', 'the platform MIME policy recognizes Amazon ZIP archives for local scanning');
    f.db.prepare(`INSERT INTO encrypted_artifact_blobs
      (blob_ref, artifact_id, household_id, owner_id, idempotency_key, byte_size, file_name, storage_state, stored_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'present', ?)`).run(blobRef, artifact.artifactId, owner.householdId, owner.userId, blobRef, archive.byteLength, `blob-${blobId}.json`, NOW);
    f.db.prepare(`INSERT INTO artifact_scan_evidence
      (scan_id, artifact_id, household_id, owner_id, content_sha256, engine_id, engine_version, signature_version, verdict, detail_code, scanned_at)
      VALUES (?, ?, ?, ?, ?, 'test-av', '1.0', 'synthetic-1', 'clean', 'synthetic_clean_fixture', ?)`).run('scan:synthetic-amazon-export-001', artifact.artifactId, owner.householdId, owner.userId, contentSha256, NOW);
    f.db.prepare("UPDATE source_artifacts SET malware_scan_status = 'clean' WHERE artifact_id = ?").run(artifact.artifactId);

    const parsed = await normalizeAmazonOrderExportArchive(archive, {
      source: { evidenceId: artifact.artifactId, contentSha256, capturedAt: NOW },
    });
    const repository = createPurchaseRepository(f.db, testOnlyCryptor());
    const request = {
      importBatchId: batch.importBatchId, sourceArtifactId: artifact.artifactId,
      normalizedObservations: parsed.normalizedObservations, orders: parsed.orders, now: NOW,
    };
    const first = await repository.createImportReview(owner, request);
    const retry = await repository.createImportReview(owner, request);
    assert.equal(first.duplicate, false);
    assert.equal(first.reviewState, 'pending_review');
    assert.equal(first.orderCount, 1);
    assert.equal(first.itemCount, 2);
    assert.equal(retry.duplicate, true);
    assert.equal(retry.reviewRef, first.reviewRef);
    const [order] = await repository.listOrders(owner, first.reviewRef);
    assert.equal(order.reviewState, 'pending_review');
    assert.equal(order.observation.sourceOrderId.value, orderA);
    const items = await repository.listItems(owner, order.orderRef);
    assert.equal(items.length, 2);
    assert.deepEqual(items.map((item) => item.observation.unitOrdinal.value), [1, 2]);
    assert.deepEqual(items.map((item) => item.observation.amountMinor.value), [1590, 1590]);
    assert.ok(items.every((item) => item.observation.returnEligibility.status === 'unknown'));
  } finally { f.close(); }
});

test('PR005 — archive hash, encrypted members, traversal paths, unsupported schemas, and expansion limits fail closed', async () => {
  const valid = makeZipArchive([{ name: 'Retail.OrderHistory.json', body: JSON.stringify([{ OrderId: orderA, ItemName: 'Synthetic item', Quantity: 1 }]) }]);
  await assert.rejects(() => normalizeAmazonOrderExportArchive(valid, { source: { evidenceId: 'synthetic', contentSha256: '0'.repeat(64), capturedAt: NOW } }), (error) => error instanceof AmazonExportError && error.code === 'amazon_export_source_hash_mismatch');
  await assert.rejects(() => normalized(makeZipArchive([{ name: 'Retail.OrderHistory.json', body: '[]' }], { encryptedNames: ['Retail.OrderHistory.json'] })), (error) => error instanceof AmazonExportError && error.code === 'amazon_export_encrypted_member_unsupported');
  await assert.rejects(() => normalized(makeZipArchive([{ name: '../Retail.OrderHistory.json', body: '[]' }])), (error) => error instanceof AmazonExportError);
  await assert.rejects(() => normalized(makeZipArchive([{ name: 'Retail.OrderHistory.json', body: '[]' }], { symlinkNames: ['Retail.OrderHistory.json'] })), (error) => error instanceof AmazonExportError && error.code === 'amazon_export_member_type_unsupported');
  await assert.rejects(() => normalized(makeZipArchive([
    { name: 'Retail.OrderHistory.1.json', body: '[]' },
    { name: 'Retail.OrderHistory.1.json', body: '[]' },
  ])), (error) => error instanceof AmazonExportError && error.code === 'amazon_export_duplicate_member_path');
  await assert.rejects(() => normalized(makeZipArchive([{ name: 'Retail.OrderHistory.schema.json', body: JSON.stringify({ type: 'object', properties: {} }) }])), (error) => error instanceof AmazonExportError && error.code === 'amazon_export_orders_unrecognized');
  await assert.rejects(() => normalized(makeZipArchive([{ name: 'Retail.OrderHistory.json', body: Buffer.alloc(17 * 1024 * 1024, 65) }])), (error) => error instanceof AmazonExportError && error.code === 'amazon_export_member_too_large');
  const expandedMembers = Array.from({ length: 5 }, (_, index) => ({ name: `unrelated/member-${index}.bin`, body: Buffer.alloc(13 * 1024 * 1024, index + 1) }));
  await assert.rejects(() => normalized(makeZipArchive(expandedMembers)), (error) => error instanceof AmazonExportError && error.code === 'amazon_export_expanded_limit_exceeded');
  const excessiveJson = JSON.stringify(Array(500_001).fill(null));
  await assert.rejects(() => normalized(makeZipArchive([{ name: 'Retail.OrderHistory.json', body: excessiveJson }])), (error) => error instanceof AmazonExportError && error.code === 'amazon_export_json_structure_limit');
  await assert.rejects(() => normalized(Buffer.from('not a zip file')), (error) => error instanceof AmazonExportError);
});
