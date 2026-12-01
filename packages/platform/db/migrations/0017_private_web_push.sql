-- Optional owner-consented Web Push subscriptions. Endpoints and keys are
-- encrypted; the keyed context and non-reversible digest scope them per owner.
CREATE TABLE push_subscriptions (
  subscription_id TEXT PRIMARY KEY,
  entity_ref TEXT NOT NULL UNIQUE REFERENCES entity_registry(entity_ref),
  household_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  endpoint_hash TEXT NOT NULL,
  encrypted_subscription_json TEXT NOT NULL CHECK (json_valid(encrypted_subscription_json)),
  state TEXT NOT NULL CHECK (state IN ('active', 'revoked', 'invalid')),
  consent_version TEXT NOT NULL,
  consented_at TEXT NOT NULL,
  revoked_at TEXT,
  last_delivery_at TEXT,
  last_failure_code TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  FOREIGN KEY (household_id, entity_ref, owner_id) REFERENCES entity_registry(household_id, entity_ref, owner_id),
  UNIQUE (household_id, subscription_id, owner_id)
);
CREATE UNIQUE INDEX push_subscription_active_endpoint ON push_subscriptions(household_id, owner_id, endpoint_hash) WHERE state = 'active';
CREATE INDEX push_subscription_owner_state ON push_subscriptions(household_id, owner_id, state, updated_at DESC);

ALTER TABLE notification_attempts ADD COLUMN push_subscription_id TEXT REFERENCES push_subscriptions(subscription_id);
ALTER TABLE notification_attempts ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0);
ALTER TABLE notification_attempts ADD COLUMN attempt_lease_until TEXT;
DROP INDEX notification_dedupe;
CREATE UNIQUE INDEX notification_dedupe ON notification_attempts(
  recipient_user_id, obligation_ref, rule_id, deadline_version, channel, COALESCE(push_subscription_id, '')
);
