# A1/W1 partial payment match safety v70

Date: 2026-12-13 (America/Chicago)

## Defect and correction

An order with one existing partial allocation could still satisfy the automatic match key for another posted purchase equal to the full order total. That could present the whole amount as a second exact match even though the order had already been partly reconciled. Exact payment matching now returns no candidates and classifies the state as unavailable whenever allocations are present or malformed. Existing split/partial payment reconciliation remains an explicit owner review path; this change creates no ledger entry and submits no external action.

## Qualification

The regression suite now covers a partial allocation plus an otherwise exact full-order candidate, the already-allocated case, merchant mismatch, cross-order collisions, persistence, replay, and source freshness. Focused purchase-payment tests pass **10/10**. The complete Node 26.13 unit suite passes **665/665** with zero skips. Bundle integrity preserves 638 wallet IDs and all 971 requirement/test IDs; release scope verifies all 971 mappings.

Stable production and all R0 gates remain unchanged. Evidence: `../../logs/a1-w1-payment-partial-allocation-match-safety-v70-2026-12-13.log` and `../../logs/a1-w1-full-unit-v70-2026-12-13.log`.
