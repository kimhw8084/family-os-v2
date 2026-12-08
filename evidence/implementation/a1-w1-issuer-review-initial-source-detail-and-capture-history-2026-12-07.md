# Initial issuer review obligations and dated source history — 2026-12-07

## Finding and change

The source-bound worker already persisted structured, effective-dated issuer candidates. Review of the initial source path found two ways new evidence could arrive without producing enough owner-visible work: a first current source could add eligibility, merchant constraints, exclusions, renewal, expiration, or reversal clauses absent from an already confirmed benefit without creating a review action; and a source could expose an exact USD credit amount that differs from the saved rule while cadence or scope remains unresolved, with no review action. The latter remains an exception only: the amount and cadence are not written into the owner-confirmed rule.

The review obligation now recognizes source-bound initial clause gaps and exact amount mismatches only when the amount, currency, and credit kind all come from the current matched snapshot. Conflicting amount schedules still raise an owner review. Missing, stale, unmatched, unrelated-snapshot, undated, or ambiguous evidence cannot generate an automatic value update.

The evidence disclosure now labels each quote as the latest fetched snapshot or an earlier captured snapshot and shows its capture date. Historical and current source passages remain visible for audit, while the effective schedule summary stays restricted to the active, effective candidate. The browser fixture now binds each field quote to the same snapshot as its source row.

## Qualification

- Issuer review unit and encrypted SQLite persistence tests: **8/8**, including first-source unmodeled clauses, exact amount mismatch with unresolved cadence, provenance mismatch, replay, later revision, conflicting current schedules, and stale-source behavior.
- Full Node suite: **561/561**, zero failures or skips.
- Issuer benefit browser flow: **12/12** across Chromium and WebKit desktop and mobile. It checks persisted current terms before navigation, rejects a stale source reference, exposes the current evidence and its dated earlier capture, saves only after owner confirmation, and keeps overlapping schedules disputed.
- The review path automatically prepared allowance, cadence, effective dates, and enrollment. The synthetic UI path required four explicit control actions (open review, open evidence, confirm exact-account terms, save) and no typed term values. This is a fixture interaction count, not measured household time saved.
- TypeScript and optimized production build passed. Release mapping still validates **971 requirement IDs** with **R1=794, R2=142, R3=35**; the 638 wallet requirement registry and deferred specifications were not edited.
- Desktop and mobile screenshots from the rendered synthetic flow: `evidence/screens/wallet-benefit-source-bound-review-chromium-desktop.png` and `evidence/screens/wallet-benefit-source-bound-review-webkit-mobile.png`.

## Boundaries

All records in these checks were synthetic. The read-only issuer sample remains **9/13 benefit-heading matches** across three official product pages; that count is not precision, effective-term coverage, or account applicability. Household issuer coverage remains unverified, Amazon's broader order fixture baseline remains **4/7 messages and 84/200 fields (42%)**, and no live household interaction or time savings has been measured. Real card terms, eligibility, enrollment, benefits used, and bonus qualification remain subject to owner evidence and confirmation.

The independent return-date draft conflict and exact-payment merchant-identity regressions remain in the candidate test set; their focused prior qualification is **9/9** (`evidence/logs/a1-w1-independent-risk-regressions-2026-12-07.log`). This work did not change the deployed release, household data, or any of the nine R0 gate statuses. `controlledUseAllowed` remains false; R1–R3 remain deferred.

Logs: `evidence/logs/a1-w1-issuer-review-final-full-unit-2026-12-07.log`, `evidence/logs/a1-w1-issuer-benefit-release-e2e-2026-12-07.log`, `evidence/logs/a1-w1-issuer-review-final-typecheck-2026-12-07.log`, `evidence/logs/a1-w1-issuer-review-final-build-2026-12-07.log`, and `evidence/logs/a1-w1-issuer-review-final-scope-2026-12-07.log`.
