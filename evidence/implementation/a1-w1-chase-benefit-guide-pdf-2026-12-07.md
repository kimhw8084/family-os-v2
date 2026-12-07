# Chase issuer benefit guide, product page, and replay qualification — 2026-12-07

## Scope

This read-only source check exercised the isolated `codex/a1-w1-automation-foundation` candidate, not stable production. The only external bytes came from [Chase Sapphire Reserve Guide to Benefits](https://www.chasebenefits.com/K113-006/pdf/BGC11559.pdf). All card and benefit rows were created in an in-memory synthetic household; private payload records used a synthetic encryption key. No household card, mailbox, payment, or retailer data was loaded.

## Source result

- HTTP `200`, `application/pdf`, 492,525 bytes; SHA-256 `f9e6aae55f2d0e741e5802d1896b87baab8d77d53b3f5675b03cd47daf98e56a`.
- The parser extracted the guide's explicit edition date `2026-06-11` and captured it separately from retrieval time. At the qualification date this edition is outside the 45-day freshness window, although the fetch itself is fresh.
- Saving one synthetic Chase Sapphire Reserve product automatically prepared **18/18** private unknown benefit drafts. The persistent issuer worker matched exact benefit headings for **13/18** candidate definitions. This is heading coverage, not independently adjudicated precision or proof that all terms were extracted.
- For `return-protection`, the persisted source projection kept account applicability unknown. `amountKind`, `coverageLimits`, `merchantConstraints`, and `eligibility` were retained only as **stale candidates**; current amount schedule, reward rate, currency, cadence, enrollment, exclusions, renewal, expiration, and benefit-specific effective dates remained unknown. No current amount or allowance was selected.
- An unchanged seven-day replay returned `changed=false`, wrote no additional source snapshot (**1 → 1**), propagated no wallet update (**0**), and preserved the benefit record revision (**3 → 3**).

The source edition date is document-level evidence; it does not establish that every account received those terms, that a card is eligible, or that a benefit was enrolled. A recent HTTP fetch does not make an old issuer edition current. The candidate now projects fields backed only by an explicitly stale edition as stale, keeps their evidence for review, labels source quotes as stale in the UI, and refuses to use those values to prefill current allowance terms.

## Second official page and durable synthetic persistence

A separate bounded pass sent the same production worker through the allowlisted guide PDF and the current Chase Sapphire Reserve product page. Both returned HTTP 200 and were saved as content-hashed snapshots in a temporary encrypted SQLite file. The worker automatically created **18/18** unknown benefit drafts; after closing and reopening the database file, the card, two source snapshots, and the Edit benefit projection were still readable. The file and synthetic keys were then discarded.

The product page had no explicit source-edition date, so its edition freshness remains unknown. The household UI now states that missing edition date beside the recent-fetch status instead of letting retrieval recency stand alone. The page did contain a benefit-specific effective-from date of **2026-01-01** and produced unconfirmed source candidates for a **$250** statement-credit component and a **$500 calendar-year maximum** for The Edit. The persisted projection attached both amounts to the product-page evidence; account applicability stayed unknown. Enrollment, benefit end date, renewal, and expiration stayed unknown. This is useful structured source extraction from one public product page, not evidence that the household holds the card or qualifies for the terms. The older PDF remains separately marked stale. The saved output, including source hashes and reopened-record counts, is `evidence/logs/a1-w1-chase-live-source-chain-2026-12-07.log`.

That page also showed a classification defect: “will not earn points” had been stored in benefit `exclusions`. It now lives in a separate `rewardExclusions` field so benefit eligibility and reward earning rules remain distinct. The parser regression confirms the clause does not create a false benefit exclusion. This improves the taxonomy for bonus/spend reconciliation; no owner interaction reduction has yet been measured from the change.

## Cross-module automation evidence and limitations

The candidate already persists safe issuer credit/bonus effects and exact-match Amazon payment suggestions. Existing independent synthetic fixtures report two persisted benefit-use records plus one bonus activity from seven issuer observations, with ambiguous/unauthorized/over-cap exceptions; the exact payment matcher reports two expected unique suggestions, one ambiguous, six none and three unavailable across 12 cases, with zero false suggestions. A refreshed conflicting return-date source clears the stale prefilled date and evidence while preserving unrelated owner text. These measures come from synthetic fixtures and do not establish household behavior or time saved.

Amazon source-fixture qualification remains bounded: **4/7** order messages qualify for automatic pending persistence; current order parser population is **84/200 (42%)** fields in the recorded fixture, with missing facts explicit. Item keep/return decisions remain owner-controlled. Actual mailbox coverage, order/deadline/refund accuracy, household exception rate, and owner effort remain unmeasured.

## Verification

- [Live-source synthetic-database persistence log](../logs/a1-w1-chase-guide-worker-persistence-2026-12-07.log).
- Issuer parser/worker + exact payment matcher tests: **26/26** passed, zero skips — `evidence/logs/a1-w1-benefit-payment-focused-2026-12-07.log`.
- Field classification and issuer worker tests: **21/21** passed, zero skips — `evidence/logs/a1-w1-benefit-field-fixtures-2026-12-07.log`.
- Full Node 26.13 unit suite after the reward-exclusion category correction: **545/545** passed, zero skips — `evidence/logs/a1-w1-final-unit-2026-12-07.log`.
- Benefit source review is exercised across Chromium/WebKit desktop/mobile in `evidence/logs/a1-w1-benefit-edition-freshness-final-e2e-2026-12-07.log`; rendered stale-edition views are `evidence/screens/wallet-benefit-stale-edition-*.png`.
- The reward-exclusion source disclosure is exercised in the four-profile Chromium/WebKit E2E `evidence/logs/a1-w1-benefit-classification-final-e2e-2026-12-07.log`; rendered candidates are `evidence/screens/wallet-benefit-reward-exclusions-*.png`.
- Exact merchant matching unit evidence: `tests/purchases/payment-suggestion.test.mjs` checks that the matcher itself rejects a wrong or missing merchant, and the 12-case fixture has zero false suggestions.
- Return-date conflict E2E evidence: `evidence/logs/a1-w1-return-source-conflict-final-e2e-2026-12-07.log` (four browser profiles).
- Stable production remains on `main`; no deployment, household-source authorization, real financial action, or owner gate changed.

## Outstanding qualification

Public issuer URL coverage and heading matches are not source coverage for the family's cards. The guide is stale, five benefit candidates had no exact heading match, and current benefit fields are therefore not qualified by this source. There are still no authorized household mailbox/card records, no measured household effort or live matching accuracy, and no staged real-record backup restore. R0 remains open and R1–R3 remain deferred.
