-- A compact, non-sensitive state hint lets command handlers create a review
-- action without decrypting or projecting a retailer's private item payload.
-- Imported dates remain unverified; absent dates remain explicitly unknown.
ALTER TABLE purchase_order_items
  ADD COLUMN deadline_review_status TEXT NOT NULL DEFAULT 'unknown'
    CHECK (deadline_review_status IN ('unknown', 'unverified', 'stale', 'disputed', 'confirmed'));
