-- Worker-prepared purchase-to-card matches remain recommendations until the owner confirms a link.
CREATE TABLE purchase_payment_recommendations (
  order_ref TEXT PRIMARY KEY REFERENCES purchase_orders(order_ref),
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  order_version INTEGER NOT NULL CHECK (order_version > 0),
  status TEXT NOT NULL CHECK (status IN ('unique_exact_match', 'ambiguous', 'none', 'unavailable')),
  input_fingerprint_sha256 TEXT NOT NULL CHECK (length(input_fingerprint_sha256) = 64 AND input_fingerprint_sha256 = lower(input_fingerprint_sha256)),
  encrypted_recommendation_json TEXT NOT NULL CHECK (json_valid(encrypted_recommendation_json)),
  evaluated_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  FOREIGN KEY (household_id, order_ref, owner_id) REFERENCES entity_registry(household_id, entity_ref, owner_id)
);

CREATE INDEX purchase_payment_recommendations_owner_status
  ON purchase_payment_recommendations(household_id, owner_id, status, evaluated_at);
