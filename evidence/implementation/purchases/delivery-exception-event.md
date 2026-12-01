# PR027 — Delivery exception observation

## Scope

The authorized-mail import parser recognizes explicit delivery-exception language and a narrowly labeled event date. A delivery exception takes precedence over a generic shipment signal from the same message. The order timeline renders “Delivery issue reported” and reports the count of item units with delivery messages while keeping source coverage unknown. This is source evidence only; it does not assert that an order or item was delivered.

## Verification

- Importer tests: 26 passed, 0 failed, 0 skipped (`evidence/logs/pr027-delivery-exception-importers.log`).
- Gmail import review E2E: one case passed in each of Chromium desktop, WebKit desktop, Chromium mobile, and WebKit mobile; 4 passed, 0 failed, 0 skipped (`evidence/logs/pr027-delivery-exception-e2e.log`).
- Strict TypeScript check passed (`evidence/logs/pr027-delivery-exception-typecheck.log`).
- Actual rendered screenshots were captured for all four profiles under `evidence/screens/pr027-delivery-exception-*.png` and visually inspected.
- `git diff --check` passed for the implementation at capture time.

## Limits

All mail and orders in these tests are synthetic. Sender identity and message content are unverified. Item-level coverage remains unknown; the count of messages is not a completeness claim. A delivery exception does not establish shipment, delivery, return eligibility, a return deadline, or carrier status. No live mailbox, retailer, carrier, owner data, or external action was used. PR027 remains `IMPLEMENTED_UNVERIFIED`; no R1 gate or release qualification is cleared.
