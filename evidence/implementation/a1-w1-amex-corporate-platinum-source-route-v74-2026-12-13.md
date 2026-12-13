# Exact American Express Corporate Platinum route, v74

The catalog's Corporate Platinum URL returns HTTP 301 to American Express's current Corporate Platinum page at `https://www.americanexpress.com/en-us/business/corporate/more-corporate-cards/platinum-card/`, which returns HTTP 200. The worker had rejected the redirected page because its URL no longer carried the old route path. The candidate now canonicalizes this route only for product ID `us-amex-corporate-platinum`; the consumer Platinum product is explicitly rejected by the cross-product test.

The selected public-source run acquired one source, persisted one snapshot and three benefit drafts in an encrypted SQLite store, closed and reopened the store, matched 3/3 catalog benefit outlines, and replayed the source unchanged. Fifteen of 66 structured candidate slots contain candidates. All three personal applicability decisions remain unknown, and no independent passage accuracy review or owner-effort baseline was performed.

Automated checks: 102 issuer-intelligence tests passed, including the exact-product negative case. No financial or merchant actions were submitted. This selected result is not a new all-catalog measurement and does not change stable production or R0 status.

Sanitized aggregate: `evidence/logs/a1-w1-amex-corporate-platinum-source-route-v74-2026-12-13.json`.
