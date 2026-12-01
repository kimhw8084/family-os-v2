# Closed-card issuer follow-up history (PR139)

## Scope and boundary

`T-PR139` adds a private, append-only owner log to an unresolved refund linked to a closed card. It records a contact attempt, an issuer response, or a future plan. The future plan is explicitly a note; it does not schedule a reminder. Entries never contact an issuer, resolve a refund, change a card lifecycle, or alter wallet bonus/reward amounts. Source completeness and issuer treatment remain unknown and not connected.

The owner-only same-origin endpoint rechecks current owner membership and session epoch, verifies that the refund is still unresolved and linked to a closed card, validates a clean private artifact if one is referenced, then encrypts the event in the same transaction as its append-only audit entry. The authenticated encryption context binds the household, owner, refund and event. Event dates, type, channel, case reference, summary and artifact reference are in the encrypted payload; audit details are empty. Replays are compared against the full saved event, and concurrent exact retries produce one insert.

Bounded notes reject credential phrases, labeled account/member/card identifiers, URLs, email addresses and payment identifiers before storage. The form resets after save so a new event cannot inherit the previous case reference or note. Older refresh responses cannot replace newer workspace state. Phone screenshots and E2E assertions keep the manual-action boundary above fixed navigation.

## Evidence

- Focused unit: `evidence/logs/pr139-final-focused-unit.log` (3/3). Full integrated unit suite: `evidence/logs/design-refinements-full-unit.log` (329/329, zero skips).
- Strict TypeScript check and optimized production build passed during the release build in this checkpoint.
- Production browser path, Chromium and WebKit desktop/mobile emulation: `evidence/logs/design-refinements-targeted-production-e2e-serial.log` (the PR139, bonus-form, and missing-artifact flows each pass all four profiles; 16/16 total). Synthetic SQLite only.
- Latest screen captures: `evidence/screens/pr139-closed-card-followup-*.png`, `evidence/screens/pr139-long-history-*.png`, and `evidence/screens/pr139-add-followup-*.png`; the hash manifest is `evidence/implementation/issuer-refund-followups/screenshots.sha256`.
- Requirement mapping is in `evidence/implementation/issuer-refund-followups/traceability.csv`, `evidence/implementation/purchases/traceability.csv`, `qualification/traceability.csv`, and `evidence/requirement-status.csv`.

The 53-entry browser fixture traverses the complete persisted history in a 10-entry initial projection plus 20-entry cursor pages, with no duplicate event references. It is not a live issuer feed and does not establish real household coverage. The entries are owner-reported notes; there is no issuer integration, reminder, refund resolution, card change, or merchant/financial action.
