-- Distinguish a narrowly qualified automatic mail observation from an
-- owner-confirmed purchase. This never promotes an order to confirmed.
ALTER TABLE purchase_orders
  ADD COLUMN automatic_source_kind TEXT
    CHECK (automatic_source_kind IS NULL OR automatic_source_kind IN (
      'gmail_amazon_order_confirmation_v1',
      'outlook_microsoft_graph_order_confirmation_v1'
    ));

ALTER TABLE purchase_orders
  ADD COLUMN automatic_source_observed_at TEXT;

ALTER TABLE gmail_automatic_purchase_reviews
  ADD COLUMN automatically_observed_order_count INTEGER NOT NULL DEFAULT 0
    CHECK (automatically_observed_order_count BETWEEN 0 AND 10000);

CREATE TRIGGER purchase_order_automatic_observation_insert_guard
BEFORE INSERT ON purchase_orders
WHEN NEW.automatic_source_kind IS NOT NULL AND (
  NEW.automatic_source_observed_at IS NULL OR
  NEW.review_state != 'pending_review' OR
  NEW.reviewed_at IS NOT NULL OR
  NEW.reviewed_by_user_id IS NOT NULL OR
  NOT EXISTS (
    SELECT 1 FROM purchase_import_reviews r
    JOIN source_artifacts a ON a.artifact_id = r.source_artifact_id
    JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
    WHERE r.review_ref = NEW.review_ref
      AND r.household_id = NEW.household_id AND r.owner_id = NEW.owner_id
      AND a.malware_scan_status = 'clean'
      AND a.retention_state IN ('active', 'retained')
      AND ae.household_id = NEW.household_id AND ae.owner_id = NEW.owner_id
      AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
  )
)
BEGIN SELECT RAISE(ABORT, 'automatic purchase observations require clean private source evidence and remain unconfirmed'); END;

CREATE TRIGGER purchase_order_automatic_observation_immutable
BEFORE UPDATE OF automatic_source_kind, automatic_source_observed_at ON purchase_orders
WHEN NEW.automatic_source_kind IS NOT OLD.automatic_source_kind
  OR NEW.automatic_source_observed_at IS NOT OLD.automatic_source_observed_at
BEGIN SELECT RAISE(ABORT, 'automatic purchase observation provenance is immutable'); END;
