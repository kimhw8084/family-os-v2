-- Only exact confirmed item dates may enter the reminder scheduler. Dates and
-- evidence references remain inside the encrypted, owner-private database.
ALTER TABLE purchase_order_items
  ADD COLUMN confirmed_return_deadline_date TEXT;
ALTER TABLE purchase_order_items
  ADD COLUMN confirmed_return_deadline_timezone TEXT;
ALTER TABLE purchase_order_items
  ADD COLUMN confirmed_return_deadline_basis TEXT
    CHECK (confirmed_return_deadline_basis IS NULL OR confirmed_return_deadline_basis IN
      ('purchase', 'delivery', 'authorization', 'merchant_commitment', 'other'));
ALTER TABLE purchase_order_items
  ADD COLUMN confirmed_return_deadline_evidence_ref TEXT REFERENCES source_artifacts(artifact_id);
ALTER TABLE purchase_order_items
  ADD COLUMN return_decision_action_date TEXT;

CREATE INDEX purchase_return_decision_reminder_due
  ON purchase_order_items(return_decision_action_date, decision_state, household_id, owner_id, order_ref);

CREATE TRIGGER purchase_confirmed_return_deadline_requires_evidence_insert
BEFORE INSERT ON purchase_order_items
WHEN NEW.deadline_review_status = 'confirmed' AND (
  NEW.confirmed_return_deadline_date IS NULL OR
  NEW.return_decision_action_date IS NULL OR
  NEW.confirmed_return_deadline_evidence_ref IS NULL OR
  NOT EXISTS (
    SELECT 1 FROM source_artifacts a
    JOIN entity_registry e ON e.entity_ref = a.entity_ref
    JOIN encrypted_artifact_blobs b ON b.artifact_id = a.artifact_id
    WHERE a.artifact_id = NEW.confirmed_return_deadline_evidence_ref
      AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
      AND e.household_id = NEW.household_id AND e.owner_id = NEW.owner_id
      AND e.share_scope = 'private' AND e.deleted_at IS NULL
      AND b.household_id = NEW.household_id AND b.owner_id = NEW.owner_id AND b.storage_state = 'present'
  )
)
BEGIN SELECT RAISE(ABORT, 'confirmed return deadline requires exact dates and active private evidence'); END;

CREATE TRIGGER purchase_confirmed_return_deadline_requires_evidence_update
BEFORE UPDATE OF deadline_review_status, confirmed_return_deadline_date, confirmed_return_deadline_timezone,
  confirmed_return_deadline_basis, confirmed_return_deadline_evidence_ref, return_decision_action_date
ON purchase_order_items
WHEN NEW.deadline_review_status = 'confirmed' AND (
  NEW.confirmed_return_deadline_date IS NULL OR
  NEW.return_decision_action_date IS NULL OR
  NEW.confirmed_return_deadline_evidence_ref IS NULL OR
  NOT EXISTS (
    SELECT 1 FROM source_artifacts a
    JOIN entity_registry e ON e.entity_ref = a.entity_ref
    JOIN encrypted_artifact_blobs b ON b.artifact_id = a.artifact_id
    WHERE a.artifact_id = NEW.confirmed_return_deadline_evidence_ref
      AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
      AND e.household_id = NEW.household_id AND e.owner_id = NEW.owner_id
      AND e.share_scope = 'private' AND e.deleted_at IS NULL
      AND b.household_id = NEW.household_id AND b.owner_id = NEW.owner_id AND b.storage_state = 'present'
  )
)
BEGIN SELECT RAISE(ABORT, 'confirmed return deadline requires exact dates and active private evidence'); END;
