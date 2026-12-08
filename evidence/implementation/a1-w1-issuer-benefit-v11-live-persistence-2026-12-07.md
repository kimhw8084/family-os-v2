# Issuer benefit money persistence and live source qualification

**Candidate:** `codex/a1-w1-automation-foundation`  
**Qualification:** engineering-only; synthetic household and card; stable production unchanged  
**Source retrieved:** 2026-12-08 04:04 UTC (2026-12-07 Chicago local time)  
**Content SHA-256:** `f1a84e892d991a463148e76da8edb49bc934d58e911b7c57ccf6528638378235`

## Result

The isolated candidate fetches the official [Chase Sapphire Reserve product and benefits page](https://www.chase.com/sapphire-cards/personal/reserve) without credentials and runs it through the persistent issuer worker using an in-memory encrypted SQLite database. The page matched **12 of 18** catalog benefits. The worker prepared and projected **18 of 18** private unknown-term benefit drafts, with **18 of 18** applicability states still `unknown`. The database contained one source snapshot and 36 benefit revisions: one initial draft plus one source projection per benefit. Replaying is covered by the deterministic worker tests.

The current page has no explicit issuer edition date (`sourceAsOf: null`). Source retrieval time is retained as capture provenance and is not treated as a terms effective date. The Global Entry candidate contains a `$120` credit every four years, but its effective schedule remains unknown because no explicit effective period covers the review date. The rental collision limit remains a separate insurance coverage candidate, not a spendable credit. Emergency evacuation retains a `$100,000` (`10,000,000` minor USD) insurance-limit candidate; its scope and effective period remain unresolved. These are public-source candidates, not personalized account terms.

The earlier run reported only 17 changed benefit projections because the generic eight-digit identifier guard rejected the emergency-evacuation limit's minor-unit string. The guard now permits a long minor-unit string only when it is an exact candidate in a persisted issuer snapshot for the same catalog product and benefit, and its evidence references that snapshot. A wallet-supplied or fabricated snapshot reference does not qualify. General identifier rejection remains active; Luhn-valid payment-card values are rejected even inside a matched amount candidate.

Reviewing the live candidate evidence also found that the page's “$500 annually with a maximum of $250 per transaction” clause assigned the annual cadence to both amounts and dropped the transaction scope. Parser v11 now preserves the annual cap as `$500 annually` and the `$250 per transaction` ceiling with cadence unknown. It does not add the transaction ceiling to the yearly allowance. This is pinned by the exact live wording in a deterministic parser regression, and the worker upgrades v10 snapshots in place without duplicating source revisions.

## Verification

- Focused issuer parser, source worker, persistence, replay, and privacy tests: **42/42**.
- Full Node 26.13 suite: **565/565**, zero failures or skips.
- TypeScript typecheck, optimized build, bundle registry check, 971-ID release-scope check, and `git diff --check`: passed.
- Reproducible live-source qualification: `node tools/qualification/issuer-benefit-live-source.mjs`.
- Machine-readable run: `evidence/logs/a1-w1-issuer-benefit-live-source-v11-2026-12-07.log`.

## Limits

The 12/18 figure measures matched catalog headings on this single page, not independently adjudicated precision, issuer-wide source coverage, or currentness. The page has no explicit edition date, so parser v11 still leaves the annual and four-year candidate schedules unknown as current terms. The 18 records are synthetic and do not establish actual card ownership, eligibility, enrollment, credit usage, household accuracy, or owner effort. No authorized household mailbox, financial source, or card data was used. This candidate is not deployed; no R0 gate changes.
