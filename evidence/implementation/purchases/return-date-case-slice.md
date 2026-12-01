# PR071 — Return authorization and completion dates

**Engineering state:** Implemented, not engineering-qualified. **Live state:** Not connected.

## Shipped behavior

- Read-only Gmail and Outlook lifecycle observations can suggest dates only after an exact Amazon order reference match. They remain unverified, coverage remains unknown, and the source email is not matched to a particular order item.
- The Returns workspace labels that limitation next to each suggestion. The owner must select/review the date, provide a clean private evidence artifact for each date, and explicitly confirm item applicability before saving.
- Authorization date and return completion deadline are validated and encrypted as separate date-only fields. Missing time and timezone remain unknown; these values do not create canonical deadlines or change wallet, purchase, return, or merchant state.
- Return-case creation rechecks the item decision inside the write transaction after evidence encryption. Duplicate submissions identify the existing case without implying new values were saved. Only active clean artifacts are offered for selectable evidence.

## Evidence

- Repository tests: `tests/purchases/repository.test.mjs` — 21 passed, 0 failed, 0 skipped, including invalid/missing evidence, invalid ordering, encrypted storage, and a concurrent item-decision change. Captured in `evidence/logs/pr071-return-date-unit.log`.
- Browser matrix: `evidence/logs/pr071-return-date-release-matrix.log` — Gmail-to-return and owner return-package scenarios both passed on Chromium and WebKit desktop and mobile (8 test executions, 0 failures).
- Browser captures: `evidence/screens/return-date-review-chromium-desktop.png`, `evidence/screens/return-date-review-chromium-mobile.png`, `evidence/screens/return-date-review-webkit-desktop.png`, and `evidence/screens/return-date-review-webkit-mobile.png`.
- Strict TypeScript check: `rtk npm run typecheck` passed; captured in `evidence/logs/pr071-return-date-typecheck.log`.
- Render review refined the date choices from generic buttons into date-first evidence rows with a short source line and explicit unverified state. Desktop presents the date and evidence controls in paired columns; phone presents a single thumb-sized column. The interaction was retested across all four profiles.

All provider content, accounts, identifiers, and return records in this evidence are synthetic. This does not establish real Amazon sender authenticity, item/date applicability, return eligibility, allowed methods, carrier acceptance, source completeness, live ingestion, or household qualification. No merchant action was submitted.
