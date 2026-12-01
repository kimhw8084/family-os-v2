# Microsoft Graph Outlook mail for authorized household evidence

Date researched: 2026-12-01. Source class: first-party Microsoft documentation. No Microsoft account, app registration, OAuth consent, API request, or charge was created.

## Finding

Microsoft Graph supports delegated read access to the signed-in user's personal Microsoft account as well as work/school accounts. `Mail.Read` is the least body-capable delegated permission for the proposed workflow; it is available for personal Microsoft accounts and does not require admin consent. It grants read access to the signed-in user's mailbox, so the OAuth permission is broad even if the importer limits its own fetches. A Microsoft identity app can support personal-only or organization-plus-personal account types.

The Graph Inbox message delta endpoint can perform an initial sync and track message changes with opaque `nextLink` and `deltaLink` cursors. It has no `$search` support. The worker therefore must inspect basic message metadata for the selected folder and fetch raw MIME only for configured sender candidates. Defaulting to Inbox still means metadata scanning across that folder; the UI must disclose this clearly. The adapter cannot claim complete mailbox, sent/deleted-folder, retailer-account, card-account, transaction, return-eligibility, or refund coverage. Its coverage remains `unknown` until source-specific inventory and period reconciliation can prove a bounded scope.

The Microsoft Graph metered API list currently contains the SharePoint/OneDrive for Business sensitivity-label API, not mail list/delta or message MIME retrieval. Microsoft describes standard Graph content operations as included with the user's service license and without an additional API charge inside usage thresholds. This supports a no-additional-Graph-call-cost decision, but does not establish the price of an optional Microsoft 365 mailbox subscription, a hosting provider, or any future billing-policy change. No new third-party SDK is required; the existing Node HTTPS/fetch, AES-GCM credential envelope, isolated MIME parser, importer, and private worker foundations are sufficient.

## Engineering decision

Build an optional first-party Graph Inbox adapter using delegated `Mail.Read` and the Microsoft authorization-code flow with PKCE. Keep access and refresh tokens, profile identity, and all Graph cursors in the existing application payload encryption envelope. Do not request send, write, calendar, contacts, or application mailbox permissions. Limit polling to the Inbox delta collection; bound pages, bytes, request time, concurrency, and retries. Check the selected message's sender against explicit account-holder-approved sender rules before retrieving MIME. Persist only private provenance and encrypted normalized previews/artifacts; retain `coverage: unknown` and unverified business facts. Local authorization/revocation must stop polling immediately.

This is a candidate for additional mailbox-event coverage, not a replacement for Amazon order history or issuer/card feeds. It is not live until the owner supplies a valid client ID/secret/redirect URI, the affected member authorizes their own account, and the worker is observed operating safely.

## Limits and open qualification

- Inbox-only delta omits messages that were never in Inbox; selected-folder events and Graph delta's read/unread updates can cause repeated metadata observations.
- A source query cannot narrow the OAuth grant or the provider's delta collection; filtering is an application-side optimization, not a permission boundary.
- Graph throttling and service limits still apply; 429 responses must respect `Retry-After` and coverage remains stale/unknown while throttled.
- The read-only provider is implemented and synthetic unit/browser tested in this checkout; no app registration, OAuth client, authorized mailbox, source inventory, or live mailbox exists. Engineering tests do not qualify live coverage.
- Microsoft's API pricing and permission references are current as of the research date and must be reviewed before production qualification.

## First-party sources

- [List messages](https://learn.microsoft.com/en-us/graph/api/user-list-messages?view=graph-rest-1.0) — delegated permissions, personal account support, and paging.
- [Get message and retrieve MIME with `$value`](https://learn.microsoft.com/en-us/graph/api/message-get?view=graph-rest-1.0) — message MIME retrieval.
- [Message delta](https://learn.microsoft.com/en-us/graph/api/message-delta?view=graph-rest-1.0) — incremental Inbox/folder sync, opaque cursor links, no `$search`, and supported query options.
- [Microsoft Graph permissions reference](https://learn.microsoft.com/en-us/graph/permissions-reference) — delegated `Mail.Read` scope and personal Microsoft account availability.
- [Supported Microsoft identity account types](https://learn.microsoft.com/en-us/entra/identity-platform/v2-supported-account-types) — personal accounts and multi-tenant identity options.
- [Metered Graph API list](https://learn.microsoft.com/en-us/graph/metered-api-list) and [standard API cost model](https://learn.microsoft.com/en-us/graph/metered-api-overview) — current metered list and standard-operation license boundary.
