# Amazon order label expansion — 2026-12-06

Scope: isolated `codex/a1-w1-automation-foundation` candidate. Production `main`, private production data, ACLs, and OAuth configuration were not changed.

## Change

Amazon order adapter `1.2.5` recognizes additional explicit labels: `Order placed on`, `Product name` / `Product title`, `Qty`, and `Item subtotal`. It keeps the same owner-authorized-source boundary and unknown-coverage marker. Repeated quantity or money labels remain conflicts. Arrival estimates and generic return-window text do not populate delivered dates or return deadlines. The purchase repository's automatic-review qualification is pinned to the new parser version; it still requires provenance-bound, consistent item facts and never confirms the order, chooses keep/return, or applies an external action.

## Synthetic measurement

The new independent fixture set contains four cases and 32 asserted fact values/reasons:

- Three exact, non-conflicting orders remain eligible for private unverified order review, including two alternative labeled formats. The third has supported item identity but intentionally unknown order date, total, delivery, and deadline fields.
- One case with duplicate quantity and subtotal fields is withheld from automatic review.
- All 32 fixture assertions match. No arrival estimate or generic return-window text is promoted to a fact.
- These counts describe only four synthetic messages. They are not a real-source precision, completeness, or household-coverage estimate. Live source coverage remains unknown.

## Verification

- Importer and purchase-repository tests: **60/60 passed**.
- Gmail and Microsoft Graph connector suites: **61/61 passed**, including automatic review, lifecycle capture, revocation, and replay regressions.
- Full unit suite: **510/510 passed, 0 skipped**.
- Typecheck and optimized production build passed.
- Release scope remains **971** mappings (`R1=794`, `R2=142`, `R3=35`); bundle check preserves **638** wallet IDs and all file checksums.
- Logs: `evidence/logs/a1-w1-amazon-label-expansion-{focused-unit,full-unit,mailbox-unit,typecheck,build,scope,bundle}-2026-12-06.log`.
- Source fixtures: `tests/fixtures/amazon-email-template-expansion-v1.json`; assertion: `tests/importers/importers.test.mjs::A1-AMAZON-TEMPLATE-EXPANSION-01`.

## Limits

This increases deterministic parsing coverage for explicit labels only. It does not authenticate Amazon email, prove mailbox completeness, infer generic return dates or eligibility, make keep/return choices, or qualify any household source. Card discovery remains 1/3 exact proposals because the other two source identities are genuinely ambiguous or issuer-only; no matching threshold was relaxed. R0 remains owner-setup-required and the change is not deployed.
