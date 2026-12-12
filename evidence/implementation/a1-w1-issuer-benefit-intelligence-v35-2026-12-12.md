# Issuer benefit intelligence v35 — candidate qualification

Date: 2026-12-12 (America/Chicago)
Candidate: isolated `codex/a1-w1-automation-foundation`. Stable production was not changed or deployed.

## What changed

The product-scoped official Bank of Hawaii/Barclays page now persists typed candidates for percentage discounts, quantity benefits, and anniversary service discounts, plus citation-only source clauses. The worker projects those candidates into the linked unknown benefit drafts without confirming personalized eligibility. Card reward promotion extraction keeps limited offers separate from base rates. Category reward multipliers remain multipliers when the source does not give a safe per-dollar spend basis. A page's nearby travel offer cadence no longer leaks into unrelated benefit fields.

The exact BOH official product and benefits pages were acquired by the production issuer worker code path. Both content-hashed snapshots and all five private benefit projections were read back after encrypted SQLCipher close/reopen. All five benefits had at least one passage match, but source-page publication/effective dates were absent, applicability remains unknown for all five, and 91/105 benefit-field slots in this one-product sample had no candidate. The time-limited 50% Atmos Rewards bonus has a 5,000-point cap, eligibility/residency and account conditions, net-return treatment, monthly statement posting delay, and a start described by February 2026 statement period only; its precise day and source edition remain unknown. It is not used in calculations. The source's 3×/2×/1× categories are not converted to units per dollar.

## Qualification results

- One-product official-source run: 2/2 URLs acquired, 5/5 benefit drafts persisted/projected after database reopen, zero write failures, 5/5 personalized applicability decisions unresolved, and 14/105 benefit-field slots with at least one candidate.
- Nineteen-product source run: 97/97 synthetic benefit drafts persisted and projected; 59/97 catalog outlines had a passage match; 37 source fetches succeeded and two Chase requests failed. 250/2,037 structured field slots contained candidate values; 1,787 contained none. Candidate values are not independently adjudicated correct. The catalog has URL candidates for 240/247 benefit products; seven have none.
- Reward sample: 40 fresh comparable rate candidates had no explicit effective date; all 37 acquired product sources retained unknown personalized applicability. One same-source variant group is unresolved. No candidate rate was enabled for a household calculation.
- Effort: the public-source fixture begins with synthetic card records. The worker creates benefit drafts without manual record creation, but the scenario leaves five (one-product) / 97 (sample) personalized decisions. No real household interaction count, elapsed-time baseline, source coverage, or time saving was measured.
- Regression review: the exact return-date conflict scenario passes on Chromium and WebKit desktop and mobile. The payment matcher checks exact normalized merchant identity internally, and the negative cases reject a wrong or missing transaction merchant. The card paging recheck passes on WebKit desktop after one prior non-reproducing failure.

## Verification evidence

- `evidence/logs/a1-w1-issuer-benefit-intelligence-v35-final-2026-12-12.log` — parser tests 61/61.
- `evidence/logs/a1-w1-full-unit-issuer-benefit-v35-2026-12-12.log` — full Node suite 606/606, no skips.
- `evidence/logs/a1-w1-issuer-benefit-enrichment-rendered-e2e-v35-final-2026-12-12.log` — 8/8 benefit review browser runs across Chromium/WebKit desktop/mobile.
- `evidence/logs/a1-w1-pr071-refreshed-conflict-e2e-v35-2026-12-12.log` — edited return-date source conflict regression across four browser/viewport profiles.
- `evidence/logs/a1-w1-card-pagination-webkit-recheck-v35-2026-12-12.log` — card-discovery page 2 interaction recheck.
- `evidence/logs/a1-w1-hawaiian-official-source-persistence-v35-final-2026-12-12.json` — one-product source acquisition and encrypted readback.
- `evidence/logs/a1-w1-issuer-source-coverage-v35-2026-12-12.json` — 19-product source coverage and field-state report.
- Rendered captures: `evidence/screens/wallet-card-reward-promotion-chromium-desktop.png`, `evidence/screens/wallet-card-reward-promotion-chromium-mobile.png`, `evidence/screens/wallet-benefit-reward-units-chromium-desktop.png`, and `evidence/screens/wallet-benefit-fresh-source-webkit-mobile.png`.

The exact 971-ID verifier remains blocked on the frozen deferred specification; this work does not change its requirements or gate ledger. Engineering qualification is not R0 household qualification. Real authorized cards/mailbox/orders, backup restore, device notification, private-boundary verification, source precision, and observed household effort remain open. R1–R3 remain deferred.
