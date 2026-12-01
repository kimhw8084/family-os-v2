# PR029 — item-specific delivery observations

Status: `IMPLEMENTED_UNVERIFIED` for synthetic engineering behavior; live status remains `NOT_CONNECTED`.

The mailbox importer reads an ASIN only from an explicit item identifier inside a delivery message. The repository attaches the resulting date suggestion only when exactly one purchased unit has the same explicit ASIN. Repeated units remain ambiguous. Missing, stale, malformed, and non-ASIN references remain unmatched; there is no title or message-ID fallback. The order screen shows each candidate beside the affected unit as “Possible delivery,” with provider provenance and “unverified · no return clock.” The canonical delivered value and return-by date remain unknown. A separate keep/return choice remains item-scoped.

Evidence:

- `tests/purchases/delivery-matches.test.mjs`: unique, ambiguous, unavailable, stale, malformed, and no-canonical-state assertions.
- `tests/importers/importers.test.mjs` and `tests/purchases/repository.test.mjs`: source parsing and persisted item projection coverage.
- `tests/e2e/gmail-import-review.spec.mjs#T-PR029-DELIVERY-01`: four profiles (Chromium and WebKit, desktop and mobile), including a partial order where two items get distinct date suggestions and one item remains unmatched; the test confirms unknown deadlines, no automatic return clock, and a persisted decision on only the selected item.
- Run log: `evidence/logs/pr029-delivery-release-matrix.log`.
- Screens: `evidence/screens/pr029-delivery-item-match-*.png` and `evidence/screens/pr029-delivery-item-return-decision-*.png`.

Limitations: all mail and order content is synthetic. No real Gmail account, Amazon account, carrier feed, item delivery, source completeness, merchant eligibility, return window, or drop-off method has been verified. This slice is not a live household qualification.
