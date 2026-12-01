-- Explicit opt-in for encrypted, malware-scanned Amazon order review creation.
-- Existing connector consents stay manual-only until the owner reconnects and opts in.
ALTER TABLE gmail_disclosure_consents
  ADD COLUMN automatic_purchase_reviews INTEGER NOT NULL DEFAULT 0 CHECK (automatic_purchase_reviews IN (0, 1));

CREATE TABLE gmail_automatic_purchase_reviews (
  import_batch_id TEXT PRIMARY KEY REFERENCES gmail_message_imports(import_batch_id),
  household_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('created_pending_review', 'blocked', 'paused')),
  detail_code TEXT CHECK (detail_code IS NULL OR (length(detail_code) BETWEEN 1 AND 64 AND detail_code NOT GLOB '*[^a-z0-9_]*')),
  review_ref TEXT REFERENCES purchase_import_reviews(review_ref),
  updated_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  CHECK ((state = 'created_pending_review' AND review_ref IS NOT NULL AND detail_code IS NULL) OR
         (state != 'created_pending_review' AND review_ref IS NULL AND detail_code IS NOT NULL))
);
CREATE INDEX gmail_automatic_review_owner_recent
  ON gmail_automatic_purchase_reviews(household_id, owner_id, updated_at DESC);

CREATE TRIGGER gmail_automatic_review_owner_scope BEFORE INSERT ON gmail_automatic_purchase_reviews
WHEN NOT EXISTS (
  SELECT 1 FROM gmail_message_imports m
  JOIN entity_registry e ON e.entity_ref = (SELECT b.entity_ref FROM import_batches b WHERE b.import_batch_id = m.import_batch_id)
  WHERE m.import_batch_id = NEW.import_batch_id AND m.household_id = NEW.household_id AND m.owner_id = NEW.owner_id
    AND e.household_id = NEW.household_id AND e.owner_id = NEW.owner_id AND e.share_scope = 'private' AND e.deleted_at IS NULL
)
BEGIN SELECT RAISE(ABORT, 'Gmail automatic review owner scope mismatch'); END;

CREATE TRIGGER gmail_automatic_review_identity_immutable BEFORE UPDATE ON gmail_automatic_purchase_reviews
WHEN NEW.import_batch_id != OLD.import_batch_id OR NEW.household_id != OLD.household_id OR NEW.owner_id != OLD.owner_id
BEGIN SELECT RAISE(ABORT, 'Gmail automatic review identity is immutable'); END;

CREATE TRIGGER gmail_automatic_review_ref_scope BEFORE INSERT ON gmail_automatic_purchase_reviews
WHEN NEW.review_ref IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM purchase_import_reviews r
  WHERE r.review_ref = NEW.review_ref AND r.household_id = NEW.household_id AND r.owner_id = NEW.owner_id
    AND r.import_batch_id = NEW.import_batch_id
)
BEGIN SELECT RAISE(ABORT, 'Gmail automatic purchase review reference scope mismatch'); END;

CREATE TRIGGER gmail_automatic_review_ref_scope_update BEFORE UPDATE ON gmail_automatic_purchase_reviews
WHEN NEW.review_ref IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM purchase_import_reviews r
  WHERE r.review_ref = NEW.review_ref AND r.household_id = NEW.household_id AND r.owner_id = NEW.owner_id
    AND r.import_batch_id = NEW.import_batch_id
)
BEGIN SELECT RAISE(ABORT, 'Gmail automatic purchase review reference scope mismatch'); END;
