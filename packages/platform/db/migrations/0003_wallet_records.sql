-- Wallet-owned private records keep domain data in authenticated ciphertext.
-- Public metadata is limited to opaque references and routing/version codes.
CREATE TABLE wallet_records (
  record_ref TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  record_type TEXT NOT NULL CHECK (record_type IN (
    'account', 'account_party', 'application', 'bank_account', 'bank_bonus',
    'benefit', 'benefit_use', 'benefit_window', 'bonus_contract', 'bonus_posting',
    'bonus_stage', 'card_account', 'certificate', 'claim', 'closure_check',
    'deadline', 'eligibility_assessment', 'gift_balance_lot', 'gift_event',
    'gift_wallet', 'inquiry', 'ledger_entry', 'offer_enrollment', 'payment',
    'physical_card', 'promotion_claim', 'qualifying_activity', 'refund_link',
    'reservation', 'reward_account', 'reward_balance', 'reward_event',
    'reward_transfer', 'spend_allocation', 'statement', 'subscription',
    'transaction', 'transaction_revision', 'valuation'
  )),
  schema_version INTEGER NOT NULL CHECK (schema_version = 1),
  status TEXT NOT NULL CHECK (status IN ('active', 'archived', 'superseded')),
  revision INTEGER NOT NULL CHECK (revision > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (household_id, record_ref),
  UNIQUE (household_id, record_ref, owner_id),
  FOREIGN KEY (household_id, record_ref, owner_id)
    REFERENCES entity_registry(household_id, entity_ref, owner_id),
  FOREIGN KEY (record_ref, revision)
    REFERENCES wallet_record_revisions(record_ref, revision) DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX wallet_records_owner_type
  ON wallet_records(household_id, owner_id, record_type, status, updated_at, record_ref);

CREATE TABLE wallet_record_revisions (
  record_ref TEXT NOT NULL,
  household_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  record_type TEXT NOT NULL CHECK (record_type IN (
    'account', 'account_party', 'application', 'bank_account', 'bank_bonus',
    'benefit', 'benefit_use', 'benefit_window', 'bonus_contract', 'bonus_posting',
    'bonus_stage', 'card_account', 'certificate', 'claim', 'closure_check',
    'deadline', 'eligibility_assessment', 'gift_balance_lot', 'gift_event',
    'gift_wallet', 'inquiry', 'ledger_entry', 'offer_enrollment', 'payment',
    'physical_card', 'promotion_claim', 'qualifying_activity', 'refund_link',
    'reservation', 'reward_account', 'reward_balance', 'reward_event',
    'reward_transfer', 'spend_allocation', 'statement', 'subscription',
    'transaction', 'transaction_revision', 'valuation'
  )),
  schema_version INTEGER NOT NULL CHECK (schema_version = 1),
  status TEXT NOT NULL CHECK (status IN ('active', 'archived', 'superseded')),
  encrypted_payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (record_ref, revision),
  UNIQUE (household_id, record_ref, revision),
  FOREIGN KEY (household_id, record_ref, owner_id)
    REFERENCES entity_registry(household_id, entity_ref, owner_id),
  FOREIGN KEY (household_id, record_ref, owner_id)
    REFERENCES wallet_records(household_id, record_ref, owner_id),
  CHECK (
    json_valid(encrypted_payload_json) AND
    json_type(encrypted_payload_json) = 'object' AND
    json_type(encrypted_payload_json, '$.version') IS 'integer' AND
    json_extract(encrypted_payload_json, '$.version') IS 1 AND
    json_extract(encrypted_payload_json, '$.algorithm') IS 'A256GCM' AND
    json_type(encrypted_payload_json, '$.keyId') IS 'text' AND
    json_type(encrypted_payload_json, '$.nonce') IS 'text' AND
    json_type(encrypted_payload_json, '$.ciphertext') IS 'text' AND
    json_type(encrypted_payload_json, '$.tag') IS 'text' AND
    json_remove(encrypted_payload_json, '$.version', '$.algorithm', '$.keyId', '$.nonce', '$.ciphertext', '$.tag') = '{}'
  )
);
CREATE INDEX wallet_record_revisions_history
  ON wallet_record_revisions(household_id, owner_id, record_ref, revision);
CREATE TRIGGER wallet_record_revisions_no_update BEFORE UPDATE ON wallet_record_revisions
BEGIN SELECT RAISE(ABORT, 'wallet_record_revisions are append-only'); END;
CREATE TRIGGER wallet_record_revisions_no_delete BEFORE DELETE ON wallet_record_revisions
BEGIN SELECT RAISE(ABORT, 'wallet_record_revisions are append-only'); END;

CREATE TRIGGER wallet_records_revision_advance BEFORE UPDATE ON wallet_records
WHEN NEW.record_ref != OLD.record_ref OR NEW.household_id != OLD.household_id OR
  NEW.owner_id != OLD.owner_id OR NEW.record_type != OLD.record_type OR
  NEW.schema_version != OLD.schema_version OR NEW.created_at != OLD.created_at OR
  NEW.revision != OLD.revision + 1
BEGIN SELECT RAISE(ABORT, 'wallet record metadata is immutable and revisions advance by one'); END;

CREATE TRIGGER wallet_records_no_delete BEFORE DELETE ON wallet_records
BEGIN SELECT RAISE(ABORT, 'wallet_records cannot be deleted'); END;

