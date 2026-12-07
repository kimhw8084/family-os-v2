

# Exact refund matching and review — 2026-12-06

## Implemented in the isolated candidate

A unique, exact issuer/source-transaction reference can now prefill an expected refund, posted observation, exact amount, currency, and match basis. Suggestion eligibility requires one match per expectation and observation, a posted observation, safe integer amounts with the exact expected-net value, matching currency, clean retained evidence in the private artifact store, and no existing allocation. Ambiguous matches, amount mismatches, pending or reversed records, reused allocations, and absent evidence do not get a one-click suggestion.

The owner still has to open the suggestion, choose clean evidence, check the explicit owner-confirmation control, and submit. The implementation never submits a merchant or issuer action. The review row shows both amounts and abbreviated record references; its compact **Review** control has a full accessible name and a touch target measured at 44 CSS pixels on mobile. The expected-refund panel now keeps its natural height rather than stretching beside the longer report form.

## Synthetic interaction measurement

The E2E fixture has four expected refund cases and three posted observations:

- One expected USD 12.34 matched to USD 12.35: no suggestion.
- Two expected cases with the same source reference matched to one USD 12.34 observation: both remain ambiguous and have no suggestion.
- One unique USD 12.34 exact-source match: five known form fields are prefilled. The owner still performs four explicit actions (open, select evidence, confirm, submit); no elapsed-time measurement was taken.

The real app API and isolated encrypted test database are used. The test verifies that the allocation is persisted only after owner evidence selection and confirmation, with `externalActionsSubmitted=false`. All data and sources are synthetic; no live household source accuracy, ingestion, or savings are claimed.

## Verification

- `tests/e2e/purchase-returns.spec.mjs`: **13 passed per profile, 52 total** on Chromium desktop, WebKit desktop, Chromium mobile, and WebKit mobile; 0 failures / 0 skipped.
- Log: `evidence/logs/a1-refund-exact-match-prefill-e2e-2026-12-06.log`.
- Typecheck, optimized production build, `tests/wallet/issuer-observation-history.test.mjs` (4/4), bundle validation (638 wallet / 971 requirements), release-scope validation (R1=794, R2=142, R3=35), and `git diff --check` pass. Logs use the `a1-refund-exact-reference-prefill-*` prefix.
- Rendered desktop and mobile screenshots were inspected: `evidence/screens/refund-exact-reference-prefill-{chromium,webkit}-{desktop,mobile}.png`. Their SHA-256 values are in `screenshots.sha256`.

## Scope and qualification

This candidate change is on `codex/a1-w1-automation-foundation`, HEAD `5619451`; it is not deployed to the clean production checkout. The production release, Tailscale policy/routes, OAuth credentials, and household data were not changed. R0 gate state remains `OWNER_SETUP_REQUIRED` with controlled use denied.

## High-volume issuer-history audit follow-up

The independent concern that recurring benefit patterns were listed from more history than the save validator rechecked was not reproducible against this candidate. Both benefit listing and issuer-pattern validation when saving a benefit definition call `listIssuerObservationHistory`, which follows keyset cursors in pages up to 1,000 and caps local reads at 25,000; both continue to label provider completeness unknown. The `limit: 1` call in benefit-use creation is keyed by a specific observation reference, not a first-page pattern scan. The four history tests verify pagination, rows beyond the first 100, explicit 25,000-row truncation, and fail-closed cursor behavior. No speculative patch was added.
