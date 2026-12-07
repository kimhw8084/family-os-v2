# W1 global benefit-credit ambiguity — 2026-12-06

## Defect and correction

The Benefits API generated issuer-credit candidates from only the benefit records on the requested page. A second matching benefit on a later page could therefore be hidden, while an already-used credit could be offered again under another benefit. The write endpoint checked the selected benefit but did not reject a competing active benefit.

The isolated candidate now builds suggestions from all active owner-private benefit records, independent of the displayed page. It excludes issuer observations already linked to any benefit. If one unused observation matches multiple saved benefit rules, it is returned only as an ambiguity exception. Before persisting a use, the server recomputes all active matches and rejects zero, multiple, or mismatched benefit candidates. Existing source-consent, card, descriptor, date, amount, owner-confirmation, evidence-state, and idempotency checks remain in place.

## Regression scenario

The synthetic issuer fixture has four monthly exact-description credits. After one credit is linked to the first benefit, a second active benefit is saved with the same card and descriptor. A `limit=1` Benefits request returns no candidate for the three unlinked ambiguous observations and lists all three as exceptions; the credit already linked to the first benefit is not offered again. A direct usage write for one ambiguous credit returns `422 issuer_credit_match_ambiguous` and persists nothing.

This prevents duplicate allowance attribution and pagination-dependent false matches. It does not make a provider observation authoritative issuer policy or establish benefit eligibility.

## Qualification and limits

- Focused benefit-domain tests: **14 passed, 0 failed, 0 skipped** (`evidence/logs/w1-benefit-ambiguity-pagination-unit-2026-12-06.log`).
- Synthetic real-browser flow: **4/4 passed** in Chromium and WebKit desktop/mobile (`evidence/logs/w1-benefit-ambiguity-pagination-e2e-2026-12-06.log`).
- TypeScript check and optimized build passed (`evidence/logs/w1-benefit-ambiguity-pagination-typecheck-2026-12-06.log`, `evidence/logs/w1-benefit-ambiguity-pagination-build-2026-12-06.log`).
- Requirement scope and bundle integrity passed: **971 requirement mappings**, **638 preserved wallet IDs** (`npm run release:scope:check`, `python3 tools/check_bundle.py`).

The test uses synthetic records and a local browser server. Production remains on the stable release and was not changed. There are still no connected household issuer sources or card/benefit records, so live match accuracy, coverage, exception rate, and owner effort remain unknown. R0 status is unchanged.
