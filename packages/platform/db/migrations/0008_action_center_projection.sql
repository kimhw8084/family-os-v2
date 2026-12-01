-- Rebuildable, reference-only projection for the authenticated action inbox.
-- Calendar timing is copied only from an explicit deadline source fact.
CREATE TABLE action_center_projection (
  action_id TEXT PRIMARY KEY REFERENCES actions(action_id),
  household_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  assignee_user_id TEXT,
  state TEXT NOT NULL CHECK (state IN ('proposed', 'open', 'acknowledged', 'deferred', 'ready_for_owner', 'human_asserted', 'verified', 'blocked', 'dismissed')),
  priority INTEGER NOT NULL CHECK (priority BETWEEN 0 AND 5),
  action_version INTEGER NOT NULL CHECK (action_version > 0),
  subject_ref TEXT NOT NULL,
  source_ref TEXT,
  deadline_ref TEXT,
  deadline_obligation_ref TEXT,
  deadline_kind TEXT,
  date_kind TEXT NOT NULL DEFAULT 'unknown' CHECK (date_kind IN ('local_date', 'instant', 'unknown')),
  local_date TEXT,
  instant_utc TEXT,
  timezone TEXT,
  deadline_status TEXT NOT NULL DEFAULT 'unknown' CHECK (deadline_status IN ('unknown', 'estimated', 'confirmed', 'stale', 'disputed', 'superseded')),
  deadline_evidence_ref TEXT,
  last_event_id TEXT NOT NULL REFERENCES event_outbox(event_id),
  projected_at TEXT NOT NULL,
  FOREIGN KEY (household_id, action_id, owner_id) REFERENCES entity_registry(household_id, entity_ref, owner_id),
  CHECK ((date_kind = 'unknown' AND local_date IS NULL AND instant_utc IS NULL) OR
         (date_kind = 'local_date' AND local_date IS NOT NULL AND instant_utc IS NULL) OR
         (date_kind = 'instant' AND instant_utc IS NOT NULL AND local_date IS NULL))
);
CREATE INDEX action_projection_household_state ON action_center_projection(household_id, state, priority, assignee_user_id, owner_id, action_id);
CREATE INDEX action_projection_calendar ON action_center_projection(household_id, date_kind, local_date, instant_utc, action_id);
CREATE INDEX action_projection_deadline ON action_center_projection(household_id, deadline_ref, action_id);
