-- Family OS v2 shared schema. One migration authority: packages/platform/db.
-- Sensitive fields and binary artifacts are never stored directly in this DB.

CREATE TABLE households (
  household_id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'America/Chicago',
  locale TEXT NOT NULL DEFAULT 'en-US',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  deleted_at TEXT
);

CREATE TABLE household_memberships (
  membership_id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(household_id),
  user_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'administrator', 'member', 'read_only')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'invited', 'suspended', 'revoked')),
  timezone TEXT,
  locale TEXT,
  session_epoch INTEGER NOT NULL DEFAULT 1 CHECK (session_epoch > 0),
  joined_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (household_id, user_id),
  UNIQUE (household_id, membership_id)
);
CREATE INDEX membership_user_status ON household_memberships(user_id, status, household_id);

CREATE TABLE household_invites (
  invite_id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(household_id),
  invited_by_user_id TEXT NOT NULL,
  intended_user_id TEXT,
  token_sha256 TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('administrator', 'member', 'read_only')),
  expires_at TEXT NOT NULL,
  accepted_by_user_id TEXT,
  accepted_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  CHECK ((accepted_by_user_id IS NULL) = (accepted_at IS NULL))
);
CREATE INDEX invites_active ON household_invites(household_id, expires_at) WHERE accepted_at IS NULL AND revoked_at IS NULL;

CREATE TABLE household_devices (
  device_id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(household_id),
  user_id TEXT NOT NULL,
  label TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT,
  revoked_at TEXT,
  UNIQUE (household_id, device_id)
);
CREATE INDEX devices_member ON household_devices(household_id, user_id, revoked_at);

CREATE TABLE consents (
  consent_id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(household_id),
  user_id TEXT NOT NULL,
  consent_type TEXT NOT NULL,
  resource_ref TEXT,
  scope_json TEXT NOT NULL DEFAULT '{}',
  granted_at TEXT NOT NULL,
  revoked_at TEXT,
  evidence_ref TEXT REFERENCES entity_registry(entity_ref),
  created_at TEXT NOT NULL,
  CHECK (json_valid(scope_json))
);
CREATE INDEX consent_active_resource ON consents(household_id, user_id, resource_ref, consent_type, revoked_at);

-- The registry is the canonical access-control/version/tombstone row for every
-- module entity. Domain tables hold values and reference this row by entity_ref.
CREATE TABLE entity_registry (
  entity_ref TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(household_id),
  module_id TEXT NOT NULL CHECK (module_id IN ('platform', 'wallet', 'purchases')),
  entity_type TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  share_scope TEXT NOT NULL DEFAULT 'private' CHECK (share_scope IN ('private', 'household_summary', 'household_full')),
  summary_json TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  UNIQUE (household_id, entity_ref),
  UNIQUE (household_id, entity_ref, owner_id),
  CHECK (summary_json IS NULL OR json_valid(summary_json)),
  CHECK (share_scope != 'household_summary' OR summary_json IS NOT NULL)
);
CREATE INDEX entity_household_module ON entity_registry(household_id, module_id, entity_type, status, deleted_at);
CREATE INDEX entity_owner ON entity_registry(household_id, owner_id, module_id, deleted_at);

CREATE TABLE record_grants (
  grant_id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(household_id),
  entity_ref TEXT NOT NULL REFERENCES entity_registry(entity_ref),
  owner_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  permission TEXT NOT NULL CHECK (permission IN ('read_summary', 'read_full', 'write')),
  consent_id TEXT NOT NULL REFERENCES consents(consent_id),
  granted_by_user_id TEXT NOT NULL,
  granted_at TEXT NOT NULL,
  revoked_at TEXT,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  FOREIGN KEY (household_id, member_id) REFERENCES household_memberships(household_id, user_id),
  FOREIGN KEY (household_id, entity_ref) REFERENCES entity_registry(household_id, entity_ref),
  FOREIGN KEY (household_id, entity_ref, owner_id) REFERENCES entity_registry(household_id, entity_ref, owner_id)
);
CREATE UNIQUE INDEX active_record_grant ON record_grants(entity_ref, member_id, permission) WHERE revoked_at IS NULL;
CREATE INDEX record_grants_member ON record_grants(household_id, member_id, revoked_at, entity_ref);

CREATE TABLE module_grants (
  module_grant_id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(household_id),
  module_id TEXT NOT NULL CHECK (module_id IN ('wallet', 'purchases')),
  owner_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  permission TEXT NOT NULL CHECK (permission IN ('read_summary', 'read_full', 'write')),
  consent_id TEXT NOT NULL REFERENCES consents(consent_id),
  granted_at TEXT NOT NULL,
  revoked_at TEXT,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  FOREIGN KEY (household_id, member_id) REFERENCES household_memberships(household_id, user_id)
);
CREATE UNIQUE INDEX active_module_grant ON module_grants(household_id, module_id, owner_id, member_id, permission) WHERE revoked_at IS NULL;

CREATE TABLE source_connectors (
  connector_id TEXT PRIMARY KEY,
  entity_ref TEXT NOT NULL UNIQUE REFERENCES entity_registry(entity_ref),
  provider TEXT NOT NULL,
  authorization_kind TEXT NOT NULL,
  capabilities_json TEXT NOT NULL DEFAULT '{}',
  credential_key_ref TEXT,
  permitted_use_ref TEXT,
  cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (cost_minor >= 0),
  cost_currency TEXT NOT NULL DEFAULT 'USD' CHECK (length(cost_currency) = 3),
  status TEXT NOT NULL DEFAULT 'unconfigured' CHECK (status IN ('unconfigured', 'consented', 'syncing', 'healthy', 'degraded', 'stale', 'revoked', 'blocked')),
  last_attempt_at TEXT,
  last_success_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (json_valid(capabilities_json))
);
CREATE INDEX connector_status ON source_connectors(status, last_success_at);

CREATE TABLE source_accounts (
  source_account_id TEXT PRIMARY KEY,
  entity_ref TEXT NOT NULL UNIQUE REFERENCES entity_registry(entity_ref),
  connector_id TEXT NOT NULL REFERENCES source_connectors(connector_id),
  source_identity TEXT NOT NULL,
  display_hint TEXT,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (connector_id, source_identity)
);

CREATE TABLE source_cursors (
  cursor_id TEXT PRIMARY KEY,
  source_account_id TEXT NOT NULL REFERENCES source_accounts(source_account_id),
  stream_name TEXT NOT NULL,
  cursor_value TEXT,
  coverage_start TEXT,
  coverage_end TEXT,
  last_attempt_at TEXT,
  last_success_at TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (source_account_id, stream_name)
);

CREATE TABLE source_sync_runs (
  sync_run_id TEXT PRIMARY KEY,
  entity_ref TEXT NOT NULL UNIQUE REFERENCES entity_registry(entity_ref),
  source_account_id TEXT NOT NULL REFERENCES source_accounts(source_account_id),
  sync_key TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  state TEXT NOT NULL CHECK (state IN ('running', 'succeeded', 'partial', 'failed', 'revoked')),
  records_seen INTEGER NOT NULL DEFAULT 0 CHECK (records_seen >= 0),
  records_accepted INTEGER NOT NULL DEFAULT 0 CHECK (records_accepted >= 0),
  records_ambiguous INTEGER NOT NULL DEFAULT 0 CHECK (records_ambiguous >= 0),
  coverage_start TEXT,
  coverage_end TEXT,
  evidence_ref TEXT REFERENCES source_artifacts(artifact_id),
  cursor_before_ref TEXT,
  cursor_after_ref TEXT,
  error_code TEXT,
  created_at TEXT NOT NULL,
  CHECK (coverage_start IS NULL OR coverage_end IS NULL OR coverage_start <= coverage_end),
  CHECK (records_accepted + records_ambiguous <= records_seen),
  CHECK (state = 'running' OR finished_at IS NOT NULL),
  CHECK (state != 'succeeded' OR (coverage_start IS NOT NULL AND coverage_end IS NOT NULL AND evidence_ref IS NOT NULL AND records_accepted + records_ambiguous = records_seen))
);
CREATE INDEX source_sync_history ON source_sync_runs(source_account_id, started_at, state);
CREATE UNIQUE INDEX source_sync_idempotency ON source_sync_runs(source_account_id, sync_key);
CREATE TRIGGER connector_success_requires_sync BEFORE UPDATE OF status, last_success_at ON source_connectors
WHEN (NEW.status = 'healthy' OR NEW.last_success_at IS NOT OLD.last_success_at) AND NOT EXISTS (
  SELECT 1 FROM source_accounts a JOIN source_sync_runs r ON r.source_account_id = a.source_account_id
  WHERE a.connector_id = NEW.connector_id AND r.state = 'succeeded' AND r.finished_at = NEW.last_success_at
)
BEGIN SELECT RAISE(ABORT, 'connector health requires a successful evidence-backed sync'); END;

CREATE TABLE coverage_periods (
  coverage_id TEXT PRIMARY KEY,
  entity_ref TEXT NOT NULL UNIQUE REFERENCES entity_registry(entity_ref),
  source_account_id TEXT NOT NULL REFERENCES source_accounts(source_account_id),
  field_name TEXT NOT NULL,
  period_start TEXT,
  period_end TEXT,
  expected_count INTEGER CHECK (expected_count IS NULL OR expected_count >= 0),
  observed_count INTEGER NOT NULL DEFAULT 0 CHECK (observed_count >= 0),
  missing_count INTEGER CHECK (missing_count IS NULL OR missing_count >= 0),
  status TEXT NOT NULL CHECK (status IN ('unknown', 'partial', 'verified', 'stale', 'conflicted', 'blocked')),
  last_attempt_at TEXT,
  last_success_at TEXT,
  evidence_ref TEXT REFERENCES entity_registry(entity_ref),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (period_start IS NULL OR period_end IS NULL OR period_start <= period_end),
  CHECK (status != 'verified' OR (expected_count IS NOT NULL AND observed_count = expected_count AND missing_count = 0 AND period_start IS NOT NULL AND period_end IS NOT NULL AND evidence_ref IS NOT NULL))
);
CREATE INDEX coverage_source_field ON coverage_periods(source_account_id, field_name, period_start, period_end, status);

CREATE TABLE import_batches (
  import_batch_id TEXT PRIMARY KEY,
  entity_ref TEXT NOT NULL UNIQUE REFERENCES entity_registry(entity_ref),
  household_id TEXT NOT NULL REFERENCES households(household_id),
  source_account_id TEXT REFERENCES source_accounts(source_account_id),
  idempotency_key TEXT NOT NULL,
  content_sha256 TEXT,
  input_mime TEXT,
  input_size_bytes INTEGER CHECK (input_size_bytes IS NULL OR input_size_bytes >= 0),
  period_start TEXT,
  period_end TEXT,
  status TEXT NOT NULL CHECK (status IN ('received', 'quarantined', 'parsing', 'preview', 'confirmed', 'rejected', 'failed')),
  parser_id TEXT,
  parser_version TEXT,
  parsed_count INTEGER NOT NULL DEFAULT 0 CHECK (parsed_count >= 0),
  accepted_count INTEGER NOT NULL DEFAULT 0 CHECK (accepted_count >= 0),
  exception_count INTEGER NOT NULL DEFAULT 0 CHECK (exception_count >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (household_id, idempotency_key)
);

CREATE TABLE source_artifacts (
  artifact_id TEXT PRIMARY KEY,
  entity_ref TEXT NOT NULL UNIQUE REFERENCES entity_registry(entity_ref),
  source_account_id TEXT REFERENCES source_accounts(source_account_id),
  import_batch_id TEXT REFERENCES import_batches(import_batch_id),
  source_message_id TEXT,
  content_sha256 TEXT NOT NULL CHECK (length(content_sha256) = 64),
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size >= 0),
  received_at TEXT NOT NULL,
  captured_at TEXT NOT NULL,
  encrypted_blob_ref TEXT NOT NULL,
  malware_scan_status TEXT NOT NULL DEFAULT 'pending' CHECK (malware_scan_status IN ('pending', 'clean', 'quarantined', 'unsupported', 'failed')),
  retention_state TEXT NOT NULL DEFAULT 'active' CHECK (retention_state IN ('active', 'owner_deleted', 'retained', 'tombstoned')),
  origin_ref TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX artifact_source_message ON source_artifacts(source_account_id, source_message_id) WHERE source_message_id IS NOT NULL;
CREATE INDEX artifact_hash ON source_artifacts(entity_ref, content_sha256);
CREATE TRIGGER verified_coverage_requires_clean_artifact BEFORE INSERT ON coverage_periods
WHEN NEW.status = 'verified' AND NOT EXISTS (
  SELECT 1 FROM source_artifacts a WHERE a.entity_ref = NEW.evidence_ref AND a.source_account_id = NEW.source_account_id
    AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
)
BEGIN SELECT RAISE(ABORT, 'verified coverage requires clean retained artifact evidence'); END;
CREATE TRIGGER verified_coverage_update_requires_clean_artifact BEFORE UPDATE OF status, evidence_ref, source_account_id ON coverage_periods
WHEN NEW.status = 'verified' AND NOT EXISTS (
  SELECT 1 FROM source_artifacts a WHERE a.entity_ref = NEW.evidence_ref AND a.source_account_id = NEW.source_account_id
    AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
)
BEGIN SELECT RAISE(ABORT, 'verified coverage requires clean retained artifact evidence'); END;
CREATE TRIGGER successful_sync_requires_clean_artifact BEFORE UPDATE OF state, evidence_ref ON source_sync_runs
WHEN NEW.state = 'succeeded' AND NOT EXISTS (
  SELECT 1 FROM source_artifacts a WHERE a.artifact_id = NEW.evidence_ref AND a.source_account_id = NEW.source_account_id
    AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
)
BEGIN SELECT RAISE(ABORT, 'successful sync requires clean retained artifact evidence'); END;

CREATE TABLE observations (
  observation_id TEXT PRIMARY KEY,
  entity_ref TEXT NOT NULL REFERENCES entity_registry(entity_ref),
  source_ref TEXT NOT NULL REFERENCES source_artifacts(artifact_id),
  source_account_id TEXT REFERENCES source_accounts(source_account_id),
  field_name TEXT NOT NULL,
  value_json TEXT,
  null_reason TEXT,
  confidence REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  verification_status TEXT NOT NULL CHECK (verification_status IN ('unverified', 'owner_confirmed', 'source_verified', 'estimated', 'stale', 'disputed', 'superseded')),
  parser_id TEXT,
  parser_version TEXT,
  observed_at TEXT NOT NULL,
  effective_from TEXT,
  effective_to TEXT,
  supersedes_observation_id TEXT REFERENCES observations(observation_id),
  created_at TEXT NOT NULL,
  CHECK (value_json IS NULL OR json_valid(value_json)),
  CHECK ((value_json IS NULL) != (null_reason IS NULL))
);
CREATE INDEX observations_entity_field ON observations(entity_ref, field_name, effective_from, verification_status, observed_at);
CREATE INDEX observations_source ON observations(source_ref, source_account_id);

CREATE TABLE exceptions (
  exception_id TEXT PRIMARY KEY,
  entity_ref TEXT NOT NULL UNIQUE REFERENCES entity_registry(entity_ref),
  kind TEXT NOT NULL,
  error_code TEXT NOT NULL,
  safe_summary TEXT NOT NULL,
  source_ref TEXT,
  related_ref TEXT,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'assigned', 'resolved', 'dismissed')),
  resolved_by TEXT,
  resolved_at TEXT,
  resolution_ref TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX exceptions_open ON exceptions(state, kind, created_at);

CREATE TABLE actions (
  action_id TEXT PRIMARY KEY,
  entity_ref TEXT NOT NULL UNIQUE REFERENCES entity_registry(entity_ref),
  obligation_key TEXT NOT NULL,
  subject_ref TEXT NOT NULL,
  assignee_user_id TEXT,
  source_ref TEXT,
  priority INTEGER NOT NULL DEFAULT 3 CHECK (priority BETWEEN 0 AND 5),
  state TEXT NOT NULL CHECK (state IN ('proposed', 'open', 'acknowledged', 'deferred', 'ready_for_owner', 'human_asserted', 'verified', 'blocked', 'dismissed')),
  completion_evidence_ref TEXT,
  due_ref TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (obligation_key, subject_ref)
);
CREATE INDEX actions_assignee_due ON actions(assignee_user_id, state, due_ref);

CREATE TABLE action_assignments (
  assignment_id TEXT PRIMARY KEY,
  action_id TEXT NOT NULL REFERENCES actions(action_id),
  from_user_id TEXT,
  to_user_id TEXT NOT NULL,
  assigned_by_user_id TEXT NOT NULL,
  reason_code TEXT,
  acknowledged_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX assignment_action_history ON action_assignments(action_id, created_at);
CREATE TRIGGER action_assignments_no_delete BEFORE DELETE ON action_assignments
BEGIN SELECT RAISE(ABORT, 'action_assignments are retained as history'); END;
CREATE TRIGGER action_assignments_ack_only BEFORE UPDATE ON action_assignments
WHEN NOT (OLD.acknowledged_at IS NULL AND NEW.acknowledged_at IS NOT NULL AND
  NEW.assignment_id = OLD.assignment_id AND NEW.action_id = OLD.action_id AND
  NEW.from_user_id IS OLD.from_user_id AND NEW.to_user_id = OLD.to_user_id AND
  NEW.assigned_by_user_id = OLD.assigned_by_user_id AND NEW.reason_code IS OLD.reason_code AND
  NEW.created_at = OLD.created_at)
BEGIN SELECT RAISE(ABORT, 'only assignment acknowledgement may be updated'); END;

CREATE TABLE action_transitions (
  transition_id TEXT PRIMARY KEY,
  action_id TEXT NOT NULL REFERENCES actions(action_id),
  actor_user_id TEXT NOT NULL,
  from_state TEXT NOT NULL,
  to_state TEXT NOT NULL,
  reason_code TEXT,
  evidence_ref TEXT,
  occurred_at TEXT NOT NULL
);
CREATE INDEX action_transition_history ON action_transitions(action_id, occurred_at);

CREATE TABLE action_comments (
  comment_id TEXT PRIMARY KEY,
  action_id TEXT NOT NULL REFERENCES actions(action_id),
  author_user_id TEXT NOT NULL,
  body TEXT NOT NULL,
  attachment_ref TEXT,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX comments_action ON action_comments(action_id, created_at, deleted_at);

CREATE TABLE decisions (
  decision_id TEXT PRIMARY KEY,
  entity_ref TEXT NOT NULL UNIQUE REFERENCES entity_registry(entity_ref),
  subject_ref TEXT NOT NULL,
  decision_kind TEXT NOT NULL,
  decision_value TEXT NOT NULL,
  reason_code TEXT,
  decided_by_user_id TEXT NOT NULL,
  evidence_ref TEXT,
  created_at TEXT NOT NULL,
  supersedes_decision_id TEXT REFERENCES decisions(decision_id)
);
CREATE INDEX decisions_subject ON decisions(subject_ref, decision_kind, created_at);

CREATE TABLE deadlines (
  deadline_id TEXT PRIMARY KEY,
  entity_ref TEXT NOT NULL UNIQUE REFERENCES entity_registry(entity_ref),
  obligation_ref TEXT NOT NULL,
  deadline_kind TEXT NOT NULL,
  date_kind TEXT NOT NULL CHECK (date_kind IN ('local_date', 'instant', 'unknown')),
  local_date TEXT,
  instant_utc TEXT,
  timezone TEXT,
  basis_event_ref TEXT,
  policy_version TEXT,
  evidence_ref TEXT,
  confidence REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  verification_status TEXT NOT NULL CHECK (verification_status IN ('unknown', 'estimated', 'confirmed', 'stale', 'disputed', 'superseded')),
  state TEXT NOT NULL CHECK (state IN ('active', 'acknowledged', 'resolved', 'missed', 'superseded')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((date_kind = 'unknown' AND local_date IS NULL AND instant_utc IS NULL) OR
         (date_kind = 'local_date' AND local_date IS NOT NULL AND instant_utc IS NULL) OR
         (date_kind = 'instant' AND instant_utc IS NOT NULL AND local_date IS NULL))
);
CREATE INDEX deadlines_active_date ON deadlines(state, date_kind, local_date, instant_utc, verification_status);
CREATE INDEX deadlines_obligation ON deadlines(obligation_ref, deadline_kind, version);

CREATE TABLE calendar_events (
  calendar_event_id TEXT PRIMARY KEY,
  entity_ref TEXT NOT NULL UNIQUE REFERENCES entity_registry(entity_ref),
  event_kind TEXT NOT NULL,
  title TEXT NOT NULL,
  starts_at_utc TEXT,
  ends_at_utc TEXT,
  local_date TEXT,
  timezone TEXT,
  source_ref TEXT,
  deadline_ref TEXT,
  redaction_level TEXT NOT NULL DEFAULT 'private' CHECK (redaction_level IN ('private', 'generic', 'owner_approved')),
  external_event_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (starts_at_utc IS NOT NULL OR local_date IS NOT NULL)
);
CREATE UNIQUE INDEX calendar_external_dedupe ON calendar_events(entity_ref, external_event_id) WHERE external_event_id IS NOT NULL;

CREATE TABLE notification_attempts (
  notification_id TEXT PRIMARY KEY,
  entity_ref TEXT NOT NULL UNIQUE REFERENCES entity_registry(entity_ref),
  recipient_user_id TEXT NOT NULL,
  obligation_ref TEXT NOT NULL,
  rule_id TEXT NOT NULL,
  deadline_version INTEGER NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('in_app', 'web_push', 'email')),
  scheduled_at TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('scheduled', 'attempted', 'delivered', 'failed', 'acknowledged', 'cancelled')),
  generic_payload_json TEXT NOT NULL DEFAULT '{}',
  attempted_at TEXT,
  delivered_at TEXT,
  acknowledged_at TEXT,
  failure_code TEXT,
  created_at TEXT NOT NULL,
  CHECK (json_valid(generic_payload_json))
);
CREATE UNIQUE INDEX notification_dedupe ON notification_attempts(recipient_user_id, obligation_ref, rule_id, deadline_version, channel);
CREATE INDEX notification_due ON notification_attempts(state, scheduled_at);

CREATE TABLE ledger_entries (
  ledger_entry_id TEXT PRIMARY KEY,
  entity_ref TEXT NOT NULL UNIQUE REFERENCES entity_registry(entity_ref),
  event_type TEXT NOT NULL,
  amount_minor INTEGER,
  currency TEXT NOT NULL CHECK (length(currency) = 3),
  amount_unknown_reason TEXT,
  source_identity TEXT,
  source_transaction_id TEXT,
  original_transaction_ref TEXT,
  account_ref TEXT,
  allocation_group TEXT,
  reversal_of TEXT REFERENCES ledger_entries(ledger_entry_id),
  recognition TEXT NOT NULL CHECK (recognition IN ('realized', 'estimated', 'reversed', 'noncash')),
  evidence_ref TEXT,
  occurred_at TEXT,
  created_at TEXT NOT NULL,
  CHECK ((amount_minor IS NULL) = (amount_unknown_reason IS NOT NULL)),
  CHECK (reversal_of IS NULL OR recognition = 'reversed')
);
CREATE UNIQUE INDEX ledger_source_identity ON ledger_entries(source_identity, source_transaction_id) WHERE source_identity IS NOT NULL AND source_transaction_id IS NOT NULL;
CREATE INDEX ledger_original_transaction ON ledger_entries(original_transaction_ref, event_type, created_at);

CREATE TABLE allocations (
  allocation_id TEXT PRIMARY KEY,
  entity_ref TEXT NOT NULL UNIQUE REFERENCES entity_registry(entity_ref),
  source_ref TEXT NOT NULL,
  target_ref TEXT NOT NULL,
  amount_minor INTEGER,
  currency TEXT NOT NULL CHECK (length(currency) = 3),
  amount_unknown_reason TEXT,
  allocation_kind TEXT NOT NULL,
  confidence REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  evidence_ref TEXT,
  created_at TEXT NOT NULL,
  CHECK ((amount_minor IS NULL) = (amount_unknown_reason IS NOT NULL))
);
CREATE INDEX allocations_source_target ON allocations(source_ref, target_ref, allocation_kind);

CREATE TABLE value_assessments (
  assessment_id TEXT PRIMARY KEY,
  entity_ref TEXT NOT NULL UNIQUE REFERENCES entity_registry(entity_ref),
  value_kind TEXT NOT NULL,
  counterfactual_ref TEXT,
  amount_minor INTEGER,
  currency TEXT NOT NULL CHECK (length(currency) = 3),
  amount_unknown_reason TEXT,
  confidence REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  assumptions_json TEXT NOT NULL DEFAULT '{}',
  evidence_ref TEXT,
  created_at TEXT NOT NULL,
  CHECK ((amount_minor IS NULL) = (amount_unknown_reason IS NOT NULL)),
  CHECK (json_valid(assumptions_json))
);

CREATE TABLE event_outbox (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  schema_version INTEGER NOT NULL CHECK (schema_version > 0),
  household_id TEXT NOT NULL REFERENCES households(household_id),
  subject_ref TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  source_ref TEXT,
  correlation_id TEXT NOT NULL,
  causation_id TEXT,
  payload_json TEXT NOT NULL DEFAULT '{}',
  available_at TEXT NOT NULL,
  published_at TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  lease_owner TEXT,
  lease_expires_at TEXT,
  last_error_code TEXT,
  CHECK (json_valid(payload_json))
  ,FOREIGN KEY (household_id, subject_ref) REFERENCES entity_registry(household_id, entity_ref)
  ,FOREIGN KEY (household_id, subject_ref, owner_id) REFERENCES entity_registry(household_id, entity_ref, owner_id)
  ,FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id)
);
CREATE INDEX outbox_ready ON event_outbox(available_at, lease_expires_at) WHERE published_at IS NULL;
CREATE INDEX outbox_household_cursor ON event_outbox(household_id, recorded_at, event_id);

CREATE TABLE consumer_receipts (
  consumer_id TEXT NOT NULL,
  event_id TEXT NOT NULL REFERENCES event_outbox(event_id),
  received_at TEXT NOT NULL,
  result_code TEXT NOT NULL,
  PRIMARY KEY (consumer_id, event_id)
);

CREATE TABLE event_dead_letters (
  dead_letter_id TEXT PRIMARY KEY,
  consumer_id TEXT NOT NULL,
  event_id TEXT NOT NULL REFERENCES event_outbox(event_id),
  reason_code TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  resolution_code TEXT,
  UNIQUE (consumer_id, event_id)
);

CREATE TABLE command_receipts (
  household_id TEXT NOT NULL REFERENCES households(household_id),
  actor_user_id TEXT NOT NULL,
  client_action_id TEXT NOT NULL,
  entity_ref TEXT NOT NULL REFERENCES entity_registry(entity_ref),
  result_json TEXT NOT NULL,
  event_id TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (household_id, actor_user_id, client_action_id),
  FOREIGN KEY (household_id, actor_user_id) REFERENCES household_memberships(household_id, user_id),
  FOREIGN KEY (household_id, entity_ref) REFERENCES entity_registry(household_id, entity_ref),
  CHECK (json_valid(result_json))
);

CREATE TABLE jobs (
  job_id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  requested_by_user_id TEXT NOT NULL,
  subject_ref TEXT,
  job_key TEXT NOT NULL,
  job_type TEXT NOT NULL,
  effect_class TEXT NOT NULL DEFAULT 'internal' CHECK (effect_class = 'internal'),
  payload_json TEXT NOT NULL DEFAULT '{}',
  state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'leased', 'succeeded', 'failed', 'blocked', 'cancelled')),
  priority INTEGER NOT NULL DEFAULT 3 CHECK (priority BETWEEN 0 AND 5),
  run_after TEXT NOT NULL,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
  lease_owner TEXT,
  lease_expires_at TEXT,
  heartbeat_at TEXT,
  last_error_code TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (household_id, job_key),
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  FOREIGN KEY (household_id, requested_by_user_id) REFERENCES household_memberships(household_id, user_id),
  FOREIGN KEY (household_id, subject_ref) REFERENCES entity_registry(household_id, entity_ref),
  CHECK (json_valid(payload_json))
);
CREATE INDEX jobs_ready ON jobs(state, run_after, priority DESC, created_at);

CREATE TABLE job_attempts (
  attempt_id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs(job_id),
  worker_id TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('started', 'succeeded', 'retry', 'failed', 'blocked')),
  error_code TEXT
);
CREATE INDEX job_attempt_history ON job_attempts(job_id, started_at);

CREATE TABLE service_health (
  service_id TEXT PRIMARY KEY,
  state TEXT NOT NULL CHECK (state IN ('starting', 'healthy', 'degraded', 'stopped')),
  last_heartbeat_at TEXT,
  last_success_at TEXT,
  backlog_count INTEGER NOT NULL DEFAULT 0 CHECK (backlog_count >= 0),
  storage_bytes INTEGER CHECK (storage_bytes IS NULL OR storage_bytes >= 0),
  detail_code TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE audit_events (
  audit_id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(household_id),
  actor_user_id TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_ref TEXT,
  before_version INTEGER,
  after_version INTEGER,
  evidence_ref TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  FOREIGN KEY (household_id, actor_user_id) REFERENCES household_memberships(household_id, user_id),
  FOREIGN KEY (household_id, entity_ref) REFERENCES entity_registry(household_id, entity_ref),
  CHECK (json_valid(details_json))
);
CREATE INDEX audit_household_time ON audit_events(household_id, created_at, audit_id);
CREATE INDEX audit_entity_time ON audit_events(entity_ref, created_at, audit_id);

-- History rows are append-only. Corrections are represented by new rows and
-- explicit supersession/reversal references, never in-place edits.
CREATE TRIGGER audit_events_no_update BEFORE UPDATE ON audit_events
BEGIN SELECT RAISE(ABORT, 'audit_events are append-only'); END;
CREATE TRIGGER audit_events_no_delete BEFORE DELETE ON audit_events
BEGIN SELECT RAISE(ABORT, 'audit_events are append-only'); END;
CREATE TRIGGER action_transitions_no_update BEFORE UPDATE ON action_transitions
BEGIN SELECT RAISE(ABORT, 'action_transitions are append-only'); END;
CREATE TRIGGER action_transitions_no_delete BEFORE DELETE ON action_transitions
BEGIN SELECT RAISE(ABORT, 'action_transitions are append-only'); END;
CREATE TRIGGER ledger_entries_no_update BEFORE UPDATE ON ledger_entries
BEGIN SELECT RAISE(ABORT, 'ledger_entries are append-only'); END;
CREATE TRIGGER ledger_entries_no_delete BEFORE DELETE ON ledger_entries
BEGIN SELECT RAISE(ABORT, 'ledger_entries are append-only'); END;
CREATE TRIGGER outbox_envelope_no_update BEFORE UPDATE ON event_outbox
WHEN NEW.event_id != OLD.event_id OR NEW.event_type != OLD.event_type OR
  NEW.schema_version != OLD.schema_version OR NEW.household_id != OLD.household_id OR
  NEW.subject_ref != OLD.subject_ref OR NEW.owner_id != OLD.owner_id OR
  NEW.occurred_at != OLD.occurred_at OR NEW.recorded_at != OLD.recorded_at OR
  NEW.source_ref IS NOT OLD.source_ref OR NEW.correlation_id != OLD.correlation_id OR
  NEW.causation_id IS NOT OLD.causation_id OR NEW.payload_json != OLD.payload_json
BEGIN SELECT RAISE(ABORT, 'event envelope is immutable'); END;

CREATE TABLE search_documents (
  search_document_id TEXT PRIMARY KEY,
  entity_ref TEXT NOT NULL UNIQUE REFERENCES entity_registry(entity_ref),
  module_id TEXT NOT NULL CHECK (module_id IN ('wallet', 'purchases', 'platform')),
  normalized_text TEXT NOT NULL,
  title TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX search_module_updated ON search_documents(module_id, updated_at);

CREATE TABLE module_manifests (
  module_id TEXT PRIMARY KEY CHECK (module_id IN ('wallet', 'purchases')),
  version TEXT NOT NULL,
  routes_json TEXT NOT NULL,
  permissions_json TEXT NOT NULL,
  events_json TEXT NOT NULL,
  jobs_json TEXT NOT NULL,
  dependencies_json TEXT NOT NULL,
  health_check TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  registered_at TEXT NOT NULL,
  CHECK (json_valid(routes_json) AND json_valid(permissions_json) AND json_valid(events_json) AND json_valid(jobs_json) AND json_valid(dependencies_json))
);

CREATE TABLE tombstones (
  tombstone_id TEXT PRIMARY KEY,
  entity_ref TEXT NOT NULL UNIQUE,
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  deletion_policy TEXT NOT NULL CHECK (deletion_policy IN ('owner_deleted', 'retained', 'legal_hold')),
  created_at TEXT NOT NULL,
  propagated_at TEXT,
  reason_code TEXT NOT NULL
);
