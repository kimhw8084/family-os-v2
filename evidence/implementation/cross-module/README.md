# CX013 — late refund on a closed or changed card

## Implemented slice

The persisted wallet refund consumer reconciles exact evidence-backed refund principal against the purchase activity and leaves the original card lifecycle untouched. It retains the refund against the same closed or subsequently changed card, tracks recovered and unresolved minor units separately, leaves issuer reward treatment unknown without evidence, and keeps owner follow-up readiness blocked. A refund principal is not reported as incremental gain.

The owner closure screen now presents this obligation once, in the linked-account activity section. It formats amounts from integer minor units, uses human-readable reconciliation and review labels, displays the closed-account relationship, and omits raw record-state enums. The readiness list suppresses the same system obligation to avoid duplicate rows. Its responsive layout reflows against the actual panel width, including the desktop side column and phone viewport.

## Evidence

- Domain/persistence assertion: `tests/purchases/refund-wallet-effects.test.mjs#T-CX013`.
- Persisted API and rendered screen journey: `tests/e2e/wallet-closure.spec.mjs#CX013`.
- Exact expected fixture: 1,500 minor units recovered, 2,000 unresolved, zero refund gain; issuer treatment unknown; account remains closed after the card product changes; follow-up still blocks readiness; no forfeiture inference or external action.
- Latest integrated unit suite: 311/311, zero failures or skips (`evidence/logs/cx013-closed-card-refund-unit.log`).
- Latest four-profile browser journey: Chromium and WebKit desktop and mobile emulation, 4/4 (`evidence/logs/cx013-closed-card-refund-release-e2e.log`).
- Production build, strict typecheck, and frozen bundle integrity pass: `evidence/logs/cx013-closed-card-refund-build-final.log`, `evidence/logs/cx013-closed-card-refund-typecheck-final.log`, and `evidence/logs/cx013-closed-card-refund-bundle.log`.
- Updated exact-release result: blocked, 0/971 engineering passes, 190 implemented-unverified, 781 not started, and 981 failures (`exact-release-audit.log`).
- Visually inspected rendered captures: `evidence/screens/cx013-closed-card-refund-{chromium,webkit}-{desktop,mobile}.png`.

## Qualification boundary

This is one `IMPLEMENTED_UNVERIFIED` cross-module ID, not a release pass. The synthetic evidence does not qualify a bank feed, issuer treatment, completeness of actual refunds, live alerts, or household behavior. No card or merchant action is submitted. Purchase requirement `PR139` (tracking issuer follow-up to completion) remains `NOT_STARTED` and is not covered by this slice. The release tree contains broader uncommitted work; use the exact-release audit, not this feature test, for deployment readiness.
