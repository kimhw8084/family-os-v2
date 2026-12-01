# Connector source qualification check

Checked: 2026-11-27. Primary documentation only. This check used public documentation; no Amazon or Google account, API credential, mailbox, or merchant endpoint was accessed.

## Amazon order data

Amazon's current [Data Portability overview](https://developer.amazon.com/docs/amazon-data-portability/overview.html) says data is transferred after the customer authorizes the application through Login With Amazon, with availability dependent on location and regulation. Its listed marketplace transaction data covers Belgium, France, Germany, Ireland, Italy, the Netherlands, Poland, Spain, and Sweden. It does not list the United States. The app therefore keeps the Amazon US source state disconnected and relies on authorized email/file/manual evidence; no Amazon Data Portability source is represented as US household coverage.

## Gmail order and package messages

Google's current [Gmail scope documentation](https://developers.google.com/workspace/gmail/api/auth/scopes) classifies `gmail.readonly` as restricted. Google says restricted scopes require restricted-scope OAuth verification, and server-side storage or transmission of restricted-scope data requires a security assessment. Google's [Workspace user data policy](https://developers.google.com/workspace/workspace-api-user-data-developer-policy) lists package-delivery tracking as an example of a user-benefiting Gmail-scope use case and requires a specific, transparent use of data. This general policy example does not establish approval for this application.

The app's Gmail connector stays optional, owner-consented, OAuth-unconfigured, and disabled in qualification. The search query narrows requested messages, but it does not narrow the permission scope. For now, the Gmail parser is a synthetic review-hint path; owners can use the free private-file import for unsupported or unconfigured sources. No real mailbox coverage or Google approval is claimed.

## Open qualification work

- Confirm the applicable OAuth verification/security-assessment route before any real Gmail connection is enabled.
- Obtain owner consent, connect a real source, compare the imported inventory and fields with the owner's actual history, and report missing periods and unsupported templates.
- Keep every extracted item, delivery, deadline, return-method, and refund field unknown unless a specific authorized record supplies that field.
- Recheck these official pages at live qualification because provider scopes and policies can change.
