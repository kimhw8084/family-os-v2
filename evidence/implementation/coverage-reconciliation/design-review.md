# Rendered review: order source coverage

## Initial defects found

1. The source selectors and compare action rendered as a disabled form when neither prerequisite existed. On first visit this looked like an inoperable workflow and buried the useful setup path.
2. The same-account attestation followed the primary action in reading order, weakening the link between the owner's confirmation and the comparison it enables.
3. The coverage caveat repeated in the Gmail status, section heading, recent comparison header, and footnote.
4. The archive selector used a verbose label that clipped on the phone rendering.
5. Evidence used an element screenshot for the real screen capture. The tall element capture could include the sticky page header mid-panel and did not represent an actual phone viewport.

## Corrections made and rechecked

- Hide dependent selectors until both a mapped connected Gmail source and clean archive exist. Direct empty-state links route to Gmail setup and the optional one-time import.
- Place the account assertion before the compare action in DOM order and visual order. Preserve the disabled action until the owner checks it.
- Keep the unknown-source state beside the comparison and explain exact-match limits once below the report.
- Shorten the archive option to `Imported · <date>`; the field label supplies archive context.
- Save actual `page.screenshot({fullPage:false})` viewports after scrolling, and retain a separate per-engine/per-viewport component image baseline.

## Final visual scope

Reviewed the real desktop and phone viewport captures and the expanded report component for Chromium and WebKit. The owner can identify the one-time backfill role, confirmation boundary, missing order, unresolved record, and non-coverage guarantee without card nesting or typed daily facts. The phone controls meet the existing 44px target contract, have no horizontal overflow, and the expanded report stays above fixed navigation after scroll. No further actionable defect was identified within this source-comparison slice. This is not a product-wide independent design certification.

The independent audit caught two final details after that review: empty-state links used a 32px hit area, and the success message repeated the report's difference state. The links now meet 44px and the message is simply “Comparison saved and added below.” The Gmail connection record now has a single owner-only disclosure for source owner, authorization, consent, permitted use, capabilities, recorded cost, and unknown coverage. Its summary does not repeat the coverage label. Chromium/WebKit reruns verified the disclosure and 44px targets at phone size; all four final coverage and source-register captures were reopened.

## Evidence

See the profile-specific captures `evidence/screens/purchase-source-coverage-*.png` and `evidence/screens/purchase-source-coverage-differences-*.png`, the four image baselines under `tests/e2e/gmail-import-review.spec.mjs-snapshots/`, and `browser-matrix.log`.
