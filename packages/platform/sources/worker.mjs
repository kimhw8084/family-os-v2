import { createAction } from '../actions/index.mjs';
import { requireEntityWrite } from '../authz/index.mjs';

const REVIEW_STATES = new Set(['degraded', 'stale', 'revoked', 'blocked']);

function sourceHealthReview({ db, principal, job, assertCurrentAuthorization, now }) {
  const payload = JSON.parse(job.payload_json ?? '{}');
  const connectorId = payload.source_connector_ref;
  if (typeof connectorId !== 'string' || connectorId !== job.subject_ref) {
    throw Object.assign(new Error('Invalid source reference'), { code: 'invalid_source_reference' });
  }

  assertCurrentAuthorization();
  const connector = db.prepare(`
    SELECT c.status, c.entity_ref
    FROM source_connectors c
    JOIN entity_registry e ON e.entity_ref = c.entity_ref
    WHERE c.connector_id = ? AND e.household_id = ? AND e.deleted_at IS NULL
  `).get(connectorId, principal.householdId);
  if (!connector) {
    throw Object.assign(new Error('Source is unavailable'), { code: 'source_unavailable' });
  }

  requireEntityWrite(db, principal, connector.entity_ref);
  if (!REVIEW_STATES.has(connector.status)) return { status: 'recovered' };

  const existing = db.prepare(`SELECT action_id FROM actions
    WHERE subject_ref = ? AND kind = 'source.health_review'
      AND state IN ('proposed', 'open', 'acknowledged', 'deferred', 'ready_for_owner', 'blocked')
    ORDER BY created_at DESC, action_id DESC LIMIT 1`)
    .get(connector.entity_ref);
  if (existing) return { actionId: existing.action_id, status: 'already_opened' };

  // Include the persistent job ID so a later failure episode can create a new action
  // after the owner has completed or dismissed the previous review.
  const obligationKey = `source-health:${connectorId}:${job.job_id}`;
  const action = createAction(db, principal, {
    subjectRef: connector.entity_ref,
    obligationKey,
    kind: 'source.health_review',
    assigneeUserId: principal.userId,
    label: 'Review source connection',
    priority: 2,
    now,
  });
  return { actionId: action.actionId, status: 'created' };
}

export function createSourceWorkerHandlers() {
  return Object.freeze({
    'platform.source_health_review': sourceHealthReview,
  });
}
