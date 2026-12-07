# Amazon return date item association — 2026-12-06

Scope: isolated `codex/a1-w1-automation-foundation` candidate only. Production `main`, private production records, routes, and ACLs were not changed.

## Behavior

Amazon return messages can now supply unverified authorization and completion-date suggestions to one purchase item when the message has the exact correlated order reference and one explicit ASIN resolves to exactly one order unit. A lifecycle-only email may use its single explicit ASIN. If the message contains an order or item listing, the ASIN must be explicitly on the lifecycle-event line; an ASIN elsewhere in that listing cannot identify which item's date applies.

The parser records source provenance and remains `unverified` with coverage `unknown`. The `/returns` screen labels each date suggestion with its own item-match status in both visible text and its accessible name, so one exact match cannot imply another message is matched. Dates remain separate suggestions. The owner selects each date, confirms it applies to that item, and supplies or confirms return-method details. No item deadline, return eligibility, drop-off method, merchant action, or canonical state is inferred or changed by matching.

## Synthetic measurement

- One exact return message matched one ASIN-bearing item among three order units. It surfaced **2/2** explicitly labeled date values and **2/2** evidence references for review.
- One mixed order-confirmation/delivery message had a single ASIN only in an item-list line. Its order-level delivery date remained unmatched to every item, avoiding a false item deadline.
- Existing negative controls continue to withhold missing, malformed, URL-only, stale, non-ASIN, multiple-ASIN, and duplicate-unit references. Duplicate ASINs across order units stay ambiguous.
- In the supported return flow, the owner still performs six return-form interactions after viewing the suggestion: select authorization date, select completion deadline, confirm both apply to the item, enter and select the merchant-described method, and save. The deliberate keep/return choice is separately owner-controlled. Date facts and evidence references are prepared automatically; applicability and method are not.
- These are one positive fixture and a small number of targeted negative controls, replayed through four browser profiles. The profile replays are not four independent samples and do not estimate real-source precision or exception rate.

## Verification

- Importer + item-matcher tests: **37/37 passed**.
- Exact Gmail import-to-Orders-to-Returns workflow: **4/4** Chromium/WebKit desktop/mobile profiles passed. The unmatched-date fallback flow also passed **4/4** profiles, with per-suggestion confidence visible and accessible. Screenshots: `evidence/screens/return-date-exact-asin-*.png`, `evidence/screens/return-date-review-*.png`, and the Chromium desktop/mobile `evidence/screens/pr029-return-date-suggestion-*.png` pair.
- Full unit suite: **510/510 passed, 0 skipped**.
- Typecheck, optimized build, release-scope mapping, bundle check, and `git diff --check` passed. The bundle check preserved **638 wallet IDs** and the requirement/test traceability check verified **971 IDs** (`R1=794`, `R2=142`, `R3=35`).
- Logs: `evidence/logs/a1-w1-return-as-{integration,unit,typecheck,build,bundle,scope,diff-check}-2026-12-06.log`.

## Limits

This candidate has no authorized household mailbox data. It does not establish Amazon source coverage, general parser accuracy, deadline completeness, or savings. Existing overall synthetic Amazon order baseline remains **4/7** automatically persistable messages and **84/200 (42%)** populated fields across the auto-persistable cases. Card discovery remains **1/3** exact proposals because two source account labels do not identify a unique card product; no confidence threshold was lowered. R0 remains owner-setup-required and this candidate is not deployed.
