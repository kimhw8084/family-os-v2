# Issuer source coverage and unchanged replay, v74

## Result

The isolated candidate ran the issuer worker against 240 synthetic card records using current allowlisted public issuer sources. It created 240 encrypted stores, closed and reopened each store, and read back 1,774 benefit drafts and 310 source snapshots. Of 339 source attempts, 310 succeeded and 29 failed closed. The successful sources were 277/306 catalog candidates and 33/33 issuer-linked term sources. Twenty of 240 products had no successful source.

The corrected harness replayed each of the 310 successful request/redirect sequences once. All 310 replays were unchanged across the 220 products that had at least one successful source. This is an idempotency result against captured response bytes; it does not qualify source completeness, accuracy, or freshness.

The worker matched passages for 1,094/1,774 benefit outlines on 178/240 products. It produced 6,364 structured candidate values across 2,903/39,028 candidate-bearing slots (7.44%). This percentage is not semantic completeness: the denominator includes fields that may not apply to a given benefit. Five product-variant groups remain unresolved.

Only 4/1,774 benefits have an effective-from candidate, 12/1,774 an effective-to candidate, and 5/1,774 an enrollment-deadline candidate. Of 406 fresh comparable reward-rate candidates, 3 are explicitly dated and 403 are undated. The 41 public welcome-offer candidates have no explicit offer dates and all have unknown account applicability. Personal applicability remains unknown for all 1,774 benefit drafts.

## Automatic work and owner effort

The worker automatically created and persisted the benefit review drafts and source snapshots. The fixture reports zero manual record-creation actions and zero owner interactions because its card records were pre-seeded. No household baseline, owner time, time saved, precision, or recall was measured. No financial or merchant action was submitted.

## Source failures

The 29 failed attempts were 10 HTTP-status failures, 13 exact-product mismatch failures, 5 blocked redirects, and 1 unsupported response type. They remain explicit in the sanitized aggregate. Product identity guards remain in force; no match threshold was relaxed.

## Evidence and limits

Sanitized aggregate: `evidence/logs/a1-w1-issuer-source-coverage-all-240-v74-2026-12-13.json`.

This is synthetic engineering qualification with public sources. It is not live household coverage, cardholder applicability, independent source accuracy review, or evidence of money saved. Stable production and R0 status are unchanged.
