# W1 issuer-credit batch review — 2026-12-06

## Behavior

In the isolated W1 candidate, exact statement-credit candidates are grouped only when they match the same owner-confirmed benefit and the same issuer descriptor. The owner can confirm the listed group with one explicit action or keep using the per-credit action. Amount, date, descriptor, source, and the warning that eligibility remains unknown are visible. The group action does not infer a reset cadence or change provider coverage.

Each write uses the existing owner-scoped benefit-use API, including its source-observation and competing-match rechecks. Writes are sequential and idempotent. Successful observations disappear from the candidate list. A failed observation remains available for review and retry with its stable action ID.

## Synthetic effort and recovery measurement

The fixture has four exact USD 7.00 credits across four dates under one synthetic benefit and descriptor. One group confirmation records all four, reducing the confirmation count from four to one (75% fewer confirmation clicks for this case). This does not include the earlier source/benefit confirmation and is not an elapsed-time measurement.

The browser injects one transient 422. Three writes persist, the rejected observation remains visible, and its next attempt reuses the same client action ID. The final persisted set contains four unique use records. The independent integer-cent oracle leaves USD 3.00 from a USD 10.00 monthly allowance in the current period. The test does not mark issuer eligibility known.

## Qualification

- `tests/e2e/wallet-benefit-issuer-candidates.spec.mjs` passes the focused scenario in Chromium desktop/mobile and WebKit desktop/mobile (**4/4**).
- Axe reports zero violations in the issuer-review region.
- Captures: `evidence/screens/wallet-benefit-credit-batch-{chromium,webkit}-{desktop,mobile}.png` and `evidence/screens/wallet-benefit-credit-batch-partial-{chromium,webkit}-{desktop,mobile}.png`.
- Logs: `evidence/logs/w1-benefit-credit-batch-e2e-four-profile-2026-12-06.log`, `evidence/logs/w1-benefit-credit-batch-typecheck-2026-12-06.log`, `evidence/logs/w1-benefit-credit-batch-unit-2026-12-06.log`, and `evidence/logs/w1-benefit-credit-batch-build-2026-12-06.log`.
- Capture checksums: `evidence/implementation/w1-benefit-credit-batch-review.sha256`.

This is a synthetic, isolated candidate result. The production release remains unchanged; no live issuer data, matching accuracy, source coverage, household effort, or time saved is established.
