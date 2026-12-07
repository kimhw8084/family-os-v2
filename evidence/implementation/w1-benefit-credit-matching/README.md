# W1 issuer benefit automation — isolated candidate

Date: 2026-12-07

Branch: codex/a1-w1-automation-foundation

Production: unchanged on main. This evidence is synthetic engineering qualification, not household qualification.

## Automated chain

When an owner-authorized catalog card is saved, the wallet worker prepares private benefit drafts from its pinned public outline. The drafts keep applicability, personal terms, enrollment and balances unknown. For active catalog cards, a separate worker fetches only HTTPS sources on the configured issuer host allowlist, follows same-host redirects, bounds response size, omits credentials, and stores idempotent content-hashed source snapshots. Source passages can yield candidates for amount schedules, cadence, enrollment, merchant constraints, eligibility, exclusions, renewal, expiration, and explicit effective dates. Each candidate retains source URL, hash, capture time and supporting passage. Conflicts stay disputed; absent, stale, undated or personalized terms remain unknown. A public page is not an accepted account contract.

Each monetary schedule is resolved against explicitly effective versions for its own issuer URL before current candidates from independent URLs are compared. Expired revisions remain in source history and evidence, but do not conflict with a newer non-overlapping effective period. Overlapping versions, current cross-source disagreements and stale active evidence are held. Unchanged content refreshes its freshness timestamp without creating a new historical snapshot.

For transaction evidence, the persistent issuer reconciler checks current source authorization and active private account/card links. A unique posted statement credit can become a private benefit-use record automatically only when its exact descriptor maps to one owner-confirmed benefit rule, its amount/date/currency/evidence are valid, and the remaining effective-period cap is not exceeded. Ambiguous, unauthorized, pending, duplicate, stale or over-cap entries remain unresolved. No purchase eligibility is inferred.

Posted transactions inside a linked, owner-confirmed welcome-offer date range are recorded automatically as bonus activity with eligibility unknown. They do not count as confirmed bonus spend until an owner attests eligibility. Replayed observations reuse deterministic identities; independent integer-cent benefit-balance and bonus-progress oracles check persisted records.

An exact Amazon payment suggestion additionally requires normalized exact merchant identity, exact masked card suffix, amount, currency and order date. It remains a review suggestion because source dates and merchant descriptors can differ and an association is not an owner assertion. A newly conflicting return-date candidate clears stale candidate evidence from an edited draft; an owner's own date text remains intact.

## Measurements and limits

| Measure | Synthetic result | Interpretation |
| --- | ---: | --- |
| Community card snapshot | 428 products; 247 with benefit outlines | Discovery input, not issuer-term coverage |
| Official source URL candidates | 225/247 products with outlines | Allowlisted URL availability only; successful fetch, current terms and field completeness are not inferred |
| Narrow description hints | 28/1,760 outlines, across 16 products | Only one explicit recurring statement-credit value/cadence; 1.6% of outlines |
| Reconciler persistence fixture | 2 benefit-use records and 1 bonus activity from 7 issuer observations | Exact eligible examples only; independent persisted-record checks pass |
| Held exceptions | 2 ambiguous credit observations; unauthorized credit excluded; a second credit exceeding the cap excluded | No threshold was lowered to increase yield |
| Replay | 0 additional records on retry | Deterministic IDs and encrypted SQLite repository writes |
| Payment matcher fixture | 12 cases: 2 unique, 1 ambiguous, 6 no-match, 3 unavailable; 0 false suggestions | Independent synthetic cases; exact merchant identity is checked inside the matching function |
| Return-date draft | 4 unit cases and 5 browser scenarios per profile | New conflicting dates clear stale evidence; explicit user edits survive |
| Household effort / live precision | Unknown / unmeasured | No real cards, authorized issuer observations, mailbox, orders or household records were used |

The candidate has no live issuer, mailbox or retailer source coverage. The 225 figure counts URL candidates, not evidence successfully acquired or verified. The small synthetic parser and reconciliation fixtures do not represent household distributions, correctness, savings, or time. Public issuer sites may change or block access; source errors and stale snapshots are visible and do not become confirmed terms.

## Verification

- Focused financial, date and parser unit suites: 25/25 pass; full Node suite: 529/529, zero skips. A same-source copy-edit replay case confirms unchanged effective benefit terms do not create a false overlap conflict.
- Full bonus and benefit rendered suites: 32/32 and 8/8 runs across Chromium/WebKit desktop/mobile. The targeted automatic bonus review flow also passes 4/4 in the combined run.
- Return-date conflict and exact-merchant payment flows: 20/20 runs across the same four profiles. The combined cross-module run covers 8 focused scenarios per profile, 32/32 total.
- Typecheck and optimized production build pass.
- Bundle check preserves all 638 wallet IDs and 971 requirement/test mappings. R1-R3 remain deferred; R0 remains open.
- Logs: a1-w1-full-unit-2026-12-07.log, a1-w1-cross-module-final-e2e-2026-12-07.log, a1-w1-automatic-bonus-reconciliation-e2e-2026-12-07.log, a1-w1-benefit-intelligence-e2e-2026-12-07.log, a1-w1-return-date-payment-merchant-e2e-2026-12-07.log, plus the final typecheck, build, bundle and scope logs in evidence/logs.
- The first combined browser run exposed two test timing races: an accessibility scan started before purchase candidates rendered, and a partial-batch assertion read request entries before responses completed. The tests now wait for the candidate group and settled POST statuses; the combined cross-module re-run passes. The original failure and fix diagnosis are retained in a1-w1-cross-module-race-diagnosis-2026-12-07.log.
- Rendered screens: wallet-bonus-auto-tracked-review-* and wallet-benefit-catalog-prefill-* in evidence/screens.

No code from this candidate was deployed. The physical encrypted backup/restore, live source authorization and ingestion, held-card/order reconciliation, household device access, notification delivery, and real-record recovery remain unqualified.
