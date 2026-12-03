# R0 core workflow evidence index — 2026-12-03

This index maps synthetic behavior evidence to the finite R0 gates. It is not live household qualification; the source logs remain the records of each run.

- **Household authorization and sharing:** `tests/platform/authz-household.test.mjs`, `tests/e2e/household-admin.spec.ts`, and `evidence/logs/p3-household-admin-e2e.log` (8 browser scenarios passed).
- **Dashboard, wallet, benefits, bonus, and renewals:** `tests/wallet/persistence.test.mjs`, `tests/wallet/benefit-workflow.test.mjs`, `tests/wallet/bonus-workflow.test.mjs`, `tests/wallet/eligibility-renewal-workflow.test.mjs`, plus `evidence/logs/p4-eligibility-integrated-e2e.log` (8), `p15-wallet-bonuses-e2e.log` (2 in each of Chromium/WebKit desktop/mobile), and `p19-benefit-reversal-e2e-all-profiles.log` (1 in each profile).
- **Authorized-email automation and Amazon order review:** `evidence/logs/amazon-gmail-worker-unit-20261202.log` and `evidence/logs/gmail-amazon-e2e-20261202.log` (7 scenarios in each of Chromium/WebKit desktop/mobile). Provider consent and mailbox/order range were synthetic; live coverage is still unknown.
- **Return and refund workflow:** purchase repository, return/trip, and cross-module refund tests; `evidence/logs/p3-purchase-return-e2e.log` (4), `evidence/logs/p10-purchase-deadline-review-e2e.log` (1 in each profile), and `evidence/logs/p20-cx038-e2e-all-profiles.log` (1 in each profile). QR/labels and eligibility fixtures were synthetic, and no retailer action was submitted.
- **Navigation and responsive empty state:** `evidence/implementation/deployment/r0-navigation-e2e.log` (Chromium/WebKit desktop/mobile, 4/4), with inspected rendered captures retained locally but excluded from the public repository.

The R0 status remains `NOT_READY`. No real owner/card/merchant records, OAuth secrets, Plaid Items, phone push subscriptions, or source coverage were used in these tests.
