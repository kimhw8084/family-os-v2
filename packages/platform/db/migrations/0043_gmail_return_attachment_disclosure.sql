-- Gmail disclosure v6 adds one exact-order Amazon return-label/QR attachment to encrypted evidence retention.
-- Existing v5 consent is not upgraded and must be reaccepted under the expanded disclosure.

-- Gmail disclosure v6 includes one exact-order Amazon return-label/QR attachment in encrypted evidence retention.

-- Existing v4 consents are not updated or treated as consent to this additional retained field.

DROP TRIGGER gmail_amazon_mapping_owner_scope;
CREATE TRIGGER gmail_amazon_mapping_owner_scope BEFORE INSERT ON gmail_amazon_account_mappings
WHEN NOT EXISTS (
  SELECT 1 FROM gmail_connector_credentials g
  JOIN source_connectors c ON c.connector_id = g.connector_id
  JOIN source_accounts a ON a.source_account_id = g.source_account_id AND a.connector_id = c.connector_id
  JOIN entity_registry ce ON ce.entity_ref = c.entity_ref
  JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
  JOIN entity_registry me ON me.entity_ref = NEW.mapping_ref
  WHERE g.connector_id = NEW.connector_id AND g.source_account_id = NEW.source_account_id
    AND g.status = 'connected' AND a.enabled = 1 AND c.status NOT IN ('revoked', 'blocked')
    AND g.household_id = NEW.household_id AND g.owner_id = NEW.owner_id
    AND c.provider = 'google-gmail' AND c.authorization_kind = 'owner_oauth'
    AND ce.household_id = NEW.household_id AND ce.owner_id = NEW.owner_id AND ce.share_scope = 'private' AND ce.deleted_at IS NULL
    AND ae.household_id = NEW.household_id AND ae.owner_id = NEW.owner_id AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
    AND me.household_id = NEW.household_id AND me.owner_id = NEW.owner_id AND me.share_scope = 'private' AND me.deleted_at IS NULL
    AND EXISTS (SELECT 1 FROM consents consent WHERE consent.household_id = NEW.household_id
      AND consent.user_id = NEW.owner_id AND consent.resource_ref = c.entity_ref
      AND consent.consent_type = 'source_connector' AND consent.revoked_at IS NULL)
    AND EXISTS (SELECT 1 FROM gmail_disclosure_consents d WHERE d.connector_id = NEW.connector_id
      AND d.household_id = NEW.household_id AND d.owner_id = NEW.owner_id
      AND d.disclosure_version = 'gmail-readonly-data-use-v6' AND d.automatic_event_observations = 1
      AND d.disclosure_consent_id = (SELECT latest.disclosure_consent_id FROM gmail_disclosure_consents latest
        WHERE latest.connector_id = NEW.connector_id AND latest.household_id = NEW.household_id AND latest.owner_id = NEW.owner_id
        ORDER BY latest.accepted_at DESC, latest.disclosure_consent_id DESC LIMIT 1))
)
BEGIN SELECT RAISE(ABORT, 'Gmail Amazon mapping owner scope mismatch'); END;

DROP TRIGGER gmail_amazon_mapping_disclosure_changed;
CREATE TRIGGER gmail_amazon_mapping_disclosure_changed AFTER INSERT ON gmail_disclosure_consents
WHEN NEW.disclosure_version != 'gmail-readonly-data-use-v6' OR NEW.automatic_event_observations = 0
BEGIN
  UPDATE gmail_amazon_account_mappings SET state = 'revoked', revoked_at = NEW.accepted_at
  WHERE connector_id = NEW.connector_id AND household_id = NEW.household_id
    AND owner_id = NEW.owner_id AND state = 'active';
END;

DROP TRIGGER gmail_automatic_review_pause_on_disclosure_change;
CREATE TRIGGER gmail_automatic_review_pause_on_disclosure_change
AFTER INSERT ON gmail_disclosure_consents
WHEN NEW.disclosure_version != 'gmail-readonly-data-use-v6' OR NEW.automatic_purchase_reviews = 0
BEGIN
  UPDATE gmail_automatic_purchase_reviews SET state = 'paused', detail_code = 'owner_automation_consent_changed',
    review_ref = NULL, next_retry_at = NULL, updated_at = NEW.accepted_at
  WHERE household_id = NEW.household_id AND owner_id = NEW.owner_id AND state = 'blocked' AND next_retry_at IS NOT NULL
    AND import_batch_id IN (SELECT import_batch_id FROM gmail_message_imports WHERE source_account_id =
      (SELECT source_account_id FROM gmail_connector_credentials WHERE connector_id = NEW.connector_id));
END;

DROP TRIGGER gmail_event_return_package_match_scope_insert;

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
          AND d.disclosure_version = 'gmail-readonly-data-use-v6' AND d.automatic_event_observations = 1
          AND d.disclosure_consent_id = (SELECT latest.disclosure_consent_id FROM gmail_disclosure_consents latest
            WHERE latest.connector_id = d.connector_id AND latest.household_id = d.household_id AND latest.owner_id = d.owner_id
            ORDER BY latest.accepted_at DESC, latest.disclosure_consent_id DESC LIMIT 1))
  ))
BEGIN SELECT RAISE(ABORT, 'Gmail return package match must be private, clean, mapped and same-source'); END;

DROP TRIGGER gmail_event_return_package_match_scope_update;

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
          AND d.disclosure_version = 'gmail-readonly-data-use-v6' AND d.automatic_event_observations = 1
          AND d.disclosure_consent_id = (SELECT latest.disclosure_consent_id FROM gmail_disclosure_consents latest
            WHERE latest.connector_id = d.connector_id AND latest.household_id = d.household_id AND latest.owner_id = d.owner_id
            ORDER BY latest.accepted_at DESC, latest.disclosure_consent_id DESC LIMIT 1))
  ))
BEGIN SELECT RAISE(ABORT, 'Gmail return package match must be private, clean, mapped and same-source'); END;
