# W1 issuer-assisted held-card discovery

Date: 2026-12-05

Scope: isolated development branch `codex/a1-w1-automation-foundation` only. The stable production `main` checkout and private deployment were not modified. This is engineering qualification with synthetic fixtures, not R0 or household qualification.

## Workflow

The Cards screen reads currently authorized Plaid observations from locally persisted history, up to a visible 25,000-observation ceiling. It groups active credit observations by a stable, opaque SHA-256 account reference built from the local source-account ID and provider account ID; neither raw identifier is returned to the browser. Grouping and catalog matching happen on the server, and the browser receives account candidates rather than transaction amounts or descriptions. It checks every distinct observed account name in each group against the pinned product catalog. The UI proposes a card only when every observed name maps to the same unique, exact catalog product. Ambiguous, issuer-only, unavailable, and unmatched names remain review exceptions. Non-credit and currently unauthorized observations are excluded.

An exact product-name observation may be supported by other distinct names only when each either repeats the same exact product or identifies the same issuer without naming a product. Any other unique or ambiguous product label, competing issuer, or missing exact product name stays an exception. The proposal uses the product-specific observation as its evidence, not a later generic issuer label. The owner must press **Confirm held card** before Family OS creates an encrypted card record. That record retains the opaque source-account reference, observation provenance, product catalog version and citations, and an optional last-four mask. It may prefill the public annual-fee hint and benefit descriptions. Fee remains `estimated`; account eligibility and accepted welcome-offer terms remain `unknown`. The workflow does not create issuer benefit contracts, mark benefits applicable, match spend to benefits, advance a welcome bonus, or post the source transaction to the confirmed ledger.

The catalog is a pinned OpenCard DB v0.4.2 snapshot. It contains 428 US credit-card products, with field counts measured at import:

| Public snapshot field | Products populated |
| --- | ---: |
| Issuer, official product URL, cited source, last verified date | 428 / 428 each |
| Annual-fee value | 406 / 428 |
| Reward structure | 428 / 428 |
| Signup-bonus description | 251 / 428 |
| Benefit descriptions | 247 / 428 |

These counts describe fields present in a community snapshot, not completeness, freshness of every source, account ownership, or issuer terms. The source license, revision, archive hash and attribution are in `packages/modules/wallet/catalog/NOTICE.md`.

## Synthetic measurement

The browser fixture contains six transaction observations: two for one exact-name account, one ambiguous product name, one issuer-only name, one depository account, and one otherwise exact credit account whose source has been revoked. It produces three currently authorized credit-account groups; duplicate observations are grouped under the same opaque account reference, and the revoked observation is excluded from discovery.

- Exact product proposals: **1 / 3** distinct credit accounts.
- Exceptions retained: **2 / 3** (one ambiguous, one issuer-only); the depository account is excluded.
- Synthetic exact-match precision: **1 / 1** proposed products. This is one positive example, not a general accuracy estimate.
- Persisted account fields from the single confirmation: issuer, product, last four, source-account reference, source observation reference, source label and observation timestamp.
- Catalog values attached: product ID, snapshot version, verification date, official URL, cited URLs, one estimated public annual fee, and four public benefit-description hints.
- Owner effort for the exact match: **one confirmation action**, with no issuer, product or last-four typing. The annual fee was not entered because the snapshot value is retained only as an estimate. The fixture did not measure elapsed time and does not include the separate source-authorization steps.
- Still unknown after save: opened date, exact renewal date, actual annual fee/credits, accepted offer, issuer eligibility, applicable benefit terms and benefit-usage match.

The current scan traverses every locally stored page up to 25,000 observations; the screen says when that bound truncates stored history. Reaching the end of locally persisted pages does not prove that an institution or provider supplied complete account history, so external source coverage remains unknown. An absent or unsupported source name is not treated as a missing card being absent from the household.

## Verification

- `tests/wallet/card-catalog.test.mjs` and `tests/platform/plaid-transactions.test.mjs`: **11 passed, 0 failed**. The connector test asserts that the opaque account reference is stable, raw provider/local account IDs are absent, a current authorized source can inform discovery, and a revoked source cannot (while its historical observation remains owner-readable).
- `tests/e2e/wallet-card-catalog.spec.ts`: **8 / 8 browser executions passed** across Chromium and WebKit, desktop and mobile. Tests cover authenticated catalog reads, anonymous denial, exact-match persistence, estimated-vs-unknown terms, ambiguous exceptions, duplicate observation grouping, revoked-source exclusion, keyboard confirmation and Axe checks for the discovery region.
- TypeScript check and optimized Next.js production build passed. `/api/v1/wallet/card-catalog` is present in the build route manifest.
- Rendered discovery screenshots are `evidence/screens/wallet-card-source-discovery-{chromium-desktop,webkit-desktop,chromium-mobile,webkit-mobile}.png`.

All browser source responses are synthetic. The server summary endpoint returns no amounts, merchant descriptions, provider account IDs, or raw source IDs to the browser. This feature has not been deployed to production; no household Plaid account, card, benefit, bonus, or financial record has been read or created. Real source coverage, real-world match precision, household card-field coverage, and actual minutes saved are not measurable until an owner-authorized source and real records pass the R0 recovery gates.

Captured command output: `unit-source-authorization.log`, `e2e-source-authorization-four-profile.log`, `typecheck-source-authorization.log`, `build-source-authorization.log`, `bundle-source-authorization.log`, and `screenshots.sha256` in this directory. The source-authorization runs are the evidence for the revocation regression. The current same-issuer corroboration behavior and updated 2/4 synthetic fixture are qualified in `../a1-w1-card-discovery-same-issuer-corroboration-2026-12-07.md`; the earlier 1/3 measurement above is preserved as the historical baseline.
