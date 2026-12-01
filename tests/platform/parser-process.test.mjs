import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createHash } from 'node:crypto';
import { makeZipArchive } from '../helpers/zip-archive.mjs';
import {
  createIsolatedParserRunner,
  normalizeAmazonArchiveIsolated,
  parseAuthorizedGmailMessageIsolated,
  parseAuthorizedMicrosoftGraphMessageIsolated,
  previewStatementIsolated,
  runIsolatedParser,
} from '../../packages/platform/importers/process.mjs';

const source = {
  sourceId: 'synthetic-owner-mail',
  evidenceId: 'synthetic-source-artifact',
  capturedAt: '2026-11-30T12:00:00Z',
};

function hangingChildFactory() {
  const children = [];
  const spawnChild = () => {
    const child = new EventEmitter();
    child.pid = 12345;
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = (signal) => {
      child.signal = signal;
      queueMicrotask(() => child.emit('close', 137, signal));
      return true;
    };
    children.push(child);
    return child;
  };
  return { children, spawnChild };
}

test('T-PL047-01: a restricted child parser returns exact statement values and unknown source coverage', async () => {
  const bytes = Buffer.from('Date,Amount,Currency,Description\n2026-11-29,-14.25,USD,Household towels\n');
  const result = await previewStatementIsolated({
    bytes,
    mimeType: 'text/csv',
    source,
    mapping: { date: 'Date', amount: 'Amount', currency: 'Currency', description: 'Description', dateFormat: 'ISO_DATE' },
  });
  assert.equal(result.observations.length, 1);
  assert.deepEqual(result.observations[0].amount.value, { minor: -1425, currency: 'USD' });
  assert.equal(result.coverage.status, 'unknown');
  assert.equal(result.source.trust, 'unverified');
});

test('T-PL047-02: owner Amazon archives parse in the child process with per-unit amounts and unknown eligibility', async () => {
  const archive = makeZipArchive([{
    name: 'Retail.OrderHistory.1.json',
    body: JSON.stringify({ orders: [{
      OrderId: '123-1234567-1234567',
      OrderDate: '2026-11-20',
      Items: [{ Title: 'Synthetic kettle', Quantity: 2, ItemTotal: '30.00', Currency: 'USD', ReturnBy: '2026-12-05' }],
    }] }),
  }]);
  const result = await normalizeAmazonArchiveIsolated(archive, {
    source: {
      evidenceId: 'synthetic-archive-artifact',
      contentSha256: createHash('sha256').update(archive).digest('hex'),
      capturedAt: source.capturedAt,
    },
  });
  assert.equal(result.orders.length, 1);
  assert.deepEqual(result.orders[0].items.map((item) => item.payload.amountMinor.value), [1500, 1500]);
  assert.deepEqual(result.orders[0].items.map((item) => item.payload.returnEligibility.status), ['unknown', 'unknown']);
  assert.equal(result.normalizedObservations.coverage.status, 'unknown');
});

test('T-PL047-03: MIME, operation, input size and malformed archive boundaries fail closed', async () => {
  await assert.rejects(
    () => runIsolatedParser({ operation: 'amazon-archive', mimeType: 'text/plain', bytes: Buffer.from('x') }),
    (error) => error.code === 'parser_mime_or_operation_not_allowed' && error.status === 415,
  );
  await assert.rejects(
    () => runIsolatedParser({ operation: 'statement-preview', mimeType: 'text/csv', bytes: Buffer.alloc(25 * 1024 * 1024 + 1) }),
    (error) => error.code === 'parser_input_too_large' && error.status === 413,
  );
  const malformed = Buffer.from('not a zip');
  await assert.rejects(
    () => normalizeAmazonArchiveIsolated(malformed, {
      source: { evidenceId: 'synthetic-bad-archive', contentSha256: createHash('sha256').update(malformed).digest('hex'), capturedAt: source.capturedAt },
    }),
    (error) => error.remoteName === 'AmazonExportError' && error.code === 'amazon_export_archive_size_invalid',
  );
});

test('T-PL047-04: Gmail parsing is isolated, bounded to EML, and keeps sender identity unverified', async () => {
  const message = Buffer.from([
    'From: Synthetic Buyer <buyer@example.invalid>',
    'To: synthetic-owner@example.invalid',
    'Subject: Order confirmation 123-1234567-1234567',
    'Message-ID: <synthetic-01@example.invalid>',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Thank you for your order. Order # 123-1234567-1234567. Total: $12.00.',
  ].join('\r\n'));
  const result = await parseAuthorizedGmailMessageIsolated({ bytes: message, source });
  assert.equal(result.observations.length, 1);
  assert.equal(result.observations[0].state, 'unverified_preview');
  assert.equal(result.source.trust, 'unverified');
  assert.equal(result.coverage.status, 'unknown');
  assert.equal(result.observations[0].amazonOrderCandidate?.coverageStatus ?? 'unknown', 'unknown');
});

test('T-PL047-08: Microsoft Graph message parsing is isolated and keeps extracted return facts unknown', async () => {
  const message = Buffer.from([
    'From: Synthetic Buyer <buyer@example.invalid>',
    'Subject: Amazon.com order confirmation 123-1234567-1234567',
    'Message-ID: <synthetic-outlook-01@example.invalid>',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Amazon.com order confirmation. Order # 123-1234567-1234567. Order Date: 11/25/2026. Total: $12.00.',
  ].join('\r\n'));
  const result = await parseAuthorizedMicrosoftGraphMessageIsolated({ bytes: message, source });
  assert.equal(result.observations.length, 1);
  assert.equal(result.observations[0].state, 'unverified_preview');
  assert.equal(result.source.trust, 'unverified');
  assert.equal(result.coverage.status, 'unknown');
  assert.equal(result.observations[0].amazonOrderCandidate?.coverageStatus, 'unknown');
  assert.equal(result.observations[0].amazonOrderCandidate?.eligibleReturnMethods.value, null);
});

test('T-PL047-05: a parser child that exceeds its wall deadline is killed and releases capacity', async () => {
  const { children, spawnChild } = hangingChildFactory();
  const run = createIsolatedParserRunner({
    spawnChild,
    readRss: async () => 1,
    limits: {
      maxInputBytes: 1024, maxHeaderBytes: 1024, maxOutputBytes: 1024, maxRssBytes: 2048,
      maxOldSpaceMb: 32, maxRuntimeMs: 20, queueTimeoutMs: 20,
      maxActiveChildren: 1, maxQueuedChildren: 0, rssCheckIntervalMs: 1000,
    },
  });
  await assert.rejects(
    () => run({ operation: 'gmail-message', mimeType: 'message/rfc822', bytes: Buffer.from('From: x\n\nbody') }),
    (error) => error.code === 'parser_timeout' && error.status === 503,
  );
  assert.equal(children.length, 1);
  assert.equal(children[0].signal, 'SIGKILL');
  await assert.rejects(
    () => run({ operation: 'gmail-message', mimeType: 'message/rfc822', bytes: Buffer.from('From: x\n\nbody') }),
    (error) => error.code === 'parser_timeout',
  );
  assert.equal(children.length, 2);
});

test('T-PL047-06: RSS breaches and resource-monitor failure terminate the child closed', async (t) => {
  for (const scenario of [
    { name: 'rss limit', readRss: async () => 2049, expected: 'parser_memory_limit_exceeded' },
    { name: 'rss monitor failure', readRss: async () => { throw new Error('private diagnostic'); }, expected: 'parser_resource_monitor_failed' },
  ]) {
    await t.test(scenario.name, async () => {
      const { children, spawnChild } = hangingChildFactory();
      const run = createIsolatedParserRunner({
        spawnChild,
        readRss: scenario.readRss,
        limits: {
          maxInputBytes: 1024, maxHeaderBytes: 1024, maxOutputBytes: 1024, maxRssBytes: 2048,
          maxOldSpaceMb: 32, maxRuntimeMs: 1000, queueTimeoutMs: 20,
          maxActiveChildren: 1, maxQueuedChildren: 0, rssCheckIntervalMs: 5,
        },
      });
      await assert.rejects(
        () => run({ operation: 'gmail-message', mimeType: 'message/rfc822', bytes: Buffer.from('From: x\n\nbody') }),
        (error) => error.code === scenario.expected && error.status >= 400,
      );
      assert.equal(children.length, 1);
      assert.equal(children[0].signal, 'SIGKILL');
    });
  }
});

test('T-PL047-07: overloaded parser capacity and wait queues reject deterministically', async () => {
  const { children, spawnChild } = hangingChildFactory();
  const run = createIsolatedParserRunner({
    spawnChild,
    readRss: async () => 1,
    limits: {
      maxInputBytes: 1024, maxHeaderBytes: 1024, maxOutputBytes: 1024, maxRssBytes: 2048,
      maxOldSpaceMb: 32, maxRuntimeMs: 1000, queueTimeoutMs: 20,
      maxActiveChildren: 1, maxQueuedChildren: 1, rssCheckIntervalMs: 1000,
    },
  });
  const request = () => run({ operation: 'gmail-message', mimeType: 'message/rfc822', bytes: Buffer.from('From: x\n\nbody') });
  const first = request();
  await new Promise((resolve) => setImmediate(resolve));
  const queued = request();
  await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(request(), (error) => error.code === 'parser_capacity_reached' && error.status === 503);
  await assert.rejects(queued, (error) => error.code === 'parser_queue_timeout' && error.status === 503);
  assert.equal(children.length, 1);
  children[0].kill('test-release');
  await assert.rejects(first, (error) => error.code === 'parser_process_failed');
});
