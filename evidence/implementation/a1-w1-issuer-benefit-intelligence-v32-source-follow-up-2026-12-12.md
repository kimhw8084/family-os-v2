# Issuer source and lifecycle follow-up — parser v32

Date: 2026-12-12 (America/Chicago)

Candidate: isolated `codex/a1-w1-automation-foundation` worktree. The stable production release was not modified or deployed. The new official source was fetched without credentials; the qualification used synthetic owner/card data and a temporary encrypted file-backed SQLite database. No card application, payment, redemption, return, or other external financial/merchant action was submitted.

## Product-bound official source expansion

The card catalog listed the active NFL Extra Points Visa but the issuer source allowlist had no candidate for that product. The candidate now pins [Comenity's NFL Extra Points Rewards Program Terms](https://d.comenity.net/nflvisa/common/legal/rewardstermsandconditionsdisclosure.xhtml) only to `us-comenity-nfl-extra-points`; the existing issuer-host allowlist already covers `d.comenity.net`. Product-relevance tests reject using that URL for another Comenity card.

The actual legal page states an edition “As of December 21,2023,” followed by 3/2/1 points per dollar, eligible-purchase netting after returns/refunds/adjustments, third-party payment exclusions, five-year points expiration, and account-closure forfeiture. The actual fetch and SQLCipher close/reopen/readback persisted the edition date as `2023-12-21` at day precision and all three reward candidates. It did not create current or personalized facts: the edition is stale at capture time, all three rates are excluded from current reconciliation, the source provides no effective date for the owner's account, and applicability remains unknown. The page matched **0/2** catalog benefit outlines, so this is card-level reward/lifecycle coverage only.

The live source reproduced three extraction gaps and their scoped fixes:

- The source title's parenthetical and the no-space date comma prevented source-edition detection. The parser now accepts the dated terms-title layout while preserving it as edition provenance only.
- “Net Eligible Purchases” in a returns/refunds sentence was missed by card-level refund-treatment matching.
- “Points will be forfeited” was not recognized as an expiry/closure consequence.

The version advanced to `issuer-benefit-intelligence@32`, so retained same-content snapshots can be reparsed by the worker. Reconciliation correctly excludes the entire dated 2023 source as noncurrent instead of calculating against stale rates.

## Representative sample and integration qualification

The final broad public-source run selected **19** benefit-bearing card products, seeded synthetic held-card records, and wrote/read encrypted records after closing and reopening **19** SQLite databases:

- **97/97** synthetic benefit drafts persisted; **59/97** outlines had a source passage. Passage matching is not independently adjudicated precision, recall, or completeness.
- **37** source acquisitions succeeded and **2** Chase acquisitions failed. These two failures remain visible in the qualification JSON.
- The 1,746 structured benefit-field slots contained **315** candidate values across **191** candidate-bearing slots. **1,555** slots had no candidate; **67** field states were stale. Public source presence does not establish current account terms.
- Reward parsing produced **66** source-rate candidates. **40** were comparable under the source freshness policy; **0/40** had explicit effective dates, and all 37 acquired product sources had unknown personalized applicability. One same-source rate-variant group remained unresolved; no cross-source disagreements or corroborated rule groups were reported. **21** noncurrent reward sources were excluded. No candidate rate is enabled for household spending calculations.
- Catalog URL-candidate inventory is **240/247** benefit-bearing products; seven lack an allowlisted candidate: Barclays Arrival, Arrival Plus, CashForward, Diamond Resorts International and Uber; Chase Fairmont; Wells Fargo Bilt. This is URL inventory, not confirmed reachability or term coverage.
- The synthetic run pre-seeded cards and counted **zero** record-creation actions and **zero** qualification-owner interactions; **97** personalized applicability decisions remain. Time savings, mailbox/card discovery rate, household coverage, and owner effort were not measured.

The focused cross-module set passed **171/171** unit tests, including issuer card discovery/replay, issuer benefit acquisition/persistence, issuer transaction corrections/refunds, automatic purchase observation, merchant-bound payment suggestions, return-date conflicts, bonus/refund effects, and closure blockers. Four-profile Chromium/WebKit desktop/mobile E2E passed **16/16** selected scenarios: automatic order observation, exact payment review, edited return-date conflict clearing, and refund reconciliation. The final complete Node 26.13 suite passed **603/603**, zero skipped. Typecheck, optimized Next build, `git diff --check`, bundle validation (638 frozen wallet IDs and 971 total IDs), and the 971-ID release mapping check passed (R1=794, R2=142, R3=35).

Logs:

- `evidence/logs/a1-w1-comenity-nfl-official-source-qualification-v32-2026-12-12.json`
- `evidence/logs/a1-w1-comenity-nfl-lifecycle-regression-v32-2026-12-12.log`
- `evidence/logs/a1-w1-card-reward-intelligence-source-qualification-v32-final-2026-12-12.json`
- `evidence/logs/a1-w1-automation-lifecycle-focused-v32-final-2026-12-12.log`
- `evidence/logs/a1-w1-automation-lifecycle-e2e-v32-final-2026-12-12.log`
- `evidence/logs/a1-w1-automation-foundation-unit-v32-final-2026-12-12.log`
- `evidence/logs/a1-w1-automation-foundation-{typecheck,build,bundle,scope,diffcheck}-v32-final-2026-12-12.log`

## Limits and next work

This qualifies engineering behavior, not live household automation. The exact source sample does not establish public-source parser precision or applicability. A source date is not an account's benefit date. The representative source sample still leaves most structured terms unknown; issuer financial data and personalized signup/benefit terms remain unavailable until authorized. The strict synthetic Amazon order fixture remains **4/7** automatic persistence and **41.7%** field population. These browser and encrypted-database checks do not measure real household effort or financial value. No household mailbox, actual held cards, Amazon history, device notification, independent encrypted backup restore, or seven-day live operation was qualified. R0 remains open, stable production is unchanged, and R1–R3 remain deferred.
