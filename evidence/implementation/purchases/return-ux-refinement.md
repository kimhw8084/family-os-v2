# Returns workspace refinement

## Change

- Replaced the flattened delivery/deadline/eligibility sentence with a compact, accessible fact ledger and short owner-facing unknown reasons.
- Removed repeated item identifiers and repeated source-coverage text from each row.
- Kept exact-order email date candidates visible before the owner-entered controls, with source, confidence, and item-match uncertainty adjacent to each candidate.
- Collapsed the retailer authorization form by default. Selecting a candidate opens the form and prefills only that date and its private evidence reference; the owner still has to review the item match before anything is saved.
- Preserved unknown canonical dates and eligibility, evidence validation, duplicate conflict behavior, owner-only persistence, and the no-merchant-action boundary.

## Rendered verification

- `PR029 / PR071` source-candidate disclosure journey: 1 test × four browser profiles.
- `PR067, PR069, PR071, PR109, PR110, PR111, PR113` return-package journey: 1 test × four profiles.
- `PR071` stale-form conflict journey: 1 test × four profiles.
- Total: 12 browser executions, 0 failures, 0 skips across Chromium desktop, WebKit desktop, Chromium mobile, and WebKit mobile emulation. The test starts a local development server and uses isolated synthetic SQLite fixtures.
- Strict TypeScript check passes. The initial overlapping typecheck attempt failed while the E2E server regenerated `.next/dev/types`; it is excluded. The sequential rerun after the server stopped passes.
- I inspected actual full-resolution Chromium mobile and WebKit desktop renders for the collapsed and source-candidate states and corrected the candidate/form order after finding that expansion otherwise pushed the source row below the form.

Run logs:

- `evidence/logs/pr029-return-progressive-disclosure-e2e.log`
- `evidence/logs/pr029-return-progressive-disclosure-typecheck.log`

Screenshots:

- `evidence/screens/pr029-return-summary-{chromium-desktop,webkit-desktop,chromium-mobile,webkit-mobile}.png`
- `evidence/screens/pr029-return-date-suggestion-{chromium-desktop,webkit-desktop,chromium-mobile,webkit-mobile}.png`

## Qualification boundary

This is UI and interaction engineering evidence using synthetic data. It does not establish live mailbox access, source completeness, real item matching, return eligibility, merchant methods, return deadlines, device installation, or R1 qualification. No household source was contacted and no merchant or financial action was submitted.
