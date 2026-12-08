# Issuer transaction source revision reconciliation

## Finding

Plaid updates a transaction row in place and retains its stable `observation_ref`. The reconciler previously treated that reference as permanently processed. A corrected amount, merchant label, pending-to-posted change, provider removal, or loss of source authorization could therefore leave an older automatically derived benefit use, bonus purchase, or full-refund pairing active.

## Change

- Migration `0048_issuer_transaction_reconcile_projections.sql` stores a private per-owner projection fingerprint for each automatically derived benefit-use or bonus-posting record.
- The worker re-evaluates the same observation identity after relevant source fields change, updates the same wallet record when its last projected fingerprint still matches, moves posted spend back to pending when the provider says it is pending, and archives automatic projections when the source is removed, authorization is lost, or a formerly unique match becomes unresolved.
- Removing a financial projection creates one generic owner review action. The worker detects data changed outside its last projection and preserves it; it does not overwrite an owner-edited record.
- Projection update command IDs include the wallet version, so a source that reverts to an earlier amount cannot replay an old command receipt. If a worker stops after the wallet write but before its projection checkpoint, the next pass recognizes the exact source-derived value and repairs that checkpoint. An interrupted archive is likewise surfaced through one review action.
- Exact issuer refund matching is recomputed from the current purchase candidates. A changed purchase amount no longer leaves its former refund paired as if the source were unchanged. Personalized bonus eligibility remains unknown.

## Qualification

SQLite wallet persistence tests cover a corrected issuer credit amount, corrected purchase amount, posted-to-pending transition, source revision reversion, worker-checkpoint recovery, changed purchase/refund relationship, provider-removed transaction, revoked source authorization, owner-edited record protection, deterministic record identity, idempotent replay, and one review action per exception. The independent amount oracle checks the persisted minor-unit values and progress state.

The separate six-product issuer-source engineering run persisted 40/40 synthetic catalog drafts and returned source candidates for 32/40 benefits. It fetched 19 candidate URLs: 16 succeeded and 3 failed. All 40 personalized applicability decisions remain unknown. The fixture reports zero manual record-creation actions, but it does not measure household owner interactions, an elapsed-time baseline, source-interpretation precision, or live household accuracy; no actual household accounts were involved. See `evidence/logs/a1-w1-six-issuer-source-run-v3-2026-12-08.json`.

The independent return-date draft tests verify that new conflicting source dates clear candidate-derived dates/evidence and the review flag, while preserving an owner-entered date and clearing stale candidate evidence. Exact purchase-payment suggestion tests check merchant identity inside the matcher, masked card suffix, amount, currency, order date, uniqueness, and prior allocation. Same-merchant full-refund tests also reject mismatched, repeated, partial, pending, generic-credit, and unauthorized evidence. The current focused run passed 16/16 with zero skips: `evidence/logs/a1-w1-source-revision-and-match-regressions-2026-12-08.log`.

Final candidate evidence:

- `evidence/logs/a1-w1-issuer-source-correction-full-unit-2026-12-08.log`
- `evidence/logs/a1-w1-issuer-source-correction-typecheck-2026-12-08.log`
- `evidence/logs/a1-w1-issuer-source-correction-build-2026-12-08.log`
- `evidence/logs/a1-w1-issuer-source-correction-bundle-2026-12-08.log`
- `evidence/logs/a1-w1-issuer-source-correction-scope-2026-12-08.log`
- `evidence/logs/a1-w1-source-revision-and-match-regressions-2026-12-08.log`

This is synthetic engineering qualification against SQLite-backed wallet records, not a live Plaid, mailbox, household-card, or Amazon result. Source coverage and owner effort remain unknown. The candidate remains isolated and is not deployed; stable production and R0 gates are unchanged. The 638 wallet requirements and all 971 original requirement IDs remain preserved; R1–R3 remain deferred.
