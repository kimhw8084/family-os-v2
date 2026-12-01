import { randomUUID } from 'node:crypto';
import { NotFoundError, getScopedEntity, resolvePrincipal } from '../authz/index.mjs';

const JOB_TYPE = /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9_]*){1,4}$/;
const KEY = /^[A-Za-z0-9:._/-]{8,180}$/;
const BLOCKED_KEYS = /password|passwd|secret|token|cookie|authorization|credential|email_body|html|raw_content|qr_data|label_data|file_path|address/i;
const SAFE_REFERENCE = /^(?!.*(?:@|:\/\/|\?\?|\.\.|\\|\s))[A-Za-z0-9][A-Za-z0-9._:/-]{0,179}$/;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

function requireInstant(value, name) {
  if (typeof value !== 'string' || !ISO_INSTANT.test(value) || !Number.isFinite(Date.parse(value))) throw new TypeError(`${name} must be a UTC timestamp`);
}

function assertReferencePayload(value, path = 'payload') {
  if (value === null || typeof value === 'boolean' || Number.isSafeInteger(value)) return;
  if (typeof value === 'string') {
    if (!SAFE_REFERENCE.test(value)) throw new TypeError(`${path} must be an opaque reference or safe code`);
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > 100) throw new TypeError(`${path} list is too large`);
    for (const item of value) assertReferencePayload(item, path);
    return;
  }
  if (!value || typeof value !== 'object') throw new TypeError(`${path} must contain references only`);
  for (const [key, child] of Object.entries(value)) {
    if (BLOCKED_KEYS.test(key) || !/^(?:[a-z][a-z0-9_]*_(?:id|ref|version|status|state|kind|code|count)|id|version|status|state|kind|code|count)$/.test(key)) {
      throw new TypeError(`Job payload field is not a safe reference: ${key}`);
    }
    assertReferencePayload(child, `${path}.${key}`);
  }
}

function safeCode(code) {
  if (typeof code !== 'string' || !/^[a-z0-9_]{1,64}$/i.test(code)) throw new TypeError('Use a safe error code, not an exception message');
  return code;
}

function backoffMs(attemptCount, baseMs, maxMs) {
  return Math.min(maxMs, baseMs * 2 ** Math.max(0, attemptCount - 1));
}

export function enqueueJob(db, principal, {
  jobKey,
  jobType,
  subjectRef = null,
  payload = {},
  priority = 3,
  runAfter = new Date().toISOString(),
  maxAttempts = 5,
  now = new Date().toISOString(),
}) {
  const actor = resolvePrincipal(db, principal);
  if (actor.role === 'read_only') throw new NotFoundError();
  if (typeof jobKey !== 'string' || !KEY.test(jobKey)) throw new TypeError('Job key must be stable and namespaced');
  if (typeof jobType !== 'string' || !JOB_TYPE.test(jobType)) throw new TypeError('Invalid job type');
  if (!Number.isInteger(priority) || priority < 0 || priority > 5) throw new TypeError('Invalid job priority');
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 20) throw new TypeError('Invalid attempt limit');
  requireInstant(now, 'now');
  requireInstant(runAfter, 'runAfter');
  if (subjectRef) getScopedEntity(db, actor, subjectRef, { access: 'full' });
  assertReferencePayload(payload);
  const create = db.transaction(() => {
    const prior = db.prepare('SELECT job_id, job_type, subject_ref FROM jobs WHERE household_id = ? AND job_key = ?').get(actor.householdId, jobKey);
    if (prior) {
      if (prior.job_type !== jobType || prior.subject_ref !== subjectRef) throw new Error('Job key already belongs to a different obligation');
      return { jobId: prior.job_id, duplicate: true };
    }
    const jobId = randomUUID();
    db.prepare(`INSERT INTO jobs (job_id, household_id, owner_id, requested_by_user_id, subject_ref, job_key, job_type, effect_class, payload_json, priority, run_after, max_attempts, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'internal', ?, ?, ?, ?, ?, ?)`)
      .run(jobId, actor.householdId, actor.userId, actor.userId, subjectRef, jobKey, jobType, JSON.stringify(payload), priority, runAfter, maxAttempts, now, now);
    return { jobId, duplicate: false };
  });
  return create.immediate();
}

function finishExpiredLeases(db, now) {
  const expired = db.prepare(`SELECT job_id, lease_owner, attempt_count, max_attempts FROM jobs WHERE state = 'leased' AND lease_expires_at <= ?`).all(now);
  for (const job of expired) {
    const terminal = job.attempt_count >= job.max_attempts;
    const outcome = terminal ? 'failed' : 'retry';
    db.prepare(`UPDATE job_attempts SET finished_at = ?, outcome = ?, error_code = 'lease_expired' WHERE job_id = ? AND worker_id = ? AND outcome = 'started'`)
      .run(now, outcome, job.job_id, job.lease_owner);
    db.prepare(`UPDATE jobs SET state = ?, lease_owner = NULL, lease_expires_at = NULL, last_error_code = ?, run_after = ?, updated_at = ? WHERE job_id = ? AND state = 'leased' AND lease_expires_at <= ?`)
      .run(terminal ? 'failed' : 'queued', 'lease_expired', now, now, job.job_id, now);
  }
}

export function claimJob(db, workerId, {
  now = new Date().toISOString(),
  leaseMs = 60_000,
} = {}) {
  if (typeof workerId !== 'string' || workerId.length < 1 || workerId.length > 120) throw new TypeError('Worker ID is required');
  if (!Number.isInteger(leaseMs) || leaseMs < 1000 || leaseMs > 900_000) throw new TypeError('Invalid job lease');
  requireInstant(now, 'now');
  const leaseUntil = new Date(Date.parse(now) + leaseMs).toISOString();
  const claim = db.transaction(() => {
    finishExpiredLeases(db, now);
    const row = db.prepare(`SELECT job_id FROM jobs WHERE state = 'queued' AND effect_class = 'internal' AND run_after <= ? ORDER BY priority DESC, run_after, created_at, job_id LIMIT 1`).get(now);
    if (!row) return null;
    const update = db.prepare(`UPDATE jobs SET state = 'leased', lease_owner = ?, lease_expires_at = ?, heartbeat_at = ?, attempt_count = attempt_count + 1, updated_at = ? WHERE job_id = ? AND state = 'queued'`)
      .run(workerId, leaseUntil, now, now, row.job_id);
    if (update.changes !== 1) return null;
    const attemptId = randomUUID();
    db.prepare(`INSERT INTO job_attempts (attempt_id, job_id, worker_id, started_at, outcome) VALUES (?, ?, ?, ?, 'started')`)
      .run(attemptId, row.job_id, workerId, now);
    return db.prepare('SELECT * FROM jobs WHERE job_id = ?').get(row.job_id);
  });
  return claim.immediate();
}

export function heartbeatJob(db, jobId, workerId, { now = new Date().toISOString(), leaseMs = 60_000 } = {}) {
  if (!Number.isInteger(leaseMs) || leaseMs < 1000 || leaseMs > 900_000) throw new TypeError('Invalid job lease');
  requireInstant(now, 'now');
  const result = db.prepare(`UPDATE jobs SET heartbeat_at = ?, lease_expires_at = ?, updated_at = ? WHERE job_id = ? AND state = 'leased' AND lease_owner = ? AND lease_expires_at > ?`)
    .run(now, new Date(Date.parse(now) + leaseMs).toISOString(), now, jobId, workerId, now);
  return result.changes === 1;
}

function getActiveAttempt(db, jobId, workerId) {
  return db.prepare(`SELECT attempt_id FROM job_attempts WHERE job_id = ? AND worker_id = ? AND outcome = 'started' ORDER BY started_at DESC LIMIT 1`).get(jobId, workerId);
}

export function completeJob(db, jobId, workerId, { now = new Date().toISOString() } = {}) {
  requireInstant(now, 'now');
  const complete = db.transaction(() => {
    const job = db.prepare(`SELECT job_id FROM jobs WHERE job_id = ? AND state = 'leased' AND lease_owner = ? AND lease_expires_at > ?`).get(jobId, workerId, now);
    if (!job) return false;
    const attempt = getActiveAttempt(db, jobId, workerId);
    if (!attempt) return false;
    db.prepare(`UPDATE jobs SET state = 'succeeded', lease_owner = NULL, lease_expires_at = NULL, last_error_code = NULL, updated_at = ? WHERE job_id = ?`)
      .run(now, jobId);
    db.prepare(`UPDATE job_attempts SET finished_at = ?, outcome = 'succeeded' WHERE attempt_id = ? AND outcome = 'started'`).run(now, attempt.attempt_id);
    return true;
  });
  return complete.immediate();
}

export function failJob(db, jobId, workerId, errorCode, {
  now = new Date().toISOString(),
  retryable = true,
  baseDelayMs = 1000,
  maxDelayMs = 3_600_000,
} = {}) {
  safeCode(errorCode);
  requireInstant(now, 'now');
  const fail = db.transaction(() => {
    const job = db.prepare(`SELECT attempt_count, max_attempts FROM jobs WHERE job_id = ? AND state = 'leased' AND lease_owner = ? AND lease_expires_at > ?`).get(jobId, workerId, now);
    if (!job) return false;
    const attempt = getActiveAttempt(db, jobId, workerId);
    if (!attempt) return false;
    const retry = retryable && job.attempt_count < job.max_attempts;
    const runAfter = new Date(Date.parse(now) + backoffMs(job.attempt_count, baseDelayMs, maxDelayMs)).toISOString();
    db.prepare(`UPDATE jobs SET state = ?, lease_owner = NULL, lease_expires_at = NULL, last_error_code = ?, run_after = ?, updated_at = ? WHERE job_id = ?`)
      .run(retry ? 'queued' : 'failed', errorCode, runAfter, now, jobId);
    db.prepare(`UPDATE job_attempts SET finished_at = ?, outcome = ?, error_code = ? WHERE attempt_id = ? AND outcome = 'started'`)
      .run(now, retry ? 'retry' : 'failed', errorCode, attempt.attempt_id);
    return retry;
  });
  return fail.immediate();
}

export function blockJob(db, jobId, workerId, errorCode = 'authorization_revoked', { now = new Date().toISOString() } = {}) {
  safeCode(errorCode);
  requireInstant(now, 'now');
  const block = db.transaction(() => {
    const job = db.prepare(`SELECT 1 FROM jobs WHERE job_id = ? AND state = 'leased' AND lease_owner = ? AND lease_expires_at > ?`).get(jobId, workerId, now);
    if (!job) return false;
    const attempt = getActiveAttempt(db, jobId, workerId);
    if (!attempt) return false;
    db.prepare(`UPDATE jobs SET state = 'blocked', lease_owner = NULL, lease_expires_at = NULL, last_error_code = ?, updated_at = ? WHERE job_id = ?`)
      .run(errorCode, now, jobId);
    db.prepare(`UPDATE job_attempts SET finished_at = ?, outcome = 'blocked', error_code = ? WHERE attempt_id = ? AND outcome = 'started'`)
      .run(now, errorCode, attempt.attempt_id);
    return true;
  });
  return block.immediate();
}

export function runJobOnce(db, workerId, handlers, {
  now = new Date().toISOString(),
  leaseMs = 60_000,
  clock = () => new Date().toISOString(),
} = {}) {
  const job = claimJob(db, workerId, { now, leaseMs });
  if (!job) return { claimed: false };
  const handler = handlers?.[job.job_type];
  if (typeof handler !== 'function') {
    failJob(db, job.job_id, workerId, 'unregistered_job_type', { now, retryable: false });
    return { claimed: true, failed: true, jobId: job.job_id };
  }
  if (handler.constructor?.name === 'AsyncFunction') {
    failJob(db, job.job_id, workerId, 'async_handler_unsupported', { now, retryable: false });
    return { claimed: true, failed: true, jobId: job.job_id };
  }
  try {
    const process = db.transaction(() => {
      const principal = resolvePrincipal(db, { userId: job.requested_by_user_id, householdId: job.household_id });
      const assertCurrentAuthorization = () => {
        const currentPrincipal = resolvePrincipal(db, { userId: job.requested_by_user_id, householdId: job.household_id });
        if (job.subject_ref) getScopedEntity(db, currentPrincipal, job.subject_ref, { access: 'full' });
        const lease = db.prepare(`SELECT 1 FROM jobs WHERE job_id = ? AND state = 'leased' AND lease_owner = ? AND lease_expires_at > ?`)
          .get(job.job_id, workerId, clock());
        if (!lease) throw Object.assign(new Error('Job lease expired'), { code: 'lease_lost' });
        return currentPrincipal;
      };
      if (job.subject_ref) getScopedEntity(db, principal, job.subject_ref, { access: 'full' });
      const current = assertCurrentAuthorization();
      const value = handler({ db, principal: current, job, now, assertCurrentAuthorization });
      if (value && typeof value.then === 'function') throw new TypeError('Platform worker handlers must complete synchronously inside the database transaction');
      if (!completeJob(db, job.job_id, workerId, { now: clock() })) throw Object.assign(new Error('Job lease expired before commit'), { code: 'lease_lost' });
      return true;
    });
    const completed = process.immediate();
    return { claimed: true, completed, jobId: job.job_id };
  } catch (error) {
    if (error instanceof NotFoundError || error?.status === 401) {
      blockJob(db, job.job_id, workerId, 'authorization_revoked', { now: clock() });
      return { claimed: true, blocked: true, jobId: job.job_id };
    }
    const code = /^[a-z0-9_]{1,64}$/i.test(error?.code ?? '') ? error.code : 'handler_failed';
    const retry = failJob(db, job.job_id, workerId, code, { now: clock(), retryable: code !== 'lease_lost' });
    return { claimed: true, retry, jobId: job.job_id, errorCode: code };
  }
}

