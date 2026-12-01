-- Keep owner-entered Outlook-to-Amazon mappings aligned with every existing
-- source authorization boundary, not only the Outlook disconnect UI.
-- The mapping state trigger in 0039 performs the associated link/action cleanup.
CREATE TRIGGER outlook_amazon_mapping_source_consent_revoked
AFTER UPDATE OF revoked_at ON consents
WHEN OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL AND NEW.consent_type = 'source_connector'
BEGIN
  UPDATE outlook_amazon_account_mappings SET state = 'revoked', revoked_at = NEW.revoked_at
  WHERE state = 'active'
    AND connector_id IN (SELECT connector_id FROM source_connectors WHERE entity_ref = NEW.resource_ref)
    AND household_id = NEW.household_id AND owner_id = NEW.user_id;
END;

CREATE TRIGGER outlook_amazon_mapping_source_disabled
AFTER UPDATE OF enabled ON source_accounts
WHEN OLD.enabled = 1 AND NEW.enabled = 0
BEGIN
  UPDATE outlook_amazon_account_mappings SET state = 'revoked', revoked_at = NEW.updated_at
  WHERE source_account_id = NEW.source_account_id AND state = 'active';
END;

CREATE TRIGGER outlook_amazon_mapping_connector_revoked
AFTER UPDATE OF status ON source_connectors
WHEN OLD.status NOT IN ('revoked', 'blocked') AND NEW.status IN ('revoked', 'blocked')
BEGIN
  UPDATE outlook_amazon_account_mappings SET state = 'revoked', revoked_at = NEW.updated_at
  WHERE connector_id = NEW.connector_id AND state = 'active';
END;
