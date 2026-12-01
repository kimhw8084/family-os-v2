-- Preserve every authorized source reference while keeping repeated explicit
-- Amazon order identities from creating duplicate household purchase records.
-- Only the merchant-issued reference fingerprint is stored in clear text.
CREATE TABLE purchase_order_identity_claims (
  household_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  source_order_reference_sha256 TEXT NOT NULL CHECK (
    length(source_order_reference_sha256) = 64 AND source_order_reference_sha256 NOT GLOB '*[^a-f0-9]*'
  ),
  order_ref TEXT NOT NULL UNIQUE REFERENCES purchase_orders(order_ref),
  claimed_at TEXT NOT NULL,
  PRIMARY KEY (household_id, owner_id, source_order_reference_sha256),
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id)
);

-- Adopt only unambiguous identities already present at migration time. Existing
-- duplicate rows remain visible and are never silently selected as canonical.
INSERT INTO purchase_order_identity_claims
  (household_id, owner_id, source_order_reference_sha256, order_ref, claimed_at)
SELECT household_id, owner_id, source_order_reference_sha256, MIN(order_ref), MIN(created_at)
FROM purchase_orders
WHERE source_order_reference_sha256 IS NOT NULL
GROUP BY household_id, owner_id, source_order_reference_sha256
HAVING COUNT(*) = 1;

CREATE TABLE purchase_order_source_refs (
  source_ref_id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  order_ref TEXT NOT NULL REFERENCES purchase_orders(order_ref),
  source_artifact_id TEXT NOT NULL REFERENCES source_artifacts(artifact_id),
  source_order_reference_sha256 TEXT CHECK (
    source_order_reference_sha256 IS NULL OR
    (length(source_order_reference_sha256) = 64 AND source_order_reference_sha256 NOT GLOB '*[^a-f0-9]*')
  ),
  match_state TEXT NOT NULL CHECK (match_state IN ('primary', 'duplicate', 'conflicting', 'ambiguous')),
  created_at TEXT NOT NULL,
  UNIQUE (household_id, owner_id, order_ref, source_artifact_id),
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id)
);
CREATE INDEX purchase_order_source_refs_order ON purchase_order_source_refs(household_id, owner_id, order_ref, created_at);
CREATE INDEX purchase_order_source_refs_artifact ON purchase_order_source_refs(household_id, owner_id, source_artifact_id);

-- Existing orders always retain the source artifact from their import review.
INSERT INTO purchase_order_source_refs
  (source_ref_id, household_id, owner_id, order_ref, source_artifact_id, source_order_reference_sha256, match_state, created_at)
SELECT lower(hex(randomblob(16))), po.household_id, po.owner_id, po.order_ref, pr.source_artifact_id,
       po.source_order_reference_sha256, 'primary', po.created_at
FROM purchase_orders po
JOIN purchase_import_reviews pr ON pr.review_ref = po.review_ref
WHERE NOT EXISTS (
  SELECT 1 FROM purchase_order_source_refs sr
  WHERE sr.household_id = po.household_id AND sr.owner_id = po.owner_id
    AND sr.order_ref = po.order_ref AND sr.source_artifact_id = pr.source_artifact_id
);

CREATE TRIGGER purchase_order_identity_claim_scope_insert BEFORE INSERT ON purchase_order_identity_claims
WHEN NOT EXISTS (
  SELECT 1 FROM purchase_orders po
  JOIN entity_registry e ON e.entity_ref = po.order_ref
  WHERE po.order_ref = NEW.order_ref AND po.household_id = NEW.household_id AND po.owner_id = NEW.owner_id
    AND po.source_order_reference_sha256 = NEW.source_order_reference_sha256
    AND e.household_id = NEW.household_id AND e.owner_id = NEW.owner_id
    AND e.share_scope = 'private' AND e.deleted_at IS NULL
)
BEGIN SELECT RAISE(ABORT, 'purchase identity claim must match a private owner-scoped order'); END;
CREATE TRIGGER purchase_order_identity_claim_no_update BEFORE UPDATE ON purchase_order_identity_claims
BEGIN SELECT RAISE(ABORT, 'purchase identity claims are append-only'); END;
CREATE TRIGGER purchase_order_identity_claim_no_delete BEFORE DELETE ON purchase_order_identity_claims
BEGIN SELECT RAISE(ABORT, 'purchase identity claims are append-only'); END;

CREATE TRIGGER purchase_order_source_ref_scope_insert BEFORE INSERT ON purchase_order_source_refs
WHEN NOT EXISTS (
  SELECT 1 FROM purchase_orders po
  JOIN entity_registry oe ON oe.entity_ref = po.order_ref
  JOIN source_artifacts a ON a.artifact_id = NEW.source_artifact_id
  JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
  WHERE po.order_ref = NEW.order_ref
    AND po.household_id = NEW.household_id AND po.owner_id = NEW.owner_id
    AND ae.household_id = NEW.household_id AND ae.owner_id = NEW.owner_id
    AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
    AND oe.household_id = NEW.household_id AND oe.owner_id = NEW.owner_id
    AND oe.share_scope = 'private' AND oe.deleted_at IS NULL
    AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
    AND (NEW.source_order_reference_sha256 IS NULL OR po.source_order_reference_sha256 = NEW.source_order_reference_sha256)
)
BEGIN SELECT RAISE(ABORT, 'purchase source reference must match clean private owner evidence'); END;
CREATE TRIGGER purchase_order_source_ref_no_update BEFORE UPDATE ON purchase_order_source_refs
BEGIN SELECT RAISE(ABORT, 'purchase source references are append-only'); END;
CREATE TRIGGER purchase_order_source_ref_no_delete BEFORE DELETE ON purchase_order_source_refs
BEGIN SELECT RAISE(ABORT, 'purchase source references are append-only'); END;
