-- Scan verdicts are append-only evidence. Artifact metadata carries only the
-- latest safe state; detailed scanner output and source bytes are never kept.
CREATE TABLE artifact_scan_evidence (
  scan_id TEXT PRIMARY KEY,
  artifact_id TEXT NOT NULL REFERENCES source_artifacts(artifact_id),
  household_id TEXT NOT NULL REFERENCES households(household_id),
  owner_id TEXT NOT NULL,
  content_sha256 TEXT NOT NULL CHECK (length(content_sha256) = 64),
  engine_id TEXT NOT NULL CHECK (engine_id GLOB '[a-z]*'),
  engine_version TEXT NOT NULL CHECK (length(engine_version) BETWEEN 1 AND 128),
  signature_version TEXT NOT NULL CHECK (length(signature_version) BETWEEN 1 AND 128),
  verdict TEXT NOT NULL CHECK (verdict IN ('clean', 'quarantined', 'unsupported', 'failed')),
  detail_code TEXT NOT NULL CHECK (detail_code GLOB '[a-z0-9_]*' AND length(detail_code) BETWEEN 1 AND 64),
  scanned_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id)
);
CREATE INDEX artifact_scan_history ON artifact_scan_evidence(household_id, owner_id, artifact_id, scanned_at);

CREATE TRIGGER artifact_scan_evidence_matches_artifact BEFORE INSERT ON artifact_scan_evidence
WHEN NOT EXISTS (
  SELECT 1 FROM source_artifacts a JOIN entity_registry e ON e.entity_ref = a.entity_ref
  WHERE a.artifact_id = NEW.artifact_id AND a.content_sha256 = NEW.content_sha256
    AND e.household_id = NEW.household_id AND e.owner_id = NEW.owner_id AND e.share_scope = 'private'
)
BEGIN SELECT RAISE(ABORT, 'artifact scan evidence scope mismatch'); END;

CREATE TRIGGER artifact_scan_status_requires_evidence BEFORE UPDATE OF malware_scan_status ON source_artifacts
WHEN NEW.malware_scan_status != OLD.malware_scan_status AND NOT EXISTS (
  SELECT 1 FROM artifact_scan_evidence s WHERE s.artifact_id = NEW.artifact_id
    AND s.household_id = (SELECT household_id FROM entity_registry WHERE entity_ref = NEW.entity_ref)
    AND s.owner_id = (SELECT owner_id FROM entity_registry WHERE entity_ref = NEW.entity_ref)
    AND s.content_sha256 = NEW.content_sha256 AND s.verdict = NEW.malware_scan_status
)
BEGIN SELECT RAISE(ABORT, 'artifact scan status requires matching scan evidence'); END;

CREATE TRIGGER artifact_scan_evidence_identity BEFORE UPDATE ON artifact_scan_evidence
BEGIN SELECT RAISE(ABORT, 'artifact scan evidence is append-only'); END;
CREATE TRIGGER artifact_scan_evidence_delete BEFORE DELETE ON artifact_scan_evidence
BEGIN SELECT RAISE(ABORT, 'artifact scan evidence is append-only'); END;
