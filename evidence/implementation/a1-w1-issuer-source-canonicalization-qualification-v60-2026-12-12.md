# A1/W1 issuer source canonicalization qualification — 2026-12-12

## Change

Three sampled Bank of America Business Advantage source URLs now canonicalize directly to the exact current issuer page for Customized Cash, Travel Rewards and Unlimited Cash. The mappings include only each product's observed old URL and slash variant. The route stays on the issuer's main domain, retains product identity, and deduplicates an Unlimited Cash candidate that previously appeared under both its old and current path. No general redirect or issuer host permissions were added.

Previous v59 work remains in place: exact USAA/Wells Fargo tracking redirects are requested only at the verified product-specific target, then stripped from persisted source identity. Other cross-product, homepage, shared-page and identity-losing routes remain blocked.

## Qualification result

The run used 240 synthetic preseeded product accounts and live public issuer pages. Every product used a separate temporary encrypted file-backed SQLite database closed, reopened and read before measuring.

- 1,766 benefit drafts prepared, persisted and read back.
- 291/331 source attempts succeeded; 40 failed: 11 HTTP status, 16 product identity, 8 blocked redirect, 4 response size, 1 unsupported type.
- 1,059 passage-match candidates; no independent passage-level precision/recall adjudication.
- 2,729/37,086 structured benefit-field slots have candidates (7.36%); 46 stale, 1,334 unknown with candidates, and 34,357 unknown without candidates.
- Six of 291 source snapshots have an explicit edition date; one has an explicit effective date.
- 257 fresh comparable earning-rate candidates: 2 explicitly dated and 255 undated. Four source-variant groups remain unresolved, zero groups corroborated.
- All 1,766 personalized applicability values remain unknown. The zero synthetic record-creation/qualification interactions begin with preseeded cards; elapsed time saved was not measured.

The sanitized aggregate is `../logs/a1-w1-issuer-benefit-all-in-scope-v60-2026-12-12.json`. It contains per-product failure codes but no URLs, source excerpts, credentials or household data. The raw public-source JSON was stored only in `/tmp`.

## Verification

- Full Node 26.13 suite: 634/634, zero failures/skips.
- Targeted Bank of America alias/persistence, USAA tracking persistence, and source-scope tests: 3/3.
- Refreshed return-date conflict browser regression: 4/4 Chromium/WebKit desktop and mobile profiles.
- Return-date unit regressions: 4/4; exact merchant/payment match regressions: 5/5.
- Optimized build and post-build TypeScript check pass. Frozen bundle retains 638 wallet IDs and all 971 requirement IDs; release map remains R1=794/R2=142/R3=35.
- Logs: `../logs/a1-w1-unit-v60-2026-12-12.log`, `../logs/a1-w1-return-conflict-e2e-v58-2026-12-12.log`, `../logs/a1-w1-build-v60-2026-12-12.log`, `../logs/a1-w1-typecheck-v60-2026-12-12.log`, `../logs/a1-w1-bundle-v60-2026-12-12.log`, and `../logs/a1-w1-release-scope-v60-2026-12-12.log`.

## Limits and release boundary

The run qualifies deterministic source reachability, encrypted persistence and replay under synthetic household data; it does not qualify exhaustive issuer terms, field precision, personalized applicability, financial optimization, authorized household source coverage or owner effort. Most benefit fields still have no candidate, 255/257 fresh comparable earning rates are undated, and source failures remain. Stable production and all nine R0 gate states are unchanged. Actual source authorization, real transactions/orders/refunds, physical recovery, notification delivery and owner qualification remain open. R1–R3 stay deferred; all original 971 requirement IDs remain preserved.
