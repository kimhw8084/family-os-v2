-- A poll attempt and a successful provider read are different facts.
-- Do not infer success from the legacy last_poll_at release timestamp.
ALTER TABLE gmail_connector_credentials ADD COLUMN last_attempt_at TEXT;
ALTER TABLE gmail_connector_credentials ADD COLUMN last_successful_read_at TEXT
  CHECK (last_successful_read_at IS NULL OR
    (last_attempt_at IS NOT NULL AND last_successful_read_at <= last_attempt_at));

-- The old field recorded lease release regardless of outcome, so it is safe as
-- an attempt time only. Historical success remains unknown.
UPDATE gmail_connector_credentials SET last_attempt_at = last_poll_at
WHERE last_attempt_at IS NULL AND last_poll_at IS NOT NULL;

CREATE INDEX gmail_read_freshness
  ON gmail_connector_credentials(household_id, owner_id, last_successful_read_at, last_attempt_at);
