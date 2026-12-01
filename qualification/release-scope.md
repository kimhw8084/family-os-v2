# Progressive release scope

The 971 frozen requirements remain unchanged and are assigned exactly once in `release-scope.csv`. This split makes a safe household product deliverable before unrelated optimization work is finished; it does not waive or complete deferred requirements.

## Release boundaries

| Release | Requirements | Intended delivery |
| --- | ---: | --- |
| R1 | 794 | Immediate private daily use: wallet/card/benefit/bonus/renewal/closure workflows, source-connected order/return/refund workflows, household coordination, secure operations, recovery and their release-scoped safety gates. |
| R2 | 142 | Maximum authorized automation: bank and promotion discovery, portfolio/purchase/trip optimization, richer source reconciliation, and adaptive operation built on a qualified R1. |
| R3 | 35 | Remaining original scope, including gift/prepaid and protection modules, future module/search surfaces, and the autonomous evidence backlog. The original Q0–Q9 full-release gates remain required here. |

R2 qualification depends on an R1 release. R3 qualification depends on R1 and R2. Development may proceed in parallel; qualification order cannot be skipped. An R1 requirement stays blocking even if it is represented in a later screen or a related module.

## Assignment policy

- Every cross-module refund, bonus, ledger, and closure requirement is R1 because it changes daily money and safety outcomes.
- Shared identity, household sync, ingestion, worker, source-health, notification, security, and recovery foundations are R1.
- Platform architecture foundations PL071–PL081 are R1. Global permission-scoped search PL082 is R2. Future-module extension and empty-nav prohibitions PL083–PL084 remain R3.
- Purchase ingestion/history, item decisions/deadlines, return authorization, artifacts, mobile Return Mode, receipts, refund reconciliation, exceptions, and core purchase screens are R1. Advanced route/distance/Pareto optimization PR091–PR098, return analytics PR172–PR173, and alternative recovery are R2.
- Wallet daily workflows are R1. Bank account churning, promotion/portfolio/purchase optimization, travel and AI assistance are R2. Gift/prepaid, subscriptions, protection/claims and future scope are R3. The R1 subset of the wallet screen catalog is listed explicitly in the deterministic map.
- `Qualification` requirements R586–R599 are R1 release evidence obligations; R600 remains R3. Original Q0–Q9 remain the unmodified full-release gates and are not substituted by R1 gates.

The generator at `tools/generate-release-scope.py` encodes these explicit category rules and screen/ID exceptions. It fails closed on an unknown category or unmapped screen. Run it with `--check` to detect drift. Review scope changes with this document; never assign a new requirement by default.

## Qualification stages

`tools/verify-scoped-release.mjs --release R1` checks only the selected release requirements plus that release's named scoped engineering gates, source-map integrity, commit, and exact evidence artifacts. Deferred IDs remain visible in the report and do not count as R1 requirements. It does not alter `tools/verify-release.mjs`; the original verifier still requires all 971 requirements and Q0–Q9.

Engineering qualification and household-live qualification are separate. An R1 engineering pass permits the private deployment checkpoint only. Family onboarding still requires the R1 live gate: owner-authorized sources, actual phone install, delivered alerts, backup/restore rehearsal and seven-day observation. Unavailable source coverage remains unknown and requires an owner-assisted fallback; a connected mailbox or Plaid account is not complete household coverage.

R1 engineering gates:

1. **R1-Q1 Money and date correctness:** independent integer-money, refund, bonus, deadline, renewal and closure oracles pass with missing/conflicting/stale-source negatives.
2. **R1-Q2 Identity and privacy:** household/member isolation, source consent/revocation, artifact confidentiality, no credential retention, and negative authorization checks pass.
3. **R1-Q3 Automatic source operations:** Gmail/Outlook/Plaid scope limits, idempotence, retries, freshness, exception routing, worker restart and source revocation pass; no mock is presented as live.
4. **R1-Q4 Daily household journeys:** every in-scope card, benefit, bonus, action/calendar, return, Return Mode and refund workflow persists correctly in Chromium and WebKit desktop and phone profiles; keyboard, accessibility and touch checks pass.
5. **R1-Q5 Recovery and isolation:** encrypted backup/restore, migrations/rollback, key recovery, retention and worker recovery pass using a clean install and isolated production-like data.
6. **R1-Q6 Private operation:** production build, install/update/start scripts, worker, PWA/HTTPS, headers, SBOM, license/security audit, no high/critical reachable vulnerability, and release artifact integrity pass.

All gate records start `NOT_STARTED`. No gate or requirement is promoted by this scope change. R1 live qualification is separately tracked in `scoped-gate-status.json`; it is currently blocked on actual owner sources, devices, alerts, private deployment and observation.
