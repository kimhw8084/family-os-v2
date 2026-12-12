# Catalog source-scope correction — isolated A1/W1 candidate

## Finding

The pinned 428-product community snapshot included one discontinued Wells Fargo Bilt 1.0 row whose cited product URLs described the different Column-issued Bilt Card 2.0 product, plus six issuer rows with only old archived product-page captures (2016–2021). Projecting these as current outlines could create financial drafts from evidence that does not support the product generation or current terms.

The Bilt transition notice states that Wells Fargo-issued Bilt 1.0 cards were retired after February 6, 2026 and distinguishes the current Column-issued product: https://support.biltrewards.com/hc/en-us/articles/40834037331085-Bilt-Card-2-0-Transition.

## Change

Keep all seven catalog products discoverable, with explicit scope notes and a review link. For these rows, withhold benefit descriptions, annual fees, reward structures, welcome offers, current snapshot dates, and mismatched/archived citations. Do not persist evidence links containing long numeric identifiers in wallet records; they are display-only. Saving a product with no safe outline now reports the source limitation and avoids an API call that previously returned a retry error. The test fixture for no-link community welcome-reference automation now uses an in-scope ICBC product; archived offer rows are not used to imply current bonus terms.

## Qualification

- Catalog: 428 products; 247 raw community benefit products; 240 projected source-in-scope benefit products; 7 source-scope exclusions. The safe 240/240 have at least one allowlisted URL candidate (298 URLs total). URL presence does not prove reachability or term coverage.
- Representative synthetic run: 21 products, 130/130 drafts created/projected and read after close/reopen of encrypted databases; 42/42 source attempts persisted successfully. This measures candidate persistence, not accuracy or household automation.
- Benefit matching found source passages for 91/130 outlines; matches were not independently adjudicated.
- Structured fields: 408/2,730 slots had candidates (14.95%); 67 are stale, 131 unknown despite candidates, and 2,322 unknown without candidates.
- Of 42 comparable reward-rate candidates, zero were explicitly effective-dated or corroborated; applicability remains unknown for all 42, with one source-variant group unresolved.
- Community welcome reference tests now accept 180 safe normalized hints; this remains a synthetic pinned-catalog projection, not current issuer coverage.
- Full Node 26.13 unit suite: 625/625; optimized build, post-build TypeScript check, frozen bundle (638 wallet IDs, 971 requirements), 971 release map, and `git diff --check` pass.
- Card-catalog E2E: 32/32 across Chromium/WebKit desktop/mobile; source-scope regressions: 8/8 across the same profiles. Rendered picker and saved-card states were reviewed at desktop and mobile sizes.

Logs and sanitized aggregate: `evidence/logs/a1-w1-unit-v53-2026-12-12.log`, `a1-w1-build-v53-2026-12-12.log`, `a1-w1-typecheck-v53-2026-12-12.log`, `a1-w1-bundle-v53-2026-12-12.log`, `a1-w1-release-scope-v53-2026-12-12.log`, `a1-w1-issuer-benefit-broad-v51-2026-12-12.json`, `a1-w1-card-catalog-full-e2e-v52-2026-12-12.log`, and `a1-w1-catalog-source-scope-rendered-e2e-v13-2026-12-12.log`.

## Limits

No independent human precision/recall review, actual held-card or account-offer data, personalized benefit applicability, transaction matching, owner-effort measurement, real notification, backup recovery, or household source coverage is qualified. Nearly 85% of sampled structured benefit slots still have no candidate, and the sampled reward candidates remain unusable for household calculations. Stable production and all nine R0 gate statuses are unchanged. All original 971 IDs remain preserved; R1–R3 remain deferred.
