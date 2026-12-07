# Bounded issuer-history expansion — 2026-12-05

## Scope and production boundary

This change is isolated to development branch `codex/a1-w1-automation-foundation`. The clean production checkout and deployed Family OS release remain unchanged. All test accounts and transaction observations are synthetic. No bank authorization, retailer action, household record, paid service, or source credential was used.

The change removes an accidental 100-observation ceiling from the existing W1 card-discovery, benefit-credit candidate, and welcome-bonus candidate workflows. It does not make those workflows live-qualified or mark any requirement complete.

## Behavior

- `apps/web/lib/issuer-observation-history.mjs` reads locally persisted issuer observations in pages of up to 1,000, with a hard maximum of 25,000 observations per scan. Exact replay duplicates are deduplicated. Conflicting duplicate identities, malformed pages, cursor loops, stalled cursors, invalid references, or a caller-supplied ceiling above 25,000 fail closed.
- A scan that reaches its bound while another local page exists returns `truncated=true`. Exhausting local rows still returns `providerCoverage="unknown"`; locally saved history cannot prove that an institution or provider supplied complete statements.
- Card discovery groups currently authorized credit observations on the server. The summary response contains an opaque account reference, a four-digit mask when available, current names, source label, dates, exact catalog result or review reason, and scan metadata. It does not send raw provider/local account IDs, transaction amounts, or merchant descriptions to the browser. The existing raw transaction API remains separately paged and capped at 100.
- Benefit-credit and bonus candidate scans use the same bounded history utility. Candidate creation still rechecks current connector/source consent, exact account/card linkage, owner-confirmed terms, money and dates, and stable observation identity. It remains a review suggestion; no candidate becomes an automatic canonical ledger entry.
- Benefit-pattern creation now revalidates against that same bounded history utility. A regression fixture places 101 newer unrelated observations ahead of four recurring credits, verifies the ordinary latest-100 page cannot see any of them, then proves the full-history suggestion can be saved. Consent revocation still removes currently unauthorized candidates.
- The Cards screen reports local scan size and unknown provider coverage. It states when the 25,000-row ceiling leaves older local activity unchecked. The optional match explanation is shown only when there are account rows to explain. Responsive screenshots were regenerated after the final copy change.

## Automation and effort measurements

There is **no live household issuer source**. Live card/benefit field coverage, match accuracy, exception frequency, and owner time saved are not measurable.

The synthetic card-discovery scenario scanned 2,501 saved observations and produced 3 distinct authorized credit-account groups. One exact catalog product proposal was correct for the single positive example; two accounts remained exceptions (ambiguous product and issuer-only name). A synthetic depository account was excluded. The exact proposal required one confirmation and no issuer, product, or last-four typing. This is `n=1` positive precision, not a general accuracy estimate. Full method and catalog field counts: `evidence/implementation/w1-card-discovery/README.md`.

The synthetic boundary scenario supplied 25,001 observations; the scan returned exactly 25,000 across 25 pages, marked the result truncated, and kept provider coverage unknown. A 10-run in-memory microbenchmark of this helper measured median 2.71 ms, p90 3.66 ms, and maximum 4.86 ms on this Mac. This excludes SQLite encryption/storage, catalog matching, HTTP serialization, and concurrent workload, so it is not a production latency measurement. Raw results: `evidence/implementation/w1-card-discovery/issuer-history-scan-benchmark-2026-12-05.json`.

Amazon purchase automation is measured separately in `evidence/implementation/amazon-automation-measurement/README.md`: on an eight-message constructed fixture, candidate classification was 8/8, supported recall 7/7, candidate precision 7/7, extraction precision 37/37 asserted facts, and replay determinism 8/8. Only 2/4 order cases met strict automatic-observation eligibility; that fixture removed two order-confirmation clicks but retained four item outcome choices. Neither measurement says anything about a real mailbox or household effort.

For benefit usage, owner-entered evidence-backed terms, source artifact, linked card, and exact statement-credit descriptor are still prerequisites. An exact posted issuer credit can then be prefetched and owner-confirmed with integer-minor-unit balance math. Purchase-to-benefit applicability, complete issuer benefit catalog population, cadence, and eligibility inference are not implemented. For bonuses, the owner still discovers and confirms the offer terms; the candidate only proposes exact-account/date observations. Offer discovery and eligibility remain manual evidence review.

## Verification evidence

- Focused W1, Plaid, catalog, benefit, bonus and independent money-oracle tests: **47 passed, 0 failed, 0 skipped** — `evidence/logs/a1-w1-issuer-history-focused-unit-final-2026-12-05.log`.
- Historical benefit-save regression: **7 passed, 0 failed, 0 skipped** for bounded-history and pattern rules; the interactive save/revocation regression passed **4/4** across Chromium/WebKit desktop/mobile — `evidence/logs/a1-w1-benefit-history-save-regression-unit-2026-12-05.log`, `evidence/logs/a1-w1-benefit-history-save-regression-e2e-final-2026-12-05.log`.
- After the save-path correction, the TypeScript check and optimized production build passed, and frozen-bundle/release-scope verification retained **638 wallet IDs** and **971 requirements** with R1=794, R2=142, R3=35 — `evidence/logs/a1-w1-benefit-history-save-regression-typecheck-2026-12-05.log`, `evidence/logs/a1-w1-benefit-history-save-regression-build-2026-12-05.log`, `evidence/logs/a1-w1-benefit-history-save-regression-bundle-2026-12-05.log`, `evidence/logs/a1-w1-benefit-history-save-regression-scope-2026-12-05.log`.
- Interactive card catalog/discovery/truncation browser tests: **12/12** across Chromium desktop/mobile and WebKit desktop/mobile, with zero skips — `evidence/logs/a1-w1-issuer-history-e2e-final-2026-12-05.log`.
- Strict TypeScript check and optimized production build passed — `evidence/logs/a1-w1-issuer-history-typecheck-final-2026-12-05.log`, `evidence/logs/a1-w1-issuer-history-build-final-2026-12-05.log`.
- Frozen specification check passed with all **638 wallet IDs** and **971 requirements/tests** preserved; screen contracts and checksums passed. Release-scope check preserved R1=794, R2=142, R3=35 — `evidence/logs/a1-w1-issuer-history-bundle-check-final-2026-12-05.log`, `evidence/logs/a1-w1-issuer-history-scope-check-final-2026-12-05.log`.
- Rendered desktop/phone captures for the match list and truncated scan are under `evidence/screens/wallet-card-source-discovery-*.png`. The final truncated phone and desktop captures were visually inspected after the copy/disclosure revision.

## What remains unresolved

The stable production release has zero connected household mailboxes or issuer accounts and zero imported household cards, transactions, orders, benefits, returns, or refunds. Live source coverage remains unknown. R0 still requires owner-authorized sustainable source access, a non-sensitive encrypted backup/restore followed by staged real-data recovery, household account and scope checks, and physical-device installation/notification verification. `qualification/r0-status.json` remains authoritative; `controlledUseAllowed=false`.

This candidate does not identify every card from incomplete institution history, populate issuer-specific applicable benefits, find welcome offers, decide cardholder eligibility, or match purchases to benefits. It does not submit return, issuer, financial, or merchant actions. The original 971-ID specification and all 638 wallet controls remain preserved for later qualification.
