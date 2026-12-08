# Source-bound issuer review and revision reconciliation — 2026-12-07

## Scope and status

This is isolated A1/W1 candidate work on `codex/a1-w1-automation-foundation`; it is not deployed to the stable R0 production release. It addresses structured issuer-source review and a concrete stale/conflicting evidence workflow, not the full Family OS 971-ID specification. R0 remains open and R1–R3 remain deferred.

## What now runs automatically

- The allowlisted issuer worker stores a content-hashed source snapshot and structured, effective-dated benefit candidates. Parser revision `issuer-benefit-intelligence@8` recognizes direct merchant constraints and plural reward exclusions, while keeping reward-earning restrictions separate from benefit-availability exclusions.
- When new fresh, effective public evidence disagrees with owner-confirmed card terms, the worker creates a private review obligation tied to the exact source snapshot. A later snapshot revision creates a new obligation even if a prior one was completed. Replays of the same revision do not duplicate actions.
- The review link opens the exact private benefit. Current source evidence can prefill eligible candidate values; the owner still checks that terms apply to the exact account and explicitly confirms. Stale or superseded snapshot references are rejected by the save handler.
- Saving the review and completing its matching action occurs in one database transaction. Snapshot evidence references retain content hash, quote, URL, and edition/effective-date context. Applicability, personal enrollment and personalized offer terms remain unknown unless separately confirmed.
- Same-scope current source conflicts remain disputed. The rendered screen compares candidates by amount/type, cadence/scope, effective dates, and source host; it does not merge them into a scalar. The layout uses plain divided rows rather than separate cards.
- The independent return-date risk is covered: a newly conflicting candidate clears stale prefill without erasing unrelated owner-entered fields. The independent payment matcher now enforces normalized merchant identity inside the matcher itself, alongside card suffix, amount, currency, and date.

## Qualification results and owner effort

| Measure | Result | Interpretation |
|---|---:|---|
| Structured fields persisted in encrypted synthetic issuer projection | 10/10 | Projection preservation only; not extractor recall |
| Candidate values filled by the one reviewed-source fixture | 5 | Values still require account-specific verification |
| Owner interactions to complete that review | 3 | Open review, explicit attestation, save |
| Manual value entry in that fixture | 0 | Does not estimate household-wide time saved |
| Issuer-review persistence tests | 6/6 | Includes replay, revision re-alert, stale refresh, conflicting source and evidence rebinding |
| Complete Node suite | 559/559, 0 skipped | Synthetic and local checks only |
| Independent merchant-payment and return-date regressions | 9/9 | Confirms both reported risks remain fixed |
| Benefit review browser executions | 12/12 | 3 scenarios × Chromium/WebKit × desktop/mobile |
| Current public benefit-heading sample | 9/13 across 3 pages | Reach/heading coverage, not independently adjudicated precision |
| Broad synthetic Amazon order baseline | 4/7 orders; 84/200 fields (42%) | Still insufficient for the intended automation goal |
| Authorized household mailbox/card/order records | 0 measured | Live source coverage and household effort unknown |

No false-match rate or population-wide completeness is inferred from the curated cases. Undated source editions remain unknown, not fresh by virtue of retrieval time. Public-source counts do not establish current personal terms. Eligibility, enrollment, return choice and external actions remain owner-controlled.

## Evidence

- Encrypted persistence/replay: `tests/wallet/issuer-benefit-review-persistence.test.mjs`, `tests/wallet/issuer-benefit-review.test.mjs`.
- Rendered owner workflow and source-conflict comparison: `tests/e2e/wallet-benefit-catalog-drafts.spec.mjs`.
- Four rendered conflict captures: `evidence/screens/wallet-benefit-source-conflict-{chromium-desktop,webkit-desktop,chromium-mobile,webkit-mobile}.png`.
- Four source-bound review captures: `evidence/screens/wallet-benefit-source-bound-review-{chromium-desktop,webkit-desktop,chromium-mobile,webkit-mobile}.png`.
- Screenshot SHA-256 manifest: `evidence/screens/wallet-benefit-source-review-2026-12-07.sha256`.
- Browser execution log: `evidence/logs/a1-w1-issuer-benefit-catalog-drafts-e2e-2026-12-07.log`.
- Focused issuer persistence: `evidence/logs/a1-w1-issuer-benefit-final-focused-2026-12-07.log`.
- Complete Node suite: `evidence/logs/a1-w1-issuer-benefit-full-unit-2026-12-07.log`.
- Cross-risk regressions: `evidence/logs/a1-w1-independent-risk-regressions-final-2026-12-07.log`.
- Bundle/scope/build/typecheck/diff checks: corresponding `evidence/logs/a1-w1-issuer-benefit-final-*-2026-12-07.log` files.

Stable production, actual household data, and all nine R0 gate states are unchanged. The remaining gap is material: source authorization and real household evidence are absent, and the synthetic Amazon ingestion rate is still below the requested outcome. This result must not be described as live automation or a completed Family OS release.
