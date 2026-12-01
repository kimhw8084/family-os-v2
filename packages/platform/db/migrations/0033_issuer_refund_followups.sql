-- Private, append-only contact history for unresolved refunds linked to a closed card.
-- Case references and free-form notes are encrypted; routing metadata stays opaque.
CREATE TABLE issuer_refund_followup_events (
  event_ref TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  refund_record_ref TEXT NOT NULL,
  client_action_id TEXT NOT NULL,
  encrypted_payload_json TEXT NOT NULL CHECK (
    json_valid(encrypted_payload_json) AND
    json_type(encrypted_payload_json) = 'object' AND
    json_type(encrypted_payload_json, '$.version') IS 'integer' AND
    json_extract(encrypted_payload_json, '$.version') IS 1 AND
    json_extract(encrypted_payload_json, '$.algorithm') IS 'A256GCM' AND
    json_type(encrypted_payload_json, '$.keyId') IS 'text' AND
    json_type(encrypted_payload_json, '$.nonce') IS 'text' AND
    json_type(encrypted_payload_json, '$.ciphertext') IS 'text' AND
    json_type(encrypted_payload_json, '$.tag') IS 'text' AND
    json_remove(encrypted_payload_json, '$.version', '$.algorithm', '$.keyId', '$.nonce', '$.ciphertext', '$.tag') = '{}'
  ),
  created_at TEXT NOT NULL,
  UNIQUE (household_id, owner_id, client_action_id),
  FOREIGN KEY (household_id, owner_id) REFERENCES household_memberships(household_id, user_id),
  FOREIGN KEY (household_id, refund_record_ref, owner_id) REFERENCES entity_registry(household_id, entity_ref, owner_id)
);

CREATE INDEX issuer_refund_followup_events_owner_ref
  ON issuer_refund_followup_events(household_id, owner_id, refund_record_ref, created_at, event_ref);

CREATE TRIGGER issuer_refund_followup_events_no_update BEFORE UPDATE ON issuer_refund_followup_events
BEGIN SELECT RAISE(ABORT, 'issuer refund follow-up events are append-only'); END;

CREATE TRIGGER issuer_refund_followup_events_no_delete BEFORE DELETE ON issuer_refund_followup_events
BEGIN SELECT RAISE(ABORT, 'issuer refund follow-up events are append-only'); END;
