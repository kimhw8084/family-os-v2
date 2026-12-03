# Family OS v2 progress

Updated: 2026-12-02

## Current checkpoint — dashboard and wallet UX verification — 2026-12-02

- Updated dashboard resource rendering so actions, card inventory, and source health settle independently; a delayed connector can no longer hide a failed wallet read. Added a regression that holds connector responses while the wallet endpoint fails.
- Reviewed rendered overview, benefit, rewards, and renewal states on desktop and phone. WebKit disclosure and checkbox flows now use native keyboard/touch activation. Added visual baselines for all four browser/device profiles.
- Focused R1 browser matrix passed 36/36 executions with zero skips: Overview (5), Actions/Calendar (1), Benefits (1), Rewards (1), and Renewals (1) on Chromium desktop, WebKit desktop, Chromium phone, and WebKit phone. Strict TypeScript and `git diff --check` passed. Evidence report: `evidence/implementation/design-refinement/ui-r1-focused-2026-12-02.md`.
- Synthetic development evidence only. The production build, real-source coverage, physical-device install, private HTTPS deployment, delivered alerts, witnessed restore, independent release audit, and seven-day household observation remain unqualified. This work does not qualify R1; no household financial or merchant action was submitted.

## Current checkpoint — private phone HTTPS path published — 2026-12-02

- Published the optional Tailscale Serve helper and owner runbook on public `main`. The implementation and follow-up exact-host route verification are in `04fb9ae15acc7c1f62e5d3471661dd5b521d2ea3` and `799306429d5ec25e53723642bcbe01a8210180cd`; each fast-forward was verified against `refs/heads/main`.
- The helper requires the Family OS origin to match the connected tailnet node, checks the loopback login page, refuses existing Serve/Funnel routes, and verifies that the requested `host:443` root handler alone proxies to the expected loopback port. It never enables Funnel. It has not been run against an owner tailnet.
- Focused public-checkout tests pass 5/5 on Node 26.13.0, with TypeScript and shell syntax checks passing. The frozen bundle still validates all 638 wallet IDs, 971 requirements, and 45 screen contracts; release mapping remains R1=794, R2=142, R3=35. The scoped R1 audit log still reports `BLOCKED`: 209 implemented but unverified, 585 not started, zero engineering passes, 801 failures, and no release commit.
- No live source, phone, alert, HTTPS deployment, or recovery qualification changed. This is synthetic engineering evidence; keep household data out and do not treat the app as ready for routine family use.

## Published checkpoint

Public repository: [kimhw8084/family-os-v2](https://github.com/kimhw8084/family-os-v2), branch `main`. Latest remote commit is `3b05dc6abd7d0c99a87a006efb6dd08268f9265f`, pushed and verified at `refs/heads/main`. It changes synthetic browser test setup only; the latest application behavior checkpoint remains `768d7d390dae61b895a4dd76cd6454ed0ab386ab`. This is synthetic engineering work; it is not deployed or qualified for household data.

The source bundle remains intact: 638 wallet requirements, 971 total requirement IDs, and 45 screen contracts. The UI refinement keeps Nova monochrome and makes source-empty surfaces more direct: Gmail/Outlook automatic intake leads Orders, one-time backfill stays available, and source coverage and item-level eligibility remain explicitly unknown until reconciled evidence exists. There are 180 synthetic captures for the 45 route shells across Chromium/WebKit desktop/mobile.

## Checks at the published code checkpoint

- Unit suite: 416 passed, 0 failed, 0 skipped.
- Production browser suite: 264 passed (66 in each Chromium/WebKit desktop/mobile profile), 0 skipped. It covers the overview, Orders empty/error flow, all 45 route shells, responsive/navigation/accessibility/offline contracts.
- After the `6e88ad0` workflow update: a focused 112/112 production browser interaction matrix passed across Chromium/WebKit desktop/mobile. The `0ceb816` follow-up passed 24/24 focused overview and renewal interactions across those four profiles, without snapshot updates; it adds four source-empty and four renewal-action screenshot baselines.
- At `768d7d3`, the same production matrix passes 24/24 with a real keyboard-focus affordance check. Chromium tab traversal reaches the primary source action; WebKit applies its focus-visible style after keyboard modality and explicit focus. Four new region screenshots show the ring against the page surface. The default-state baseline also asserts no hover, focus, or unintended underline.
- TypeScript, production build, and production dependency audit passed; audit reported 0 vulnerabilities.
- Bundle integrity passed with all 638 wallet IDs and the original manifest/checksums preserved.
- Release mapping and evidence ledger validated at 971 IDs: R1=794, R2=142, R3=35.
- R1 verifier: `BLOCKED`, 794 IDs, 585 `NOT_STARTED`, 209 `IMPLEMENTED_UNVERIFIED`, six engineering gates open, 801 failures.
- Full verifier: `BLOCKED`, 971 IDs, 758 `NOT_STARTED`, 213 `IMPLEMENTED_UNVERIFIED`, 981 failures.

Focused follow-up logs and visual qualification are in `evidence/logs/ui-refinement-followup-*` and `evidence/implementation/design-refinement/qualification.md`. Earlier run records are in `evidence/logs/*-0daf1a5.log`; screenshots and their SHA-256 list are in `evidence/screenshots/`. The previous full production browser matrix remains recorded in `evidence/logs/full-e2e-production-259a3cc.log`.

The isolated Playwright setup now creates its synthetic household and invitations through the application APIs, avoiding a second SQLite writer while the server is running. A production Chromium desktop Benefits flow passed 1/1 with this setup; exact output is in `evidence/logs/e2e-benefits-production-chromium-20261202.log`. This does not change requirement status or release qualification.

## Household status

R1 is not ready for family use. There are no owner-authorized household Gmail, Outlook, Plaid, issuer, bank, or retailer sources; no reconciled source-period coverage; no private HTTPS deployment; no verified iPhone/Android push delivery; no clean install/restore/rollback rehearsal; and no seven-day household observation. Browser and unit fixtures are synthetic and make no live coverage claim. Do not add real household data to Git.

## Next work

Continue the R1 scoped failures and gates, starting with complete integration/reconciliation and recovery/deployment qualification. Keep the 177 R2/R3 IDs open and continue toward the original full verifier. Request one owner onboarding/authorization step only after all locally solvable R1 safety work is complete.

## CX039 concurrency checkpoint — 2026-12-02

Added an ID-mapped, barrier-synchronized repository test: two owner clients race from the same item version, exactly one return intent persists, the stale write conflicts, and replay does not duplicate it. A different household member without a full record grant remains unable to read or decide the private item. The focused synthetic test passes with 0 failures and 0 skips. Evidence: `evidence/implementation/cx039-concurrency.md` and `evidence/logs/cx039-same-version-concurrency-unit.log`. CX039 remains `IMPLEMENTED_UNVERIFIED`; authorized cross-member write, UI, live source, device, and household qualification are still open.
- CX039 code/evidence commit: c1826ffd9eda2fa3499420184f6ca9941a2e0aea. Public main starting point for this fast-forward was f06dd6fea0508a65af8e96d761a669e3db8faea8; only the listed synthetic test/evidence files are in the source commit.

## Exact verifier checkpoint — 2026-12-02

After recording CX039 as partial engineering evidence, the scoped R1 verifier reports 210/794 IMPLEMENTED_UNVERIFIED, 584 NOT_STARTED, 177 deferred, six gates open, 801 failures, and no release commit. The unchanged original full verifier reports 214/971 IMPLEMENTED_UNVERIFIED, 757 NOT_STARTED, zero passes, 982 failures, and a blocked live gate. Bundle integrity passed. Logs: `evidence/logs/cx039-r1-scoped-audit-20261202.log` and `evidence/logs/cx039-full-verifier-20261202.log`.\n

## Current status snapshot — 2026-12-02

The checked public main and active worktree have separate audit records and distinct ledger counts. Public main is R1 BLOCKED (210/794 IMPLEMENTED_UNVERIFIED, 584 NOT_STARTED, 801 failures) and full-scope BLOCKED (214/971 unverified, 757 not started, zero passes, 982 failures). The active worktree is R1 BLOCKED (209/794, 585 not started, 801 failures) and full-scope BLOCKED (213/971, 758 not started, zero passes, 981 failures). The full 971-ID scope and bundle check remain intact. See `evidence/implementation/current-status-2026-12-02.md` and the four hash-recorded audit logs listed there.

## Private startup/recovery guard — 2026-12-02

The launcher now checks bind and port settings before taking its private service lock and installs cleanup immediately after lock creation. The focused synthetic launcher, backup/restore and Tailscale helper tests pass 8/8 with no skips; shell syntax checks pass. No deployment, real HTTPS route, or release qualification is established. Evidence: evidence/implementation/private-launcher-recovery-2026-12-02.md and evidence/logs/private-launcher-recovery-20261202.log.

## Active-checkout verification — 2026-12-02

This verification applies to the active development checkout based at `c8737c1731c47a73015aade8d3cda986fc79d986`; its uncommitted feature code is not present on this public `main` snapshot. The full synthetic unit suite passes 408/408; TypeScript and production build pass; immutable bundle and 971-ID release-scope checks pass; production dependency audit reports zero vulnerabilities; Gitleaks reports no findings in source/config/test/docs artifacts or fresh logs after excluding archived synthetic logs and dependency installs. Gmail/Amazon automation has 99 focused passing unit assertions and 28 rendered E2E executions across Chromium/WebKit desktop/mobile. See `evidence/implementation/active-checkout-verification-2026-12-02.md` and the linked logs. No real source or household qualification is established.


## PL021 assignment guard — 2026-12-02

Added a direct ID-level regression for an acknowledged task: one explicit owner reassignment wins when two writes use the same version, the stale write conflicts, the prior assignee grant is revoked, the winner receives access, and replay adds no duplicate history. The test passes 4/4 with zero skips on public main. PL021 is IMPLEMENTED_UNVERIFIED, not qualified. Evidence: evidence/implementation/platform/action-assignment-concurrency-2026-12-02.md and evidence/logs/action-assignment-concurrency-20261202-public.log.


## PL021 exact-audit checkpoint — 2026-12-02

Public main: 215/971 IMPLEMENTED_UNVERIFIED, 756 NOT_STARTED, zero engineering passes; R1 is 211/794 unverified and 583 not started. R1 verifier reports 801 failures, six open gates and no release commit; the full verifier reports 982 failures and no release commit. The PL021 action test is in public main, but it does not pass a release gate. The broader active development code remains separate. Logs: evidence/logs/pl021-public-r1-audit-20261202.log and evidence/logs/pl021-public-full-audit-20261202.log.


## Public evidence path cleanup — 2026-12-02

Before this update, the publishable CX039 ledger command contained a workstation-specific Node executable path from its prior test record. It is now represented as a portable node command; the test result and source commit reference remain unchanged. The pre-push scan now covers this corrected ledger row.


## PL021 public integration checkpoint — 2026-12-02

The same-version action reassignment test and per-ID evidence record are published on GitHub main at code commit 1fcced8fe5ec61d3db4e41bfd8b197d802f00e73; git ls-remote matched that SHA. The code and audit result remain synthetic. Exact public status after this PL021 update: R1 211 implemented-unverified / 583 not started, 801 failures, six gates open; full 215 / 756, 982 failures, zero engineering passes. No household source or live gate is qualified.
