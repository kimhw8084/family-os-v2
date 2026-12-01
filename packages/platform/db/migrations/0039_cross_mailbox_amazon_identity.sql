-- Owner-entered Amazon account labels are the explicit bridge between mailboxes.
-- A normalized label is never inferred from an email address or retailer data.
CREATE VIEW purchase_amazon_source_mappings AS
  SELECT household_id, owner_id, source_account_id, mapping_ref, lower(trim(amazon_account_label)) AS account_key, state, 'google-gmail' AS provider
  FROM gmail_amazon_account_mappings
  UNION ALL
  SELECT household_id, owner_id, source_account_id, mapping_ref, lower(trim(amazon_account_label)) AS account_key, state, 'microsoft-graph-outlook' AS provider
  FROM outlook_amazon_account_mappings;

-- Outlook mapping identity includes the owner-asserted Amazon account label.
DROP TRIGGER outlook_amazon_mapping_identity_immutable;
CREATE TRIGGER outlook_amazon_mapping_identity_immutable BEFORE UPDATE ON outlook_amazon_account_mappings
WHEN NEW.mapping_ref != OLD.mapping_ref OR NEW.connector_id != OLD.connector_id OR NEW.source_account_id != OLD.source_account_id OR
  NEW.household_id != OLD.household_id OR NEW.owner_id != OLD.owner_id OR
  NEW.amazon_account_label != OLD.amazon_account_label OR NEW.created_at != OLD.created_at OR
  OLD.state != 'active' OR NEW.state != 'revoked' OR NEW.revoked_at IS NULL
BEGIN SELECT RAISE(ABORT, 'Outlook Amazon account mapping identity is immutable'); END;

DROP TRIGGER gmail_event_order_requires_mapping_insert;
DROP TRIGGER gmail_event_order_requires_mapping_update;
DROP TRIGGER gmail_event_order_match_scope_insert;
DROP TRIGGER gmail_event_order_match_scope_update;
CREATE TRIGGER gmail_event_order_requires_mapping_insert BEFORE INSERT ON gmail_automatic_event_observations
WHEN (NEW.correlation_state = 'matched_unverified' AND NEW.matched_order_ref IS NULL)
  OR (NEW.correlation_state != 'matched_unverified' AND NEW.matched_order_ref IS NOT NULL)
  OR (NEW.correlation_state = 'matched_unverified' AND NOT EXISTS (
  SELECT 1 FROM gmail_message_imports event_import
  JOIN purchase_amazon_source_mappings event_mapping
    ON event_mapping.source_account_id = event_import.source_account_id
    AND event_mapping.household_id = NEW.household_id AND event_mapping.owner_id = NEW.owner_id
    AND event_mapping.state = 'active'
  JOIN purchase_orders order_row ON order_row.order_ref = NEW.matched_order_ref
  JOIN purchase_import_reviews review ON review.review_ref = order_row.review_ref
  JOIN source_artifacts order_artifact ON order_artifact.artifact_id = review.source_artifact_id
  JOIN purchase_amazon_source_mappings order_mapping
    ON order_mapping.source_account_id = order_artifact.source_account_id
    AND order_mapping.household_id = NEW.household_id AND order_mapping.owner_id = NEW.owner_id
    AND order_mapping.state = 'active' AND order_mapping.account_key = event_mapping.account_key
  JOIN entity_registry order_entity ON order_entity.entity_ref = order_row.order_ref
  JOIN entity_registry review_entity ON review_entity.entity_ref = review.review_ref
  JOIN entity_registry artifact_entity ON artifact_entity.entity_ref = order_artifact.entity_ref
  WHERE event_import.import_batch_id = NEW.import_batch_id
    AND event_import.household_id = NEW.household_id AND event_import.owner_id = NEW.owner_id
    AND order_row.household_id = NEW.household_id AND order_row.owner_id = NEW.owner_id
    AND order_row.review_state IN ('pending_review', 'confirmed')
    AND order_artifact.malware_scan_status = 'clean' AND order_artifact.retention_state IN ('active', 'retained')
    AND order_entity.household_id = NEW.household_id AND order_entity.owner_id = NEW.owner_id
    AND order_entity.share_scope = 'private' AND order_entity.deleted_at IS NULL
    AND review_entity.household_id = NEW.household_id AND review_entity.owner_id = NEW.owner_id
    AND review_entity.share_scope = 'private' AND review_entity.deleted_at IS NULL
    AND artifact_entity.household_id = NEW.household_id AND artifact_entity.owner_id = NEW.owner_id
    AND artifact_entity.share_scope = 'private' AND artifact_entity.deleted_at IS NULL
))
BEGIN SELECT RAISE(ABORT, 'Gmail event order match requires the same owner-mapped Amazon account'); END;

CREATE TRIGGER gmail_event_order_requires_mapping_update BEFORE UPDATE ON gmail_automatic_event_observations
WHEN (NEW.correlation_state = 'matched_unverified' AND NEW.matched_order_ref IS NULL)
  OR (NEW.correlation_state != 'matched_unverified' AND NEW.matched_order_ref IS NOT NULL)
  OR (NEW.correlation_state = 'matched_unverified' AND NOT EXISTS (
  SELECT 1 FROM gmail_message_imports event_import
  JOIN purchase_amazon_source_mappings event_mapping
    ON event_mapping.source_account_id = event_import.source_account_id
    AND event_mapping.household_id = NEW.household_id AND event_mapping.owner_id = NEW.owner_id
    AND event_mapping.state = 'active'
  JOIN purchase_orders order_row ON order_row.order_ref = NEW.matched_order_ref
  JOIN purchase_import_reviews review ON review.review_ref = order_row.review_ref
  JOIN source_artifacts order_artifact ON order_artifact.artifact_id = review.source_artifact_id
  JOIN purchase_amazon_source_mappings order_mapping
    ON order_mapping.source_account_id = order_artifact.source_account_id
    AND order_mapping.household_id = NEW.household_id AND order_mapping.owner_id = NEW.owner_id
    AND order_mapping.state = 'active' AND order_mapping.account_key = event_mapping.account_key
  JOIN entity_registry order_entity ON order_entity.entity_ref = order_row.order_ref
  JOIN entity_registry review_entity ON review_entity.entity_ref = review.review_ref
  JOIN entity_registry artifact_entity ON artifact_entity.entity_ref = order_artifact.entity_ref
  WHERE event_import.import_batch_id = NEW.import_batch_id
    AND event_import.household_id = NEW.household_id AND event_import.owner_id = NEW.owner_id
    AND order_row.household_id = NEW.household_id AND order_row.owner_id = NEW.owner_id
    AND order_row.review_state IN ('pending_review', 'confirmed')
    AND order_artifact.malware_scan_status = 'clean' AND order_artifact.retention_state IN ('active', 'retained')
    AND order_entity.household_id = NEW.household_id AND order_entity.owner_id = NEW.owner_id
    AND order_entity.share_scope = 'private' AND order_entity.deleted_at IS NULL
    AND review_entity.household_id = NEW.household_id AND review_entity.owner_id = NEW.owner_id
    AND review_entity.share_scope = 'private' AND review_entity.deleted_at IS NULL
    AND artifact_entity.household_id = NEW.household_id AND artifact_entity.owner_id = NEW.owner_id
    AND artifact_entity.share_scope = 'private' AND artifact_entity.deleted_at IS NULL
))
BEGIN SELECT RAISE(ABORT, 'Gmail event order match requires the same owner-mapped Amazon account'); END;

DROP TRIGGER outlook_event_order_match_scope_insert;
DROP TRIGGER outlook_event_order_match_scope_update;
CREATE TRIGGER outlook_event_order_match_scope_insert BEFORE INSERT ON outlook_automatic_event_observations
WHEN NEW.matched_order_ref IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM outlook_message_imports event_import
  JOIN purchase_amazon_source_mappings event_mapping
    ON event_mapping.source_account_id = event_import.source_account_id
    AND event_mapping.household_id = NEW.household_id AND event_mapping.owner_id = NEW.owner_id
    AND event_mapping.state = 'active'
  JOIN purchase_orders order_row ON order_row.order_ref = NEW.matched_order_ref
  JOIN purchase_import_reviews review ON review.review_ref = order_row.review_ref
  JOIN source_artifacts order_artifact ON order_artifact.artifact_id = review.source_artifact_id
  JOIN purchase_amazon_source_mappings order_mapping
    ON order_mapping.source_account_id = order_artifact.source_account_id
    AND order_mapping.household_id = NEW.household_id AND order_mapping.owner_id = NEW.owner_id
    AND order_mapping.state = 'active' AND order_mapping.account_key = event_mapping.account_key
  JOIN entity_registry order_entity ON order_entity.entity_ref = order_row.order_ref
  JOIN entity_registry review_entity ON review_entity.entity_ref = review.review_ref
  JOIN entity_registry artifact_entity ON artifact_entity.entity_ref = order_artifact.entity_ref
  WHERE event_import.import_batch_id = NEW.import_batch_id
    AND event_import.household_id = NEW.household_id AND event_import.owner_id = NEW.owner_id
    AND order_row.household_id = NEW.household_id AND order_row.owner_id = NEW.owner_id
    AND order_row.review_state IN ('pending_review', 'confirmed')
    AND order_artifact.malware_scan_status = 'clean' AND order_artifact.retention_state IN ('active', 'retained')
    AND order_entity.household_id = NEW.household_id AND order_entity.owner_id = NEW.owner_id
    AND order_entity.share_scope = 'private' AND order_entity.deleted_at IS NULL
    AND review_entity.household_id = NEW.household_id AND review_entity.owner_id = NEW.owner_id
    AND review_entity.share_scope = 'private' AND review_entity.deleted_at IS NULL
    AND artifact_entity.household_id = NEW.household_id AND artifact_entity.owner_id = NEW.owner_id
    AND artifact_entity.share_scope = 'private' AND artifact_entity.deleted_at IS NULL
)
BEGIN SELECT RAISE(ABORT, 'Outlook event order match requires the same owner-mapped Amazon account'); END;

CREATE TRIGGER outlook_event_order_match_scope_update BEFORE UPDATE ON outlook_automatic_event_observations
WHEN NEW.matched_order_ref IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM outlook_message_imports event_import
  JOIN purchase_amazon_source_mappings event_mapping
    ON event_mapping.source_account_id = event_import.source_account_id
    AND event_mapping.household_id = NEW.household_id AND event_mapping.owner_id = NEW.owner_id
    AND event_mapping.state = 'active'
  JOIN purchase_orders order_row ON order_row.order_ref = NEW.matched_order_ref
  JOIN purchase_import_reviews review ON review.review_ref = order_row.review_ref
  JOIN source_artifacts order_artifact ON order_artifact.artifact_id = review.source_artifact_id
  JOIN purchase_amazon_source_mappings order_mapping
    ON order_mapping.source_account_id = order_artifact.source_account_id
    AND order_mapping.household_id = NEW.household_id AND order_mapping.owner_id = NEW.owner_id
    AND order_mapping.state = 'active' AND order_mapping.account_key = event_mapping.account_key
  JOIN entity_registry order_entity ON order_entity.entity_ref = order_row.order_ref
  JOIN entity_registry review_entity ON review_entity.entity_ref = review.review_ref
  JOIN entity_registry artifact_entity ON artifact_entity.entity_ref = order_artifact.entity_ref
  WHERE event_import.import_batch_id = NEW.import_batch_id
    AND event_import.household_id = NEW.household_id AND event_import.owner_id = NEW.owner_id
    AND order_row.household_id = NEW.household_id AND order_row.owner_id = NEW.owner_id
    AND order_row.review_state IN ('pending_review', 'confirmed')
    AND order_artifact.malware_scan_status = 'clean' AND order_artifact.retention_state IN ('active', 'retained')
    AND order_entity.household_id = NEW.household_id AND order_entity.owner_id = NEW.owner_id
    AND order_entity.share_scope = 'private' AND order_entity.deleted_at IS NULL
    AND review_entity.household_id = NEW.household_id AND review_entity.owner_id = NEW.owner_id
    AND review_entity.share_scope = 'private' AND review_entity.deleted_at IS NULL
    AND artifact_entity.household_id = NEW.household_id AND artifact_entity.owner_id = NEW.owner_id
    AND artifact_entity.share_scope = 'private' AND artifact_entity.deleted_at IS NULL
)
BEGIN SELECT RAISE(ABORT, 'Outlook event order match requires the same owner-mapped Amazon account'); END;

-- Carrier package matches may cross mailbox providers only when both source
-- mappings resolve to the same owner-entered account label. The event and
-- package remain separate, unverified evidence.
DROP TRIGGER gmail_event_return_package_match_scope_insert;
DROP TRIGGER gmail_event_return_package_match_scope_update;
CREATE TRIGGER gmail_event_return_package_match_scope_insert BEFORE INSERT ON gmail_automatic_event_observations
WHEN (NEW.return_package_correlation_state IN ('matched_unverified', 'tracking_mismatch') AND NEW.matched_return_package_ref IS NULL)
  OR (NEW.return_package_correlation_state NOT IN ('matched_unverified', 'tracking_mismatch') AND NEW.matched_return_package_ref IS NOT NULL)
  OR (NEW.matched_return_package_ref IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM gmail_message_imports event_import
    JOIN source_artifacts receipt ON receipt.artifact_id = NEW.source_artifact_id
    JOIN entity_registry receipt_entity ON receipt_entity.entity_ref = receipt.entity_ref
    JOIN purchase_amazon_source_mappings event_mapping
      ON event_mapping.source_account_id = event_import.source_account_id
      AND event_mapping.household_id = NEW.household_id AND event_mapping.owner_id = NEW.owner_id AND event_mapping.state = 'active'
    JOIN purchase_orders order_row ON order_row.order_ref = NEW.matched_order_ref
    JOIN purchase_import_reviews review ON review.review_ref = order_row.review_ref
    JOIN source_artifacts order_artifact ON order_artifact.artifact_id = review.source_artifact_id
    JOIN purchase_amazon_source_mappings order_mapping
      ON order_mapping.source_account_id = order_artifact.source_account_id
      AND order_mapping.household_id = NEW.household_id AND order_mapping.owner_id = NEW.owner_id
      AND order_mapping.state = 'active' AND order_mapping.account_key = event_mapping.account_key
    JOIN purchase_order_items item ON item.order_ref = order_row.order_ref
    JOIN purchase_return_intents intent ON intent.item_ref = item.item_ref
    JOIN purchase_return_cases return_case ON return_case.intent_ref = intent.intent_ref
    JOIN purchase_return_packages package ON package.case_ref = return_case.case_ref
    JOIN entity_registry order_entity ON order_entity.entity_ref = order_row.order_ref
    JOIN entity_registry review_entity ON review_entity.entity_ref = review.review_ref
    JOIN entity_registry artifact_entity ON artifact_entity.entity_ref = order_artifact.entity_ref
    JOIN entity_registry package_entity ON package_entity.entity_ref = package.package_ref
    JOIN entity_registry item_entity ON item_entity.entity_ref = item.item_ref
    WHERE event_import.import_batch_id = NEW.import_batch_id AND event_import.household_id = NEW.household_id
      AND event_import.owner_id = NEW.owner_id AND NEW.state = 'captured_unverified'
      AND NEW.correlation_state = 'matched_unverified'
      AND NEW.return_package_correlation_state IN ('matched_unverified', 'tracking_mismatch')
      AND package.package_ref = NEW.matched_return_package_ref AND package.household_id = NEW.household_id
      AND package.owner_id = NEW.owner_id AND package.state != 'superseded'
      AND return_case.household_id = NEW.household_id AND return_case.owner_id = NEW.owner_id AND return_case.state = 'owner_reported'
      AND intent.household_id = NEW.household_id AND intent.owner_id = NEW.owner_id
      AND order_row.household_id = NEW.household_id AND order_row.owner_id = NEW.owner_id
      AND order_row.review_state IN ('pending_review', 'confirmed')
      AND review.household_id = NEW.household_id AND review.owner_id = NEW.owner_id
      AND order_artifact.malware_scan_status = 'clean' AND order_artifact.retention_state IN ('active', 'retained')
      AND receipt.artifact_id = NEW.source_artifact_id AND receipt.source_account_id = event_import.source_account_id
      AND receipt.malware_scan_status = 'clean' AND receipt.retention_state IN ('active', 'retained')
      AND order_entity.household_id = NEW.household_id AND order_entity.owner_id = NEW.owner_id AND order_entity.share_scope = 'private' AND order_entity.deleted_at IS NULL
      AND review_entity.household_id = NEW.household_id AND review_entity.owner_id = NEW.owner_id AND review_entity.share_scope = 'private' AND review_entity.deleted_at IS NULL
      AND artifact_entity.household_id = NEW.household_id AND artifact_entity.owner_id = NEW.owner_id AND artifact_entity.share_scope = 'private' AND artifact_entity.deleted_at IS NULL
      AND receipt_entity.household_id = NEW.household_id AND receipt_entity.owner_id = NEW.owner_id AND receipt_entity.share_scope = 'private' AND receipt_entity.deleted_at IS NULL
      AND package_entity.household_id = NEW.household_id AND package_entity.owner_id = NEW.owner_id AND package_entity.share_scope = 'private' AND package_entity.deleted_at IS NULL
      AND item_entity.household_id = NEW.household_id AND item_entity.owner_id = NEW.owner_id AND item_entity.share_scope = 'private' AND item_entity.deleted_at IS NULL
  ))
BEGIN SELECT RAISE(ABORT, 'Gmail return package match requires the same owner-mapped Amazon account'); END;

CREATE TRIGGER gmail_event_return_package_match_scope_update BEFORE UPDATE ON gmail_automatic_event_observations
WHEN (NEW.return_package_correlation_state IN ('matched_unverified', 'tracking_mismatch') AND NEW.matched_return_package_ref IS NULL)
  OR (NEW.return_package_correlation_state NOT IN ('matched_unverified', 'tracking_mismatch') AND NEW.matched_return_package_ref IS NOT NULL)
  OR (NEW.matched_return_package_ref IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM gmail_message_imports event_import
    JOIN source_artifacts receipt ON receipt.artifact_id = NEW.source_artifact_id
    JOIN entity_registry receipt_entity ON receipt_entity.entity_ref = receipt.entity_ref
    JOIN purchase_amazon_source_mappings event_mapping
      ON event_mapping.source_account_id = event_import.source_account_id
      AND event_mapping.household_id = NEW.household_id AND event_mapping.owner_id = NEW.owner_id AND event_mapping.state = 'active'
    JOIN purchase_orders order_row ON order_row.order_ref = NEW.matched_order_ref
    JOIN purchase_import_reviews review ON review.review_ref = order_row.review_ref
    JOIN source_artifacts order_artifact ON order_artifact.artifact_id = review.source_artifact_id
    JOIN purchase_amazon_source_mappings order_mapping
      ON order_mapping.source_account_id = order_artifact.source_account_id
      AND order_mapping.household_id = NEW.household_id AND order_mapping.owner_id = NEW.owner_id
      AND order_mapping.state = 'active' AND order_mapping.account_key = event_mapping.account_key
    JOIN purchase_order_items item ON item.order_ref = order_row.order_ref
    JOIN purchase_return_intents intent ON intent.item_ref = item.item_ref
    JOIN purchase_return_cases return_case ON return_case.intent_ref = intent.intent_ref
    JOIN purchase_return_packages package ON package.case_ref = return_case.case_ref
    JOIN entity_registry order_entity ON order_entity.entity_ref = order_row.order_ref
    JOIN entity_registry review_entity ON review_entity.entity_ref = review.review_ref
    JOIN entity_registry artifact_entity ON artifact_entity.entity_ref = order_artifact.entity_ref
    JOIN entity_registry package_entity ON package_entity.entity_ref = package.package_ref
    JOIN entity_registry item_entity ON item_entity.entity_ref = item.item_ref
    WHERE event_import.import_batch_id = NEW.import_batch_id AND event_import.household_id = NEW.household_id
      AND event_import.owner_id = NEW.owner_id AND NEW.state = 'captured_unverified'
      AND NEW.correlation_state = 'matched_unverified'
      AND NEW.return_package_correlation_state IN ('matched_unverified', 'tracking_mismatch')
      AND package.package_ref = NEW.matched_return_package_ref AND package.household_id = NEW.household_id
      AND package.owner_id = NEW.owner_id AND package.state != 'superseded'
      AND return_case.household_id = NEW.household_id AND return_case.owner_id = NEW.owner_id AND return_case.state = 'owner_reported'
      AND intent.household_id = NEW.household_id AND intent.owner_id = NEW.owner_id
      AND order_row.household_id = NEW.household_id AND order_row.owner_id = NEW.owner_id
      AND order_row.review_state IN ('pending_review', 'confirmed')
      AND review.household_id = NEW.household_id AND review.owner_id = NEW.owner_id
      AND order_artifact.malware_scan_status = 'clean' AND order_artifact.retention_state IN ('active', 'retained')
      AND receipt.artifact_id = NEW.source_artifact_id AND receipt.source_account_id = event_import.source_account_id
      AND receipt.malware_scan_status = 'clean' AND receipt.retention_state IN ('active', 'retained')
      AND order_entity.household_id = NEW.household_id AND order_entity.owner_id = NEW.owner_id AND order_entity.share_scope = 'private' AND order_entity.deleted_at IS NULL
      AND review_entity.household_id = NEW.household_id AND review_entity.owner_id = NEW.owner_id AND review_entity.share_scope = 'private' AND review_entity.deleted_at IS NULL
      AND artifact_entity.household_id = NEW.household_id AND artifact_entity.owner_id = NEW.owner_id AND artifact_entity.share_scope = 'private' AND artifact_entity.deleted_at IS NULL
      AND receipt_entity.household_id = NEW.household_id AND receipt_entity.owner_id = NEW.owner_id AND receipt_entity.share_scope = 'private' AND receipt_entity.deleted_at IS NULL
      AND package_entity.household_id = NEW.household_id AND package_entity.owner_id = NEW.owner_id AND package_entity.share_scope = 'private' AND package_entity.deleted_at IS NULL
      AND item_entity.household_id = NEW.household_id AND item_entity.owner_id = NEW.owner_id AND item_entity.share_scope = 'private' AND item_entity.deleted_at IS NULL
  ))
BEGIN SELECT RAISE(ABORT, 'Gmail return package match requires the same owner-mapped Amazon account'); END;

DROP TRIGGER outlook_event_package_match_scope_insert;
DROP TRIGGER outlook_event_package_match_scope_update;
CREATE TRIGGER outlook_event_package_match_scope_insert BEFORE INSERT ON outlook_automatic_event_observations
WHEN NEW.matched_return_package_ref IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM outlook_message_imports event_import
  JOIN source_artifacts receipt ON receipt.artifact_id = NEW.source_artifact_id
  JOIN entity_registry receipt_entity ON receipt_entity.entity_ref = receipt.entity_ref
  JOIN purchase_amazon_source_mappings event_mapping
    ON event_mapping.source_account_id = event_import.source_account_id
    AND event_mapping.household_id = NEW.household_id AND event_mapping.owner_id = NEW.owner_id AND event_mapping.state = 'active'
  JOIN purchase_orders order_row ON order_row.order_ref = NEW.matched_order_ref
  JOIN purchase_import_reviews review ON review.review_ref = order_row.review_ref
  JOIN source_artifacts order_artifact ON order_artifact.artifact_id = review.source_artifact_id
  JOIN purchase_amazon_source_mappings order_mapping
    ON order_mapping.source_account_id = order_artifact.source_account_id
    AND order_mapping.household_id = NEW.household_id AND order_mapping.owner_id = NEW.owner_id
    AND order_mapping.state = 'active' AND order_mapping.account_key = event_mapping.account_key
  JOIN purchase_order_items item ON item.order_ref = order_row.order_ref
  JOIN purchase_return_intents intent ON intent.item_ref = item.item_ref
  JOIN purchase_return_cases return_case ON return_case.intent_ref = intent.intent_ref
  JOIN purchase_return_packages package ON package.case_ref = return_case.case_ref
  JOIN entity_registry order_entity ON order_entity.entity_ref = order_row.order_ref
  JOIN entity_registry review_entity ON review_entity.entity_ref = review.review_ref
  JOIN entity_registry artifact_entity ON artifact_entity.entity_ref = order_artifact.entity_ref
  JOIN entity_registry package_entity ON package_entity.entity_ref = package.package_ref
  JOIN entity_registry item_entity ON item_entity.entity_ref = item.item_ref
  WHERE event_import.import_batch_id = NEW.import_batch_id AND event_import.household_id = NEW.household_id
    AND event_import.owner_id = NEW.owner_id AND NEW.state = 'captured_unverified'
    AND NEW.correlation_state = 'matched_unverified'
    AND package.package_ref = NEW.matched_return_package_ref AND package.household_id = NEW.household_id
    AND package.owner_id = NEW.owner_id AND package.state != 'superseded'
    AND return_case.household_id = NEW.household_id AND return_case.owner_id = NEW.owner_id AND return_case.state = 'owner_reported'
    AND intent.household_id = NEW.household_id AND intent.owner_id = NEW.owner_id
    AND order_row.household_id = NEW.household_id AND order_row.owner_id = NEW.owner_id
    AND order_row.review_state IN ('pending_review', 'confirmed')
    AND review.household_id = NEW.household_id AND review.owner_id = NEW.owner_id
    AND order_artifact.malware_scan_status = 'clean' AND order_artifact.retention_state IN ('active', 'retained')
    AND receipt.artifact_id = NEW.source_artifact_id AND receipt.source_account_id = event_import.source_account_id
    AND receipt.malware_scan_status = 'clean' AND receipt.retention_state IN ('active', 'retained')
    AND order_entity.household_id = NEW.household_id AND order_entity.owner_id = NEW.owner_id AND order_entity.share_scope = 'private' AND order_entity.deleted_at IS NULL
    AND review_entity.household_id = NEW.household_id AND review_entity.owner_id = NEW.owner_id AND review_entity.share_scope = 'private' AND review_entity.deleted_at IS NULL
    AND artifact_entity.household_id = NEW.household_id AND artifact_entity.owner_id = NEW.owner_id AND artifact_entity.share_scope = 'private' AND artifact_entity.deleted_at IS NULL
    AND receipt_entity.household_id = NEW.household_id AND receipt_entity.owner_id = NEW.owner_id AND receipt_entity.share_scope = 'private' AND receipt_entity.deleted_at IS NULL
    AND package_entity.household_id = NEW.household_id AND package_entity.owner_id = NEW.owner_id AND package_entity.share_scope = 'private' AND package_entity.deleted_at IS NULL
    AND item_entity.household_id = NEW.household_id AND item_entity.owner_id = NEW.owner_id AND item_entity.share_scope = 'private' AND item_entity.deleted_at IS NULL
)
BEGIN SELECT RAISE(ABORT, 'Outlook return package match requires the same owner-mapped Amazon account'); END;

CREATE TRIGGER outlook_event_package_match_scope_update BEFORE UPDATE ON outlook_automatic_event_observations
WHEN NEW.matched_return_package_ref IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM outlook_message_imports event_import
  JOIN source_artifacts receipt ON receipt.artifact_id = NEW.source_artifact_id
  JOIN entity_registry receipt_entity ON receipt_entity.entity_ref = receipt.entity_ref
  JOIN purchase_amazon_source_mappings event_mapping
    ON event_mapping.source_account_id = event_import.source_account_id
    AND event_mapping.household_id = NEW.household_id AND event_mapping.owner_id = NEW.owner_id AND event_mapping.state = 'active'
  JOIN purchase_orders order_row ON order_row.order_ref = NEW.matched_order_ref
  JOIN purchase_import_reviews review ON review.review_ref = order_row.review_ref
  JOIN source_artifacts order_artifact ON order_artifact.artifact_id = review.source_artifact_id
  JOIN purchase_amazon_source_mappings order_mapping
    ON order_mapping.source_account_id = order_artifact.source_account_id
    AND order_mapping.household_id = NEW.household_id AND order_mapping.owner_id = NEW.owner_id
    AND order_mapping.state = 'active' AND order_mapping.account_key = event_mapping.account_key
  JOIN purchase_order_items item ON item.order_ref = order_row.order_ref
  JOIN purchase_return_intents intent ON intent.item_ref = item.item_ref
  JOIN purchase_return_cases return_case ON return_case.intent_ref = intent.intent_ref
  JOIN purchase_return_packages package ON package.case_ref = return_case.case_ref
  JOIN entity_registry order_entity ON order_entity.entity_ref = order_row.order_ref
  JOIN entity_registry review_entity ON review_entity.entity_ref = review.review_ref
  JOIN entity_registry artifact_entity ON artifact_entity.entity_ref = order_artifact.entity_ref
  JOIN entity_registry package_entity ON package_entity.entity_ref = package.package_ref
  JOIN entity_registry item_entity ON item_entity.entity_ref = item.item_ref
  WHERE event_import.import_batch_id = NEW.import_batch_id AND event_import.household_id = NEW.household_id
    AND event_import.owner_id = NEW.owner_id AND NEW.state = 'captured_unverified'
    AND NEW.correlation_state = 'matched_unverified'
    AND package.package_ref = NEW.matched_return_package_ref AND package.household_id = NEW.household_id
    AND package.owner_id = NEW.owner_id AND package.state != 'superseded'
    AND return_case.household_id = NEW.household_id AND return_case.owner_id = NEW.owner_id AND return_case.state = 'owner_reported'
    AND intent.household_id = NEW.household_id AND intent.owner_id = NEW.owner_id
    AND order_row.household_id = NEW.household_id AND order_row.owner_id = NEW.owner_id
    AND order_row.review_state IN ('pending_review', 'confirmed')
    AND review.household_id = NEW.household_id AND review.owner_id = NEW.owner_id
    AND order_artifact.malware_scan_status = 'clean' AND order_artifact.retention_state IN ('active', 'retained')
    AND receipt.artifact_id = NEW.source_artifact_id AND receipt.source_account_id = event_import.source_account_id
    AND receipt.malware_scan_status = 'clean' AND receipt.retention_state IN ('active', 'retained')
    AND order_entity.household_id = NEW.household_id AND order_entity.owner_id = NEW.owner_id AND order_entity.share_scope = 'private' AND order_entity.deleted_at IS NULL
    AND review_entity.household_id = NEW.household_id AND review_entity.owner_id = NEW.owner_id AND review_entity.share_scope = 'private' AND review_entity.deleted_at IS NULL
    AND artifact_entity.household_id = NEW.household_id AND artifact_entity.owner_id = NEW.owner_id AND artifact_entity.share_scope = 'private' AND artifact_entity.deleted_at IS NULL
    AND receipt_entity.household_id = NEW.household_id AND receipt_entity.owner_id = NEW.owner_id AND receipt_entity.share_scope = 'private' AND receipt_entity.deleted_at IS NULL
    AND package_entity.household_id = NEW.household_id AND package_entity.owner_id = NEW.owner_id AND package_entity.share_scope = 'private' AND package_entity.deleted_at IS NULL
    AND item_entity.household_id = NEW.household_id AND item_entity.owner_id = NEW.owner_id AND item_entity.share_scope = 'private' AND item_entity.deleted_at IS NULL
)
BEGIN SELECT RAISE(ABORT, 'Outlook return package match requires the same owner-mapped Amazon account'); END;

-- Revoking either side of a cross-mailbox match detaches the relation.
DROP TRIGGER gmail_amazon_mapping_revoke_detaches_links;
CREATE TRIGGER gmail_amazon_mapping_revoke_detaches_links AFTER UPDATE OF state ON gmail_amazon_account_mappings
WHEN OLD.state = 'active' AND NEW.state = 'revoked'
BEGIN
  UPDATE actions SET state = 'dismissed', updated_at = NEW.revoked_at
  WHERE kind = 'purchases.gmail_receipt_review' AND subject_ref IN (
    SELECT e.matched_return_package_ref FROM gmail_automatic_event_observations e
    JOIN gmail_message_imports m ON m.import_batch_id = e.import_batch_id
    WHERE e.household_id = NEW.household_id AND e.owner_id = NEW.owner_id
      AND e.return_package_correlation_state IN ('tracking_mismatch', 'matched_unverified')
      AND e.matched_return_package_ref IS NOT NULL
      AND (m.source_account_id = NEW.source_account_id OR e.matched_order_ref IN (
        SELECT o.order_ref FROM purchase_orders o JOIN purchase_import_reviews r ON r.review_ref = o.review_ref
        JOIN source_artifacts a ON a.artifact_id = r.source_artifact_id WHERE a.source_account_id = NEW.source_account_id))
  ) AND state IN ('proposed', 'open', 'acknowledged', 'deferred', 'ready_for_owner', 'blocked');
  UPDATE actions SET state = 'dismissed', updated_at = NEW.revoked_at
  WHERE kind = 'purchases.outlook_receipt_review' AND source_ref IN (
    SELECT e.source_artifact_id FROM outlook_automatic_event_observations e
    JOIN outlook_message_imports m ON m.import_batch_id = e.import_batch_id
    WHERE e.household_id = NEW.household_id AND e.owner_id = NEW.owner_id
      AND (m.source_account_id = NEW.source_account_id OR e.matched_order_ref IN (
        SELECT o.order_ref FROM purchase_orders o JOIN purchase_import_reviews r ON r.review_ref = o.review_ref
        JOIN source_artifacts a ON a.artifact_id = r.source_artifact_id WHERE a.source_account_id = NEW.source_account_id))
  ) AND state IN ('proposed', 'open', 'acknowledged', 'deferred', 'ready_for_owner', 'blocked');
  UPDATE gmail_automatic_event_observations SET correlation_state = 'unmatched', matched_order_ref = NULL,
    return_package_correlation_state = CASE WHEN return_package_correlation_state IN ('matched_unverified', 'tracking_mismatch') THEN 'missing_order' ELSE return_package_correlation_state END,
    matched_return_package_ref = NULL, updated_at = NEW.revoked_at
  WHERE household_id = NEW.household_id AND owner_id = NEW.owner_id AND state = 'captured_unverified'
    AND (import_batch_id IN (SELECT import_batch_id FROM gmail_message_imports WHERE source_account_id = NEW.source_account_id)
      OR matched_order_ref IN (SELECT o.order_ref FROM purchase_orders o
        JOIN purchase_import_reviews r ON r.review_ref = o.review_ref
        JOIN source_artifacts a ON a.artifact_id = r.source_artifact_id WHERE a.source_account_id = NEW.source_account_id));
  UPDATE outlook_automatic_event_observations SET correlation_state = 'unmatched', matched_order_ref = NULL,
    return_package_correlation_state = CASE WHEN candidate_kind = 'carrier_return_receipt_candidate' THEN 'missing_order' ELSE 'not_checked' END,
    matched_return_package_ref = NULL, updated_at = NEW.revoked_at
  WHERE household_id = NEW.household_id AND owner_id = NEW.owner_id AND state = 'captured_unverified'
    AND matched_order_ref IN (SELECT o.order_ref FROM purchase_orders o
      JOIN purchase_import_reviews r ON r.review_ref = o.review_ref
      JOIN source_artifacts a ON a.artifact_id = r.source_artifact_id WHERE a.source_account_id = NEW.source_account_id);
END;

DROP TRIGGER outlook_mapping_revoke_detaches_matches;
CREATE TRIGGER outlook_mapping_revoke_detaches_matches AFTER UPDATE OF state ON outlook_amazon_account_mappings
WHEN OLD.state = 'active' AND NEW.state = 'revoked'
BEGIN
  UPDATE actions SET state = 'dismissed', updated_at = NEW.revoked_at
  WHERE kind = 'purchases.outlook_receipt_review' AND source_ref IN (
    SELECT e.source_artifact_id FROM outlook_automatic_event_observations e
    JOIN outlook_message_imports m ON m.import_batch_id = e.import_batch_id
    WHERE e.household_id = NEW.household_id AND e.owner_id = NEW.owner_id
      AND (m.source_account_id = NEW.source_account_id OR e.matched_order_ref IN (
        SELECT o.order_ref FROM purchase_orders o JOIN purchase_import_reviews r ON r.review_ref = o.review_ref
        JOIN source_artifacts a ON a.artifact_id = r.source_artifact_id WHERE a.source_account_id = NEW.source_account_id))
  ) AND state IN ('proposed', 'open', 'acknowledged', 'deferred', 'ready_for_owner', 'blocked');
  UPDATE actions SET state = 'dismissed', updated_at = NEW.revoked_at
  WHERE kind = 'purchases.gmail_receipt_review' AND subject_ref IN (
    SELECT e.matched_return_package_ref FROM gmail_automatic_event_observations e
    WHERE e.household_id = NEW.household_id AND e.owner_id = NEW.owner_id
      AND e.return_package_correlation_state IN ('tracking_mismatch', 'matched_unverified')
      AND e.matched_return_package_ref IS NOT NULL
      AND e.matched_order_ref IN (SELECT o.order_ref FROM purchase_orders o
        JOIN purchase_import_reviews r ON r.review_ref = o.review_ref
        JOIN source_artifacts a ON a.artifact_id = r.source_artifact_id WHERE a.source_account_id = NEW.source_account_id)
  ) AND state IN ('proposed', 'open', 'acknowledged', 'deferred', 'ready_for_owner', 'blocked');
  UPDATE outlook_automatic_event_observations SET correlation_state = 'unmatched', matched_order_ref = NULL,
    return_package_correlation_state = CASE WHEN candidate_kind = 'carrier_return_receipt_candidate' THEN 'missing_order' ELSE 'not_checked' END,
    matched_return_package_ref = NULL, updated_at = NEW.revoked_at
  WHERE household_id = NEW.household_id AND owner_id = NEW.owner_id AND state = 'captured_unverified'
    AND (import_batch_id IN (SELECT import_batch_id FROM outlook_message_imports WHERE source_account_id = NEW.source_account_id)
      OR matched_order_ref IN (SELECT o.order_ref FROM purchase_orders o
        JOIN purchase_import_reviews r ON r.review_ref = o.review_ref
        JOIN source_artifacts a ON a.artifact_id = r.source_artifact_id WHERE a.source_account_id = NEW.source_account_id));
  UPDATE gmail_automatic_event_observations SET correlation_state = 'unmatched', matched_order_ref = NULL,
    return_package_correlation_state = CASE WHEN return_package_correlation_state IN ('matched_unverified', 'tracking_mismatch') THEN 'missing_order' ELSE return_package_correlation_state END,
    matched_return_package_ref = NULL, updated_at = NEW.revoked_at
  WHERE household_id = NEW.household_id AND owner_id = NEW.owner_id AND state = 'captured_unverified'
    AND matched_order_ref IN (SELECT o.order_ref FROM purchase_orders o
      JOIN purchase_import_reviews r ON r.review_ref = o.review_ref
      JOIN source_artifacts a ON a.artifact_id = r.source_artifact_id WHERE a.source_account_id = NEW.source_account_id);
END;
