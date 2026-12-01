-- Preserve the carrier receipt as a separate, unverified relation to a
-- same-source return package. It never asserts carrier acceptance.
ALTER TABLE gmail_automatic_event_observations
  ADD COLUMN return_package_correlation_state TEXT NOT NULL DEFAULT 'not_checked'
  CHECK (return_package_correlation_state IN (
    'not_checked', 'missing_order', 'no_package', 'tracking_unknown',
    'tracking_mismatch', 'ambiguous', 'matched_unverified'
  ));

ALTER TABLE gmail_automatic_event_observations
  ADD COLUMN matched_return_package_ref TEXT REFERENCES purchase_return_packages(package_ref);

CREATE TRIGGER gmail_event_return_package_match_scope_insert BEFORE INSERT ON gmail_automatic_event_observations
WHEN (NEW.return_package_correlation_state IN ('matched_unverified', 'tracking_mismatch') AND NEW.matched_return_package_ref IS NULL)
  OR (NEW.return_package_correlation_state NOT IN ('matched_unverified', 'tracking_mismatch') AND NEW.matched_return_package_ref IS NOT NULL)
  OR (NEW.matched_return_package_ref IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM gmail_message_imports gm
    JOIN source_artifacts receipt ON receipt.artifact_id = NEW.source_artifact_id
    JOIN entity_registry receipt_entity ON receipt_entity.entity_ref = receipt.entity_ref
    JOIN gmail_amazon_account_mappings mapping ON mapping.source_account_id = gm.source_account_id
    JOIN purchase_orders po ON po.order_ref = NEW.matched_order_ref
    JOIN purchase_import_reviews review ON review.review_ref = po.review_ref
    JOIN source_artifacts order_artifact ON order_artifact.artifact_id = review.source_artifact_id
    JOIN purchase_order_items item ON item.order_ref = po.order_ref
    JOIN purchase_return_intents intent ON intent.item_ref = item.item_ref
    JOIN purchase_return_cases return_case ON return_case.intent_ref = intent.intent_ref
    JOIN purchase_return_packages package ON package.case_ref = return_case.case_ref
    JOIN entity_registry package_entity ON package_entity.entity_ref = package.package_ref
    JOIN entity_registry item_entity ON item_entity.entity_ref = item.item_ref
    WHERE gm.import_batch_id = NEW.import_batch_id AND gm.household_id = NEW.household_id AND gm.owner_id = NEW.owner_id
      AND NEW.state = 'captured_unverified' AND NEW.correlation_state = 'matched_unverified'
      AND NEW.return_package_correlation_state IN ('matched_unverified', 'tracking_mismatch')
      AND package.package_ref = NEW.matched_return_package_ref
      AND package.household_id = NEW.household_id AND package.owner_id = NEW.owner_id
      AND intent.household_id = NEW.household_id AND intent.owner_id = NEW.owner_id
      AND po.order_ref = NEW.matched_order_ref AND po.household_id = NEW.household_id AND po.owner_id = NEW.owner_id
      AND po.review_state IN ('pending_review', 'confirmed')
      AND review.household_id = NEW.household_id AND review.owner_id = NEW.owner_id
      AND order_artifact.source_account_id = gm.source_account_id AND order_artifact.malware_scan_status = 'clean'
      AND order_artifact.retention_state IN ('active', 'retained')
      AND receipt.import_batch_id = NEW.import_batch_id AND receipt.source_account_id = gm.source_account_id
      AND receipt.malware_scan_status = 'clean' AND receipt.retention_state IN ('active', 'retained')
      AND receipt_entity.household_id = NEW.household_id AND receipt_entity.owner_id = NEW.owner_id
      AND receipt_entity.share_scope = 'private' AND receipt_entity.deleted_at IS NULL
      AND package_entity.household_id = NEW.household_id AND package_entity.owner_id = NEW.owner_id
      AND package_entity.share_scope = 'private' AND package_entity.deleted_at IS NULL
      AND item_entity.household_id = NEW.household_id AND item_entity.owner_id = NEW.owner_id
      AND item_entity.share_scope = 'private' AND item_entity.deleted_at IS NULL
      AND mapping.household_id = NEW.household_id AND mapping.owner_id = NEW.owner_id AND mapping.state = 'active'
      AND mapping.connector_id = (SELECT connector_id FROM gmail_connector_credentials WHERE source_account_id = gm.source_account_id)
      AND EXISTS (SELECT 1 FROM consents c JOIN source_connectors sc ON sc.entity_ref = c.resource_ref
        WHERE c.household_id = NEW.household_id AND c.user_id = NEW.owner_id AND c.consent_type = 'source_connector'
          AND c.revoked_at IS NULL AND sc.connector_id = mapping.connector_id AND sc.status NOT IN ('revoked', 'blocked'))
      AND EXISTS (SELECT 1 FROM gmail_disclosure_consents d
        WHERE d.connector_id = mapping.connector_id AND d.household_id = NEW.household_id AND d.owner_id = NEW.owner_id
          AND d.disclosure_version = 'gmail-readonly-data-use-v4' AND d.automatic_event_observations = 1
          AND d.disclosure_consent_id = (SELECT latest.disclosure_consent_id FROM gmail_disclosure_consents latest
            WHERE latest.connector_id = d.connector_id AND latest.household_id = d.household_id AND latest.owner_id = d.owner_id
            ORDER BY latest.accepted_at DESC, latest.disclosure_consent_id DESC LIMIT 1))
  ))
BEGIN SELECT RAISE(ABORT, 'Gmail return package match must be private, clean, mapped and same-source'); END;

CREATE TRIGGER gmail_event_return_package_match_scope_update BEFORE UPDATE ON gmail_automatic_event_observations
WHEN (NEW.return_package_correlation_state IN ('matched_unverified', 'tracking_mismatch') AND NEW.matched_return_package_ref IS NULL)
  OR (NEW.return_package_correlation_state NOT IN ('matched_unverified', 'tracking_mismatch') AND NEW.matched_return_package_ref IS NOT NULL)
  OR (NEW.matched_return_package_ref IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM gmail_message_imports gm
    JOIN source_artifacts receipt ON receipt.artifact_id = NEW.source_artifact_id
    JOIN entity_registry receipt_entity ON receipt_entity.entity_ref = receipt.entity_ref
    JOIN gmail_amazon_account_mappings mapping ON mapping.source_account_id = gm.source_account_id
    JOIN purchase_orders po ON po.order_ref = NEW.matched_order_ref
    JOIN purchase_import_reviews review ON review.review_ref = po.review_ref
    JOIN source_artifacts order_artifact ON order_artifact.artifact_id = review.source_artifact_id
    JOIN purchase_order_items item ON item.order_ref = po.order_ref
    JOIN purchase_return_intents intent ON intent.item_ref = item.item_ref
    JOIN purchase_return_cases return_case ON return_case.intent_ref = intent.intent_ref
    JOIN purchase_return_packages package ON package.case_ref = return_case.case_ref
    JOIN entity_registry package_entity ON package_entity.entity_ref = package.package_ref
    JOIN entity_registry item_entity ON item_entity.entity_ref = item.item_ref
    WHERE gm.import_batch_id = NEW.import_batch_id AND gm.household_id = NEW.household_id AND gm.owner_id = NEW.owner_id
      AND NEW.state = 'captured_unverified' AND NEW.correlation_state = 'matched_unverified'
      AND NEW.return_package_correlation_state IN ('matched_unverified', 'tracking_mismatch')
      AND package.package_ref = NEW.matched_return_package_ref
      AND package.household_id = NEW.household_id AND package.owner_id = NEW.owner_id
      AND intent.household_id = NEW.household_id AND intent.owner_id = NEW.owner_id
      AND po.order_ref = NEW.matched_order_ref AND po.household_id = NEW.household_id AND po.owner_id = NEW.owner_id
      AND po.review_state IN ('pending_review', 'confirmed')
      AND review.household_id = NEW.household_id AND review.owner_id = NEW.owner_id
      AND order_artifact.source_account_id = gm.source_account_id AND order_artifact.malware_scan_status = 'clean'
      AND order_artifact.retention_state IN ('active', 'retained')
      AND receipt.import_batch_id = NEW.import_batch_id AND receipt.source_account_id = gm.source_account_id
      AND receipt.malware_scan_status = 'clean' AND receipt.retention_state IN ('active', 'retained')
      AND receipt_entity.household_id = NEW.household_id AND receipt_entity.owner_id = NEW.owner_id
      AND receipt_entity.share_scope = 'private' AND receipt_entity.deleted_at IS NULL
      AND package_entity.household_id = NEW.household_id AND package_entity.owner_id = NEW.owner_id
      AND package_entity.share_scope = 'private' AND package_entity.deleted_at IS NULL
      AND item_entity.household_id = NEW.household_id AND item_entity.owner_id = NEW.owner_id
      AND item_entity.share_scope = 'private' AND item_entity.deleted_at IS NULL
      AND mapping.household_id = NEW.household_id AND mapping.owner_id = NEW.owner_id AND mapping.state = 'active'
      AND mapping.connector_id = (SELECT connector_id FROM gmail_connector_credentials WHERE source_account_id = gm.source_account_id)
      AND EXISTS (SELECT 1 FROM consents c JOIN source_connectors sc ON sc.entity_ref = c.resource_ref
        WHERE c.household_id = NEW.household_id AND c.user_id = NEW.owner_id AND c.consent_type = 'source_connector'
          AND c.revoked_at IS NULL AND sc.connector_id = mapping.connector_id AND sc.status NOT IN ('revoked', 'blocked'))
      AND EXISTS (SELECT 1 FROM gmail_disclosure_consents d
        WHERE d.connector_id = mapping.connector_id AND d.household_id = NEW.household_id AND d.owner_id = NEW.owner_id
          AND d.disclosure_version = 'gmail-readonly-data-use-v4' AND d.automatic_event_observations = 1
          AND d.disclosure_consent_id = (SELECT latest.disclosure_consent_id FROM gmail_disclosure_consents latest
            WHERE latest.connector_id = d.connector_id AND latest.household_id = d.household_id AND latest.owner_id = d.owner_id
            ORDER BY latest.accepted_at DESC, latest.disclosure_consent_id DESC LIMIT 1))
  ))
BEGIN SELECT RAISE(ABORT, 'Gmail return package match must be private, clean, mapped and same-source'); END;

DROP TRIGGER gmail_amazon_mapping_revoke_detaches_links;
CREATE TRIGGER gmail_amazon_mapping_revoke_detaches_links AFTER UPDATE OF state ON gmail_amazon_account_mappings
WHEN OLD.state = 'active' AND NEW.state = 'revoked'
BEGIN
  UPDATE actions SET state = 'dismissed', updated_at = NEW.revoked_at
  WHERE kind = 'purchases.gmail_receipt_review' AND subject_ref IN (
    SELECT e.matched_return_package_ref FROM gmail_automatic_event_observations e
    JOIN gmail_message_imports m ON m.import_batch_id = e.import_batch_id
    WHERE e.household_id = NEW.household_id AND e.owner_id = NEW.owner_id
      AND m.source_account_id = NEW.source_account_id AND e.return_package_correlation_state IN ('tracking_mismatch', 'matched_unverified')
      AND e.matched_return_package_ref IS NOT NULL
  ) AND state IN ('proposed', 'open', 'acknowledged', 'deferred', 'ready_for_owner', 'blocked');
  UPDATE gmail_automatic_event_observations SET correlation_state = 'unmatched', matched_order_ref = NULL,
    return_package_correlation_state = 'not_checked', matched_return_package_ref = NULL, updated_at = NEW.revoked_at
  WHERE household_id = NEW.household_id AND owner_id = NEW.owner_id AND correlation_state = 'matched_unverified'
    AND import_batch_id IN (SELECT import_batch_id FROM gmail_message_imports
      WHERE source_account_id = NEW.source_account_id AND household_id = NEW.household_id AND owner_id = NEW.owner_id);
END;
