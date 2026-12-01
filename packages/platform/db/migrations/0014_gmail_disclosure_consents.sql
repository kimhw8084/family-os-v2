-- Append-only proof that the owner accepted the in-product Gmail data-use disclosure.
-- Query text is stored only in the authenticated encrypted OAuth state envelope.
CREATE TABLE gmail_disclosure_consents (
  disclosure_consent_id TEXT PRIMARY KEY,
  connector_id TEXT NOT NULL REFERENCES gmail_connector_credentials(connector_id),
  household_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  disclosure_version TEXT NOT NULL CHECK (length(disclosure_version) BETWEEN 1 AND 80),
  accepted_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id)
);

CREATE INDEX gmail_disclosure_owner_history
  ON gmail_disclosure_consents(household_id, owner_id, accepted_at DESC);

CREATE TRIGGER gmail_disclosure_owner_scope BEFORE INSERT ON gmail_disclosure_consents
WHEN NOT EXISTS (
  SELECT 1 FROM gmail_connector_credentials g
  JOIN source_connectors c ON c.connector_id = g.connector_id
  JOIN entity_registry e ON e.entity_ref = c.entity_ref
  WHERE g.connector_id = NEW.connector_id AND g.household_id = NEW.household_id AND g.owner_id = NEW.owner_id
    AND c.provider = 'google-gmail' AND c.authorization_kind = 'owner_oauth'
    AND e.household_id = NEW.household_id AND e.owner_id = NEW.owner_id AND e.share_scope = 'private' AND e.deleted_at IS NULL
)
BEGIN SELECT RAISE(ABORT, 'Gmail disclosure owner scope mismatch'); END;

CREATE TRIGGER gmail_disclosure_immutable BEFORE UPDATE ON gmail_disclosure_consents
BEGIN SELECT RAISE(ABORT, 'Gmail disclosure consents are append-only'); END;

CREATE TRIGGER gmail_disclosure_retained BEFORE DELETE ON gmail_disclosure_consents
BEGIN SELECT RAISE(ABORT, 'Gmail disclosure consents are retained'); END;
