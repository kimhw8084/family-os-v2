# ADR: Add an optional Microsoft Graph Inbox reader

Date: 2026-12-01  
Status: Accepted for engineering implementation; owner configuration and live qualification remain open.

## Decision

Add an optional, delegated Microsoft Graph connector for each household account holder's own Microsoft mailbox. It will monitor only the Inbox message-delta collection, fetch MIME only for explicit sender rules selected by that mailbox owner, and pass the raw message through the isolated email parser. Use authorization-code with PKCE and read-only Mail.Read; do not request send, update, delete, application mailbox, contacts, or calendar permissions.

The mailbox-wide OAuth grant does not become narrow because the importer filters senders. The consent screen must say that Inbox message metadata is inspected to apply the owner-selected rules and that matching MIME can include order, refund, or issuer-alert evidence. Raw MIME is transient unless the user has opted into encrypted evidence retention and a clean local malware scan succeeds. Returned previews and purchase reviews remain owner-private, unverified and unknown-coverage. Local disconnect immediately clears tokens and stops polling; the UI must explain that provider consent may also need removal from Microsoft account settings because Graph does not provide a user-token revocation endpoint for this delegated flow.

## Rationale

Microsoft's first-party docs support delegated Mail.Read for personal accounts and the Inbox delta API, while the current metered API list does not list mail read/delta calls. This adds a no-per-call-charge option for households whose supported confirmations or issuer alerts are in Outlook. It does not solve the lack of a complete US Amazon buyer feed or universal issuer API. The existing single-host worker, AES-GCM payload cryptor, import pipeline, isolated MIME parser and SQLite persistence avoid an added SDK or mandatory external service.

## Alternatives and limits

- Do not infer merchant return eligibility, QR/drop-off choices, carrier acceptance or refunds from email templates.
- Do not use IMAP passwords or mailbox app passwords; do not scrape the retailer.
- Inbox delta is not all-mail coverage: Sent, Archive, Junk, Deleted and messages never in Inbox are outside this adapter. Graph delta also has no $search; selected sender rules are applied locally.
- coverage remains unknown; only a later source inventory reconciliation can qualify an explicit period and account scope.
- Microsoft app registration and redirect configuration are owner-supplied. No app registration, mailbox consent, or live data is present in engineering fixtures.

## Evidence and references

- Research and source limits: evidence/source-research/2026-12-01-microsoft-graph-outlook-mail.md.
- Microsoft Graph API client: packages/platform/connectors/microsoft-graph-readonly.mjs (in progress).
- Microsoft Graph OAuth, persistence and worker integration: not yet implemented.
