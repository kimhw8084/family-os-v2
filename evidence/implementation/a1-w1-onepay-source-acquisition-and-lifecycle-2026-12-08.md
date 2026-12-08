# OnePay official-source acquisition and persisted benefit extraction

Date: 2026-12-08 (America/Chicago)

Candidate: isolated A1/W1 development branch. Stable production was not changed. No household records, provider credentials, or owner financial accounts were used. The run made only public HTTPS reads and submitted no financial or merchant action.

## Defects reproduced and corrected

The product's official Rewards Terms URL on the apex host returned HTTP 301 to https://www.onepay.com/legal/onepay-rewards-terms. The source worker deliberately rejects cross-host redirects. The candidate now pins the canonical www URL for the exact OnePay CashRewards product and keeps the redirect restriction unchanged.

The official page stores the CashRewards earning section as unmarked prose. The prior generic title matcher did not recognize its opening paragraph, so it missed the four card earning clauses and could sweep in subsequent Deposit Account terms. Parser v14 recognizes the exact card-section opener, stops at the next explicit Deposit Account heading, and includes one separate shared clause only where the issuer text explicitly says it applies to all OnePay Products. The shared clause remains scoped to this product; an unrelated Synchrony card cannot use these sources.

Sentence splitting also treated e.g. as a sentence boundary and truncated exclusion evidence. The sentence helper now protects common legal abbreviations (e.g., i.e., U.S., U.K.) while preserving the rest of the source sentence.

## Source and persisted result

Official sources:

- OnePay Rewards Terms: https://www.onepay.com/legal/onepay-rewards-terms
- OnePay CashRewards product page: https://www.onepay.com/credit-card
- Synchrony OnePay Rewards Terms PDF: https://apply.syf.com/cs/groups/public/documents/et_tcdoc/e079073.pdf

The six-product qualification script fetched and persisted sources using a temporary encrypted SQLite database and synthetic card accounts. The OnePay run at 2026-12-08T06:27:16.675Z acquired three sources successfully, with no fetch failures, and created and persisted all 7/7 catalog benefit drafts. At least one public passage matched 6/7 OnePay benefit outlines across the three sources. A matching passage is a source candidate; it is not proof of a complete benefit inventory.

For the specific CashRewards earning section, a manual source cross-check against the official page found four explicit rate clauses and the parser emitted exactly four:

1. 1.5% cash back on all purchases.
2. 3% at Walmart.
3. 5% at Walmart with Walmart+.
4. 3% at Walmart when the membership email does not match the card email.

The parser also persisted the condition that 5% requires Walmart+ membership at settlement and linked membership, the issuer's Walmart merchant scope and exclusions, and the statement that returns, refunds, and adjustments reduce points. The targeted source fixture verifies the four rates, owner applicability remains unknown, and the following Deposit Account section cannot leak into the card rates or refund conditions. This is a narrow one-product review, not a broad parser precision score.

The source page's edition says “Effective as of August 20, 2026.” The worker captured the page on December 8, 2026; that edition is 110 days old and exceeds the 45-day freshness window. It is preserved as sourceAsOf provenance only. The benefit has no account-specific effective-from/to dates, so the extracted rate and conditions are stored stale/unconfirmed and cannot become current household terms. The seven OnePay personalized applicability decisions remain unknown.

## Representative automation measurements

Across Chase Sapphire Reserve, Amex Platinum, Citi Strata Premier, Capital One Venture X, Synchrony Verizon Visa, and OnePay CashRewards, the run persisted 40/40 synthetic benefit drafts. At least one issuer passage matched 36/40 catalog outlines. Across 18 attempted source fetches, 16 succeeded and two Chase source attempts failed. The 36/40 figure measures passage matches only; precision, complete-source coverage, and current personalized terms were not independently established for the other products. Strict product-specific official URL candidates exist for 226/247 benefits; 21/247 remain without a product-specific candidate.

In this synthetic run, automatic benefit record creation required zero manual record-creation actions and zero qualification-owner interactions. Forty personalized applicability decisions still require account evidence or an owner decision. This measures record creation in a controlled fixture; it does not measure actual household effort or time saved.

The tests additionally retain encrypted persistence/replay and source freshness/conflict checks, the worker's idempotent issuer-credit and offer-purchase projection, and exact issuer-refund-to-bonus-posting behavior. Automated purchase/refund matching remains held when identity, source cleanliness, merchant, amount, or issuer treatment is ambiguous. None of these candidate flows is deployed or qualified with household data.

## Verification

- Complete Node 26.13 suite: 570 passed, 0 failed, 0 skipped (evidence/logs/a1-w1-onepay-full-unit-2026-12-08.log).
- Strict TypeScript: pass (evidence/logs/a1-w1-onepay-typecheck-2026-12-08.log).
- Optimized Next.js build: pass (evidence/logs/a1-w1-onepay-build-2026-12-08.log).
- Bundle verifier: pass; 638 wallet IDs and 971 total requirements remain intact (evidence/logs/a1-w1-onepay-bundle-2026-12-08.log).
- Release scope checker: pass; R1=794, R2=142, R3=35 (evidence/logs/a1-w1-onepay-scope-2026-12-08.log).
- Focused source worker/database run: evidence/logs/a1-w1-six-issuer-source-run-v4-2026-12-08.json.
- UI was unchanged in this slice; stable production and all R0 gate statuses were unchanged. R0 remains unqualified on actual sources, household card/order reconciliation, separate-location recovery, household-device notification, and observed household operation. R1–R3 remain deferred.
