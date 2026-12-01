# Gmail to Amazon account mapping

## Scope

This slice adds an account-holder-provided, private display label connecting one Gmail source to one Amazon account context. The label is deliberately not treated as a verified Amazon identity, login, or proof of mailbox/account coverage. The account holder must leave it unset if that Gmail source spans multiple Amazon accounts.

With a current mapping, an automatically retained lifecycle message can be correlated to one exact same-source order reference after the source has passed the existing authorization, content screening, encryption, and clean-scan gates. The result remains `matched_unverified` and opens the exact pending order review. It does not confirm the order, identify a line item, create a deadline, decide keep/return, infer return/drop-off eligibility, reconcile a refund, change Wallet/bonus/closure state, or submit an external action. Without a mapping, the observation stays unmatched. Revocation and relevant consent/connector/source changes detach the match.

## Implementation

- `packages/platform/db/migrations/0024_gmail_amazon_account_mappings.sql` stores an append-only source-owner-private mapping. Database guards require an enabled connected Gmail source, current source and disclosure consent, and the active lifecycle-retention choice. Relevant revocations detach mappings and correlations.
- `packages/platform/connectors/gmail-oauth.mjs` exposes account-holder-only set/revoke operations with bounded, non-sensitive label validation. Each household owner/member can authorize and inspect only their own source; status exposes only that account holder's label, never the mailbox address or a retailer credential.
- `packages/modules/purchases/repository.mjs` requires the active mapping before exact-reference event correlation. Decryption and exact equality are checked after bounded fingerprint lookup.
- `/api/v1/connectors/google-gmail/account-mapping` is same-origin, authenticated, and scoped to the mailbox account holder. The rendered Integrations controls use one concise account-holder-provided/verification description and one multi-account safety note, use 44px controls, and show save/revoke feedback beside the control. Worker and household-wide health remain owner-only and are not requested by member screens.

## Verification

Synthetic local engineering evidence only. No Google account was connected and no Gmail, Amazon, merchant, issuer, or household data was accessed.

- Account-holder authorization regression: 34 focused Gmail OAuth tests pass with 0 skips. The synthetic member connects their own mailbox, sets their own private Amazon label, and is denied access to the household owner's source and vice versa (`evidence/implementation/gmail-oauth/member-owned-sources-unit.log`).
- Browser regression: the current disclosure/member page passes in Chromium and WebKit, desktop and iPhone-sized emulation (8/8 total, 0 skips). Member pages do not request the owner-only system-health route; four current screenshots are in `evidence/screens/gmail-member-private-source-*.png` and the production log is `evidence/implementation/gmail-oauth/member-owned-sources-browser.log`.

- Focused Gmail connector tests: 20 passed, 0 failed, 0 skipped (`unit-tests.log`). They include absent/wrong/revoked mapping, wrong owner, invalid label, exact same-source match, worker replay, detachment, and no canonical purchase/return/refund/ledger side effects.
- Full unit suite at this checkpoint: 299 passed, 0 failed, 0 skipped (`full-unit.log`).
- Targeted Playwright: 3 tests in each of Chromium desktop, WebKit desktop, Chromium mobile emulation, and WebKit mobile emulation; 12 total passed, 0 skipped (`e2e.log`). The flow saves and removes a mapping, checks the status and action remain in the real viewport, follows an exact-reference pending review, and proves revocation detaches it.
- Strict typecheck and production build passed (`typecheck.log`, `build.log`). The production build includes the account-mapping route.
- Eight rendered saved/revoked desktop and mobile captures were independently reviewed; see `independent-review.md`. Fresh viewport-local feedback captures are named `gmail-account-mapping-feedback-*.png` and `gmail-account-mapping-revoked-feedback-*.png` in `evidence/screens/`.
- `e2e-copy-condensation-failure.log` preserves the first run after the shorter feedback copy, where the assertion still expected the previous phrase. The assertion was aligned with the final copy and the four-profile rerun passed.

## Remaining limits

The Gmail OAuth client and restricted-scope approval are not configured. Gmail and Amazon identity are not verified, source coverage is unknown, and live background ingestion is not qualified. One connection per account holder is supported; additional Gmail accounts under one household member and complete Amazon buyer-history ingestion are not. This is a safe engineering handoff boundary, not complete Amazon ingestion or a family-use qualification. The root 971-ID release audit remains blocked.
