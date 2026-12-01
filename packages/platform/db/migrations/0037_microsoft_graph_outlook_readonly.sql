-- Optional, owner-consented Microsoft Graph Inbox reader. Provider tokens,
-- identity and delta links are encrypted as one authenticated payload.
CREATE TABLE outlook_connector_credentials (
  connector_id TEXT PRIMARY KEY REFERENCES source_connectors(connector_id),
  source_account_id TEXT NOT NULL UNIQUE REFERENCES source_accounts(source_account_id),
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  encrypted_token_bundle_json TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'connected', 'reauthorization_required', 'revoked')),
  token_version INTEGER NOT NULL DEFAULT 1 CHECK (token_version > 0),
  coverage_status TEXT NOT NULL DEFAULT 'unknown' CHECK (coverage_status = 'unknown'),
  provider_revocation_status TEXT NOT NULL DEFAULT 'user_action_required'
    CHECK (provider_revocation_status IN ('user_action_required', 'confirmed_unavailable')),
  poll_lease_id TEXT,
  poll_lease_until TEXT,
  last_poll_at TEXT,
  last_attempt_at TEXT,
  last_successful_read_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  CHECK ((status = 'connected') = (encrypted_token_bundle_json IS NOT NULL)),
  CHECK (encrypted_token_bundle_json IS NULL OR
    (json_valid(encrypted_token_bundle_json) AND length(encrypted_token_bundle_json) BETWEEN 2 AND 131072)),
  CHECK ((poll_lease_id IS NULL) = (poll_lease_until IS NULL))
);
CREATE INDEX outlook_connected_poll ON outlook_connector_credentials(status, last_poll_at, poll_lease_until);
CREATE INDEX outlook_owner_status ON outlook_connector_credentials(household_id, owner_id, status);

CREATE TRIGGER outlook_credentials_owner_scope BEFORE INSERT ON outlook_connector_credentials
WHEN NOT EXISTS (
  SELECT 1 FROM source_connectors c
  JOIN entity_registry ce ON ce.entity_ref = c.entity_ref
  JOIN source_accounts a ON a.source_account_id = NEW.source_account_id AND a.connector_id = c.connector_id
  JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
  WHERE c.connector_id = NEW.connector_id AND c.provider = 'microsoft-graph-outlook'
    AND c.authorization_kind = 'owner_oauth' AND c.cost_minor = 0
    AND ce.household_id = NEW.household_id AND ce.owner_id = NEW.owner_id AND ce.share_scope = 'private' AND ce.deleted_at IS NULL
    AND ae.household_id = NEW.household_id AND ae.owner_id = NEW.owner_id AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
)
BEGIN SELECT RAISE(ABORT, 'Outlook credential owner scope mismatch'); END;

CREATE TRIGGER outlook_credentials_identity_immutable BEFORE UPDATE ON outlook_connector_credentials
WHEN NEW.connector_id != OLD.connector_id OR NEW.source_account_id != OLD.source_account_id OR
  NEW.household_id != OLD.household_id OR NEW.owner_id != OLD.owner_id OR NEW.created_at != OLD.created_at
BEGIN SELECT RAISE(ABORT, 'Outlook credential identity is immutable'); END;

CREATE TABLE outlook_oauth_states (
  state_id TEXT PRIMARY KEY,
  state_sha256 TEXT NOT NULL UNIQUE CHECK (length(state_sha256) = 64 AND state_sha256 NOT GLOB '*[^a-f0-9]*'),
  connector_id TEXT NOT NULL REFERENCES outlook_connector_credentials(connector_id),
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  encrypted_request_json TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  CHECK (created_at < expires_at),
  CHECK ((consumed_at IS NULL AND encrypted_request_json IS NOT NULL AND json_valid(encrypted_request_json) AND length(encrypted_request_json) BETWEEN 2 AND 131072) OR
         (consumed_at IS NOT NULL AND encrypted_request_json IS NULL))
);
CREATE INDEX outlook_oauth_state_expiry ON outlook_oauth_states(expires_at, consumed_at);

CREATE TRIGGER outlook_oauth_state_owner_scope BEFORE INSERT ON outlook_oauth_states
WHEN NOT EXISTS (
  SELECT 1 FROM outlook_connector_credentials c
  WHERE c.connector_id = NEW.connector_id AND c.household_id = NEW.household_id AND c.owner_id = NEW.owner_id
)
BEGIN SELECT RAISE(ABORT, 'Outlook OAuth state owner scope mismatch'); END;

CREATE TRIGGER outlook_oauth_state_one_time BEFORE UPDATE ON outlook_oauth_states
WHEN NEW.state_id != OLD.state_id OR NEW.state_sha256 != OLD.state_sha256 OR NEW.connector_id != OLD.connector_id OR
  NEW.household_id != OLD.household_id OR NEW.owner_id != OLD.owner_id OR
  (NEW.encrypted_request_json IS NOT NULL AND NEW.encrypted_request_json != OLD.encrypted_request_json) OR
  NEW.created_at != OLD.created_at OR NEW.expires_at != OLD.expires_at OR
  NOT (OLD.consumed_at IS NULL AND NEW.consumed_at IS NOT NULL AND NEW.encrypted_request_json IS NULL)
BEGIN SELECT RAISE(ABORT, 'Outlook OAuth state is one-time'); END;

CREATE TABLE outlook_disclosure_consents (
  disclosure_consent_id TEXT PRIMARY KEY,
  connector_id TEXT NOT NULL REFERENCES outlook_connector_credentials(connector_id),
  household_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  disclosure_version TEXT NOT NULL CHECK (length(disclosure_version) BETWEEN 1 AND 80),
  automatic_purchase_reviews INTEGER NOT NULL CHECK (automatic_purchase_reviews IN (0, 1)),
  accepted_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id)
);
CREATE INDEX outlook_disclosure_owner_history
  ON outlook_disclosure_consents(household_id, owner_id, accepted_at DESC);

CREATE TRIGGER outlook_disclosure_owner_scope BEFORE INSERT ON outlook_disclosure_consents
WHEN NOT EXISTS (
  SELECT 1 FROM outlook_connector_credentials g
  JOIN source_connectors c ON c.connector_id = g.connector_id
  JOIN entity_registry e ON e.entity_ref = c.entity_ref
  WHERE g.connector_id = NEW.connector_id AND g.household_id = NEW.household_id AND g.owner_id = NEW.owner_id
    AND c.provider = 'microsoft-graph-outlook' AND c.authorization_kind = 'owner_oauth'
    AND e.household_id = NEW.household_id AND e.owner_id = NEW.owner_id AND e.share_scope = 'private' AND e.deleted_at IS NULL
)
BEGIN SELECT RAISE(ABORT, 'Outlook disclosure owner scope mismatch'); END;

CREATE TRIGGER outlook_disclosure_immutable BEFORE UPDATE ON outlook_disclosure_consents
BEGIN SELECT RAISE(ABORT, 'Outlook disclosure consents are append-only'); END;

CREATE TRIGGER outlook_disclosure_retained BEFORE DELETE ON outlook_disclosure_consents
BEGIN SELECT RAISE(ABORT, 'Outlook disclosure consents are retained'); END;

CREATE TABLE outlook_message_imports (
  import_batch_id TEXT PRIMARY KEY REFERENCES import_batches(import_batch_id),
  source_account_id TEXT NOT NULL REFERENCES source_accounts(source_account_id),
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  source_message_id TEXT NOT NULL CHECK (length(source_message_id) BETWEEN 1 AND 512 AND source_message_id NOT GLOB '*[^A-Za-z0-9_+/=-]*'),
  content_sha256 TEXT NOT NULL CHECK (length(content_sha256) = 64 AND content_sha256 NOT GLOB '*[^a-f0-9]*'),
  state TEXT NOT NULL CHECK (state IN ('preview', 'failed')),
  encrypted_preview_json TEXT,
  parser_error_code TEXT CHECK (parser_error_code IS NULL OR (length(parser_error_code) BETWEEN 1 AND 64 AND parser_error_code NOT GLOB '*[^a-z0-9_]*')),
  provider_received_at TEXT,
  coverage_status TEXT NOT NULL DEFAULT 'unknown' CHECK (coverage_status = 'unknown'),
  created_at TEXT NOT NULL,
  CHECK ((state = 'preview' AND encrypted_preview_json IS NOT NULL AND parser_error_code IS NULL) OR
         (state = 'failed' AND encrypted_preview_json IS NULL AND parser_error_code IS NOT NULL)),
  CHECK (encrypted_preview_json IS NULL OR
    (json_valid(encrypted_preview_json) AND length(encrypted_preview_json) BETWEEN 2 AND 262144)),
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  UNIQUE (source_account_id, source_message_id)
);
CREATE INDEX outlook_import_owner_recent ON outlook_message_imports(household_id, owner_id, created_at DESC);

CREATE TRIGGER outlook_import_owner_scope BEFORE INSERT ON outlook_message_imports
WHEN NOT EXISTS (
  SELECT 1 FROM source_accounts a
  JOIN outlook_connector_credentials g ON g.source_account_id = a.source_account_id AND g.connector_id = a.connector_id
  JOIN source_connectors c ON c.connector_id = a.connector_id
  JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
  JOIN entity_registry ce ON ce.entity_ref = c.entity_ref
  JOIN import_batches b ON b.import_batch_id = NEW.import_batch_id
  JOIN entity_registry be ON be.entity_ref = b.entity_ref
  WHERE a.source_account_id = NEW.source_account_id AND g.household_id = NEW.household_id AND g.owner_id = NEW.owner_id
    AND g.status = 'connected' AND a.enabled = 1 AND c.provider = 'microsoft-graph-outlook'
    AND ae.household_id = NEW.household_id AND ae.owner_id = NEW.owner_id AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
    AND ce.household_id = NEW.household_id AND ce.owner_id = NEW.owner_id AND ce.share_scope = 'private' AND ce.deleted_at IS NULL
    AND be.household_id = NEW.household_id AND be.owner_id = NEW.owner_id AND be.share_scope = 'private' AND be.deleted_at IS NULL
)
BEGIN SELECT RAISE(ABORT, 'Outlook message import owner scope mismatch'); END;

CREATE TRIGGER outlook_import_identity_immutable BEFORE UPDATE ON outlook_message_imports
WHEN NEW.import_batch_id != OLD.import_batch_id OR NEW.source_account_id != OLD.source_account_id OR
  NEW.household_id != OLD.household_id OR NEW.owner_id != OLD.owner_id OR
  NEW.source_message_id != OLD.source_message_id OR NEW.created_at != OLD.created_at
BEGIN SELECT RAISE(ABORT, 'Outlook message import identity is immutable'); END;

CREATE TABLE outlook_automatic_purchase_reviews (
  import_batch_id TEXT PRIMARY KEY REFERENCES outlook_message_imports(import_batch_id),
  household_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('created_pending_review', 'blocked', 'paused')),
  detail_code TEXT CHECK (detail_code IS NULL OR (length(detail_code) BETWEEN 1 AND 64 AND detail_code NOT GLOB '*[^a-z0-9_]*')),
  review_ref TEXT REFERENCES purchase_import_reviews(review_ref),
  updated_at TEXT NOT NULL,
  retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count BETWEEN 0 AND 6),
  next_retry_at TEXT,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  CHECK ((state = 'created_pending_review' AND review_ref IS NOT NULL AND detail_code IS NULL) OR
         (state != 'created_pending_review' AND review_ref IS NULL AND detail_code IS NOT NULL)),
  CHECK (next_retry_at IS NULL OR (state = 'blocked' AND retry_count BETWEEN 1 AND 6))
);
CREATE INDEX outlook_automatic_review_owner_recent
  ON outlook_automatic_purchase_reviews(household_id, owner_id, updated_at DESC);
CREATE INDEX outlook_automatic_review_retry_due
  ON outlook_automatic_purchase_reviews(next_retry_at, household_id, owner_id) WHERE state = 'blocked';

CREATE TRIGGER outlook_automatic_review_owner_scope BEFORE INSERT ON outlook_automatic_purchase_reviews
WHEN NOT EXISTS (
  SELECT 1 FROM outlook_message_imports m
  JOIN import_batches b ON b.import_batch_id = m.import_batch_id
  JOIN entity_registry e ON e.entity_ref = b.entity_ref
  WHERE m.import_batch_id = NEW.import_batch_id AND m.household_id = NEW.household_id AND m.owner_id = NEW.owner_id
    AND e.household_id = NEW.household_id AND e.owner_id = NEW.owner_id AND e.share_scope = 'private' AND e.deleted_at IS NULL
)
BEGIN SELECT RAISE(ABORT, 'Outlook automatic review owner scope mismatch'); END;

CREATE TRIGGER outlook_automatic_review_identity_immutable BEFORE UPDATE ON outlook_automatic_purchase_reviews
WHEN NEW.import_batch_id != OLD.import_batch_id OR NEW.household_id != OLD.household_id OR NEW.owner_id != OLD.owner_id
BEGIN SELECT RAISE(ABORT, 'Outlook automatic review identity is immutable'); END;

CREATE TRIGGER outlook_automatic_review_ref_scope BEFORE INSERT ON outlook_automatic_purchase_reviews
WHEN NEW.review_ref IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM purchase_import_reviews r
  WHERE r.review_ref = NEW.review_ref AND r.household_id = NEW.household_id AND r.owner_id = NEW.owner_id
    AND r.import_batch_id = NEW.import_batch_id
)
BEGIN SELECT RAISE(ABORT, 'Outlook automatic purchase review reference scope mismatch'); END;

CREATE TRIGGER outlook_automatic_review_ref_scope_update BEFORE UPDATE ON outlook_automatic_purchase_reviews
WHEN NEW.review_ref IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM purchase_import_reviews r
  WHERE r.review_ref = NEW.review_ref AND r.household_id = NEW.household_id AND r.owner_id = NEW.owner_id
    AND r.import_batch_id = NEW.import_batch_id
)
BEGIN SELECT RAISE(ABORT, 'Outlook automatic purchase review reference scope mismatch'); END;

CREATE TRIGGER outlook_automatic_review_retry_state_insert
BEFORE INSERT ON outlook_automatic_purchase_reviews
WHEN NEW.next_retry_at IS NOT NULL AND NEW.detail_code NOT IN (
  'local_processing_unavailable', 'scanner_unavailable', 'scanner_incomplete', 'scanner_timeout',
  'scanner_error', 'signature_database_stale_or_unrecognized', 'provider_rate_limited',
  'provider_temporarily_unavailable', 'provider_timeout', 'provider_unreachable'
)
BEGIN SELECT RAISE(ABORT, 'Outlook automatic review retry state is invalid'); END;

CREATE TRIGGER outlook_automatic_review_retry_state_update
BEFORE UPDATE OF state, detail_code, retry_count, next_retry_at ON outlook_automatic_purchase_reviews
WHEN (NEW.next_retry_at IS NOT NULL AND (NEW.state != 'blocked' OR NEW.detail_code NOT IN (
  'local_processing_unavailable', 'scanner_unavailable', 'scanner_incomplete', 'scanner_timeout',
  'scanner_error', 'signature_database_stale_or_unrecognized', 'provider_rate_limited',
  'provider_temporarily_unavailable', 'provider_timeout', 'provider_unreachable'
))) OR NEW.retry_count < OLD.retry_count OR NEW.retry_count > OLD.retry_count + 1
BEGIN SELECT RAISE(ABORT, 'Outlook automatic review retry state is invalid'); END;

CREATE TRIGGER outlook_automatic_review_pause_on_disclosure_change
AFTER INSERT ON outlook_disclosure_consents
WHEN NEW.disclosure_version != 'microsoft-graph-mail-read-v1' OR NEW.automatic_purchase_reviews = 0
BEGIN
  UPDATE outlook_automatic_purchase_reviews SET state = 'paused',
    detail_code = 'owner_automation_consent_changed', review_ref = NULL, next_retry_at = NULL, updated_at = NEW.accepted_at
  WHERE household_id = NEW.household_id AND owner_id = NEW.owner_id
    AND import_batch_id IN (
      SELECT m.import_batch_id FROM outlook_message_imports m
      JOIN outlook_connector_credentials c ON c.source_account_id = m.source_account_id
      WHERE c.connector_id = NEW.connector_id
    ) AND state IN ('blocked', 'created_pending_review');
END;
