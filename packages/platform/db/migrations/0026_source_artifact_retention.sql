-- Source artifact bytes and their provenance metadata are immutable. Owners may
-- retain, release, or delete the encrypted source through an append-only event.
CREATE TABLE artifact_retention_events (
  retention_event_id TEXT PRIMARY KEY,
  artifact_id TEXT NOT NULL REFERENCES source_artifacts(artifact_id),
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  sequence INTEGER NOT NULL CHECK (sequence > 0),
  from_state TEXT NOT NULL CHECK (from_state IN ('active', 'retained')),
  to_state TEXT NOT NULL CHECK (to_state IN ('active', 'retained', 'owner_deleted')),
  occurred_at TEXT NOT NULL,
  UNIQUE (artifact_id, sequence),
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  CHECK (from_state != to_state)
);

ALTER TABLE source_artifacts ADD COLUMN retention_version INTEGER NOT NULL DEFAULT 0 CHECK (retention_version >= 0);
ALTER TABLE source_artifacts ADD COLUMN last_retention_event_id TEXT REFERENCES artifact_retention_events(retention_event_id);

ALTER TABLE encrypted_artifact_blobs ADD COLUMN purge_attempts INTEGER NOT NULL DEFAULT 0 CHECK (purge_attempts >= 0);
ALTER TABLE encrypted_artifact_blobs ADD COLUMN purge_after TEXT;
ALTER TABLE encrypted_artifact_blobs ADD COLUMN purge_error_code TEXT
  CHECK (purge_error_code IS NULL OR (length(purge_error_code) BETWEEN 1 AND 64 AND purge_error_code NOT GLOB '*[^a-z0-9_]*'));
CREATE INDEX artifact_purge_queue ON encrypted_artifact_blobs(storage_state, purge_after, artifact_id);

CREATE TRIGGER artifact_retention_event_scope BEFORE INSERT ON artifact_retention_events
WHEN NOT EXISTS (
  SELECT 1 FROM source_artifacts a JOIN entity_registry e ON e.entity_ref = a.entity_ref
  WHERE a.artifact_id = NEW.artifact_id AND e.household_id = NEW.household_id AND e.owner_id = NEW.owner_id
    AND e.share_scope = 'private' AND e.deleted_at IS NULL
    AND a.retention_state = NEW.from_state AND a.retention_version + 1 = NEW.sequence
    AND ((NEW.from_state = 'active' AND NEW.to_state IN ('retained', 'owner_deleted')) OR
         (NEW.from_state = 'retained' AND NEW.to_state IN ('active', 'owner_deleted')))
)
BEGIN SELECT RAISE(ABORT, 'source retention transition is invalid or out of scope'); END;

CREATE TRIGGER artifact_retention_event_apply AFTER INSERT ON artifact_retention_events
BEGIN
  UPDATE source_artifacts SET retention_state = NEW.to_state, retention_version = NEW.sequence,
    last_retention_event_id = NEW.retention_event_id WHERE artifact_id = NEW.artifact_id;
  UPDATE encrypted_artifact_blobs SET purge_after = NEW.occurred_at, purge_error_code = NULL
    WHERE artifact_id = NEW.artifact_id AND NEW.to_state = 'owner_deleted' AND storage_state != 'deleted';
END;

CREATE TRIGGER source_artifact_identity_immutable BEFORE UPDATE ON source_artifacts
WHEN NEW.artifact_id IS NOT OLD.artifact_id OR NEW.entity_ref IS NOT OLD.entity_ref OR
  NEW.source_account_id IS NOT OLD.source_account_id OR NEW.import_batch_id IS NOT OLD.import_batch_id OR
  NEW.source_message_id IS NOT OLD.source_message_id OR NEW.content_sha256 IS NOT OLD.content_sha256 OR
  NEW.mime_type IS NOT OLD.mime_type OR NEW.byte_size IS NOT OLD.byte_size OR
  NEW.received_at IS NOT OLD.received_at OR NEW.captured_at IS NOT OLD.captured_at OR
  NEW.encrypted_blob_ref IS NOT OLD.encrypted_blob_ref OR NEW.origin_ref IS NOT OLD.origin_ref OR
  NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT, 'source artifact snapshot identity is immutable'); END;

CREATE TRIGGER source_artifact_retention_event_required BEFORE UPDATE ON source_artifacts
WHEN NEW.retention_state IS NOT OLD.retention_state OR NEW.retention_version IS NOT OLD.retention_version OR
  NEW.last_retention_event_id IS NOT OLD.last_retention_event_id
BEGIN
  SELECT CASE WHEN NEW.retention_version != OLD.retention_version + 1 OR
    NOT EXISTS (SELECT 1 FROM artifact_retention_events r
      WHERE r.retention_event_id = NEW.last_retention_event_id AND r.artifact_id = OLD.artifact_id
        AND r.household_id = (SELECT household_id FROM entity_registry WHERE entity_ref = OLD.entity_ref)
        AND r.owner_id = (SELECT owner_id FROM entity_registry WHERE entity_ref = OLD.entity_ref)
        AND r.sequence = NEW.retention_version AND r.from_state = OLD.retention_state AND r.to_state = NEW.retention_state)
    THEN RAISE(ABORT, 'source retention changes require an append-only owner event') END;
END;

CREATE TRIGGER artifact_retention_event_immutable BEFORE UPDATE ON artifact_retention_events
BEGIN SELECT RAISE(ABORT, 'source retention history is append-only'); END;
CREATE TRIGGER artifact_retention_event_delete BEFORE DELETE ON artifact_retention_events
BEGIN SELECT RAISE(ABORT, 'source retention history is append-only'); END;
CREATE TRIGGER source_artifact_metadata_delete BEFORE DELETE ON source_artifacts
BEGIN SELECT RAISE(ABORT, 'source artifact provenance metadata is immutable'); END;
