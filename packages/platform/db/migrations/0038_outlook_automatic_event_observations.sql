-- Automatic lifecycle event evidence is a distinct owner consent. Existing
-- Outlook connections remain opted out and must accept the current disclosure.
ALTER TABLE outlook_disclosure_consents
  ADD COLUMN automatic_event_observations INTEGER NOT NULL DEFAULT 0
    CHECK (automatic_event_observations IN (0, 1));

-- A mailbox-to-Amazon account assertion is required before cross-message
-- event correlation. This is an owner label, never a provider verification.
CREATE TABLE outlook_amazon_account_mappings (
  mapping_ref TEXT PRIMARY KEY,
  connector_id TEXT NOT NULL REFERENCES outlook_connector_credentials(connector_id),
  source_account_id TEXT NOT NULL REFERENCES source_accounts(source_account_id),
  household_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  amazon_account_label TEXT NOT NULL CHECK (length(trim(amazon_account_label)) BETWEEN 1 AND 80),
  state TEXT NOT NULL CHECK (state IN ('active', 'revoked')),
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  CHECK ((state = 'active' AND revoked_at IS NULL) OR (state = 'revoked' AND revoked_at IS NOT NULL))
);
CREATE UNIQUE INDEX outlook_amazon_mapping_one_active
  ON outlook_amazon_account_mappings(household_id, owner_id, source_account_id) WHERE state = 'active';

CREATE TRIGGER outlook_amazon_mapping_owner_scope BEFORE INSERT ON outlook_amazon_account_mappings
WHEN NEW.state != 'active' OR NEW.revoked_at IS NOT NULL OR NOT EXISTS (
  SELECT 1 FROM outlook_connector_credentials credential
  JOIN source_connectors connector ON connector.connector_id = credential.connector_id
  JOIN source_accounts account ON account.source_account_id = credential.source_account_id
  JOIN entity_registry ce ON ce.entity_ref = connector.entity_ref
  JOIN entity_registry ae ON ae.entity_ref = account.entity_ref
  WHERE credential.connector_id = NEW.connector_id AND credential.source_account_id = NEW.source_account_id
    AND credential.household_id = NEW.household_id AND credential.owner_id = NEW.owner_id
    AND credential.status = 'connected' AND connector.status NOT IN ('revoked', 'blocked')
    AND account.enabled = 1 AND ce.household_id = NEW.household_id AND ce.owner_id = NEW.owner_id
    AND ce.share_scope = 'private' AND ce.deleted_at IS NULL AND ae.household_id = NEW.household_id
    AND ae.owner_id = NEW.owner_id AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
    AND EXISTS (SELECT 1 FROM outlook_disclosure_consents d WHERE d.connector_id = NEW.connector_id
      AND d.household_id = NEW.household_id AND d.owner_id = NEW.owner_id
      AND d.disclosure_version = 'microsoft-graph-mail-read-v2' AND d.automatic_event_observations = 1
      AND d.disclosure_consent_id = (SELECT latest.disclosure_consent_id FROM outlook_disclosure_consents latest
        WHERE latest.connector_id = d.connector_id AND latest.household_id = d.household_id AND latest.owner_id = d.owner_id
        ORDER BY latest.accepted_at DESC, latest.disclosure_consent_id DESC LIMIT 1))
    AND EXISTS (SELECT 1 FROM consents c WHERE c.resource_ref = connector.entity_ref
      AND c.household_id = NEW.household_id AND c.user_id = NEW.owner_id
      AND c.consent_type = 'source_connector' AND c.revoked_at IS NULL)
)
BEGIN SELECT RAISE(ABORT, 'Outlook Amazon account mapping owner scope mismatch'); END;

CREATE TRIGGER outlook_amazon_mapping_identity_immutable BEFORE UPDATE ON outlook_amazon_account_mappings
WHEN NEW.mapping_ref != OLD.mapping_ref OR NEW.connector_id != OLD.connector_id OR NEW.source_account_id != OLD.source_account_id OR
  NEW.household_id != OLD.household_id OR NEW.owner_id != OLD.owner_id OR NEW.created_at != OLD.created_at OR
  OLD.state != 'active' OR NEW.state != 'revoked' OR NEW.revoked_at IS NULL
BEGIN SELECT RAISE(ABORT, 'Outlook Amazon account mapping identity is immutable'); END;

CREATE TRIGGER outlook_amazon_mapping_no_delete BEFORE DELETE ON outlook_amazon_account_mappings
BEGIN SELECT RAISE(ABORT, 'Outlook Amazon account mappings are retained'); END;

CREATE TABLE outlook_automatic_event_observations (
  import_batch_id TEXT PRIMARY KEY REFERENCES outlook_message_imports(import_batch_id),
  household_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  candidate_kind TEXT NOT NULL CHECK (candidate_kind IN ('amazon_message_event_candidate', 'carrier_return_receipt_candidate')),
  state TEXT NOT NULL CHECK (state IN ('captured_unverified', 'blocked', 'paused')),
  detail_code TEXT CHECK (detail_code IS NULL OR (length(detail_code) BETWEEN 1 AND 64 AND detail_code NOT GLOB '*[^a-z0-9_]*')),
  source_artifact_id TEXT REFERENCES source_artifacts(artifact_id),
  correlation_state TEXT NOT NULL DEFAULT 'not_checked'
    CHECK (correlation_state IN ('not_checked', 'missing_reference', 'unmatched', 'ambiguous', 'matched_unverified')),
  matched_order_ref TEXT REFERENCES purchase_orders(order_ref),
  return_package_correlation_state TEXT NOT NULL DEFAULT 'not_checked'
    CHECK (return_package_correlation_state IN ('not_checked', 'missing_order', 'no_package', 'tracking_unknown', 'ambiguous', 'tracking_mismatch', 'matched_unverified')),
  matched_return_package_ref TEXT REFERENCES purchase_return_packages(package_ref),
  source_trust TEXT NOT NULL DEFAULT 'unverified' CHECK (source_trust = 'unverified'),
  coverage_status TEXT NOT NULL DEFAULT 'unknown' CHECK (coverage_status = 'unknown'),
  canonical_effects INTEGER NOT NULL DEFAULT 0 CHECK (canonical_effects = 0),
  updated_at TEXT NOT NULL,
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  CHECK ((state = 'captured_unverified' AND source_artifact_id IS NOT NULL AND detail_code IS NULL) OR
         (state IN ('blocked', 'paused') AND source_artifact_id IS NULL AND detail_code IS NOT NULL)),
  CHECK ((correlation_state = 'matched_unverified') = (matched_order_ref IS NOT NULL)),
  CHECK ((return_package_correlation_state = 'matched_unverified') = (matched_return_package_ref IS NOT NULL))
);
CREATE INDEX outlook_event_owner_recent ON outlook_automatic_event_observations(household_id, owner_id, updated_at DESC);
CREATE INDEX outlook_event_correlation_due ON outlook_automatic_event_observations(correlation_state, return_package_correlation_state, updated_at);

CREATE TRIGGER outlook_event_owner_scope BEFORE INSERT ON outlook_automatic_event_observations
WHEN NOT EXISTS (
  SELECT 1 FROM outlook_message_imports m
  JOIN outlook_connector_credentials credential ON credential.source_account_id = m.source_account_id
  JOIN source_connectors connector ON connector.connector_id = credential.connector_id
  JOIN source_accounts account ON account.source_account_id = m.source_account_id
  JOIN entity_registry ce ON ce.entity_ref = connector.entity_ref
  JOIN entity_registry ae ON ae.entity_ref = account.entity_ref
  JOIN import_batches b ON b.import_batch_id = m.import_batch_id
  JOIN entity_registry be ON be.entity_ref = b.entity_ref
  WHERE m.import_batch_id = NEW.import_batch_id AND m.household_id = NEW.household_id AND m.owner_id = NEW.owner_id
    AND m.state = 'preview' AND credential.household_id = NEW.household_id AND credential.owner_id = NEW.owner_id
    AND credential.status = 'connected' AND connector.status NOT IN ('revoked', 'blocked') AND account.enabled = 1
    AND ce.household_id = NEW.household_id AND ce.owner_id = NEW.owner_id AND ce.share_scope = 'private' AND ce.deleted_at IS NULL
    AND ae.household_id = NEW.household_id AND ae.owner_id = NEW.owner_id AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
    AND be.household_id = NEW.household_id AND be.owner_id = NEW.owner_id AND be.share_scope = 'private' AND be.deleted_at IS NULL
    AND EXISTS (SELECT 1 FROM outlook_disclosure_consents d WHERE d.connector_id = credential.connector_id
      AND d.household_id = NEW.household_id AND d.owner_id = NEW.owner_id
      AND d.disclosure_version = 'microsoft-graph-mail-read-v2' AND d.automatic_event_observations = 1
      AND d.disclosure_consent_id = (SELECT latest.disclosure_consent_id FROM outlook_disclosure_consents latest
        WHERE latest.connector_id = d.connector_id AND latest.household_id = d.household_id AND latest.owner_id = d.owner_id
        ORDER BY latest.accepted_at DESC, latest.disclosure_consent_id DESC LIMIT 1))
    AND EXISTS (SELECT 1 FROM consents c WHERE c.resource_ref = connector.entity_ref
      AND c.household_id = NEW.household_id AND c.user_id = NEW.owner_id
      AND c.consent_type = 'source_connector' AND c.revoked_at IS NULL)
)
BEGIN SELECT RAISE(ABORT, 'Outlook event observation owner scope or consent mismatch'); END;

CREATE TRIGGER outlook_event_artifact_scope_insert BEFORE INSERT ON outlook_automatic_event_observations
WHEN NEW.source_artifact_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM outlook_message_imports m JOIN source_artifacts a ON a.artifact_id = NEW.source_artifact_id
  JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
  WHERE m.import_batch_id = NEW.import_batch_id AND a.import_batch_id = NEW.import_batch_id
    AND a.source_account_id = m.source_account_id AND a.malware_scan_status = 'clean'
    AND a.retention_state IN ('active', 'retained') AND ae.household_id = NEW.household_id
    AND ae.owner_id = NEW.owner_id AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
)
BEGIN SELECT RAISE(ABORT, 'Outlook event artifact scope mismatch'); END;

CREATE TRIGGER outlook_event_identity_immutable BEFORE UPDATE ON outlook_automatic_event_observations
WHEN NEW.import_batch_id != OLD.import_batch_id OR NEW.household_id != OLD.household_id OR NEW.owner_id != OLD.owner_id OR
  NEW.candidate_kind != OLD.candidate_kind OR NEW.source_trust != OLD.source_trust OR
  NEW.coverage_status != OLD.coverage_status OR NEW.canonical_effects != OLD.canonical_effects
BEGIN SELECT RAISE(ABORT, 'Outlook event observation identity is immutable'); END;

CREATE TRIGGER outlook_event_artifact_scope_update BEFORE UPDATE ON outlook_automatic_event_observations
WHEN NEW.source_artifact_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM outlook_message_imports m JOIN source_artifacts a ON a.artifact_id = NEW.source_artifact_id
  JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
  WHERE m.import_batch_id = NEW.import_batch_id AND a.import_batch_id = NEW.import_batch_id
    AND a.source_account_id = m.source_account_id AND a.malware_scan_status = 'clean'
    AND a.retention_state IN ('active', 'retained') AND ae.household_id = NEW.household_id
    AND ae.owner_id = NEW.owner_id AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
)
BEGIN SELECT RAISE(ABORT, 'Outlook event artifact scope mismatch'); END;

CREATE TRIGGER outlook_event_order_match_scope_insert BEFORE INSERT ON outlook_automatic_event_observations
WHEN NEW.matched_order_ref IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM purchase_orders o JOIN entity_registry e ON e.entity_ref = o.order_ref
  JOIN outlook_message_imports m ON m.import_batch_id = NEW.import_batch_id
  JOIN outlook_amazon_account_mappings mapping ON mapping.source_account_id = m.source_account_id
    AND mapping.household_id = NEW.household_id AND mapping.owner_id = NEW.owner_id AND mapping.state = 'active'
  WHERE o.order_ref = NEW.matched_order_ref AND o.household_id = NEW.household_id AND o.owner_id = NEW.owner_id
    AND o.review_state IN ('pending_review', 'confirmed') AND e.share_scope = 'private' AND e.deleted_at IS NULL
)
BEGIN SELECT RAISE(ABORT, 'Outlook event order match scope mismatch'); END;

CREATE TRIGGER outlook_event_order_match_scope_update BEFORE UPDATE ON outlook_automatic_event_observations
WHEN NEW.matched_order_ref IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM purchase_orders o JOIN entity_registry e ON e.entity_ref = o.order_ref
  JOIN outlook_message_imports m ON m.import_batch_id = NEW.import_batch_id
  JOIN outlook_amazon_account_mappings mapping ON mapping.source_account_id = m.source_account_id
    AND mapping.household_id = NEW.household_id AND mapping.owner_id = NEW.owner_id AND mapping.state = 'active'
  WHERE o.order_ref = NEW.matched_order_ref AND o.household_id = NEW.household_id AND o.owner_id = NEW.owner_id
    AND o.review_state IN ('pending_review', 'confirmed') AND e.share_scope = 'private' AND e.deleted_at IS NULL
)
BEGIN SELECT RAISE(ABORT, 'Outlook event order match scope mismatch'); END;

CREATE TRIGGER outlook_event_package_match_scope_insert BEFORE INSERT ON outlook_automatic_event_observations
WHEN NEW.matched_return_package_ref IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM purchase_return_packages p JOIN entity_registry e ON e.entity_ref = p.package_ref
  JOIN outlook_message_imports m ON m.import_batch_id = NEW.import_batch_id
  JOIN outlook_amazon_account_mappings mapping ON mapping.source_account_id = m.source_account_id
    AND mapping.household_id = NEW.household_id AND mapping.owner_id = NEW.owner_id AND mapping.state = 'active'
  WHERE p.package_ref = NEW.matched_return_package_ref AND p.household_id = NEW.household_id AND p.owner_id = NEW.owner_id
    AND p.state != 'superseded' AND e.share_scope = 'private' AND e.deleted_at IS NULL
)
BEGIN SELECT RAISE(ABORT, 'Outlook event package match scope mismatch'); END;

CREATE TRIGGER outlook_event_package_match_scope_update BEFORE UPDATE ON outlook_automatic_event_observations
WHEN NEW.matched_return_package_ref IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM purchase_return_packages p JOIN entity_registry e ON e.entity_ref = p.package_ref
  JOIN outlook_message_imports m ON m.import_batch_id = NEW.import_batch_id
  JOIN outlook_amazon_account_mappings mapping ON mapping.source_account_id = m.source_account_id
    AND mapping.household_id = NEW.household_id AND mapping.owner_id = NEW.owner_id AND mapping.state = 'active'
  WHERE p.package_ref = NEW.matched_return_package_ref AND p.household_id = NEW.household_id AND p.owner_id = NEW.owner_id
    AND p.state != 'superseded' AND e.share_scope = 'private' AND e.deleted_at IS NULL
)
BEGIN SELECT RAISE(ABORT, 'Outlook event package match scope mismatch'); END;

CREATE TRIGGER outlook_event_no_delete BEFORE DELETE ON outlook_automatic_event_observations
BEGIN SELECT RAISE(ABORT, 'Outlook event observations are retained'); END;

CREATE TRIGGER outlook_event_pause_on_disclosure_change AFTER INSERT ON outlook_disclosure_consents
WHEN NEW.disclosure_version != 'microsoft-graph-mail-read-v2' OR NEW.automatic_event_observations = 0
BEGIN
  UPDATE outlook_automatic_event_observations SET state = 'paused', detail_code = 'owner_automation_consent_changed',
    source_artifact_id = NULL, correlation_state = 'not_checked', matched_order_ref = NULL,
    return_package_correlation_state = 'not_checked', matched_return_package_ref = NULL, updated_at = NEW.accepted_at
  WHERE household_id = NEW.household_id AND owner_id = NEW.owner_id AND import_batch_id IN (
    SELECT m.import_batch_id FROM outlook_message_imports m JOIN outlook_connector_credentials c ON c.source_account_id = m.source_account_id
    WHERE c.connector_id = NEW.connector_id
  ) AND state IN ('captured_unverified', 'blocked');
  UPDATE outlook_amazon_account_mappings SET state = 'revoked', revoked_at = NEW.accepted_at
  WHERE connector_id = NEW.connector_id AND household_id = NEW.household_id AND owner_id = NEW.owner_id AND state = 'active';
END;

CREATE TRIGGER outlook_mapping_revoke_detaches_matches AFTER UPDATE OF state ON outlook_amazon_account_mappings
WHEN OLD.state = 'active' AND NEW.state = 'revoked'
BEGIN
  UPDATE outlook_automatic_event_observations SET correlation_state = 'unmatched', matched_order_ref = NULL,
    return_package_correlation_state = CASE WHEN candidate_kind = 'carrier_return_receipt_candidate' THEN 'missing_order' ELSE 'not_checked' END,
    matched_return_package_ref = NULL, updated_at = NEW.revoked_at
  WHERE import_batch_id IN (SELECT import_batch_id FROM outlook_message_imports WHERE source_account_id = NEW.source_account_id)
    AND household_id = NEW.household_id AND owner_id = NEW.owner_id AND state = 'captured_unverified';
END;

DROP TRIGGER outlook_automatic_review_pause_on_disclosure_change;
CREATE TRIGGER outlook_automatic_review_pause_on_disclosure_change
AFTER INSERT ON outlook_disclosure_consents
WHEN NEW.disclosure_version != 'microsoft-graph-mail-read-v2' OR NEW.automatic_purchase_reviews = 0
BEGIN
  UPDATE outlook_automatic_purchase_reviews SET state = 'paused', detail_code = 'owner_automation_consent_changed',
    review_ref = NULL, next_retry_at = NULL, updated_at = NEW.accepted_at
  WHERE household_id = NEW.household_id AND owner_id = NEW.owner_id
    AND import_batch_id IN (SELECT m.import_batch_id FROM outlook_message_imports m
      JOIN outlook_connector_credentials c ON c.source_account_id = m.source_account_id WHERE c.connector_id = NEW.connector_id)
    AND state IN ('blocked', 'created_pending_review');
END;
