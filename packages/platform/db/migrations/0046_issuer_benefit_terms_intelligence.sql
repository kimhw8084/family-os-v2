-- Public issuer-page snapshots are structured, source-linked evidence candidates.
-- They never establish personalized account eligibility or owner-confirmed terms.
CREATE TABLE issuer_benefit_source_state (
  source_id TEXT PRIMARY KEY,
  issuer_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  source_url TEXT NOT NULL,
  last_attempt_at TEXT,
  last_success_at TEXT,
  next_attempt_at TEXT NOT NULL,
  last_content_sha256 TEXT,
  last_error_code TEXT,
  updated_at TEXT NOT NULL,
  CHECK (length(source_id) = 64),
  CHECK (last_content_sha256 IS NULL OR length(last_content_sha256) = 64)
);
CREATE INDEX issuer_benefit_source_due
  ON issuer_benefit_source_state(next_attempt_at, issuer_id, product_id);

CREATE TABLE issuer_benefit_term_snapshots (
  snapshot_id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES issuer_benefit_source_state(source_id),
  issuer_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  source_url TEXT NOT NULL,
  content_sha256 TEXT NOT NULL,
  captured_at TEXT NOT NULL,
  source_as_of TEXT,
  parser_version TEXT NOT NULL,
  structured_terms_json TEXT NOT NULL CHECK (json_valid(structured_terms_json)),
  UNIQUE(source_id, content_sha256),
  CHECK (length(content_sha256) = 64),
  CHECK (source_as_of IS NULL OR length(source_as_of) = 10)
);
CREATE INDEX issuer_benefit_terms_product
  ON issuer_benefit_term_snapshots(issuer_id, product_id, captured_at DESC, source_id);
