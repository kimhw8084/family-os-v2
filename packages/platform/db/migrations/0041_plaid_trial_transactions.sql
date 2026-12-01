-- Optional issuer transaction observations. Plaid is not required or enabled
-- unless the account holder has accepted the current no-upgrade Trial notice.
CREATE TABLE plaid_link_sessions (
  session_ref TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  encrypted_link_token_json TEXT,
  state TEXT NOT NULL CHECK (state IN ('creating', 'pending', 'completed', 'cancelled', 'blocked', 'expired')),
  expires_at TEXT NOT NULL,
  last_checked_at TEXT,
  detail_code TEXT CHECK (detail_code IS NULL OR (length(detail_code) BETWEEN 1 AND 64 AND detail_code NOT GLOB '*[^a-z0-9_]*')),
  processing_lease_id TEXT,
  processing_lease_until TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  CHECK ((processing_lease_id IS NULL) = (processing_lease_until IS NULL)),
  CHECK ((state = 'creating' AND encrypted_link_token_json IS NULL AND detail_code IS NULL) OR
         (state = 'pending' AND encrypted_link_token_json IS NOT NULL) OR
         (state IN ('completed', 'cancelled', 'blocked', 'expired') AND encrypted_link_token_json IS NULL))
);
CREATE INDEX plaid_link_sessions_due ON plaid_link_sessions(state, expires_at, last_checked_at);
CREATE INDEX plaid_link_sessions_owner ON plaid_link_sessions(household_id, owner_id, created_at DESC);
CREATE TRIGGER plaid_link_session_identity_immutable BEFORE UPDATE ON plaid_link_sessions
WHEN NEW.session_ref != OLD.session_ref OR NEW.household_id != OLD.household_id OR NEW.owner_id != OLD.owner_id OR NEW.created_at != OLD.created_at OR
  (OLD.state != 'creating' AND OLD.state != 'pending')
BEGIN SELECT RAISE(ABORT, 'Plaid Link session identity is immutable'); END;
CREATE TRIGGER plaid_link_session_no_delete BEFORE DELETE ON plaid_link_sessions
BEGIN SELECT RAISE(ABORT, 'Plaid Link sessions are retained'); END;

-- Plaid Trial does not restore an Item slot after /item/remove. Slot rows are
-- retained once connected. Reservations are deleted only when the provider
-- positively reports that the session produced no Item.
CREATE TABLE plaid_trial_item_slots (
  slot_no INTEGER PRIMARY KEY CHECK (slot_no BETWEEN 1 AND 10),
  session_ref TEXT NOT NULL UNIQUE REFERENCES plaid_link_sessions(session_ref),
  state TEXT NOT NULL CHECK (state IN ('reserved', 'consumed')),
  household_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id)
);
CREATE TRIGGER plaid_trial_slot_no_consumed_delete BEFORE DELETE ON plaid_trial_item_slots
WHEN OLD.state = 'consumed'
BEGIN SELECT RAISE(ABORT, 'A consumed Plaid Trial Item slot cannot be restored'); END;
CREATE TRIGGER plaid_trial_slot_identity_immutable BEFORE UPDATE ON plaid_trial_item_slots
WHEN NEW.slot_no != OLD.slot_no OR NEW.session_ref != OLD.session_ref OR NEW.household_id != OLD.household_id OR NEW.owner_id != OLD.owner_id OR
  OLD.state = 'consumed' OR NEW.state NOT IN ('reserved', 'consumed')
BEGIN SELECT RAISE(ABORT, 'Plaid Trial Item slot identity is immutable'); END;

CREATE TABLE plaid_disclosure_consents (
  disclosure_consent_id TEXT PRIMARY KEY,
  session_ref TEXT NOT NULL REFERENCES plaid_link_sessions(session_ref),
  household_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  disclosure_version TEXT NOT NULL CHECK (disclosure_version = 'plaid-transactions-trial-v1'),
  trial_status_owner_verified INTEGER NOT NULL CHECK (trial_status_owner_verified IN (0, 1)),
  no_upgrade_owner_confirmed INTEGER NOT NULL CHECK (no_upgrade_owner_confirmed IN (0, 1)),
  accepted_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  CHECK (trial_status_owner_verified = 1 AND no_upgrade_owner_confirmed = 1)
);
CREATE INDEX plaid_disclosure_latest ON plaid_disclosure_consents(session_ref, accepted_at DESC, disclosure_consent_id DESC);
CREATE TRIGGER plaid_disclosure_no_update BEFORE UPDATE ON plaid_disclosure_consents
BEGIN SELECT RAISE(ABORT, 'Plaid disclosure consent history is immutable'); END;
CREATE TRIGGER plaid_disclosure_no_delete BEFORE DELETE ON plaid_disclosure_consents
BEGIN SELECT RAISE(ABORT, 'Plaid disclosure consent history is retained'); END;

CREATE TABLE plaid_connector_credentials (
  connector_id TEXT PRIMARY KEY REFERENCES source_connectors(connector_id),
  source_account_id TEXT NOT NULL UNIQUE REFERENCES source_accounts(source_account_id),
  session_ref TEXT NOT NULL UNIQUE REFERENCES plaid_link_sessions(session_ref),
  household_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  encrypted_token_bundle_json TEXT,
  status TEXT NOT NULL CHECK (status IN ('connected', 'reauthorization_required', 'revocation_pending', 'revoked')),
  trial_slot_no INTEGER NOT NULL UNIQUE REFERENCES plaid_trial_item_slots(slot_no),
  coverage_status TEXT NOT NULL DEFAULT 'unknown' CHECK (coverage_status = 'unknown'),
  last_attempt_at TEXT,
  last_successful_read_at TEXT,
  last_error_code TEXT CHECK (last_error_code IS NULL OR (length(last_error_code) BETWEEN 1 AND 64 AND last_error_code NOT GLOB '*[^a-z0-9_]*')),
  poll_lease_id TEXT,
  poll_lease_until TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  CHECK ((status IN ('connected', 'revocation_pending') AND encrypted_token_bundle_json IS NOT NULL) OR
         (status IN ('reauthorization_required', 'revoked') AND encrypted_token_bundle_json IS NULL)),
  CHECK ((poll_lease_id IS NULL) = (poll_lease_until IS NULL))
);
CREATE INDEX plaid_connector_poll ON plaid_connector_credentials(status, last_attempt_at, poll_lease_until);
CREATE INDEX plaid_connector_owner ON plaid_connector_credentials(household_id, owner_id, created_at DESC);
CREATE TRIGGER plaid_credential_owner_scope_insert BEFORE INSERT ON plaid_connector_credentials
WHEN NOT EXISTS (
  SELECT 1 FROM source_connectors c
  JOIN source_accounts a ON a.connector_id = c.connector_id
  JOIN entity_registry ce ON ce.entity_ref = c.entity_ref
  JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
  JOIN plaid_link_sessions s ON s.session_ref = NEW.session_ref
  JOIN plaid_trial_item_slots slot ON slot.slot_no = NEW.trial_slot_no AND slot.session_ref = NEW.session_ref AND slot.state = 'reserved'
  WHERE c.connector_id = NEW.connector_id AND a.source_account_id = NEW.source_account_id
    AND s.household_id = NEW.household_id AND s.owner_id = NEW.owner_id AND s.state = 'pending'
    AND c.provider = 'plaid-transactions' AND c.cost_minor = 0 AND c.authorization_kind = 'owner_oauth'
    AND ce.household_id = NEW.household_id AND ce.owner_id = NEW.owner_id AND ce.share_scope = 'private' AND ce.deleted_at IS NULL
    AND ae.household_id = NEW.household_id AND ae.owner_id = NEW.owner_id AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
)
BEGIN SELECT RAISE(ABORT, 'Plaid credential owner scope mismatch'); END;
CREATE TRIGGER plaid_credential_identity_immutable BEFORE UPDATE ON plaid_connector_credentials
WHEN NEW.connector_id != OLD.connector_id OR NEW.source_account_id != OLD.source_account_id OR NEW.session_ref != OLD.session_ref OR
  NEW.household_id != OLD.household_id OR NEW.owner_id != OLD.owner_id OR NEW.trial_slot_no != OLD.trial_slot_no OR NEW.created_at != OLD.created_at
BEGIN SELECT RAISE(ABORT, 'Plaid credential identity is immutable'); END;
CREATE TRIGGER plaid_credential_no_delete BEFORE DELETE ON plaid_connector_credentials
BEGIN SELECT RAISE(ABORT, 'Plaid credentials are retained'); END;

CREATE TABLE plaid_transaction_observations (
  observation_ref TEXT PRIMARY KEY,
  source_account_id TEXT NOT NULL REFERENCES source_accounts(source_account_id),
  household_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  provider_transaction_id TEXT NOT NULL CHECK (length(provider_transaction_id) BETWEEN 1 AND 128),
  provider_account_id TEXT CHECK (provider_account_id IS NULL OR length(provider_account_id) BETWEEN 1 AND 128),
  account_name TEXT CHECK (account_name IS NULL OR length(account_name) <= 160),
  account_mask TEXT CHECK (account_mask IS NULL OR length(account_mask) <= 16),
  account_type TEXT CHECK (account_type IS NULL OR length(account_type) <= 32),
  account_subtype TEXT CHECK (account_subtype IS NULL OR length(account_subtype) <= 48),
  amount_minor INTEGER,
  amount_source_decimal TEXT CHECK (amount_source_decimal IS NULL OR length(amount_source_decimal) BETWEEN 1 AND 48),
  minor_unit_exponent INTEGER CHECK (minor_unit_exponent IS NULL OR minor_unit_exponent BETWEEN 0 AND 4),
  currency TEXT CHECK (currency IS NULL OR (length(currency) = 3 AND currency GLOB '[A-Z][A-Z][A-Z]')),
  transaction_name TEXT CHECK (transaction_name IS NULL OR length(transaction_name) <= 240),
  merchant_name TEXT CHECK (merchant_name IS NULL OR length(merchant_name) <= 160),
  transaction_date TEXT CHECK (transaction_date IS NULL OR (length(transaction_date) = 10 AND transaction_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')),
  authorized_date TEXT CHECK (authorized_date IS NULL OR (length(authorized_date) = 10 AND authorized_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')),
  pending INTEGER CHECK (pending IS NULL OR pending IN (0, 1)),
  pending_transaction_id TEXT CHECK (pending_transaction_id IS NULL OR length(pending_transaction_id) BETWEEN 1 AND 128),
  state TEXT NOT NULL CHECK (state IN ('active', 'removed')),
  observed_at TEXT NOT NULL,
  UNIQUE (source_account_id, provider_transaction_id),
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  CHECK (state != 'active' OR pending IS NOT NULL),
  CHECK ((amount_minor IS NULL) = (minor_unit_exponent IS NULL))
);
CREATE INDEX plaid_transactions_owner_date ON plaid_transaction_observations(household_id, owner_id, transaction_date DESC, observation_ref DESC);
CREATE INDEX plaid_transactions_source_date ON plaid_transaction_observations(source_account_id, transaction_date DESC);

CREATE TRIGGER plaid_transaction_owner_scope_insert BEFORE INSERT ON plaid_transaction_observations
WHEN NOT EXISTS (
  SELECT 1 FROM source_accounts a
  JOIN source_connectors c ON c.connector_id = a.connector_id
  JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
  JOIN entity_registry ce ON ce.entity_ref = c.entity_ref
  JOIN plaid_connector_credentials credential ON credential.source_account_id = a.source_account_id
    AND credential.household_id = NEW.household_id AND credential.owner_id = NEW.owner_id
    AND credential.status = 'connected'
  JOIN consents consent ON consent.resource_ref = c.entity_ref AND consent.household_id = NEW.household_id
    AND consent.user_id = NEW.owner_id AND consent.consent_type = 'source_connector' AND consent.revoked_at IS NULL
  WHERE a.source_account_id = NEW.source_account_id AND a.enabled = 1 AND c.provider = 'plaid-transactions'
    AND c.status NOT IN ('revoked', 'blocked') AND ae.household_id = NEW.household_id AND ae.owner_id = NEW.owner_id
    AND ae.share_scope = 'private' AND ae.deleted_at IS NULL AND ce.household_id = NEW.household_id
    AND ce.owner_id = NEW.owner_id AND ce.share_scope = 'private' AND ce.deleted_at IS NULL
)
BEGIN SELECT RAISE(ABORT, 'Plaid transaction source owner scope mismatch'); END;

CREATE TRIGGER plaid_transaction_owner_scope_update BEFORE UPDATE ON plaid_transaction_observations
WHEN NEW.source_account_id != OLD.source_account_id OR NEW.household_id != OLD.household_id OR NEW.owner_id != OLD.owner_id OR
  NEW.provider_transaction_id != OLD.provider_transaction_id OR NOT EXISTS (
  SELECT 1 FROM source_accounts a
  JOIN source_connectors c ON c.connector_id = a.connector_id
  JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
  JOIN entity_registry ce ON ce.entity_ref = c.entity_ref
  JOIN plaid_connector_credentials credential ON credential.source_account_id = a.source_account_id
    AND credential.household_id = NEW.household_id AND credential.owner_id = NEW.owner_id
    AND credential.status = 'connected'
  JOIN consents consent ON consent.resource_ref = c.entity_ref AND consent.household_id = NEW.household_id
    AND consent.user_id = NEW.owner_id AND consent.consent_type = 'source_connector' AND consent.revoked_at IS NULL
  WHERE a.source_account_id = NEW.source_account_id AND a.enabled = 1 AND c.provider = 'plaid-transactions'
    AND c.status NOT IN ('revoked', 'blocked') AND ae.household_id = NEW.household_id AND ae.owner_id = NEW.owner_id
    AND ae.share_scope = 'private' AND ae.deleted_at IS NULL AND ce.household_id = NEW.household_id
    AND ce.owner_id = NEW.owner_id AND ce.share_scope = 'private' AND ce.deleted_at IS NULL
)
BEGIN SELECT RAISE(ABORT, 'Plaid transaction source owner scope mismatch'); END;

CREATE TRIGGER plaid_transaction_no_delete BEFORE DELETE ON plaid_transaction_observations
BEGIN SELECT RAISE(ABORT, 'Plaid transaction observations are retained'); END;

-- Revocation always disables polling synchronously. The persistent worker may
-- still call /item/remove with the retained encrypted token, then erase it.
CREATE TRIGGER plaid_revoke_on_consent AFTER UPDATE OF revoked_at ON consents
WHEN OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL AND NEW.consent_type = 'source_connector'
BEGIN
  UPDATE plaid_connector_credentials SET status = 'revocation_pending', poll_lease_id = NULL, poll_lease_until = NULL, updated_at = NEW.revoked_at
  WHERE status = 'connected' AND connector_id IN (
    SELECT connector_id FROM source_connectors WHERE entity_ref = NEW.resource_ref
  ) AND household_id = NEW.household_id AND owner_id = NEW.user_id;
END;

CREATE TRIGGER plaid_revoke_on_source_disable AFTER UPDATE OF enabled ON source_accounts
WHEN OLD.enabled = 1 AND NEW.enabled = 0
BEGIN
  UPDATE plaid_connector_credentials SET status = 'revocation_pending', poll_lease_id = NULL, poll_lease_until = NULL, updated_at = NEW.updated_at
  WHERE status = 'connected' AND source_account_id = NEW.source_account_id;
END;

CREATE TRIGGER plaid_revoke_on_connector AFTER UPDATE OF status ON source_connectors
WHEN OLD.status NOT IN ('revoked', 'blocked') AND NEW.status IN ('revoked', 'blocked')
BEGIN
  UPDATE plaid_connector_credentials SET status = 'revocation_pending', poll_lease_id = NULL, poll_lease_until = NULL, updated_at = NEW.updated_at
  WHERE status = 'connected' AND connector_id = NEW.connector_id;
END;
