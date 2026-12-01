-- Persist owner-reported merchant return details and package checklist evidence.
-- These records never imply that the application submitted a merchant action.
CREATE TABLE purchase_return_cases (
  case_ref TEXT PRIMARY KEY REFERENCES entity_registry(entity_ref),
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  intent_ref TEXT NOT NULL REFERENCES purchase_return_intents(intent_ref),
  state TEXT NOT NULL CHECK (state IN ('owner_reported', 'cancelled', 'expired', 'superseded')),
  encrypted_details_json TEXT NOT NULL CHECK (json_valid(encrypted_details_json)),
  source_evidence_ref TEXT REFERENCES source_artifacts(artifact_id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  FOREIGN KEY (household_id, case_ref, owner_id) REFERENCES entity_registry(household_id, entity_ref, owner_id),
  UNIQUE (intent_ref)
);
CREATE INDEX purchase_return_cases_owner ON purchase_return_cases(household_id, owner_id, updated_at DESC);

CREATE TABLE purchase_return_case_events (
  event_ref TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  case_ref TEXT NOT NULL REFERENCES purchase_return_cases(case_ref),
  entity_version INTEGER NOT NULL CHECK (entity_version > 1),
  event_kind TEXT NOT NULL CHECK (event_kind IN ('owner_reported', 'method_selected', 'package_created')),
  evidence_ref TEXT REFERENCES source_artifacts(artifact_id),
  encrypted_event_json TEXT NOT NULL CHECK (json_valid(encrypted_event_json)),
  recorded_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  UNIQUE (case_ref, entity_version)
);
CREATE INDEX purchase_return_case_events_by_case ON purchase_return_case_events(case_ref, entity_version);

CREATE TABLE purchase_return_packages (
  package_ref TEXT PRIMARY KEY REFERENCES entity_registry(entity_ref),
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  case_ref TEXT NOT NULL REFERENCES purchase_return_cases(case_ref),
  method_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('unprepared', 'packed', 'loaded', 'handed_over_asserted', 'receipt_attached', 'exception', 'lost', 'damaged', 'returned_to_sender', 'superseded')),
  encrypted_details_json TEXT NOT NULL CHECK (json_valid(encrypted_details_json)),
  source_evidence_ref TEXT REFERENCES source_artifacts(artifact_id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  FOREIGN KEY (household_id, package_ref, owner_id) REFERENCES entity_registry(household_id, entity_ref, owner_id),
  UNIQUE (case_ref)
);
CREATE INDEX purchase_return_packages_owner ON purchase_return_packages(household_id, owner_id, updated_at DESC);

CREATE TABLE purchase_return_package_events (
  event_ref TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  package_ref TEXT NOT NULL REFERENCES purchase_return_packages(package_ref),
  entity_version INTEGER NOT NULL CHECK (entity_version > 1),
  event_kind TEXT NOT NULL CHECK (event_kind IN ('packed', 'loaded', 'handed_over_asserted', 'receipt_attached', 'exception', 'lost', 'damaged', 'returned_to_sender', 'tracking_corrected')),
  evidence_ref TEXT REFERENCES source_artifacts(artifact_id),
  encrypted_event_json TEXT NOT NULL CHECK (json_valid(encrypted_event_json)),
  recorded_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  UNIQUE (package_ref, entity_version)
);
CREATE INDEX purchase_return_package_events_by_package ON purchase_return_package_events(package_ref, entity_version);

CREATE TRIGGER purchase_return_case_events_no_update BEFORE UPDATE ON purchase_return_case_events
BEGIN SELECT RAISE(ABORT, 'purchase return case events are append-only'); END;
CREATE TRIGGER purchase_return_case_events_no_delete BEFORE DELETE ON purchase_return_case_events
BEGIN SELECT RAISE(ABORT, 'purchase return case events are append-only'); END;
CREATE TRIGGER purchase_return_package_events_no_update BEFORE UPDATE ON purchase_return_package_events
BEGIN SELECT RAISE(ABORT, 'purchase return package events are append-only'); END;
CREATE TRIGGER purchase_return_package_events_no_delete BEFORE DELETE ON purchase_return_package_events
BEGIN SELECT RAISE(ABORT, 'purchase return package events are append-only'); END;
