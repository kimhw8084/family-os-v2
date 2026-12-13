# A1/W1 Bank of America Premium Rewards source and insurance-cap qualification v69

Date: 2026-12-13 (America/Chicago)
Scope: isolated `codex/a1-w1-automation-foundation` candidate; stable production unchanged.

## Source and parser change

The official [Premium Rewards product page](https://www.bankofamerica.com/credit-cards/products/premium-rewards-credit-card/) links to the separate [Premium Rewards benefits page](https://www.bankofamerica.com/credit-cards/premium-benefits/), whose title identifies the exact card. The product-scoped source candidate and heading aliases associate its named trip, purchase, and return protections with the catalog's aggregate outlines. The separate Premium Rewards Elite product is explicitly rejected by the source-scope regression.

The source-shaped parser test also reproduced a monetary-classification defect. Per-ticket trip insurance, nonrefundable-fare protection, purchase claims, and return-protection caps were eligible to appear as reimbursement schedules. For insurance-category benefits, these source scopes now remain `coverageLimits`; the purchase-protection `amountSchedule` stays unknown. The regression checks $500 per ticket, $2,500 in covered fares, $10,000 per purchase claim, $250 per eligible item, and $1,000 annual return-protection coverage without converting them into spendable credit. Effective dates and personalized applicability remain unknown.

A second source-shaped test verifies that the product's $100 airline incidental credit and $100 airport-security credit retain distinct annual-unspecified and every-four-years cadences. Neither receives the combined $200 headline, an inferred effective date, or household applicability. The test also covers the hotel-collection and concierge outlines.

## Actual worker acquisition result

The existing worker fetched both the product page and linked benefit page and persisted **2/2** source snapshots in the synthetic SQLCipher-backed qualification database. It created or reused **7/7** encrypted benefit drafts, then projected the source snapshots. The bodies returned to the worker contained no extractable benefit passages, so actual acquired-source coverage is **0/7** outlines and there are **0** source-derived benefit terms. The page's publicly rendered content is visible through an external search/rendering source, but the Mac worker's raw HTTP body did not include it. This candidate therefore gains no live benefit population from the new route. See the capture metadata, hashes, source states, and persisted projection counts in `evidence/logs/a1-w1-bofa-premium-rewards-source-live-v69-2026-12-13.json`.

All seven applicability states remain unknown. Zero manual record-creation actions only reflects synthetic seeded-card qualification; it is not a household effort measurement. No elapsed time, false-match rate, personalized coverage, or real account benefit was measured.

## Verification

- Focused exact-product parser regressions: 2/2 passed.
- Issuer benefit intelligence parser/worker suite: 98/98 passed; zero skipped.
- Full Node unit and integration suite: 664/664 passed; zero skipped.
- `tools/check_bundle.py`: passed, retaining 638 wallet requirement IDs and 971 total IDs.
- Release-scope map: 971 mappings verified (R1 794, R2 142, R3 35).
- Existing payment-merchant and return-date conflict regressions pass in the full suite: the exact payment matcher checks normalized merchant identity, and newly conflicting return-date evidence clears stale candidate values/evidence.

This work does not qualify R0 household use or close a production gate. The remaining source blocker is acquiring the official rendered benefit content through the local worker or receiving cardholder-specific evidence with owner authorization. Keep unknown terms out of automatic benefit, spending, and churning calculations until their source scope and effective period are established.
