# Issuer benefit freshness and refund reconciliation — 2026-12-07

## Qualification boundary

Branch: `codex/a1-w1-automation-foundation`. The stable production release was not changed. All source content and records used for these checks are synthetic or public pinned catalog data. No live issuer connection, household card, transaction, mailbox, purchase, return, or refund was read. Household automation accuracy, actual effort, and source/date coverage remain unmeasured.

## Automatic chain changes

- A saved catalog card automatically creates deterministic owner-private benefit review drafts. The nine-benefit Blue Cash Everyday fixture produces nine unknown drafts on the initial card save; the next preparation request creates zero and reports nine already prepared. This removes a separate preparation action per catalog-matched card, but does not confirm applicability or account terms.
- The persistent issuer worker fetches only bounded public HTTPS pages from configured issuer-domain allowlists. It stores content-hashed snapshots and source-level freshness. Schedule extraction associates a separately stated cadence only when one cadence is unambiguous within the matched benefit section. Amount, schedule, coverage limits, currency, enrollment, merchant constraints, eligibility, exclusions, renewal, expiration, and explicit effective dates remain independently sourced candidates. Personalized account applicability remains unknown.
- Current projections use fresh evidence from the latest source snapshots and explicit effective periods. Expired history is retained without being shown as current. Latest unmatched source snapshots keep previously matched evidence from being misrepresented as current. Fetch failures reproject stale state into saved drafts. Projection-derived idempotency keys allow a freshness-only change to persist once without duplicating a previously consumed source-revision action.
- Review-form prefill also fails closed if a stored source is fresh but did not match this benefit, or if effective-date evidence is disputed or stale. An explicitly effective current schedule can prefill only a supported exact amount and cadence.
- With current source authorization and an owner-confirmed exact benefit rule, a unique posted issuer credit may persist as a benefit-use record after exact descriptor, amount, currency, date, effective-period cap, and evidence checks. Posted spending within an owner-confirmed welcome-offer window is recorded as bonus activity with eligibility unknown. An exact full posted refund can link to one unique earlier purchase only when card, normalized merchant, amount, currency, source authorization, offer contract, and purchase identity all agree. Ambiguity, partial refunds, duplicates, conflicts, stale or unauthorized sources remain unresolved. A refund never becomes issuer-confirmed eligibility by matching alone.
- A verified exact issuer refund persists as an unknown-treatment bonus adjustment linked to its exact purchase. It remains unresolved until the owner confirms issuer treatment; post-window spend reduction requires owner-confirmed eligibility for both purchase and refund. No external financial or merchant action is submitted.

## Measurements

| Measure | Synthetic / catalog result | Limit |
| --- | ---: | --- |
| Pinned US card catalog | 428 products; 247 benefit outlines | Community discovery input, not complete issuer coverage |
| Allowlisted official URL candidates | 225/247 benefit products; 22 have none | Candidate URLs only; successful fetch and current coverage are unknown |
| Narrow recurring-credit hints | 28/1,760 outlines (16 products) | Only unambiguous recurring statement-credit hints; not benefit-field coverage |
| Benefit preparation | 9/9 private unknown drafts automatically created; replay creates 0 | One synthetic card profile, not live card discovery |
| Fresh-source form preparation | 2 fields prefilled (exact allowance and cadence) | The displayed effective dates and enrollment are candidates; applicability and private terms remain unconfirmed |
| Persisted benefit reconciliation | 2 benefit-use records from 7 observations | Exact owner-confirmed rules only; ambiguous, unauthorized, and over-cap observations stay out |
| Persisted bonus reconciliation | 1 purchase activity from those observations; replay adds 0 | Offer terms are owner-confirmed; eligibility remains unknown |
| Exact refund scenario | 1 purchase and 1 refund persisted and linked from 2 observations; replay adds 0 | Synthetic full refund with unique exact merchant and amount; no live accuracy claim |
| Owner actions / elapsed time | One catalog-card save triggers draft preparation; one explicit review remains per chosen term; no household time measured | Synthetic interaction counts do not estimate actual household effort |

The fixture set exercises separately evidenced fields and effective-date/freshness transitions. It does not establish parser precision or recall for live issuer pages. Public page structure may change, and unsupported or conflicting language remains unknown or disputed rather than inferred.

## Regression checks

- New effective-date-only handling requires valid real ISO dates and retains explicit end-only source versions; expired, stale, overlapping, and impossible dates remain unknown/disputed.
- Same-source copy revisions with identical effective terms do not create false overlap conflicts. A newer non-overlapping revision resolves while earlier snapshots remain in source history.
- Failed refresh and content recheck update freshness without duplicating persisted benefit projections.
- A fresh unrelated source and disputed end-date evidence do not unlock form prefill, even if a malformed saved projection contains a candidate amount.
- Exact full refunds cannot match a different or missing merchant, an ambiguous/reused purchase, another card/source, a partial amount, or unauthorized/pending observations.
- Existing return-date draft protection clears stale evidence after conflicting candidates arrive while retaining owner-entered text; exact payment suggestions independently check normalized merchant identity.

## Evidence

- Full Node 26.13.0 suite: 534 passed, 0 failed, 0 skipped (`evidence/logs/a1-w1-final-unit-2026-12-07.log`).
- Benefit catalog freshness UI: 4/4 Chromium/WebKit desktop/mobile (`evidence/logs/a1-w1-benefit-intelligence-e2e-2026-12-07.log`). Synthetic fresh and stale evidence captures are `evidence/screens/wallet-benefit-{fresh,stale}-source-*`.
- Bonus review and refund chain: 40 browser profile executions passed (`evidence/logs/a1-w1-wallet-bonus-e2e-2026-12-07.log`); encrypted API refund lifecycle route passed 4/4 (`evidence/logs/a1-w1-late-refund-route-e2e-2026-12-07.log`).
- Return-date conflict and exact-payment merchant identity: 9/9 focused cases (`evidence/logs/a1-w1-return-conflict-payment-identity-2026-12-07.log`).
- Strict typecheck, optimized build, bundle integrity, 971-ID scope integrity, and `git diff --check` pass (`evidence/logs/a1-w1-final-{typecheck,build,bundle,scope}-2026-12-07.log`).

The original 971 requirement mappings and all 638 wallet requirements remain preserved. R0 remains open, R1–R3 remain deferred, and this candidate is not deployed. Real mailbox/card/order authorization, recovery, physical devices, alerts, source coverage, return/refund outcomes, and household effort require actual owner qualification.
