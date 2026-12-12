# Product-scoped issuer source route recovery (v67)

## Changes

The catalog's official pages exposed exact current route changes that the issuer worker correctly rejected under its fail-closed redirect policy. The parser now canonicalizes only the observed Princess Cruises Barclays product-page route, exact Wells Fargo Choice Privileges slash/referral routes for the two matching products, and the exact Chase Disney rewards-terms PDF redirect. Query strings are removed from persisted evidence only after exact product-scoped validation. The Disney redirect is not reusable by another Chase or Disney product. Generic Barclays Frontier and Wells Fargo Attune redirects remain blocked because they lose product identity.

The benefit-intelligence version is `issuer-benefit-intelligence@45`. Candidate evidence contains aggregate source/failure metrics and product IDs only; no retrieved HTML, terms excerpts, or raw source URLs are committed.

## Verification

- Focused exact-route and worker persistence tests pass, including a synthetic linked-page → 302 → official PDF flow persisted through the encrypted wallet worker.
- Live public issuer acquisition, with synthetic household and encrypted database state, succeeded for the Princess page, both Disney source pages, and both Choice Privileges pages. The two Choice products produced four and six matched benefit outlines. Candidates remain unconfirmed for personalized applicability.
- The 240-product sweep reopened all 240 encrypted databases and read back 1,766/1,766 benefit drafts. At v67, 275/327 source attempts persisted; 160 products had at least one matched benefit passage. Structured candidates were present for 2,661/37,086 slots (7.18%). Of 240 fresh comparable reward rates, 238 lacked explicit effective dates; four variant groups were unresolved and zero were corroborated.
- Source-term precision has not been independently adjudicated. Applicability remains unknown for all 1,766 drafts. Owner time savings and real-household interactions are not measured. The synthetic Amazon fixture still observes 8/12 order cases and fills 174/417 fields, all unverified.
- Stable production, R0 gate status, and the preserved 971-ID specification are unchanged.

Logs: `evidence/logs/a1-w1-issuer-redirect-followup-v65-2026-12-12.json`, `evidence/logs/a1-w1-issuer-choice-redirect-qualification-v66-2026-12-12.json`, `evidence/logs/a1-w1-issuer-benefit-all-in-scope-v67-2026-12-12.json`, and the v67 unit log.

## v68 failure attribution

The second all-product run records product IDs and error codes only. The two remaining redirect blocks are `us-barclays-frontier-business` and `us-wells-fargo-attune`; both lose card identity at a generic page. The full breakdown is in `evidence/logs/a1-w1-issuer-benefit-all-in-scope-v68-2026-12-12.json`. Current measured totals are 276/328 persisted source attempts, 2,675/37,086 candidate-bearing field slots (7.21%), 247/249 undated comparable reward rates, four unresolved variants, zero corroborated rule groups, and 1,766 unknown personal applicability decisions. Source coverage remains the dominant limit; public-source candidates require future accuracy work and owner qualification before any household calculation.
