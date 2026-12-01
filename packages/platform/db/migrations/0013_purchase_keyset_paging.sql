-- Stable owner-scoped keyset cursors for review, order and unit histories.
CREATE INDEX purchase_reviews_owner_cursor
  ON purchase_import_reviews(household_id, owner_id, created_at DESC, review_ref DESC);

CREATE INDEX purchase_orders_owner_cursor
  ON purchase_orders(review_ref, household_id, owner_id, ordinal, order_ref);

CREATE INDEX purchase_items_owner_cursor
  ON purchase_order_items(order_ref, household_id, owner_id, ordinal, item_ref);
