/**
 * Read every locally persisted issuer observation within a strict bound.
 * Exhausting local pages does not prove the institution/provider supplied
 * complete account history; callers must continue to report source coverage
 * as unknown.
 */
export const MAX_ISSUER_HISTORY_OBSERVATIONS = 25_000;
const PAGE_SIZE = 1_000;

export function listIssuerObservationHistory(service, principal, { maxObservations = MAX_ISSUER_HISTORY_OBSERVATIONS } = {}) {
  if (!service || typeof service.listTransactions !== 'function') throw new TypeError('issuer_history_service_required');
  if (!Number.isSafeInteger(maxObservations) || maxObservations < 1 || maxObservations > MAX_ISSUER_HISTORY_OBSERVATIONS) {
    throw new RangeError('issuer_history_bound_invalid');
  }

  const observations = [];
  const byReference = new Map();
  const cursors = new Set();
  let cursor = null;

  do {
    const limit = Math.min(PAGE_SIZE, maxObservations - observations.length);
    const page = service.listTransactions(principal, { limit, cursor });
    if (!page || !Array.isArray(page.items) || (page.nextCursor !== null && typeof page.nextCursor !== 'string') || page.items.length > limit) {
      throw new TypeError('issuer_history_page_invalid');
    }

    for (const observation of page.items) {
      const reference = observation?.observationRef;
      if (typeof reference !== 'string' || !reference) throw new TypeError('issuer_history_observation_invalid');
      const serialized = JSON.stringify(observation);
      const prior = byReference.get(reference);
      if (prior !== undefined) {
        if (prior !== serialized) throw new TypeError('issuer_history_duplicate_conflict');
        continue;
      }
      byReference.set(reference, serialized);
      observations.push(observation);
    }

    if (page.nextCursor === null) {
      cursor = null;
      break;
    }
    if (!page.nextCursor || page.nextCursor.length > 2048 || cursors.has(page.nextCursor) || page.nextCursor === cursor) {
      throw new TypeError('issuer_history_cursor_invalid');
    }
    if (page.items.length === 0) throw new TypeError('issuer_history_cursor_stalled');
    cursors.add(page.nextCursor);
    cursor = page.nextCursor;
  } while (observations.length < maxObservations);

  return Object.freeze({
    observations: Object.freeze(observations),
    scannedCount: observations.length,
    truncated: cursor !== null,
    providerCoverage: 'unknown',
  });
}
