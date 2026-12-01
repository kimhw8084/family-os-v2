# Family OS v2 integrated verification checkpoint

Date: 2026-11-27 (America/Chicago)  
Implementation checkpoint: `704fc2e1e1fad8cd89b64195fd297fb7619f2ee4`  
Environment: macOS, Node 26.13.0, Playwright 1.65.1, synthetic encrypted SQLite fixtures

## Integrated engineering results

| Check | Result | Evidence |
| --- | --- | --- |
| Unit suite | 258 passed, 0 failed, 0 skipped | `evidence/logs/p7-integrated-unit.log` — SHA-256 `ae62cb77750dcdcf7d0df9310b59f64cd0e1c219dfb72018a89f7b5d32401071` |
| Strict TypeScript check | Passed | `evidence/logs/p7-integrated-typecheck.log` — SHA-256 `eeb39a93ffbf40ba068a5a40bfda5043ba6707935e9c6852ae05eace33f3230d` |
| Production build | Passed | `evidence/logs/p7-integrated-build.log` — SHA-256 `4cc6c17cd6ec5df58789853f9baf93bfe7eb658c67aeedb814aab4323f292a59` |
| Targeted closure, push, and Gmail browser flows | 6 tests × 4 Chromium/WebKit desktop/mobile profiles = 24 passed | `evidence/logs/p7-integrated-targeted-e2e.log` — SHA-256 `69be256b7dea29c63a7a9abfcf2c8da155d9470140d56b13107851d5d9a2fe92` |
| Full integrated screen-contract browser matrix | 80 tests × 4 Chromium/WebKit desktop/mobile profiles = 320 passed | `evidence/logs/p7-full-e2e-matrix.log` — SHA-256 `95edb5ccd5bfc72bcf0e9b764e3958937956a8d928d459f3058c0ee2defd02a3` |
| Bundle integrity | Passed: 638 preserved wallet IDs, 971 unique requirements/tests, 45 screen contracts | `rtk python3 tools/check_bundle.py` |
| Requirement ledger schema and denominator | Passed: 971 IDs (638 wallet, 116 platform, 177 purchases, 40 cross-module) | `rtk python3 tools/evidence_ledger.py validate` |

The item-hint importer test log and browser screenshots are retained under `evidence/logs/`, `evidence/screens/`, and `evidence/screenshots/`. The importer now classifies a confirmed order as an order even when explicit item blocks contain a “Delivered on” label; shipping, return, and refund evidence keeps its higher-specificity classification. Item fields remain provenance-bearing review hints.

## Retained rerun history

- The first integrated browser run recorded one offline fallback failure caused by the test going offline before the page's service worker controlled it. The test now waits for the controller. The corrected offline test passes in isolation (`evidence/logs/p7-offline-fallback-chromium-desktop.log`, SHA-256 `0cc36d2c0e0292fe3808485f9620bf5d313aa4e03434e09aa3e6e4ef72693b4f`) and the complete matrix then passed 320/320. The initial run remains at `evidence/logs/p7-full-e2e-matrix-initial-failure.log`.
- An earlier combined targeted run recorded a mobile fixture 422. The focused flows passed on isolation and on the integrated retry (24/24); the original output remains at `evidence/logs/p7-integrated-targeted-e2e-initial-failure.log`.

## Scope and qualification boundary

- All fixtures and browser/provider surfaces in this checkpoint are synthetic. No real mailbox, Amazon account, issuer, merchant, VAPID key, push endpoint, physical iPhone/Android device, or household deployment was contacted or observed.
- Amazon Gmail parsing can show explicitly labeled item candidates with field provenance. It does not convert Gmail messages into canonical purchase orders, establish inventory/source coverage, or confirm item deadlines, return eligibility, or eligible drop-off methods. Source coverage remains unknown until an owner reconciles an authorized source against a known-complete account inventory.
- Web Push is opt-in per member/browser, encrypted at rest, re-authorized at delivery, and limited to generic content with safe same-origin routes. Confirmed deadlines only are scheduled. The in-app inbox/calendar is the free fallback; authorized email delivery, assignee delivery, live provider operation, and physical-device behavior remain unqualified.
- Closure review, return/refund effects, and wallet projections remain owner-private review workflows. No issuer or merchant action is sent, and issuer treatment of refunds stays unknown unless supported and owner-confirmed.
- The requirement ledger now records 166 `IMPLEMENTED_UNVERIFIED`, 805 `NOT_STARTED`, and 0 `PASS_ENGINEERING` IDs. The partial rows do not satisfy release gates. Q0–Q8, exact-release audit, recovery/security/performance qualification, SBOM/release archive handoff, and all real-household Q9 qualification remain open.

## Prior P7 next work (superseded by P8)

P7 identified the owner-consented Gmail evidence handoff as the next local slice. P8 below implemented that bounded handoff; source coverage remains explicitly unknown and item-level return decision/deadline and method evidence, refund-allocation correction reconciliation, and most wallet/platform requirement IDs remain open.

## Follow-on P8 Gmail purchase-review handoff

Date: 2026-11-27 (America/Chicago)  
Code base: prior checkpoint `704fc2e1e1fad8cd89b64195fd297fb7619f2ee4` plus the working-tree P8 handoff changes  
Environment: macOS, Node 26.13.0, synthetic encrypted SQLite fixtures, Chromium/WebKit desktop and iPhone emulation

| Check | Result | Evidence |
| --- | --- | --- |
| Root unit suite | 265 passed, 0 failed, 0 skipped | `evidence/logs/p8-gmail-handoff-unit.log` — SHA-256 `6a1a3969c7f0cd6837f1d0501df7d5e40f0d3dbcb776c325a5aabee8331d3c5f` |
| Gmail/importer/repository focused integration | 48 passed, 0 failed, 0 skipped | `evidence/logs/p8-gmail-handoff-focused-unit.log` — SHA-256 `24d5abca232cfed40bfd7f0630dcbb2112099f1d8e11c7dec5a1777f191aec5e` |
| Strict TypeScript check | Passed | `evidence/logs/p8-gmail-handoff-typecheck.log` — SHA-256 `eeb39a93ffbf40ba068a5a40bfda5043ba6707935e9c6852ae05eace33f3230d` |
| Production build | Passed, including the new same-origin route | `evidence/logs/p8-gmail-handoff-build.log` — SHA-256 `6bbdb72a8055203277a995e61a854f87be7b583ccc0b1a79e4cc89db9264822d` |
| Gmail review UI journey | 1 test × 4 Chromium/WebKit desktop/mobile profiles = 4 passed | `evidence/logs/p8-gmail-handoff-e2e.log` — SHA-256 `03e2ef48c864ef2bfac8b50bbddbb11b1103e2b335957529e7279d0da3672902`; screenshots in `evidence/screens/gmail-import-review-*.png` |
| Patch hygiene | `git diff --check` passed | Command output was empty |

The service-level integration includes `T-PL-AMZ-HANDOFF-01..06` and `T-PL092-AMZ-RETENTION-01`. An injected deterministic test scanner exercises exact-message re-fetch, encrypted artifact storage, clean-scan gating, pending-review creation, same-source replay, member denial, scanner failure, sensitive-content rejection before artifact writes, revocation during re-fetch, and revocation during encryption. Email containing detected common credential/payment markers, a Luhn-valid full PAN, or any attachment is rejected before storage; raw message bytes are zeroed. This is a narrow Gmail EML guard, not comprehensive data-loss prevention: sensitive values in manual CSV, OFX, PDF, or image imports and unusual encodings remain unqualified. The purchase repository rechecks authorization inside the SQLite write transaction before rows commit. The four browser projects validate sensitive-content rejection, the scanner-blocked fallback, and pending-review state using browser-side synthetic POST responses; they do not execute the real production scanner or a configured OAuth connection. On this workstation ClamAV is absent, so the production runtime fails closed with no purchase review. Google OAuth remains disabled/unconfigured and no live mailbox was contacted.

The new path creates only an owner-private `pending_review` import, with source, item inventory, eligibility, deadlines and eligible return methods explicitly unknown/unverified where support is absent. No merchant or issuer actions occur. Requirement statuses remain `IMPLEMENTED_UNVERIFIED` or `NOT_STARTED`; the ledger is not promoted by this narrow slice. The 320/320 full screen-contract browser matrix above belongs to the prior P7 checkpoint and was not repeated for this P8 change.

## Follow-on P8 owner order and per-unit decision journey

The `/orders` screen now has a dedicated four-project browser assertion for its existing owner review flow. From an isolated synthetic pending order, the owner confirms the import, loads two unit records, marks one `keep` and the other `return`, and sees the item-specific return deadline remain unknown with an exact-evidence warning. The UI status confirms the decision was saved privately and no merchant action was sent.

| Check | Result | Evidence |
| --- | --- | --- |
| Owner order decision journey | 1 test × 4 Chromium/WebKit desktop/mobile profiles = 4 passed | `evidence/logs/p8-purchase-item-decisions-e2e.log` — SHA-256 `1b339aced677ccb3f48573b009a82a5ed4277a5eca797d035eee566d9d3e7d99` |
| Screenshots | One state per browser/device profile | `evidence/screens/purchase-order-decisions-{chromium-desktop,webkit-desktop,chromium-mobile,webkit-mobile}.png` |

These records and the clean artifact fixture are synthetic. The browser run covers owner confirmation and distinct per-unit decisions; it does not establish delivered-item evidence, eligible items, merchant authorization, a confirmed deadline, delegated family permissions, or any actual return. PR033/PR034/PR035/PR044/PR056/PR063 remain `IMPLEMENTED_UNVERIFIED`.

## Updated next engineering work

Continue source-backed delivery and merchant deadline verification, evidence-qualified return methods/trips, package/receipt and refund exception flows; reconcile refund allocation corrections and cross-module projections; then cover the remaining wallet, platform, purchase and cross-module IDs. Keep the Q0–Q8 exact-release gates open until all locally solvable work is complete.

## Follow-on P9 encrypted item deadline evidence

Code checkpoint: implementation commit `1a0fb87` (parent `c81595a`).

The order review now supports six separate owner-cited item deadline kinds. Each observation requires an exact local date, date basis, optional timezone, a clean private evidence artifact and a short locator. The database stores a context-bound AES-GCM envelope in an append-only per-item event table; the current read exposes the newest date per kind while preserving all older versions. A successful manual entry stays `owner_asserted`, does not create a countdown or notification, and never invokes an external merchant action. Invalid, unscanned, non-owner, pending-order and sensitive-locator attempts are rejected.

| Check | Result | Evidence |
| --- | --- | --- |
| Focused purchase deadline/domain/repository suite | 25 passed, 0 failed, 0 skipped | `evidence/logs/p9-purchase-item-deadlines-focused-unit.log` — SHA-256 `feb4e8ff0896c2668730950d5efb13dca8035c0bd44664e7f9a5aa188adf6fc2` |
| Root unit suite | 267 passed, 0 failed, 0 skipped | `evidence/logs/p9-purchase-item-deadlines-unit.log` — SHA-256 `26d9f0cb8a17c028eddeaf4397857a7e4a34069cb25a148c1b563d07bd9e7d88` |
| Strict TypeScript check | Passed | `evidence/logs/p9-purchase-item-deadlines-typecheck.log` — SHA-256 `eeb39a93ffbf40ba068a5a40bfda5043ba6707935e9c6852ae05eace33f3230d` |
| Production build | Passed with `/api/v1/purchases/items/[itemRef]/deadline` | `evidence/logs/p9-purchase-item-deadlines-build.log` — SHA-256 `0ab981f571d3f92ec47993dc0a4545928db59a0f9e1538b7cbb4ed2615ff31ef` |
| Owner deadline browser journey | 1 test × Chromium/WebKit desktop/mobile = 4 passed | `evidence/logs/p9-purchase-item-deadlines-e2e.log` — SHA-256 `c3050f38a94992e80030a13ef504e908b37508ece007ea7b300136406a12ddf1` |
| Browser captures | Saved date and unknown/owner-reported states at each profile | `evidence/screens/purchase-order-decisions-{chromium-desktop,webkit-desktop,chromium-mobile,webkit-mobile}.png` |

The dedicated repository test uses the real AES-GCM cryptor, checks wrong-purpose decryption fails, verifies dates/locators are absent from event/audit envelopes, enforces clean artifact state and owner access, and retains earlier dates after correction. Browser/provider inputs and artifacts are synthetic. This slice does not source-verify delivery, merchant policy, eligibility, item coverage or timezone freshness. It does not deliver alerts. Requirements PR042, PR044, PR055 and PR056 remain `IMPLEMENTED_UNVERIFIED`; the ledger records 167 partial rows, 804 `NOT_STARTED`, and 0 `PASS_ENGINEERING`.
