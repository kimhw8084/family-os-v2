-- Keep the action's opaque domain category so owner-approved generic copy can
-- describe review tasks without exposing record values or source identifiers.
ALTER TABLE actions ADD COLUMN kind TEXT NOT NULL DEFAULT 'platform.generic';
