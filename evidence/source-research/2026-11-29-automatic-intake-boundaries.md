# Automatic intake boundaries — 2026-11-29

## Amazon customer orders

The official Amazon Selling Partner API onboarding describes SP-API as integration for sellers and vendors, and its Orders API as seller order management. It does not document a consumer customer's own Amazon shopping-order-history feed. This is not evidence that no private API exists; it means this project has not established a supported, owner-authorized consumer feed and must not present SP-API as one. The current consumer path remains selected, permitted source messages plus one-time owner-provided exports/account review, with coverage unknown until reconciled.

Sources:

- [Amazon SP-API onboarding](https://developer-docs.amazon.com/sp-api/docs/onboarding-overview) — identifies seller/vendor workflows and selling partners.
- [Amazon SP-API registration overview](https://developer-docs.amazon.com/sp-api/lang-en_EN/docs/sp-api-registration-overview) — private seller apps require a professional selling account; this is not a household buyer authorization path.

## Gmail boundaries

`gmail.readonly` remains a restricted scope. Google says restricted-scope server storage/transmission requires a security assessment unless an applicable exception applies. The Gmail user-data policy limits Gmail access to approved use cases and includes reporting/monitoring that improves email experience, with package-delivery tracking as an example. Whether this household purchase, return, refund, and credit-card application qualifies for the intended full use remains unresolved and must not be represented as Google-approved. The exact deployment, OAuth audience, verification exception, Google data-use interpretation and any required security assessment are external gates.

Google's current Personal app mode avoids verification and seven-day test-user token expiry, but authorization is limited to the single account that created the project. External Testing supports up to 100 listed test users, but authorizations for restricted scopes expire after seven days. Therefore Personal mode cannot onboard a multi-account family; Testing is not a stable household deployment.

Rechecked Google’s restricted-scope guidance on 2026-12-01. It separately describes a possible personal-use exception for apps used by a few people known personally to the developer. That exception is not evidence that this specific household automation use is allowed, does not itself configure the OAuth audience, and does not establish stable refresh behavior or remove server-side security-assessment obligations where applicable. The Google project, audience, exact exception, permitted-use interpretation, and any assessment path remain unconfigured/unverified; this is an external qualification question, not proof that a public launch review is required for a private household.

Sources:

- [Gmail API scopes](https://developers.google.com/workspace/gmail/api/auth/scopes) — classifies `gmail.readonly` as restricted and describes the security-assessment requirement for server storage/transmission.
- [Google Workspace user-data policy](https://developers.google.com/workspace/workspace-api-user-data-developer-policy) — approved Gmail uses and prohibited cases; explicitly describes package-delivery tracking as an example of email-based monitoring.
- [Manage app audience](https://support.google.com/cloud/answer/15549945?hl=en) — Personal is single-creator-account; Testing authorizations expire after seven days for restricted scopes.
- [Restricted scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification) — documents restricted-scope verification, a limited personal-use exception, and server assessment conditions.

## Engineering consequence

- Keep Gmail optional, read-only, disabled until explicit owner setup, scoped to the owner's approved search and distinct automation consents, with revocation and source coverage unknown.
- Do not broaden mailbox reads or claim full Amazon/card automation from email. Do not treat OAuth testing access as approval, and do not ask household members to authorize an unreviewed production deployment.
- No complete, zero-mandatory-cost Amazon consumer order-history feed or issuer transaction source is established by this research. Preserve permitted owner-assisted exports and statement imports as fallback; continue qualifying source paths instead of fabricating coverage.
- The family cannot yet depend on this application. Current adapter code and synthetic provider tests do not clear the external policy, OAuth, source-coverage, issuer, merchant, deployment, phone, alert, restore, or observation gates.
