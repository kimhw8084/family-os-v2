# Plaid Trial as an optional issuer-transaction source

Date researched: 2026-12-01. Source class: first-party Plaid documentation. No Plaid team, financial account, production Item, API request, OAuth session, cost, or external authorization was created.

## Current source opportunity

Plaid currently documents a free Trial plan for eligible US/Canada developers who sign up on or after 2026-04-15 and do not already have Production or Limited Production access. Trial supports real Production data, Transactions, and at most ten Production Items. API calls to already linked Items are not capped. The ten-Item limit does not reset when an Item is removed; additional Items require upgrading to a paid plan. The current Trial application also requires accepting Plaid's standard MSA. A Trial account can therefore remain an optional $0 path only if the owner is eligible, accepts the provider agreement themselves, verifies the provider account is actually on Trial, and never upgrades. If Trial eligibility or status cannot be verified, Family OS must leave the connector disabled.

The live first-party help pages were rechecked on 2026-12-01: [Trial eligibility and Item limits](https://support.plaid.com/hc/en-us/articles/39994173227159-What-is-the-Plaid-Trial-plan) and [Trial compared with Sandbox and Production](https://support.plaid.com/hc/en-us/articles/16110110883479-How-are-Sandbox-Production-Trial-plan-and-Limited-Production-different). This project did not create an account or accept an agreement.

Plaid's Transactions product accepts credit-card accounts and can return up to 730 days of history. Its scheduled institution refresh is typically one to four times per day, so it is not a real-time issuer ledger. The feed may include added, modified and removed transactions; its transaction records do not prove complete statement history, all cardholder accounts, application history, account closure, card benefits, issuer bonus qualification, return eligibility, or merchant refunds. An institution can be unavailable or provide incomplete fields. Every source remains `unknown` until a member's Item/account inventory and dates are reconciled.

## Safe implementation boundary

- Treat this as an optional free-trial candidate, not a mandatory product dependency or a general claim of free issuer coverage.
- Before any production Item is created, require current account-holder consent and a separately versioned disclosure of provider access, Trial eligibility, the irreversible ten-Item cap, possible institution exclusions, and the no-upgrade/no-cost boundary. Prevent an eleventh Item in the application and never offer a paid-plan upgrade path.
- Do not request or store institution passwords. Use Plaid's hosted Link flow, then `link/token/get` after the private app return, so the private household server needs no public webhook or unversioned Link JavaScript. Store link/access tokens, cursors and provider IDs only in owner-bound encrypted records. `link/token/get` exposes completed session metadata only temporarily, so recovery must be bounded and explicit.
- Consume only `Transactions` and the minimum required account identity fields. Do not request transfers, payment initiation, or other financial write products. Do not classify a negative transaction as an Amazon refund, a positive transaction as final settlement, or a transaction list as complete coverage without source-specific reconciliation.
- Import transaction observations idempotently into a private review path. Keep pending/posted state, amount and currency as returned with exact provenance. Any card-account association, statement reconciliation, purchase/refund classification and bonus effect must follow explicit deterministic evidence rules; no issuer action is submitted.
- No Plaid SDK dependency is needed for a bounded read-only REST adapter; existing Node `fetch` can call the fixed `production.plaid.com` API after the account-holder enables a verified free Trial. If a future feature needs the official Node SDK, requalify and pin its exact version and MIT license. Plaid's web JavaScript SDK is served as the latest unversioned CDN asset, so this decision avoids adding it.

## Open qualification

- A fixed-origin, read-only Plaid Transactions adapter is implemented with encrypted owner-scoped Items, an explicit free-Trial/no-upgrade consent boundary, bounded idempotent sync, and unknown source coverage. Synthetic tests do not establish the owner's Trial eligibility, institution support, connected accounts, usable history, or household completeness.
- No issuer account, Plaid Item, supported-institution list, source period, transaction status, statements or household completeness has been tested.
- The ten-Item ceiling may not cover a high-volume family. Removing an Item does not return a slot, and upgrading would introduce a paid subscription; both are blocked in Family OS.
- Plaid Transactions is an issuer feed only. Amazon buyer history, transaction-to-order matching, card applications, welcome bonuses, benefits, closure obligations, carrier acceptance, merchant return eligibility and refund attribution remain separate sources/rules.

## First-party sources

- [Plaid Trial plan and eligibility](https://support.plaid.com/hc/en-us/articles/16110110883479-How-are-Sandbox-Production-Trial-plan-and-Limited-Production-different) — Trial is real Production data, US/Canada teams created on/after 2026-04-15, ten Items, no-cost Trial, and paid Production required beyond its cap.
- [Plaid Trial limits and OAuth institution examples](https://support.plaid.com/hc/en-us/articles/39994173227159-What-is-the-Plaid-Trial-plan) — institution examples, ten-item limit, unlimited calls to existing Items, and removal does not return a slot.
- [Transactions product](https://plaid.com/docs/transactions/) — credit-account support, history up to 730 days, sync behavior and typical institution update frequency.
- [Hosted Link](https://plaid.com/docs/link/hosted-link/) — hosted bank authorization, completion redirect, `link/token/get` recovery without requiring a frontend SDK or webhook.
- [Link API](https://plaid.com/docs/api/link/) — token creation, Hosted Link URL and session retrieval.
- [Plaid Node SDK](https://github.com/plaid/plaid-node) — official MIT client; not added to this repository.
