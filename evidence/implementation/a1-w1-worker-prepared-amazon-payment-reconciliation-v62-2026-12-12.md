# v62 worker-prepared Amazon payment reconciliation

## Change

On the isolated A1/W1 candidate, the persistent worker now prepares a private exact payment recommendation after authorized-source polling and issuer transaction reconciliation, before benefit projections, follow-ups, action inbox preparation, and push delivery. One shared qualifier is used by the worker and web surface: the candidate must be a posted owner-confirmed purchase with current clean private evidence, an active card account, and exactly one owner-confirmed cardholder relationship valid on the transaction date. The exact matcher independently compares normalized merchant identity, card suffix, minor-unit amount, currency, and order date.

Recommendations are encrypted at rest and owner-private. They contain a source fingerprint and are not allocations. Replaying unchanged facts is a no-op. Changed cardholder evidence causes re-evaluation. A unique transaction that matches more than one confirmed order is withheld from every order and surfaced as a collision. The worker creates no payment allocation and makes no financial or merchant request. The UI prepopulates the exact card and integer amount for owner review; the owner must inspect current source facts and confirm the association. Clean evidence is qualified once per artifact across transaction and cardholder checks, avoiding one repeated evidence query per purchase row when a statement import contains many transactions.

## Qualification evidence

- `A1-AUTOMATION-PAYMENT-01`: exact match persisted encrypted; a second order sharing the transaction revises both orders to ambiguous; replay leaves both rows unchanged; changed date-bounded cardholder evidence withdraws both suggestions; a non-owner cannot read the recommendation; no allocation is created. A query-count regression verifies shared evidence is qualified once across the purchase and cardholder rows.
- Worker ordering regression verifies payment preparation follows source polling and issuer transaction reconciliation in the same tick.
- Rendered order workflow passed Chromium desktop and mobile. The captured prepared state shows the worker message and filled fields before owner confirmation; the subsequent link leaves Wallet ledger row count and summaries unchanged. See `evidence/screens/purchase-payment-links-worker-prepared-chromium-desktop.png`, `evidence/screens/purchase-payment-links-worker-prepared-chromium-mobile.png`, and `evidence/logs/a1-w1-payment-match-e2e-v62-2026-12-12.log`.
- Synthetic browser scenario: 0 manually typed payment fields, 2 owner decisions (confirm the imported order and attest the payment/cardholder association). Three short UI actions remain around the link (open review, attest, submit); elapsed time saved is not measured. The fixture is not live-source accuracy or household-effort evidence.
- Node 26.13 suite: 636/636, no skips. Optimized build and TypeScript check pass. The bundle check preserves 638 wallet IDs and 971 requirements; the release-scope map remains R1=794, R2=142, R3=35. Logs are under `evidence/logs/a1-w1-*-v62-2026-12-12.log`.

## Limits and next work

This removes manual candidate search and amount entry for an exact unique match. It does not automatically link the transaction, confirm an imported order, or establish issuer verification. Staged real household coverage, precision, conflicts, owner effort, and money saved remain unmeasured until the owner-authorized recovery/source path is qualified.

Issuer benefit intelligence remains the larger automation blocker: the latest 240-product synthetic/public-source sweep acquired 291/331 attempts, produced candidates in 2,729/37,086 structured benefit fields (7.36%), and has only 6 dated editions among 291 sources and one explicit effective date. The 257 comparable reward rates include only two dated rates; four source-variant groups are unresolved. Passage matches have not been independently adjudicated and personalized applicability remains unknown. Do not use these figures as comprehensive or live household coverage.

Stable production and all nine R0 gate statuses are unchanged. Preserve the original 971-ID specification. No R1-R3 requirements were started or waived.
