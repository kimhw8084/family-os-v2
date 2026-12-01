-- Persist only a private, indexed lookup fingerprint of an explicit Amazon
-- order reference. The canonical reference remains inside the encrypted order.
ALTER TABLE purchase_orders
  ADD COLUMN source_order_reference_sha256 TEXT
  CHECK (source_order_reference_sha256 IS NULL OR
    (length(source_order_reference_sha256) = 64 AND source_order_reference_sha256 NOT GLOB '*[^a-f0-9]*'));

CREATE INDEX purchase_orders_source_reference
  ON purchase_orders(household_id, owner_id, source_order_reference_sha256)
  WHERE source_order_reference_sha256 IS NOT NULL;

ALTER TABLE gmail_automatic_event_observations
  ADD COLUMN correlation_state TEXT NOT NULL DEFAULT 'not_checked'
  CHECK (correlation_state IN ('not_checked', 'missing_reference', 'unmatched', 'ambiguous', 'matched_unverified'));

ALTER TABLE gmail_automatic_event_observations
  ADD COLUMN matched_order_ref TEXT REFERENCES purchase_orders(order_ref);

CREATE TRIGGER gmail_event_order_match_scope_insert BEFORE INSERT ON gmail_automatic_event_observations
WHEN (NEW.correlation_state = 'matched_unverified' AND NEW.matched_order_ref IS NULL)
  OR (NEW.correlation_state != 'matched_unverified' AND NEW.matched_order_ref IS NOT NULL)
  OR (NEW.matched_order_ref IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM gmail_message_imports gm
    JOIN source_accounts sa ON sa.source_account_id = gm.source_account_id
    JOIN entity_registry se ON se.entity_ref = sa.entity_ref
    JOIN source_artifacts event_artifact ON event_artifact.artifact_id = NEW.source_artifact_id
    JOIN entity_registry event_entity ON event_entity.entity_ref = event_artifact.entity_ref
    JOIN purchase_orders po ON po.order_ref = NEW.matched_order_ref
    JOIN entity_registry order_entity ON order_entity.entity_ref = po.order_ref
    JOIN purchase_import_reviews pr ON pr.review_ref = po.review_ref
    JOIN entity_registry review_entity ON review_entity.entity_ref = pr.review_ref
    JOIN source_artifacts order_artifact ON order_artifact.artifact_id = pr.source_artifact_id
    JOIN entity_registry order_artifact_entity ON order_artifact_entity.entity_ref = order_artifact.entity_ref
    WHERE gm.import_batch_id = NEW.import_batch_id
      AND NEW.state = 'captured_unverified'
      AND gm.source_account_id = order_artifact.source_account_id
      AND order_artifact.import_batch_id = pr.import_batch_id
      AND order_artifact.malware_scan_status = 'clean'
      AND order_artifact.retention_state IN ('active', 'retained')
      AND gm.source_account_id = sa.source_account_id
      AND gm.household_id = NEW.household_id AND gm.owner_id = NEW.owner_id
      AND po.household_id = NEW.household_id AND po.owner_id = NEW.owner_id
      AND po.review_state IN ('pending_review', 'confirmed')
      AND pr.household_id = NEW.household_id AND pr.owner_id = NEW.owner_id
      AND event_artifact.import_batch_id = NEW.import_batch_id
      AND event_artifact.source_account_id = gm.source_account_id
      AND event_artifact.malware_scan_status = 'clean'
      AND event_artifact.retention_state IN ('active', 'retained')
      AND se.household_id = NEW.household_id AND se.owner_id = NEW.owner_id AND se.share_scope = 'private' AND se.deleted_at IS NULL
      AND event_entity.household_id = NEW.household_id AND event_entity.owner_id = NEW.owner_id AND event_entity.share_scope = 'private' AND event_entity.deleted_at IS NULL
      AND order_entity.household_id = NEW.household_id AND order_entity.owner_id = NEW.owner_id AND order_entity.share_scope = 'private' AND order_entity.deleted_at IS NULL
      AND review_entity.household_id = NEW.household_id AND review_entity.owner_id = NEW.owner_id AND review_entity.share_scope = 'private' AND review_entity.deleted_at IS NULL
      AND order_artifact_entity.household_id = NEW.household_id AND order_artifact_entity.owner_id = NEW.owner_id AND order_artifact_entity.share_scope = 'private' AND order_artifact_entity.deleted_at IS NULL
  ))
BEGIN SELECT RAISE(ABORT, 'Gmail event order match must be unique, private, clean and same-source'); END;

CREATE TRIGGER gmail_event_order_match_scope_update BEFORE UPDATE ON gmail_automatic_event_observations
WHEN (NEW.correlation_state = 'matched_unverified' AND NEW.matched_order_ref IS NULL)
  OR (NEW.correlation_state != 'matched_unverified' AND NEW.matched_order_ref IS NOT NULL)
  OR (NEW.matched_order_ref IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM gmail_message_imports gm
    JOIN source_accounts sa ON sa.source_account_id = gm.source_account_id
    JOIN entity_registry se ON se.entity_ref = sa.entity_ref
    JOIN source_artifacts event_artifact ON event_artifact.artifact_id = NEW.source_artifact_id
    JOIN entity_registry event_entity ON event_entity.entity_ref = event_artifact.entity_ref
    JOIN purchase_orders po ON po.order_ref = NEW.matched_order_ref
    JOIN entity_registry order_entity ON order_entity.entity_ref = po.order_ref
    JOIN purchase_import_reviews pr ON pr.review_ref = po.review_ref
    JOIN entity_registry review_entity ON review_entity.entity_ref = pr.review_ref
    JOIN source_artifacts order_artifact ON order_artifact.artifact_id = pr.source_artifact_id
    JOIN entity_registry order_artifact_entity ON order_artifact_entity.entity_ref = order_artifact.entity_ref
    WHERE gm.import_batch_id = NEW.import_batch_id
      AND NEW.state = 'captured_unverified'
      AND gm.source_account_id = order_artifact.source_account_id
      AND order_artifact.import_batch_id = pr.import_batch_id
      AND order_artifact.malware_scan_status = 'clean'
      AND order_artifact.retention_state IN ('active', 'retained')
      AND gm.source_account_id = sa.source_account_id
      AND gm.household_id = NEW.household_id AND gm.owner_id = NEW.owner_id
      AND po.household_id = NEW.household_id AND po.owner_id = NEW.owner_id
      AND po.review_state IN ('pending_review', 'confirmed')
      AND pr.household_id = NEW.household_id AND pr.owner_id = NEW.owner_id
      AND event_artifact.import_batch_id = NEW.import_batch_id
      AND event_artifact.source_account_id = gm.source_account_id
      AND event_artifact.malware_scan_status = 'clean'
      AND event_artifact.retention_state IN ('active', 'retained')
      AND se.household_id = NEW.household_id AND se.owner_id = NEW.owner_id AND se.share_scope = 'private' AND se.deleted_at IS NULL
      AND event_entity.household_id = NEW.household_id AND event_entity.owner_id = NEW.owner_id AND event_entity.share_scope = 'private' AND event_entity.deleted_at IS NULL
      AND order_entity.household_id = NEW.household_id AND order_entity.owner_id = NEW.owner_id AND order_entity.share_scope = 'private' AND order_entity.deleted_at IS NULL
      AND review_entity.household_id = NEW.household_id AND review_entity.owner_id = NEW.owner_id AND review_entity.share_scope = 'private' AND review_entity.deleted_at IS NULL
      AND order_artifact_entity.household_id = NEW.household_id AND order_artifact_entity.owner_id = NEW.owner_id AND order_artifact_entity.share_scope = 'private' AND order_artifact_entity.deleted_at IS NULL
  ))
BEGIN SELECT RAISE(ABORT, 'Gmail event order match must be unique, private, clean and same-source'); END;
