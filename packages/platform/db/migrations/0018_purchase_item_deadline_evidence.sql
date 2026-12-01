-- Versioned, append-only owner observations about item-specific deadline evidence.
-- The observed dates and source locators remain encrypted; only private IDs,
-- kind, version, and timestamps are queryable for history and current-state reads.
CREATE TABLE purchase_item_deadline_events (
  event_ref TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  item_ref TEXT NOT NULL REFERENCES purchase_order_items(item_ref),
  deadline_kind TEXT NOT NULL CHECK (deadline_kind IN ('request_by', 'ship_by', 'drop_off_by', 'receive_by', 'pickup_at', 'refund_follow_up')),
  entity_version INTEGER NOT NULL CHECK (entity_version > 1),
  source_evidence_ref TEXT NOT NULL REFERENCES source_artifacts(artifact_id),
  encrypted_fact_json TEXT NOT NULL CHECK (json_valid(encrypted_fact_json)),
  recorded_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  FOREIGN KEY (household_id, item_ref, owner_id) REFERENCES entity_registry(household_id, entity_ref, owner_id),
  UNIQUE (item_ref, entity_version, deadline_kind)
);

CREATE INDEX purchase_item_deadline_history ON purchase_item_deadline_events(household_id, owner_id, item_ref, deadline_kind, entity_version DESC);

CREATE TRIGGER purchase_item_deadline_requires_clean_private_evidence BEFORE INSERT ON purchase_item_deadline_events
WHEN NOT EXISTS (
  SELECT 1 FROM source_artifacts a
  JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
  JOIN encrypted_artifact_blobs b ON b.artifact_id = a.artifact_id
  WHERE a.artifact_id = NEW.source_evidence_ref
    AND ae.household_id = NEW.household_id AND ae.owner_id = NEW.owner_id AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
    AND a.malware_scan_status = 'clean' AND a.retention_state = 'active'
    AND b.household_id = NEW.household_id AND b.owner_id = NEW.owner_id AND b.storage_state = 'present'
)
BEGIN SELECT RAISE(ABORT, 'deadline evidence must be clean, retained, present, and owner-private'); END;

CREATE TRIGGER purchase_item_deadline_events_no_update BEFORE UPDATE ON purchase_item_deadline_events
BEGIN SELECT RAISE(ABORT, 'purchase item deadline history is append-only'); END;
CREATE TRIGGER purchase_item_deadline_events_no_delete BEFORE DELETE ON purchase_item_deadline_events
BEGIN SELECT RAISE(ABORT, 'purchase item deadline history is append-only'); END;
