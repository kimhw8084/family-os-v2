# Source path review (2026-11-26)

This is a current public-document review, not a live integration or household coverage test. The app has no source credentials or real household data.

## Amazon US

- Amazon's [Data Portability overview](https://developer.amazon.com/docs/amazon-data-portability/overview.html) describes an authorized OAuth/API flow, but its current marketplace-data list names Belgium, France, Germany, Ireland, Italy, the Netherlands, Poland, Spain, and Sweden. It does not list the United States. That API is therefore not a US source path.
- Amazon's [US Privacy Notice](https://digprjsurvey.amazon.com/csad/help/node/GX7NJQ4ZB8MHFRNJ?theme=light) says customers can access purchase history in Your Account and includes complete order history among information available through Amazon Services. It does not document a stable consumer export file or a US order-history API. Do not infer that account visibility means a complete machine-readable export.
- Current supported engineering fallbacks are owner-imported account exports when Amazon makes them available, authorized order/return emails, and manual deep-link/evidence entry. The parser slice supports local `.eml`, CSV, and OFX preview only; no source is connected. Until a complete source inventory is reconciled, order-history coverage remains `UNKNOWN`.

## Gmail

- Google's [Gmail scope list](https://developers.google.com/workspace/gmail/api/auth/scopes) classifies `gmail.readonly` as restricted. A server-side [OAuth flow](https://developers.google.com/workspace/gmail/api/auth/web-server) uses consented OAuth and can issue a refresh token for offline access; refresh tokens are credentials and must be encrypted at rest, revocable, and owner-scoped.
- Google's [OAuth audience guidance](https://support.google.com/cloud/answer/15549945) documents a Personal audience mode for one creator account, and External Testing can be restricted to test users with a seven-day token lifetime for non-basic scopes. The exact mode and eligibility for a family deployment are owner/configuration-specific. Avoid claiming a general multi-member integration is already cleared.
- Google's [restricted-scope verification guidance](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification) states that scope verification/security-assessment requirements depend on exceptions, app type, and whether restricted data is accessed through a third-party server. This must be resolved for the actual owner-controlled deployment before enabling the connector.
- The [Gmail API quota and tier page](https://developers.google.com/workspace/gmail/api/guides/quotas) says the Standard Tier is available at no cost and does not generate Google Cloud charges; the Scaled Tier can incur charges under its published policy. Family OS must remain Standard Tier and never require billing or a paid tier. Recheck this when configuring the real OAuth project.
- The optional adapter must request read-only access and never send, change, delete, or forward messages. `.eml` import/manual upload is the no-OAuth fallback. OAuth is not wired and no tokens are present.

## Qualification rule

Public capability or a successful synthetic parser is not proof of account coverage. Keep source state separate: `NOT_CONNECTED`, `AUTHORIZED`, `SYNCING`, `STALE`, `ERROR`, `PARTIAL`, and `VERIFIED`. Only compare a complete owner export and reconciled message/order IDs to move coverage to `VERIFIED`; record the date range, missing periods, supported fields, freshness, and permission evidence. No credentials, real exports, QR/labels, or account screenshots belong in this repository.
