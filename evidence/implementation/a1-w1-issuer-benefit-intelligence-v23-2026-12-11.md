# A1/W1 issuer benefit intelligence v23

Status: isolated candidate engineering evidence only. Stable production, the nine R0 gates, and the 971 requirement ledger remain unchanged. No household data or financial/merchant action was used.

## Product-scoped Ritz-Carlton source

The 428-product community catalog had no source candidate for the held Ritz-Carlton product. Added the exact official [Ritz-Carlton card benefits page](https://marriott.chase.com/ritz-carlton/benefits) only to `us-chase-ritz-carlton-rewards`; source relevance tests reject using that page for Sapphire Reserve. The 18-product run fetched the page successfully and matched the annual travel credit and annual Gold status outlines. It persisted and re-read **9/9** Ritz benefit drafts and projected terms into **9/9**. The webpage has no explicit edition/effective date; fetch freshness does not establish term effective dates or account-specific applicability. All nine applicability states remain unknown.

This reduces the catalog inventory from 10 to **9 products without a product-relevant allowlisted URL candidate**. The generated inventory reports **238/247** benefit-bearing products with one or more of **294** URL candidates. Candidate availability does not establish page reachability, official term coverage, completeness, or applicability. The fetch run still covers only 18 of the 247 products.

## Identifier-safe clause projection

The live Ritz source exposed a concrete projection failure: the annual travel credit's merchant-clause candidate contained a phone number. The quote redaction already withheld that number, but the wallet persistence identifier guard then rejected the entire source projection because the clause value itself remained unredacted. No value was persisted for that one benefit while the other eight projected, despite a successful source acquisition.

Parser v23 now redacts long numeric sequences in extracted clause candidates while preserving explicit dates. It keeps the original quote withheld with `quoteOmitted: long_numeric_identifier_guard` and retains snapshot provenance. The normal wallet identifier guard remains unchanged. A regression checks the clause is safe, the date survives, and the original quote remains omitted. The parser version bump causes retained v22 source snapshots to be reprocessed under the new rule.

## Encrypted persistence and source coverage

The current run used 18 synthetic held-card records, one temporary encrypted SQLCipher database per product, and database close/reopen/readback before counting. It fetched public allowlisted sources without credentials.

- Automatically prepared benefit drafts: **96/96**; encrypted persisted drafts after reopen: **96/96**; source projections: **96/96**; missing projections: **0**; captured projection write failures: **0**.
- Catalog benefit outlines with at least one public passage match: **50/96**. This is passage coverage, not independently adjudicated precision or recall.
- Public acquisitions: **34 succeeded; 2 failed**. Remaining Chase failures are `issuer_source_http_status` at `https://www.chase.com/personal/credit-cards/sapphire/reserve` and `issuer_source_redirect_blocked` at `https://www.chase.com/sapphirereserve/rewardsagreement`.
- Across 1,728 benefit-field slots (96 benefits × 18 fields), **159 (9.20%)** contain candidates: 284 candidate values across 80 observed/disputed slots, 65 stale slots, and 14 unknown slots with candidates. **1,569 slots** have no candidate.
- All **96/96** personalized applicability decisions remain unknown. Source edition/effective-date unknowns and stale editions remain explicit.
- The run begins with synthetic card records. Zero record-creation actions and zero owner interactions exclude real card discovery, source authorization, personalized decisions, household effort, and time saved; elapsed-time savings were not measured.

## Verification

- Full Node 26.13 suite: **590/590 pass; 0 skipped** — `evidence/logs/a1-w1-full-unit-v23-final-2026-12-11.log`.
- Focused source redaction regression: **1/1 pass** — `evidence/logs/a1-w1-source-numeric-redaction-focused-v23-2026-12-11.log`.
- Strict TypeScript, optimized build, frozen bundle, release-scope, and diff checks pass in the corresponding `a1-w1-*-v23-final-2026-12-11.log` files. Integrity remains 638 wallet IDs / 971 total requirements; R1=794, R2=142, R3=35.
- Encrypted source readback and full product-candidate inventory: `evidence/logs/a1-w1-issuer-source-coverage-v23-2026-12-11.json`; stderr is empty.

No real mailbox, card, transaction, Amazon order, refund, device, push notification, backup restore, household effort, or production behavior was qualified. Keep stable production unchanged and R1–R3 deferred.
