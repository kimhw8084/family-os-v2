-- Owner-asserted label for one Gmail source's Amazon account. A label is not
-- retailer authentication, an email address, a username, or a credential.
CREATE TABLE gmail_amazon_account_mappings (
  mapping_ref TEXT PRIMARY KEY REFERENCES entity_registry(entity_ref),
  connector_id TEXT NOT NULL REFERENCES gmail_connector_credentials(connector_id),
  source_account_id TEXT NOT NULL REFERENCES source_accounts(source_account_id),
  household_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  amazon_account_label TEXT NOT NULL CHECK (
    length(amazon_account_label) BETWEEN 2 AND 40 AND
    amazon_account_label NOT GLOB '*[^A-Za-z0-9 ._-]*' AND
    (length(amazon_account_label) - length(replace(amazon_account_label, '0', '')) +
     length(amazon_account_label) - length(replace(amazon_account_label, '1', '')) +
     length(amazon_account_label) - length(replace(amazon_account_label, '2', '')) +
     length(amazon_account_label) - length(replace(amazon_account_label, '3', '')) +
     length(amazon_account_label) - length(replace(amazon_account_label, '4', '')) +
     length(amazon_account_label) - length(replace(amazon_account_label, '5', '')) +
     length(amazon_account_label) - length(replace(amazon_account_label, '6', '')) +
     length(amazon_account_label) - length(replace(amazon_account_label, '7', '')) +
     length(amazon_account_label) - length(replace(amazon_account_label, '8', '')) +
     length(amazon_account_label) - length(replace(amazon_account_label, '9', ''))) <= 6
  ),
  state TEXT NOT NULL CHECK (state IN ('active', 'revoked')),
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  FOREIGN KEY (household_id, mapping_ref, owner_id) REFERENCES entity_registry(household_id, entity_ref, owner_id),
  CHECK ((state = 'active' AND revoked_at IS NULL) OR (state = 'revoked' AND revoked_at IS NOT NULL))
);

CREATE UNIQUE INDEX gmail_amazon_mapping_active_source
  ON gmail_amazon_account_mappings(household_id, owner_id, source_account_id) WHERE state = 'active';
CREATE INDEX gmail_amazon_mapping_identity
  ON gmail_amazon_account_mappings(household_id, owner_id, lower(amazon_account_label), state);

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
      AND d.disclosure_version = 'gmail-readonly-data-use-v3' AND d.automatic_event_observations = 1
      AND d.disclosure_consent_id = (SELECT latest.disclosure_consent_id FROM gmail_disclosure_consents latest
        WHERE latest.connector_id = NEW.connector_id AND latest.household_id = NEW.household_id AND latest.owner_id = NEW.owner_id
        ORDER BY latest.accepted_at DESC, latest.disclosure_consent_id DESC LIMIT 1))
)
BEGIN SELECT RAISE(ABORT, 'Gmail Amazon mapping owner scope mismatch'); END;

CREATE TRIGGER gmail_amazon_mapping_update_guard BEFORE UPDATE ON gmail_amazon_account_mappings
WHEN NEW.mapping_ref != OLD.mapping_ref OR NEW.connector_id != OLD.connector_id OR
  NEW.source_account_id != OLD.source_account_id OR NEW.household_id != OLD.household_id OR
  NEW.owner_id != OLD.owner_id OR NEW.amazon_account_label != OLD.amazon_account_label OR
  NEW.created_at != OLD.created_at OR NOT (OLD.state = 'active' AND NEW.state = 'revoked' AND NEW.revoked_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'Gmail Amazon mappings are immutable except revocation'); END;

CREATE TRIGGER gmail_amazon_mapping_no_delete BEFORE DELETE ON gmail_amazon_account_mappings
BEGIN SELECT RAISE(ABORT, 'Gmail Amazon mappings are retained'); END;

CREATE TRIGGER gmail_amazon_mapping_revoke_detaches_links AFTER UPDATE OF state ON gmail_amazon_account_mappings
WHEN OLD.state = 'active' AND NEW.state = 'revoked'
BEGIN
  UPDATE gmail_automatic_event_observations SET correlation_state = 'unmatched', matched_order_ref = NULL, updated_at = NEW.revoked_at
  WHERE household_id = NEW.household_id AND owner_id = NEW.owner_id AND correlation_state = 'matched_unverified'
    AND import_batch_id IN (SELECT import_batch_id FROM gmail_message_imports
      WHERE source_account_id = NEW.source_account_id AND household_id = NEW.household_id AND owner_id = NEW.owner_id);
END;

CREATE TRIGGER gmail_amazon_mapping_source_consent_revoked AFTER UPDATE OF revoked_at ON consents
WHEN OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL AND NEW.consent_type = 'source_connector'
BEGIN
  UPDATE gmail_amazon_account_mappings SET state = 'revoked', revoked_at = NEW.revoked_at
  WHERE state = 'active' AND connector_id IN (SELECT connector_id FROM source_connectors WHERE entity_ref = NEW.resource_ref)
    AND household_id = NEW.household_id AND owner_id = NEW.user_id;
END;

CREATE TRIGGER gmail_amazon_mapping_source_disabled AFTER UPDATE OF enabled ON source_accounts
WHEN OLD.enabled = 1 AND NEW.enabled = 0
BEGIN
  UPDATE gmail_amazon_account_mappings SET state = 'revoked', revoked_at = NEW.updated_at
  WHERE source_account_id = NEW.source_account_id AND state = 'active';
END;

CREATE TRIGGER gmail_amazon_mapping_connector_revoked AFTER UPDATE OF status ON source_connectors
WHEN OLD.status NOT IN ('revoked', 'blocked') AND NEW.status IN ('revoked', 'blocked')
BEGIN
  UPDATE gmail_amazon_account_mappings SET state = 'revoked', revoked_at = NEW.updated_at
  WHERE connector_id = NEW.connector_id AND state = 'active';
END;

CREATE TRIGGER gmail_amazon_mapping_disclosure_changed AFTER INSERT ON gmail_disclosure_consents
WHEN NEW.disclosure_version != 'gmail-readonly-data-use-v3' OR NEW.automatic_event_observations = 0
BEGIN
  UPDATE gmail_amazon_account_mappings SET state = 'revoked', revoked_at = NEW.accepted_at
  WHERE connector_id = NEW.connector_id AND household_id = NEW.household_id
    AND owner_id = NEW.owner_id AND state = 'active';
END;

CREATE TRIGGER gmail_event_order_requires_mapping_insert BEFORE INSERT ON gmail_automatic_event_observations
WHEN NEW.correlation_state = 'matched_unverified' AND NOT EXISTS (
  SELECT 1 FROM gmail_message_imports m JOIN gmail_amazon_account_mappings a
    ON a.source_account_id = m.source_account_id
  WHERE m.import_batch_id = NEW.import_batch_id AND m.household_id = NEW.household_id AND m.owner_id = NEW.owner_id
    AND a.household_id = NEW.household_id AND a.owner_id = NEW.owner_id AND a.state = 'active'
)
BEGIN SELECT RAISE(ABORT, 'Gmail event correlation requires an active owner account mapping'); END;

CREATE TRIGGER gmail_event_order_requires_mapping_update BEFORE UPDATE ON gmail_automatic_event_observations
WHEN NEW.correlation_state = 'matched_unverified' AND NOT EXISTS (
  SELECT 1 FROM gmail_message_imports m JOIN gmail_amazon_account_mappings a
    ON a.source_account_id = m.source_account_id
  WHERE m.import_batch_id = NEW.import_batch_id AND m.household_id = NEW.household_id AND m.owner_id = NEW.owner_id
    AND a.household_id = NEW.household_id AND a.owner_id = NEW.owner_id AND a.state = 'active'
)
BEGIN SELECT RAISE(ABORT, 'Gmail event correlation requires an active owner account mapping'); END;
