# Outlook automatic order observations — 2026-12-06

## Change

The existing read-only Outlook worker already fetched, screened, encrypted and persisted authorized Amazon order messages, but required an extra order-confirmation click even when the message met the strict automatic-observation gate. This isolated candidate now runs Outlook through the same normalized order workflow as Gmail with a distinct parser identity, source trust, line IDs and schema source kind.

An Outlook order is automatically observed only when the message supplies one exact order identity and date, a non-conflicting currency and total, and fully reconciled item quantities and line totals with exact source provenance and a clean encrypted artifact. A qualifying order stays `pending_review`; each extracted fact stays unverified; mailbox coverage stays unknown. No payment, card, benefit, welcome-bonus, merchant or confirmed-ledger effect is created. Ambiguous and incomplete orders still require owner review. The database accepts only the two explicit provider kinds, and Outlook's parser/trust pair cannot be substituted with Gmail's.

## Synthetic qualification

The worker integration fixture contains one synthetic Outlook order with two lines and three units. All fixture fields supplied by the message are auto-populated as unverified observations; missing return eligibility/method and account coverage stay unknown. The redundant order-level confirmation is removed in this exact example. The owner still chooses each unit's keep/return/exchange disposition. This is not a live source, accuracy, or time-saved measurement.

## Verification

- Importer, repository and Outlook worker tests: **75 passed, 0 failed**. Coverage includes exact clean provenance, integer-minor-unit reconciliation, provider/parser/trust binding, conflicting-reference rejection, replay idempotency, authorized source mapping, raw-message clearing, item-decision guard and Outlook lifecycle correlation.
- Existing rendered purchase-observation E2E: **16/16 executions passed** across Chromium and WebKit desktop/mobile. Tests cover the order review, exceptions and rejected-order safety surfaces using synthetic API fixtures.
- TypeScript check passed. Optimized Next.js production build passed.
- Frozen bundle check preserved all **638 wallet IDs** and **971 requirements**; release-scope guard verified **R1=794, R2=142, R3=35** deferred mappings.
- Logs: `evidence/logs/a1-outlook-automatic-observation-unit-2026-12-06.log`, `evidence/logs/a1-outlook-automatic-observation-e2e-2026-12-06.log`, `evidence/logs/a1-outlook-automatic-observation-typecheck-2026-12-06.log` and `evidence/logs/a1-outlook-automatic-observation-build-2026-12-06.log`.

## Boundary

This is isolated development work and is not deployed. Production still has no authorized mailbox or imported household messages. Actual source coverage, field coverage, match accuracy, exception rate, return/refund reconciliation and household effort remain unknown until an owner authorizes a mailbox, completes recovery qualification and reconciles real history. The 971 original requirements remain preserved and are not claimed complete.
