# Family OS v2 blockers

Updated: 2026-12-02. Public `main` includes the verified Tailscale Serve changes at `799306429d5ec25e53723642bcbe01a8210180cd`; the earlier synthetic Playwright setup is `3b05dc6abd7d0c99a87a006efb6dd08268f9265f`. Latest application behavior baseline remains `768d7d390dae61b895a4dd76cd6454ed0ab386ab`.

## Current publication and release blocker — 2026-12-02

- Public `main` now includes the private Tailscale Serve option at `04fb9ae15acc7c1f62e5d3471661dd5b521d2ea3` and exact host/port route verification at `799306429d5ec25e53723642bcbe01a8210180cd`. The change is synthetic-tested only; no live tailnet or phone has been configured.
- Current R1 scope remains 794 requirements: 209 `IMPLEMENTED_UNVERIFIED`, 585 `NOT_STARTED`, zero engineering passes, 801 failures, six engineering gates open, and no release commit. Owner source authorization, private deployment, real devices/alerts, witnessed restore, independent audit, and seven-day observation still block household use.

## R1 engineering release

`npm run verify:release:r1` is blocked. Its 794 scoped requirements remain included: 585 are `NOT_STARTED` and 209 are `IMPLEMENTED_UNVERIFIED`. All six engineering gates are still `NOT_STARTED`; there is no exact release commit; the verifier reports 801 failures. Recent money-oracle, worker privacy, recovery-path, and private-package tests cover important examples, but do not complete the gates.

- **Q1 correctness:** independent tests cover exact bonus/refund adjustment and selected wallet economics; broad ID-level money, dates, eligibility, return, fee, and closure assertions remain incomplete.
- **Q2 privacy/security:** selected owner-scope, revoke, input, and diagnostic negatives pass; exhaustive release security evidence and an independent reachable-vulnerability audit remain open.
- **Q3 sources/workers:** synthetic Gmail/Outlook and ingestion flows exist; real consent, historical coverage reconciliation, connected-source reliability, and complete worker/source ID evidence are not qualified. Plaid/live institution and retailer coverage are not established.
- **Q4 interaction/accessibility:** the 264-case production Chromium/WebKit desktop/mobile run passes, including every route shell; full requirement-level interaction and physical iPhone/Android qualification remain open.
- **Q5 recovery:** negative backup/restore and migration rollback tests pass; a clean install plus worker restart, full restore, missed-job recovery, and witnessed rollback rehearsal remain open.
- **Q6 private release:** local private packaging and launcher safety tests pass; update/migration staging and rollback, SBOM/security release audit, private HTTPS deployment, device notifications, and reboot recovery remain open.

Do not claim R1 safe for family data until each non-compensatory gate is independently evidenced and the exact-release verifier passes.

The updated API-only browser setup passed the production Chromium desktop Benefits journey (1/1). A new WebKit qualification pass is still outstanding; recent WebKit attempts did not complete reliably in the local runner, so no result is inferred for that profile. The earlier broad browser matrix remains historical evidence and does not close R1-Q4.

## Latest UI qualification

The source-empty overview action and renewal save form now have explicit contrast, touch-size, width, focus-visible, and screenshot checks. The production Chromium/WebKit desktop/mobile follow-up passes 24/24 test executions. This is a narrow visual and interaction correction; it does not change any R1 gate or establish household readiness. See `evidence/implementation/design-refinement/qualification.md`.

## Household/live qualification

No owner authorization or real-source coverage is recorded. Gmail, Outlook, Plaid, Amazon/retailer, bank, and statement coverage remain unconnected or unverified. No private HTTPS host, household iPhone/Android, delivered alert, witnessed recovery, or seven-day observation has passed. The owner must not provide financial or retailer passwords; connection should use authorized consent only.

## Full release

The original `npm run verify:release` remains authoritative and is blocked across all 971 requirements: 758 `NOT_STARTED`, 213 `IMPLEMENTED_UNVERIFIED`, and 981 failures. R2 and R3 have 177 requirements deferred from R1, not waived. Q0–Q9 remain part of final completion.
