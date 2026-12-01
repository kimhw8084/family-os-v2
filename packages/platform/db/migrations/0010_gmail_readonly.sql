-- Optional owner-consented Gmail read-only OAuth. Provider credentials and
-- mailbox-derived previews are AES-GCM envelopes; no OAuth secret/token or
-- raw message body is stored in SQLite.
CREATE TABLE gmail_connector_credentials (
  connector_id TEXT PRIMARY KEY REFERENCES source_connectors(connector_id),
  source_account_id TEXT NOT NULL UNIQUE REFERENCES source_accounts(source_account_id),
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  encrypted_token_bundle_json TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'connected', 'reauthorization_required', 'revocation_pending', 'revoked')),
  token_version INTEGER NOT NULL DEFAULT 1 CHECK (token_version > 0),
  coverage_status TEXT NOT NULL DEFAULT 'unknown' CHECK (coverage_status = 'unknown'),
  provider_revocation_status TEXT NOT NULL DEFAULT 'not_requested'
    CHECK (provider_revocation_status IN ('not_requested', 'pending', 'confirmed', 'unconfirmed')),
  poll_lease_id TEXT,
  poll_lease_until TEXT,
  last_poll_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  CHECK ((status IN ('connected', 'revocation_pending')) = (encrypted_token_bundle_json IS NOT NULL)),
  CHECK (encrypted_token_bundle_json IS NULL OR
    (json_valid(encrypted_token_bundle_json) AND length(encrypted_token_bundle_json) BETWEEN 2 AND 131072)),
  CHECK ((poll_lease_id IS NULL) = (poll_lease_until IS NULL))
);
CREATE INDEX gmail_connected_poll ON gmail_connector_credentials(status, last_poll_at, poll_lease_until);
CREATE INDEX gmail_owner_status ON gmail_connector_credentials(household_id, owner_id, status);

CREATE TRIGGER gmail_credentials_owner_scope BEFORE INSERT ON gmail_connector_credentials
WHEN NOT EXISTS (
  SELECT 1 FROM source_connectors c
  JOIN entity_registry ce ON ce.entity_ref = c.entity_ref
  JOIN source_accounts a ON a.source_account_id = NEW.source_account_id AND a.connector_id = c.connector_id
  JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
  WHERE c.connector_id = NEW.connector_id AND c.provider = 'google-gmail'
    AND c.authorization_kind = 'owner_oauth' AND c.cost_minor = 0
    AND ce.household_id = NEW.household_id AND ce.owner_id = NEW.owner_id AND ce.share_scope = 'private'
    AND ae.household_id = NEW.household_id AND ae.owner_id = NEW.owner_id AND ae.share_scope = 'private'
)
BEGIN SELECT RAISE(ABORT, 'Gmail credential owner scope mismatch'); END;

CREATE TRIGGER gmail_credentials_identity_immutable BEFORE UPDATE ON gmail_connector_credentials
WHEN NEW.connector_id != OLD.connector_id OR NEW.source_account_id != OLD.source_account_id OR
  NEW.household_id != OLD.household_id OR NEW.owner_id != OLD.owner_id OR NEW.created_at != OLD.created_at
BEGIN SELECT RAISE(ABORT, 'Gmail credential identity is immutable'); END;

CREATE TABLE gmail_oauth_states (
  state_id TEXT PRIMARY KEY,
  state_sha256 TEXT NOT NULL UNIQUE CHECK (length(state_sha256) = 64 AND state_sha256 NOT GLOB '*[^a-f0-9]*'),
  connector_id TEXT NOT NULL REFERENCES gmail_connector_credentials(connector_id),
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
CREATE INDEX gmail_oauth_state_expiry ON gmail_oauth_states(expires_at, consumed_at);

CREATE TRIGGER gmail_oauth_state_owner_scope BEFORE INSERT ON gmail_oauth_states
WHEN NOT EXISTS (
  SELECT 1 FROM gmail_connector_credentials g
  WHERE g.connector_id = NEW.connector_id AND g.household_id = NEW.household_id AND g.owner_id = NEW.owner_id
)
BEGIN SELECT RAISE(ABORT, 'Gmail OAuth state owner scope mismatch'); END;

CREATE TRIGGER gmail_oauth_state_one_time BEFORE UPDATE ON gmail_oauth_states
WHEN NEW.state_id != OLD.state_id OR NEW.state_sha256 != OLD.state_sha256 OR NEW.connector_id != OLD.connector_id OR
  NEW.household_id != OLD.household_id OR NEW.owner_id != OLD.owner_id OR
  NEW.encrypted_request_json IS NOT NULL AND NEW.encrypted_request_json != OLD.encrypted_request_json OR
  NEW.created_at != OLD.created_at OR NEW.expires_at != OLD.expires_at OR
  NOT (OLD.consumed_at IS NULL AND NEW.consumed_at IS NOT NULL AND NEW.encrypted_request_json IS NULL)
BEGIN SELECT RAISE(ABORT, 'Gmail OAuth state is one-time'); END;

CREATE TABLE gmail_message_imports (
  import_batch_id TEXT PRIMARY KEY REFERENCES import_batches(import_batch_id),
  source_account_id TEXT NOT NULL REFERENCES source_accounts(source_account_id),
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  source_message_id TEXT NOT NULL CHECK (length(source_message_id) BETWEEN 1 AND 512 AND source_message_id NOT GLOB '*[^A-Za-z0-9_-]*'),
  content_sha256 TEXT NOT NULL CHECK (length(content_sha256) = 64 AND content_sha256 NOT GLOB '*[^a-f0-9]*'),
  state TEXT NOT NULL CHECK (state IN ('preview', 'failed')),
  encrypted_preview_json TEXT,
  parser_error_code TEXT CHECK (parser_error_code IS NULL OR (length(parser_error_code) BETWEEN 1 AND 64 AND parser_error_code NOT GLOB '*[^a-z0-9_]*')),
  action_id TEXT REFERENCES actions(action_id),
  coverage_status TEXT NOT NULL DEFAULT 'unknown' CHECK (coverage_status = 'unknown'),
  created_at TEXT NOT NULL,
  CHECK ((state = 'preview' AND encrypted_preview_json IS NOT NULL AND parser_error_code IS NULL) OR
         (state = 'failed' AND encrypted_preview_json IS NULL AND parser_error_code IS NOT NULL)),
  CHECK (encrypted_preview_json IS NULL OR
    (json_valid(encrypted_preview_json) AND length(encrypted_preview_json) BETWEEN 2 AND 262144)),
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  UNIQUE (source_account_id, source_message_id)
);
CREATE INDEX gmail_import_owner_recent ON gmail_message_imports(household_id, owner_id, created_at DESC);

CREATE TRIGGER gmail_message_import_owner_scope BEFORE INSERT ON gmail_message_imports
WHEN NOT EXISTS (
  SELECT 1 FROM source_accounts a
  JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
  JOIN import_batches b ON b.import_batch_id = NEW.import_batch_id AND b.source_account_id = a.source_account_id
  JOIN entity_registry be ON be.entity_ref = b.entity_ref
  WHERE a.source_account_id = NEW.source_account_id
    AND ae.household_id = NEW.household_id AND ae.owner_id = NEW.owner_id AND ae.share_scope = 'private'
    AND be.household_id = NEW.household_id AND be.owner_id = NEW.owner_id AND be.share_scope = 'private'
)
BEGIN SELECT RAISE(ABORT, 'Gmail import owner scope mismatch'); END;
