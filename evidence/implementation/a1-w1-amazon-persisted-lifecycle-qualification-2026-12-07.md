# Amazon persisted lifecycle qualification — 2026-12-07

## Scope and data class

This is candidate-only engineering evidence from two authored synthetic fixture sets: `familyos-amazon-mail-independent-v7` and `familyos-amazon-email-template-expansion-v1`. Both declare source coverage `unknown`. No household mailbox, card, order, transaction, or live provider data was used. Production, OAuth settings, and all nine R0 gate states remain unchanged.

## Parser and normalization measurement

| Measure | Result | Interpretation |
| --- | ---: | --- |
| Synthetic messages | 26 | 21 from the independent v7 set plus 5 template-expansion cases |
| Intended order cases | 12 | Fixture workflow labels |
| Candidate classification / expected facts / expected reasons | 26/26 | Agreement with authored synthetic oracles only |
| Candidate precision / recall | 100% / 100% | Fixture-set rates, not estimates of live-mail accuracy |
| Persisted order-review candidates | 11 | Parser recognized order candidates passed into the worker path |
| Automatically observed orders | 8 | Exact identity/fact policy eligible; still unverified and pending review |
| Normalized record values present | 174/417 (41.7%) | Across 11 normalized orders; value presence does not prove correctness |
| Eligible-order values present | 156/343 (45.5%) | Across 8 eligible orders and 13 item units |
| Estimated order confirmations / known item choices | 3 / 15 | Parser-policy estimates; neither is measured household effort |
| Source coverage | Unknown | Fixtures cannot establish mailbox coverage |

Explicitly unknown or conflicting values remain exceptions. An estimated arrival or generic return-window phrase does not become an item delivery date or return deadline.

## SQLite worker and replay

The integration test uses the Gmail service code with a synthetic provider client and owner fixture, bounded paging, a private SQLite fixture database, encrypted preview/artifact repositories, and a synthetic clean-scanner response.

| Persisted behavior | Result |
| --- | ---: |
| Message imports | 26/26 |
| Order-review candidate rows | 11 |
| Automatically observed orders | 8 |
| Parsed order/lifecycle event candidates captured | 21/21 |
| Private evidence artifacts and clean scan calls | 21 / 21 |
| Exact cross-message matches in this isolated corpus | 0 |
| Replay duplicate messages | 26/26 |
| Additional import/review/event/artifact rows after replay | 0 |
| Return intents created by ingestion | 0 |

The zero cross-message-match count is expected: this isolated fixture set does not seed canonical matching orders. It is not evidence that lifecycle reconciliation is unavailable. The separate Gmail/database integration in `tests/platform/gmail-oauth.test.mjs` creates an order review, imports later exact-order/ASIN return evidence, persists `matched_unverified` correlation, exposes two unverified return-date candidates in Return Mode after the owner chooses the item outcome, creates no merchant action, and deduplicates replay. That positive path remains synthetic and explicitly owner-controlled.

Refund-to-wallet/bonus effects are qualified separately by the synthetic persisted refund reconciliation evidence in `evidence/implementation/a1-w1-issuer-freshness-refund-reconciliation-2026-12-07.md`; this fixture run does not claim a linked household refund.

## Demonstrated retention defect and fix

The raw-message retention scanner's Luhn check falsely rejected some 3-7-7 Amazon order references whose digits happen to satisfy the card checksum. A broad body-text exemption would create a security bypass, because an unauthenticated sender could label a card number as an order reference. The candidate now exempts only the one distinct labeled order-reference span when the raw headers contain one Amazon.com sender and one `mx.google.com` Authentication-Results header with a passing Amazon DKIM or DMARC identity. Unauthenticated lookalikes, multiple distinct order references, and a separate full PAN in the same message still fail retention. The fixture headers are synthetic test evidence; successful real Gmail source authentication and ingestion remain unqualified.

## Verification

- Full Node 26.13 unit suite: **569/569 passed**, 0 skipped — `evidence/logs/a1-w1-amazon-inclusive-full-unit-2026-12-07.log`.
- Retention and 26-message worker/database replay regressions: **2/2 passed** — `evidence/logs/a1-w1-amazon-fixture-db-integration-final-2026-12-07.log`.
- Typecheck and optimized build: passed — `evidence/logs/a1-w1-amazon-inclusive-typecheck-2026-12-07.log` and `evidence/logs/a1-w1-amazon-inclusive-build-2026-12-07.log`.
- Bundle check: preserves **638 wallet requirement IDs** and **971 unique requirements/tests** — `evidence/logs/a1-w1-amazon-inclusive-bundle-2026-12-07.log`.
- Requirement scope: all **971** mappings verified (R1=794, R2=142, R3=35) — `evidence/logs/a1-w1-amazon-inclusive-release-scope-2026-12-07.log`.
- Parser report with row-level synthetic outcomes: `evidence/logs/a1-w1-amazon-automation-expanded-current-2026-12-07.json`.

## Remaining qualification boundary

No Gmail account is authorized in this fixture run. Actual source coverage, deduplication under the owner's actual history, order/payment reconciliation, delivery/deadline completeness, return-artifact extraction, refund precision, card applicability, owner interactions, and household value remain unknown until a real authorized source and recovery-qualified staged import are available. Do not promote these fixture metrics to R0 completion or stable production.
