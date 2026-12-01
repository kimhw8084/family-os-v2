# Wallet eligibility and renewal review slice

This slice adds private application-history entry, an issuer-velocity assessment snapshot, and a card-account renewal review. It uses the existing encrypted wallet record repository and its owner binding. No new runtime or provider dependency was added.

## Requirement trace

The implementation and tests provide partial evidence for R006, R036, R047, R063, R168, R418, R442, R444, and R587. They do not qualify those broad requirements in full.

- Eligibility records are owner-entered. A result is known only when the owner supplies a dated HTTPS citation, confirms the rule and full-window history coverage, and all potentially counted applications have valid dates. Otherwise the result is unknown or stale.
- The calculator covers one generic issuer-velocity rule: calendar-month window, maximum count, included application statuses and applicant roles, and inclusive/exclusive window start. It does not implement product-specific issuer approval logic, a verified Chase 5/24 rule, prequalification, or an issuer decision. R047 and R587 coverage is limited to deterministic generic-window cases.
- R063 evidence is a stored source label, source URL, source as-of date, and optional effective dates. The URL is not fetched or verified, no live issuer source adapter exists, and owner confirmation is not independent verification.
- Renewal reviews store owner-entered annual fee, exact renewal date, actual realized value with owner-entered measurement dates and an explicit full-account-year confirmation, a manually reviewed obligations summary, source citations, and an exact integer minor-unit net. A missing/unconfirmed annual period yields an estimate; missing, future-dated, stale, or mismatched-currency evidence remains unknown or visibly qualified. The result never recommends retain, downgrade, close, or contacts an issuer.
- The renewal flow is owner-assisted only; it has no issuer connection or fee-posting alert. It does not cover retention requests/outcomes (R212) or a renewal action plan (R533) in full.

The assessment API snapshots private application references at evaluation time. Every review is a new encrypted `renewal_review` record linked to a card account owned by the signed-in user. The HTTP responses are private/no-store, writes require same-origin JSON requests, and the browser exposes only the owner’s private records.

## Verification

- `npm run typecheck` — pass; log: `typecheck.log`.
- Focused domain, repository, and migration tests — 9 passed; log: `unit.log`.
- `npm run build` — pass; log: `build.log`.
- `node tools/run-e2e.mjs tests/e2e/wallet-eligibility-renewals.spec.ts` — Chromium desktop/mobile and WebKit desktop/mobile, 4 passed; log: `e2e.log`.
- The E2E covers anonymous reads and writes, cross-origin writes, member list/direct-record privacy, rejection of submitted member identity, foreign-card renewal rejection, exact rolling-window boundary behavior, incomplete-coverage unknown behavior, exact `$122.38 - $95.00 = $27.38` arithmetic, and owner UI saves. Layout overflow checks passed at desktop and iPhone viewport sizes.
- `0015` migration upgrade test starts with populated schema 0014 encrypted history, applies the table rebuild, reads the old ciphertext, creates a `renewal_review`, verifies foreign-household denial, checks FK integrity, and verifies append-only/no-delete triggers.

Screenshots for both screens and all four Playwright projects are in `evidence/screens/` with `wallet-eligibility-` and `wallet-renewals-` prefixes. All evidence uses synthetic fixtures.
