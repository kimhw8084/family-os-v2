# Issuer benefit source structure and persisted lifecycle — 2026-12-07

## Scope and boundary

This is an isolated A1/W1 candidate update on `codex/a1-w1-automation-foundation`. Stable production and its household database were not changed. Public issuer pages were read anonymously. The persisted test records used synthetic cards and offers, then closed their temporary database. No household financial source, card, transaction, merchant account, or real benefit contract was used.

## Demonstrated source defects fixed

- Citi's official Strata Premier page put the benefit name and terms on one inline paragraph. The extractor had discarded that body. The source is now an explicit product-scoped issuer URL; the benefit alias and inline-body parser retain the passage.
- A booking minimum such as `$500 or more` could be mistaken for a benefit amount. Purchase and booking thresholds are now excluded from benefit allowance schedule candidates.
- Compound pages can state several different benefit components, periods, or value types. They are preserved as separate amount-schedule candidates. A scalar amount, cadence, or kind is marked unknown when the source does not support one unambiguous value; same-scope competing values remain disputed. “Each year” stays `annual_unspecified`; calendar-year and anniversary periods are not inferred from it.
- “Credit” language no longer defaults to a statement credit. Property or merchant credits remain a distinct candidate kind; account applicability and unsupported schedule types remain unresolved.

## Measured source acquisition

An anonymous, read-only spot check of three official product pages returned HTTP 200:

| Product page | Catalog benefit headings matched | Structured source observation | Limit |
|---|---:|---|---|
| American Express Platinum | 6/6 | Separate hotel-credit candidates plus `$120` Uber One statement-credit candidate with calendar-year cadence | No explicit edition/effective date; not current usable account terms |
| Citi Strata Premier | 1/2 | `$100 off` retained as an unconfirmed service-discount candidate with unspecified annual anchor; booking minimum excluded from allowance | No explicit edition/effective date; second outline unmatched |
| Capital One Venture X | 2/5 | No monetary schedule extracted from this page | Three outlines unmatched |

The **9/13 heading matches are coverage observations, not precision**: no independent adjudicator verified every matched passage. The Amex improvement recognizes the page's semantic “Up to $120 Uber One Credit” heading and joins it to its immediately following statement-credit clause without treating footnote markers as headings. A separate parser correction no longer mistakes “rides or orders” for an alternative between monetary values. Catalog URLs on **234/247** benefit-outline products remain candidates only; that count is not a fetch-success or usable-term rate. The three pages do not establish the issuer's complete benefit catalog, an edition date, a household card, personal eligibility, enrollment, or a usable current contract. Undated terms are retained as candidates and withheld from current-looking account facts.

## Persisted and cross-module behavior

- Three synthetic issuer-specific passages (Amex, Citi, Capital One) produced four expected schedule components; the worker persisted all **4/4** exactly to three encrypted private Wallet projections tied to content-hashed source snapshots. All three account-applicability fields remain `unknown`; source candidates remain `observed_unconfirmed`.
- Existing persisted reconciliation tests were rerun across six modules: **54/54 passed**. Exact authorized posted credits can create capped benefit-use records; ineligible, ambiguous, unauthorized, pending, replayed, and over-cap observations do not create extra use records. Posted offer-window purchases persist as bonus activity with eligibility unknown. An exact issuer refund may link to its unique purchase and produce an unknown-treatment bonus adjustment; replay produces no duplicate.
- The financial checks use integer minor units and the independent `calculateBenefitBalance` and `bonusProgress` domain calculators. The focused reconciler fixture creates two benefit-use records and one bonus activity from seven issuer observations, with two ambiguous credits held. The exact refund fixture processes a purchase/refund pair and verifies its exact relationship.
- Source snapshot replay, same-effective-period conflict, nonoverlapping revisions, stale edition, unchanged copy, and freshness-only reprojection remain covered by issuer-worker tests. A source refresh does not make an undated or stale edition current.
- The parser is now `issuer-benefit-intelligence@7`. The unchanged-content worker replay regression starts from a v6 snapshot, reprocesses the same bytes under the new parser version, updates one private projection once, and records no duplicate source revision.

## Owner effort and honest limits

In the synthetic card-save flow, saving one matched catalog card creates all **9/9** benefit review drafts automatically, so the owner does not separately create each benefit record. The owner still confirms the card identity, actual account-specific terms, applicability, and enrollment when those cannot be proven from public sources. The exact-terms review remains an owner decision. No household interaction count or elapsed-time saving has been measured. No real bank/card transactions were available to measure benefit utilization accuracy, bonus progress, refund accuracy, exception frequency, or household source coverage.

## Verification

- Full Node 26.13 suite after parser v7: **553 passed, 0 failed, 0 skipped** — `evidence/logs/a1-w1-issuer-benefit-v7-full-unit-2026-12-07.log`.
- Issuer, transaction, bonus, history, and purchase-wallet-effect focused suites: **54 passed, 0 failed, 0 skipped** — `evidence/logs/a1-w1-issuer-lifecycle-qualification-2026-12-07.log`.
- TypeScript check and optimized Next.js production build after parser v7: passed — `evidence/logs/a1-w1-issuer-benefit-v7-typecheck-2026-12-07.log` and `evidence/logs/a1-w1-issuer-benefit-v7-build-2026-12-07.log`.
- Benefit review and return-date conflict E2Es: **4/4 each** across Chromium/WebKit desktop/mobile — `evidence/logs/a1-w1-issuer-benefit-v7-e2e-2026-12-07.log` and `evidence/logs/a1-w1-return-draft-conflict-v7-e2e-2026-12-07.log`.
- Independent payment-matcher and return-draft conflict unit regressions: **9/9 passed**. The payment matcher rejects absent or different merchant identity in the function itself; a refreshed pair of conflicting dates clears candidate evidence, preserves a separate owner-edited return ID, and resets review. Log: `evidence/logs/a1-w1-independent-risk-regressions-v7-2026-12-07.log`.
- `tools/check_bundle.py`, `tools/generate-release-scope.py --check`, and `git diff --check` pass. The immutable 638 wallet IDs and 971 total requirement mappings remain unchanged.

This is engineering/source qualification only. R0 remains open, this candidate is undeployed, real issuer/mailbox/card/order coverage and owner effort remain unknown, and R1–R3 remain deferred.
