-- JPEG QR retention is separately opted in; the existing PNG consent does not cover it.
CREATE TABLE gmail_return_jpeg_qr_consents (
  jpeg_qr_consent_id TEXT PRIMARY KEY,
  connector_id TEXT NOT NULL REFERENCES gmail_connector_credentials(connector_id),
  household_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  disclosure_version TEXT NOT NULL CHECK (disclosure_version = 'gmail-return-jpeg-qr-retention-v1'),
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  accepted_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id)
);

CREATE INDEX gmail_return_jpeg_qr_consent_history
  ON gmail_return_jpeg_qr_consents(household_id, owner_id, connector_id, accepted_at DESC);

CREATE TRIGGER gmail_return_jpeg_qr_consent_scope BEFORE INSERT ON gmail_return_jpeg_qr_consents
WHEN NOT EXISTS (
  SELECT 1 FROM gmail_connector_credentials g
  JOIN source_connectors c ON c.connector_id = g.connector_id
  JOIN entity_registry e ON e.entity_ref = c.entity_ref
  WHERE g.connector_id = NEW.connector_id AND g.household_id = NEW.household_id AND g.owner_id = NEW.owner_id
    AND c.provider = 'google-gmail' AND c.authorization_kind = 'owner_oauth'
    AND e.household_id = NEW.household_id AND e.owner_id = NEW.owner_id
    AND e.share_scope = 'private' AND e.deleted_at IS NULL
    AND NEW.disclosure_version = 'gmail-return-jpeg-qr-retention-v1'
    AND (NEW.enabled = 0 OR EXISTS (SELECT 1 FROM gmail_disclosure_consents d
      WHERE d.connector_id = NEW.connector_id AND d.household_id = NEW.household_id AND d.owner_id = NEW.owner_id
        AND d.disclosure_version = 'gmail-readonly-data-use-v6' AND d.automatic_event_observations = 1
        AND d.disclosure_consent_id = (SELECT latest.disclosure_consent_id FROM gmail_disclosure_consents latest
          WHERE latest.connector_id = NEW.connector_id AND latest.household_id = NEW.household_id AND latest.owner_id = NEW.owner_id
          ORDER BY latest.accepted_at DESC, latest.disclosure_consent_id DESC LIMIT 1)))
)
BEGIN SELECT RAISE(ABORT, 'Gmail return JPEG QR consent requires current owner lifecycle consent'); END;

CREATE TRIGGER gmail_return_jpeg_qr_consent_immutable BEFORE UPDATE ON gmail_return_jpeg_qr_consents
BEGIN SELECT RAISE(ABORT, 'Gmail return JPEG QR consents are append-only'); END;

CREATE TRIGGER gmail_return_jpeg_qr_consent_retained BEFORE DELETE ON gmail_return_jpeg_qr_consents
BEGIN SELECT RAISE(ABORT, 'Gmail return JPEG QR consents are retained'); END;

CREATE TRIGGER gmail_return_jpeg_qr_artifact_consent_insert BEFORE INSERT ON gmail_automatic_event_observations
WHEN NEW.source_artifact_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM source_artifacts a WHERE a.artifact_id = NEW.source_artifact_id AND a.mime_type = 'image/jpeg'
) AND NOT EXISTS (
  SELECT 1 FROM source_artifacts a
  JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
  JOIN gmail_connector_credentials g ON g.source_account_id = a.source_account_id
  WHERE a.artifact_id = NEW.source_artifact_id AND ae.household_id = NEW.household_id AND ae.owner_id = NEW.owner_id
    AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
    AND EXISTS (SELECT 1 FROM gmail_disclosure_consents d
      WHERE d.connector_id = g.connector_id AND d.household_id = NEW.household_id AND d.owner_id = NEW.owner_id
        AND d.disclosure_version = 'gmail-readonly-data-use-v6' AND d.automatic_event_observations = 1
        AND d.disclosure_consent_id = (SELECT latest.disclosure_consent_id FROM gmail_disclosure_consents latest
          WHERE latest.connector_id = g.connector_id AND latest.household_id = NEW.household_id AND latest.owner_id = NEW.owner_id
          ORDER BY latest.accepted_at DESC, latest.disclosure_consent_id DESC LIMIT 1))
    AND EXISTS (SELECT 1 FROM gmail_return_jpeg_qr_consents q
      WHERE q.connector_id = g.connector_id AND q.household_id = NEW.household_id AND q.owner_id = NEW.owner_id
        AND q.disclosure_version = 'gmail-return-jpeg-qr-retention-v1' AND q.enabled = 1
        AND q.jpeg_qr_consent_id = (SELECT latest.jpeg_qr_consent_id FROM gmail_return_jpeg_qr_consents latest
          WHERE latest.connector_id = g.connector_id AND latest.household_id = NEW.household_id AND latest.owner_id = NEW.owner_id
          ORDER BY latest.accepted_at DESC, latest.jpeg_qr_consent_id DESC LIMIT 1))
)
BEGIN SELECT RAISE(ABORT, 'Gmail JPEG evidence requires current explicit QR image consent'); END;

CREATE TRIGGER gmail_return_jpeg_qr_artifact_consent_update BEFORE UPDATE ON gmail_automatic_event_observations
WHEN NEW.source_artifact_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM source_artifacts a WHERE a.artifact_id = NEW.source_artifact_id AND a.mime_type = 'image/jpeg'
) AND NOT EXISTS (
  SELECT 1 FROM source_artifacts a
  JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
  JOIN gmail_connector_credentials g ON g.source_account_id = a.source_account_id
  WHERE a.artifact_id = NEW.source_artifact_id AND ae.household_id = NEW.household_id AND ae.owner_id = NEW.owner_id
    AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
    AND EXISTS (SELECT 1 FROM gmail_disclosure_consents d
      WHERE d.connector_id = g.connector_id AND d.household_id = NEW.household_id AND d.owner_id = NEW.owner_id
        AND d.disclosure_version = 'gmail-readonly-data-use-v6' AND d.automatic_event_observations = 1
        AND d.disclosure_consent_id = (SELECT latest.disclosure_consent_id FROM gmail_disclosure_consents latest
          WHERE latest.connector_id = g.connector_id AND latest.household_id = NEW.household_id AND latest.owner_id = NEW.owner_id
          ORDER BY latest.accepted_at DESC, latest.disclosure_consent_id DESC LIMIT 1))
    AND EXISTS (SELECT 1 FROM gmail_return_jpeg_qr_consents q
      WHERE q.connector_id = g.connector_id AND q.household_id = NEW.household_id AND q.owner_id = NEW.owner_id
        AND q.disclosure_version = 'gmail-return-jpeg-qr-retention-v1' AND q.enabled = 1
        AND q.jpeg_qr_consent_id = (SELECT latest.jpeg_qr_consent_id FROM gmail_return_jpeg_qr_consents latest
          WHERE latest.connector_id = g.connector_id AND latest.household_id = NEW.household_id AND latest.owner_id = NEW.owner_id
          ORDER BY latest.accepted_at DESC, latest.jpeg_qr_consent_id DESC LIMIT 1))
)
BEGIN SELECT RAISE(ABORT, 'Gmail JPEG evidence requires current explicit QR image consent'); END;
