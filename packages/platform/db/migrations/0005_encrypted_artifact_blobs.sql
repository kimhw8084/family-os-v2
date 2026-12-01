-- Ciphertext files are addressed only by random opaque references. The file
-- itself contains a versioned AES-GCM envelope, never source plaintext.
CREATE TABLE encrypted_artifact_blobs (
  blob_ref TEXT PRIMARY KEY CHECK (blob_ref GLOB 'blob:????????-????-????-????-????????????'),
  artifact_id TEXT NOT NULL UNIQUE REFERENCES source_artifacts(artifact_id),
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size BETWEEN 0 AND 26214400),
  file_name TEXT NOT NULL UNIQUE CHECK (file_name GLOB 'blob-????????-????-????-????-????????????.json'),
  storage_state TEXT NOT NULL DEFAULT 'present' CHECK (storage_state IN ('present', 'deleted', 'unavailable')),
  stored_at TEXT NOT NULL,
  UNIQUE (household_id, owner_id, idempotency_key),
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id)
);

CREATE INDEX encrypted_artifact_owner_state ON encrypted_artifact_blobs(household_id, owner_id, storage_state);

CREATE TRIGGER encrypted_artifact_blob_matches_metadata BEFORE INSERT ON encrypted_artifact_blobs
WHEN NOT EXISTS (
  SELECT 1 FROM source_artifacts a
  JOIN entity_registry e ON e.entity_ref = a.entity_ref
  WHERE a.artifact_id = NEW.artifact_id
    AND a.encrypted_blob_ref = NEW.blob_ref
    AND a.byte_size = NEW.byte_size
    AND e.household_id = NEW.household_id
    AND e.owner_id = NEW.owner_id
    AND e.share_scope = 'private'
)
BEGIN SELECT RAISE(ABORT, 'encrypted artifact metadata mismatch'); END;

CREATE TRIGGER encrypted_artifact_blob_identity_immutable BEFORE UPDATE ON encrypted_artifact_blobs
WHEN NEW.blob_ref != OLD.blob_ref OR NEW.artifact_id != OLD.artifact_id OR NEW.household_id != OLD.household_id
  OR NEW.owner_id != OLD.owner_id OR NEW.idempotency_key != OLD.idempotency_key OR NEW.byte_size != OLD.byte_size
  OR NEW.file_name != OLD.file_name OR NEW.stored_at != OLD.stored_at
BEGIN SELECT RAISE(ABORT, 'encrypted artifact identity is immutable'); END;
