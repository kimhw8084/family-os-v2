import { createHash } from 'node:crypto';
import { createAction } from '../actions/index.mjs';
import { consumeEvent } from '../events/index.mjs';
import { getScopedEntity, NotFoundError, resolvePrincipal } from '../authz/index.mjs';

export const ACTION_CENTER_CONSUMER_ID = 'platform.action-center.v1';
const ACTION_STATES = new Set(['proposed', 'open', 'acknowledged', 'deferred', 'ready_for_owner', 'human_asserted', 'verified', 'blocked', 'dismissed']);
const OPEN_STATES = ['proposed', 'open', 'acknowledged', 'deferred', 'ready_for_owner', 'human_asserted', 'blocked'];
const DEADLINE_STATES = new Set(['unknown', 'estimated', 'confirmed', 'stale', 'disputed', 'superseded']);
const EVENT_TYPES = new Set([
  'action', 'deadline', 'calendar_event', 'benefit_reset', 'statement_close', 'statement_due', 'payment_due',
  'welcome_spend', 'enrollment', 'retention_spend', 'return_request_by', 'return_ship_by', 'return_dropoff_by',
  'return_receive_by', 'refund_followup', 'warranty_claim', 'dispute_by', 'offer_expiry', 'bonus_deadline',
  'closure_review', 'subscription_cancel_by', 'pickup_by', 'deadline_review', 'return_deadline', 'return_decision_action_on', 'refund_reversal',
]);
const ACTION_TITLES = Object.freeze({
  'platform.deadline_verification': 'Verify source timing',
  'platform.worker_projection': 'Review household task',
  'purchases.deadline_review': 'Review item return timing',
  'purchases.return_decision': 'Review return decision',
  'purchases.return_decision_reminder': 'Decide whether to return this item',
  'purchases.refund_reversal_payment': 'Reconcile reversed refund',
  'purchases.refund_reversal_return': 'Review item after refund reversal',
  'purchases.gmail_receipt_review': 'Review return receipt match',
  'source.health_review': 'Check source connection',
  'source.import_review': 'Review imported source',
  'wallet.issuer_terms_review': 'Review issuer benefit terms',
  'wallet.issuer_card_discovery_review': 'Review changed card match',
  'wallet.issuer_purchase_use_review': 'Review possible benefit use',
});
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,179}$/;
const SAFE_KIND = /^[a-z][a-z0-9_.-]{1,63}$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const UTC_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

function requireInstant(value) {
  if (typeof value !== 'string' || !UTC_INSTANT.test(value) || !Number.isFinite(Date.parse(value))) throw new TypeError('Projection time must be a UTC instant');
  return value;
}

function validDateOnly(value) {
  if (typeof value !== 'string' || !DATE_ONLY.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function validInstant(value) {
  return typeof value === 'string' && UTC_INSTANT.test(value) && Number.isFinite(Date.parse(value));
}

function validTimezone(value) {
  if (typeof value !== 'string' || !value) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: value }).format(0); return true; } catch { return false; }
}

function safeEventType(value, fallback = 'deadline') {
  return typeof value === 'string' && EVENT_TYPES.has(value) ? value : fallback;
}

function deadlineProjection(deadline) {
  if (!deadline || !deadline.evidence_ref || !DEADLINE_STATES.has(deadline.verification_status) ||
      !['confirmed', 'estimated', 'stale', 'disputed'].includes(deadline.verification_status)) {
    return { dateKind: 'unknown', localDate: null, instantUtc: null, timezone: null, status: 'unknown', evidenceRef: null };
  }
  if (deadline.date_kind === 'local_date' && validDateOnly(deadline.local_date)) {
    return {
      dateKind: 'local_date', localDate: deadline.local_date, instantUtc: null,
      timezone: validTimezone(deadline.timezone) ? deadline.timezone : null,
      status: deadline.verification_status, evidenceRef: deadline.evidence_ref,
    };
  }
  if (deadline.date_kind === 'instant' && validInstant(deadline.instant_utc)) {
    return {
      dateKind: 'instant', localDate: null, instantUtc: deadline.instant_utc,
      timezone: validTimezone(deadline.timezone) ? deadline.timezone : null,
      status: deadline.verification_status, evidenceRef: deadline.evidence_ref,
    };
  }
  return { dateKind: 'unknown', localDate: null, instantUtc: null, timezone: null, status: 'unknown', evidenceRef: null };
}

function projectAction(db, event, now) {
  const action = db.prepare(`SELECT a.action_id, a.subject_ref, a.assignee_user_id, a.source_ref, a.priority, a.state, a.due_ref,
      e.household_id, e.owner_id, e.version, e.deleted_at
    FROM actions a JOIN entity_registry e ON e.entity_ref = a.entity_ref
    WHERE a.action_id = ?`).get(event.subjectRef);
  if (!action || action.deleted_at || action.household_id !== event.householdId || action.owner_id !== event.ownerId) {
    db.prepare('DELETE FROM action_center_projection WHERE action_id = ?').run(event.subjectRef);
    return;
  }
  const deadline = action.due_ref
    ? db.prepare(`SELECT obligation_ref, deadline_kind, date_kind, local_date, instant_utc, timezone, evidence_ref, verification_status
        FROM deadlines WHERE entity_ref = ? AND state != 'superseded'`).get(action.due_ref)
    : undefined;
  const due = deadlineProjection(deadline);
  db.prepare(`INSERT INTO action_center_projection
      (action_id, household_id, owner_id, assignee_user_id, state, priority, action_version, subject_ref, source_ref,
       deadline_ref, deadline_obligation_ref, deadline_kind, date_kind, local_date, instant_utc, timezone, deadline_status,
       deadline_evidence_ref, last_event_id, projected_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(action_id) DO UPDATE SET household_id = excluded.household_id, owner_id = excluded.owner_id,
      assignee_user_id = excluded.assignee_user_id, state = excluded.state, priority = excluded.priority,
      action_version = excluded.action_version, subject_ref = excluded.subject_ref, source_ref = excluded.source_ref,
      deadline_ref = excluded.deadline_ref, deadline_obligation_ref = excluded.deadline_obligation_ref,
      deadline_kind = excluded.deadline_kind, date_kind = excluded.date_kind,
      local_date = excluded.local_date, instant_utc = excluded.instant_utc, timezone = excluded.timezone,
      deadline_status = excluded.deadline_status, deadline_evidence_ref = excluded.deadline_evidence_ref,
      last_event_id = excluded.last_event_id, projected_at = excluded.projected_at`)
    .run(action.action_id, action.household_id, action.owner_id, action.assignee_user_id, action.state, action.priority,
      action.version, action.subject_ref, action.source_ref, action.due_ref, deadline?.obligation_ref ?? null, deadline?.deadline_kind ?? null,
      due.dateKind, due.localDate, due.instantUtc, due.timezone, due.status, due.evidenceRef, event.eventId, now);
}

function ensureDeadlineVerificationAction(db, deadlineRef, householdId, now) {
  const deadline = db.prepare(`SELECT d.obligation_ref, d.deadline_kind, d.date_kind, d.local_date, d.instant_utc,
      d.evidence_ref, d.verification_status, d.state, e.owner_id AS ownerId
    FROM deadlines d JOIN entity_registry e ON e.entity_ref = d.entity_ref
    WHERE d.entity_ref = ? AND e.household_id = ? AND e.deleted_at IS NULL`).get(deadlineRef, householdId);
  if (!deadline || !['active', 'acknowledged', 'missed'].includes(deadline.state)) return null;
  const currentFact = deadlineProjection({
    date_kind: deadline.date_kind, local_date: deadline.local_date, instant_utc: deadline.instant_utc,
    evidence_ref: deadline.evidence_ref, verification_status: deadline.verification_status,
  });
  if (currentFact.dateKind !== 'unknown') return null;
  const digest = createHash('sha256').update(deadlineRef).digest('hex');
  const obligationKey = `deadline-verify:${digest}`;
  const existing = db.prepare('SELECT action_id FROM actions WHERE obligation_key = ? AND subject_ref = ?').get(obligationKey, deadlineRef);
  if (existing) return existing.action_id;
  const actor = resolvePrincipal(db, { userId: deadline.ownerId, householdId });
  const created = createAction(db, actor, {
    subjectRef: deadlineRef,
    obligationKey,
    kind: 'platform.deadline_verification',
    label: 'Verify deadline source fact',
    priority: 2,
    now,
  });
  projectAction(db, { subjectRef: created.actionId, householdId, ownerId: deadline.ownerId, eventId: created.eventId }, now);
  return created.actionId;
}

function projectDeadlineActions(db, event, now) {
  const deadlineOwner = db.prepare(`SELECT e.owner_id AS ownerId FROM deadlines d
    JOIN entity_registry e ON e.entity_ref = d.entity_ref
    WHERE d.entity_ref = ? AND e.household_id = ? AND e.deleted_at IS NULL`).get(event.subjectRef, event.householdId);
  if (!deadlineOwner || deadlineOwner.ownerId !== event.ownerId) return;
  const rows = db.prepare(`SELECT a.action_id, e.household_id, e.owner_id
    FROM actions a JOIN entity_registry e ON e.entity_ref = a.entity_ref
    WHERE e.household_id = ? AND a.due_ref = ? AND e.deleted_at IS NULL ORDER BY a.action_id`)
    .all(event.householdId, event.subjectRef);
  for (const row of rows) projectAction(db, { ...event, subjectRef: row.action_id, householdId: row.household_id, ownerId: row.owner_id }, now);
  ensureDeadlineVerificationAction(db, event.subjectRef, event.householdId, now);
}

/** Consume relevant outbox events into a rebuildable, reference-only projection. */
export function processActionCenterOutbox(db, householdId, { now = new Date().toISOString(), limit = 500 } = {}) {
  requireInstant(now);
  if (typeof householdId !== 'string' || !ID.test(householdId)) throw new TypeError('Household scope is required');
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new TypeError('Invalid action projection batch size');
  const events = db.prepare(`SELECT o.event_id FROM event_outbox o
    LEFT JOIN consumer_receipts c ON c.consumer_id = ? AND c.event_id = o.event_id
    WHERE o.household_id = ? AND o.event_type IN ('action.changed', 'deadline.changed') AND c.event_id IS NULL
    ORDER BY o.recorded_at, o.event_id LIMIT ?`).all(ACTION_CENTER_CONSUMER_ID, householdId, limit);
  let processed = 0;
  for (const { event_id: eventId } of events) {
    const result = consumeEvent(db, ACTION_CENTER_CONSUMER_ID, eventId, {
      supportedVersions: [1],
      now,
      handlers: {
        'action.changed': (event, tx) => projectAction(tx, event, now),
        'deadline.changed': (event, tx) => projectDeadlineActions(tx, event, now),
      },
    });
    if (result.processed) processed += 1;
  }
  return { processed, remaining: db.prepare(`SELECT COUNT(*) AS count FROM event_outbox o
    LEFT JOIN consumer_receipts c ON c.consumer_id = ? AND c.event_id = o.event_id
    WHERE o.household_id = ? AND o.event_type IN ('action.changed', 'deadline.changed') AND c.event_id IS NULL`)
    .get(ACTION_CENTER_CONSUMER_ID, householdId).count };
}

function requireHouseholdMember(db, principal, userId) {
  if (typeof userId !== 'string' || !ID.test(userId) || !db.prepare(`SELECT 1 FROM household_memberships WHERE household_id = ? AND user_id = ? AND status = 'active'`).get(principal.householdId, userId)) {
    throw new NotFoundError();
  }
}

function visibleFact(db, principal, row) {
  if (!row.deadline_ref || row.date_kind === 'unknown' || !row.deadline_evidence_ref) return { dateKind: 'unknown', localDate: null, instantUtc: null, timezone: null, status: 'unknown' };
  try {
    getScopedEntity(db, principal, row.deadline_ref, { access: 'full' });
    getScopedEntity(db, principal, row.deadline_evidence_ref, { access: 'full' });
  } catch (error) {
    if (error instanceof NotFoundError) return { dateKind: 'unknown', localDate: null, instantUtc: null, timezone: null, status: 'unknown' };
    throw error;
  }
  return { dateKind: row.date_kind, localDate: row.local_date, instantUtc: row.instant_utc, timezone: row.timezone, status: row.deadline_status };
}

function canSeeReference(db, principal, reference) {
  if (!reference) return false;
  try { getScopedEntity(db, principal, reference, { access: 'full' }); return true; }
  catch (error) { if (error instanceof NotFoundError) return false; throw error; }
}

function actionOutput(db, principal, row, memberNames) {
  let access;
  try { access = getScopedEntity(db, principal, row.action_id, { access: 'summary' }); }
  catch (error) { if (error instanceof NotFoundError) return null; throw error; }
  const due = visibleFact(db, principal, row);
  const directSourceVisible = canSeeReference(db, principal, row.source_ref) ? row.source_ref : null;
  const evidenceSourceVisible = due.dateKind !== 'unknown' && canSeeReference(db, principal, row.deadline_evidence_ref) ? row.deadline_evidence_ref : null;
  const purchaseDeadlineReview = row.action_kind === 'purchases.deadline_review';
  const purchaseReturnDecisionReminder = row.action_kind === 'purchases.return_decision_reminder';
  const refundReversalPayment = row.action_kind === 'purchases.refund_reversal_payment';
  const refundReversalReturn = row.action_kind === 'purchases.refund_reversal_return';
  const gmailReceiptReview = row.action_kind === 'purchases.gmail_receipt_review';
  const issuerBenefitTermsReview = row.action_kind === 'wallet.issuer_terms_review';
  const issuerCardDiscoveryReview = row.action_kind === 'wallet.issuer_card_discovery_review';
  const issuerPurchaseUseReview = row.action_kind === 'wallet.issuer_purchase_use_review';
  const purchaseItemRef = (purchaseDeadlineReview || purchaseReturnDecisionReminder || refundReversalReturn) && row.owner_id === principal.userId && canSeeReference(db, principal, row.subject_ref)
    ? row.subject_ref : undefined;
  const workflowHref = issuerBenefitTermsReview && access.access === 'full' && row.owner_id === principal.userId && canSeeReference(db, principal, row.subject_ref)
    ? `/wallet/benefits?benefitRef=${encodeURIComponent(row.subject_ref)}`
    : issuerCardDiscoveryReview && access.access === 'full' && row.owner_id === principal.userId && canSeeReference(db, principal, row.subject_ref)
    ? '/wallet'
    : issuerPurchaseUseReview && access.access === 'full' && row.owner_id === principal.userId && canSeeReference(db, principal, row.subject_ref)
    ? `/wallet/benefits?benefitRef=${encodeURIComponent(row.subject_ref)}`
    : refundReversalPayment && access.access === 'full' ? '/refunds'
    : gmailReceiptReview && access.access === 'full' && row.owner_id === principal.userId ? '/returns'
    : refundReversalReturn && purchaseItemRef ? `/orders?itemRef=${encodeURIComponent(purchaseItemRef)}`
      : undefined;
  const workflowLabel = issuerBenefitTermsReview && workflowHref ? 'Review benefit terms'
    : issuerCardDiscoveryReview && workflowHref ? 'Review card match'
    : issuerPurchaseUseReview && workflowHref ? 'Review benefit use'
    : refundReversalPayment ? 'Review refund' : gmailReceiptReview && workflowHref ? 'Review return package' : refundReversalReturn && purchaseItemRef ? 'Review item' : undefined;
  let returnDecisionReminder;
  if (purchaseReturnDecisionReminder && purchaseItemRef) {
    const reminder = db.prepare(`SELECT confirmed_return_deadline_date AS sourceDate,
        return_decision_action_date AS actionDate
      FROM purchase_order_items WHERE item_ref = ? AND household_id = ? AND owner_id = ?`)
      .get(row.subject_ref, principal.householdId, principal.userId);
    if (reminder?.sourceDate && reminder?.actionDate) {
      const bufferDays = Math.round((Date.parse(`${reminder.sourceDate}T00:00:00.000Z`) -
        Date.parse(`${reminder.actionDate}T00:00:00.000Z`)) / 86_400_000);
      if (Number.isSafeInteger(bufferDays) && bufferDays >= 0 && bufferDays <= 31) {
        returnDecisionReminder = { sourceDate: reminder.sourceDate, bufferDays };
      }
    }
  }
  return {
    actionId: row.action_id,
    version: access.access === 'full' ? access.entity.version : access.version,
    // Labels can contain owner-entered context. Keep them out of a shared projection and
    // expose only reviewed, system-defined task names.
    title: ACTION_TITLES[row.action_kind] ?? 'Review household task',
    state: row.state,
    priority: row.priority,
    ownerId: row.owner_id,
    assigneeUserId: row.assignee_user_id,
    assigneeName: row.assignee_user_id ? (memberNames.get(row.assignee_user_id) ?? 'Former member') : null,
    eventType: refundReversalPayment || refundReversalReturn ? 'refund_reversal'
      : purchaseDeadlineReview ? 'deadline_review' : row.deadline_kind ? safeEventType(row.deadline_kind) : 'action',
    sourceRef: directSourceVisible ?? evidenceSourceVisible,
    ...(purchaseItemRef ? { purchaseItemRef } : {}),
    ...(workflowHref ? { workflowHref } : {}),
    ...(workflowLabel ? { workflowLabel } : {}),
    ...(returnDecisionReminder ? { returnDecisionReminder } : {}),
    ...(issuerPurchaseUseReview ? { timingApplicable: false } : {}),
    deadline: due,
    canDelegate: access.access === 'full' && row.owner_id === principal.userId,
    canAcknowledge: access.access === 'full' && ['proposed', 'open'].includes(row.state) && (row.owner_id === principal.userId || row.assignee_user_id === principal.userId),
    canDefer: access.access === 'full' && ['proposed', 'open', 'acknowledged'].includes(row.state) && (row.owner_id === principal.userId || row.assignee_user_id === principal.userId),
    canComplete: access.access === 'full' && ['open', 'acknowledged', 'deferred', 'ready_for_owner'].includes(row.state) && (row.owner_id === principal.userId || row.assignee_user_id === principal.userId),
  };
}

function fetchActionRows(db, actor, states) {
  const clauses = ['p.household_id = ?', 'e.deleted_at IS NULL'];
  const params = [actor.householdId];
  if (states.length) {
    clauses.push(`p.state IN (${states.map(() => '?').join(',')})`);
    params.push(...states);
  }
  return db.prepare(`SELECT p.*, a.kind AS action_kind FROM action_center_projection p
    JOIN actions a ON a.action_id = p.action_id AND a.entity_ref = p.action_id
    JOIN entity_registry e ON e.entity_ref = p.action_id AND e.household_id = p.household_id AND e.owner_id = p.owner_id
    WHERE ${clauses.join(' AND ')} ORDER BY p.priority ASC, p.action_id`).all(...params);
}

function memberNames(db, actor) {
  return new Map(db.prepare(`SELECT m.user_id, COALESCE(NULLIF(u.name, ''), 'Member') AS name
    FROM household_memberships m LEFT JOIN user u ON u.id = m.user_id
    WHERE m.household_id = ? AND m.status = 'active'`).all(actor.householdId).map((row) => [row.user_id, row.name]));
}

function memberRoster(db, actor) {
  return db.prepare(`SELECT m.user_id AS userId, COALESCE(NULLIF(u.name, ''), 'Member') AS name, m.role
    FROM household_memberships m LEFT JOIN user u ON u.id = m.user_id
    WHERE m.household_id = ? AND m.status = 'active'
    ORDER BY name COLLATE NOCASE, m.user_id`).all(actor.householdId);
}

function prepareActionRows(db, principal, { states = OPEN_STATES, ownerId, assigneeUserId, sourceRef, limit = 500 } = {}) {
  const actor = resolvePrincipal(db, principal);
  if (!Array.isArray(states) || states.some((state) => !ACTION_STATES.has(state))) throw new TypeError('Invalid action state filter');
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new TypeError('Invalid action page size');
  if (ownerId) requireHouseholdMember(db, actor, ownerId);
  if (assigneeUserId) requireHouseholdMember(db, actor, assigneeUserId);
  if (sourceRef) getScopedEntity(db, actor, sourceRef, { access: 'full' });
  processActionCenterOutbox(db, actor.householdId);
  let rows = fetchActionRows(db, actor, states);
  if (ownerId) rows = rows.filter((row) => row.owner_id === ownerId);
  if (assigneeUserId) rows = rows.filter((row) => row.assignee_user_id === assigneeUserId);
  if (sourceRef) rows = rows.filter((row) => row.source_ref === sourceRef);
  const names = memberNames(db, actor);
  return { actor, rows: rows.slice(0, limit), names };
}

export function listActionInbox(db, principal, options = {}) {
  const { actor, rows, names } = prepareActionRows(db, principal, options);
  const actions = rows.map((row) => actionOutput(db, actor, row, names)).filter(Boolean);
  const members = memberRoster(db, actor);
  return {
    actions,
    delegateMembers: members.filter((member) => member.userId !== actor.userId && member.role !== 'read_only'),
    projectionPending: processActionCenterOutbox(db, actor.householdId).remaining > 0,
  };
}

function localDateAt(instantUtc, timezone) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(instantUtc));
  const part = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${part.year}-${part.month}-${part.day}`;
}

function calendarTime(event) {
  if (event.dateKind === 'local_date') return { calendarDate: event.localDate, sortInstant: null, sortRank: 0 };
  if (event.dateKind === 'instant' && validInstant(event.instantUtc)) {
    const timezone = validTimezone(event.timezone) ? event.timezone : event.viewerTimezone;
    return { calendarDate: localDateAt(event.instantUtc, timezone), sortInstant: Date.parse(event.instantUtc), sortRank: 1 };
  }
  return { calendarDate: null, sortInstant: null, sortRank: 2 };
}

function calendarSort(a, b) {
  return (a.calendarDate ?? '9999-99-99').localeCompare(b.calendarDate ?? '9999-99-99') ||
    a.sortRank - b.sortRank || (a.sortInstant ?? 0) - (b.sortInstant ?? 0) ||
    a.ownerId.localeCompare(b.ownerId) || a.id.localeCompare(b.id);
}

function calendarFilterAndLimit(rows, { fromDate, toDate, ownerId, eventType, sourceRef, limit }) {
  let selected = rows;
  if (fromDate) selected = selected.filter((row) => row.calendarDate !== null && row.calendarDate >= fromDate);
  if (toDate) selected = selected.filter((row) => row.calendarDate !== null && row.calendarDate <= toDate);
  if (ownerId) selected = selected.filter((row) => row.ownerId === ownerId);
  if (eventType) selected = selected.filter((row) => row.eventType === eventType);
  if (sourceRef) selected = selected.filter((row) => row.sourceRef === sourceRef);
  return selected.sort(calendarSort).slice(0, limit).map(({
    sortInstant: _sortInstant, sortRank: _sortRank, viewerTimezone: _viewerTimezone,
    conflictKey: _conflictKey, dateFingerprint: _dateFingerprint, ...row
  }) => row);
}

function markDeadlineConflicts(rows) {
  const datesByObligation = new Map();
  for (const row of rows) {
    if (!row.conflictKey || !row.dateFingerprint || row.dateStatus === 'unknown' || row.dateStatus === 'superseded') continue;
    const dates = datesByObligation.get(row.conflictKey) ?? new Set();
    dates.add(row.dateFingerprint);
    datesByObligation.set(row.conflictKey, dates);
  }
  for (const row of rows) row.conflict = Boolean(row.conflictKey && (datesByObligation.get(row.conflictKey)?.size ?? 0) > 1);
  return rows;
}

/** Return the date-aware calendar projection; private dates require separate deadline/evidence grants. */
export function listActionCalendar(db, principal, options = {}) {
  const {
    fromDate = null, toDate = null, ownerId, assigneeUserId, eventType, sourceRef, limit = 500,
  } = options;
  const { actor, rows: actionRows, names } = prepareActionRows(db, principal, {
    states: OPEN_STATES, ownerId, assigneeUserId, sourceRef: undefined, limit: 500,
  });
  if (fromDate && !validDateOnly(fromDate) || toDate && !validDateOnly(toDate) || fromDate && toDate && fromDate > toDate) throw new TypeError('Invalid calendar date range');
  if (eventType && !SAFE_KIND.test(eventType)) throw new TypeError('Invalid event type filter');
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new TypeError('Invalid calendar page size');
  if (sourceRef) getScopedEntity(db, actor, sourceRef, { access: 'full' });
  const configuredTimezone = db.prepare(`SELECT COALESCE(m.timezone, h.timezone) AS timezone FROM household_memberships m
    JOIN households h ON h.household_id = m.household_id WHERE m.household_id = ? AND m.user_id = ? AND m.status = 'active'`)
    .get(actor.householdId, actor.userId)?.timezone ?? 'UTC';
  const selectedTimezone = validTimezone(configuredTimezone) ? configuredTimezone : 'UTC';
  const rows = [];
  const actionDeadlineRefs = new Set();
  for (const row of actionRows) {
    const item = actionOutput(db, actor, row, names);
    if (!item) continue;
    if (row.deadline_ref) actionDeadlineRefs.add(row.deadline_ref);
    const time = calendarTime({ ...item.deadline, viewerTimezone: selectedTimezone });
    rows.push({
      id: row.action_id,
      ownerId: row.owner_id,
      assigneeUserId: row.assignee_user_id,
      assigneeName: row.assignee_user_id ? (names.get(row.assignee_user_id) ?? 'Former member') : null,
      eventType: item.eventType,
      title: item.title,
      state: row.state,
      priority: row.priority,
      dateKind: item.deadline.dateKind,
      dateStatus: item.deadline.status,
      localDate: item.deadline.localDate,
      instantUtc: item.deadline.instantUtc,
      timezone: item.deadline.timezone,
      sourceRef: item.sourceRef,
      ...time,
      viewerTimezone: selectedTimezone,
      conflictKey: row.deadline_obligation_ref ? `${row.owner_id}:${row.deadline_obligation_ref}:${row.deadline_kind}` : null,
      dateFingerprint: item.deadline.dateKind === 'local_date' ? `date:${item.deadline.localDate}` : item.deadline.dateKind === 'instant' ? `instant:${item.deadline.instantUtc}` : null,
    });
  }

  const deadlines = db.prepare(`SELECT d.deadline_id AS deadlineId, d.entity_ref AS deadlineRef, d.obligation_ref AS obligationRef,
      d.deadline_kind AS deadlineKind,
      d.date_kind AS dateKind, d.local_date AS localDate, d.instant_utc AS instantUtc, d.timezone,
      d.evidence_ref AS evidenceRef, d.verification_status AS verificationStatus, d.state,
      e.owner_id AS ownerId, e.deleted_at AS deletedAt
    FROM deadlines d JOIN entity_registry e ON e.entity_ref = d.entity_ref
    WHERE e.household_id = ? AND e.deleted_at IS NULL AND d.state IN ('active', 'acknowledged', 'missed')
    ORDER BY d.deadline_id`).all(actor.householdId);
  for (const deadline of deadlines) {
    if (assigneeUserId || actionDeadlineRefs.has(deadline.deadlineRef) || (ownerId && ownerId !== deadline.ownerId)) continue;
    let entityAccess;
    try { entityAccess = getScopedEntity(db, actor, deadline.deadlineRef, { access: 'summary' }); }
    catch (error) { if (error instanceof NotFoundError) continue; throw error; }
    const fact = entityAccess.access === 'full' ? deadlineProjection({
      date_kind: deadline.dateKind, local_date: deadline.localDate, instant_utc: deadline.instantUtc,
      timezone: deadline.timezone, evidence_ref: deadline.evidenceRef, verification_status: deadline.verificationStatus,
    }) : { dateKind: 'unknown', localDate: null, instantUtc: null, timezone: null, status: 'unknown', evidenceRef: null };
    const viewFact = visibleFact(db, actor, {
      deadline_ref: deadline.deadlineRef, date_kind: fact.dateKind, local_date: fact.localDate,
      instant_utc: fact.instantUtc, timezone: fact.timezone, deadline_status: fact.status,
      deadline_evidence_ref: fact.evidenceRef,
    });
    const source = fact.evidenceRef && canSeeReference(db, actor, fact.evidenceRef) ? fact.evidenceRef : null;
    const event = { ...viewFact, viewerTimezone: selectedTimezone };
    rows.push({
      id: deadline.deadlineId, ownerId: deadline.ownerId, assigneeUserId: null, assigneeName: null,
      eventType: safeEventType(deadline.deadlineKind), title: 'Household deadline', state: deadline.state, priority: 3,
      dateKind: viewFact.dateKind, dateStatus: viewFact.status, localDate: viewFact.localDate,
      instantUtc: viewFact.instantUtc, timezone: viewFact.timezone, sourceRef: source,
      ...calendarTime(event), viewerTimezone: selectedTimezone,
      conflictKey: `${deadline.ownerId}:${deadline.obligationRef}:${deadline.deadlineKind}`,
      dateFingerprint: viewFact.dateKind === 'local_date' ? `date:${viewFact.localDate}` : viewFact.dateKind === 'instant' ? `instant:${viewFact.instantUtc}` : null,
    });
  }

  const calendarEvents = db.prepare(`SELECT c.calendar_event_id AS eventId, c.entity_ref AS entityRef, c.event_kind AS eventKind,
      c.starts_at_utc AS startsAtUtc, c.local_date AS localDate, c.timezone, c.source_ref AS sourceRef,
      c.redaction_level AS redactionLevel, e.owner_id AS ownerId, e.deleted_at AS deletedAt
    FROM calendar_events c JOIN entity_registry e ON e.entity_ref = c.entity_ref
    WHERE e.household_id = ? AND e.deleted_at IS NULL ORDER BY c.calendar_event_id`).all(actor.householdId);
  for (const calendarEvent of calendarEvents) {
    if (assigneeUserId || (ownerId && ownerId !== calendarEvent.ownerId)) continue;
    let access;
    try { access = getScopedEntity(db, actor, calendarEvent.entityRef, { access: 'summary' }); }
    catch (error) { if (error instanceof NotFoundError) continue; throw error; }
    const sourceRefVisible = access.access === 'full' && canSeeReference(db, actor, calendarEvent.sourceRef) ? calendarEvent.sourceRef : null;
    const dateKind = access.access === 'full' && (calendarEvent.localDate ? validDateOnly(calendarEvent.localDate) : validInstant(calendarEvent.startsAtUtc))
      ? calendarEvent.localDate ? 'local_date' : 'instant' : 'unknown';
    const event = {
      dateKind, localDate: dateKind === 'local_date' ? calendarEvent.localDate : null,
      instantUtc: dateKind === 'instant' ? calendarEvent.startsAtUtc : null,
      timezone: validTimezone(calendarEvent.timezone) ? calendarEvent.timezone : null,
      viewerTimezone: selectedTimezone,
    };
    rows.push({
      id: calendarEvent.eventId, ownerId: calendarEvent.ownerId, assigneeUserId: null, assigneeName: null,
      eventType: safeEventType(calendarEvent.eventKind, 'calendar_event'), title: 'Household calendar event', state: 'scheduled', priority: 3,
      dateKind, dateStatus: access.access === 'full' ? 'owner_asserted' : 'unknown', localDate: event.localDate,
      instantUtc: event.instantUtc, timezone: event.timezone, sourceRef: sourceRefVisible,
      ...calendarTime(event), viewerTimezone: selectedTimezone,
    });
  }
  return {
    events: calendarFilterAndLimit(markDeadlineConflicts(rows), { fromDate, toDate, ownerId, eventType, sourceRef, limit }),
    owners: memberRoster(db, actor),
    timezone: selectedTimezone,
    projectionPending: processActionCenterOutbox(db, actor.householdId).remaining > 0,
  };
}
