# Effective-dated benefit review qualification — v63

## Defect fixed

An issuer can state a benefit amount schedule and its effective range in separate sentences. The parser retained the range on that exact benefit's terms, but the worker did not carry it to the amount-schedule candidate metadata used by review prefill and conflict presentation. A current $130 candidate therefore fell back to an expired owner-entered $120 value; an active same-source $130/$140 conflict was hidden because its candidates lacked the range needed by the current-date filter.

The worker now copies only explicitly observed, unambiguous dates from that product-specific benefit candidate into amount-schedule candidates from the same source snapshot when a candidate lacks its own date. Existing candidate-local dates take precedence. Unknown, disputed, stale, and cross-source dates remain absent. This does not confirm personal applicability or automatically save a benefit rule.

## Verification

- `tests/wallet/issuer-benefit-review-persistence.test.mjs` asserts source-matched date persistence for unique and competing schedules.
- `tests/e2e/wallet-benefit-catalog-drafts.spec.mjs` exercises stale snapshot refusal, current-source prefill, and current-only conflict display.
- `evidence/logs/a1-w1-effective-schedule-persistence-unit-v43-2026-12-12.log`: 78/78 issuer parser and worker persistence tests.
- `evidence/logs/a1-w1-effective-schedule-candidates-e2e-v43-2026-12-12.log`: 2/2 tests per Chromium desktop, WebKit desktop, Chromium mobile, WebKit mobile (8/8).
- `evidence/logs/a1-w1-payment-merchant-and-return-date-unit-v43-2026-12-12.log`: exact merchant and date-draft state tests, 9/9.
- `evidence/logs/a1-w1-return-conflict-e2e-v63-2026-12-12.log`: refreshed edited-date conflict, 1/1 in each of four browser profiles.
- `evidence/logs/a1-w1-unit-v63-2026-12-12.log`: full Node 26.13 suite, 636/636, zero skips.
- `evidence/logs/a1-w1-build-v63-2026-12-12.log`, `evidence/logs/a1-w1-typecheck-v63-2026-12-12.log`, `evidence/logs/a1-w1-bundle-v63-2026-12-12.log`, `evidence/logs/a1-w1-release-scope-v63-2026-12-12.log`: optimized build, typecheck, 638/971 bundle, and release map.

## Automation coverage and limits

The 240-product all-in-scope public-source qualification prepared and read back 1,766/1,766 benefit drafts through 240 encrypted database close/reopen cycles. It retained 271 captured source snapshots from 297 allowlisted URL candidates. Only 2,666/37,086 structured benefit-field slots have candidates (7.19%); 46 are stale, 1,313 are unknown with candidate evidence, and 34,420 have no candidate. Of 250 fresh comparable reward-rate candidates, 2 have explicit effective dates and 248 are undated. Four same-source variants remain unresolved; no reward-rule groups are corroborated. All 1,766 personal applicability states remain unknown. Passage precision/recall and elapsed owner time are unmeasured.

The separate Amazon evaluation remains synthetic: 8/12 orders qualify for automatic observation, four are safe exceptions, 174/417 normalized fields are populated but unverified, three owner order confirmations remain, and 15 item keep/return decisions remain. Real mailbox coverage, false-match rate, and household effort remain unknown. Stable production is unchanged. This does not complete R0 household qualification or the preserved 971-ID scope.
