# Issuer benefit mixed-amount binding — 2026-12-07

## Defect and correction

A focused adversarial fixture reproduced type leakage in a single issuer sentence. The parser applied one whole-sentence `amountKind` to every amount, so a `$100` statement credit was persisted as a merchant/property credit when the sentence also included a `$250` property credit. A second fixture showed the reverse failure: `$250` estimated annual value could cause a genuine `$100` statement credit to be dropped or misclassified. This is material because those candidates feed later owner review and benefit tracking.

Parser v9 now binds each amount to the local clause around that amount. It separately retains a `$100` annual statement credit and a `$250` property credit per qualifying hotel stay; the second amount does not inherit the first amount's annual cadence. An adjacent estimated lounge value is withheld from the credit schedule, while reward-earning exclusions remain in their separate evidence field. A benefit with multiple amount types remains scalar-unknown for `amountKind`.

The new persisted source fixture exercises an effective-dated synthetic Amex benefit through the existing encrypted worker path. It verifies both schedule components, source snapshot provenance, private projection, and unresolved personalized applicability. The parser version advances from v8 to v9 so retained v8 snapshots can be reprocessed without adding a source revision.

## Qualification

- Issuer intelligence unit and encrypted persistence suite: **28/28**, zero skips.
- Full Node suite: **562/562**, zero failures or skips.
- Benefit source-review browser flow: **12/12** across Chromium and WebKit desktop/mobile. It persisted the current review before navigation and kept source dates and source actions visible.
- TypeScript, optimized production build, `tools/check_bundle.py`, and release-scope check passed. The preserved registry remains **638 wallet IDs / 971 unique requirements**, mapped R1=794, R2=142, R3=35.
- The synthetic mixed-kind challenge has two expected source components; both parse and persist exactly. This is a narrow adversarial result, not a population precision/recall estimate.

Logs: `evidence/logs/a1-w1-issuer-benefit-v9-full-unit-2026-12-07.log`, `a1-w1-issuer-benefit-v9-e2e-2026-12-07.log`, `a1-w1-issuer-benefit-v9-typecheck-2026-12-07.log`, `a1-w1-issuer-benefit-v9-build-2026-12-07.log`, `a1-w1-issuer-benefit-v9-bundle-2026-12-07.log`, and `a1-w1-issuer-benefit-v9-scope-2026-12-07.log`.

## Limits and production boundary

All new database records were synthetic. The previous anonymous public sample remains **9/13 matched benefit headings on three pages**, not independently adjudicated precision or complete term coverage. No actual held card, personalized issuer terms, mailbox, household transaction, deadline/refund match, or owner effort was measured. The broad Amazon fixture remains **4/7 messages and 84/200 fields (42%)**. Stable production is unchanged, R0 remains open, `controlledUseAllowed` is false, and R1–R3 remain deferred.
