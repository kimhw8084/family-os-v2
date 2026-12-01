-- Preserve Gmail's provider timestamp separately from app import/capture time.
-- This is internalDate, which can reflect a Date header for API-migrated mail.
-- Older imports stay explicitly unknown; MIME Date is never substituted.
ALTER TABLE gmail_message_imports ADD COLUMN provider_internal_date TEXT
  CHECK (provider_internal_date IS NULL OR (
    length(provider_internal_date) = 24 AND
    provider_internal_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'
  ));
