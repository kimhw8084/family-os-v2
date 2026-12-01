# ADR: Require a versioned Gmail data-use receipt before OAuth

Date: 2026-11-27  
Status: Accepted for engineering qualification  
Scope: Optional Gmail `gmail.readonly` adapter

## Decision

Show the data-use disclosure on the authenticated integrations screen before offering the Google authorization step. Connect requests must include the current disclosure version. In the same SQLite transaction that creates owner-bound OAuth state, persist an append-only receipt containing only the household, owner, connector, disclosure version, and acceptance timestamp.

The disclosure states that Google grants mailbox-wide read permission, while the app's query limits which messages it requests; describes encrypted extracted previews and private retention after revoke; and exposes that provider policy/security review is still external. No OAuth configuration, credentials, or user acceptance are created automatically.

## Rationale

`gmail.readonly` is broad enough that describing the query as an OAuth permission boundary would mislead the owner. A versioned receipt ties the later authorization attempt to the exact disclosure content without storing the query or mailbox identity in the audit row. Keeping the consent and OAuth state in one transaction prevents a state from existing without recorded disclosure acceptance.

## Consequences and limits

- Updating the disclosure requires a new version constant and a new receipt for future connection attempts.
- Consent rows are owner scoped, append only, and retained as audit evidence.
- Revocation stops future polling but imported previews remain private household records, which the UI states explicitly.
- This engineering gate does not qualify Google's restricted-scope policy, security assessment, OAuth audience, owner mailbox consent, or live source coverage.
- Until the household owner provisions an approved no-cost Google project and each account holder authorizes their own mailbox, manual EML and other file imports remain the fallback and source coverage remains unknown.

## Evidence

- `tests/platform/gmail-oauth.test.mjs`
- `tests/e2e/gmail-disclosure.spec.ts`
- `packages/platform/db/migrations/0014_gmail_disclosure_consents.sql`
- `apps/web/components/gmail-connector.tsx`
