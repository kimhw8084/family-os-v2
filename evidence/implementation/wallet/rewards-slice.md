# Wallet rewards persisted slice

## Implemented contract

The explicit `/wallet/rewards` screen uses the existing encrypted wallet-record repository and record types from migration `0003_wallet_records.sql`: `reward_account`, `reward_balance`, `reward_event`, and `reward_transfer`. No migration was added; this branch's agreed next migration slot (`0017`) remains unused. The record repository re-resolves the authenticated member on reads and writes, encrypts value payloads, applies private ownership defaults, rejects credential/payment secrets, and accepts a stable `clientActionId` for replay-safe create requests.

The route exposes four owner-private record lists and writes with same-origin enforcement, a bounded JSON body, no-store response headers, keyset pagination, and clean-private-artifact checks. Membership identifiers are entered in a masked field and shown only in masked form after save. Source coverage is always `unknown` and live sync is `not_connected`; owner-entered synthetic records never claim provider coverage. A referenced source must exist as a clean, retained, owner-private artifact. Exact unit decimals and USD minor units are parsed with `BigInt`; stale, estimated, unknown, and disputed records cannot be reported as confirmed realized cents per point. Transfers stay `prepared` and never update either balance or submit an external action.

## Requirement traceability in this slice

| ID | Slice result |
| --- | --- |
| R240 | Implemented owner-entered bank, airline, hotel, merchant, and other program categories. |
| R241 | Implemented distinct points, miles, USD cashback, and certificate units with explicit scale rules. |
| R243 | Partial: snapshots retain exact available and pending amounts; redemptions are separate; certificates may retain an evidence-dated expiry. Earned/expired lifecycle attribution and full transaction history remain outside this slice. |
| R246 | Implemented member ownership, masked membership IDs, private evidence references, and storage-boundary rejection of card-like numeric identifiers. |
| R255 | Partial: a transfer is inventory-only and cannot double count; the slice does not post, reverse, or reconcile completed transfers. |
| R261 | Implemented realized cents per point from cash avoided less incremental fees, using the wallet integer oracle and an independently computed test oracle. |
| R262 | Partial: confirmed redemptions are distinguished from stale/estimated/unknown inputs; unredeemed estimate scenarios and their separate valuation policies remain out of scope. |
| R242, R244–R254, R256–R260, R263+ | Not implemented in this slice. No authorized provider sync, transactions, bonus/spend attribution, household pooling, transfer catalog/limits/bonuses, devaluation monitoring, missing-point claims, original cost, promotional restrictions, multi-scenario valuation, cash comparison planner, preference planner, or opportunity-cost model is claimed. |

This slice is not complete wallet qualification or live-household qualification. No source accounts, real balances, devices, external integrations, or current issuer facts were used. All browser records and evidence are synthetic fixtures.

The existing encrypted repository rejects long numeric identifiers and payment-card candidates at its storage boundary. As a result, some numeric-only loyalty membership IDs may be rejected along with account-like identifiers; this slice keeps that guard intact and does not reclassify ambiguous numbers as safe.

## Verification evidence

- `rewards-unit.log`: six ID-named domain/oracle tests passed; zero skipped.
- `rewards-e2e.log`: four Playwright projects passed (`chromium-desktop`, `webkit-desktop`, `chromium-mobile`, `webkit-mobile`); each exercises the persisted UI, exact redemption valuation, masked IDs, idempotent replay, anonymous and cross-origin rejection, owner boundary, foreign program rejection, and source-reference rejection.
- `rewards-typecheck.log`: `npm run typecheck` passed.
- `rewards-build.log`: production `npm run build` passed and includes the dynamic `/api/v1/wallet/rewards` route and rendered `/wallet/rewards` route.
- `../../screens/wallet-rewards-chromium-desktop.png`, `../../screens/wallet-rewards-webkit-desktop.png`, `../../screens/wallet-rewards-chromium-mobile.png`, and `../../screens/wallet-rewards-webkit-mobile.png`: viewport screenshots from synthetic browser runs.

No paid package, external service, additional package dependency, credential, account login, or merchant/issuer action was used.
