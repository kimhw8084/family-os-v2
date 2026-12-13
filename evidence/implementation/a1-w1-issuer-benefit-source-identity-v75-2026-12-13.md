# Issuer benefit source identity, conflict, and freshness qualification

Date: 2026-12-13 (America/Chicago)  
Candidate: `codex/a1-w1-automation-foundation`, isolated from stable production  
Source-intelligence version: `issuer-benefit-intelligence@75`

## Changes

- Added exact official source routes for Capital One Spark 1.5% Cash Select and Discover it Secured. Product identity checks still reject sibling products. The Spark page parser now stops before the following “More Cash Back Cards” section, which had attributed neighboring card rates of 2% and 1% to Spark Select.
- A source whose saved parser projection is behind the current source-intelligence version is eligible for immediate refresh even when its next weekly fetch is scheduled later. Unchanged page bytes update the extracted projection in place and do not create a wallet revision when extracted terms are unchanged.
- A persisted source’s `last_content_sha256` identifies its current capture. Capture timestamps remain chronology and provenance; equal timestamps cannot make old and new revisions current together. Historical candidates remain visible, but only the authoritative current snapshot contributes a current value.
- Different current amounts for the same benefit, currency, kind, and cadence remain disputed when scope is the same or one schedule omits scope. A corrected latest source revision clears a superseded conflict. When the current source becomes stale, its usable value is cleared and its source candidates remain historical evidence.

The same-timestamp encrypted-worker regression failed before the fix by selecting an earlier snapshot. It now begins with a disputed source revision, processes a corrected same-time revision, points its source summary to `last_content_sha256`, selects the new $7.00 schedule, and retains the earlier conflicting $5.00 and $6.00 as candidates only.

## Independent risk checks

- Return-date draft reconciliation already clears prefilled evidence when a new source conflict appears. The WebKit desktop and mobile end-to-end regression passed 1/1 each; the test uses the project’s accessible checkbox interaction helper.
- Exact payment matching already checks normalized merchant identity inside both the exported candidate matcher and its suggestion wrapper. The 12-case independent synthetic fixture produced 2/2 exact unique matches, zero false suggestions, 1 ambiguous result, 5 no-match results, and 4 unavailable results; the wrong-merchant and missing-merchant controls fail closed. All six matcher tests passed.

## Broad public-source persistence run

The all-in-scope run used 240 synthetic held-card records, temporary encrypted SQLite databases, allowlisted public issuer sources, a close/reopen persistence boundary, and captured-response replay. It prepared and read back 1,774/1,774 benefit drafts. There were 307 pinned URL candidates; 339 attempts produced 313 persisted successful snapshots and 26 fail-closed attempts. All 313 successful sources replayed unchanged. Seventeen of the 240 included products had no successful source; 1,121/1,774 benefit outlines matched a passage across 181 products.

| Structured field | Candidate-bearing slots |
| --- | ---: |
| Amount schedule | 138/1,774 (7.78%) |
| Cadence | 204/1,774 (11.50%) |
| Enrollment requirement | 81/1,774 (4.57%) |
| Merchant constraints | 224/1,774 (12.63%) |
| Eligibility | 158/1,774 (8.91%) |
| Exclusions | 179/1,774 (10.09%) |
| Renewal | 29/1,774 (1.63%) |
| Expiration | 35/1,774 (1.97%) |
| Effective from | 4/1,774 (0.23%) |
| Effective to | 9/1,774 (0.51%) |

Overall, 2,922/39,028 instrumented benefit field slots had candidates (7.49%). This denominator includes fields that may not apply to a particular benefit; it is not semantic completeness, recall, or match accuracy. Only 2/406 fresh comparable reward-rate candidates had explicit effective dates; 404 were undated. All 40 public welcome-offer candidates had unknown applicability and no explicit dates. All 1,774 account-specific benefit applicability states remained unknown. Seven archived or variant-mismatched catalog products were excluded from acquisition scope.

The two new official source routes persisted through database close/reopen: Spark Select created 8/8 drafts and matched 8/8 benefit outlines; Discover it Secured created 9/9 drafts and matched 8/9 outlines. Both returned no explicit source-edition date. These matches are not independently adjudicated.

The synthetic worker created 1,774 draft records after 240 card fixtures were already present. Zero manual record-creation actions and zero qualification-owner interactions do not measure card discovery, household effort, or time saved. No independent adjudication of every passage match, household source authorization, real card, mailbox, transaction, or purchase was used.

## Verification

- Focused issuer worker regressions: same-timestamp correction, parser-version refresh, source conflict, and same-source revision tests passed.
- Full Node 26.13 suite: 674 passed, 0 failed, 0 skipped.
- Return-date source-conflict browser regression: WebKit desktop 1/1 and WebKit mobile 1/1. Payment matcher tests: 6/6, including the independent 12-case evaluation.
- TypeScript typecheck and optimized Next.js build passed.
- Bundle verifier passed with 638 wallet requirements and all 971 IDs preserved; release-scope check passed with R1=794, R2=142, R3=35.
- Full sanitized public-source metrics: `evidence/logs/a1-w1-issuer-benefit-all-catalog-v75-2026-12-13.json`.
- Test logs: `evidence/logs/a1-w1-issuer-benefit-v75-full-unit-2026-12-13.log`, `evidence/logs/a1-w1-issuer-benefit-v75-typecheck-2026-12-13.log`, `evidence/logs/a1-w1-issuer-benefit-v75-build-2026-12-13.log`, and `evidence/logs/a1-w1-return-date-conflict-v75-webkit-2026-12-13.log`, and `evidence/logs/a1-w1-purchase-payment-merchant-boundary-v75-2026-12-13.log`.

This qualifies source parsing and encrypted synthetic persistence only. It does not qualify household use, source completeness, personal eligibility, source accuracy, savings, R0, or production rollout. R1–R3 and all 971 requirement IDs remain preserved; stable production is unchanged.
