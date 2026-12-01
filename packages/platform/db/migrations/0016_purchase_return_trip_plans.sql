-- Owner-private return-trip plans. Package assignment and trip mutations are
-- versioned against entity_registry; assignments contain only private IDs and
-- evidence versions, never merchant codes or raw artifact content.
CREATE TABLE purchase_return_trip_plans (
  trip_ref TEXT PRIMARY KEY REFERENCES entity_registry(entity_ref),
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  assignee_user_id TEXT,
  planned_date TEXT NOT NULL CHECK (length(planned_date) = 10 AND planned_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  state TEXT NOT NULL CHECK (state IN ('planned', 'cancelled', 'completed')),
  assignee_acknowledged_at TEXT,
  encrypted_details_json TEXT NOT NULL CHECK (json_valid(encrypted_details_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (assignee_acknowledged_at IS NULL OR assignee_user_id IS NOT NULL),
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  FOREIGN KEY (household_id, assignee_user_id) REFERENCES household_memberships(household_id, user_id),
  FOREIGN KEY (household_id, trip_ref, owner_id) REFERENCES entity_registry(household_id, entity_ref, owner_id),
  UNIQUE (household_id, trip_ref, owner_id)
);
CREATE INDEX purchase_return_trip_plans_owner ON purchase_return_trip_plans(household_id, owner_id, updated_at DESC);
CREATE INDEX purchase_return_trip_plans_assignee ON purchase_return_trip_plans(household_id, assignee_user_id, updated_at DESC) WHERE assignee_user_id IS NOT NULL;

CREATE TABLE purchase_return_trip_packages (
  assignment_ref TEXT PRIMARY KEY,
  trip_ref TEXT NOT NULL REFERENCES purchase_return_trip_plans(trip_ref),
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  package_ref TEXT NOT NULL REFERENCES purchase_return_packages(package_ref),
  package_version INTEGER NOT NULL CHECK (package_version > 0),
  case_version INTEGER NOT NULL CHECK (case_version > 0),
  method_id TEXT NOT NULL,
  assignment_state TEXT NOT NULL CHECK (assignment_state IN ('assigned', 'released')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  FOREIGN KEY (household_id, trip_ref, owner_id) REFERENCES purchase_return_trip_plans(household_id, trip_ref, owner_id),
  FOREIGN KEY (household_id, package_ref, owner_id) REFERENCES entity_registry(household_id, entity_ref, owner_id),
  UNIQUE (trip_ref, package_ref, assignment_ref)
);
CREATE INDEX purchase_return_trip_packages_by_trip ON purchase_return_trip_packages(trip_ref, assignment_state, package_ref);
CREATE UNIQUE INDEX purchase_return_package_one_active_trip ON purchase_return_trip_packages(package_ref) WHERE assignment_state = 'assigned';

CREATE TABLE purchase_return_trip_events (
  event_ref TEXT PRIMARY KEY,
  trip_ref TEXT NOT NULL REFERENCES purchase_return_trip_plans(trip_ref),
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  entity_version INTEGER NOT NULL CHECK (entity_version > 1),
  event_kind TEXT NOT NULL CHECK (event_kind IN ('created', 'updated', 'acknowledged', 'cancelled', 'completed')),
  encrypted_event_json TEXT NOT NULL CHECK (json_valid(encrypted_event_json)),
  recorded_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  FOREIGN KEY (household_id, actor_user_id) REFERENCES household_memberships(household_id, user_id),
  UNIQUE (trip_ref, entity_version)
);
CREATE INDEX purchase_return_trip_events_by_trip ON purchase_return_trip_events(trip_ref, entity_version);
CREATE TRIGGER purchase_return_trip_events_no_update BEFORE UPDATE ON purchase_return_trip_events
BEGIN SELECT RAISE(ABORT, 'purchase return trip events are append-only'); END;
CREATE TRIGGER purchase_return_trip_events_no_delete BEFORE DELETE ON purchase_return_trip_events
BEGIN SELECT RAISE(ABORT, 'purchase return trip events are append-only'); END;
