# A1/W1 issuer cadence and closure evidence, v68

## Scope and boundary

This candidate work stays in the isolated A1/W1 worktree. It does not deploy to or modify stable production. It uses public issuer pages and synthetic household records only. No financial or merchant action was submitted, no credentials were used, and the original 971 requirement IDs and 638 wallet IDs remain unchanged.

## Implemented corrections

- Correctly classify Return Protection caps for an insurance benefit as per-item and aggregate coverage limits, never as a spendable statement-credit schedule.
- Pin Chase's shared Sapphire terms URL to the exact Sapphire Reserve and Sapphire Preferred products. Product sections are parsed independently; the unrelated Ritz-Carlton product is denied.
- Resolve the exact issuer-defined account-year clause to anniversary cadence despite its mention of twelve monthly billing cycles. The corresponding $300 accumulation cap has no fabricated effective date.
- Pin the public U.S. Bank Altitude Reserve FAQ to that product alone. Persist its card-level reward rate candidates, return netting, and closure-loss language; recognize that loss wording as source evidence.

All extracted facts remain source candidates. No personal applicability, held-card edition, effective interval, offer eligibility, card balance, or actual refund is inferred.

## Live public-source qualification

The all-catalog qualification used 240 separate encrypted SQLCipher databases, closed and reopened each database, and read back all **1,774/1,774** prepared benefit projections. It made **336** public-source attempts and persisted **305** successful snapshots; **31** attempts failed. At readback, **175/240** products had at least one matched passage, covering **1,100/1,774** benefit outlines. Candidate values appeared in **2,891/39,028** structured field slots (**7.41%**).

The acquired reward data contained **399** fresh comparable rates, of which **396** lacked explicit effective dates. Across the full pass, **39/39** welcome-offer candidates lacked an explicit date. All **1,774** benefit applicability states remained unknown. The runner did not perform unchanged-source replay in this all-catalog mode.

The separate 21-product replay qualification used captured public response bytes as the replay transport after closing and reopening each encrypted database. It acquired **44/44** source attempts across **21** products and passed **21/21** idempotency checks. Source snapshots stayed **44 → 44**, benefit drafts stayed **137 → 137**, and bonus-review records were unchanged. All 44 fetch snapshots were fresh at capture; only five had an explicit source edition, and all five editions were stale. The other 39 edition states remained unknown.

Across the 240 synthetic catalog scenarios, benefit preparation created or reused **1,774** private drafts with zero manual record-creation actions. The scenarios began with catalog card records already present; this is not household card-discovery or time-saving evidence. The separately qualified 21-product sample left **137/137** applicability decisions unknown, four offer acceptance decisions unresolved, and no measured elapsed-time baseline.

### U.S. Bank Altitude Reserve FAQ

The exact public FAQ and program-rules pages both fetched successfully in the all-catalog run. The FAQ yielded five rate candidates, return-netting evidence, and closure-loss evidence. The FAQ matched **0/5** benefit outlines, has no explicit effective edition, and remains unconfirmed. Across both pages there are ten comparable rate candidates, all undated, with four exact-corroboration groups; reconciliation selects no rate for household calculation.

Official source: [U.S. Bank Altitude Reserve FAQ](https://rewards.usbank.com/benefits/card/AltitudeReserveBenefits/faqs).

## Accuracy and release limits

The catalog-wide passage set has not been fully independently adjudicated. The metrics do not establish extraction precision, recall, or a false-match rate. A public page fetch does not establish complete issuer coverage or personalized terms. The zero manual-entry count is limited to synthetic catalog preparation, and actual household effort remains unmeasured. No amount/cadence candidate is enabled as a confirmed household value. Stable production and R0 qualification are unchanged; actual source authorization, held cards, household orders, backup recovery, physical devices, alerts, and live household observation remain separate work.

## Verification

- Issuer parser/worker tests: **96/96**.
- Full Node unit suite: **662/662**, zero skips.
- TypeScript typecheck and optimized production build passed.
- Bundle integrity passed: 638 wallet IDs and 971 total requirement IDs preserved.
- Release-scope mapping check passed for 971 IDs; `git diff --check` passed.
- The 240-product SQLCipher close/reopen and 21-product replay runs are summarized without source quotations or household data in `evidence/logs/a1-w1-issuer-source-coverage-v68-2026-12-12.json`.

Evidence logs: `evidence/logs/a1-w1-issuer-v68-node26-2026-12-12.log`, `evidence/logs/a1-w1-full-unit-v68-node26-2026-12-12.log`, `evidence/logs/a1-w1-issuer-cadence-closure-v68-typecheck-2026-12-12.log`, `evidence/logs/a1-w1-issuer-cadence-closure-v68-build-2026-12-12.log`, `evidence/logs/a1-w1-issuer-cadence-closure-v68-bundle-2026-12-12.log`, and `evidence/logs/a1-w1-issuer-cadence-closure-v68-scope-2026-12-12.log`.
