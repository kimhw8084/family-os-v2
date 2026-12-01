-- Explicit owner consent gates retention of supported order lifecycle emails.
-- Parsed facts remain encrypted in the private Gmail preview; this table records
-- only safe processing state and a clean encrypted evidence reference.
ALTER TABLE gmail_disclosure_consents
  ADD COLUMN automatic_event_observations INTEGER NOT NULL DEFAULT 0 CHECK (automatic_event_observations IN (0, 1));

CREATE TABLE gmail_automatic_event_observations (
  import_batch_id TEXT PRIMARY KEY REFERENCES gmail_message_imports(import_batch_id),
  household_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('captured_unverified', 'blocked', 'paused')),
  detail_code TEXT CHECK (detail_code IS NULL OR (length(detail_code) BETWEEN 1 AND 64 AND detail_code NOT GLOB '*[^a-z0-9_]*')),
  source_artifact_id TEXT REFERENCES source_artifacts(artifact_id),
  updated_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  CHECK ((state = 'captured_unverified' AND source_artifact_id IS NOT NULL AND detail_code IS NULL) OR
         (state != 'captured_unverified' AND source_artifact_id IS NULL AND detail_code IS NOT NULL))
);
CREATE INDEX gmail_automatic_event_owner_recent
  ON gmail_automatic_event_observations(household_id, owner_id, updated_at DESC);

CREATE TRIGGER gmail_automatic_event_owner_scope BEFORE INSERT ON gmail_automatic_event_observations
WHEN NOT EXISTS (
  SELECT 1 FROM gmail_message_imports m
  JOIN import_batches b ON b.import_batch_id = m.import_batch_id
  JOIN entity_registry e ON e.entity_ref = b.entity_ref
  WHERE m.import_batch_id = NEW.import_batch_id AND m.household_id = NEW.household_id AND m.owner_id = NEW.owner_id
    AND e.household_id = NEW.household_id AND e.owner_id = NEW.owner_id AND e.share_scope = 'private' AND e.deleted_at IS NULL
)
BEGIN SELECT RAISE(ABORT, 'Gmail automatic event owner scope mismatch'); END;

CREATE TRIGGER gmail_automatic_event_artifact_scope BEFORE INSERT ON gmail_automatic_event_observations
WHEN NEW.source_artifact_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM source_artifacts a JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
  JOIN gmail_message_imports m ON m.import_batch_id = NEW.import_batch_id
  WHERE a.artifact_id = NEW.source_artifact_id AND a.import_batch_id = NEW.import_batch_id
    AND a.source_account_id = m.source_account_id AND a.malware_scan_status = 'clean'
    AND a.retention_state IN ('active', 'retained')
    AND ae.household_id = NEW.household_id AND ae.owner_id = NEW.owner_id AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
)
BEGIN SELECT RAISE(ABORT, 'Gmail automatic event artifact must be clean and source linked'); END;

CREATE TRIGGER gmail_automatic_event_identity_immutable BEFORE UPDATE ON gmail_automatic_event_observations
WHEN NEW.import_batch_id != OLD.import_batch_id OR NEW.household_id != OLD.household_id OR NEW.owner_id != OLD.owner_id
BEGIN SELECT RAISE(ABORT, 'Gmail automatic event identity is immutable'); END;

CREATE TRIGGER gmail_automatic_event_artifact_scope_update BEFORE UPDATE ON gmail_automatic_event_observations
WHEN NEW.source_artifact_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM source_artifacts a JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
  JOIN gmail_message_imports m ON m.import_batch_id = NEW.import_batch_id
  WHERE a.artifact_id = NEW.source_artifact_id AND a.import_batch_id = NEW.import_batch_id
    AND a.source_account_id = m.source_account_id AND a.malware_scan_status = 'clean'
    AND a.retention_state IN ('active', 'retained')
    AND ae.household_id = NEW.household_id AND ae.owner_id = NEW.owner_id AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
)
BEGIN SELECT RAISE(ABORT, 'Gmail automatic event artifact must be clean and source linked'); END;

CREATE TRIGGER gmail_automatic_event_no_delete BEFORE DELETE ON gmail_automatic_event_observations
BEGIN SELECT RAISE(ABORT, 'Gmail automatic event audit records are retained'); END;
