# A1/W1 issuer benefit intelligence v22

Status: isolated candidate engineering evidence only. Stable production, the nine R0 gates, and the 971 requirement ledger are unchanged. No household data or financial/merchant action was used.

## Demonstrated defects fixed

- An actual USAA Visa Signature benefits PDF had TOC leaders with dotted page numbers. Unmatched sections such as Cellular Telephone Protection and Purchase Security could run into the preceding catalog benefit. PDF heading normalization now strips TOC leaders/page numbers and uses product-scoped boundaries. A regression confirms those dollar amounts and clauses cannot leak into Extended Warranty.
- The same USAA PDF distinguishes its November 2025 guide edition from program coverage effective March 23, 2023. The parser previously risked conflating those dates. v22 stores the issue month with month precision and the separate program-effective date with its own quote. The issue month is stale under the 45-day policy at the December 2026 capture; no day is invented, no benefit effective date is inferred, and personal applicability remains unknown.
- A source quote with a long numeric sequence is intentionally redacted by the privacy guard. The worker dropped the amount projection because it required every evidence item to contain a quote. The worker now preserves only the exact safe redaction reason and immutable snapshot attribution. The large-identifier guard remains active; amount applicability/effectiveness is not inferred.

## Acquisition and encrypted persistence

The representative public-source run used 17 synthetic held-card records, one temporary encrypted SQLCipher database per product, and close/reopen/readback before counting persisted records. Successful source bytes have SHA-256 identifiers. No credentials were used and no external financial or merchant action was submitted.

- Automatically prepared drafts: **87/87**; encrypted persisted records after reopen: **87/87**; source projections read back: **87/87**; missing source projections: **0**.
- Catalog benefit outlines with at least one public passage match: **48/87**. This is passage coverage only, not independently adjudicated precision or recall.
- Public source acquisitions: **33 succeeded; 2 failed**. The failures are `issuer_source_http_status` for `https://www.chase.com/personal/credit-cards/sapphire/reserve` and `issuer_source_redirect_blocked` for `https://www.chase.com/sapphirereserve/rewardsagreement`. Other successful Chase sources do not erase those coverage gaps.
- All **87/87** personalized applicability decisions remain unknown. Several captured source editions are stale; undated sources remain edition-freshness unknown. Retrieval time is not an effective date.
- The local source-candidate inventory covers **237/247** benefit-bearing products with **293** allowlisted URL candidates; **10 products have no candidate**: `us-barclays-arrival`, `us-barclays-arrival-plus`, `us-barclays-cashforward`, `us-barclays-diamond-resorts-international`, `us-barclays-uber-visa`, `us-chase-fairmont`, `us-chase-ritz-carlton-rewards`, `us-comenity-nfl-extra-points`, `us-icbc-us-premier-visa-signature`, and `us-wells-fargo-bilt`. This inventory measures URL candidates only, not reachability, acquisition, term completeness, or applicability. The fetch sample still exercises only 17 products.
- Across 1,566 benefit-field slots (87 benefits × 18 structured fields), **156 slots (9.96%)** contain one or more candidates: 272 candidate values across 77 observed/disputed slots, 65 stale slots, and 14 unknown slots with candidates. **1,410 slots** remain unknown with no candidate. Candidate-value count and field-slot coverage are separate measures.
- The run used pre-created synthetic card records. Zero manual benefit-record creation and zero qualification-owner interactions do not measure card discovery, authorization, personalized decisions, family effort, or time saved. Elapsed-time savings were not measured.

Only 17 products were exercised in this representative run. The remaining catalog source coverage is not established by this result. The pinned 428-product community catalog remains a discovery source, not issuer authority or proof of applicable household terms.

## Verification

- Full Node 26.13 suite, including source parser, encrypted persistence, replay, and privacy regressions: **589/589 pass; 0 skipped** — `evidence/logs/a1-w1-full-unit-v22-final-2026-12-11.log`.
- Strict TypeScript: `evidence/logs/a1-w1-typecheck-v22-final-2026-12-11.log`.
- Optimized Next build: `evidence/logs/a1-w1-build-v22-final-2026-12-11.log`.
- Frozen bundle and release scope: `evidence/logs/a1-w1-bundle-v22-final-2026-12-11.log` and `evidence/logs/a1-w1-scope-v22-final-2026-12-11.log` (638 wallet IDs; 971 total IDs; R1=794, R2=142, R3=35).
- Whitespace/diff validation: `evidence/logs/a1-w1-diffcheck-v22-final-2026-12-11.log`.
- Rendered wallet date/evidence UI interactions: 12/12 Chromium/WebKit desktop/mobile executions in `evidence/logs/a1-w1-wallet-benefit-date-metadata-e2e-v22-2026-12-11.log`; reviewed captures are under `evidence/screens/wallet-benefit-stale-edition-*`.
- Full source readback and field-state details, including the generated 428/247 product URL-candidate inventory: `evidence/logs/a1-w1-issuer-source-coverage-v22-2026-12-11.json`; the run's stderr file is empty.

The strict Amazon fixture remains 4/7 automatic persistence with 41.7% field population. The narrower three-message update fixture demonstrates exact-update replay/conflict handling, but does not establish live mailbox coverage, item-deadline completeness, refund accuracy, payment/card identification, or household effort. No real source, transaction, card, backup restore, phone, push delivery, or production behavior was qualified. Keep production unchanged and R1–R3 deferred.
