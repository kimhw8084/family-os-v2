# Same-tick automation fan-out — v61

## Defect

`runWorker` acquired Gmail, Outlook, and Plaid evidence after it had already run purchase-to-wallet effects, issuer transaction reconciliation, issuer-benefit preparation, inbox projection, and push notifications. A newly arrived source record was durable, but downstream work and alerts waited for a later worker cycle.

## Change

The isolated candidate now polls authorized source adapters first. It then processes purchase-wallet effects, reconciles issuer transactions and card discovery, prepares missing benefit drafts, schedules purchase reminders, projects the action inbox, and delivers push notifications before the idle wait. The change is local worker ordering; it adds no provider scope, source permission, financial calculation rule, or external action.

## Evidence

- `tests/platform/worker.test.mjs` verifies source polling precedes reconciliation, benefit preparation, purchase follow-up, and notification delivery in one tick.
- `tests/platform/plaid-transactions.test.mjs` exercises an actual synthetic provider sync through `runWorker`. The same tick persists encrypted issuer observations, discovers one private card, and writes its unconfirmed benefit drafts. Official source fetching is stubbed to fail the test if attempted.
- `tests/platform/gmail-oauth.test.mjs` independently persists 26 synthetic mail messages, 11 order-review candidates, 8 automatically observed orders, 21 lifecycle observations, and deduplicates all 26 on encrypted database replay. The separate exact-order lifecycle case persists one source update, six new facts, matched-unverified return evidence and the imported QR through two encrypted DB restarts.
- Amazon fixture evaluation: 26 cases / 12 orders; fixture-relative candidate precision and explicit fact completeness are 100%; 8/12 are eligible for automatic observation; four remain exceptions; 174/417 normalized record fields (41.73%) have explicit unverified values. It estimates 3 owner order confirmations and 15 owner item decisions. Real effort and elapsed time saved are not measured. See `evidence/logs/a1-w1-amazon-automation-evaluation-v61-2026-12-12.json`.
- Final qualification: 635/635 Node tests; production build and TypeScript check pass; frozen source bundle contains 638 wallet IDs and 971 requirements; release mapping verifies R1=794, R2=142, R3=35.

## Limits and remaining work

All source observations and household-specific applicability remain unqualified. The Amazon fixtures use synthetic messages and unknown source coverage. The 100% parser metrics are only against those expected fixture facts. Issuer source acquisition remains incomplete (40/331 attempts failed in v60), only 2,729/37,086 structured term slots have candidates, and benefit passage precision is unadjudicated. Exact payment linking remains owner-confirmed. No real household interaction count, savings, or return/refund success has been measured. Stable production and all nine R0 gates remain unchanged; the 971 original requirement IDs and R1–R3 deferred scope remain preserved.
