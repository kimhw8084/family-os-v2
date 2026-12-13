# Issuer benefit source correctness and reward-tier qualification

Date: 2026-12-13 (America/Chicago)  
Candidate: `codex/a1-w1-automation-foundation`, isolated from stable production  
Source-intelligence version: `issuer-benefit-intelligence@76`

## Automatic evidence improvements

- Added exact public source routes for Capital One Spark 1.5% Cash Select and Discover it Secured; sibling-product identity checks remain in place. The Spark page parser stops before the following “More Cash Back Cards” section, which had attributed neighboring 2% and 1% card rates to Spark Select.
- Parser-version mismatches now trigger an immediate source refresh even if normal weekly polling is not due. Unchanged bytes update the projection without adding a wallet revision when extracted terms did not change. Persisted `last_content_sha256` selects the current capture even when capture timestamps tie.
- A corrected latest source revision clears a superseded amount dispute; a current dispute with unspecified scope stays unresolved. Stale source values become unusable while historical candidates remain visible.
- A public issuer-source capture from `https://www.americanexpress.com/en-us/business/credit-cards/blue-business-cash/` revealed that a capped cash-back clause retained the 2% headline rate but omitted the lower rate after the stated annual spend threshold. The parser now represents the headline and above-cap rates, threshold amount, and calendar-year cadence as one clause-bound schedule. The regression preserves source effective dates as unknown when none are stated and keeps personal applicability unknown.

## Independent risk checks

- The edited return-date flow clears stale prefilled evidence when refreshed candidates conflict. The regression passed in WebKit desktop and mobile, 1/1 each.
- The exact purchase-payment matcher already compares normalized merchant identity within the matcher, not only in its caller. Its six tests passed. The independent 12-case synthetic fixture produced 2/2 exact unique matches, no false suggestions, one ambiguous result, five no-match results, and four unavailable results; wrong or missing merchant identity fails closed.

## Broad public-source encrypted persistence run

The v76 run used 240 synthetic held-card records, temporary encrypted SQLite stores, allowlisted public issuer sources, database close/reopen before readback, and captured-response replay. It persisted and read back 1,774/1,774 benefit drafts. There were 307 pinned source candidates; 339 attempts produced 312 successful persisted snapshots and 27 fail-closed attempts. All 312 successful sources replayed unchanged. Seventeen products had no successful source; 1,094/1,774 benefit outlines matched a passage across 180 products. Seven archived or variant-mismatched products were excluded from the 240-product source scope.

The parser reported 2,854/39,028 candidate-bearing instrumented slots (7.31%). This 22-field denominator includes fields that may not apply to every benefit and is not completeness, recall, precision, or accuracy. Candidates appeared on 135/1,774 amount schedules, 204 cadence fields, 80 enrollment fields, 223 merchant constraints, 155 eligibility, 179 exclusion, 28 renewal, 35 expiration, 4 effective-from, 8 effective-to, and 4 enrollment-deadline fields. Only 3/409 fresh comparable reward-rate candidates were explicitly effective-dated; 406 were undated. All 38 public welcome offers had unknown applicability and no explicit dates. All 1,774 account-specific benefit applicability states remained unknown.

The live public Blue Business Cash product page persisted through close/reopen: 8/8 drafts, 1/1 source, 8/8 benefit outline matches, and an unchanged 1/1 replay. Its sourced reward projection now retains 200 basis points through $50,000 of calendar-year spend and 100 basis points thereafter. The issuer capture did not state a source effective date; household applicability remains unknown. No rate was applied to an actual household account or spending history.

The qualification prepared benefit drafts for 240 card fixtures that were already present. Zero fixture record-creation actions and zero owner interactions do not measure real household effort or time saved. No independent human adjudication of every source match, live mailbox, household card, bank transaction, purchase, or personal eligibility was performed.

## Verification

- Focused capped-tier parser regression: 1/1. Full Node 26.13 suite: 675 passed, 0 failed, 0 skipped.
- Payment matcher: 6/6, with the independent 12-case evaluation described above.
- Return-date source-conflict browser regression: WebKit desktop 1/1 and WebKit mobile 1/1. Capped reward-tier review E2E: four profiles across Chromium/WebKit desktop/mobile.
- The capped reward schedule rendered and interacted correctly in Chromium and WebKit desktop/mobile (4/4). The screenshot captures were inspected; the amount boundary, post-cap rate, unknown applicability, and collapsed source-clause control are visible. Screenshots: `evidence/screens/card-reward-capped-tier-chromium-desktop.png`, `evidence/screens/card-reward-capped-tier-webkit-desktop.png`, `evidence/screens/card-reward-capped-tier-chromium-mobile.png`, and `evidence/screens/card-reward-capped-tier-webkit-mobile.png`.
- TypeScript typecheck and optimized Next.js build passed. Bundle integrity passed with 638 wallet and all 971 IDs preserved; release-scope check verified 971 mappings with R1=794, R2=142, and R3=35.
- All-catalog sanitized aggregate: `evidence/logs/a1-w1-issuer-benefit-all-catalog-v76-2026-12-13.json`.
- Test logs: `evidence/logs/a1-w1-issuer-benefit-v76-full-unit-2026-12-13.log`, `evidence/logs/a1-w1-issuer-benefit-v76-typecheck-2026-12-13.log`, `evidence/logs/a1-w1-issuer-benefit-v76-build-2026-12-13.log`, `evidence/logs/a1-w1-card-reward-post-cap-v76-focused-unit-2026-12-13.log`, `evidence/logs/a1-w1-return-date-conflict-v75-webkit-2026-12-13.log`, and `evidence/logs/a1-w1-purchase-payment-merchant-boundary-v75-2026-12-13.log`, and `evidence/logs/a1-w1-card-reward-capped-tier-v76-e2e-2026-12-13.log`.

This qualifies deterministic candidate extraction, encrypted synthetic persistence/replay, and selected browser safety regressions only. It does not qualify household use, source completeness, personal eligibility, independent passage-match accuracy, savings, R0, or production rollout. Stable production is unchanged. All 971 IDs and R1–R3 remain preserved/deferred.
