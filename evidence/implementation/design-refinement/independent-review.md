# Independent rendered UI review

## Review scope

Read-only principal-design review of the latest production-built captures: 45 routes in Chromium desktop, Chromium phone, WebKit desktop and WebKit phone profiles (180 screenshots total), grouped into 12 labeled contact sheets. The review also included full-resolution Inbox and Overview desktop screens and Orders and Integrations phone screens. All rendered household data remains synthetic.

## Finding and correction

The reviewer found one P2 on Integrations: the required Gmail access, retention and effects disclosure looked like a static heading and its 38px summary target was undersized for phone use. The disclosure is now a native `details`/`summary` control with a visible down/up chevron and a 44px minimum target. The required owner consent remains unavailable until the details are opened.

## Re-review result

After the change, refreshed Chromium and WebKit phone captures and the collapsed/expanded snapshots show the correct directional states. The reviewer confirmed the P2 is resolved and found no additional actionable P1/P2 issues in the reviewed product surfaces.

## Evidence

- `gmail-disclosure-visual-verify.log`: one disclosure flow passes in Chromium desktop/mobile and WebKit desktop/mobile against the visual snapshots, with 0 skips.
- `gmail-disclosure-screen-refresh.log`: the Integrations route and all 45 route captures complete in each of four browser profiles, with 0 skips.
- `tests/e2e/gmail-disclosure.spec.ts-snapshots/`: eight collapsed/expanded browser-specific visual baselines.
- `evidence/screens/integrations-*-mobile.png`: refreshed current phone renders.
- `evidence/screenshots/review-contact-sheets/`: 12 refreshed contact sheets, 15 route captures per sheet.

All captures and records are synthetic engineering evidence. The review does not establish live household usability, source coverage, or release qualification.

## Latest route-wide re-review — 2026-11-30

- Regenerated all 45 route screenshots from the production build in all four browser profiles. The route contract passed in each profile with zero skips; the route manifest verifies all 180 screenshot hashes.
- Reviewed every labeled contact sheet, then inspected representative full-resolution screens at desktop and phone sizes. The existing mobile bonus form, unavailable Return Mode recovery, wallet visual rhythm, and Gmail disclosure were present in the fresh captures.
- No new actionable P1/P2 defect was identified in the rendered synthetic empty/source states. The review confirmed source-first Gmail intake, archive backfill as a secondary path, explicit unknown source coverage, and the existing no-external-action boundary.
- The review remains limited to the states present in these synthetic captures. It does not assess every populated, loading, failure, degraded-provider, device, or live-household state, and it is not a claim of product-wide design acceptance.

Evidence: `orders-empty-route-captures.log`, `production-route-screenshots.sha256`, and all PNGs/contact sheets in `evidence/screenshots/`. The immediately preceding capture is retained in `route-screenshots-production.log`.

## Targeted mobile, recovery, and history review — 2026-12-01

The focused review corrected two gaps the route-wide review had not exercised as workflows: the bonus form's phone-width composition and Return Mode's destination when its package artifact is unavailable. The earlier route-wide captures showed the Return Mode error and a recovery link, but did not click it or verify the destination; the link could still land at the generic Returns root. The focused test now verifies the exact package anchor after owner-scoped async data loads. The review also bounded the long-history UI and made its older-page control announce progress. These are synthetic engineering checks; they do not qualify household data or a deployed service.

- Bonus entry is one column on phones. The focused E2E checks computed column count and minimum-spend input fit; desktop remains three columns. The form is captured in Chromium and WebKit at desktop and mobile sizes.
- The Return Mode empty state now points to the specific package record. The returns page waits for owner-scoped data, then scrolls to and focuses that record's stable anchor. The four-profile interaction asserts both the exact fragment and that the correct package is in the viewport. The post-navigation screenshot was captured in Chromium desktop; the other profiles are verified by the viewport assertion and retain their Return Mode empty-state captures.
- Closure history begins with ten newest entries; its accessible native button loads older entries in twenty-row cursor pages. The focused test checks 53 unique rendered entries, no page overlap, continuation state, invalid cursor rejection, and member denial. The event store remains append-only.
- History order changed from oldest-first to newest-first. Chromium snapshot diff review showed only the order of the two synthetic rows changed; text, layout, spacing, state, and controls were unchanged. Updated Chromium desktop/mobile visual baselines pass on a no-update rerun.

Visual inspection was performed on `evidence/screens/wallet-bonus-form-chromium-mobile.png`, `evidence/screens/purchase-return-mode-chromium-mobile.png`, `evidence/screens/purchase-return-package-recovery-chromium-desktop.png`, `evidence/screens/pr139-long-history-loaded-chromium-mobile.png`, and `evidence/screens/pr139-long-history-loaded-webkit-desktop.png`. The history snapshot delta was inspected in `evidence/playwright-results/chromium-desktop/wallet-closure-CX013-PR139-7b574-st-issuer-follow-up-history-chromium-desktop/pr139-closed-card-refund-followup-actual.png` and `.../pr139-closed-card-refund-followup-diff.png`.

`evidence/logs/ui-ux-three-fixes-e2e-pass.log` records three focused flows passing in each of Chromium desktop, WebKit desktop, Chromium mobile, and WebKit mobile (12/12). `evidence/logs/ui-ux-snapshot-update.log` records the baseline update. `evidence/logs/ui-ux-package-recovery-concurrent-run.log` preserves a later screenshot-only rerun that collided with a concurrent Playwright run on the shared default temp prefix (storage-state/bootstrap errors); it is not treated as a pass. The exact-package interaction itself passed in all four profiles in the earlier 12/12 combined run. These focused browser runs used the local Next.js development server; production qualification remains the separate route-wide evidence above.

## Orders workflow iteration — 2026-11-30

The refreshed Orders empty state still privileged an archive upload over the product's ongoing authorized intake path, and a failed list request could appear alongside an empty result. The empty workspace now leads with Gmail read-only intake, keeps archive import as an explicit backfill path, and retains the unknown-coverage note. A load failure has its own retry state and never renders “no imported orders.”

Production interaction tests pass 8/8 across Chromium and WebKit desktop/phone emulation. They exercise both intake paths through their destination controls, check 320 CSS-pixel phone width and touch targets, and inject a failed store request before retrying successfully. All four current route screenshots were recaptured from the production build; the four-profile failure screenshots are in `orders-error-*.png`. The source setup still requires household authorization and has not been exercised against a real mailbox. See `orders-empty-production-e2e.log`, `orders-empty-route-captures.log`, and `orders-empty-screenshots.sha256`.

## Automation health workflow iteration — 2026-11-30

Integrations now starts with owner-scoped worker, queue, source freshness and storage status. Compact timestamps keep the phone heartbeat on one line. The four-profile production journey checks 320 CSS-pixel width, the 44px refresh target, scroll clearance above fixed navigation, status refresh, and anonymous/member denial. The health component and full Integrations route were rendered from the production build in Chromium and WebKit desktop/mobile profiles; all 45 routes were recaptured and the review contact sheets regenerated.

The changed panel exposes no-source, unknown-coverage and live test-worker states. The connected-source row is exercised by the independent SQLite oracle; these browser captures use the no-source state. All data and identities are synthetic. This review does not claim connected household sources or live qualification. Evidence: `evidence/implementation/platform/system-health/` and `production-route-screenshots.sha256`.
