-- Preserve which allowlisted issuer product page disclosed a linked terms source.
ALTER TABLE issuer_benefit_source_state ADD COLUMN discovered_from_url TEXT;
