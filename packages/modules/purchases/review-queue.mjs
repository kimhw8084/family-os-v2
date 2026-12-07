const REVIEW_QUEUES = new Set(['all', 'exceptions']);

const EXCEPTION_FILTER = `AND (
  r.stale_fact_count > 0 OR EXISTS (
    SELECT 1 FROM purchase_orders pending
    WHERE pending.review_ref = r.review_ref AND pending.household_id = r.household_id
      AND pending.owner_id = r.owner_id AND pending.review_state = 'pending_review'
      AND pending.automatic_source_observed_at IS NULL
  )
)`;

/** Return a private, keyset-paginated purchase review queue for one verified owner. */
/**
 * @param {{ prepare: (sql: string) => { get: (...args: unknown[]) => { createdAt: string } | undefined; all: (...args: unknown[]) => Array<{ reviewRef: string; createdAt: string }> } }} db
 * @param {{ householdId: string; userId: string }} principal
 * @param {{ queue?: 'all' | 'exceptions'; limit?: number; cursor?: { createdAt: string; reviewRef: string; queue?: 'all' | 'exceptions' } | null }} options
 * @returns {{ refs: Array<{ reviewRef: string; createdAt: string }>; queue: 'all' | 'exceptions'; hasMore: boolean; nextCursor: { createdAt: string; reviewRef: string; queue: 'all' | 'exceptions' } | null }}
 */
export function listPurchaseImportReviewRefs(db, principal, { queue = 'all', limit = 100, cursor = null } = {}) {
  if (!principal || typeof principal.householdId !== 'string' || typeof principal.userId !== 'string') {
    throw new TypeError('A verified owner scope is required');
  }
  if (!REVIEW_QUEUES.has(queue)) throw new TypeError('Invalid purchase review queue');
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new TypeError('Invalid purchase review page size');
  if (cursor !== null && (!cursor || typeof cursor !== 'object' || Array.isArray(cursor) ||
      typeof cursor.createdAt !== 'string' || typeof cursor.reviewRef !== 'string' ||
      (cursor.queue !== undefined && cursor.queue !== queue) ||
      (cursor.queue === undefined && queue !== 'all'))) {
    throw new TypeError('Invalid purchase review cursor');
  }

  const exceptionFilter = queue === 'exceptions' ? EXCEPTION_FILTER : '';
  let rows;
  if (cursor) {
    const anchor = db.prepare(`SELECT r.created_at AS createdAt FROM purchase_import_reviews r
      WHERE r.review_ref = ? AND r.household_id = ? AND r.owner_id = ? ${exceptionFilter}`)
      .get(cursor.reviewRef, principal.householdId, principal.userId);
    if (!anchor || anchor.createdAt !== cursor.createdAt) throw new TypeError('Invalid purchase review cursor');
    rows = db.prepare(`SELECT r.review_ref AS reviewRef, r.created_at AS createdAt FROM purchase_import_reviews r
      WHERE r.household_id = ? AND r.owner_id = ? ${exceptionFilter}
        AND (r.created_at < ? OR (r.created_at = ? AND r.review_ref < ?))
      ORDER BY r.created_at DESC, r.review_ref DESC LIMIT ?`)
      .all(principal.householdId, principal.userId, cursor.createdAt, cursor.createdAt, cursor.reviewRef, limit + 1);
  } else {
    rows = db.prepare(`SELECT r.review_ref AS reviewRef, r.created_at AS createdAt FROM purchase_import_reviews r
      WHERE r.household_id = ? AND r.owner_id = ? ${exceptionFilter}
      ORDER BY r.created_at DESC, r.review_ref DESC LIMIT ?`)
      .all(principal.householdId, principal.userId, limit + 1);
  }

  const hasMore = rows.length > limit;
  const refs = hasMore ? rows.slice(0, limit) : rows;
  const last = refs.at(-1);
  return {
    refs,
    queue,
    hasMore,
    nextCursor: hasMore && last ? { createdAt: last.createdAt, reviewRef: last.reviewRef, queue } : null,
  };
}
