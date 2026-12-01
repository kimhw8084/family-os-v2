# PR071 — Return authorization and completion dates

**Engineering state:** Implemented, not engineering-qualified. **Live state:** Not connected.

## Shipped behavior

- Read-only Gmail and Outlook lifecycle observations can suggest dates only after an exact Amazon order reference match. They remain unverified, coverage remains unknown, and the source email is not matched to a particular order item.
- The Returns workspace labels that limitation next to each suggestion. The owner must select/review the date, provide a clean private evidence artifact for each date, and explicitly confirm item applicability before saving.
- Authorization date and return completion deadline are validated and encrypted as separate date-only fields. Missing time and timezone remain unknown; these values do not create canonical deadlines or change wallet, purchase, return, or merchant state.
- Return-case creation rechecks the item decision inside the write transaction after evidence encryption. Duplicate submissions identify the existing case without implying new values were saved. Only active clean artifacts are offered by the evidence picker; a previously selected date artifact may be saved after a retention transition if it remains clean, private, and present in encrypted storage.

## Independent review follow-up

- The date evidence picker lists only private active artifacts that passed a clean scan. If an artifact was selected while active and becomes retained before save, the date-specific write validator accepts it only while its owner scope, clean scan, and encrypted blob remain valid; these checks run again in the write transaction. Generic merchant source evidence remains active-only. The regression verifies that retained evidence is hidden from the picker but can support the previously selected date when it remains clean and present.
- Case creation rereads the current return intent and item version inside the transaction after asynchronous encryption. The gated-encryption race test supersedes the decision while sealing is paused and proves no case is inserted.
- A second create for the same intent is explicitly returned as a duplicate. The follow-up submits different dates and verifies the originally persisted dates remain unchanged. The page removes its creation form once a case is saved, so this is an idempotency/retry boundary rather than a normal edit flow; the page's duplicate response text states that changed dates were not applied.
- These findings are resolved in the current implementation and covered by focused tests. PR071 remains `IMPLEMENTED_UNVERIFIED`; this review does not qualify a live mailbox, item applicability, or merchant policy.

## Evidence

- Repository tests: `tests/purchases/repository.test.mjs` — 21 passed, 0 failed, 0 skipped, including invalid/missing evidence, invalid ordering, encrypted storage, and a concurrent item-decision change. Captured in `evidence/logs/pr071-return-date-unit.log`.
- Focused audit regressions: `evidence/logs/pr071-return-case-focused-unit.log` — 2 passed, 0 failed, 0 skipped, covering retained-evidence rejection, changed-date duplicate no-op, and the encryption-time decision race.
- Browser matrix: `evidence/logs/pr071-return-date-release-matrix.log` — Gmail-to-return and owner return-package scenarios both passed on Chromium and WebKit desktop and mobile (8 test executions, 0 failures).
- Current browser interaction: `evidence/logs/pr071-return-case-e2e.log` — owner-reported return case save and package recovery passed on Chromium/WebKit desktop and phone emulation (4 test executions, 0 failures, 0 skips).
- Browser captures: `evidence/screens/return-date-review-chromium-desktop.png`, `evidence/screens/return-date-review-chromium-mobile.png`, `evidence/screens/return-date-review-webkit-desktop.png`, and `evidence/screens/return-date-review-webkit-mobile.png`.
- Current phone/desktop captures: `evidence/screens/purchase-return-mode-chromium-desktop.png`, `evidence/screens/purchase-return-mode-chromium-mobile.png`, `evidence/screens/purchase-return-mode-webkit-desktop.png`, `evidence/screens/purchase-return-mode-webkit-mobile.png`, and `evidence/screens/purchase-return-package-recovery-chromium-desktop.png`.
- Strict TypeScript check: `rtk npm run typecheck` passed; captured in `evidence/logs/pr071-return-date-typecheck.log`.
- Render review refined the date choices from generic buttons into date-first evidence rows with a short source line and explicit unverified state. Desktop presents the date and evidence controls in paired columns; phone presents a single thumb-sized column. The interaction was retested across all four profiles.

All provider content, accounts, identifiers, and return records in this evidence are synthetic. This does not establish real Amazon sender authenticity, item/date applicability, return eligibility, allowed methods, carrier acceptance, source completeness, live ingestion, or household qualification. No merchant action was submitted.


## UX and runtime follow-up — 2026-12-01

- Replaced the redundant owner-assisted journey card with a compact “Open return decisions” section and a visible, border-led provenance note. The note preserves the unknown-by-default and owner-reported rules without a separate warning card. The page description is now action-oriented and shorter.
- Purchase return facts translate three importer codes to plain language: no item delivery date, no item return deadline, and email does not confirm item eligibility. The cross-module E2E asserts these exact terms and rejects the raw delivery reason code.
- The stale duplicate test verifies that a conflicting authorization date is reported as unapplied while the saved date remains 2026-11-25. The two flows passed in Chromium/WebKit desktop/mobile (8 executions, no skips). Capture files are under `evidence/screens/pr071-stale-return-form-*`, `evidence/screens/pr071-saved-return-date-*`, and `evidence/screens/pr029-return-unknown-reasons-*`.
- Fixed the E2E runner's server environment so Playwright's `npm run dev` resolves the same Node runtime as the runner. The regression run intentionally placed Node 20 first in the invoking shell PATH while running the test runner with Node 26; all four browser profiles bootstrapped and passed.
- Current screenshots were inspected at desktop and phone sizes. The notice remains legible and the return facts fit the phone width. A follow-on refinement is still warranted for long item names and the broader multi-step form density; this change only addresses the verified navigation, provenance, and no-overwrite states.
