# Plaid annual-fee candidate review handoff

Date: 2026-12-01. Requirement: `R202` — detect actual fee charges. This slice is **implemented locally, synthetic-only, and not release-qualified**.

## Behavior

- The Plaid read-only transaction adapter emits an unverified `possible_annual_fee` signal only for an active, posted, positive credit-account transaction whose source description explicitly says annual fee. Credits, refunds, reversals, waived/adjusted fees, pending rows, non-credit accounts and non-positive amounts are excluded. Source transactions never mutate the confirmed ledger.
- An owner-private exact-observation lookup lets the transaction row open its candidate in Renewal review. The observed USD amount is prefilled as an estimate. A household card account is never inferred from issuer account name or masked suffix.
- To save a candidate as confirmed, the owner selects a private active card, confirms the exact amount and card match, and submits a source date and label that match the owner-private observation. Server validation rejects changed, removed, pending, mismatched, foreign-owner or non-candidate observations. The renewal workflow accepts the private observation URI only for annual-fee evidence; other renewal evidence keeps its HTTPS-only validation.
- A saved review remains owner-private, separate from the ledger, and does not submit an issuer action or decide whether to retain, downgrade or close an account. Renewal dates, annual value, obligations, source completeness and account mapping remain unknown until separately supported.

Plaid's documented transaction sign convention was checked against the [official Transactions API](https://plaid.com/docs/api/products/transactions/). The adapter uses a fixed Production REST origin and owner-authorized Plaid Link; no institution password is requested or stored.

## Engineering evidence

Synthetic focused unit tests: **15 passed, 0 failed, 0 skipped** (`tests/platform/plaid-transactions.test.mjs`, `tests/wallet/eligibility-renewal-workflow.test.mjs`). These include exact minor-unit values, explicit-description positives and negatives, exact owner-scoped observation retrieval, cross-member denial, invalid references, unverified estimate behavior, private provenance, stale/removed/pending/mismatched fee rejection and annual-fee-only private references.

Rendered journey: **1 test × 4 profiles passed** (Chromium desktop/mobile and WebKit desktop/mobile), 0 failures, 0 skips. The journey verifies the source-row handoff, estimate-only prefill, private source reference, explicit card-match confirmation, exact posted request, keyboard operation, no ledger effect, Axe scan, phone touch size and mobile-navigation overlap. Browser fixtures are synthetic and the mocked API path does not prove live ingestion or household source coverage.

Strict typecheck and optimized production build passed. The visual review found and corrected a three-column form alignment gap, removed the deep-link scroll that hid page context under the fixed mobile header, shortened duplicate explanations, changed the eligibility action to a compact inline link, and hid the internal observation URI behind a same-app source link.

### Artifact SHA-256

| Artifact | SHA-256 |
| --- | --- |
| `evidence/logs/plaid-annual-fee-handoff-unit.log` | `48587a37c10a9cf06cfb7950c566eed7b9c87723e7bfcf1bc0a46c575413f6e7` |
| `evidence/logs/plaid-annual-fee-handoff-typecheck.log` | `eeb39a93ffbf40ba068a5a40bfda5043ba6707935e9c6852ae05eace33f3230d` |
| `evidence/logs/plaid-annual-fee-handoff-build.log` | `21c86d7e28f1005fb028a378439a6a3d04debe20c6b351d97a2903507cd1254f` |
| `evidence/logs/plaid-annual-fee-handoff-e2e.log` | `82bd710b3e8bc03e84df9b9772ddc821228c6ac8644e578439d3c5a22f1c6f9c` |
| `evidence/screens/wallet-issuer-renewal-candidate-chromium-desktop.png` | `52c03dc416e2d788802d25f019b5f61b7bd4f850469ff0566e38143b795c4397` |
| `evidence/screens/wallet-issuer-renewal-candidate-webkit-desktop.png` | `d91e7bb4fa81204cb400269b2b199ded8c22ed0275d84698f67a72a626eba484` |
| `evidence/screens/wallet-issuer-renewal-candidate-chromium-mobile.png` | `b4c931ad06abd38fbb22acb33920b64f13b4b7cc5171c5901f03e53600ba50f0` |
| `evidence/screens/wallet-issuer-renewal-candidate-webkit-mobile.png` | `ccd7b5453917617459a5d474d4529d4e0cf99b7d647c91d5302f292305898ae7` |
| `evidence/screens/wallet-issuer-renewal-prefill-chromium-desktop.png` | `39880a9d023bbb5ebcda5e4a5196468aa1ee7b343e433b21aa07fc88a4ad6433` |
| `evidence/screens/wallet-issuer-renewal-prefill-webkit-desktop.png` | `4231131fe194ffb85fc98d65d0cf6b6858e2334d696baefccb5749b56243f32e` |
| `evidence/screens/wallet-issuer-renewal-prefill-chromium-mobile.png` | `592c4b42a2cada7f76de936bad6a2838670883bbac7d3a886c8054ca13104f84` |
| `evidence/screens/wallet-issuer-renewal-prefill-webkit-mobile.png` | `289dacee69e90877a2c8bd698a35c5ed3a3240ab8172dc1b9000819d2cc07698` |

## Limits and next work

No live Plaid Item, household card, issuer transaction, transaction-to-card match, fee waiver/refund, billing cycle, account renewal date, fee completeness or source coverage has been qualified. The classifier sees only transaction descriptions exposed by the configured source; absence of a signal does not establish that a fee was not charged. No family data was used. Next work remains R1 household card inventory, fully sourced renewal/closure safety, authorized source reconciliation, release gates, private deployment, real devices/notifications, recovery and seven-day observation. Do not infer that family use is ready from these tests.
