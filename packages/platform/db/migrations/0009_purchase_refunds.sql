-- Owner-reported refund expectations, observations and explicit allocations.
-- Monetary and source facts live only inside platform payload-cryptor envelopes.
CREATE UNIQUE INDEX purchase_return_case_owner_ref ON purchase_return_cases(household_id, case_ref, owner_id);
CREATE TABLE purchase_refund_expectations (
  expectation_ref TEXT PRIMARY KEY REFERENCES entity_registry(entity_ref),
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  case_ref TEXT NOT NULL REFERENCES purchase_return_cases(case_ref),
  idempotency_key_sha256 TEXT NOT NULL CHECK (length(idempotency_key_sha256) = 64),
  input_fingerprint_sha256 TEXT NOT NULL CHECK (length(input_fingerprint_sha256) = 64),
  source_evidence_ref TEXT REFERENCES source_artifacts(artifact_id),
  encrypted_details_json TEXT NOT NULL CHECK (json_valid(encrypted_details_json)),
  evidence_status TEXT NOT NULL DEFAULT 'owner_asserted' CHECK (evidence_status = 'owner_asserted'),
  created_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  FOREIGN KEY (household_id, case_ref, owner_id) REFERENCES purchase_return_cases(household_id, case_ref, owner_id),
  FOREIGN KEY (household_id, expectation_ref, owner_id) REFERENCES entity_registry(household_id, entity_ref, owner_id),
  UNIQUE (household_id, expectation_ref, owner_id),
  UNIQUE (household_id, owner_id, idempotency_key_sha256)
);
CREATE INDEX purchase_refund_expectations_owner ON purchase_refund_expectations(household_id, owner_id, created_at DESC);
CREATE INDEX purchase_refund_expectations_case ON purchase_refund_expectations(case_ref, created_at);

CREATE TABLE purchase_refund_observations (
  observation_ref TEXT PRIMARY KEY REFERENCES entity_registry(entity_ref),
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  case_ref TEXT NOT NULL REFERENCES purchase_return_cases(case_ref),
  expectation_ref TEXT NOT NULL REFERENCES purchase_refund_expectations(expectation_ref),
  idempotency_key_sha256 TEXT NOT NULL CHECK (length(idempotency_key_sha256) = 64),
  input_fingerprint_sha256 TEXT NOT NULL CHECK (length(input_fingerprint_sha256) = 64),
  source_identity_sha256 TEXT CHECK (source_identity_sha256 IS NULL OR length(source_identity_sha256) = 64),
  observation_kind TEXT NOT NULL CHECK (observation_kind IN ('merchant_issued', 'pending_financial', 'financial_posted', 'reversed', 'disputed')),
  source_evidence_ref TEXT REFERENCES source_artifacts(artifact_id),
  encrypted_details_json TEXT NOT NULL CHECK (json_valid(encrypted_details_json)),
  evidence_status TEXT NOT NULL DEFAULT 'owner_asserted' CHECK (evidence_status = 'owner_asserted'),
  recorded_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  FOREIGN KEY (household_id, case_ref, owner_id) REFERENCES purchase_return_cases(household_id, case_ref, owner_id),
  FOREIGN KEY (household_id, expectation_ref, owner_id) REFERENCES purchase_refund_expectations(household_id, expectation_ref, owner_id),
  FOREIGN KEY (household_id, observation_ref, owner_id) REFERENCES entity_registry(household_id, entity_ref, owner_id),
  UNIQUE (household_id, observation_ref, owner_id),
  UNIQUE (household_id, owner_id, idempotency_key_sha256),
  CHECK (observation_kind NOT IN ('financial_posted', 'reversed') OR source_evidence_ref IS NOT NULL)
);
CREATE INDEX purchase_refund_observations_owner ON purchase_refund_observations(household_id, owner_id, recorded_at DESC);
CREATE INDEX purchase_refund_observations_case ON purchase_refund_observations(case_ref, recorded_at);
CREATE INDEX purchase_refund_observations_expectation ON purchase_refund_observations(expectation_ref, recorded_at);
CREATE INDEX purchase_refund_source_identity ON purchase_refund_observations(household_id, owner_id, source_identity_sha256);

CREATE TABLE purchase_refund_allocations (
  allocation_ref TEXT PRIMARY KEY REFERENCES entity_registry(entity_ref),
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  expectation_ref TEXT NOT NULL REFERENCES purchase_refund_expectations(expectation_ref),
  observation_ref TEXT NOT NULL REFERENCES purchase_refund_observations(observation_ref),
  idempotency_key_sha256 TEXT NOT NULL CHECK (length(idempotency_key_sha256) = 64),
  input_fingerprint_sha256 TEXT NOT NULL CHECK (length(input_fingerprint_sha256) = 64),
  revision INTEGER NOT NULL CHECK (revision > 0),
  supersedes_ref TEXT REFERENCES purchase_refund_allocations(allocation_ref),
  source_evidence_ref TEXT NOT NULL REFERENCES source_artifacts(artifact_id),
  encrypted_details_json TEXT NOT NULL CHECK (json_valid(encrypted_details_json)),
  evidence_status TEXT NOT NULL DEFAULT 'owner_asserted' CHECK (evidence_status = 'owner_asserted'),
  created_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  FOREIGN KEY (household_id, expectation_ref, owner_id) REFERENCES purchase_refund_expectations(household_id, expectation_ref, owner_id),
  FOREIGN KEY (household_id, observation_ref, owner_id) REFERENCES purchase_refund_observations(household_id, observation_ref, owner_id),
  FOREIGN KEY (household_id, allocation_ref, owner_id) REFERENCES entity_registry(household_id, entity_ref, owner_id),
  UNIQUE (expectation_ref, observation_ref, revision),
  UNIQUE (household_id, owner_id, idempotency_key_sha256),
  UNIQUE (household_id, allocation_ref, owner_id),
  UNIQUE (supersedes_ref)
);
CREATE INDEX purchase_refund_allocations_pair ON purchase_refund_allocations(expectation_ref, observation_ref, revision DESC);

CREATE VIEW purchase_refund_current_allocations AS
SELECT a.* FROM purchase_refund_allocations a
WHERE NOT EXISTS (
  SELECT 1 FROM purchase_refund_allocations successor WHERE successor.supersedes_ref = a.allocation_ref
);

CREATE TRIGGER purchase_refund_expectations_no_update BEFORE UPDATE ON purchase_refund_expectations
BEGIN SELECT RAISE(ABORT, 'purchase refund expectations are append-only'); END;
CREATE TRIGGER purchase_refund_expectations_no_delete BEFORE DELETE ON purchase_refund_expectations
BEGIN SELECT RAISE(ABORT, 'purchase refund expectations are append-only'); END;
CREATE TRIGGER purchase_refund_observations_no_update BEFORE UPDATE ON purchase_refund_observations
BEGIN SELECT RAISE(ABORT, 'purchase refund observations are append-only'); END;
CREATE TRIGGER purchase_refund_observations_no_delete BEFORE DELETE ON purchase_refund_observations
BEGIN SELECT RAISE(ABORT, 'purchase refund observations are append-only'); END;
CREATE TRIGGER purchase_refund_allocations_no_update BEFORE UPDATE ON purchase_refund_allocations
BEGIN SELECT RAISE(ABORT, 'purchase refund allocations are append-only'); END;
CREATE TRIGGER purchase_refund_allocations_no_delete BEFORE DELETE ON purchase_refund_allocations
BEGIN SELECT RAISE(ABORT, 'purchase refund allocations are append-only'); END;

CREATE TRIGGER purchase_refund_expectation_evidence_owner BEFORE INSERT ON purchase_refund_expectations
WHEN NEW.source_evidence_ref IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM source_artifacts a JOIN entity_registry e ON e.entity_ref = a.entity_ref
  JOIN encrypted_artifact_blobs b ON b.artifact_id = a.artifact_id
  WHERE a.artifact_id = NEW.source_evidence_ref AND e.household_id = NEW.household_id AND e.owner_id = NEW.owner_id
    AND e.share_scope = 'private' AND e.deleted_at IS NULL AND a.malware_scan_status = 'clean'
    AND a.retention_state = 'active' AND b.storage_state = 'present'
)
BEGIN SELECT RAISE(ABORT, 'refund evidence must be clean, retained and owner-scoped'); END;
CREATE TRIGGER purchase_refund_observation_evidence_owner BEFORE INSERT ON purchase_refund_observations
WHEN NEW.source_evidence_ref IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM source_artifacts a JOIN entity_registry e ON e.entity_ref = a.entity_ref
  JOIN encrypted_artifact_blobs b ON b.artifact_id = a.artifact_id
  WHERE a.artifact_id = NEW.source_evidence_ref AND e.household_id = NEW.household_id AND e.owner_id = NEW.owner_id
    AND e.share_scope = 'private' AND e.deleted_at IS NULL AND a.malware_scan_status = 'clean'
    AND a.retention_state = 'active' AND b.storage_state = 'present'
)
BEGIN SELECT RAISE(ABORT, 'refund evidence must be clean, retained and owner-scoped'); END;
CREATE TRIGGER purchase_refund_allocation_evidence_owner BEFORE INSERT ON purchase_refund_allocations
WHEN NOT EXISTS (
  SELECT 1 FROM source_artifacts a JOIN entity_registry e ON e.entity_ref = a.entity_ref
  JOIN encrypted_artifact_blobs b ON b.artifact_id = a.artifact_id
  WHERE a.artifact_id = NEW.source_evidence_ref AND e.household_id = NEW.household_id AND e.owner_id = NEW.owner_id
    AND e.share_scope = 'private' AND e.deleted_at IS NULL AND a.malware_scan_status = 'clean'
    AND a.retention_state = 'active' AND b.storage_state = 'present'
)
BEGIN SELECT RAISE(ABORT, 'refund evidence must be clean, retained and owner-scoped'); END;
