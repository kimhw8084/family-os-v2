-- Bounded retries for owner-opted-in Gmail order reviews after recoverable
-- provider or local processing failures. Facts remain pending and unverified.
ALTER TABLE gmail_automatic_purchase_reviews
  ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count BETWEEN 0 AND 6);

ALTER TABLE gmail_automatic_purchase_reviews
  ADD COLUMN next_retry_at TEXT;

CREATE INDEX gmail_automatic_review_retry_due
  ON gmail_automatic_purchase_reviews(next_retry_at, household_id, owner_id)
  WHERE state = 'blocked' AND next_retry_at IS NOT NULL;

CREATE TRIGGER gmail_automatic_review_retry_scope_guard_insert
BEFORE INSERT ON gmail_automatic_purchase_reviews
WHEN NEW.next_retry_at IS NOT NULL AND (NEW.state != 'blocked' OR NEW.retry_count < 1 OR NEW.retry_count > 6)
BEGIN SELECT RAISE(ABORT, 'Gmail automatic retry requires blocked state'); END;

CREATE TRIGGER gmail_automatic_review_retry_scope_guard_update
BEFORE UPDATE OF state, next_retry_at ON gmail_automatic_purchase_reviews
WHEN NEW.next_retry_at IS NOT NULL AND (NEW.state != 'blocked' OR NEW.retry_count < 1 OR NEW.retry_count > 6)
BEGIN SELECT RAISE(ABORT, 'Gmail automatic retry requires blocked state'); END;

CREATE TRIGGER gmail_automatic_review_pause_on_consent_revocation
AFTER UPDATE OF revoked_at ON consents
WHEN OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL AND NEW.consent_type = 'source_connector'
BEGIN
  UPDATE gmail_automatic_purchase_reviews SET state = 'paused', detail_code = 'owner_automation_consent_changed',
    review_ref = NULL, next_retry_at = NULL, updated_at = NEW.revoked_at
  WHERE household_id = NEW.household_id AND owner_id = NEW.user_id AND state = 'blocked' AND next_retry_at IS NOT NULL
    AND import_batch_id IN (
      SELECT m.import_batch_id FROM gmail_message_imports m
      JOIN gmail_connector_credentials g ON g.source_account_id = m.source_account_id
      JOIN source_connectors c ON c.connector_id = g.connector_id
      WHERE c.entity_ref = NEW.resource_ref AND g.household_id = NEW.household_id AND g.owner_id = NEW.user_id
    );
END;

CREATE TRIGGER gmail_automatic_review_pause_on_source_disable
AFTER UPDATE OF enabled ON source_accounts
WHEN OLD.enabled = 1 AND NEW.enabled = 0
BEGIN
  UPDATE gmail_automatic_purchase_reviews SET state = 'paused', detail_code = 'owner_automation_consent_changed',
    review_ref = NULL, next_retry_at = NULL, updated_at = NEW.updated_at
  WHERE household_id = (SELECT household_id FROM entity_registry WHERE entity_ref = NEW.entity_ref)
    AND owner_id = (SELECT owner_id FROM entity_registry WHERE entity_ref = NEW.entity_ref)
    AND state = 'blocked' AND next_retry_at IS NOT NULL
    AND import_batch_id IN (SELECT import_batch_id FROM gmail_message_imports WHERE source_account_id = NEW.source_account_id);
END;

CREATE TRIGGER gmail_automatic_review_pause_on_connector_revoke
AFTER UPDATE OF status ON source_connectors
WHEN OLD.status NOT IN ('revoked', 'blocked') AND NEW.status IN ('revoked', 'blocked')
BEGIN
  UPDATE gmail_automatic_purchase_reviews SET state = 'paused', detail_code = 'owner_automation_consent_changed',
    review_ref = NULL, next_retry_at = NULL, updated_at = NEW.updated_at
  WHERE household_id = (SELECT household_id FROM entity_registry WHERE entity_ref = NEW.entity_ref)
    AND owner_id = (SELECT owner_id FROM entity_registry WHERE entity_ref = NEW.entity_ref)
    AND state = 'blocked' AND next_retry_at IS NOT NULL AND import_batch_id IN (
    SELECT m.import_batch_id FROM gmail_message_imports m
    JOIN gmail_connector_credentials g ON g.source_account_id = m.source_account_id
    WHERE g.connector_id = NEW.connector_id
      AND g.household_id = (SELECT household_id FROM entity_registry WHERE entity_ref = NEW.entity_ref)
      AND g.owner_id = (SELECT owner_id FROM entity_registry WHERE entity_ref = NEW.entity_ref)
  );
END;

CREATE TRIGGER gmail_automatic_review_pause_on_disclosure_change
AFTER INSERT ON gmail_disclosure_consents
WHEN NEW.disclosure_version != 'gmail-readonly-data-use-v3' OR NEW.automatic_purchase_reviews = 0
BEGIN
  UPDATE gmail_automatic_purchase_reviews SET state = 'paused', detail_code = 'owner_automation_consent_changed',
    review_ref = NULL, next_retry_at = NULL, updated_at = NEW.accepted_at
  WHERE household_id = NEW.household_id AND owner_id = NEW.owner_id AND state = 'blocked' AND next_retry_at IS NOT NULL
    AND import_batch_id IN (SELECT import_batch_id FROM gmail_message_imports WHERE source_account_id =
      (SELECT source_account_id FROM gmail_connector_credentials WHERE connector_id = NEW.connector_id));
END;
