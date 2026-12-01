# Issuer sync and transaction observations UI

Date: 2026-12-01

## Changes

- Added owner-authenticated routes for Plaid status, Trial disclosure and Hosted Link start, Hosted Link completion, issuer transaction observations, and connector revocation.
- Added a Nova-style divider-led issuer section to Wallet → Transactions. It keeps provider observations separate from confirmed ledger activity and labels every observation unverified with coverage unknown.
- Added a collapsed free-Trial disclosure with two initially unchecked owner attestations, secure-host validation before redirect, explicit ten-Item limit, immediate local polling stop on revocation, and queued provider removal/token erasure feedback.
- Distinguished checking, available, not configured, and unavailable states. A failed status refresh preserves prior observations but labels prior connection details as potentially stale.
- Displayed last attempt and last successful read independently; absence of a successful read is explicit. Stale and blocked source statuses have dedicated labels.
- Added keyboard, mobile target-size, error, owner-authentication, cross-origin, disabled-configuration, unknown-coverage, and ledger-separation assertions.
- Added the reusable source-state and interaction rules to `apps/web/DESIGN-QUALITY.md`.

## Verification

- Plaid adapter suite: 6 passed, 0 failed, 0 skipped.
- Full unit suite: 382 passed, 0 failed, 0 skipped.
- Strict TypeScript check: passed.
- Optimized Next.js production build: passed.
- Wallet Transactions production E2E: 12 passed across Chromium and WebKit desktop and iPhone emulation; zero skipped. Contracts cover anonymous status access (401), missing/cross-origin writes (403), malformed disclosure (400), unconfigured connection (503), source API failure, exact source amount display, separate last-attempt/success states, keyboard-operable consent, 44px phone rows, axe scan, and the separate ledger boundary.
- E2E connected-state observations use explicit synthetic response fixtures. No Plaid network call or real financial-account connection was made.
- Screenshot files are actual production-build renders from the four browser/viewport profiles and were visually inspected. The phone capture exercises the expanded consent state and the imported-observation state. Screenshots are browser emulation, not native phone installation.

Logs:

- `plaid-adapter-focused.log` — focused adapter and exact-money tests.
- `unit-full.log` — full repository unit suite.
- `typecheck.log` — strict TypeScript check.
- `build.log` — optimized production build.
- `e2e-four-profile.log` — development browser matrix.
- `e2e-production-four-profile.log` — production browser matrix.
- `bundle-check.log`, `ledger-validation.log`, `production-dependency-audit.log`, and `diff-check.log` — exact bundle/evidence integrity, zero reported production dependency vulnerabilities, and whitespace checks.
- `release-audit.log` — current exact release remains blocked at 0/971 passes, 207 unverified, 764 not started, and 981 failures.

## Screenshot SHA-256

```text
7e063cfd179857d8c3ca46a0f2fed8861ef22ebfec2d51e86f246cd789d19c81  evidence/screens/wallet-issuer-terms-chromium-desktop.png
d8ee3e6b41a3aa8d25e4a74b8071dd4e2ef578f8e45729a561057967e8b539fe  evidence/screens/wallet-issuer-terms-chromium-mobile.png
a1ca6303796d09e35b92cd9d18d43299e08b53bab79cafcc0d0a17ca3c31fb64  evidence/screens/wallet-issuer-terms-webkit-desktop.png
ca829ed8d583c7775bb003e6a0f706885efdfe7252601b85d10037afb3ac4c97  evidence/screens/wallet-issuer-terms-webkit-mobile.png
f044d8771319122acc655832310862b2bbf59737969386055ea3b52510547812  evidence/screens/wallet-issuer-observations-chromium-desktop.png
7746e3c4f60bbba45badc1e76447439cc04e6b29deb22e7630563e578fa4bcea  evidence/screens/wallet-issuer-observations-chromium-mobile.png
490ca4c7fbbe2ce787f0bd0b532530078c63d6a926e831bacb54e333ddfafcba  evidence/screens/wallet-issuer-observations-webkit-desktop.png
fa8866401ac5e88ea4e6bf7425ec8a5ce0a4444c2087c82419e22bd317edb39f  evidence/screens/wallet-issuer-observations-webkit-mobile.png
```

## Qualification boundary

This is synthetic engineering evidence for the read-only issuer adapter and its rendered states. It does not establish Plaid Trial account status, institution availability, source-account coverage, transaction completeness, refund reconciliation, live household authorization, or eligibility. Issuer observations have no automatic canonical ledger, bonus, card, or financial-action effect. Exact-release verification remains blocked; no requirement status is changed to `PASS_ENGINEERING` by this slice.
