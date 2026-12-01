-- Expanded Gmail lifecycle retention to include third-party carrier return
-- drop-off receipts. New disclosure consent is required before processing.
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
      AND d.disclosure_version = 'gmail-readonly-data-use-v4' AND d.automatic_event_observations = 1
      AND d.disclosure_consent_id = (SELECT latest.disclosure_consent_id FROM gmail_disclosure_consents latest
        WHERE latest.connector_id = NEW.connector_id AND latest.household_id = NEW.household_id AND latest.owner_id = NEW.owner_id
        ORDER BY latest.accepted_at DESC, latest.disclosure_consent_id DESC LIMIT 1))
)
BEGIN SELECT RAISE(ABORT, 'Gmail Amazon mapping owner scope mismatch'); END;

DROP TRIGGER gmail_amazon_mapping_disclosure_changed;
CREATE TRIGGER gmail_amazon_mapping_disclosure_changed AFTER INSERT ON gmail_disclosure_consents
WHEN NEW.disclosure_version != 'gmail-readonly-data-use-v4' OR NEW.automatic_event_observations = 0
BEGIN
  UPDATE gmail_amazon_account_mappings SET state = 'revoked', revoked_at = NEW.accepted_at
  WHERE connector_id = NEW.connector_id AND household_id = NEW.household_id
    AND owner_id = NEW.owner_id AND state = 'active';
END;

DROP TRIGGER gmail_automatic_review_pause_on_disclosure_change;
CREATE TRIGGER gmail_automatic_review_pause_on_disclosure_change
AFTER INSERT ON gmail_disclosure_consents
WHEN NEW.disclosure_version != 'gmail-readonly-data-use-v4' OR NEW.automatic_purchase_reviews = 0
BEGIN
  UPDATE gmail_automatic_purchase_reviews SET state = 'paused', detail_code = 'owner_automation_consent_changed',
    review_ref = NULL, next_retry_at = NULL, updated_at = NEW.accepted_at
  WHERE household_id = NEW.household_id AND owner_id = NEW.owner_id AND state = 'blocked' AND next_retry_at IS NOT NULL
    AND import_batch_id IN (SELECT import_batch_id FROM gmail_message_imports WHERE source_account_id =
      (SELECT source_account_id FROM gmail_connector_credentials WHERE connector_id = NEW.connector_id));
END;
