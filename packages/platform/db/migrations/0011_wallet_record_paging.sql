-- Immutable owner-scoped keyset order for complete wallet history traversal.
CREATE INDEX wallet_records_owner_created_page
  ON wallet_records(household_id, owner_id, created_at DESC, record_ref DESC);

CREATE INDEX wallet_records_owner_type_created_page
  ON wallet_records(household_id, owner_id, record_type, created_at DESC, record_ref DESC);
