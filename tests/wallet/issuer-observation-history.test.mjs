import test from 'node:test';
import assert from 'node:assert/strict';
import { listIssuerObservationHistory, MAX_ISSUER_HISTORY_OBSERVATIONS } from '../../apps/web/lib/issuer-observation-history.mjs';

function pagedService(rows, pageSize = 1) {
  const calls = [];
  return {
    calls,
    listTransactions(_principal, { limit, cursor }) {
      calls.push({ limit, cursor });
      const offset = cursor === null ? 0 : Number(cursor);
      const items = rows.slice(offset, offset + Math.min(pageSize, limit));
      const nextOffset = offset + items.length;
      return { items, nextCursor: nextOffset < rows.length ? String(nextOffset) : null };
    },
  };
}

test('W1-ISSUER-HISTORY-01: scans older locally stored observations and keeps provider coverage unknown', () => {
  const rows = Array.from({ length: 2_501 }, (_, index) => ({
    observationRef: `observation-${String(index).padStart(4, '0')}`,
    amountMinor: index * 101,
  }));
  const service = pagedService(rows, 1_000);
  const result = listIssuerObservationHistory(service, { userId: 'owner' });

  assert.equal(result.scannedCount, 2_501);
  assert.equal(result.truncated, false);
  assert.equal(result.providerCoverage, 'unknown');
  assert.equal(result.observations[2_500].observationRef, 'observation-2500');
  assert.equal(service.calls.length, 3);
  assert.equal(service.calls[0].limit, 1_000);
  assert.equal(service.calls[1].cursor, '1000');
});

test('W1-ISSUER-HISTORY-02: a visible bound prevents a huge issuer history from being treated as complete', () => {
  const rows = Array.from({ length: 5 }, (_, index) => ({ observationRef: `observation-${index}` }));
  const result = listIssuerObservationHistory(pagedService(rows, 2), null, { maxObservations: 3 });
  assert.equal(result.scannedCount, 3);
  assert.equal(result.truncated, true);
  assert.equal(result.providerCoverage, 'unknown');
});

test('W1-ISSUER-HISTORY-04: production ceiling stops after exactly 25,000 rows and reports older local history', () => {
  const rows = Array.from({ length: MAX_ISSUER_HISTORY_OBSERVATIONS + 1 }, (_, index) => ({
    observationRef: `bounded-observation-${String(index).padStart(5, '0')}`,
  }));
  const service = pagedService(rows, 1_000);
  const result = listIssuerObservationHistory(service, { userId: 'owner' });

  assert.equal(result.scannedCount, MAX_ISSUER_HISTORY_OBSERVATIONS);
  assert.equal(result.observations.at(-1).observationRef, 'bounded-observation-24999');
  assert.equal(result.truncated, true);
  assert.equal(result.providerCoverage, 'unknown');
  assert.equal(service.calls.length, 25);
});

test('W1-ISSUER-HISTORY-03: exact page replays deduplicate; conflicting replays and stalled cursors fail closed', () => {
  const duplicateService = {
    calls: 0,
    listTransactions() {
      this.calls += 1;
      return this.calls === 1
        ? { items: [{ observationRef: 'same', amountMinor: 1200 }], nextCursor: 'next' }
        : { items: [{ observationRef: 'same', amountMinor: 1200 }], nextCursor: null };
    },
  };
  assert.equal(listIssuerObservationHistory(duplicateService, null).scannedCount, 1);

  const conflictingService = {
    calls: 0,
    listTransactions() {
      this.calls += 1;
      return this.calls === 1
        ? { items: [{ observationRef: 'same', amountMinor: 1200 }], nextCursor: 'next' }
        : { items: [{ observationRef: 'same', amountMinor: 1201 }], nextCursor: null };
    },
  };
  assert.throws(() => listIssuerObservationHistory(conflictingService, null), { message: 'issuer_history_duplicate_conflict' });
  assert.throws(() => listIssuerObservationHistory({ listTransactions: () => ({ items: [], nextCursor: 'more' }) }, null),
    { message: 'issuer_history_cursor_stalled' });
  let cursorCalls = 0;
  assert.throws(() => listIssuerObservationHistory({ listTransactions() {
    cursorCalls += 1;
    return { items: [{ observationRef: `a-${cursorCalls}` }], nextCursor: 'loop' };
  } }, null), { message: 'issuer_history_cursor_invalid' });
  assert.throws(() => listIssuerObservationHistory(pagedService([], 1), null, { maxObservations: MAX_ISSUER_HISTORY_OBSERVATIONS + 1 }),
    { message: 'issuer_history_bound_invalid' });
});
