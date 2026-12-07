# A1 mailbox refund review qualification — 2026-12-06

## Result

The isolated development candidate now carries a matched Amazon lifecycle refund message into the existing Refunds workflow as a private, unverified merchant-notice review. The owner can inspect the parsed amount, currency, date, exact linked order, source and evidence, then explicitly record the merchant claim. It never records funds received, allocates a refund, updates bonus spend or submits an external action.

The capability is **synthetic-only and undeployed**. No household mailbox was connected, no live source coverage was established, and the stable production checkout was not changed.

## Implementation and safety boundary

- Reuses the existing Gmail/Outlook lifecycle event capture and `listMatchedMailboxLifecycleObservations` exact-order match. Signal projection requires a currently connected owner source, active consent, explicit Amazon-account mapping, active clean evidence, private ownership, and a supported exact Amazon order reference.
- A signal is prefillable only when its amount is explicitly parsed, currency matches the exact owner refund expectation, evidence has not already been used, and there is one candidate message and one expectation for that order. Duplicate messages, multiple refund cases and currency conflicts are review-only exceptions.
- The UI preselects the exact expectation and source evidence and fills event type, amount, currency and date. It presents only those review fields, says the sender is unverified, and offers **Discard review**. The action is a merchant claim.
- `.eml` evidence is accepted only for a `merchant_issued` observation. The existing bank-posted and reversed flows retain their restricted document/image evidence rules. A notice does not change posted totals; only later owner-confirmed bank evidence and allocation can affect reconciliation and wallet projections.
- Another household member receives no signal, and revoking the Amazon-account mapping removes it on refresh.

## Synthetic measurements

The Gmail worker/repository integration used one fixed synthetic order confirmation and one fixed synthetic refund email, one owner mapping, one return expectation and one refund artifact. It produced **1/1 exact-order refund candidates** with unverified status, unknown coverage and no canonical effect. The UI test uses a route-injected synthetic signal to verify the screen separately from the worker/repository integration.

For the refund-notice interaction after its expectation already existed, **6/6 review fields were prefilled and 0 were typed**. The owner made two deliberate actions: choose the notice and record the merchant claim. This does not measure total household effort: creating the order/return expectation, reading the message, source authorization, matching accuracy on actual mail, and any later bank reconciliation are outside that fixture.

## Verification

- `tests/platform/gmail-oauth.test.mjs`: exact owner-mapped order/event integration, private-member denial, mapping revocation and no mailbox identity in output.
- `tests/purchases/refund-wallet-effects.test.mjs`: `.eml` merchant claim accepted idempotently; posted total is unchanged; `.eml` as bank-posted evidence is rejected.
- `tests/e2e/purchase-returns.spec.mjs`: real rendered form interaction, progressive disclosure of existing refund expectations, owner confirmation, no posted effect, later separate bank posting, Chromium/WebKit desktop/mobile, including keyboard activation on desktop and touch/overflow checks on mobile.
- Focused Gmail/refund tests: **57 passed, 0 failed** (`evidence/logs/a1-mail-refund-unit-2026-12-06.log`).
- Browser flow: **4/4 passed** (`evidence/logs/a1-mail-refund-e2e-2026-12-06.log`). Screenshots: `evidence/screens/refund-mailbox-signal-*.png` and `evidence/screens/refund-mailbox-review-*.png`.
- Typecheck, production build, `git diff --check`, `tools/check_bundle.py` (638 preserved wallet IDs / 971 requirements), and `release:scope:check` (all 971 mappings) pass. Build log: `evidence/logs/a1-mail-refund-build-2026-12-06.log`.

## Remaining limits

No real source, complete mailbox coverage, refund notice accuracy, bank/issuer feed, source-history reconciliation, or household effort reduction has been qualified. Return windows and merchant return eligibility are not inferred from a refund message. R0 stays open pending owner-controlled backup and restore, actual read-only source authorization, real order/card reconciliation, physical-device/access/notification checks and controlled household observation. R1–R3 remain deferred.
