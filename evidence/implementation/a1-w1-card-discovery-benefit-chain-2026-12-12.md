# Persisted card discovery to benefit preparation

Date: 2026-12-12 (America/Chicago)

Candidate: isolated `codex/a1-w1-automation-foundation` branch. Stable production was not changed. This qualification used synthetic encrypted SQLite records and a local issuer-page response fixture; no household financial records, mailbox, or provider credentials were used.

## Automatic chain

1. An enabled owner-authorized issuer transaction source supplies saved credit-account observations. The reconciler groups the observations and requires an exact supported public-catalog product match.
2. One exact match creates a deterministic private `card_account` with `lifecycle=discovered`. It retains the opaque issuer account reference, masked suffix, matching observation, catalog snapshot and provenance. It writes at most 100 new card drafts per worker tick; any further exact matches are counted and retried on the next scheduled pass. This bounds database work without permanently stopping at the first 100 accounts. The source does not establish account ownership, product variant, account fee, renewal date, personal application eligibility, or bonus; those values stay unknown.
3. Later exact evidence refreshes the unconfirmed draft. Ambiguous or changed product evidence creates one private review action and does not rewrite the existing card identity. The reconciler replay creates no duplicate card.
4. A persistent benefit worker accepts the unconfirmed card draft and creates the supported catalog benefit drafts, counting unsupported outlines separately. A subsequent worker tick fetches a product-allowlisted issuer page, stores a content-hashed source snapshot, extracts only matching clauses, and propagates them as unconfirmed candidates. A non-exact monetary coverage amount remains unknown.
5. The owner confirms the exact held account once, without entering repeated card fields. That action activates the card and synchronously prepares any remaining catalog benefit drafts. The owner may instead mark it not held, which archives it from active wallet flows. The private source-review list loads the first 20 groups and provides further pages until every scanned group is reached. Benefit and personalized account terms remain separate owner/source decisions.

## Measured fixture outcomes

- 1 exact supported account group among 2 observed groups created 1 encrypted owner-private card draft; the other account stayed ambiguous.
- Replaying the issuer history created 0 additional card records; the same issuer account still had exactly 1 card record.
- A separate 137-exact-account fixture created 100 drafts on the first tick and the remaining 37 on the next; a third pass created zero additional drafts. This verifies bounded throughput and eventual persistence beyond the former permanent 100-account ceiling.
- The source-review UI loaded 20 of 21 groups, fetched the next offset, exposed the final ambiguous group, and reached a zero-remaining state across the four browser profiles.
- The benefit worker persisted the current catalog's reportable benefit outlines for that card. The test compares the saved draft count to the worker's creation count and verifies that every saved item remains unconfirmed; unsupported outlines are counted separately.
- The synthetic public-page response produced a persisted source URL and SHA-256 snapshot, and source-bound evidence for eligibility, exclusions, renewal, and effective-period candidates. Coverage-limit money remained unknown because the amount did not satisfy the exact matcher.
- Exact account confirmation required 1 owner decision and 0 repeated card-field entries. The separate ambiguous case required exception handling. These are fixture interaction counts, not a household effort estimate.
- No external source request occurred in the persisted integration. The source body is intentionally synthetic even though the request URL is the pinned product URL. This run establishes worker/persistence wiring only; it establishes neither issuer reachability nor official source coverage, extraction precision/recall, freshness, or personalized terms.

## Verification evidence

- Full Node 26.13 suite: **600 passed, 0 failed, 0 skipped** — `evidence/logs/a1-w1-card-chain-full-unit-2026-12-12.log`.
- Focused source/persistence/lifecycle tests: **17 passed, 0 failed** — `evidence/logs/a1-w1-card-chain-focused-unit-2026-12-12.log`.
- Browser suite: **16/16** across Chromium desktop, WebKit desktop, Chromium mobile, and WebKit mobile; four tests per profile. It exercises exact and ambiguous matching, paging beyond 20 groups, owner confirm/not-held actions, persistence readback, and accessibility checks — `evidence/logs/a1-w1-card-chain-e2e-2026-12-12.log`.
- Rendered screens: `evidence/screens/wallet-card-automation-chain-chromium-desktop.png`, `...-webkit-desktop.png`, `...-chromium-mobile.png`, `...-webkit-mobile.png`.
- TypeScript typecheck, optimized Next.js build, `git diff --check`, and frozen release-scope verification passed. The scope checker confirms all **971** original mappings remain intact: R1=794, R2=142, R3=35. Logs: `evidence/logs/a1-w1-card-chain-typecheck-2026-12-12.log`, `...-build-2026-12-12.log`, `...-diffcheck-2026-12-12.log`, `...-scope-2026-12-12.log`.

## Remaining qualification limits

The source sample is synthetic for this workflow. Household card discovery rate, source-term completeness/currentness, candidate precision and recall, transaction-to-benefit matching accuracy, false-match frequency, actual owner effort, and money saved have not been measured. The separate issuer reward-source audit reports 0/36 fresh comparable rate candidates with explicit effective dates, eight of 247 benefit-bearing catalog products without a product-specific allowlisted source URL, and unknown personalized applicability for all sampled sources. The strict Amazon historical fixture remains 4/7 automatic persistence and 41.7% eligible-order field population. No real household source, records, notifications, devices, recovery, or live workflow is qualified here. R0 remains open; stable production is unchanged; R1–R3 remain deferred.
