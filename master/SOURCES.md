# Source qualification register (starting evidence, checked 2026-11-26)
These are candidate routes, not live-tested integrations. Reverify at implementation and retain source snapshots, terms, license and costs. Use official current terms first, then authenticated account evidence; public terms never prove account-specific facts. All required data paths must be free and authorized at needed cadence; optional paid alternatives disabled by default. No paid trial dependency.

| Source | Use and limit | Required fallback |
|---|---|---|
| https://digprjsurvey.amazon.com/csad/help/node/GKM69DUUYKQWKWX7 | Amazon US return rules vary by item and seller; generic terms not item-specific deadline | item detail/owner evidence |
| https://digprjsurvey.amazon.com/csad/help/node/G6E3B2E8QPHQ88KF | return methods and QR authorization; advance refund can be charged back if not returned | authenticated deep link, owner-selected QR/label import |
| https://digprjsurvey.amazon.com/csad/help/node/GKQNFKFK5CF3C54B | refund method and processing windows differ | bank/merchant reconciliation and follow-up |
| https://developer.amazon.com/docs/amazon-data-portability/overview.html | currently listed marketplace transactions in nine European countries, not US; do not rely on this as US consumer API | Amazon account export, authorized emails, manual capture |
| https://amazon-orders.readthedocs.io/ | unofficial OSS candidate only; inspect license, ToS, security, auth; do not depend on scraping or password storage | imports and email |
| https://support.google.com/cloud/answer/15549945 | Google Personal OAuth mode limited to creator account; evaluate separate per-owner OAuth project or compliant multi-user configuration | selective forwarding/EML |
| https://support.google.com/cloud/answer/15544987 | personal mode may avoid verification and 7-day test token limits; verify actual scopes/account | owner-controlled config |
| https://developers.google.com/identity/protocols/oauth2 | external Testing refresh tokens commonly expire after 7 days for Gmail scope | document stable authorized setup, alert expiry |
| https://developers.google.com/workspace/gmail/api/auth/web-server | authorized read access, least privilege; no unrestricted mailbox sharing | upload/forwarding |
| https://ui.shadcn.com/docs/changelog/2025-12-shadcn-create | Nova compact layout reference | local design tokens |

Wallet sources and OSS register: modules/wallet/spec/SOURCES.md. Evaluate existing crdits, use-your-benefits, opencard-db, and bonus feed; exact commit, license for code/data/artwork, security, actual functionality tests. Evaluate family shells (Yuvomi, Familienhub) only if reuse clearly beats a modular shell; avoid heavyweight infrastructure. Plaid trial is conditional, not guaranteed free ongoing production: inspect pricing/Item limit and permitted use; statement CSV/OFX/PDF imports always supported. Do not treat ChatGPT's connected accounts as external app API. For carrier/map data, use official free authorized feeds if available, otherwise receipts, manual route inputs and deep links. No anti-bot/CAPTCHA/MFA bypass, session harvesting or undocumented endpoints as sole path. Bank/merchant credentials remain with providers. No new paid account without owner approval; no cost incurred by goal.

## Connector contract
Capabilities (orders/history/items/delivery/deadlines/return_methods/artifacts/merchant_refund/financial_postings), source_owner, authorization kind, fields supported, coverage window, freshness SLA and rate limit, effective cost, permitted-use evidence, cursor, failure codes, fixture tests and live status. Implement one working email/import pipeline and every supported fallback; new source adapters must pass schema and security contract. For each family source compare actual owner inventory vs ingested IDs and fields, list missing periods and records; only then mark VERIFIED. No screenshots/exports containing actual credentials in repo.
