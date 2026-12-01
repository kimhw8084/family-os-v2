# PR037 rendered design review

Date: 2026-11-29 (America/Chicago)

## Before

- A queued action could fall back to the generic title “Household action,” even though system task kinds were known. Rendering owner-entered labels directly would have been unsafe because labels can carry private financial context.
- Reminder timing was a single sentence with repeated “owner reminder/source return date” language and raw ISO dates, so the next decision date did not lead the scan.
- An action API failure emptied the list and could appear beside the normal no-work state. That made a connection failure look like household completion.

## Changes

- Replaced the generic projection title with a reviewed system vocabulary keyed by action kind. Unknown kinds use a neutral “Review household task” fallback; user-entered labels remain private.
- Rendered exact reminder dates as semantic `<time>` values. “Decide by” receives the stronger type scale; source return date and the three-day internal decision buffer sit on the quieter second line. The exact item link remains primary, and no return eligibility or method is inferred.
- Added a distinct alert/retry state for failed reads. A successful API response, even with existing tasks, returns to the normal queue; it never claims empty when the request failed.
- Raised mobile task action targets to 44px while preserving the Nova monochrome palette, divider-led row rhythm and native disclosure behavior.

## Rendered evidence reviewed

- Real owner flow: `return-decision-reminder-chromium-desktop.png`, `return-decision-reminder-webkit-desktop.png`, `return-decision-reminder-chromium-mobile.png`, `return-decision-reminder-webkit-mobile.png`.
- API failure/retry: `action-inbox-load-error-{chromium,webkit}-{desktop,mobile}.png`.
- Playwright test navigates from the visible reminder to its exact item and exercises retry after a synthetic 503. Focused suite passes 2/2 on each browser profile (8/8).

The inspected screenshots show no text clipping or horizontal overflow in these states; the task list remains a single queue surface without nested task cards. This review covers the action inbox increment only and does not qualify the rest of the product or any live household source.

## Import inbox hierarchy review

- The inspected desktop capture repeated the same explanation twice: the page introduction described private review drafts and resolving matches, then the first workflow section explained automatic Gmail intake and its review boundary again.
- Removed the redundant page-level paragraph so the inbox opens on its actual primary intent: automatic authorized email intake. Kept source scope, review status and uncertainty beside that intake action, where the owner needs those details.
- Added a route contract to prevent the redundant introduction from returning and recorded the reusable “one explanation per workflow” rule in `design/IMPLEMENTATION-PATTERNS.md`.
- The source action is provider-neutral now that Gmail and Outlook are both implemented. The page names both providers while distinguishing incomplete email signals from complete order history, exact deadlines and eligibility. The Orders empty state uses the same action and labels archive upload **One-time backfill**. Account-specific copy avoids implying that one mailbox covers the family.
- The current development render was inspected at desktop and 390×844 phone sizes using synthetic owner data. Captures: `import-inbox-after-{chromium,webkit}-{desktop,mobile}.png` and `orders-empty-{chromium,webkit}-{desktop,mobile}.png`. The one-time archive disclosure remains collapsed, phone controls remain touch-sized, and source coverage uncertainty is visible without opening manual import.
- Production Chromium interaction opened the one-time archive disclosure and verified that its file input became visible, then followed **Connect an inbox** to the source page and confirmed provider setup remains unavailable without OAuth configuration. No source was connected or contacted. Earlier production interaction evidence: `import-inbox-production-interaction.log`.
- The focused route and interaction contract passes across Chromium/WebKit desktop and phone (8/8); the capture and pass logs are `evidence/logs/automatic-intake-ux-dev-final.log` and `evidence/logs/automatic-intake-ux-production-final.log`.
- Headless Chromium against the production server is the rendered evidence for this copy change. At the time, the Playwright development WebKit route runner failed to create a browser page; the later final-build production matrix now passes all four profiles (see return-mode-scroll-final-full-e2e.log).

## Return Mode phone handoff review

- The synthetic WebKit phone capture exposed a real navigation defect: opening a package below the fold retained the prior scroll offset and hid "Back to trip" above the first viewport.
- Return Mode now resets scroll on entry. Its exact-label browser journey requires the back action to be in the 390×844 phone viewport before verifying the original QR bytes; the actual after screenshot shows both the back control and scannable code.
- Typecheck/build pass and the focused PR098/PR101 flow passes in Chromium/WebKit desktop and mobile emulation (8/8 total). The final production E2E matrix after this UI change passes 107/107 in each profile (428/428); detailed evidence is in return-mode-scroll.md.
