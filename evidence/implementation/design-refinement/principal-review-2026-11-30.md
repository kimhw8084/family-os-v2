# Principal UI review — 2026-11-30

## Review scope

Independent review of the current rendered app identified one stale-evidence issue and three actionable screen-level defects. This review stays within the existing Nova monochrome system and synthetic owner workspace. It is engineering UI evidence, not a product-wide acceptance claim until the full current route matrix is reviewed.

## Findings and changes

| Finding | Change | Evidence |
|---|---|---|
| The mobile welcome-bonus form compressed long labels and provenance fields into two columns, clipping the minimum-spend placeholder. | On phone viewports, the bonus forms now use one full-width column and 16px input text. Desktop remains three columns. | `tests/e2e/wallet-bonuses.spec.ts`; `evidence/screens/wallet-bonus-form-*.png`; final production matrix log. |
| Return Mode's missing-label state only offered a trip-level back link, leaving the package evidence workflow hard to find. | The blocked state now offers a direct “Review package evidence” link to the return workspace. It displays no fabricated substitute label or QR. | `tests/e2e/purchase-returns.spec.mjs`; `evidence/screens/purchase-return-mode-*.png`; final production matrix log. |
| Closure workspace rendered every follow-up event in one response and one DOM list. | The initial owner-private projection returns at most 10 latest events; the same-origin authenticated history endpoint uses a refund/owner-scoped keyset cursor and 20-event pages. UI keeps the full total, supports older-page recovery and deduplicates event references. | `tests/e2e/wallet-closure.spec.mjs`; `evidence/screens/pr139-long-history-*.png`; targeted and final production logs. |
| Existing whole-product route screenshots were stale after recent component changes. | Reran the production route and interaction matrix in Chromium and WebKit desktop/phone profiles and inspected refreshed screenshots/contact sheets. | `evidence/logs/family-os-final-production-e2e.log`; `evidence/screenshots/`; visual inspection recorded below. |
| The Orders empty state sent owners to file import first, and an unavailable review store could look like an empty inbox. | The empty workspace now leads with read-only Gmail intake and keeps archive import as backfill; a separate retryable error state avoids false absence. | `orders-empty-production-e2e.log`; four-profile empty/error screenshots and hashes; refreshed route matrix. |

## Interaction and accessibility review

- The new history action is a native button with a visible in-progress label, disabled duplicate-click state, owner-readable retry error, no-store request, and bounded server page.
- Keyset continuation is tied to the oldest visible event reference; the API also verifies the cursor belongs to the same household, owner, and refund. The 53-event scenario traverses every entry without duplicate references.
- The phone bonus layout preserves order and readable input size. Tests inspect the actual computed grid and control width at narrow phone viewports; the control remains above the fixed navigation through normal document scrolling.
- The Return Mode recovery link appears only after the artifact lookup fails; the original artifact endpoint and no-action boundary remain unchanged.
- WebKit desktop checkbox activation uses keyboard focus and Space, exercising the native accessible control without the prior Playwright pointer-interception failure.

## Visual review

The fresh mobile captures show the unavailable return artifact alongside a direct evidence recovery action, the bonus inputs in a legible single column, and a 10-of-53 history disclosure with earlier entries available on demand. Full route captures are under `evidence/screenshots/`; route-specific interaction captures are under `evidence/screens/`. A complete product-wide aesthetic certification is not claimed: the underlying product remains incompletely implemented, and route coverage alone cannot qualify every required data state or household source.

## Remaining constraints

- This work does not add live issuer, Amazon buyer, Gmail, merchant policy, or carrier feeds.
- The closed-card history is explicitly owner-reported and does not contact an issuer or schedule a reminder.
- The entire product still has only `IMPLEMENTED_UNVERIFIED` and `NOT_STARTED` requirement statuses; engineering and live qualification gates remain open.

## Wallet source-first visual follow-up — 2026-11-30

The refreshed 45-route contact sheets exposed two additional defects. Rewards used a rounded card for each subsection, so the account history read as a stack of unrelated panels. On phones, section actions could shrink beside multi-line descriptions, making the text unnecessarily narrow even when the action label itself remained readable.

Benefits and Rewards now use a continuous divider-led layout for related source, fallback, and ledger sections. The mobile section headers stack copy and the secondary action. Provider absence retains explicit unknown source coverage; owner-assisted entry stays collapsed, with short contextual copy. Empty reward collections size to their content.

The production browser tests assert the divider structure, single-line action labels, phone touch-target heights, and pixel baselines per Chromium/WebKit desktop/phone profile. Final focused result: 8/8; all 45 required route captures pass in four profiles. The updated Benefits and Rewards captures and contact sheets were visually inspected. Logs: `evidence/logs/wallet-source-first-snapshot-regression.log`, `evidence/logs/source-first-wallet-45-screen-captures-final.log`; snapshots: `tests/e2e/wallet-benefits.spec.mjs-snapshots/`, `tests/e2e/wallet-rewards.spec.mjs-snapshots/`.

This review is limited to the source-driven wallet screens; it is not whole-product design certification. Evidence uses synthetic household data. It does not change the current automatic-source, engineering qualification, or live-household blockers.

## Orders source-first refinement — 2026-11-30

The subsequent production review used the full-resolution Orders empty state in four profiles and injected a private-store failure on desktop and phone. The automated email intake now has the primary visual weight and archive backfill remains a secondary path. On load failure the page offers a retry and does not claim that no orders exist. The empty state reads clearly on phone and desktop without the previous nested card or file-first instruction. Four-profile interaction coverage is 8/8. This review does not establish a connected household source or coverage completeness.

## Focused interaction verification follow-up — 2026-12-01

The earlier route-wide screenshot review showed the missing-artifact state and a recovery link, but did not follow the link to verify its destination. The focused interaction check found that the old link returned to the generic Returns root. It now carries the package reference to a stable evidence-record anchor; after the private return list loads, the page focuses and scrolls to that exact package. No artifact bytes are shown or generated by this recovery path.

The other focused fixes are verified against rendered output: phone bonus forms use one column (the test reads computed columns and minimum-spend input fit); closure history loads ten newest entries first, then twenty earlier entries per cursor request, with a native “Load earlier updates” button and announced result. The 53-event test traverses three older pages, verifies every eventRef appears once, and retains owner/member denial and invalid-cursor checks. The append-only history remains complete in storage.

Visual review inspected the rendered Chromium mobile bonus form, Chromium mobile blocked Return Mode, Chromium desktop package recovery destination, Chromium mobile 53/53 history, WebKit desktop 53/53 history, and the Chromium desktop old/new history snapshot diff. The only visual snapshot change was the intended ordering of the two synthetic history entries to put the newest event first; spacing, typography, copy, and controls remained the same. Updated desktop/mobile Chromium snapshots pass in the no-update rerun.

Focused interaction evidence: `evidence/logs/ui-ux-three-fixes-e2e-pass.log` (12/12 across Chromium/WebKit desktop/mobile), `evidence/logs/ui-ux-snapshot-update.log`, `evidence/screens/wallet-bonus-form-*.png`, `evidence/screens/purchase-return-mode-*.png`, `evidence/screens/purchase-return-package-recovery-chromium-desktop.png`, and `evidence/screens/pr139-long-history-loaded-*.png`. These runs used synthetic data. A later screenshot-only rerun collided with a concurrent run's default temporary data prefix; that diagnostic is retained in `evidence/logs/ui-ux-package-recovery-concurrent-run.log` and is not counted as a pass.

## Production route review — 2026-12-01

After those focused checks, the production route-contract suite passed 61 tests in each Chromium/WebKit desktop/phone profile (244/244, zero skips). It captured all 45 required route shells in each profile; the 180 screenshot hashes validate, and all twelve contact sheets were visually inspected. Evidence: `ui-refinement-production-route-matrix-unique.log`, `ui-refinement-route-screenshots.sha256`, and `evidence/screenshots/review-contact-sheets/`. The screenshot run is a rendered empty-state/shell review, since the isolated household has no connected sources; it is not populated workflow or live qualification. The Gmail receipt preview now makes return eligibility explicitly `Unknown` and carrier acceptance `Unverified`; its production flow passes in all four profiles (`evidence/implementation/gmail-return-receipts/production-final-e2e.log`). The next independent review must still audit the full implementation and qualification gates; this visual review does not change the 0/971 `PASS_ENGINEERING` result or family-readiness blocker.
