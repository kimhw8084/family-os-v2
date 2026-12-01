-- Purchase import review and owner decision records. Sensitive merchant content
-- is stored only as injected crypto envelopes; raw uploads remain in artifact storage.
CREATE TABLE purchase_import_reviews (
  review_ref TEXT PRIMARY KEY REFERENCES entity_registry(entity_ref),
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  import_batch_id TEXT NOT NULL REFERENCES import_batches(import_batch_id),
  source_artifact_id TEXT NOT NULL REFERENCES source_artifacts(artifact_id),
  source_sha256 TEXT NOT NULL CHECK (length(source_sha256) = 64 AND source_sha256 = lower(source_sha256)),
  encrypted_observations_json TEXT NOT NULL CHECK (json_valid(encrypted_observations_json)),
  review_state TEXT NOT NULL CHECK (review_state IN ('pending_review', 'partially_reviewed', 'confirmed', 'reviewed_with_rejections')),
  order_count INTEGER NOT NULL CHECK (order_count >= 0),
  item_count INTEGER NOT NULL CHECK (item_count >= 0),
  unknown_fact_count INTEGER NOT NULL CHECK (unknown_fact_count >= 0),
  stale_fact_count INTEGER NOT NULL CHECK (stale_fact_count >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  FOREIGN KEY (household_id, review_ref, owner_id) REFERENCES entity_registry(household_id, entity_ref, owner_id),
  UNIQUE (household_id, owner_id, source_sha256)
);
CREATE INDEX purchase_review_recent ON purchase_import_reviews(household_id, owner_id, updated_at DESC);

CREATE TABLE purchase_orders (
  order_ref TEXT PRIMARY KEY REFERENCES entity_registry(entity_ref),
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  review_ref TEXT NOT NULL REFERENCES purchase_import_reviews(review_ref),
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  encrypted_observation_json TEXT NOT NULL CHECK (json_valid(encrypted_observation_json)),
  review_state TEXT NOT NULL CHECK (review_state IN ('pending_review', 'confirmed', 'rejected')),
  reviewed_at TEXT,
  reviewed_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  FOREIGN KEY (household_id, order_ref, owner_id) REFERENCES entity_registry(household_id, entity_ref, owner_id),
  UNIQUE (review_ref, ordinal)
);
CREATE INDEX purchase_orders_review ON purchase_orders(review_ref, ordinal);

CREATE TABLE purchase_order_items (
  item_ref TEXT PRIMARY KEY REFERENCES entity_registry(entity_ref),
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  review_ref TEXT NOT NULL REFERENCES purchase_import_reviews(review_ref),
  order_ref TEXT NOT NULL REFERENCES purchase_orders(order_ref),
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  encrypted_observation_json TEXT NOT NULL CHECK (json_valid(encrypted_observation_json)),
  decision_state TEXT NOT NULL DEFAULT 'undecided' CHECK (decision_state IN ('undecided', 'keep', 'return', 'exchange')),
  decided_at TEXT,
  decided_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  FOREIGN KEY (household_id, item_ref, owner_id) REFERENCES entity_registry(household_id, entity_ref, owner_id),
  UNIQUE (order_ref, ordinal)
);
CREATE INDEX purchase_items_order ON purchase_order_items(order_ref, ordinal);
CREATE INDEX purchase_items_review_decision ON purchase_order_items(review_ref, decision_state);

CREATE TABLE purchase_decision_history (
  decision_ref TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  item_ref TEXT NOT NULL REFERENCES purchase_order_items(item_ref),
  decision_version INTEGER NOT NULL CHECK (decision_version > 0),
  decision_state TEXT NOT NULL CHECK (decision_state IN ('keep', 'return', 'exchange')),
  encrypted_decision_json TEXT NOT NULL CHECK (json_valid(encrypted_decision_json)),
  source_evidence_ref TEXT,
  decided_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  UNIQUE (item_ref, decision_version)
);
CREATE INDEX purchase_decisions_item ON purchase_decision_history(item_ref, decision_version);

CREATE TABLE purchase_return_intents (
  intent_ref TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  item_ref TEXT NOT NULL REFERENCES purchase_order_items(item_ref),
  decision_ref TEXT NOT NULL REFERENCES purchase_decision_history(decision_ref),
  desired_outcome TEXT NOT NULL CHECK (desired_outcome IN ('refund', 'exchange')),
  state TEXT NOT NULL DEFAULT 'owner_prepared' CHECK (state = 'owner_prepared'),
  external_action_submitted INTEGER NOT NULL DEFAULT 0 CHECK (external_action_submitted = 0),
  merchant_return_ref TEXT CHECK (merchant_return_ref IS NULL),
  created_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id)
);
CREATE INDEX purchase_return_intents_item ON purchase_return_intents(item_ref, created_at);

CREATE TRIGGER purchase_decision_history_no_update BEFORE UPDATE ON purchase_decision_history
BEGIN SELECT RAISE(ABORT, 'purchase decision history is append-only'); END;
CREATE TRIGGER purchase_decision_history_no_delete BEFORE DELETE ON purchase_decision_history
BEGIN SELECT RAISE(ABORT, 'purchase decision history is append-only'); END;
CREATE TRIGGER purchase_return_intents_no_update BEFORE UPDATE ON purchase_return_intents
BEGIN SELECT RAISE(ABORT, 'purchase return intents are append-only'); END;
CREATE TRIGGER purchase_return_intents_no_delete BEFORE DELETE ON purchase_return_intents
BEGIN SELECT RAISE(ABORT, 'purchase return intents are append-only'); END;
