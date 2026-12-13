# BofA Premium Rewards benefit-page acquisition limit

Date: 2026-12-13 (America/Chicago)

The Premium Rewards benefit page is linked from the [official Premium Rewards product page](https://www.bankofamerica.com/credit-cards/products/premium-rewards-credit-card/). A direct unauthenticated Node fetch using the same method, redirect policy, credentials setting, cache policy, timeout, and `Accept` header as the source worker returned HTTP 200 and `text/html` (170,476 bytes). The worker's HTML normalizer returned 10,408 characters, including the product name, but no detailed trip-delay clause or benefit terms. This is a product-page shell for the current extractor, not evidence of benefit-term coverage.

The v73 Premium Rewards run's 2/7 matched benefit outlines come from the separate exact-product disclosure PDF. No match or field candidate is added from the benefit-page shell. Its current terms are not exposed to this unauthenticated source path; no browser impersonation, authentication bypass, or alternate service is used to acquire them. An issuer-supported static source or the cardholder's actual benefit guide would be needed to qualify the remaining protection details.

This narrows the source-completeness blocker without changing the product allowlist or inferring that Visa Signature coverage applies to this account. Personalized eligibility, benefit effective dates, and actual household applicability remain unknown. Stable production and R0 status are unchanged.
