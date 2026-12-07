import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEml } from '../../packages/platform/importers/index.mjs';

const capturedAt = '2026-12-01T12:00:00.000Z';

async function parse(message, evidenceId) {
  return parseEml({
    bytes: Buffer.from(message, 'utf8'),
    source: { sourceId: 'synthetic-owner:synthetic-mailbox', evidenceId, capturedAt },
  }, { authorizedSource: 'owner-authorized-gmail-readonly' });
}

test('month-name source dates populate explicit order date and item deadline facts', async () => {
  const preview = await parse([
    'From: attacker.invalid',
    'Subject: Amazon.com order confirmation',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Amazon.com order confirmation',
    'Order # 123-8181818-1818181',
    'Order Date: November 25, 2026',
    'Order Total: USD 31.78',
    'Item: Synthetic travel organizer',
    'Quantity: 1',
    'Line total: USD 31.78',
    'Return by: December 4, 2026',
  ].join('\r\n'), 'synthetic-date-order-01');
  const candidate = preview.observations[0].amazonOrderCandidate;
  assert.equal(candidate.orderDate.value, '2026-11-25');
  assert.equal(candidate.items.value[0].returnBy.value, '2026-12-04');
  assert.equal(candidate.items.value[0].returnBy.status, 'unverified');
  assert.equal(candidate.returnDeadline.value, null, 'an explicit item deadline does not imply that a generic order deadline was established');
});

test('month-name return facts stay unverified and invalid calendar dates fail closed', async () => {
  const preview = await parse([
    'From: attacker.invalid',
    'Subject: Amazon.com return started',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Amazon.com return requested on: February 30, 2026',
    'Return authorization date: November 30, 2026',
    'Return by: December 8, 2026',
    'Order # 123-8282828-2828282',
  ].join('\r\n'), 'synthetic-date-return-01');
  const candidate = preview.observations[0].amazonEventCandidate;
  assert.equal(candidate.eventType.value, 'return');
  assert.equal(candidate.eventDate.value, null);
  assert.equal(candidate.eventDate.reason, 'event_date_invalid');
  assert.equal(candidate.returnAuthorizedOn.value, '2026-11-30');
  assert.equal(candidate.returnCompletionDeadline.value, '2026-12-08');
  assert.equal(candidate.canonicalEffects.value, false);
});

test('month-name shipment date is extracted without inferring delivery or return eligibility', async () => {
  const preview = await parse([
    'From: attacker.invalid',
    'Subject: Amazon.com package shipped',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Amazon.com',
    'Order # 123-8383838-3838383',
    'Shipment date: Nov 27 2026',
    'Tracking number: TBA838383838383',
    'Carrier: UPS',
  ].join('\r\n'), 'synthetic-date-shipment-01');
  const candidate = preview.observations[0].amazonEventCandidate;
  assert.equal(candidate.eventType.value, 'shipment');
  assert.equal(candidate.eventDate.value, '2026-11-27');
  assert.equal(candidate.trackingIdentifier.value, 'TBA838383838383');
  assert.equal(candidate.returnEligibility.value, null);
  assert.equal(candidate.eligibleReturnMethods.value, null);
});
