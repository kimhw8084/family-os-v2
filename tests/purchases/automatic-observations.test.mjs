import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { normalizeAmazonGmailCandidate, normalizeAmazonMicrosoftGraphCandidate, parseEml } from '../../packages/platform/importers/index.mjs';
import { qualifiesForAutomaticAmazonOrderObservation } from '../../packages/modules/purchases/repository.mjs';

const sourceId = 'synthetic-owner:synthetic-mailbox';
const evidenceId = 'synthetic-clean-artifact-01';
const capturedAt = '2026-12-01T12:00:00.000Z';
const eml = Buffer.from([
  'From: spoofed@amazon.com',
  'Subject: Amazon.com order confirmation',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Amazon.com order confirmation',
  'Order # 123-1234567-1234567',
  'Order Date: 11/25/2026',
  'Order Total: USD 31.78',
  'Item: Synthetic desk lamp',
  'Quantity: 2',
  'Line total: USD 20.00',
  'Item: Synthetic cable',
  'Quantity: 1',
  'Line total: USD 11.78',
].join('\r\n'));

async function qualifiedInput(mailbox = 'gmail', message = eml) {
  const sourceSha256 = createHash('sha256').update(message).digest('hex');
  const preview = await parseEml({ bytes: Buffer.from(message), source: { sourceId, evidenceId: 'synthetic-message-01', capturedAt } },
    { authorizedSource: mailbox === 'gmail' ? 'owner-authorized-gmail-readonly' : 'owner-authorized-microsoft-graph-readonly' });
  const normalized = mailbox === 'gmail'
    ? normalizeAmazonGmailCandidate(preview, { sourceId, evidenceId, contentSha256: sourceSha256, capturedAt })
    : normalizeAmazonMicrosoftGraphCandidate(preview, { sourceId, evidenceId, contentSha256: sourceSha256, capturedAt });
  return {
    automaticSourceKind: mailbox === 'gmail' ? 'gmail_amazon_order_confirmation_v1' : 'outlook_microsoft_graph_order_confirmation_v1',
    normalizedObservations: normalized.normalizedObservations,
    orders: structuredClone(normalized.orders),
    sourceArtifactId: evidenceId,
    sourceSha256,
  };
}

test('T-PR-AUTO-OBS-01: complete sourced order line arithmetic qualifies only as unverified automatic observation', async () => {
  const input = await qualifiedInput();
  assert.equal(qualifiesForAutomaticAmazonOrderObservation(input), true);
  assert.equal(input.normalizedObservations.coverage.status, 'unknown');
  assert.equal(input.orders[0].payload.orderDate.status, 'unverified');
});

test('T-PR-AUTO-OBS-OUTLOOK-01: Outlook requires its own parser identity and the same complete sourced arithmetic', async () => {
  const input = await qualifiedInput('outlook');
  assert.equal(input.normalizedObservations.parserId, 'amazon-outlook-review');
  assert.equal(input.normalizedObservations.source.trust, 'owner_authorized_microsoft_graph_message_unverified');
  assert.equal(qualifiesForAutomaticAmazonOrderObservation(input), true);
  assert.equal(qualifiesForAutomaticAmazonOrderObservation({
    ...input,
    normalizedObservations: { ...input.normalizedObservations, parserId: 'amazon-gmail-review' },
  }), false);
  assert.equal(qualifiesForAutomaticAmazonOrderObservation({
    ...input,
    normalizedObservations: {
      ...input.normalizedObservations,
      source: { ...input.normalizedObservations.source, trust: 'owner_authorized_gmail_message_unverified' },
    },
  }), false);
  assert.equal(input.normalizedObservations.coverage.status, 'unknown');
});

test('T-PR-AUTO-OBS-PARTIAL-01: exact order and item identity auto-persist with explicit unknown money and date', async () => {
  const partialMessage = Buffer.from([
    'From: spoofed@amazon.com',
    'Subject: Amazon.com order confirmation',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Amazon.com order confirmation',
    'Order # 123-1234567-1234567',
    'Item: Synthetic desk lamp',
    'Quantity: 2',
  ].join('\r\n'));
  const input = await qualifiedInput('gmail', partialMessage);
  assert.equal(qualifiesForAutomaticAmazonOrderObservation(input), true);
  assert.equal(input.orders[0].payload.orderDate.status, 'unknown');
  assert.equal(input.orders[0].payload.orderTotalMinor.status, 'unknown');
  assert.equal(input.orders[0].payload.currency.status, 'unknown');
  assert.equal(input.orders[0].items.length, 2);
  for (const item of input.orders[0].items) {
    for (const field of ['amountMinor', 'lineTotal', 'currency']) {
      assert.equal(item.payload[field].status, 'unknown');
      assert.equal(item.payload[field].value, null);
      assert.ok(item.payload[field].reason);
      assert.equal(item.payload[field].provenance.sourceId, sourceId);
      assert.equal(item.payload[field].provenance.evidenceId, evidenceId);
      assert.equal(item.payload[field].provenance.contentSha256, input.sourceSha256);
    }
  }

  const withoutReference = Buffer.from(partialMessage.toString('utf8').replace('Order # 123-1234567-1234567\r\n', ''));
  assert.equal(qualifiesForAutomaticAmazonOrderObservation(await qualifiedInput('gmail', withoutReference)), false,
    'an identified item without a trustworthy order reference remains an exception');

  input.orders[0].payload.orderDate.provenance.contentSha256 = '0'.repeat(64);
  assert.equal(qualifiesForAutomaticAmazonOrderObservation(input), false,
    'unknown values still require current source and evidence provenance');
});

test('T-PR-AUTO-OBS-PARTIAL-PRICE-01: reconciled item prices auto-persist when the order total and date are absent', async () => {
  const partialMessage = Buffer.from(eml.toString('utf8')
    .replace('Order Date: 11/25/2026\r\n', '')
    .replace('Order Total: USD 31.78\r\n', ''));
  const input = await qualifiedInput('gmail', partialMessage);
  assert.equal(qualifiesForAutomaticAmazonOrderObservation(input), true);
  assert.equal(input.orders[0].payload.orderDate.status, 'unknown');
  assert.equal(input.orders[0].payload.orderTotalMinor.status, 'unknown');
  assert.equal(input.orders[0].payload.currency.status, 'unknown');
  assert.ok(input.orders[0].items.every((item) => item.payload.amountMinor.status === 'unverified'));
  assert.ok(input.orders[0].items.every((item) => item.payload.currency.value === 'USD'));
});

test('T-PR-AUTO-OBS-AMBIGUOUS-01: conflicting order references remain owner-confirmation work', async () => {
  const ambiguousMessage = Buffer.from(eml.toString('utf8').replace(
    'Order # 123-1234567-1234567',
    'Order # 123-1234567-1234567\nOrder number: 999-9999999-9999999',
  ));
  const input = await qualifiedInput('outlook', ambiguousMessage);
  assert.equal(qualifiesForAutomaticAmazonOrderObservation(input), false);
  assert.equal(input.normalizedObservations.coverage.status, 'unknown');
});

test('T-PR-AUTO-OBS-02: imported observations require exact clean-artifact provenance', async () => {
  const input = await qualifiedInput();
  input.orders[0].items[0].payload.itemName.provenance.evidenceId = 'different-artifact';
  assert.equal(qualifiesForAutomaticAmazonOrderObservation(input), false);
});

test('T-PR-AUTO-OBS-03: item unit arithmetic mismatch stays in owner review', async () => {
  const input = await qualifiedInput();
  input.orders[0].items[0].payload.amountMinor.value += 1;
  assert.equal(qualifiesForAutomaticAmazonOrderObservation(input), false);
});

test('T-PR-AUTO-OBS-CURRENCY-01: conflicting item currencies stay in owner review when order total is unknown', async () => {
  const mixedCurrency = Buffer.from(eml.toString('utf8')
    .replace('Order Total: USD 31.78\r\n', '')
    .replace('Line total: USD 11.78', 'Line total: EUR 11.78'));
  const input = await qualifiedInput('gmail', mixedCurrency);
  assert.equal(input.orders[0].payload.currency.status, 'unknown');
  assert.equal(input.orders[0].items[0].payload.currency.value, 'USD');
  assert.equal(input.orders[0].items[2].payload.currency.value, 'EUR');
  assert.equal(qualifiesForAutomaticAmazonOrderObservation(input), false);
});

test('T-PR-AUTO-OBS-04: repeated or missing unit ordinals stay in owner review', async () => {
  const input = await qualifiedInput();
  input.orders[0].items[1].payload.unitOrdinal.value = 1;
  assert.equal(qualifiesForAutomaticAmazonOrderObservation(input), false);
});

test('T-PR-AUTO-OBS-05: source mode and exact order reference are mandatory', async () => {
  const input = await qualifiedInput();
  assert.equal(qualifiesForAutomaticAmazonOrderObservation({ ...input, automaticSourceKind: null }), false);
  input.orders[0].payload.sourceOrderId.value = 'not-an-amazon-order-id';
  assert.equal(qualifiesForAutomaticAmazonOrderObservation(input), false);
});
