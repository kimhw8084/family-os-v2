# A1/W1 exact issuer redirect qualification — 2026-12-12

## Change

The official USAA and Wells Fargo card pages in this sampled catalog use same-host redirects with fixed tracking parameters. Rejecting these redirects prevented source acquisition. Removing the parameters before the request made the same pages redirect again, producing loops.

The worker now permits only product-specific, exact observed redirect URLs. It fetches that target, then canonicalizes the returned URL before storing source snapshots, evidence provenance, linked-source discovery or wallet projections. This preserves the product and host boundary while keeping tracking queries out of persisted evidence. Unknown query parameters and product routes that do not meet the identity check remain blocked.

## Qualification result

The runner used synthetic preseeded card accounts and live public issuer documents. Each of 240 in-scope product scenarios used a temporary encrypted file-backed SQLite database that was closed, reopened and read before measurement.

- 1,766 benefit drafts prepared, persisted and read back.
- 289/332 source attempts succeeded; 43 failed: 11 HTTP status, 15 product identity, 12 blocked redirect, 4 response size, 1 unsupported type.
- 1,049 benefit-passage candidates were found. This is not independently adjudicated precision or verified applicability.
- 2,699/37,086 structured field slots had candidates (7.28%); 46 stale, 1,319 unknown with candidates, and 34,387 unknown without candidates.
- 258 fresh comparable reward-rate candidates: 1 explicitly dated, 257 undated. Four same-source/source-variant groups remain unresolved and no rates were corroborated.
- Personalized applicability remained unknown for all 1,766 benefit drafts. Fixture record creation actions and owner interactions were zero because cards were preseeded; elapsed time saved was not measured.

The sanitized aggregate is `../logs/a1-w1-issuer-benefit-all-in-scope-v59-2026-12-12.json`. Raw public-source text stayed under `/tmp` and was not committed. No account credentials, private household data, or external financial/merchant actions were used.

## Independent regressions

- Exact issuer redirect unit tests verify successful canonicalization and rejection of altered/unknown query values.
- Return-date unit tests pass 4/4. The rendered refreshed-conflict regression passes on Chromium desktop, WebKit desktop, Chromium mobile and WebKit mobile (4/4); new conflicting source dates clear stale prefilled evidence while preserving unrelated owner-edited fields.
- Exact payment matcher tests pass 5/5; the matching function itself requires exact merchant identity as well as payment suffix, amount, currency, and date.
- Full Node 26.13 suite passes 633/633 with zero skips.
- Optimized build and post-build TypeScript check pass. The frozen bundle retains 638 wallet IDs and all 971 requirement IDs; release mapping remains R1=794, R2=142, R3=35.
- Logs: `../logs/a1-w1-unit-v59-2026-12-12.log`, `../logs/a1-w1-return-conflict-e2e-v58-2026-12-12.log`, `../logs/a1-w1-build-v58-2026-12-12.log`, `../logs/a1-w1-typecheck-v58-2026-12-12.log`, `../logs/a1-w1-bundle-v58-2026-12-12.log`, and `../logs/a1-w1-release-scope-v58-2026-12-12.log`.

## Limits and release boundary

This qualifies deterministic source acquisition, encrypted persistence and replay in synthetic product scenarios; it does not qualify all issuer terms, source precision, completeness, live household coverage, account-specific eligibility, monetary optimization or owner effort. In particular, only 7.28% of benefit field slots have a candidate, 257/258 fresh comparable earning rates are undated, and every household applicability value remains unknown. The stable production release and all nine R0 gate states are unchanged. Actual mailbox/card/transaction authorization, physical recovery and owner qualification remain open. R1–R3 are deferred, and the original 971 requirement IDs remain preserved.
