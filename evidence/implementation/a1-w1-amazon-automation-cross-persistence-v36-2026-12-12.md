# Amazon automation chain — durable persistence and owner effort

Date: 2026-12-12 (America/Chicago)
Candidate: isolated `codex/a1-w1-automation-foundation`. Stable production was not changed or deployed.

## Durable source worker integration

The representative 26-message Gmail worker test now uses the application's encrypted SQLCipher database file rather than an in-memory database. It polls the synthetic mailbox in two bounded batches, captures the expected private source artifacts, closes/reopens the database with its 32-byte test key, constructs a new authorized worker, then replays the provider messages. The test also checks that the on-disk header is not plaintext SQLite. Replay suppresses all 26 duplicate messages, creates no duplicate import/event/artifact records, and reuses the already-clean artifact scan results.

- 26 synthetic provider messages persisted to the import ledger.
- 11 recognized order candidates receive automatic review results; 8 pass strict automatic-observation eligibility.
- 21 lifecycle events are captured as unverified observations and 21 source artifacts are retained after the synthetic clean-scan boundary.
- The event fixture messages have no matching canonical order records, so **0** are linked across orders and no return intent is created. This is a correct unresolved-identity outcome.
- Source coverage remains unknown; the fake Gmail client and scanner establish neither actual provider coverage nor ClamAV availability.

## Automatic population and owner effort

The current two-set fixture evaluation contains 26 messages, including 12 order cases. Eight orders qualify for pending automatic observation (**66.7%**); the remaining four are held because of conflicting labeled fields, sparse critical facts, or absent order identity. The curated labels produce 100% candidate and fact precision/completeness for these examples; they are not an independent estimate of production accuracy.

The normalized examples contain **174/417** present schema values (**41.7%**). All 174 are unverified; 243 remain unknown. Across the eight eligible orders, **156/343** values are present (**45.5%**), and 187 remain unknown. The fixture effort model has three order-review interactions and 15 item keep/return decisions. The exact item decisions are legitimate owner intent. Elapsed time saved against a real household baseline is not measured.

The original seven-order subset remains **4/7** eligible. Its three held cases are exact, known exceptions: two order confirmations lack unique critical facts and one message has no order reference. A template expansion adds four eligible orders and one explicit alias conflict, yielding 8/12 overall. No confidence thresholds were relaxed.

## Separate exact lifecycle and financial effects

An existing exact-order three-message worker fixture independently persists one canonical order, enriches three previously unknown order facts and three item units from later evidence, queues one review cue, and associates item-level return evidence without confirming a deadline or taking a merchant action. Replaying the three messages suppresses all duplicates. It avoids routine data entry in that synthetic path; the owner still chooses the item outcome.

Exact mapped refund mail only pre-fills a private merchant-claim review. It is not proof of a bank posting. Separate issuer transaction regressions confirm authorized posted spend/credits and exact posted refund linkage to one offer purchase; ambiguous evidence remains unresolved and replays do not duplicate effects. These are adjacent synthetic integrations, not one joined live financial chain.

## Verification evidence

- `evidence/logs/a1-w1-amazon-durable-worker-chain-v36-2026-12-12.log` — 3/3 selected Gmail worker, return-evidence and refund-mail tests.
- `evidence/logs/a1-w1-purchase-lifecycle-persistence-v36-2026-12-12.log` — 3/3 Amazon order persistence, update conflict and AES-GCM tests.
- `evidence/logs/a1-w1-issuer-transaction-effects-v36-2026-12-12.log` — 2/2 issuer transaction/bonus-effect regressions.
- `evidence/logs/a1-w1-full-unit-automation-v36-2026-12-12.log` — full Node suite 606/606, zero skips.
- `evidence/logs/a1-w1-amazon-automation-current-candidate-2026-12-12.json` — current parser, normalized field, exception and owner-effort measures.

Real mailbox/card/order coverage, false-match rate outside the curated labels, household interaction count, hours saved, true item deadline coverage, refund accuracy, and actual financial value remain unknown pending owner-authorized real-source qualification. R0 recovery, household authorization, device/notification and observation gates remain open; R1–R3 remain deferred.
