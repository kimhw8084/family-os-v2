# Amazon Data Portability fit for Family OS

Date researched: 2026-11-30. Source class: official Amazon Developer documentation. No Amazon account, developer console, OAuth, or API was contacted.

## Finding

Amazon documents an official, user-authorized Amazon Data Portability API that can programmatically transfer customer data to an application. Its listed physical-order scopes include product name, order and event dates, marketplace, order ID, currency, quantity, ASIN, condition, and price; a separate physical-order-return scope includes return and refund records. The API is asynchronous: each user-approved scope starts a query, Amazon sends a notification to an HTTPS endpoint, and the app retrieves records by query ID.

The current official overview lists marketplace transactions for Belgium, France, Germany, Ireland, Italy, the Netherlands, Poland, Spain, and Sweden. It says data availability varies with the customer's registered location and applicable regulation. The United States is not among these listed marketplaces, so this is not a live US household order-history path. The official setup instructions require an Amazon developer account, an identity/security assessment flow, an LWA profile, and Amazon allowlisting before production API use. The reviewed public documents do not establish that reviews, security assessments, or operation carry zero cost; cost is therefore **unknown**, not recorded as free.

## Product decision

Keep US-family ingestion on authorized Gmail plus owner-controlled backfill until a permitted, complete US buyer source is established. Treat Amazon Data Portability as a promising optional adapter for eligible regions if the owner, app and data scopes are accepted and its review/operating costs are confirmed to meet the no-mandatory-paid-dependency constraint. Never use Seller Partner API as a buyer-history substitute. Do not claim source completeness from API authorization or query completion alone; reconcile account, date span and scope after import.

## Sources

- [Amazon Data Portability overview](https://developer.amazon.com/docs/amazon-data-portability/overview) — authorized third-party transfer after customer authorization; marketplace coverage list and regional qualification.
- [Available Amazon Data Portability scopes](https://developer.amazon.com/docs/amazon-data-portability/available-scopes-category-2.html) — physical order and return fields.
- [Identity and security assessment](https://developer.amazon.com/docs/amazon-data-portability/identity-and-security.html) — application setup review flow.
- [Get allowlisted](https://developer.amazon.com/docs/amazon-data-portability/portability-allowlist.html) — HTTPS notification endpoint, LWA client/profile and allowlisting.
- [Create data query](https://developer.amazon.com/docs/amazon-data-portability/call-create.html), [wait for notification](https://developer.amazon.com/docs/amazon-data-portability/wait-notification.html), and [list query records](https://developer.amazon.com/docs/amazon-data-portability/call-list.html) — asynchronous API lifecycle.
