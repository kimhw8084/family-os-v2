# A1/W1 card-level issuer reward intelligence — 2026-12-12

## Outcome

The isolated candidate now turns card-level issuer reward text into persisted, source-linked rule candidates. It complements the existing benefit-outline worker: when a supported card product is present, the worker can prepare unknown benefit drafts and card reward rules from the exact product-scoped sources. Reward-only catalog products still persist the source observation and reward projection without inventing catalog benefits. Replaying identical source bytes under parser v26 refreshes the projection without creating a duplicate source revision.

The extractor retains clauses for rates, spend basis, currency, cadence, caps, over-cap rates, exclusions, refund treatment, expiration, stacking, eligibility, and only explicitly stated effective dates. Explicitly negated earning clauses and illustrative examples are not treated as real rates. A source fetch date is not a term effective date. Account applicability remains unknown unless separately qualified.

The source reconciler compares only freshly fetched, non-stale candidates with an identical normalized clause structure. Parenthetical conditions are preserved in the comparison key so differing merchant or eligibility constraints are never collapsed. It separates cross-source disagreement from multiple possible tiers within one source, excludes inactive effective-date intervals, and does not choose an earning rate for household calculations. The benefits view exposes the source clause, retrieval/edition state, and unresolved reasons with responsive disclosure. The source comparison and same-source tier states were inspected in actual Chromium desktop and WebKit mobile browser screenshots.

## Qualification results

The source run processed 19 synthetic held-card records using 19 temporary encrypted SQLCipher databases, each closed and reopened before readback:

- Catalog inventory: 428 products; 247 with benefit outlines; 239/247 have at least one allowlisted source URL; 8 lack a candidate URL.
- Benefit persistence: 97/97 prepared drafts persisted and projected; 51/97 outlines matched at least one passage. This is passage coverage, not independently adjudicated precision or recall.
- Structured benefit field coverage: 159/1,746 slots contain candidates (9.11%); 1,587 have no candidate. The run recorded 284 candidate values, 80 observed/disputed slots, 65 stale slots, and 14 unknown slots with candidate values.
- Reward source coverage: 35 product/source snapshots acquired; 14 contained rate candidates; 61 total rate candidates including older/noncurrent source versions; 36 fresh comparable candidates; 0/36 have explicit effective dates.
- Applicability and conflicts: applicability unknown for all 35 acquired products; zero cross-source disagreements; one unresolved same-source variant group; zero corroborated rule groups; 19 noncurrent source revisions excluded.
- Acquisition exceptions: two Chase requests failed (`issuer_source_redirect_blocked` and `issuer_source_http_status`).
- Owner effort: synthetic cards were pre-seeded, so the run had zero record-creation actions and zero qualification-owner interactions. It leaves 97 personalized applicability decisions and has no elapsed-time baseline. These zeroes do not measure the effort of discovering or reconciling real household cards.

## Safety regressions

- Exact payment suggestion rejects a missing or mismatched merchant in the matcher itself; focused test `T-PR-PAYMENT-SUGGESTION-05` passes.
- Different parenthetical reward conditions are not normalized away; the exact-clause reconciler does not report synthetic restaurant-only and bar-excluded clauses as a source disagreement or corroboration.
- When new source evidence conflicts with an edited return-date draft, stale prefilled evidence is cleared. The independent Playwright scenario passes in Chromium and WebKit, desktop and mobile.
- Reward-source disagreement and unresolved same-source tiers both pass in Chromium desktop and WebKit mobile. Neither screen selects a candidate rate.

## Verification

- Focused wallet intelligence and payment matcher tests: 60/60, zero skipped — `evidence/logs/a1-w1-card-reward-focused-tests-2026-12-12.log`.
- Full Node 26.13 unit suite: 596/596, zero skipped — `evidence/logs/a1-w1-card-reward-full-unit-2026-12-12.log`.
- Reward conflict/tier E2E: 4/4 — `evidence/logs/a1-w1-card-reward-final-e2e-2026-12-12.log`.
- Edited return-date conflict E2E: 4/4 — `evidence/logs/a1-w1-return-date-conflict-final-e2e-2026-12-12.log`.
- Representative encrypted source run — `evidence/logs/a1-w1-card-reward-intelligence-source-qualification-2026-12-12.json`.
- Typecheck, optimized build, frozen bundle, 971-ID release mapping, and diff check passed — `evidence/logs/a1-w1-card-reward-{typecheck,build,bundle,scope,diffcheck}-2026-12-12.log`.
- Rendered captures: `evidence/screens/a1-w1-card-reward-{source-disagreement,unresolved-tiers}-{chromium-desktop,webkit-mobile}-2026-12-12.png`.

## Limits and release boundary

This is candidate-only synthetic engineering evidence plus read-only public issuer source acquisition. No real card, household transaction, personal issuer terms, mailbox, Amazon order, owner time saved, notification, backup restore, or live production path was qualified. The candidate did not demonstrate a household-usable current reward calculation: every fresh rate lacks an effective date and all applicability states are unknown. Benefit source inventory and parsing are still incomplete; eight catalog benefit products lack URL candidates, 1,587/1,746 structured benefit slots have no candidate, the sample covers 19 of 428 catalog products, passage matches are not human-adjudicated, and two Chase source requests fail. Stable production and all nine R0 gates remain unchanged. The original 971 requirements are preserved and R1–R3 remain deferred.
