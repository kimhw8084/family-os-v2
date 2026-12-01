const WORKER_ID = 'family-os-worker';
const WORKER_STALE_AFTER_MS = 30_000;

function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function filesystemBytes(filesystem) {
  if (!filesystem || typeof filesystem !== 'object') return null;
  try {
    const blockSize = BigInt(filesystem.bsize);
    const availableBlocks = BigInt(filesystem.bavail);
    const totalBlocks = BigInt(filesystem.blocks);
    if (blockSize <= 0n || availableBlocks < 0n || totalBlocks < 0n) return null;
    return { availableBytes: String(blockSize * availableBlocks), totalBytes: String(blockSize * totalBlocks) };
  } catch {
    return null;
  }
}

function workerState(row, now) {
  if (!row) return 'unobserved';
  if (row.state === 'stopped') return 'stopped';
  const heartbeat = Date.parse(row.last_heartbeat_at ?? '');
  const currentTime = Date.parse(now);
  if (!Number.isFinite(heartbeat) || !Number.isFinite(currentTime)) return 'unknown';
  const age = currentTime - heartbeat;
  if (age < -60_000) return 'clock_skew';
  if (age > WORKER_STALE_AFTER_MS) return 'stale';
  return row.state;
}

/**
 * Return an owner-scoped operational summary with no source or artifact identifiers.
 * @param {{ now?: string, filesystem?: { bsize: bigint | number, bavail: bigint | number, blocks: bigint | number } | null }} options
 */
export function readHouseholdSystemHealth(db, principal, { now = new Date().toISOString(), filesystem = null } = {}) {
  if (!db?.prepare || !principal?.householdId || !principal?.userId || principal.role !== 'owner') {
    const error = new Error('Owner access required');
    error.code = 'owner_access_required';
    throw error;
  }
  if (!Number.isFinite(Date.parse(now))) throw new TypeError('System health time must be a valid timestamp');

  const service = db.prepare(`SELECT state, last_heartbeat_at, last_success_at, detail_code
    FROM service_health WHERE service_id = ?`).get(WORKER_ID) ?? null;
  const queueStates = db.prepare(`SELECT state, COUNT(*) AS count FROM jobs
    WHERE household_id = ? AND owner_id = ? AND effect_class = 'internal'
    GROUP BY state`).all(principal.householdId, principal.userId);
  const queue = new Map(queueStates.map((row) => [row.state, safeCount(row.count)]));
  const lastSuccessfulJob = db.prepare(`SELECT MAX(a.finished_at) AS finished_at FROM job_attempts a
    JOIN jobs j ON j.job_id = a.job_id
    WHERE j.household_id = ? AND j.owner_id = ? AND a.outcome = 'succeeded'`)
    .get(principal.householdId, principal.userId)?.finished_at ?? null;

  const sourceRows = db.prepare(`SELECT c.provider,
      CASE WHEN g.connector_id IS NOT NULL THEN g.status ELSE c.status END AS status,
      CASE WHEN g.connector_id IS NOT NULL THEN g.last_attempt_at ELSE c.last_attempt_at END AS last_attempt_at,
      CASE WHEN g.connector_id IS NOT NULL THEN g.last_successful_read_at ELSE c.last_success_at END AS last_success_at,
      (SELECT COUNT(*) FROM source_accounts a JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
        WHERE a.connector_id = c.connector_id AND a.enabled = 1 AND ae.household_id = ce.household_id
          AND ae.owner_id = ce.owner_id AND ae.share_scope = 'private' AND ae.deleted_at IS NULL) AS account_count
    FROM source_connectors c
    JOIN entity_registry ce ON ce.entity_ref = c.entity_ref
    LEFT JOIN gmail_connector_credentials g ON g.connector_id = c.connector_id
      AND g.household_id = ce.household_id AND g.owner_id = ce.owner_id
    WHERE ce.household_id = ? AND ce.owner_id = ? AND ce.share_scope = 'private' AND ce.deleted_at IS NULL
    ORDER BY c.provider, c.created_at, c.connector_id`)
    .all(principal.householdId, principal.userId)
    .map((row) => ({
      provider: row.provider,
      status: row.status,
      lastAttemptAt: row.last_attempt_at ?? null,
      lastSuccessAt: row.last_success_at ?? null,
      enabledAccounts: safeCount(row.account_count),
      coverage: 'unknown',
    }));

  const artifactRow = db.prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(b.byte_size), 0) AS bytes
    FROM encrypted_artifact_blobs b
    JOIN source_artifacts a ON a.artifact_id = b.artifact_id
    JOIN entity_registry e ON e.entity_ref = a.entity_ref
    WHERE b.household_id = ? AND b.owner_id = ? AND b.storage_state = 'present'
      AND e.household_id = ? AND e.owner_id = ? AND e.share_scope = 'private' AND e.deleted_at IS NULL`)
    .get(principal.householdId, principal.userId, principal.householdId, principal.userId);
  const storedEvidenceCount = safeCount(artifactRow.count);
  const storedEvidenceBytes = safeCount(artifactRow.bytes);
  const heartbeat = service?.last_heartbeat_at ?? null;

  return {
    generatedAt: now,
    worker: {
      state: workerState(service, now),
      reportedState: service?.state ?? 'unobserved',
      lastHeartbeatAt: heartbeat,
      lastSuccessfulAt: service?.last_success_at ?? lastSuccessfulJob,
      queuedJobs: queue.get('queued') ?? 0,
      leasedJobs: queue.get('leased') ?? 0,
      jobsNeedingAttention: (queue.get('failed') ?? 0) + (queue.get('blocked') ?? 0),
      hasOperationalIssue: Boolean(service?.detail_code),
    },
    sources: sourceRows,
    storage: {
      storedEvidenceCount,
      storedEvidenceBytes: storedEvidenceBytes === null ? null : String(storedEvidenceBytes),
      filesystem: filesystemBytes(filesystem),
    },
  };
}
