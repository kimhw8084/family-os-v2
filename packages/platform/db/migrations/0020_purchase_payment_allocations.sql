-- Owner-confirmed links from purchase orders to existing Wallet ledger entries.
-- Link details (including amounts and cross-module identifiers) stay encrypted.
CREATE TABLE purchase_payment_allocation_locks (
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  lock_key_sha256 TEXT NOT NULL CHECK (length(lock_key_sha256) = 64 AND lock_key_sha256 = lower(lock_key_sha256)),
  version INTEGER NOT NULL DEFAULT 0 CHECK (version >= 0),
  PRIMARY KEY (household_id, owner_id, lock_key_sha256),
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id)
);

CREATE TABLE purchase_payment_allocations (
  allocation_ref TEXT PRIMARY KEY REFERENCES entity_registry(entity_ref),
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  order_ref TEXT NOT NULL REFERENCES purchase_orders(order_ref),
  ledger_entry_ref_sha256 TEXT NOT NULL CHECK (length(ledger_entry_ref_sha256) = 64 AND ledger_entry_ref_sha256 = lower(ledger_entry_ref_sha256)),
  idempotency_key_sha256 TEXT NOT NULL CHECK (length(idempotency_key_sha256) = 64),
  input_fingerprint_sha256 TEXT NOT NULL CHECK (length(input_fingerprint_sha256) = 64),
  revision INTEGER NOT NULL CHECK (revision > 0),
  supersedes_ref TEXT REFERENCES purchase_payment_allocations(allocation_ref),
  source_evidence_ref TEXT NOT NULL REFERENCES source_artifacts(artifact_id),
  encrypted_details_json TEXT NOT NULL CHECK (json_valid(encrypted_details_json)),
  evidence_status TEXT NOT NULL DEFAULT 'owner_asserted' CHECK (evidence_status = 'owner_asserted'),
  created_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  FOREIGN KEY (household_id, order_ref, owner_id) REFERENCES entity_registry(household_id, entity_ref, owner_id),
  FOREIGN KEY (household_id, allocation_ref, owner_id) REFERENCES entity_registry(household_id, entity_ref, owner_id),
  UNIQUE (household_id, owner_id, idempotency_key_sha256),
  UNIQUE (household_id, allocation_ref, owner_id),
  UNIQUE (supersedes_ref)
);

CREATE INDEX purchase_payment_allocations_order ON purchase_payment_allocations(household_id, owner_id, order_ref, created_at);
CREATE INDEX purchase_payment_allocations_ledger ON purchase_payment_allocations(household_id, owner_id, ledger_entry_ref_sha256);

CREATE VIEW purchase_payment_current_allocations AS
SELECT a.* FROM purchase_payment_allocations a
WHERE NOT EXISTS (
  SELECT 1 FROM purchase_payment_allocations successor WHERE successor.supersedes_ref = a.allocation_ref
);

CREATE TRIGGER purchase_payment_allocations_no_update BEFORE UPDATE ON purchase_payment_allocations
BEGIN SELECT RAISE(ABORT, 'purchase payment allocations are append-only'); END;
CREATE TRIGGER purchase_payment_allocations_no_delete BEFORE DELETE ON purchase_payment_allocations
BEGIN SELECT RAISE(ABORT, 'purchase payment allocations are append-only'); END;
