# Wallet domain package

Pure deterministic wallet-domain functions for Family OS. This package has no issuer, bank, payment, transfer, or account-mutation connector. Every rule requires dated source evidence and complete coverage before the engine labels a result confirmed or eligible.

## Current domain areas

- Exact integer minor-unit money and stable largest-remainder allocation.
- Namespaced account identity, separate physical cards, masked last-four validation, and account-party roles.
- Effective product terms with explicit unknown, stale, estimated, and disputed states.
- Issuer velocity rules with explicit status/party applicability, exact rolling-month boundaries, and complete-history checks.
- Welcome-bonus progress that separates posted, pending, unresolved, and owner-planned refund effects.
- Benefit allowance windows for monthly, quarterly, semiannual, calendar-year, and account-anniversary cadence; account-shared and member-specific scope; posted, pending, unknown and reversal events.
- Exact reward unit separation and cents-per-point arithmetic.
- Closure readiness checks that never close or contact an account.
- An append-only ledger projection separating realized gain, cash flow, refunds of principal, noncash value, inventory estimates, and avoided-loss estimates.

Run the package tests from the repository root with:

```bash
node --experimental-strip-types --test tests/wallet/*.test.mjs
```

This package is a domain engine, not yet a persisted route/module. Root app integration, persistence, authorization, imports, wallet screens, alerts, catalog coverage and the unimplemented wallet requirements remain open. Fixture provenance in tests is synthetic and does not establish live issuer facts.

