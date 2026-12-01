-- Owner-private snapshots comparing an Amazon archive inventory with records
-- imported from one currently authorized mailbox account. Coverage is always unknown.
CREATE TABLE purchase_source_coverage_reconciliations (
  coverage_ref TEXT PRIMARY KEY REFERENCES entity_registry(entity_ref),
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  source_account_id TEXT NOT NULL REFERENCES source_accounts(source_account_id),
  inventory_artifact_id TEXT NOT NULL REFERENCES source_artifacts(artifact_id),
  start_date TEXT NOT NULL CHECK (start_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  end_date TEXT NOT NULL CHECK (end_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  expected_count INTEGER NOT NULL CHECK (expected_count BETWEEN 0 AND 50000),
  imported_count INTEGER NOT NULL CHECK (imported_count BETWEEN 0 AND 50000),
  missing_count INTEGER NOT NULL CHECK (missing_count BETWEEN 0 AND 50000),
  unexpected_count INTEGER NOT NULL CHECK (unexpected_count BETWEEN 0 AND 50000),
  unresolved_order_count INTEGER NOT NULL CHECK (unresolved_order_count BETWEEN 0 AND 100000),
  unresolved_imported_count INTEGER NOT NULL CHECK (unresolved_imported_count BETWEEN 0 AND 50000),
  unresolved_expected_count INTEGER NOT NULL CHECK (unresolved_expected_count BETWEEN 0 AND 50000),
  inventory_state TEXT NOT NULL CHECK (inventory_state IN ('matched', 'gaps', 'unverified')),
  source_coverage TEXT NOT NULL DEFAULT 'unknown' CHECK (source_coverage = 'unknown'),
  account_match_owner_asserted INTEGER NOT NULL CHECK (account_match_owner_asserted = 1),
  client_action_id TEXT NOT NULL CHECK (length(client_action_id) BETWEEN 8 AND 128 AND client_action_id NOT GLOB '*[^A-Za-z0-9_-]*'),
  input_sha256 TEXT NOT NULL CHECK (length(input_sha256) = 64 AND input_sha256 NOT GLOB '*[^a-f0-9]*'),
  encrypted_result_json TEXT NOT NULL CHECK (json_valid(encrypted_result_json) AND length(encrypted_result_json) BETWEEN 2 AND 4194304),
  created_at TEXT NOT NULL,
  CHECK (date(start_date) = start_date AND date(end_date) = end_date AND start_date <= end_date),
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  FOREIGN KEY (household_id, coverage_ref, owner_id) REFERENCES entity_registry(household_id, entity_ref, owner_id),
  UNIQUE (household_id, owner_id, client_action_id)
);

CREATE INDEX purchase_coverage_owner_recent
  ON purchase_source_coverage_reconciliations(household_id, owner_id, created_at DESC, coverage_ref DESC);

CREATE TRIGGER purchase_coverage_owner_scope BEFORE INSERT ON purchase_source_coverage_reconciliations
WHEN NOT EXISTS (
  SELECT 1 FROM entity_registry e
  JOIN source_accounts sa ON sa.source_account_id = NEW.source_account_id
  JOIN source_connectors sc ON sc.connector_id = sa.connector_id
  JOIN gmail_connector_credentials g ON g.source_account_id = sa.source_account_id
  JOIN gmail_amazon_account_mappings m ON m.source_account_id = sa.source_account_id
  JOIN entity_registry se ON se.entity_ref = sa.entity_ref
  JOIN entity_registry ce ON ce.entity_ref = sc.entity_ref
  JOIN entity_registry me ON me.entity_ref = m.mapping_ref
  JOIN source_artifacts a ON a.artifact_id = NEW.inventory_artifact_id
  JOIN import_batches b ON b.import_batch_id = a.import_batch_id
  JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
  JOIN entity_registry be ON be.entity_ref = b.entity_ref
  WHERE e.entity_ref = NEW.coverage_ref AND e.household_id = NEW.household_id AND e.owner_id = NEW.owner_id
    AND e.module_id = 'purchases' AND e.entity_type = 'purchase_source_coverage' AND e.share_scope = 'private' AND e.deleted_at IS NULL
    AND sa.enabled = 1 AND sc.provider = 'google-gmail' AND sc.authorization_kind = 'owner_oauth' AND sc.cost_minor = 0 AND g.status = 'connected'
    AND sc.status NOT IN ('revoked', 'blocked') AND g.household_id = NEW.household_id AND g.owner_id = NEW.owner_id
    AND m.connector_id = sc.connector_id AND m.household_id = NEW.household_id AND m.owner_id = NEW.owner_id AND m.state = 'active'
    AND se.household_id = NEW.household_id AND se.owner_id = NEW.owner_id AND se.share_scope = 'private' AND se.deleted_at IS NULL
    AND ce.household_id = NEW.household_id AND ce.owner_id = NEW.owner_id AND ce.share_scope = 'private' AND ce.deleted_at IS NULL
    AND me.household_id = NEW.household_id AND me.owner_id = NEW.owner_id AND me.share_scope = 'private' AND me.deleted_at IS NULL
    AND ae.household_id = NEW.household_id AND ae.owner_id = NEW.owner_id AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
    AND be.household_id = NEW.household_id AND be.owner_id = NEW.owner_id AND be.share_scope = 'private' AND be.deleted_at IS NULL
    AND a.source_account_id IS NULL AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
    AND a.mime_type = 'application/zip' AND b.parser_id = 'amazon-shopping-history-archive'
    AND EXISTS (SELECT 1 FROM consents c WHERE c.household_id = NEW.household_id AND c.user_id = NEW.owner_id
      AND c.resource_ref = sc.entity_ref AND c.consent_type = 'source_connector' AND c.revoked_at IS NULL)
)
BEGIN SELECT RAISE(ABORT, 'purchase coverage requires owner-authorized private sources and clean archive evidence'); END;

CREATE TRIGGER purchase_coverage_no_update BEFORE UPDATE ON purchase_source_coverage_reconciliations
BEGIN SELECT RAISE(ABORT, 'purchase coverage reports are immutable'); END;

CREATE TRIGGER purchase_coverage_no_delete BEFORE DELETE ON purchase_source_coverage_reconciliations
BEGIN SELECT RAISE(ABORT, 'purchase coverage reports are immutable'); END;
