# Amazon US buyer-history automation boundary

Checked: 2026-12-01. This is an official-documentation recheck only. No Amazon account, developer console, OAuth flow, or API was contacted.

## Findings

- Amazon Data Portability allows customer-authorized programmatic transfer of eligible Amazon data, but Amazon's current marketplace transaction list names Belgium, France, Germany, Ireland, Italy, the Netherlands, Poland, Spain, and Sweden. It does not list the United States. The API has US-hosted endpoints; endpoint geography does not establish US buyer-history eligibility.
- Amazon SP-API is documented as a selling-partner API for seller and vendor workflows. Its order and report operations are not an authorized substitute for a household consumer's Amazon.com purchase history.
- Therefore, the app cannot currently promise automatic, complete Amazon US order, return, or refund ingestion from a public buyer API. Authorized mailbox notifications can create private candidate reviews and lifecycle evidence. Coverage must remain unknown, and historic exports or owner review remain explicit gap-handling paths.

The conclusion about US coverage is an inference from Amazon's published marketplace list and the separate stated purpose of SP-API; it is not a claim that Amazon lacks private or future programs.

## Primary sources

- [Amazon Data Portability overview](https://developer.amazon.com/docs/amazon-data-portability/overview), last updated 2026-06-30; marketplace coverage list checked 2026-12-01.
- [SP-API onboarding overview](https://developer-docs.amazon.com/sp-api/docs/onboarding-overview); seller/vendor developer purpose and selling-operations scope checked 2026-12-01.
- [Amazon Data Portability API endpoints](https://developer.amazon.com/docs/amazon-data-portability/portability-uri.html); confirms US regional API endpoints, which do not alter the overview's marketplace eligibility list.
