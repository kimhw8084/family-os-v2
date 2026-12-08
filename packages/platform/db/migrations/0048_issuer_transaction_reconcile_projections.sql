-- Tracks which issuer transaction projections remain automation-owned so
-- provider corrections can update or retract them without overwriting edits.
CREATE TABLE issuer_transaction_reconcile_projections (
  household_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  record_ref TEXT NOT NULL,
  observation_ref TEXT NOT NULL CHECK (length(observation_ref) = 36),
  record_type TEXT NOT NULL CHECK (record_type IN ('benefit_use', 'bonus_posting')),
  source_fingerprint_sha256 TEXT NOT NULL CHECK (length(source_fingerprint_sha256) = 64),
  record_fingerprint_sha256 TEXT NOT NULL CHECK (length(record_fingerprint_sha256) = 64),
  state TEXT NOT NULL CHECK (state IN ('managed', 'owner_modified', 'review_required')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (household_id, owner_id, record_ref),
  FOREIGN KEY (household_id, record_ref, owner_id)
    REFERENCES wallet_records (household_id, record_ref, owner_id)
);

CREATE INDEX issuer_transaction_reconcile_by_observation
  ON issuer_transaction_reconcile_projections (household_id, owner_id, observation_ref, record_type);
