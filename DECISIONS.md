# Decisions

## ADR-186: Keep issuer-curated card provenance separate from the community snapshot

- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: attach the issuer-curated source identity to the product projection and saved card provenance rather than labeling the row as an OpenCard product. Keep the community source commit and version intact, but report the mixed catalog composition separately in the picker.
- Reason: the new Synchrony product was not present in the OpenCard 0.4.2 snapshot. Reusing that source identity would misstate evidence provenance, and describing all 429 rows as one community snapshot would conceal the added catalog origin.
- Verification: catalog unit tests check both source identities. Rendered Chromium desktop and WebKit mobile flows search the exact product, show “428 community products + 1 issuer-curated addition,” save the held-card fixture with the curated source ID, and persist four unknown-eligibility benefit drafts. Card discovery and transaction-reconciler unit tests pass 27/27; typecheck and optimized build pass.
- Limit: this origin label does not establish personal account terms or source coverage. Two official Lowe’s source pages still fail closed in the live worker run; stable production and all R0 gate statuses are unchanged.
- Evidence: `packages/modules/wallet/card-catalog.mjs`, `apps/web/components/card-catalog-picker.tsx`, `apps/web/components/wallet-cards.tsx`, `packages/modules/wallet/issuer-transaction-reconciler.mjs`, `tests/wallet/card-catalog.test.mjs`, `tests/e2e/wallet-card-catalog.spec.ts`, and `evidence/implementation/a1-w1-mylowes-issuer-source-automation-v85-2026-12-13.md`.

## ADR-187: Bind issuer-curated provenance through benefit automation

- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: each prepared benefit draft carries the exact source identity of its catalog product. Encrypted URL validation, idempotent draft detection, API evidence checks, and worker propagation must all verify that identity against the same pinned product. Community rows keep `opencard-db@0.4.2`; the Synchrony Lowe’s product keeps `family-os-issuer-curated@2026-12-13`. Never use one source identity to suppress, authorize, or overwrite another product's draft.
- Reason: the card record retained issuer-curated provenance while the benefit writer, API, and worker still required the community version. That mismatch allowed initial drafts but could block source evidence persistence and later source-driven updates.
- Verification: a synthetic worker regression creates the held-card record, automatically prepares four drafts, acquires the exact pinned issuer source, persists it in encrypted SQLite, and verifies that the matching benefit draft receives its linked source while personal applicability and rule-effective dates remain unknown. A rendered Chromium desktop/WebKit mobile test verifies API readback preserves the curated source identity. The wallet/purchase persistence suite passes 350/350; typecheck, optimized build, frozen bundle (638 wallet / 971 IDs), and 971-ID scope checks pass.
- Limit: the actual source run still acquired only 1/3 pinned Lowe’s pages and matched 1/4 benefit outlines. This is one curated product; it does not establish source completeness, term accuracy, household applicability, time saved, or savings.
- Evidence: `packages/modules/wallet/catalog-public-source-allowlist.mjs`, `packages/modules/wallet/src/catalog-benefit-drafts.ts`, `packages/modules/wallet/persistence.mjs`, `packages/modules/wallet/issuer-benefit-worker.mjs`, `apps/web/lib/wallet-benefit-http.ts`, `tests/wallet/issuer-benefit-review-persistence.test.mjs`, and `evidence/implementation/a1-w1-curated-source-chain-v86-2026-12-13.md`.

## ADR-185: Require an accounting relation before classifying reward refund treatment

- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: classify issuer wording as reward refund treatment only when the clause links purchases, net purchases, returns, refunds, credits, or adjustments to reward reduction/reversal or to a net-purchase calculation. Preserve known issuer phrasings such as “net purchases subtract credits and returns,” “returns, credits and adjustments are deducted from purchases,” and credits that reduce reward earnings. Do not classify nearby headings, generic credit/reward terminology, or MCC/rate clauses as refund rules.
- Reason: the prior broad matcher could interpret “Credit Rewards Terms” as a reward-credit adjustment and could surface merchant-rate language as refund treatment. A narrow pattern then dropped valid clauses that describe the same accounting relation in the opposite word order. Both false positives and false negatives undermine downstream transaction/bonus reconciliation.
- Verification: regression covers the Lowe’s Synchrony text, Amex Cash Magnet credits, Premium Rewards net purchases, and U.S. Bank Altitude Reserve refund wording. Issuer parser tests pass 111/111; wallet plus relevant purchase suites pass 348/348. Live selected-source persistence stores one Lowe’s net-purchase refund candidate, not the nearby heading or MCC clause. The independent payment-matcher and edited-return-date browser regressions remain green.
- Limit: source parsing and database persistence use public and synthetic evidence only. Personal eligibility, live household terms, refund accuracy, effort reduction, and savings remain unqualified; stable production and all R0 gate statuses are unchanged.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, `evidence/implementation/a1-w1-mylowes-issuer-source-automation-v85-2026-12-13.md`, and `evidence/logs/a1-w1-mylowes-issuer-source-qualification-v85-2026-12-13.json`.

## ADR-184: Cascade newly discovered exact cards into private benefit and bonus review candidates

- Status: retained for the isolated automation candidate; stable production unchanged.
- Decision: allow the persistent issuer worker to prepare missing benefit drafts and an unaccepted public bonus reference for an exact product discovered from currently authorized transaction evidence. Continue to treat the card, its terms, offer acceptance, offer dates, and applicability as unknown until owner evidence confirms them.
- Reason: a confirmed card-entry form would make routine record creation a manual step and delay source acquisition. The worker can safely prepare owner-private candidates without changing card ownership, offer acceptance, balances, or external accounts.
- Verification: a synthetic persisted integration test observes transaction discovery, next-tick benefit/bonus preparation, allowlisted source acquisition, source-to-benefit projection, and unchanged replay with no duplicate records. It asserts the card remains `discovered`, personal terms remain unknown, and the welcome-offer dates stay null.
- Limit: source observation is synthetic and the source response is mocked. This is not live Plaid coverage, source accuracy, household effort, or value.
- Evidence: `tests/wallet/issuer-transaction-reconciler.test.mjs` and `evidence/implementation/a1-w1-discovered-card-benefit-source-cascade-v76-2026-12-13.md`.

## ADR-183: Pin the exact Corporate Platinum benefit terms page as an official source

- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: acquire the exact unauthenticated American Express Corporate Platinum benefit terms URL only for `us-amex-corporate-platinum`, before its summary page. Keep it invalid for consumer Platinum.
- Reason: the official page is separately served at HTTP 200, identifies Corporate Platinum, and contains full benefit terms absent from the summary page. Treating the product summary as sufficient left source-backed amount, cadence, enrollment, merchant and reversal clauses undiscovered.
- Verification: the live worker acquired both exact product sources, persisted two snapshots, closed/reopened its encrypted store, matched 3/3 synthetic benefit outlines, populated candidates in 22/66 structured slots, and replayed 2/2 sources unchanged. The source map and negative sibling-product test preserve exact-card boundaries.
- Limit: no effective dates, expiration date, or enrollment deadline were present in extracted passages; all three applicability decisions remain unknown. No independent accuracy or owner-effort review was performed.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, and `evidence/implementation/a1-w1-amex-corporate-platinum-benefit-terms-v75-2026-12-13.md`.

## ADR-182: Canonicalize the verified American Express Corporate Platinum redirect by exact product

- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: map only the observed American Express Corporate Platinum catalog route to the current Corporate Platinum URL for product ID `us-amex-corporate-platinum`. Keep the route invalid for consumer Platinum.
- Reason: the old official route returns HTTP 301 to the exact current Corporate Platinum page; the worker was failing closed because the redirected route no longer contained the old corporate path. Product-scoped mapping restores source acquisition without weakening issuer-wide identity matching.
- Verification: direct response check recorded 301 to the canonical route and 200 from that route. The encrypted selected-product worker persisted one source snapshot and three benefit drafts, matched 3/3 outlines, reopened the database, and replayed the source unchanged. One negative product-sibling test keeps Corporate terms off the consumer Platinum product.
- Limit: passage accuracy was not independently adjudicated; all three personalized applicability values remain unknown. The selected source result does not establish household coverage or value.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, and `evidence/implementation/a1-w1-amex-corporate-platinum-source-route-v74-2026-12-13.md`.

## ADR-181: Canonicalize verified Citi co-brand redirects by exact card

- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: canonicalize only the observed AA.com redirect destinations for the exact Citi / AAdvantage Executive World Legend and American Airlines AAdvantage MileUp product IDs. Keep the two routes distinct and reject cross-product assignment.
- Reason: the catalog's issuer-owned source paths redirected to exact current card pages whose URL omitted the “AAdvantage” identity token; generic path identity matching failed closed even though each page title named its exact product. Product-scoped route evidence is more reliable than relaxing identity checks for the entire issuer host.
- Verification: exact canonical route and two negative sibling-product checks passed. The live public worker persisted 13/13 Executive drafts and 4/4 MileUp drafts in separate encrypted databases; 3/3 source attempts succeeded, 13/17 benefit outlines matched passages, one public offer review draft persisted, and all three unchanged replays passed after close/reopen.
- Limit: passage matches are not independently adjudicated for precision or recall. All 17 applicability values remain unknown; source edition dates are unknown. The two-product result does not replace a new all-catalog sweep or qualify household data.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, `evidence/implementation/a1-w1-citi-co-brand-canonical-source-routes-2026-12-13.md`, and `evidence/logs/a1-w1-citi-co-brand-source-qualification-2026-12-13.json`.

## ADR-181: Keep issuer issue dates and benefit effective dates separate

- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: parse the exact “As of” date from the pinned Amex Cash Magnet agreement even when the PDF text layer splits its digits. Use adjacent source wording to attach `billing_cycle` only to the exact 1.5 percent Reward Dollars clause in that product's official reward section. Store the issuer reward unit as `Reward Dollars`; do not rewrite it as cash back, infer an effective interval, or set account applicability. Exclude the candidate from current estimates when its edition is stale.
- Reason: the archive path only implies a quarter while the agreement provides an exact issue date. The rate sentence omits its cycle cadence, while the preceding sentence explicitly binds the Reward Dollars calculation to each billing period. Without linking these facts, the rate detail loses source-supported cadence; treating the issue date as the rate's effective date would overstate certainty.
- Verification: public official PDF acquired and persisted through an encrypted SQLite close/reopen, then its captured response replayed unchanged. The parser keeps 2026-09-30 as a source issue date, 150 basis points per billing cycle, and null rate effective dates. The stale-edition reconciler excludes the rate from current estimates. Chromium desktop and WebKit mobile show the issue date, cadence, stale status, and unknown applicability.
- Limit: this exact source has unknown currentness and personal applicability, zero matched benefit outlines, and no parsed enrollment or eligibility rule. All-catalog evidence remains incomplete: 301/344 successful source attempts, 27/240 product scenarios with no successful source, 1,066/1,774 matched benefit outlines without independent precision review, and only 9/489 fresh comparable reward candidates with explicit effective dates. Household effort, time saved, and value remain unmeasured.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `packages/modules/wallet/issuer-benefit-worker.mjs`, `apps/web/components/wallet-benefits.tsx`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, `tests/e2e/wallet-exact-edition-freshness.spec.mjs`, and `evidence/implementation/a1-w1-issuer-benefit-exact-edition-and-cycle-v83-2026-12-13.md`.

## ADR-180: Replay each issuer source's captured request sequence in qualification

- Status: accepted for the isolated qualification tooling; no production worker change.
- Decision: capture the exact request URL, redirect response, headers, and bytes per successful source attempt. On unchanged replay, serve that source's own sequence in order, require each requested URL to match, and require the sequence to be fully consumed before counting it idempotent. Do not cache only by URL because the same URL may be reached as a redirect target and as a direct source, and may return different bodies.
- Reason: a full-catalog replay exposed one false source revision in the harness where a redirect target's first body was reused for a later direct request to the same URL. Source-local replay distinguishes a qualification-fixture defect from production source-idempotency behavior.
- Verification: Lufthansa's two successful sources replayed 2/2 unchanged with the same snapshots and benefit-record fingerprints. The all-catalog run replayed 306/306 successful sources unchanged across 218/218 products with successful sources; 22 products had no successful source and no replay qualification. The Sapphire Reserve smoke run verified catalog-candidate and issuer-linked source classification (3 and 1 respectively).
- Limit: replay proves worker idempotency against the captured bytes, not that public sources remain unchanged, are complete, accurate, current, or applicable to an account.
- Evidence: `tools/qualification/issuer-benefit-representative-sources.mjs` and `evidence/implementation/a1-w1-issuer-all-catalog-replay-v73-2026-12-13.md`.

## ADR-179: Do not count an issuer-rendered page shell as benefit evidence

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: keep the exact Bank of America Premium Rewards benefit-page URL product-scoped, but derive no benefit matches from its worker-equivalent unauthenticated HTML response until the response contains extractable term text. Do not infer the individual protections from the Visa Signature tier or use browser impersonation to acquire terms.
- Reason: the page URL is linked from the exact product page, yet the source worker's normalizer sees only the product shell. The exact Premium Rewards disclosure remains the only acquired detailed source for the current run.
- Verification: direct unauthenticated Node fetch with the worker's request settings returned HTTP 200, 170,476 HTML bytes, and 10,408 normalized characters; the normalized text contained the product name but no trip-delay clause. The existing product-scoped run matched 2/7 outlines from the separate disclosure PDF.
- Limit: an issuer-supported static terms document or cardholder-provided guide is needed for the remaining benefit-protection detail; no household applicability is established.
- Evidence: `evidence/implementation/a1-w1-bofa-benefit-source-access-v73-2026-12-13.md`.

## ADR-178: Exact full-order payment matches stop when any allocation exists

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: the automatic exact matcher requires an order with no existing allocation records. If any allocation exists, withhold the single-full-order match and return an explicit manual-reconciliation state. Keep split, partial, or correction workflows on the existing owner-confirmed allocation path.
- Reason: a partial allocation and a separate posted purchase matching the full order amount could otherwise produce a second full-total suggestion, overstating an order's payment coverage.
- Safety: this is a private derived match guard. It does not create an allocation, modify a Wallet transaction, or submit an external financial action.
- Verification: focused payment matcher/repository tests pass 10/10; the complete Node 26.13 suite passes 665/665 with zero skips; the bundle retains 638 wallet and 971 total requirement/test IDs, and all 971 release mappings pass.
- Evidence: `packages/modules/purchases/payment-suggestion.mjs`, `tests/purchases/payment-suggestion.test.mjs`, `tests/fixtures/amazon-payment-match-evaluation-v1.json`, `evidence/implementation/a1-w1-payment-partial-allocation-safety-v70-2026-12-13.md`, and its qualification logs.

## ADR-177: Keep Premium Rewards protection caps out of credit calculations

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: pin Bank of America's Premium Rewards benefit page only to the exact Premium Rewards product. Map its named travel and purchase protection passages to the catalog's aggregate outlines. On insurance-category benefits, classify bounded coverage for tickets, nonrefundable fares, eligible items, and personal property as `coverageLimits`; never project those caps as spendable credit schedules. Do not broaden the match to the Premium Rewards Elite card.
- Reason: the existing benefit catalog aggregates several insurer-defined protections under one outline. The exact official page names those components, but public rendering and local worker acquisition differ: local HTTP responses currently contain no extractable benefit passages.
- Verification: two product-scoped regressions include a negative Elite case, verify per-ticket, fare, per-claim, per-item, and annual caps remain insurance limits, and keep two $100 credits at distinct annual and four-year cadences without inheriting the combined $200 headline. Live SQLCipher worker qualification persisted two official snapshots and seven synthetic drafts but matched 0/7 outlines; no term is marked current or applicable. A representative 21-product qualification closed/reopened all 21 encrypted databases and replayed all 21 unchanged source sets idempotently (44/44 acquisitions, 99/137 outline passages). Issuer suite 98/98, full Node suite 664/664, bundle integrity 638/971, and release-scope map 971/971 pass.
- Limit: current raw-page acquisition produces no benefit candidates; source coverage and effective dates remain unknown. No household owner effort or applicability was measured.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, `evidence/implementation/a1-w1-bofa-premium-rewards-source-and-coverage-caps-v69-2026-12-13.md`, and `evidence/implementation/a1-w1-issuer-representative-21-v69-2026-12-13.md`; sanitized replay metrics are in `evidence/logs/a1-w1-issuer-source-coverage-v69-2026-12-13.json`.

## ADR-176: Pin the public Altitude Reserve FAQ for card-level reward lifecycle terms

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: acquire `https://rewards.usbank.com/benefits/card/AltitudeReserveBenefits/faqs` only for the exact U.S. Bank Altitude Reserve product. Retain its card-level reward, refund-netting, and closure-loss clauses with source provenance. Do not project the page onto other U.S. Bank products or enable the undated candidates in household calculations.
- Reason: the official FAQ exposes reward and lifecycle terms that the existing program-rules page did not state in the same form, including return netting and loss of remaining points when the account closes.
- Verification: live public acquisition succeeded for the FAQ and program-rules pages; the FAQ yielded five reward-rate candidates, refund evidence, and closure-loss evidence. Its five catalog benefit outlines had no matching passages. Across the two sources all ten reward rates remain undated, source applicability remains unknown, and four exact candidate groups corroborate without selecting a current household rule. A negative FlexPerks product-scope test passes.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, and `evidence/implementation/a1-w1-issuer-source-cadence-and-closure-v68-2026-12-12.md`.

## ADR-175: Resolve an issuer-defined account year as anniversary cadence

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: only when a matched benefit passage explicitly defines “Annual” by the account-open year, the first statement after the opening anniversary, and the subsequent 12 monthly billing cycles, normalize generic annual cadence candidates in that same benefit passage to `anniversary`. Do not infer a calendar schedule or effective interval from the capture date.
- Reason: Chase's Reserve travel-credit definition was read as both monthly and unspecified annual because a billing-cycle count appeared inside the definition. The source names an account year; it does not grant twelve monthly credits.
- Verification: a regression reproduces the prior disputed result and now yields one anniversary candidate for the $300 maximum accumulation. The amount schedule has no effective-from/to dates; distinct calendar/monthly schedules remain explicit.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, and `evidence/implementation/a1-w1-issuer-source-cadence-and-closure-v68-2026-12-12.md`.

## ADR-174: Preserve insurance reimbursements as coverage limits

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: when an issuer benefit is catalogued as insurance and the exact matched clause describes eligible goods a retailer will not accept, classify its reimbursement amounts as insurance limits. Keep per-item and aggregate-period scopes in `coverageLimits`; never present them as spendable `amountSchedule` credits. Keep explicit statement-credit language on non-insurance benefits on its existing path.
- Reason: the official Sapphire Reserve page describes Return Protection as a claim benefit with a per-item cap and an aggregate 12-month cap. Treating those caps as a fee-reimbursement schedule could mislead credit use or value workflows.
- Verification: the source-shaped regression extracts `$500` per item and `$1,000` total per 12-month period as insurance limits, with no schedule candidate; the live public-source worker run persisted the same classification. The current issuer suite passes 96/96 and the full Node suite passes 662/662.
- Limit: coverage terms are still public, unconfirmed candidates. No household claim eligibility, account applicability, or spendable credit is inferred.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, and `evidence/implementation/a1-w1-issuer-source-cadence-and-closure-v68-2026-12-12.md`.

## ADR-173: Pin the shared Sapphire terms page to its exact product sections

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: add Chase's linked Sapphire terms URL as an explicit candidate only for the Sapphire Reserve product, alongside its existing Preferred pin. Parse each page against that product's own benefit outlines. Do not treat the page as a generic Chase source or source the separate Ritz-Carlton product from it.
- Reason: the official page contains detailed credit periods, merchant conditions, return reversals, activation terms, and explicit effective dates absent from the Reserve marketing summary. A broad host or URL rule would risk cross-product contamination.
- Verification: product-specific source tests include a negative Ritz-Carlton case and synthetic Reserve/Preferred section isolation. The live Reserve worker acquired four allowlisted official pages (4/4) and persisted/projection-updated all 25 benefit drafts; the new page matched 8/25 outline passages. Those counts are not independently adjudicated accuracy. The detailed terms page supplies a 2026-01-01 effective-from candidate for The Edit credit.
- Limit: the Reserve's 25 applicability values remain unknown and many term fields remain unresolved. Public-page reachability is not actual household card coverage or owner-confirmed terms.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, and `evidence/implementation/a1-w1-issuer-source-cadence-and-closure-v68-2026-12-12.md`.

## ADR-154: Keep issuer multipliers and source clauses out of household calculations without a spend basis

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: a product-scoped issuer source may persist category reward multipliers as multiplier candidates without converting them into units per dollar. Preserve adjacent issuer terms as citation-only source clauses when no safe typed term applies. A benefit parser may store explicit percentage discounts and benefit quantities, but personalized applicability, source effective dates, and statement-period day precision remain unknown unless explicitly stated. Limited reward promotions remain separate from base reward rates and must not affect household estimates until eligibility and applicability are established.
- Reason: the official BOH source combines 3×/2×/1× category labels, benefit clauses, and a time-limited 50% reward promotion with an imprecise statement start. Nearby travel offers use monthly/quarterly terms that must not leak into unrelated benefits. Source-nearby language alone is insufficient to infer spend basis, cadence, enrollment, or household eligibility.
- Verification: exact-product/URL parser regressions; parser 61/61, full Node suite 606/606 with zero skips, encrypted SQLCipher close/reopen source persistence 5/5, representative-source close/reopen 97/97, and four-profile rendered benefit review 8/8. All five household applicability values in the BOH sample remain unknown; only 14/105 structured benefit slots had a candidate; across the broader sample 250/2,037 slots had candidates and 0/40 fresh reward rates were explicitly effective-dated.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `packages/modules/wallet/issuer-benefit-worker.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, and `evidence/implementation/a1-w1-issuer-benefit-intelligence-v35-2026-12-12.md`.

## ADR-153: Bind dated Comenity reward evidence to the NFL card and retain stale terms safely

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: pin the exact official NFL Extra Points Rewards Terms URL only to `us-comenity-nfl-extra-points`. Parse the source's `As of` line as a day-precision source edition even when the title contains a parenthetical and the date omits a space after its comma. Keep this source edition separate from account-specific or rate effective dates. Extract its points-per-dollar tiers, eligible-purchase/refund treatment, payment-method exclusions, point expiry, and closure forfeiture as source evidence. Extend the card-reward refund/expiry matchers for `Net Eligible Purchases` and `forfeited` language. Reparse identical retained bytes under the new parser version.
- Safety: the fetched 2023-12-21 edition is stale at current capture time; all three rate candidates are excluded from current reconciliation, and account applicability stays unknown. Public terms are not treated as an account's current personalized terms. No cash valuation is inferred from point rates.
- Reason: the catalog contained an active NFL card but no allowed product-specific source candidate; the official page was reachable and disclosed an edition date and lifecycle terms. The page also demonstrated that the parser missed a date format, refund wording, and closure-forfeiture wording used in real issuer terms.
- Verification: exact-product and cross-Comenity source-bound tests; parser regression on the official clause structure; one-source SQLCipher acquisition/readback after close/reopen (2/2 benefit drafts persisted, zero benefit-outline matches, 3 rates parsed, zero current rates); 19-product final source qualification (97/97 drafts, 59/97 outline passages, 37 successful acquisitions, 2 failed Chase requests); 171 focused lifecycle tests, 16/16 four-profile browser cases, full suite 603/603, typecheck, optimized build, frozen bundle (638/971 IDs), and 971-ID scope verification.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, `tools/qualification/issuer-benefit-representative-sources.mjs`, and `evidence/implementation/a1-w1-issuer-benefit-intelligence-v32-source-follow-up-2026-12-12.md`.

## ADR-152: Persist exact issuer card discovery as an owner-private unconfirmed draft

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: when an enabled, owner-authorized issuer source yields an exact supported product-name match, the reconciler creates a deterministic private card record with `lifecycle=discovered`, limited to 100 new records per worker tick with the remaining matches retried automatically. It refreshes only unconfirmed catalog/source hints from later matching evidence. Ambiguous or changed product identity creates a private review obligation and never overwrites the prior match. The private review UI pages all groups beyond its first 20. The benefit worker may prepare private unknown-term benefits and acquire only product-allowlisted public issuer pages from this draft. Account ownership, personal fee/renewal/eligibility/bonus, and benefit applicability remain unknown until the proper owner evidence or decision is recorded.
- Reason: account-level matching previously stopped at a prefill proposal and required repeated manual record creation before the existing persisted benefit intelligence worker could run.
- Verification: SQLCipher-backed synthetic source-to-reconciler-to-benefit-worker integration, 137-account bounded-tick persistence and replay tests, pagination boundary tests, and Chromium/WebKit desktop/mobile owner confirmation, rejection, and beyond-20 review flows. The official-page response in the integration is a local fixture; it does not establish actual source reachability, completeness, or accuracy.
- Evidence: `packages/modules/wallet/issuer-transaction-reconciler.mjs`, `packages/modules/wallet/issuer-benefit-worker.mjs`, `tests/platform/plaid-transactions.test.mjs`, `tests/wallet/issuer-transaction-reconciler.test.mjs`, and `evidence/implementation/a1-w1-card-discovery-benefit-chain-2026-12-12.md`.

## ADR-023: OnePay issuer terms use canonical, product-scoped sources

- Status: accepted for the isolated A1/W1 candidate; not deployed to production.
- Pin the issuer-disclosed canonical https://www.onepay.com/legal/onepay-rewards-terms URL and the associated Synchrony product PDF only to the exact OnePay CashRewards catalog product. Do not loosen same-host redirect checks to accommodate the apex URL's redirect.
- Parse the unmarked “A CashRewards Card earns OnePay Points…” section as the card earning boundary, stop at the next explicit “Deposit Account” section, and include only the separate clause whose source text explicitly applies to all OnePay Products. Preserve distinct Walmart+ and fallback rate clauses. Keep edition dates as source provenance, not personalized account effective dates.
- The verified August 20, 2026 edition is stale under the 45-day source policy at the December 8 capture and supplies no account-specific effective period; extracted terms remain stale/unconfirmed with applicability unknown.
- Evidence: evidence/implementation/a1-w1-onepay-source-acquisition-and-lifecycle-2026-12-08.md, tests/wallet/issuer-benefit-intelligence.test.mjs, and evidence/logs/a1-w1-six-issuer-source-run-v4-2026-12-08.json.

## ADR-021: OAuth session cookies use Lax for the provider return

- Status: accepted for R0 after a real-browser reproduction of the cross-site callback failure.
- Set the authenticated session cookie to `SameSite=Lax`. OAuth providers return through a top-level GET; `Strict` withheld the owner session even though the callback-scoped Lax state cookie was sent. Lax permits that safe top-level navigation and continues to withhold the session on cross-site POSTs.
- Keep the session HttpOnly and Secure on HTTPS origins. Keep unsafe writes same-origin checked. The callback still requires the current owner session, exact owner-bound state cookie and state parameter, encrypted PKCE verifier, ten-minute expiry, and one-time state consumption before any token exchange.
- Evidence: `tests/e2e/oauth-cross-site-callback.spec.mjs`, `tests/e2e/auth-boundary.spec.ts`, `tests/platform/auth-session.test.mjs`, `tests/platform/gmail-oauth.test.mjs`, and `evidence/implementation/deployment/r0-oauth-clamav-2026-12-04.md`.

## ADR-022: Return dates require item-bound lifecycle evidence

- Status: accepted for the isolated A1/W1 candidate; not deployed to production.
- Associate an email return date with an item only after exact order-reference correlation and one explicit ASIN resolves to exactly one order unit. In a message that also contains an order or item listing, require the ASIN on the lifecycle-event line; do not borrow the only ASIN elsewhere in the listing.
- Keep the dates unverified suggestions with source evidence. The owner decides whether they apply to that item and supplies return-method details. Matching never confirms eligibility, starts a canonical deadline, or performs a merchant action.
- Reason: a single ASIN in an order with several items does not prove that an order-level event date belongs to that item. The explicit association rule prevents a wrong return clock while retaining useful exact-item evidence.
- Evidence: `evidence/implementation/amazon-automation-measurement/return-item-as-integration-2026-12-06.md` and `tests/e2e/gmail-import-review.spec.mjs`.

## ADR-001: One private application with a persistent worker

- Status: accepted as the implementation direction; security qualification remains open.
- Use one TypeScript application and one SQLite database on a single private host, plus a separately started worker. Keep wallet and purchase modules behind shared services and a single migration authority.
- Preserve the binding Nova screen contracts. Build the visual system with locally bundled OSS components and local assets; do not load fonts, product images, scripts, or analytics from a third party at runtime.
- SQLite uses the pinned authenticated-encryption build, WAL, foreign keys, explicit transactions, scoped indexes, and an outbox written in the same transaction as domain changes. The database must still reside on a host volume whose encryption state is verified. Backups are separately encrypted and restore-tested.
- Keep the PWA service worker limited to versioned public shell files. Private API responses, evidence, uploads, QR codes, and labels are network-only and never persisted in web storage or notification payloads.
- Reasons: matches the single-host architecture, provides offline-free core operation without a paid service, keeps worker operation independent of browser sessions, and simplifies private backup/recovery. The deployment host and encryption checks remain an open qualification item.
- References: the Next.js self-host/PWA guides, SQLite and better-sqlite3 project docs, and the supplied `master/ARCHITECTURE.md`.

## ADR-002: Candidate wallet application not adopted wholesale

- Status: accepted.
- Evaluated `nociza/crdits` at commit `6411f8e1cd3795095dffb9e587198cb4e2ed3ba4` under its MIT code license. Its 94 unit tests, 2 render tests, 11-card catalog validation, and build passed on Node 26.13.0. `npm audit` reports 16 advisories in its current lockfile, including 1 critical and 4 high; the UI uses a beta Next compatibility layer, and its local wallet model is not the required household-scoped schema.
- Do not copy its application, dependency graph, or unqualified card data. Domain behavior and tests may inform independent implementations only after the inputs and expected results are independently checked against the supplied contract.
- The audit evidence and other candidate decisions are recorded in `evidence/p0/OSS-EVALUATION.md`.

## ADR-003: Public catalogs are suggestions, not account truth

- Status: accepted.
- Public card catalogs may support owner-reviewed product discovery only. They cannot establish a member's issuer eligibility, targeted offer, account terms, return deadline, delivery, drop-off eligibility, or financial posting.
- Keep field-level source, version, retrieved/verified time, effective dates, confidence, and coverage. Unknown or stale values remain unknown or stale. Official or account-specific evidence is required for material decisions.
- OpenCard DB code is MIT; its data is CC BY 4.0 and card artwork remains issuer-owned. Do not redistribute artwork or mark all data verified. The bonus-feed repository is a discovery mirror without an adequate source contract for live eligibility.

## ADR-004: Better Auth sessions are scoped to one live household membership

- Status: accepted for the engineering implementation; production security qualification remains open.
- Pin Better Auth and its passkey plugin to 1.7.28 and use the maintained Better Auth SQLite adapter against the shared platform database. Passwords require 14–128 characters; server sessions expire after seven days, do not use a browser-readable session cache, and use HttpOnly/SameSite Strict cookies with Secure enabled on HTTPS.
- Restrict writes to the configured origin and reject oversized authentication/bootstrap bodies. Public registration is closed at the route boundary: an email-bound single-use household invite is required, except for first-owner setup using a mode-0600, one-time token file outside the checkout. Store only Family OS authentication credentials; never ask for financial or merchant credentials.
- Store a server-side session-to-household selection with the membership session epoch. A verified identity auto-selects only when it has one active membership; multiple memberships require explicit selection. Every private page and API resolves the Better Auth session and rechecks active membership/epoch; request-supplied user or household identity is never authoritative.
- Keep local data outside the checkout, owner-only on disk, and PWA cache limited to public versioned assets. SQLite page, journal, and WAL encryption is provided by the pinned multiple-ciphers driver; deploy still requires an owner-controlled encrypted volume, separately encrypted backups, and verified key lifecycle.
- Evidence: `packages/platform/auth/`, `apps/web/lib/`, `apps/web/app/api/`, `tests/platform/auth-session.test.mjs`, `tests/e2e/auth-boundary.spec.ts`, and `evidence/logs/p1-auth-screen-e2e.log`.

## ADR-005: Amazon and mailbox ingestion stay account-authorized and coverage-qualified

- Status: accepted for engineering direction; no real household source has been authorized or connected.
- Do not scrape Amazon pages, collect retailer passwords, or treat browser/account access as an API. The current Amazon Data Portability docs list marketplace transaction support for nine European countries and do not list the United States. Amazon's US privacy notice says complete order history is accessible in Amazon Services, but does not establish a stable export format or an order-history API. Therefore the US Amazon adapter remains an owner-authorized email/import pipeline with official account review as a fallback; source coverage stays unknown until reconciled against that owner's account evidence.
- An optional Gmail adapter may use user-consented OAuth read access only. `gmail.readonly` is currently a restricted scope; local project ownership, account audience, verification exception, token duration, data handling and any security assessment requirements must be checked for the actual deployment. The adapter must never send, modify, delete, or forward mail. An exported `.eml`/statement upload remains available without Google OAuth.
- API use must remain on Google's no-cost Standard Tier. Do not enroll the household in a Scaled Tier, attach billing, or claim zero-cost operation if the actual configuration changes. Keep OAuth tokens encrypted and private, provide immediate revocation, and disable/flag the adapter on expiry or missing scopes.
- Public docs are not owner-account evidence. A connected source is `AUTHORIZED` only after explicit grant; `VERIFIED` coverage additionally requires comparing ingested IDs, dates, and supported fields against a known complete owner export. See `evidence/source-research/2026-11-26-source-paths.md`.

## ADR-067: Add optional Outlook Inbox event ingestion through Graph

- Status: accepted; local OAuth, private persistence, automatic unverified purchase-review path, responsive integration UI, and persistent worker are implemented and synthetically tested. Owner app registration, mailbox authorization, provider consent removal, policy/license review, and live coverage remain unqualified.
- Use delegated Microsoft Graph Mail.Read with authorization-code + PKCE, poll only the Inbox delta collection, and retain coverage as unknown. Sender filtering is an application-side reduction in MIME fetches, not a narrower OAuth permission.
- Start with no sender rule selected. Require the account holder to add a verified sender before connection; keep automatic purchase-review creation as a separate opt-in that starts unchecked. The interface reports unknown coverage and avoids unqualified source-cost claims.
- Keep lifecycle evidence as a second, independent default-off consent. After a clean local artifact scan, supported order/shipping/return/refund and explicit carrier-receipt candidates may be retained as `unverified`; exact same-source order and package matching is diagnostic only and has no canonical purchase, return, wallet or refund effects. Show both consent states, read freshness and indexed message counts in the owner-private source register.
- Use the existing encrypted payload and isolated MIME parser; no Microsoft SDK or paid API dependency is added. Graph read/delta calls are absent from the current metered API list, but owner-hosting and mailbox subscription costs remain separate.
- Do not treat inbox email as complete Amazon buyer history or issuer transactions; do not infer deadlines, methods, delivery, acceptance, or refunds. Local disconnect must immediately erase tokens; Microsoft consent removal may require the account holder's Microsoft settings.
- Research: evidence/source-research/2026-12-01-microsoft-graph-outlook-mail.md. Implementation evidence: `evidence/implementation/microsoft-graph/qualification.md`; `evidence/implementation/microsoft-graph-outlook/qualification-event-capture.md`; `evidence/implementation/coverage-reconciliation/source-register.md`; migration `0038_outlook_automatic_event_observations.sql`; `packages/platform/connectors/microsoft-graph-oauth.mjs`; `packages/platform/sources/coverage-view.mjs`; `apps/web/lib/microsoft-graph-http.ts`; `apps/worker/index.mjs`.

## ADR-068: Qualify a read-only Plaid free-Trial transaction source

- Status: accepted for an optional adapter; implementation and owner account eligibility remain open. No Plaid account, production Item, connection, data request or cost has been created.
- Prefer Plaid's currently documented US/Canada Trial only when the actual account holder verifies their team is eligible, accepts Plaid's current standard MSA themselves, and remains on Trial. Require explicit consent and hard-stop at ten created Items. Do not offer or invoke a paid upgrade, and disable the source if Trial status cannot be established. A removed Item does not free a Trial slot.
- Use Hosted Link plus `link/token/get` after a private-app return instead of the unversioned Plaid Web SDK or a public webhook. Use Node's built-in `fetch` for a bounded fixed-host read adapter; do not add the optional MIT SDK unless later implementation needs justify a pinned release.
- Ingest only owner-authorized transaction observations and minimal account identity under the private source owner. Coverage remains unknown until account and period inventories reconcile. This source does not establish card application history, bonus eligibility, statement completeness, benefits, closure obligations, retailer orders, return eligibility, or refunds. No transfers or financial writes are requested.
- Research: `evidence/source-research/2026-12-01-plaid-free-trial-credit-transactions.md`. Current eligibility, Item ceiling, unsupported accounts, and transaction freshness must be rechecked at owner onboarding.

## ADR-006: Application payload keys are explicit local files and fail closed

- Status: accepted for engineering; disk, backup, and live deployment protection remain unqualified.
- Both the web runtime and persistent worker load only key IDs listed in `FAMILY_OS_KEY_IDS`, with `FAMILY_OS_ACTIVE_KEY_ID` selecting the payload write key, `FAMILY_OS_DATABASE_KEY_ID` selecting the database root key, and `FAMILY_OS_KEY_DIRECTORY` selecting the owner-only key directory. Missing, unsafe, or mismatched key files stop startup before SQLite opens.
- Key creation is a separate owner operation (`npm run keys:create`) and is never triggered by application startup. Authentication secrets are not used to derive or replace payload keys. Synthetic e2e runs provision a throwaway key in their private temporary directory.
- Purchase repository integration tests use the actual AES-256-GCM cryptor and assert ciphertext-only persistence plus household/owner/record/purpose context binding. HKDF separates the database key from the payload key. Key creation is explicit; the database key cannot change without an explicit rekey procedure.
- Rationale: this makes the existing repository crypto contract usable without silently creating or deriving a key. POSIX mode checks are appropriate for the current Node single-host deployment and fail closed on unsupported platforms.

## ADR-007: Encrypt SQLite pages and journals with the pinned multiple-ciphers build

- Status: adopted and locally tested; independent cryptographic audit, cross-platform qualification, key rotation, and migration from any existing plaintext database remain open.
- Replace the unencrypted `better-sqlite3` package with `better-sqlite3-multiple-ciphers@13.2.0` (MIT), compatible with the existing synchronous API and Node 26 runtime. Use the library's documented default SQLeet authenticated cipher. Derive a dedicated 32-byte database key from a separate owner-only key file using HKDF-SHA-256, and apply it before any database read or write. Continue setting `temp_store=MEMORY`, WAL, `secure_delete`, and owner-only file permissions.
- Disk database opens require the key and fail closed for wrong keys or pre-existing plaintext files; in-memory databases remain test fixtures only. The library documents encryption of database and journal files while leaving bytes 16–23 of the database header unencrypted; the owner-controlled encrypted volume remains required.
- Evidence: exact package lock, zero full/production npm audit findings, and tests assert page/WAL ciphertext, correct-key reopen, wrong-key failure, no-key rejection, worker fail-closed startup, and the full existing migration/auth suite. Current driver release metadata lists Node 22+ prebuilds; the upstream encryption docs identify SQLeet as their recommended default. This project does not inherit a vendor security certification.
- Rationale: full SQLite page/index/WAL/journal encryption closes a wider exposure than encrypting selected payload columns alone while preserving the current query and transaction contract.

## ADR-008: Uploaded evidence remains blocked until a fresh local malware scan passes

- Status: implemented locally; real-host scanner installation and operating procedure remain unqualified.
- Store each supported source upload as an AES-GCM artifact envelope in an owner-only `0700` directory and a `0600` file. SQLite stores only an opaque blob reference, content hash, bounded MIME/size metadata, private owner scope, and append-only scan evidence.
- Keep the artifact unreadable by parsers, previews, and download routes while scan state is pending, failed, or quarantined. A local ClamAV scan uses fixed commands, `shell: false`, stdin bytes, official signatures only, a 25 MiB size limit, a 90 second timeout, and a seven-day signature freshness limit. Any missing, stale, ambiguous, timed-out, or failed result stays blocked. ClamAV is an optional free OS package, never a hosted or paid service dependency.
- The first browser fallback is an owner-mapped CSV export. It preserves exact minor units, row-level provenance, and explicit unknown delivery/deadline/return/drop-off facts. Importing one file does not establish source completeness. No retailer password, account scrape, synthetic “clean” scanner, or merchant action is permitted.
- Evidence: migration `0006_artifact_scan_evidence.sql`, `packages/platform/artifacts/`, `packages/platform/artifacts/clamav.mjs`, `packages/modules/purchases/csv-import.mjs`, `apps/web/lib/import-http.ts`, `/inbox`, and the synthetic scanner/import tests.
- ClamAV's official documentation states GPL version 2; the app calls the optional system executable and does not link or bundle its library. See [ClamAV licensing](https://docs.clamav.net/Introduction.html).

## ADR-009: Back up only offline and protect both data and selected keys

- Status: implemented and synthetic restore-tested; owner-host storage, passphrase custody, and scheduled backup operations remain external qualification items.
- The supported production launcher holds an owner-only `.family-os-running.lock` shared by the web process and worker. Offline backup refuses to run while this lock exists. It checkpoints SQLite, verifies the artifact inventory, copies the encrypted database and artifact envelopes, and includes only configured payload/database key files.
- The backup stream uses a versioned binary manifest, SHA-256 per file, scrypt `N=32768,r=8,p=1`, and AES-256-GCM. The final backup is atomically linked into place with mode `0600`; overwrite, wrong passphrase, tag tampering, path traversal, wrong database keys, foreign-key failures, and artifact inventory mismatches fail closed. Restore targets a new private directory and verifies the database before it becomes available.
- The environment file and backup passphrase are kept separately by the owner. The backup is not a public release artifact. The host must still use an encrypted volume and a separate owner-controlled backup destination.
- Evidence: `packages/platform/backup/`, `scripts/start-private.sh`, `tools/backup.mjs`, `tools/restore.mjs`, `tests/platform/backup-restore.test.mjs`, and `RUNBOOK.md`.

## ADR-010: Closure readiness is an owner-only evidence checklist

- Status: accepted for the current closure slice; external closure observation and post-closure monitoring remain open.
- Persist only account-specific owner-cited terms and per-obligation evidence in encrypted `closure_check` records. Unknown, stale, open, unmatched refund, and unresolved bonus evidence remain visible blockers. An owner attestation is required before the checklist can say `ready_for_owner_review`.
- Treat `ready_for_owner_review` as permission for the owner to review next steps, never as a recommendation that closing is safe. The system does not contact issuers or change card lifecycle. A future observed-closure event must require the owner's external issuer confirmation and sourced observation; until then no closed state is inferred.
- Closure records and reads are restricted to the owner; household-member access is denied. Issuer feeds and complete source coverage are not connected, so the screen states coverage is unknown.
- Evidence: `packages/modules/wallet/src/closure-review.ts`, `apps/web/lib/wallet-closure-http.ts`, `/wallet/closure`, `tests/wallet/closure-review.test.mjs`, `tests/e2e/wallet-closure.spec.mjs`, and `evidence/implementation/wallet/closure-review-slice.md`.

## ADR-011: Browser push is opt-in, generic, and backed by the private Action inbox

- Status: accepted for engineering; real-provider, physical-device and household operation remain unqualified.
- Reuse the already pinned `web-push@4.0.0` package and the existing local encrypted database, member-scoped consent, action projection, confirmed deadline records and notification-attempt ledger. Add no mandatory paid service or new dependency.
- Each member opts in on each browser through an explicit user gesture. Store subscription endpoint and keys in a context-bound encrypted payload; recheck live membership, action scope, deadline version and consent before each delivery. A member can revoke the current device or all of their subscriptions.
- Keep the payload fixed to a generic Family OS action notice and a safe same-origin Action inbox/calendar route. Do not place account, purchase, amount, merchant, QR, label, receipt, member, or deadline data in preview text, URL, tag or worker logs. Push schedules only exactly confirmed deadlines; in-app inbox/calendar remain the free fallback when permission or transport is unavailable.
- Record failures as sanitized, bounded retries or invalid subscription state and expose one generic recovery action. Do not claim that provider acceptance is exactly-once; a worker crash between provider acceptance and local success can produce a duplicate generic notice.
- Rationale: this provides useful deadline alerting without exposing household facts to lock-screen previews, requiring an email service, or weakening authorization when a job is delayed. Assignee delivery, authorized email, live VAPID/provider configuration, physical iPhone/Android installation and delivery observation remain open.
- Evidence: `packages/platform/notifications/web-push.mjs`, migration `0017_private_web_push.sql`, `apps/web/components/notification-settings.tsx`, `apps/worker/index.mjs`, `tests/platform/push-notifications.test.mjs`, `tests/e2e/push-settings.spec.ts`, and `evidence/implementation/notifications/README.md`.

## ADR-012: Gmail conversion retains the exact message as a scanned private source artifact

- Status: implemented locally for a pending purchase review; live Gmail OAuth and an installed scanner remain unqualified.
- Keep the existing purchase repository's clean-artifact and source-hash requirements. On explicit owner confirmation, re-fetch the same Gmail message through the current read-only grant, require an exact SHA-256 match to the parsed preview, store the RFC822 bytes in the encrypted owner-private ArtifactStore, and require a fresh local malware scan with a `clean` result before creating a pending purchase review.
- Before any artifact write, reject email containing common credential/payment-field markers, a Luhn-valid full payment card number, or attachments whose contents this retained-source check cannot inspect. The rejected message is zeroed without artifact, scan, or review persistence.
- Recheck connector, disclosure and consent authorization while holding a bounded source lease and again inside the purchase repository's SQLite write transaction immediately before review rows commit. This closes revocation during asynchronous payload encryption. The artifact store's Gmail source/batch/hash binding and the purchase repository's batch idempotency provide safe replay without an artifactless exception or a fabricated clean status. No external merchant action occurs.
- If the content guard rejects the message, do not store an artifact. If the scan is missing, stale, failed, unsupported, or quarantined, retain only the encrypted blocked artifact and create no review. The application uses optional local ClamAV; no hosted scanner or paid service is required. Raw source bytes are zeroed from memory after processing. This deterministic email guard does not yet qualify every manual file format's sensitive-value detection.
- Rationale: preserving the repository's evidence contract makes every pending order candidate traceable to the exact owner-authorized source while keeping unverified item hints distinct from confirmed order facts.
- Evidence: `packages/platform/connectors/gmail-oauth.mjs`, `packages/platform/importers/index.mjs`, `packages/modules/purchases/repository.mjs`, `apps/web/lib/gmail-http.ts`, the owner confirmation in `apps/web/components/gmail-connector.tsx`, tests `T-PL-AMZ-HANDOFF-01..06`, `T-PL092-AMZ-RETENTION-01`, and `evidence/implementation/purchases/amazon-email-ingestion-slice.md`.

## ADR-013: Owner-cited purchase dates remain estimates until a qualified source verifies them

- Status: accepted for the deadline-entry slice; live delivery and merchant evidence remain unavailable.
- Store exact date-only deadline observations by item and kind with basis, optional timezone, private artifact reference and source locator. Each correction creates an append-only AES-GCM event with owner/household/event/purpose-bound context. History retains earlier observations.
- A clean private artifact is required, but artifact presence and owner transcription do not prove merchant authorization or item eligibility. Every manual observation remains `owner_asserted`; the UI does not convert it into a confirmed countdown or schedule push. Only a later authorized, current, item-scoped verified source may resolve a confirmed date.
- Reject invalid dates/timezones, non-owner writes, non-confirmed orders, unsafe artifact state, common credential/payment markers in the locator and Luhn-valid full PANs. Do not keep a free-form policy text field.
- Rationale: an exact owner transcription is useful for review while preserving unknown or estimated status until provenance supports stronger claims. This does not solve broader sensitive-data screening for uploaded statements or live deadline freshness.
- Evidence: migration `0018_purchase_item_deadline_evidence.sql`, `packages/modules/purchases/repository.mjs`, `/orders`, `tests/purchases/repository.test.mjs`, `tests/purchases/decisions-deadlines.test.mjs`, `tests/e2e/purchase-returns.spec.mjs`, and `evidence/implementation/purchases/item-deadline-evidence-slice.md`.

## ADR-014: Owner-cited purchase deadlines create private review actions, never countdowns

- Status: accepted for engineering; current merchant deadlines and alerts remain unqualified.
- Persist the task category because `createAction` previously accepted but did not store it. Migration `0019_persist_action_kind.sql` gives existing records a `platform.generic` value and stores validated categories on new actions.
- Create one owner-assigned purchase deadline review action in the same database transaction as the encrypted item observation. Use an opaque versioned obligation key for retry safety. Reuse an unresolved task after a correction; create a new versioned task only after a prior task is terminal.
- Keep the action undated: the cited date remains encrypted and `owner_asserted`. The action inbox displays fixed safe copy and links only the owner to a no-store, authenticated single-item context. Explicitly delegated task metadata does not disclose the item reference or source artifact to the assignee.
- Do not call human completion independent verification. The owner may report the review task done, but a merchant deadline remains unknown until a separately authorized current item-scoped source qualifies it. No countdown or push is created from transcription.
- Rationale: an owner can find the exact claim that needs checking in a high-volume queue while keeping dates and source details private and unverified.
- Evidence: `packages/modules/purchases/repository.mjs`, `packages/platform/actions/index.mjs`, `packages/platform/action-center/index.mjs`, migration `0019_persist_action_kind.sql`, `/api/v1/purchases/items/[itemRef]/context`, `/actions`, `/orders?itemRef=…`, `tests/purchases/repository.test.mjs`, `tests/e2e/purchase-returns.spec.mjs`, and `evidence/implementation/purchases/deadline-review-action-slice.md`.

## ADR-015: Refund allocation corrections rebuild the current wallet projection

- Status: accepted for engineering; issuer-specific refund treatment and downstream rewards or statement-credit effects remain unknown.
- Purchase allocations stay append-only. The owner-scoped refund worker workspace now returns both current allocations and their full allocation lineage. A corrected allocation creates a distinct deterministic wallet activity; its predecessor wallet record receives an encrypted `superseded` revision, preserving the old amount in wallet history while excluding it from active bonus progress.
- Reconcile from the current allocation set whenever any supported refund event is handled, including a delayed event for an allocation already superseded. Current projections that no longer qualify are archived. Keep the `refund_link` open as required, retain only current bonus activity references, and record superseded allocation/activity references for owner audit.
- Do not label a correction as a financial reversal, infer issuer eligibility, change confirmed spend on unknown issuer treatment, or send an external action. Minor-unit reconciliation, source evidence, purchase linkage, active contract, owner membership and encrypted wallet persistence remain required.
- Rationale: a source correction must not leave its replaced amount counted in bonus progress; append-only source facts and encrypted wallet revisions preserve how the projection changed.
- Evidence: `packages/modules/purchases/repository.mjs`, `packages/modules/purchases/refund-wallet-effects.mjs`, correction oracle in `tests/purchases/refund-wallet-effects.test.mjs`, and `evidence/implementation/cross-module-purchase-effects/README.md`.

## ADR-016: Item decision reasons stay owner-private and explicitly unknown when omitted

- Status: accepted for engineering; an owner-entered return reason is not a merchant-confirmed reason code and is never submitted externally.
- Keep each keep/return/exchange choice bound to one imported item unit and store its optional owner reason in the existing context-bound encrypted observation and decision history. Record `owner_asserted` when text is supplied and `unknown` when it is omitted so an empty reason is never interpreted as a known fact.
- Reject credential/payment-secret markers and Luhn-valid full payment card numbers before persistence. Bound the owner screen input and display the current reason and its unknown/owner-entered state in the private order and return views.
- Do not infer merchant acceptance, return eligibility, or refund outcome from a reason. A decision creates an internal intent only; external merchant action remains false.
- Rationale: reasons can support later owner review of high-volume item decisions while preserving per-unit attribution and the same privacy/provenance rules as other purchase facts.
- Evidence: `apps/web/components/purchase-orders.tsx`, `apps/web/components/purchase-returns.tsx`, `packages/modules/purchases/repository.mjs`, purchase repository negative tests, four-profile `PR064` browser journey, and `evidence/logs/p12-decision-reason-e2e-verified.log`.

## P13 implementation decision: retain the existing atomic outbox contract

- No architecture default changed. New purchase refund expectations continue to use the existing nested SQLite transaction: source record, entity registration/version, audit row, client action receipt and reference-only outbox event commit together. Worker consumers can see only committed outbox rows.
- Evidence: synthetic outbox-insert failure test in `tests/purchases/repository.test.mjs`; delayed replay and superseded-allocation reconciliation in `tests/purchases/refund-wallet-effects.test.mjs`; `evidence/logs/p13-cx026-cx027-unit.log`.
- Scope remains bounded: the full `CX-LEDGER` minimum scenario, other event types and exact-release qualification remain open.

## ADR-017: Owner-reviewed refund treatment is a versioned wallet annotation

- Status: accepted for engineering; the annotation is an owner assertion, not issuer verification.
- Allow the owner of an active encrypted refund posting to change only eligibility, its source citation, and the owner-confirmation flag through a same-origin version-checked update. Reconstruct amount, currency, date, contract, posting state, and original-purchase reference from the existing record so the review cannot rewrite transaction facts.
- Accept a private artifact only while its owner scope, non-deleted state, active/retained status, encrypted blob, clean malware state, and matching clean scan evidence all remain valid. Normalize the optional `artifact:` prefix to the opaque UUID before storing it in the encrypted wallet record. HTTPS locators are only citations; no issuer page is fetched or authenticated.
- On worker replay, preserve the annotation only if amount, currency, date, contract, original purchase, and cited evidence still match. If any check fails, project `unknown`. Keep the purchase module's refund link as a separate closure obligation even after the bonus progress calculation accepts the owner's treatment.
- Rationale: the worker cannot infer issuer qualification, but the owner needs a reversible, auditable way to apply issuer-specific terms to the bonus projection without mutating the source purchase, double counting a replay, or treating unsupported data as verified.
- Evidence: `apps/web/lib/wallet-bonus-http.ts`, `apps/web/components/wallet-bonus-center.tsx`, `packages/modules/purchases/refund-wallet-effects.mjs`, `tests/e2e/wallet-bonuses.spec.ts`, `tests/purchases/refund-wallet-effects.test.mjs`, and the P14 logs/screens listed in `evidence/implementation/cross-module-purchase-effects/README.md`.

## ADR-018: Open return impact is a conditional bonus scenario

- Status: accepted for engineering; issuer treatment, planned-spend discovery and source completeness remain unknown.
- Show a forecast only when the signed-in owner has an active bonus contract, an active posted purchase with explicitly owner-confirmed eligibility, and an exact refund expectation tied to that purchase. Aggregate expected and posted minor units per original purchase. Disputed, unknown, contradictory, over-purchase, or currency-mismatched facts produce an unknown forecast.
- Keep the scenario outside the confirmed ledger. An open refund never lowers current confirmed spend until it posts and the owner reviews its issuer-specific treatment. The scenario may describe a potential shortfall if an open refund later qualifies, but must state issuer eligibility is unknown.
- Do not block a purchase return or recommend new spending to recover a bonus. The application does not infer issuer policy, choose a substitute purchase, submit a merchant or issuer action, or share the forecast with household members.
- Rationale: an exact owner-linked expectation can flag a bonus threshold risk before a return while keeping the financial record and the owner's return decision untouched.
- Evidence: `apps/web/lib/wallet-bonus-http.ts`, `apps/web/components/wallet-bonus-center.tsx`, `packages/modules/purchases/cross-module.ts`, `tests/purchases/refunds-cross.test.mjs`, and the P15 browser and unit artifacts in `evidence/implementation/cross-module-purchase-effects/README.md`.



## ADR-019: Reward adjustments recompute from net spend using the original terms

- Status: accepted for engineering; reward program terms, source coverage, and live reward balances remain unverified.
- An owner may record one earning only for an active, posted, exact USD purchase linked to an active confirmed reward program. Require exact rate, denominator, rounding mode, units, owner confirmation, and current owner-private clean evidence. Reject computed-unit mismatch and a second earning for the same purchase/program; use a stable private identity so concurrent requests cannot duplicate it. A command retry remains idempotent.
- After an exact posted refund or owner-confirmed posted purchase reversal is linked, recompute the expected earning using the original earning rate and rounding rule over the remaining net spend. Do not subtract an independently rounded refund reward amount: that can differ at a half-unit boundary. Store a deterministic encrypted adjustment projection and preserve the original earning. If all spend is reversed, archive the adjustment rather than erase the source earning.
- Any incomplete or contradictory amount, currency, purchase link, terms, current evidence, refund history, reversal history, or supported event coverage yields an unknown projection. The worker does not change point-balance snapshots, verify issuer terms, invent source completeness, or send a financial or merchant action.
- Evidence: `packages/modules/wallet/src/reward-workflow.ts`, `apps/web/lib/wallet-reward-http.ts`, `apps/web/components/wallet-rewards.tsx`, `packages/modules/purchases/refund-wallet-effects.mjs`, `tests/wallet/reward-workflow.test.mjs`, `tests/purchases/refund-wallet-effects.test.mjs`, `tests/e2e/wallet-rewards.spec.mjs`, and P16 logs/screens in `evidence/implementation/cross-module-purchase-effects/README.md`.

## ADR-020: Owner-entered wallet economics remain a typed, private event ledger

- Status: accepted for engineering; issuer/bank sources, household completeness, and exact-release qualification remain open.
- Persist each event through the existing encrypted wallet-record store. Normalize a positive decimal input into exact USD minor units with kind-specific signs. Keep purchase/refund principal, realized cash gains, fees, noncash credit, reward/cashback inventory, and avoided-loss estimates distinct in both the event schema and summary. Do not count returned principal as gain, inventory as realized value, estimates as cash, or noncash credit as cash flow.
- Preserve missing dates as null. A posted event requires an exact date, owner confirmation, and a current owner-private clean-scanned artifact; pending and estimated entries may carry unknown dates/evidence and remain outside realized totals. A connected source is not implied by an owner entry.
- Hash the owner source reference before deriving its deterministic private record identity. The same event can safely retry; changing facts under the same reference conflicts. Never overwrite a source event: corrections use an opposite-signed posted reversal of the same kind, member, and card account, capped at the remaining original amount.
- Resolve every member and card reference in the signed-in owner's scope, allow non-owners to write only their own events, return private/no-store responses, and reject common credential/PAN content. The UI labels coverage owner-entered only and says bank/issuer sources are not connected. No financial or merchant action is sent.
- Rationale: high-volume churning needs usable household event accounting, but exact arithmetic and separated categories can prevent misleading profit totals only when source coverage and provenance stay explicit.
- Evidence: `packages/modules/wallet/src/ledger-workflow.ts`, `apps/web/lib/wallet-ledger-http.ts`, `/api/v1/wallet/ledger`, `apps/web/components/wallet-ledger.tsx`, `tests/wallet/ledger-workflow.test.mjs`, `tests/e2e/wallet-ledger.spec.mjs`, and the P17 section in `evidence/implementation/cross-module-purchase-effects/README.md`.

## ADR-027: Gmail lifecycle messages link to orders only by unique same-mailbox reference

- Status: accepted for engineering; Gmail authenticity, full order coverage, source completeness, and canonical event reconciliation remain unqualified.
- Store a SHA-256 lookup fingerprint only for an explicit Amazon-format order reference; keep the original reference in the encrypted purchase observation. Scope candidate lookup by owner, household, exact Gmail source account, active clean private evidence, and non-rejected order state, then decrypt each bounded candidate and compare the exact reference before returning a match.
- A unique match is `matched_unverified`; no match and ambiguity stay explicit and unmatched/ambiguous records are retried on later worker ticks. The database enforces owner, same-source, evidence, and private-entity constraints for persisted match links. The UI opens the exact pending order review and labels the reference match unverified.
- A reference match does not identify a line item, authenticate an email sender, verify the merchant, assert shipment/delivery/return/refund, establish eligibility or deadlines, change Wallet/bonus/closure state, or submit an external action.
- The Orders timeline may display the retained match only while owner-private entities, clean evidence, the same-source order, connector consent, the current disclosure, and the active account mapping all pass a fresh read-time scope check. Mapping or consent revocation therefore hides the linked observation without deleting its retained audit record.
- Rationale: safely removing repeated owner lookup is useful automation, while the available email template contains no stable item identity and cannot establish canonical lifecycle effects.
- Evidence: `packages/platform/db/migrations/0023_gmail_event_order_correlation.sql`, `packages/modules/purchases/repository.mjs`, `packages/platform/connectors/gmail-oauth.mjs`, `apps/web/components/gmail-connector.tsx`, `apps/web/components/purchase-orders.tsx`, `tests/platform/gmail-oauth.test.mjs`, `tests/e2e/gmail-import-review.spec.mjs`, and `evidence/implementation/gmail-event-correlation/README.md`.

## ADR-021: Benefit credit reversals are explicit, linked, and period bounded

- Status: accepted for engineering; merchant-refund to issuer-credit policy linkage and live source verification remain open.
- Represent an issuer credit reversal as a new negative posted `benefit_use` event with `reversalOf` pointing to its original confirmed credit. Require current owner-private clean evidence, a date, owner confirmation, the same benefit/account/member/currency and allowance period, and an amount within the unreversed remainder. Recompute the current allowance from original uses plus linked reversals; retain the original event in history.
- The owner UI exposes only posted confirmed credits with a positive remaining reversible amount. Read/write scope remains the current private wallet owner. Reversal is an owner record of a source-supported issuer change, not a Family OS action against an issuer.
- A merchant purchase refund alone does not show that an issuer clawed back a benefit. Until purchase-to-credit identity and issuer-specific refund treatment are backed by current evidence, do not change an allowance or label issuer treatment from a refund event.
- Rationale: a real issuer reversal should restore allowance without rewriting history, while a related merchant refund should not create an unsupported issuer fact.
- Evidence: `packages/modules/wallet/src/benefit-workflow.ts`, `apps/web/lib/wallet-benefit-http.ts`, `apps/web/components/wallet-benefits.tsx`, `/api/v1/wallet/benefits/usage`, `tests/wallet/benefit-workflow.test.mjs`, `tests/e2e/wallet-benefits.spec.mjs`, and P19 artifacts in `evidence/implementation/cross-module-purchase-effects/README.md`.

## ADR-022: Bonus return forecasts reconcile expected and posted refunds separately

- Status: accepted for engineering; issuer-specific refund eligibility and live source coverage remain unqualified.
- Keep each linked return's exact expected net refund and reconciled posted net refund as distinct values. The conditional bonus scenario subtracts posted net only once and shows a hypothetical shortfall only for the expected amount that remains unposted. When none remains, omit the conditional forecast. A posted refund still does not reduce confirmed eligible bonus spend until the owner records source-backed issuer treatment.
- Never infer refund eligibility from a merchant event or a bank posting. Unknown, disputed, over-posted, currency-mismatched, stale-evidence, or incomplete histories stay unknown; the return remains available and the screen does not recommend spending or submit an external action.
- Rationale: the earlier HTTP projection supplied zero as the posted amount, so a fully posted refund could continue to appear as an unposted hypothetical. Reconciling both values prevents stale forecasts and keeps bonus progress separate from issuer policy.
- Evidence: `apps/web/lib/wallet-bonus-http.ts`, `packages/modules/purchases/cross-module.ts`, `tests/e2e/purchase-returns.spec.mjs#CX038`, and P20 logs/screens in `evidence/implementation/cross-module-purchase-effects/README.md`.

## ADR-023: Purchase-to-Wallet payment allocations are private owner assertions

- Status: accepted for engineering; cardholder authority, issuer records, and order or payment source coverage remain unverified.
- Keep order-to-payment links in the Purchases module as append-only encrypted allocations. Store only a hash of the Wallet ledger reference in clear metadata, use hashed order/payment lock identities to serialize competing allocations, and retain correction lineage. Validate exact currency and integer minor units, a posted purchase-principal debit, the active account and household-member relationship, transaction date, and a current clean private evidence artifact before accepting a link.
- Require a current owner-confirmed `account_party` record with a supported role and matching effective date and clean evidence. This is an owner assertion about the cardholder relationship; it does not verify issuer authorization. Re-resolve the Wallet source while building current reconciliation, and turn the result unknown if its transaction, account, member, cardholder record, or evidence changes. A correction appends a new allocation instead of rewriting history.
- Keep the Wallet ledger authoritative for payment amount. A purchase link creates no second Wallet event, changes no posted amount or realized gain, and sends no merchant or issuer action. Shared members receive no private payment details. The order view labels source coverage `owner_entered_only` and issuer verification `not_connected`.
- Rationale: exact links support household reconciliation without counting an order total and card transaction twice, while encrypted cross-module references and current-source checks avoid silently treating an owner match as a verified bank fact.
- Evidence: `packages/modules/purchases/payment-allocations.ts`, migration `0020_purchase_payment_allocations.sql`, `packages/modules/purchases/repository.mjs`, `apps/web/lib/wallet-ledger-http.ts`, `apps/web/lib/purchase-payment-http.ts`, the payment route and order panel, `tests/purchases/payment-allocation-repository.test.mjs`, `tests/purchases/payment-allocations.test.mjs`, and P21 artifacts in `evidence/implementation/cross-module-purchase-effects/README.md`.

## ADR-024: Gmail Amazon events remain encrypted observations until source identity is reconciled

- Status: accepted for engineering; Amazon sender authenticity, mailbox completeness, canonical order matching, and live household effects remain unqualified.
- Parse only six explicit message event labels—order confirmation, shipment, delivery, cancellation, return, and refund—when the internal owner-authorized Gmail read-only capability is present. Never use sender headers as merchant authentication. Preserve field-level provenance and keep conflicting or absent values unknown.
- Persist event hints within the existing encrypted Gmail message preview and reuse the source-account/message-ID idempotency boundary. A separate minimal processing manifest may record only scan/retention state and the clean artifact reference; it must not duplicate event facts or copy hints into canonical purchases, item shipment state, returns, refunds, Wallet, bonuses, deadlines, eligibility, or merchant actions until a separate contract proves exact source and order/item identity and passes artifact safety checks.
- Treat shipment and delivery as different event types. A carrier or tracking label remains an unverified message fact and does not set delivered state. Email never provides return eligibility or method unless a future source-specific contract qualifies those fields.
- Use the shared `EvidenceFacts` semantic definition grid for sourced values. Keep unknown values concise in the visual hierarchy while retaining the reason in the accessible label and hover title; stack section actions on phone widths.
- Rationale: automatic polling is useful for high-volume households, but a recognized phrase or matching order number alone cannot safely reconcile asynchronous shipping, return, or refund messages into financial records.
- Evidence: `packages/platform/importers/index.mjs`, `packages/platform/connectors/gmail-oauth.mjs`, `apps/web/components/evidence-facts.tsx`, `apps/web/components/gmail-connector.tsx`, `tests/importers/importers.test.mjs`, `tests/platform/gmail-oauth.test.mjs`, `tests/e2e/gmail-import-review.spec.mjs`, and `evidence/implementation/gmail-events/README.md`.

## ADR-025: Automatic Gmail purchase reviews require separate owner consent and retain pending state

- Status: accepted for engineering; live Google authorization, scanner availability, household coverage, and exact-release qualification remain open.
- Keep read-only Gmail connection consent and automatic pending-purchase-review consent as separate, append-only choices. Default the new choice off, require the current disclosure version, and recheck current owner membership, enabled connector, source consent, and revocation before writing.
- Let the persistent worker handle only supported Amazon order-confirmation candidates. Re-fetch the exact current message, reject recognized credential/OTP/payment data and uninspected attachments before retention, encrypt the exact bytes, and require a fresh clean local scan before creating a purchase review. Record only bounded safe processing states for blocked or unavailable messages.
- Persist only an idempotent `pending_review`; do not confirm order/item facts, decide keep/return, infer dates or eligibility, mark a return/refund/credit, or submit a merchant or financial action. Unsupported source categories remain available as unverified encrypted observations or owner-assisted review.
- Rationale: high-volume ingestion should happen automatically only inside a separately understood, revocable permission boundary; deterministic parser and source coverage limits must not turn unknown content into canonical household truth.
- Evidence: migration `0021_gmail_automatic_purchase_reviews.sql`, `packages/platform/connectors/gmail-oauth.mjs`, `apps/worker/index.mjs`, `apps/web/lib/gmail-http.ts`, `apps/web/components/gmail-connector.tsx`, `tests/platform/gmail-oauth.test.mjs`, `tests/e2e/gmail-disclosure.spec.ts`, `tests/e2e/gmail-import-review.spec.mjs`, and `evidence/implementation/gmail-automatic-purchase-review/README.md`.

## ADR-026: Automatic lifecycle email retention requires separate consent and clean evidence

- Status: accepted for engineering; live Google policy approval, mailbox completeness, source identity, and household event reconciliation remain open.
- Keep lifecycle-event retention distinct from order-review creation. The v3 data-use disclosure records a new unchecked-by-default owner choice; pre-v3 receipts default to off and do not authorize this retention behavior.
- The persistent Gmail worker may retain a supported order/shipment/delivery/cancellation/return/refund email only after sensitive-content and attachment checks, encrypted artifact storage, and a fresh clean local scan. Recheck connector authorization and latest event consent after asynchronous processing. Store event candidate values only in the existing encrypted Gmail preview; a private idempotent table stores bounded state and the clean artifact reference.
- Preserve shipment vs delivery and all parser provenance/unknowns. Never update canonical order/item, return, refund, deadline, eligibility, Wallet, bonus, credit, or merchant state from the message pattern. The UI shows the message candidate and artifact status together, including when an order candidate is also present.
- Rationale: reduce repeated household lookup and evidence-upload work for routine email without conflating mailbox access with merchant authentication or treating a pattern as an issuer/merchant fact.
- Evidence: migration `0022_gmail_automatic_event_observations.sql`, importer/connector/UI code, importer/Gmail integration tests, four-profile Gmail E2E, and `evidence/implementation/gmail-events/README.md`.

## ADR-027: Sticky global navigation uses an opaque page surface

- Status: accepted for the Nova web shell.
- Give the sticky top bar the page surface color without backdrop transparency. Keep its hierarchy, spacing, and monochrome treatment intact. Verify the surface while content moves underneath it in Chromium and WebKit; assert the visible route title stays within the viewport on phone widths.
- Rationale: an independent read-only review observed scrolling text ghosting through the 94%-opaque blurred header in WebKit, competing with the breadcrumb and search control. Removing only that translucency preserves the established design while keeping navigation legible under motion.
- Evidence: `apps/web/app/globals.css`, `tests/local-e2e/amazon-export-local-scanner.spec.ts#assertScrolledWorkspaceChrome`, refreshed `evidence/screens/amazon-export-{clean-scan,eicar-quarantined}-*.png`, and `evidence/implementation/amazon-export-import/independent-review.md`.

## ADR-028: Amazon account archives are a one-time, schema-limited fallback

- Status: accepted for the owner-selected import path only; account coverage and continuous access remain unqualified.
- Read supported ZIP members in memory with exact expansion limits, after a fresh clean scan by an owner-installed local scanner. Parse only documented fields and retain provenance, explicit unknowns, and an owner-private pending review. Do not claim export completeness, infer line-item values from an order total, or derive delivery/return/refund/issuer facts.
- Pin `yauzl@3.4.0` under its MIT license. Amazon's published `Your Shopping History.zip` schema used by the fixture is explicitly EU portability evidence. No live US Amazon account source is claimed; authorization, source coverage, and continuously available order feeds remain separate requirements. Never request retailer passwords.
- Rationale: preserve a no-cost owner-assisted fallback without overstating region support or converting a downloaded file into household source-completeness proof. The long-term product remains automatic authorized ingestion; this import path does not satisfy that target.
- Evidence: `packages/modules/purchases/amazon-export.mjs`, `tests/purchases/amazon-export.test.mjs`, `tests/local-e2e/amazon-export-local-scanner.spec.ts`, `evidence/source-register.csv`, and `evidence/implementation/amazon-export-import/qualification.md`.

## ADR-029: Gmail-to-Amazon identity is an explicit owner label

- Status: accepted for engineering; mailbox ownership, account identity, source coverage, Google approval and live household operation remain unqualified.
- A private Gmail source may be assigned one owner-provided Amazon account label only while Gmail is connected, current source/disclosure consent remains active, and lifecycle evidence retention is separately enabled. The label is not an Amazon login, address, identity assertion by Amazon, or completeness proof. If one Gmail search spans more than one Amazon account, the owner must leave this mapping unset.
- Lifecycle email may link to only one exact, same-private-source order reference after clean evidence retention and the worker's current authorization checks. The correlation remains `matched_unverified`; it changes no order/item, deadline, return, refund, wallet, bonus or issuer state. Without a mapping the event stays unmatched and can be retried after the owner adds one.
- Mapping revocation, Gmail revocation, connector revocation, source disablement, source consent revocation or a superseding disclosure detaches event-to-order links. Encrypted private source evidence and existing owner reviews remain intact. Coverage stays `unknown`.
- Keep the setup in the Gmail connection status view with a short label field, explicit owner confirmation, a single-account warning, 44px touch controls, and feedback beside the control. Never show an account email or retailer credential.
- Rationale: high-volume automatic ingestion needs a safe cross-message identity boundary without pretending an email match authenticates a merchant account or fabricating complete order/event coverage.
- Evidence: migration `0024_gmail_amazon_account_mappings.sql`, `packages/platform/connectors/gmail-oauth.mjs`, `packages/modules/purchases/repository.mjs`, the Gmail account mapping route and screen, focused Gmail unit tests, four-project Playwright runs, and `evidence/implementation/gmail-amazon-account-mapping/`.

## ADR-030: Gmail polling stores an encrypted per-connector time cursor

- Status: accepted for bounded Gmail ingestion; mailbox coverage and live correctness remain unqualified.
- Keep the owner's Gmail query fixed as the search boundary. Each connector completes a bounded paginated backfill before saving its UTC search-start time as an encrypted cursor. Later runs intersect the approved query with Gmail's `after:<Unix seconds>` search operator, overlapping by one second and relying on source-account/message-ID idempotency. If the augmented query exceeds the client's query bound, replay the approved query in full rather than silently narrowing it.
- Persist scan-start and page state before fetching/process work so retries and worker restarts resume safely. Old encrypted token bundles retain their pending page IDs, drain that page, then perform one fresh full search before any cursor is trusted. Keep coverage `unknown`; this cursor does not observe mailbox mutations to older messages, prove the owner's search captures every order or event, or verify source completeness.
- Rationale: Gmail `messages.list` supports `q` and `pageToken`, returns messages newest-first, and supports exact Unix-second date filters; this enables a bounded recency cursor without widening authorized search scope. A one-second overlap handles search timestamp boundaries and idempotent IDs absorb repeats. We do not use history feeds because they lack the owner-selected `q` parameter and enumerate mailbox-wide changes.
- Evidence: `T-PL039-GMAIL-CURSOR-01/02`, the encrypted synthetic SQLite connector tests, and `evidence/implementation/gmail-incremental-cursor/`. Primary references: [Gmail message listing](https://developers.google.com/workspace/gmail/api/guides/list-messages), [Gmail search filtering](https://developers.google.com/workspace/gmail/api/guides/filtering), and [Gmail history listing](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.history/list).

## ADR-031: Gmail catches up in one bounded free-tier worker tick per minute

- Status: accepted for the optional owner-authorized Gmail worker; production rate, live-source correctness and household coverage remain unqualified.
- Schedule one atomic persisted polling claim per minute across the worker database, selecting one eligible owner connector fairly by last-poll time and processing at most one page of 20 messages/25 MiB. This is bounded catch-up throughput; scan time, message size, source count and provider response determine actual speed. Keep the 15-minute per-connector lease as a separate maximum-overlap guard.
- Twenty raw `messages.get` requests at Google's current 60 quota units each plus one `messages.list` at five units consume at most 1,205 units in a tick, below the published 6,000 units/minute/user/project quota. Classify `403 userRateLimitExceeded` as retryable source throttling, not as an expired or revoked OAuth grant. The app continues to require no Pub/Sub/push service or paid tier; source coverage remains `unknown`.
- Rationale: the previous 10-message/15-minute worker cap limited theoretical application-wide catch-up to about 40 source messages/hour. A bounded one-minute page raises that cap to 1,200/hour without parallel provider calls, while staying below current documented per-user quota when the configured page is full. Standard-tier Gmail API usage remains no-charge per Google; owners may still use import fallback if OAuth/quota is unavailable.
- Evidence: `T-PL038-GMAIL-WORKER-02`, `T-PL-GMAIL-04`, and `evidence/implementation/gmail-worker-cadence/`. Source: [Gmail API quotas and per-method costs](https://developers.google.com/workspace/gmail/api/guides/quotas).

## ADR-032: Preserve Gmail provider timestamp and private attachment fingerprints

- Status: accepted for owner-private engineering previews; source authenticity, mailbox coverage and live household qualification remain unverified.
- Keep Gmail `internalDate` as its own nullable UTC provider value, separate from app import/capture time. Do not substitute the RFC 5322 `Date` header or import time when the provider value is missing or invalid. Present it as “Gmail timestamp”: Google notes API-migrated mail can use the header date, so the value is not always proof of original receipt time.
- Fingerprint at most 100 decoded MIME attachment parts per message using SHA-256, byte size and ordinal, linked to the parent source/message digest. Clear each decoded byte buffer immediately after hashing; do not persist filenames, MIME headers or attachment bytes in the preview. Put derived fingerprints only in the existing owner-encrypted preview. Mark unsupported/over-limit parts as unknown/partial. Existing sensitive-content policy still blocks artifact retention when attachments have not passed a clean local scan.
- Keep provider timestamps and import metadata within the private, encrypted database, with old rows naturally `NULL`; raw Gmail source identity and whole-message hash remain idempotent keys and private provenance. Coverage stays unknown.
- Rationale: lifecycle review needs an auditable provider timestamp and stable attachment identity without retaining unnecessary files. The source's own clock must remain distinct from app ingestion time, and parsed attachment content must not silently become retained evidence.
- Evidence: `T-PL040-GMAIL-SOURCE-01/02`, `T-PL040-MIME-ATTACHMENT-01`, four-profile Gmail browser journey, and `evidence/implementation/gmail-source-provenance/`. Primary reference: [Gmail users.messages resource](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages).

## ADR-033: Source snapshots are immutable; owner deletion is immediate and retryable

- Status: accepted for engineering; filesystem media behavior and older offline-backup expiry remain owner-host responsibilities.
- Keep source bytes and provenance identity (hash, provider/import timestamps, origin, source account, message and import link) immutable. Retention changes append an owner-private sequence event; database triggers reject direct state changes, metadata rewrites, and deletion-history edits.
- Retain and active are reversible classifications. Owner deletion is terminal: it immediately denies artifact reads and downstream clean-evidence lookup, writes a durable cleanup due time, then removes the encrypted blob from active storage. The persistent worker retries file cleanup with bounded exponential backoff and updates only safe status codes. The source hash/provenance row stays as a tombstone for audit.
- Tell the owner that removal from active storage does not edit earlier offline backups; restoring one may reintroduce the prior source. Require separate backup deletion or reapplication of removal after restoring an older copy. Do not claim forensic erasure of ciphertext from old media.
- Rationale: source snapshots must remain attributable and unaltered while owners retain control over sensitive originals; a crash or unavailable local volume must not restore readability or falsely mark cleanup complete.
- Evidence: migration `0026_source_artifact_retention.sql`, `packages/platform/artifacts/index.mjs`, import retention UI/API, `apps/worker/index.mjs`, PL041 database/worker tests and four-profile browser journey in `evidence/implementation/source-artifact-retention/`.

## ADR-034: Deduplicate Amazon purchases only on an explicit order identity

- Status: accepted for engineering; merchant authenticity, Amazon source coverage and live household behavior remain unqualified.
- Merge an incoming order into an existing private purchase only when its source carries Amazon's strict `NNN-NNNNNNN-NNNNNNN` order-reference shape, the exact ID is confirmed after indexed-hash lookup, and known order date, total and currency facts do not contradict. Never use amount/date/title similarity as a transaction key. If known core facts conflict or identity matches are ambiguous, retain a separate review row and attach conflict provenance instead of merging.
- Keep every independently received clean source artifact as an owner-scoped append-only purchase source reference. A forwarded email and a later export can link to one order without overwriting its first facts or losing the new source artifact. Raw source evidence remains in the encrypted artifact store; matching fields stay in encrypted observations, while SQLite exposes only the SHA-256 order-reference fingerprint.
- Use a unique owner-scoped identity claim as the race boundary. If another import claims an order while a second source is being prepared, roll back before writing and repeat matching against the committed record. Existing identity duplicates are not selected as canonical during migration; only a unique legacy order receives a claim.
- Show the current clean source count on the order review and expose compact provenance rows in a native keyboard-operable disclosure. Hide deleted or unavailable evidence from active source counts. Keep merchant trust and source coverage unverified/unknown.
- Rationale: exact merchant IDs make high-volume cross-source review useful while weak similarity keys can merge unrelated household transactions. Preserve every source and stop on contradictions instead of pretending the data agree.
- Evidence: migration `0027_purchase_source_deduplication.sql`, `T-PL042-SOURCE-01`, `tests/purchases/repository.test.mjs`, four-profile purchase review browser interaction, and `evidence/implementation/source-deduplication/`.

## ADR-035: Source-read success never implies source coverage

- Status: accepted for Gmail polling status; mailbox completeness and live source health remain unqualified.
- Persist a source poll attempt when the bounded worker acquires its lease. Advance the successful-read timestamp only when that poll completes without reported processing errors. Preserve the prior successful-read timestamp on failure. Backfill the legacy Gmail poll timestamp as an attempt only; do not infer historical success.
- Keep source coverage `unknown` after a successful read. The saved Gmail query may omit other accounts, folders, message types, historical edits, or relevant date ranges, and a completed poll cannot prove the query covers all household activity.
- Show attempt, successful read, and coverage as separate compact facts. Use local short-date formatting, explicit empty states, and keep optional account labels collapsed behind a native, keyboard-operable disclosure.
- Rationale: owners need a truthful freshness signal to distinguish a stalled source from an attempted-but-failed poll without mistaking provider availability for complete household ingestion.
- Evidence: migration `0028_gmail_read_freshness.sql`, `T-PL053`, rendered four-profile Gmail status/disclosure flow, and `evidence/implementation/source-freshness/`.

## ADR-036: Render each linked closure obligation once with exact amounts

- Status: accepted for the closure review UI; connected issuer data and live behavior remain unqualified.
- A system-derived refund that also blocks review appears once in linked account activity. The readiness list contains only other blockers; suppress the duplicate by stable obligation ID, without removing it from the domain readiness calculation.
- Format persisted minor-unit amounts using `BigInt` and the currency's declared fraction digits. If currency or amount is absent or invalid, display that amount as unavailable rather than deriving zero or showing internal storage units.
- Map API enum states to concise human labels while preserving the raw provenance and machine-readable state in the owner-only API. Keep partial and unknown reconciliation visible and keep closed lifecycle explicit.
- Reflow the obligation according to available panel width. Avoid nested cards and full-width mobile status pills; maintain readable amounts and tap-sized actions in the surrounding workflow.
- Rationale: closure decisions need accurate, quickly scannable unresolved amounts and clear distinctions between linked system facts and the owner's separate checklist. Duplicate rows and machine-oriented labels can obscure whether money is still outstanding.
- Evidence: `tests/purchases/refund-wallet-effects.test.mjs#T-CX013`, `tests/e2e/wallet-closure.spec.mjs#CX013`, reviewed four-profile captures, and `evidence/implementation/cross-module/`.

## ADR-037: Retry only recoverable automatic Gmail order-review failures

- Status: accepted for the owner-opted-in Gmail order-review path; live source authorization, scanner availability, source completeness and household qualification remain unverified.
- Persist retry count and due time for a narrow set of transient scanner, local storage and provider failures. The worker re-fetches the same message under current active authorization, checks the exact original SHA-256, decrypts the already-retained normalized preview, and reuses idempotent artifact and purchase-review writes. Bound processing to six attempts and two retries per one-minute worker tick; respect provider retry hints up to one hour and apply exponential delay otherwise.
- Do not retry sensitive-content detections, malware verdicts, message changes, missing or oversized messages, parser gaps, permanent authorization errors, or exhausted retries. Revocation, consent loss, connector disablement and a newer disclosure pause scheduled work immediately. A successful retry remains a private unverified pending review; it does not confirm a merchant claim or mark coverage complete.
- Rationale: routine transient host/provider failures should recover without asking the household to re-enter order details, while exact source checks and bounded retries preserve safety, idempotency, and no-cost local operation.
- Evidence: migration `0029_gmail_automatic_review_retries.sql`, `T-PL038-GMAIL-AUTO-03/04/05`, the four-profile Gmail recovery UI run, and `evidence/implementation/gmail-automatic-retry/`.
- UI review reduced nested card framing and repeated assurance copy into a divider-led imported-message list. Retry count and due time remain visible in one status line; inbox and preview controls stay 44px tall on phone profiles. Four-profile rendered review is recorded with the retry evidence.
- The retry summary now has unmasked pixel-regression baselines for Chromium/WebKit desktop and phone. The synthetic clock is fixed for screenshot determinism while the E2E separately checks the rendered due time.
- When a worker has already created a pending review, expose its direct Orders link in the imported-message summary. Keep the unverified status beside the link; do not require opening the preview to locate an automatically created record. Phone rendering keeps the action at least 44px high and visually baselines the interaction.

## ADR-038: Expected inventory match does not establish source coverage

- Status: accepted; domain comparison, owner-private persistence, API and responsive owner-visible reconciliation are implemented. Live household source inventory and completeness evidence remain open.
- Validate the source account, explicit date range, bounded opaque order IDs, and evidence references before comparing two order-ID sets. Return both missing and unexpected IDs. A matching set is `inventoryState: "matched"`; `sourceCoverage` remains `unknown` because one supplied expected list does not prove the retailer/source returned every account, member, period, or order.
- Keep incomplete ranges, absent expected inventories, or absent evidence `unverified`. Reject invalid dates and malformed/unbounded identifiers instead of allowing a misleading complete state.
- The owner selects an active Gmail-to-Amazon account mapping and a clean private Amazon archive. The server derives the expected order set and observed date range from the archive; the client cannot type or replace either. Persist immutable encrypted detail and idempotency evidence; expose only the compact result until the owner asks to view exact differences.
- Rationale: an imported list can exactly match an incomplete report. Exact ID equality is a useful gap detector, not proof of complete source acquisition. Deriving inventory inputs from the retained archive keeps the comparison reviewable without turning daily purchase capture into manual entry.
- Evidence: `T-PR025-COVERAGE-01/02/03`, `T-PL054-COVERAGE-01/02`, `tests/platform/gmail-oauth.test.mjs`, `tests/e2e/gmail-import-review.spec.mjs`, `design/IMPLEMENTATION-PATTERNS.md`, and `evidence/implementation/coverage-reconciliation/`. All test sources are synthetic; no household inventory has been imported.

## ADR-039: Routine order capture is authorized automation with owner-assisted gaps

- Status: accepted for engineering direction; household source qualification remains open.
- Use opt-in, read-only Gmail polling and the source owner's narrowly selected search as the continuing no-cost order-message feed. When separately enabled, supported messages can create an encrypted, private, unverified pending review after exact-source re-fetch and a fresh clean local scan. The user does not enter the same routine order facts every day.
- Use imported Amazon history only as an optional backfill and discrepancy check. It does not serve as a daily logging workflow, a live Amazon API, or proof that the archive is complete. Unsupported messages, missing item facts, source gaps, and account/source ambiguity remain explicit exceptions for owner-assisted resolution.
- Keep external financial and merchant operations out of the worker. It may prepare, correlate and reconcile evidence under exact identity and idempotency rules, but never place orders, initiate a return, choose or submit a drop-off, send mail, transfer rewards, close a card, or alter issuer/merchant records.
- Rationale: automate repeated acquisition and deterministic reconciliation as far as authorized sources allow, while retaining owner review for ambiguous evidence and keeping live coverage claims bounded to evidence.
- Evidence: ADR-005, `PL038` automatic Gmail purchase reviews, `PL039` cursor, `PL041` source retention, `T-PL054-COVERAGE-01/02`, and the implementation evidence under `evidence/implementation/coverage-reconciliation/`. Google authorization, mailbox access, Amazon/issuer coverage, household onboarding and real-device operation have not been qualified.

## ADR-040: Nova overview and empty states use information-led dividers

- Status: accepted for the shared Nova shell; rendered qualification is in progress.
- Present generic no-record states directly on the page grid with a constrained desktop reading measure, divider rules, one concise source-coverage line, and one next action. On phones, use the full content width and stack the action with a 44px target. Keep nested rounded cards for dense, related workspaces where the boundary helps users act safely.
- Render the overview measures as one responsive definition list with shared separators, not individual metric cards. Show a return lifecycle as item decision, merchant authorization, package acceptance, and refund posting, each with a source-specific missing state.
- Preserve `Unknown` and unavailable measures as facts about evidence. Never fill an empty area with inferred money, eligibility, return timing, merchant state, or decorative animation.
- Rationale: a household landing page should make source gaps and the next safe action legible without repeating a template of empty cards or occupying a wide screen with a narrow message.
- Evidence: `design/IMPLEMENTATION-PATTERNS.md`, `tests/e2e/screen-contracts.spec.ts`, `evidence/implementation/automatic-order-attribution/visual-route-matrix-final.log`, and the four-profile route screenshots in `evidence/screenshots/`.

## ADR-041: Phone checkbox interactions target the visible label and control

- Status: accepted; one WebKit phone path verified after fixing the browser interaction harness. Remaining four-profile qualification is in progress.
- Keep the native checkbox and accessible label. On phone layouts, make the surrounding label a minimum 44px touch target. Pointer-based E2E checks first tap the checkbox position through its enclosing label, then tap the native checkbox itself only if the first real tap did not change checked state. This preserves actual touch interaction and covers nested label markup. Desktop Chromium/WebKit continue to exercise their native checkbox/keyboard paths.
- Apply the target size to Gmail consent rows, wallet confirmations, household share approvals and package selection. Keep focus and checked state on the actual input; label tapping must update the same controlled state.
- Rationale: WebKit iPhone emulation showed that clicking the tiny native input can miss even when the row is visibly in view. The full labeled row is the intended user control, is easier to reach one-handed, and keeps the mobile test on a genuine pointer path.
- Evidence: `tests/helpers/activate-control.ts`, `tests/e2e/gmail-disclosure.spec.ts`, `evidence/implementation/automatic-order-attribution/webkit-mobile-disclosure-tap-label.log`, `evidence/implementation/automatic-order-attribution/webkit-mobile-touch-target-recheck.log`, and `evidence/implementation/automatic-order-attribution/webkit-mobile-wallet-closure-touch-recheck.log`. The label target alone did not toggle the closure checkbox in phone WebKit emulation; tapping the native control after verifying the first tap had no effect passed that journey. Full four-profile interaction qualification is still open.

## ADR-042: In-page targets reserve space beneath sticky navigation

- Status: accepted; the four-profile archive comparison and trip-plan interactions pass, and the WebKit desktop focus baseline has been refreshed without changing pixel thresholds.
- Give the Amazon archive comparison section explicit block scroll margins so browser-driven anchor and screenshot scrolling do not place its first fields beneath sticky chrome. Keep viewport screenshots after interactions and compare the section baseline with platform-specific snapshots; do not broaden the pixel threshold to tolerate obscured controls.
- Rationale: the route screenshot exposed the integrations header over the archive selector when the full section was brought into view. The rendered phone form must stay legible while it is targeted and scrolled; sticky chrome is part of the viewport, not a reason to hide content.
- Evidence: `.source-coverage` in `apps/web/app/globals.css`, the long-section target rule in `design/IMPLEMENTATION-PATTERNS.md`, and `evidence/implementation/automatic-order-attribution/ux-focused-baseline-refresh.log`.

## ADR-043: Keep empty-state status and visual evidence contextual

- Status: accepted; generic route empty states no longer repeat an unqualified source-coverage footer. Phone action visibility and the compact coverage surfaces pass in Chromium and WebKit desktop/mobile emulation.
- Show an empty screen's own state and next action without adding the same global “coverage unknown” sentence to every route. Keep freshness, provenance, coverage limits, and external-action boundaries next to the data or decision they qualify.
- Make phone scroll behavior part of the design contract: primary targets must scroll fully above fixed navigation, and bounds must verify non-overlap after scrolling.
- Use route-level screenshots for the actual viewport and component-level baselines for long, decision-specific sections. Do not capture sticky navigation as incidental pixels in an entire long section or loosen screenshot thresholds to accommodate occlusion.
- Rationale: repeating one source statement across unrelated screens makes it harder to find the relevant uncertainty; screenshotting a tall section at once confuses viewport chrome with the component's composition.
- Evidence: `tests/e2e/screen-contracts.spec.ts`, `tests/e2e/gmail-import-review.spec.mjs`, `tests/helpers/activate-control.ts`, and `evidence/implementation/automatic-order-attribution/ux-focused-baseline-refresh.log`, `mobile-viewport-ux-contract.log`.

## ADR-044: Make automatic intake primary and one-time files explicit backfill

- Status: accepted; four-profile rendered and interaction checks pass for the updated inbox.
- Lead Import Inbox with scheduled, owner-authorized Gmail intake. Supported order, delivery, return, and refund emails become private review drafts; uncertain matches remain owner work, and source coverage/eligibility remains unknown without exact evidence. The CTA leads to current authorization status and does not imply a configured provider.
- Keep the Amazon ZIP/CSV parser available as a one-time backfill in a native keyboard-operable disclosure. Preserve the private scan, preview, owner review, retention, and coverage behavior. Do not present upload as daily capture or ask owners to re-enter routine order facts.
- Rationale: routine household operation should follow the authorized automation path; file import remains a backfill for historical evidence or source gaps without dominating the screen or implying a live connection.
- Evidence: `tests/e2e/private-imports.spec.mjs`, `tests/e2e/screen-contracts.spec.ts`, and the four-profile logs under `evidence/implementation/automatic-order-attribution/`.

## ADR-045: Keep empty archive history content-sized and divider-led

- Status: accepted; the final empty inbox state is checked in all four Chromium/WebKit desktop and phone profiles and captured with the required route screens.
- Present the optional one-time archive history as a compact section separated by a rule. Remove the extra rounded card, repeated privacy sentence, and large empty-region minimum height; keep the refresh control and any populated records in the same section.
- Rationale: continuous authorized intake is the primary household workflow. An empty one-time backfill history is secondary context and should not occupy a large blank panel or compete visually with source setup.
- Evidence: `tests/e2e/screen-contracts.spec.ts`, `evidence/implementation/automatic-order-attribution/route-screenshots-after-divider-final.log`, and `evidence/screenshots/inbox-{chromium,webkit}-{desktop,mobile}.png`.

## ADR-046: Archive history is one row per import batch

- Status: accepted; the owner-scoped API now selects one deterministic artifact for the batch summary and the multi-artifact regression passes across the browser matrix.
- Group source evidence by its logical import batch in archive history so multiple artifacts do not create duplicate UI rows or React keys. Select the newest artifact by `captured_at`, then artifact ID for a stable tie-break, and require the artifact entity to remain active and owned by the same household principal.
- Rationale: a batch is the owner's archive-import action. Evidence joins can legitimately multiply the underlying artifact records; the summary collection must preserve one stable identity per batch while keeping source visibility private and deterministic.
- Evidence: `apps/web/lib/import-http.ts`, `tests/helpers/import-artifact-fixture.mjs`, `tests/e2e/private-imports.spec.mjs`, and `evidence/implementation/automatic-order-attribution/full-e2e-import-history-dedup-final.log`.

## ADR-047: Create owner review obligations from unresolved item timing

- Status: accepted; transactional repository tests and four-profile rendered browser journeys verify confirmation, explicit keep, subsequent return, exact-item review and absence of fabricated deadlines.
- When an owner confirms an imported order, atomically create an idempotent action for every item whose return timing is unknown, unverified, stale or disputed. Store no `due_ref` and do not create a calendar deadline until a qualified exact date is confirmed. Keep closes the currently open action while retaining transition history; a later return/exchange opens a new versioned action.
- Rationale: imported records should enter the work queue automatically without implying an unknown retailer rule. Owner decisions should make the queue relevant while preserving evidence history.
- Evidence: `packages/modules/purchases/repository.mjs`, `packages/platform/actions/index.mjs`, migration `0031_purchase_deadline_review_state.sql`, `tests/purchases/repository.test.mjs`, `tests/e2e/purchase-returns.spec.mjs`, and `evidence/implementation/purchase-deadline-review/`.

## ADR-048: Schedule return-choice reminders only from exact confirmed evidence

- Status: accepted for the engineering increment; automatic source coverage and live deadline qualification remain open.
- The persistent worker may create an owner-private “decide whether to return” action three calendar days before an exact item return date only when the normalized import says `confirmed`, cites the same clean retained owner-private source artifact, the order is owner-confirmed, and the item remains undecided. Unknown, stale, disputed, unverified, and owner-asserted dates never enter this countdown path.
- Store the source return date and internal action date as separate date-only deadline obligations. The internal buffer is a deterministic three-calendar-day policy (`return-decision-buffer-v1:3d`), not a claim about a merchant return window, shipping method, eligibility or drop-off. Do not send push notifications without the existing explicit opt-in and valid scheduling context.
- Worker replay creates at most one reminder per item/source-date/evidence tuple; explicit keep, return or exchange decisions dismiss an open reminder while retaining the transition history. There are no merchant or financial mutations.
- The action projection uses system-defined titles rather than owner-entered labels, because labels can contain private details. The UI places “Decide by” first, shows the exact source date and buffer second, and links to the exact item.
- Evidence: repository tests cover an independent Dec 20 → Dec 17 oracle, unverified-date exclusion, idempotent replay and decision dismissal; Playwright covers Chromium/WebKit desktop/phone from inbox to item. All fixtures are synthetic. Existing live adapters do not currently establish these confirmed dates, so this capability is not evidence of household date coverage.

## ADR-049: Keep Amazon and Gmail automation within verified source boundaries

- Status: accepted as an engineering constraint; Amazon customer-feed availability and Google policy qualification remain unresolved external gates.
- The official Amazon Selling Partner API material describes seller/vendor operations and seller order management. Do not interpret SP-API as access to a household buyer's own Amazon order history. Until an authorized consumer source is established, keep Amazon mail/import/account-review paths explicit and source coverage `unknown`; never scrape account pages or store retailer credentials.
- Keep Gmail read-only and optional. Google's `gmail.readonly` scope is restricted, server storage/transmission can require a security assessment, and the permitted-use policy must fit this app's complete order/return/refund/finance purpose. Package-delivery tracking is an approved-use example, not blanket approval for all Family OS processing. Personal OAuth mode is limited to its creator account and cannot serve a multi-account household; Testing tokens expire after seven days for restricted scopes. Do not claim policy approval or stable family OAuth until the actual app/use, audience and security requirements are resolved.
- No verified no-cost source currently covers every consumer Amazon order, issuer transaction/refund, merchant eligibility/method, or receipt. Maximize event-driven ingestion only within authorized sources and retain explicit owner-assisted fallbacks for evidence gaps.
- Rationale: the user's automation-first requirement does not authorize unsupported endpoints, broader mailbox access, credential storage, or false source-coverage claims. A precise capability boundary is required before a family can rely on automated purchase and financial records.
- Evidence: `evidence/source-research/2026-11-29-automatic-intake-boundaries.md`, `evidence/implementation/gmail-oauth/qualification.md`, `evidence/source-register.csv`; sources linked in the research note.

## ADR-050: Reset Return Mode to its phone handoff entry point

- Status: accepted; production Chromium/WebKit desktop and phone journeys verify the back action remains in the first viewport.
- On Return Mode entry, reset document scroll to the start of the exact one-package handoff. A phone tap on the trip's lower-page package link can otherwise preserve its former scroll offset and hide the only in-screen way back.
- Keep this behavior scoped to Return Mode; do not globally change browser scroll restoration for other workflows.
- Rationale: this screen removes global navigation and is intended for one-handed label/QR presentation. The back action must be visible when the imported artifact opens, not merely present elsewhere in the document.
- Evidence: `apps/web/components/purchases/return-trip-workspace.tsx`, the viewport assertion in `tests/e2e/purchase-returns.spec.mjs`, `evidence/implementation/purchase-return-reminders/return-mode-scroll-e2e.log`, and the refreshed `evidence/screens/purchase-return-synthetic-qr-*.png` captures. Fixtures are synthetic and do not establish merchant authorization.

## ADR-051: Back off only the idle worker poll

- Status: accepted for the persistent local worker; multi-worker SQLite contention still requires separate qualification.
- When no job is queued, wait five seconds before the next scheduler tick. Consume queued work immediately without the idle delay. Keep the Gmail provider's separate one-minute polling claim unchanged.
- Rationale: per-second idle health writes can add unnecessary SQLite writer contention for a private single-host service. A bounded five-second idle interval preserves liveness while lowering idle database churn; it does not make provider ingestion instantaneous or guarantee a source polling rate.
- Evidence: apps/worker/index.mjs, the 323/323 zero-skip unit suite in evidence/implementation/purchase-return-reminders/return-mode-scroll-unit.log, and the full sequential production browser matrix at evidence/implementation/purchase-return-reminders/return-mode-scroll-final-full-e2e.log. A prior two-worker run exposed SQLITE_BUSY_SNAPSHOT and has not been requalified after this interval change.

## ADR-052: Keep RFC message identifiers inside encrypted email previews

- Status: accepted for the automatic authorized-Gmail preview path; Gmail scope qualification and live-source verification remain open.
- Preserve direct `Message-ID`, `In-Reply-To`, `References`, and original identifiers from recognized forwarded-header blocks as bounded, provenance-linked unverified facts. Do not copy RFC identifiers into plaintext source columns, routine import lists, logs, or household-shared projections. Do not use them for sender authentication, source coverage, or provider-message idempotency.
- Unfold RFC continuation lines before parsing recognized forwarded-header blocks. Validate dot-atom components, cap each identifier-list field at 65,536 characters before tokenization, and preserve malformed, duplicate, absent, omitted, and truncated states as unknown or partial. The owner may inspect values only after opening the private message preview; the disclosure distinguishes absent fields from present-but-unusable or incomplete ones.
- Rationale: original identifiers can help trace forwarded order evidence, but spoofable headers and body text cannot establish a message source or merchant event. The encrypted preview already has owner scope and source provenance, so no new plaintext storage or canonical purchase effect is needed.
- Evidence: `T-PR006`, the production four-profile interaction and screenshot manifest in `evidence/implementation/automatic-email-identifiers/`, and `design/IMPLEMENTATION-PATTERNS.md`. The independent audit's folded-header, malformed-dot-atom, parser-bound, and visible-uncertainty findings were fixed and covered by the final suite.

## ADR-053: Reopen payment and return work together after a refund reversal

- Status: accepted for the synthetic, owner-private refund reversal workflow; live issuer/merchant event coverage remains unqualified.
- Persist the payment reconciliation action and the affected item review atomically with a refund reversal observation. Derive stable action keys from the private source transaction identity and evidence reference so replay does not duplicate work.
- Keep both due dates unknown unless an exact source-backed date exists. Link the payment task to refund reconciliation and the item task to its exact order item. Do not submit a bank or merchant action from this projection.
- Rationale: a reversed cash recovery restores bonus spend and reopens the refund obligation, while also making item disposition relevant again. One event should not leave either side of the household workflow silently resolved.
- Evidence: `T-CX040`, `evidence/implementation/cx040-refund-reversal/`, and the event-generated recovery pattern in `design/IMPLEMENTATION-PATTERNS.md`.

## ADR-054: Keep closed-card issuer follow-up explicitly manual

- Status: accepted for the owner-private, unresolved-refund history path; live issuer coverage remains unqualified.
- Allow the owner to record bounded contact facts against an unresolved refund linked to a closed card. Encrypt all event metadata and note content under owner/refund/event-bound context; store no financial or retailer credentials. Append-only history does not change refund balances, issuer eligibility, card lifecycle or bonus state.
- A future plan is recorded as a note only. Do not create or claim a reminder until a durable action, due date and worker path exist. Show this distinction beside the form and saved event.
- Reject credential and labeled account/member/card data, reset fields after save, and apply only the newest refresh response. Return only the latest 10 events in the closure workspace; load earlier history through an owner/refund-scoped keyset cursor in batches of 20. Preserve the full append-only history while bounding each response and initial render.
- Rationale: the source is not connected, so the owner needs a private way to track their own work without creating false issuer verification or an implied scheduled reminder.
- Evidence: `T-PR139`, `evidence/implementation/issuer-refund-followups/`, a 53-event cursor traversal, and production Chromium/WebKit desktop/mobile screenshots. All data is synthetic.

## ADR-055: Recover unavailable return artifacts at the source workflow

- Status: accepted; production Chromium/WebKit desktop and phone-emulation journeys verify the unavailable-artifact recovery link.
- When Return Mode cannot open its exact private original label or QR, offer a direct route back to the return evidence workspace. The link exposes no substitute artifact and does not claim that merchant authorization or drop-off eligibility exists.
- Rationale: a safe failure state needs a useful next step. Sending the owner back to trip planning alone hides the return-case evidence needed to resolve a missing or stale artifact.
- Evidence: PR098/PR101 production browser flow and `evidence/screens/purchase-return-mode-*.png`; synthetic data only.

## ADR-056: Use one-column bonus entry on phones

- Status: accepted; production browser assertions cover narrow mobile widths and desktop three-column entry.
- Use full-width controls for welcome-offer terms and activity entry on phone viewports, preserving the three-column desktop composition. This prevents important amounts and source references from becoming squeezed into half-width fields.
- Rationale: offer forms contain exact money, dates, and provenance; their reading and input order should stay unambiguous on touch screens.
- Evidence: W-T-R067 production four-profile form test and `evidence/screens/wallet-bonus-form-*.png`; synthetic data only.

## ADR-057: Put connected records and exceptions ahead of owner-entered fallback

- Status: accepted for wallet analytics and source-driven workspaces; it does not claim a connected bank or issuer feed.
- Lead with records actually imported from an authorized source, their source coverage and freshness, and the work the owner needs to review. Keep transcription and manual correction collapsed as explicit owner-assisted exceptions. Render a failed load as unavailable and label retained records stale; never present either as an empty source history.
- Give disconnected or incomplete source status a direct path to source coverage. Preserve the owner-entered path for valid exceptions and authorized statements, but do not use it as the normal route for purchase, return, refund, or wallet activity.
- Rationale: Family OS is an automation system. Making a form the first task both misrepresents current source capability and shifts avoidable bookkeeping to the household. The UI must also say when automation is not connected or cannot safely determine a fact.
- Evidence: `apps/web/components/wallet-ledger.tsx`, `apps/web/components/wallet-bonus-center.tsx`, `tests/e2e/wallet-ledger.spec.mjs`, `tests/e2e/wallet-bonuses.spec.ts`, `evidence/logs/wallet-source-first-production-e2e-final.log`, and four-profile rendered captures in `evidence/screens/`. All records are synthetic.

## ADR-058: Use a divider-led wallet record workspace

- Status: accepted for Benefits and Rewards; wallet source integration and data coverage remain unqualified.
- Keep related source status, owner-assisted exception entry, account records, and empty collections in one continuous workspace. Use section dividers for scan structure and reserve bordered cards for independent tasks or objects.
- On phones, stack supporting copy and its secondary action; do not let flex shrink force a label onto two lines or squeeze explanatory text into a narrow column. Preserve a single-line action label and a minimum 44px touch target.
- Keep source coverage explicitly unknown until a qualified provider is connected; shortened copy must retain the source noun so both the owner and route contract can identify what is unknown.
- Rationale: repeated card shells obscured the relationship between source state, fallback entry, and the ledger. On phones, row-composed headings compressed readable text despite adequate overall viewport width.
- Evidence: `tests/e2e/wallet-benefits.spec.mjs`, `tests/e2e/wallet-rewards.spec.mjs`, screenshot baselines under `tests/e2e/wallet-{benefits,rewards}.spec.mjs-snapshots/`, `evidence/screens/wallet-benefit-overview-*.png`, `evidence/screens/wallet-rewards-overview-*.png`, and `evidence/logs/source-first-wallet-45-screen-captures-final.log`. All records are synthetic.

## ADR-059: Parse imported evidence in a restricted child process

- Status: implemented for the current import adapters; kernel-enforced memory limits, production capacity and cross-platform qualification remain open.
- Run Amazon archive, owner CSV, statement preview and authorized Gmail EML parsers in a Node 26 permission-mode child process. The parser receives only a bounded request header and source bytes; its environment excludes application secrets, and the process has no network, write, child-process or worker-thread permission. Filesystem read permission is restricted to the parser modules and pinned `node_modules` tree.
- Enforce the existing 25 MiB source cap, 16 KiB metadata cap, 256 MiB output cap, 640 MiB V8 old-space cap, 1 GiB sampled RSS ceiling, 30-second wall deadline, two active parser children and a bounded wait queue. An RSS breach or resource-monitor failure terminates the parser. The sampled RSS check is a supervisor guard, not an OS kernel `rlimit`; deployment owners must still configure host memory limits.
- Accept only operation/MIME pairs that have a parser: Amazon archives as ZIP, owner order maps as CSV, Gmail as EML, and statement previews as CSV/OFX/PDF/EML. The web upload route currently accepts only ZIP and CSV; Gmail messages enter only through its owner-authorized read-only connector. Unsupported file types remain rejected.
- No new package or service was added. Existing parsers retain their pinned versions and licenses. The browser/API processes never receive parser stdout/stderr logs or provider credentials.
- Evidence: `packages/platform/importers/process.mjs`, `packages/platform/importers/parser-child.mjs`, `tests/platform/parser-process.test.mjs` (including deterministic timeout, RSS, resource-monitor, queue and capacity fault injection), scanner-qualified import browser tests, and `evidence/implementation/platform/parser-process/README.md`.

## ADR-060: Make the empty Orders workspace source-first

- Status: accepted; live mailbox connection and order coverage remain unqualified.
- When no imported order reviews exist, direct the owner to authorized read-only email intake as the primary path and keep an archive upload as an explicit one-time backfill. Preserve unknown source coverage and avoid suggesting that an empty local review list proves there were no household orders.
- Treat a failed private review query as unavailable, with an owner-visible retry. Do not render an empty result or coverage conclusion while the query failed.
- Rationale: the prior empty state made file transcription the first instruction, which contradicted the application's automation goal. The separate failure state prevents missing data from looking like a clean empty household.
- Evidence: `apps/web/components/purchase-orders.tsx`, `apps/web/components/import-inbox.tsx`, `tests/e2e/purchase-orders-empty.spec.mjs`, `evidence/implementation/design-refinement/orders-empty-production-e2e.log`, and the verified production screenshots. All evidence uses synthetic data.

## ADR-061: Make automation health visible without widening access

- Status: implemented locally; household source qualification and the release audit remain open.
- Put worker heartbeat, owner-scoped queue counts, source status/last-success times, encrypted evidence totals and local volume capacity at the top of Integrations. A missing heartbeat is distinct from stopped, stale, clock-skewed and running states; a 30-second boundary is used because the private production worker normally ticks every five seconds.
- Restrict the health endpoint to the selected household owner. Scope jobs, connector rows and evidence to both household and owner so a household dashboard does not summarize another member's private source work. Return no IDs, source names supplied by accounts, filenames, paths, payloads or credentials. Use no-store and nosniff response headers.
- Reuse recorded Gmail read timestamps and generic connector sync timestamps. Keep coverage `unknown` regardless of successful polling, because a provider read alone does not establish completeness. Unknown filesystem statistics remain unknown rather than zero.
- Rationale: background automation must be observable to its owner; aggregate views must not bypass household record-sharing boundaries or turn process liveness into a source completeness claim.
- Evidence: `packages/platform/runtime/system-health.mjs`, `apps/web/lib/system-health-http.ts`, `/integrations`, `tests/platform/system-health.test.mjs`, `tests/e2e/system-health.spec.mjs`, and `evidence/implementation/platform/system-health/`. Browser data are synthetic.

## ADR-062: Extend Gmail event opt-in for carrier return receipts

- Status: accepted for unverified, owner-private receipt evidence only; carrier coverage and household qualification remain open.
- Add a separate `gmail-readonly-data-use-v4` consent version before retaining carrier return drop-off receipts. Existing v3 connections do not continue under the expanded processing scope; the owner must reconnect and opt in again.
- Reuse the existing read-only Gmail source, encrypted preview, bounded poller, sensitive-content rejection, clean local scanner and owner-private artifact storage. Add no new service or paid dependency. Default the query to Gmail Purchases plus selected common merchant/carrier senders, while allowing the owner to edit it.
- Extract only explicit receipt text and labels; require an explicit timezone on timestamps and keep ambiguous values unknown. Do not infer sender authenticity, package identity, acceptance state, source coverage, or any canonical return/refund effect.
- Rationale: families need receipt evidence to flow into the app without manual re-entry, but an email body is not a carrier API or trustworthy proof of a physical handoff. A disclosure version bump and private evidence preview add automation without broadening v3 consent silently.
- Evidence: migration `0034_gmail_return_receipt_disclosure.sql`, parser and worker tests labeled PR112, four-profile E2E, and `evidence/implementation/gmail-return-receipts/`.

## ADR-063: Correlate Gmail return receipt candidates without advancing package state

- Status: implemented for a synthetic, owner-private, exact same-source candidate; sender, package handoff and household qualification remain unverified.
- After authorized receipt ingestion, compare its exact order reference against a private order and its return intent/package. Compare tracking only from the encrypted, same-source values. Store the relation as `matched_unverified` or `tracking_mismatch`; missing or ambiguous details stay unresolved.
- A definite mismatch creates one idempotent owner-only Action inbox task. Revoke of the account mapping detaches the link and dismisses the task. The correlation never advances the return package, asserts physical carrier acceptance, updates refund or wallet state, or treats a task acknowledgment as evidence.
- Rationale: an email receipt can help an owner find the correct return without requiring manual re-entry, while a mismatch must not silently attach evidence to the wrong package or simulate a carrier scan.
- Evidence: migration `0035_gmail_return_package_correlation.sql`, repository/worker logic, `T-PR115-GMAIL-RECEIPT-PACKAGE-01`, four-profile browser flow in `tests/e2e/gmail-import-review.spec.mjs`, and `evidence/implementation/gmail-return-receipts/`.

## ADR-064: Keep Amazon Data Portability optional and region-gated

- Status: accepted as a future optional adapter candidate; not implemented or live-qualified.
- Amazon documents physical order and return scopes through Amazon Data Portability, but its current listed marketplace coverage is Belgium, France, Germany, Ireland, Italy, the Netherlands, Poland, Spain and Sweden. The United States is not listed. The documented service requires an application identity/security assessment and Amazon allowlisting; reviewed public docs do not establish zero cost.
- Keep the active US household route on owner-authorized email plus explicit fallback until a permitted, authorized and coverage-reconcilable US source is established. If regional support is later built, require eligible-region checks, exact official schemas, async query idempotency, notification endpoint security, cost qualification and customer/date/scope reconciliation before claiming coverage. Never substitute seller APIs or browser scraping for buyer data.
- Rationale: source automation should be maximized when it is permitted and regionally available, but this route cannot presently satisfy the household's US coverage requirement or the no-mandatory-paid-dependency rule.
- Evidence: `evidence/source-research/2026-11-30-amazon-data-portability.md`; official Amazon overview, physical-order/return scope, security-assessment, allowlisting and query lifecycle documentation.

## ADR-065: Let each household account holder authorize their own Gmail source

- Status: superseded by ADR-066. Its owner/member privacy boundary remains in force.
- Permit active household owners and members to start, inspect, poll, map, and revoke only sources whose `owner_id` is their own. Keep read-only roles unable to connect. Owner/admin status alone does not expose another member's message, credentials, imports, Amazon label, or correlation.
- Keep worker, private-storage, and household-wide health aggregates owner-only. Resolve the signed-in role before the client requests that endpoint; render one quiet privacy note for members, while retaining the route's server-side check.
- Rationale: the source belongs to the account holder whose mailbox consent is being granted. A single household-owner mailbox cannot satisfy automated ingestion for other authorized household members; each member needs a separate, least-privilege consent boundary.
- Evidence: `T-PL093-GMAIL-OAUTH-01`, `T-PL093-GMAIL-MEMBER-01`, four-profile production browser log and screenshots in `evidence/implementation/gmail-oauth/` and `evidence/screens/gmail-member-private-source-*.png`.

## ADR-066: Support multiple private Gmail sources without exposing mailbox identity

- Status: implemented locally; provider setup, source completeness and live qualification remain open.
- Permit multiple Gmail sources per active owner/member. Ask Google to select the account; use Gmail `users.getProfile` with the `fields=emailAddress` projection; normalize the returned address and store it only in the existing AES-GCM credential bundle. Compare it inside the account-holder/household boundary to reject duplicate grants and attempt revocation before returning. Never return the address in source status, render it, log it or export it. When a legacy connected source lacks an encrypted identity, block adding another until its account holder revokes and reconnects under the current disclosure.
- Remove the worker's role-owner filter in both internal Gmail scheduler and connector candidate query. An active member-owned source is eligible for polling under its own authorization; the owner remains unable to read that member's private records.
- Disclosure v5 names this retained profile field. Existing v4 receipts stay unchanged, and SQL guards require v5 for new account mappings, automatic review/evidence processing and package correlation. Google `gmail.readonly` remains a restricted scope and its purpose/security approval is not established.
- Rationale: a household can have several order mailboxes per person, but duplicate connection and cross-account disclosure would undermine automated ingestion and source privacy. Keeping identity only as encrypted private deduplication input permits independent feeds without sharing mailbox addresses.
- Evidence: `T-PL093-GMAIL-MULTI-ACCOUNT-01/02`, member worker assertions in `T-PL093-GMAIL-OAUTH-01` and `T-PL038-GMAIL-WORKER-02`, migration `0036_gmail_profile_identity_disclosure.sql`, `evidence/implementation/gmail-oauth/multi-account-and-member-worker.md`, and the viewport/status/consent screenshots in `evidence/screens/gmail-multi-account-{ui,sources}-*.png` and `gmail-order-auto-consent-*.png`. All provider identities are synthetic.

## ADR-069: Link authorized mailbox evidence only through an owner-entered account label

- Status: implemented locally for exact-reference order and receipt candidates; identity, sender authenticity, source coverage, and household qualification remain unverified.
- Permit cross-provider matching between owner-private Gmail and Outlook sources only when the account holder explicitly assigns both active source mappings the same Amazon account label. Normalize only surrounding whitespace and case for the comparison; do not infer identity from mailbox addresses, sender domains, shared household membership, or matching message content. Require both providers' current order/evidence consent, both active source mappings, exact order reference, and clean retained artifacts.
- Correlate only review/evidence candidates. Matching creates no order, confirms no item/deadline/return/refund event, does not advance package state, and has no wallet or merchant effect. A tracking mismatch stays unresolved and creates one idempotent owner-private Action. Revoking either mapping detaches cross-source associations and retires pending review tasks.
- Rationale: households may receive an order email in one mailbox and a carrier receipt in another. A deliberate, reversible owner mapping enables useful automatic linking while preserving uncertainty and avoiding address-based identity guesses.
- Evidence: migrations `0039_cross_mailbox_amazon_identity.sql` and `0040_outlook_mapping_revocation_paths.sql`; cross-provider repository, worker, revocation and private-read assertions in the Gmail/Graph suites; rendered grouped receipt timeline in `tests/e2e/gmail-import-review.spec.mjs`; current focused tests and strict dev/production browser logs in `evidence/logs/cross-mailbox-ui-*`. All data and provider responses are synthetic.

## ADR-070: Revoke Outlook account mappings at every authorization boundary

- Status: implemented locally; synthetic engineering evidence only.
- Revoke an Outlook-to-Amazon owner label when source consent is revoked, the source account is disabled, or its connector enters revoked/blocked state. Let the existing mapping-state trigger detach linked Gmail/Outlook observations and dismiss the associated private review tasks in the same database transaction.
- Rationale: connector revocation is not limited to its UI flow. Household membership revocation and other source-management paths can revoke consent or disable an account directly; those paths must not leave an active account mapping or stale cross-mailbox link.
- Evidence: migration `0040_outlook_mapping_revocation_paths.sql`; test `T-PL093-OUTLOOK-06`; cross-provider mismatch denial in `T-PR004-GMAIL-CORRELATION-01`; read-only audit and resolution in `evidence/implementation/independent-readiness-audit/cross-mailbox-review-2026-12-01.md`.

## ADR-071: Group exact duplicate receipt observations for timeline reading

- Status: implemented locally; the stored source observations remain separate and unverified.
- On a private order timeline, show one visual receipt moment when multiple retained messages on that order have the same complete receipt values and confidence states. Keep each message's source label, capture time and evidence reference available in the expanded disclosure. Put shared unknown eligibility/method facts and the no-state-change boundary once after the source list.
- Do not group incomplete or differing observations, collapse database records, or infer package acceptance, source coverage, eligibility, return status, refund or Wallet effects from visual grouping.
- Rationale: a household may receive the same carrier receipt in more than one authorized mailbox. Repeating the same event obscures actual lifecycle changes; deleting provenance would weaken review and auditability.
- Evidence: `groupLifecycleObservations` in `apps/web/components/purchase-orders.tsx`; rendered assertions in `tests/e2e/gmail-import-review.spec.mjs`; strict development/production four-profile logs and screenshots in `evidence/implementation/gmail-return-receipts/`.

## ADR-072: Publish sanitized public source snapshots

- Status: public repo `https://github.com/kimhw8084/family-os-v2`, `main` commit `2b8c5cd`; refreshed snapshot verified after push on 2026-12-01.
- Publish from an isolated clone rather than connecting the linked engineering worktree directly to the public remote. Exclude both `.git` files and `.git/` directories, workstation evidence except reviewed source research and source register, private progress, credentials, runtime databases, logs, screenshots, and build output. Keep source, synthetic tests, binding design/requirements, reviewed source research, and the source register.
- Run a secret scan and user-specific path/account pattern scan over the prepared tree. Check the current public ref after pushing. The refreshed tree has zero findings; the initial single-commit history has four scanner generic-key hits reviewed as synthetic test identifiers, replaced in the current tree.
- Keep public README and status explicit that the project is incomplete and not ready for family records. Public source visibility does not mean the application is deployed, qualified, or open-licensed. Do not add a license grant without an owner decision.
- Rationale: fulfill the owner's public-repository request without publishing workstation identifiers or private engineering evidence. Future updates must be prepared from an isolated clone and reviewed before push; never rsync a linked worktree `.git` pointer into a staging repository.


## ADR-073: Qualify progressive releases without shrinking the full scope

- Status: scope map and scoped verifier implemented locally; no release has passed.
- Map each of the 971 frozen requirement IDs exactly once into R1 (794 daily-use requirements), R2 (142 maximum-automation requirements), or R3 (35 remaining full-scope requirements). R2 depends on R1; R3 depends on both R1 and R2. Deferred requirements remain open and visible.
- Keep `tools/verify-release.mjs` as the original full-release verifier. `tools/verify-scoped-release.mjs` checks only the selected scope plus required upstream releases; the R3 path invokes the original verifier. Neither verifier promotes evidence or waives a gate.
- Rationale: deliver the safest useful daily-use slice sooner without claiming the complete 971-ID application is qualified. The scope map is generated deterministically from the frozen register and policy; unknown IDs fail closed.
- Evidence: `qualification/release-scope.csv`, `qualification/release-gates.json`, `qualification/scoped-gate-status.json`, `tools/generate-release-scope.py`, `tools/verify-scoped-release.mjs`, and `tests/qualification/scoped-release.test.mjs`.

## ADR-074: Publish the current source as a reviewed feature branch

- Status: pushed to public `codex/family-os-r1-progressive`, commit `bb5982089e54e5a2c2fb01748c4d2515cb46a3dd`; public `main` remains unchanged.
- Prepare public updates from an isolated clone as required by ADR-072. Overlay current source and synthetic tests without deleting public-main-only source files. Exclude local progress and blockers, runtime/build data, logs, and evidence screenshots. Retain only the reviewed source research, source register, SBOM, design, and qualification policy artifacts.
- Rationale: the engineering checkout has a disconnected Git history relative to the existing public snapshot. Publishing a new branch avoids force-updating the owner's existing public main. This branch is source code only; it is not a deployment or release qualification.
- Evidence: staged build, strict typecheck, 389/389 unit tests, 971-ID scope validation, zero-finding staged secret scan, privacy-pattern scan, and GitHub ref verification after push.

## ADR-075: Publish the exact-ASIN delivery slice to the existing public feature branch

- Status: pushed to the public repository `kimhw8084/family-os-v2`, branch `codex/family-os-r1-progressive`, commit `dc09630e82eab2e4bf9faee7ec7be51694ad4ec2`; public `main` remains unchanged.
- Prepare from the isolated staging clone. Publish the reviewed implementation and synthetic tests, but keep workstation paths, private progress, live data, local logs, screenshots, build output and runtime state out of the snapshot.
- Validate the staged snapshot with strict typecheck, production build, focused unit and four-profile browser tests, diff checks, a secret scan, a user-path scan, and remote-ref verification before pushing.
- Rationale: fulfill the owner's request to publish current source while preserving the established public main branch and keeping release qualification distinct from source visibility.
- Evidence: `dc09630e82eab2e4bf9faee7ec7be51694ad4ec2`; 52 focused unit tests; PR029 E2E 4/4; typecheck and build exit 0; staged source leak/path scans clean; GitHub reports PUBLIC; `git ls-remote` matches the pushed commit.

## ADR-076: Keep issuer fee detections as owner-matched review candidates

- Status: implemented locally with synthetic evidence; R202 is `IMPLEMENTED_UNVERIFIED`, and no live issuer source is connected.
- Classify only explicit, posted positive credit-account descriptions as possible annual-fee candidates. Keep issuer observations outside the confirmed ledger. Use a member-scoped exact-observation read when opening Renewal review; do not infer a Family OS card from provider account name or masked suffix.
- Prefill the transaction amount only as an estimate. To confirm it as an account fee, the owner must choose a private active card and attest that the posted observation maps to that card and is the exact annual fee. The write path verifies the private source reference, descriptor signal, status, amount, currency, source label and observation date. A private observation reference is accepted only for annual-fee evidence and stays hidden behind a same-app source link in the UI.
- Rationale: an issuer transaction may be a fee, credit, reversal, adjustment or unrelated charge even when descriptions are explicit. The observation alone does not prove the Family OS card mapping, annual policy, fee waiver/refund, source completeness or renewal date. The workflow reduces manual transcription while preserving owner review and exact source provenance.
- Evidence: `packages/platform/connectors/plaid-transactions.mjs`; `apps/web/lib/plaid-http.ts`; `apps/web/lib/wallet-renewal-http.ts`; `packages/modules/wallet/src/renewal-workflow.ts`; `tests/platform/plaid-transactions.test.mjs`; `tests/wallet/eligibility-renewal-workflow.test.mjs`; `tests/e2e/wallet-transactions.spec.mjs`; `evidence/implementation/wallet/annual-fee-review-handoff.md`.


## ADR-077: Publish current source as a sanitized public branch

- Status: pushed to `kimhw8084/family-os-v2`, branch `codex/family-os-public-source-2026-12-01`, commit `7073a9b5cb737ffd99c53e9294ec4f0a359b6d95`; repository visibility is public and default `main` remains unchanged.
- Prepare the source update from an isolated clone of the existing public `main` because the engineering checkout has disconnected local history and a large dirty tree. Publish implementation, tests, requirements and qualification policy as a new branch; do not force-push or change the default branch.
- Exclude local runtime state, environment secrets, databases, private data, backups, raw logs, browser traces, local screenshots, test-output hashes and owner-local progress notes. Keep the public status explicit that no engineering release gates or live household qualification have passed.
- Rationale: fulfill the owner's public-source request without publishing local household/source material or implying readiness. Public source visibility is distinct from private deployment and family use.
- Evidence: [public source push record](evidence/implementation/public-source-push-2026-12-01.md); exact branch-tree Gitleaks scan 0 findings; diff check clean; remote ref SHA verified.


## ADR-078: Fast-forward public main using the sanitized source snapshot

- Status: pushed and remotely verified on 2026-12-01. Public `main` and `codex/family-os-public-source-2026-12-01` now point to `7073a9b5cb737ffd99c53e9294ec4f0a359b6d95`.
- The owner explicitly requested that GitHub `main` be kept current. For this update, only fast-forwarded the exact, previously secret-scanned snapshot from its known parent; did not publish the dirty engineering worktree.
- Future authorized public updates should be staged from a clean clone, include only reviewed source and necessary synthetic tests, exclude local logs, screenshots, household data, secrets and operational state, and pass privacy scans before updating `main`. Do not force-push. Keep public status explicit that source availability is not engineering or household qualification.
- Evidence: `evidence/implementation/public-source-push-2026-12-01.md`; remote `git ls-remote` matched both refs to the exact SHA after push. The local PR071 audit follow-up is not included in this snapshot.


## ADR-079: Repair and verify the sanitized public snapshot before updating main

- Status: pushed to public `main` at `641021180d617dbc19339a7e538805d0eb01baa7` and verified with `git ls-remote` on 2026-12-01.
- Prepare from the isolated public clone. The prior public snapshot had drifted from the frozen 638-row wallet register and root checksum inputs, and lacked the root checksum manifest. Restore those inputs byte-for-byte from the authoritative workspace; do not rewrite the public history. Sanitize workstation-specific paths in public commands/evidence notes and omit this run's local screenshots/logs.
- Before push, pass the frozen bundle check, 971-ID evidence ledger, diff check, staged-source Gitleaks scan and workstation-path scan. PL001 unit/browser/type checks were rerun on this exact source snapshot.
- Rationale: keep the owner's requested `main` updates fast-forward-only while preventing another source snapshot from silently changing the immutable requirements or publishing machine identifiers.
- Evidence: `evidence/implementation/public-source-push-2026-12-01.md`; 7/7 focused unit tests; 36/36 browser profile executions; typecheck, bundle, ledger, staged secret scan, path scan, and remote SHA verification passed. No release or household gate was promoted.


## ADR-080: Publish reviewed purchase safety and UX evidence through a sanitized fast-forward

- Status: pushed to public `main` at `eda07812046deb4a7ff0ee6360e58b73710e5d10` on 2026-12-01; `git ls-remote origin refs/heads/main` matched exactly.
- Stage from the isolated public clone. Publish only reviewed source, synthetic fixtures, and requirement-specific logs/screenshots. Do not publish the dirty engineering worktree, household data, runtime state, credentials, or workstation paths; do not force-push.
- This update adds explicit delivery-exception evidence, readable unknown reasons in the item return flow, retained-evidence and stale duplicate safeguards, and an E2E server PATH fix that keeps the Node 26 runner/runtime aligned.
- Qualification evidence on the exact public snapshot: purchase repository tests 21/21; focused browser tests 8/8 across Chromium/WebKit desktop/mobile; strict typecheck; 971-ID ledger and bundle checks; release-scope check; artifact hashes; staged Gitleaks 0 findings; workstation-path scan 0 findings.
- No requirement was promoted to `PASS_ENGINEERING`. R1 remains 208 `IMPLEMENTED_UNVERIFIED`, 586 `NOT_STARTED`, six gates open, 801 scoped verifier failures, and no release commit. Public source status is not a deployment or household qualification.
- Evidence: `evidence/implementation/public-source-push-2026-12-01.md`, `evidence/implementation/purchases/delivery-exception-event.md`, `evidence/implementation/purchases/return-date-case-slice.md`, and `evidence/logs/`.


## ADR-081: Show mailbox candidates before the manual return fallback

- Status: implemented and synthetically exercised; source/design/test artifacts were published to public `main` at `876e4191e56e72c68454a5305f6509e658618b61`. It does not change purchase facts, source authorization, or release status.
- Put item delivery, return deadline, and eligibility into a compact fact ledger. Show any exact-order mailbox date suggestion above owner-entered controls and keep its source, unverified status, and item-match uncertainty adjacent.
- Collapse the long retailer authorization form by default. A selected candidate may open and prefill the form, but dates remain owner-reviewed and canonical state remains unknown until separately validated and saved.
- Rationale: the family’s primary path should surface available authorized evidence before manual transcription; the fallback should not crowd out the item’s current facts. This reduces scanning and accidental trust without weakening confirmation or evidence boundaries.
- Evidence: `design/RETURN-WORKSPACE-INTERACTION.md`, `evidence/implementation/purchases/return-ux-refinement.md`, four-profile Chromium/WebKit screenshot captures, and `evidence/logs/pr029-return-progressive-disclosure-e2e.log`.


## ADR-082: Derive the home overview from existing scoped read APIs

- Status: implemented for R002 as a synthetic engineering slice; `IMPLEMENTED_UNVERIFIED`, not family-qualified.
- Compose the overview from the existing authenticated action inbox, private wallet-record page, and Gmail/Outlook/Plaid status endpoints. Keep reads uncached and preserve each endpoint's member/record permissions instead of adding a second data projection or duplicating domain writes.
- Report visible records and connection state only. Keep source completeness unknown until account/history reconciliation; show API failures as unavailable rather than zero. Do not derive financial value, dates, eligibility or external action from the summary layer.
- Rationale: the root screen should help a household act from durable records without adding data-entry burden or bypassing established module boundaries. Reusing scoped APIs keeps the home view current and lets source status remain honest.
- Evidence: `evidence/implementation/household-overview/qualification.md`, `tests/e2e/household-overview.spec.ts`, and the 16-execution Chromium/WebKit desktop/mobile run.
- The inspected mobile layout reflows the divider-led desktop summary into a one-column ledger and asserts no horizontal overflow; exact synthetic source and responsive evidence was fast-forwarded to public `main` at `f770b5355e3a69c8e35848056074aca6060dcce1`.


## ADR-083: Keep one route title in the phone app bar

- Status: accepted.
- Decision: on phone widths, show the Family OS home link and household chip in the sticky app bar; hide the desktop breadcrumb and route label there, leaving the route's page heading as its single title. Keep the home link at least 44px high and use Nova's `--focus` token for keyboard-visible focus. Desktop breadcrumb behavior stays intact.
- Rationale: a second copy of a short route title wastes scarce phone height and adds no navigation context. The brand link gives a stable home target while the visible household identity stays close to actions.
- Evidence: the rendered 390×58 header and four synthetic browser-profile checks are recorded in `evidence/logs/mobile-header-qualification.log`.
- Published in the sanitized fast-forward to public `main`: `ab2ed92589004ea5088892a995d1a835a3c27a87`. This decision changes no requirement status or live qualification.


## ADR-084: Clear a recovered order-load error without erasing action feedback

- Status: implemented and synthetically verified.
- When a successful purchase-review refresh follows a failed read, clear the generic `Could not load purchase reviews.` status while preserving any unrelated success or decision message. The empty workspace must not display both a recovered list and a stale load error.
- Keep the E2E outage active until the owner selects Retry. React development effects may issue more than one initial request, so a one-shot failure is nondeterministic and can hide the recovery state before the owner acts.
- Rationale: recovery status should match the current persisted read state and stay under explicit owner control, without discarding useful action feedback.
- Evidence: `apps/web/components/purchase-orders.tsx`, `tests/e2e/purchase-orders-empty.spec.mjs`, and `evidence/logs/r1-q3-purchase-orders-empty-verified-e2e.log`. This does not establish live source availability or release qualification.

## ADR-085: Anchor visual baselines to the viewport

- Status: accepted and verified synthetically.
- For long-page source coverage and Outlook setup captures, scroll the target to a stable integer viewport origin and take fixed viewport clips. Keep semantic/accessibility and geometry assertions exact; limit small pixel-difference tolerance to controls-heavy raster captures.
- Rationale: fractional long-page offsets and browser-native control rasterization caused one-pixel crops or antialiasing changes that were unrelated to the workflow. Stable crops preserve useful visual regression coverage without loosening functional assertions.
- Evidence: `tests/e2e/gmail-import-review.spec.mjs`, `tests/e2e/outlook-connector.spec.mjs`, their refreshed baselines, and the 56-execution public synthetic matrix at commit `2de1050e05a029065919d93d4f3a40225c32fbf0`.
- This test-capture decision changes no requirement status, source coverage, or release qualification.

## ADR-086: Keep financial workflow fixtures inside their exact household period

- Status: accepted and verified synthetically.
- Date-dependent E2E fixtures for allowance calculations derive their date in the benefit's recorded household timezone and current period. Outage tests keep a source failure active until the explicit retry action, rather than allowing duplicate initial reads to make the failure intermittent.
- Rationale: a current-period balance must not be asserted from a prior-month event, and recovery must remain under the owner's explicit retry action. These patterns test real runtime semantics without time-sensitive drift or a false recovery.
- Evidence: `tests/e2e/wallet-benefits.spec.mjs`, `tests/e2e/wallet-bonuses.spec.ts`, and the 164-execution synthetic browser matrix at public `main` commit `6be3503b5475b47cf01dd6f639860d6967b9756d`.
- This ADR changes no application behavior, requirement status, engineering gate, source coverage, or live qualification.

## ADR-087: Use prerequisite-led empty states across household workflows

- Status: accepted and verified synthetically.
- Date: 2026-12-01.
- Empty workspaces lead with the next available source setup and retain a free import fallback. Hide dependent lists and no-op actions until their prerequisites or owner records exist. Keep detailed owner-assisted forms behind native disclosures. Show source coverage and sync state in direct, readable language; never imply that disconnected sources are live.
- Calendar filter controls keep 44px touch targets on phone viewports. Desktop and mobile compositions are independently tested, including horizontal-overflow checks. Preserve established calculations, record provenance, ownership scope, and API behavior when refining presentation.
- Rationale: empty screens should reduce review effort and guide households toward automation, while unavailable sources and unknown data remain explicit.
- Evidence: rendered Chromium/WebKit desktop and mobile screenshots under `evidence/screens/`; Playwright tests `household-overview.spec.ts`, `actions-calendar.spec.ts`, `purchase-returns.spec.mjs`, `wallet-benefits.spec.mjs`, `wallet-rewards.spec.mjs`, and `wallet-eligibility-renewals.spec.ts`; 100/100 public four-profile browser executions and 416/416 public unit tests at code commit `6e88ad0be5f88682ec52222395d1174e74030769`.
- This decision changes no requirement status, source coverage, release gate, or live qualification.
- ADR-089 (2026-12-01): In CSS modules, reference shared global utilities with a literal class-token selector (or explicit global scope), not a locally rewritten `.button` class. Keep keyboard focus on the shared Nova `--focus` token. Record the focused interaction with a page-region screenshot so visual review includes the ring against its actual surface.

## ADR-090: Offer optional tailnet-only HTTPS for private phone access

- Status: implemented; synthetic command checks passed, live deployment not performed.
- Decision: provide an owner-invoked Tailscale Serve helper that proxies the production app from `127.0.0.1` to the host's matching HTTPS `.ts.net` name. Require a connected Tailscale CLI (1.52.0 or newer), a successful loopback login check, and no pre-existing Serve or Funnel routes. After configuration, verify that the requested `host:443` root handler alone proxies to the expected loopback port. Never configure Funnel. Keep the app's own authentication enabled and retain the existing private HTTPS path as the default deployment choice.
- Rationale: this gives an optional private phone-access path without binding the app to a LAN or public interface or adding a mandatory hosted service. Tailnet access depends on the owner-managed Tailscale control plane, and HTTPS hostnames can be disclosed through public Certificate Transparency records; the runbook calls out both facts.
- Evidence: `packages/platform/deploy/tailscale-serve.mjs`, `tools/serve-private-tailscale.mjs`, `scripts/serve-private-tailscale.sh`, and `tests/platform/tailscale-serve.test.mjs`. This does not establish private deployment, phone installation, TLS trust, notifications, backup recovery, or R1 qualification.


## ADR-091: Make R0 private controlled use the active delivery gate

- Status: accepted per the updated owner objective on 2026-12-02.
- Decision: finish the finite R0 acceptance checklist in qualification/R0-ACCEPTANCE.md and keep live readiness in qualification/r0-status.json. Preserve the original 971-ID requirements, wallet specification, and R1–R3 verifiers unchanged as deferred scope; do not use them as prerequisites for initial controlled household use.
- Rationale: the first household release needs a reliable authorized Amazon email path, real card data, working return/refund operations, a private persistent deployment, physical-device and notification checks, and a witnessed restore. Requiring every later provider or R1–R3 requirement before owner onboarding would unnecessarily defer these real-world checks.
- Guardrails: finish all locally possible work before one consolidated owner setup/authorization checklist. Synthetic coverage and browser emulation do not satisfy live gates. Seven-day observation starts after controlled use.
- Evidence: original root instructions are byte-preserved with hashes in evidence/specification/archive/; the original requirement and release-gate records remain untouched.

## ADR-092: Supervise the private macOS runtime with an owner-scoped LaunchAgent

- Status: implemented; local safety tests and a synthetic owner-host install/restart/removal drill passed. Household service configuration remains open.
- Decision: provide an opt-in per-user LaunchAgent that starts the existing private web-and-worker launcher at login and uses launchd restart behavior after process failure. Require a clean stable `main` checkout, Node 26.13+, a built app, and an owner-only environment file. The plist stores only the environment-file path and constrained `PATH`; credentials remain in the private file. Installation requires both the login endpoint and encrypted worker heartbeat. Removal unloads and waits for the runtime lock to clear, and leaves records, keys, and backups untouched.
- Limits: this does not run while the host sleeps or before user login, establish HTTPS, configure Tailscale, or qualify a physical device or real alert.
- Evidence: `packages/platform/deploy/macos-launch-agent.mjs`, `tools/manage-launch-agent.mjs`, `scripts/manage-launch-agent.sh`, and `tests/platform/macos-launch-agent.test.mjs`; host drill `evidence/implementation/deployment/owner-host-launchagent-smoke-2026-12-03.log`.

## ADR-093: Gate live providers on durable consent and explicit zero-cost eligibility

- Status: accepted; owner/provider qualification remains open.
- Decision: keep Gmail disconnected until the owner has established a sustainable OAuth consent configuration for the restricted `gmail.readonly` scope, checked the applicable verification/security-assessment policy, and verified refresh-token lifetime. Do not treat an external OAuth project left in Testing as durable; its refresh tokens expire after seven days. Use the optional Plaid Transactions Production adapter only when the owner confirms the free Trial, accepts its terms, and verifies remaining account-level item capacity. Never upgrade to a paid plan without a separate user instruction; remove the Item before any paid upgrade unless the owner authorizes ongoing subscription charges.
- Rationale: automatic family ingestion must survive provider token policies and avoid unexpected billing. A disconnected source, short-lived token, provider quota, or unknown coverage must remain visible instead of being presented as reliable automation.
- Evidence: current provider docs are linked in `RUNBOOK.md`; synthetic adapter and refresh-state tests are recorded in `qualification/r0-status.json`. No live provider credentials or account data were used.

## ADR-094: Schedule encrypted offline recovery on a separate owner volume

- Status: implemented and synthetic restore-verified; external volume installation and household-data recovery remain owner qualification.
- Decision: add an opt-in per-user macOS LaunchAgent that pauses only the supervised Family OS launcher, creates the existing encrypted archive on a separately mounted owner-only filesystem, verifies it by restoring to an isolated temporary directory, retains the newest 30 archives, and then confirms app and worker health. The service launcher waits on a private scheduler lock and reclaims only a confirmed dead owner. Keep one-time manual backup available.
- Rationale: R0 recovery needs a repeatable offline copy and a practiced rollback path without leaving SQLite or the worker active during a snapshot. Separate-volume enforcement and owner approval reduce the chance that a local failure or misplaced path destroys both working data and its backup.
- Guardrails: no credentials are stored in the LaunchAgent plist; no archive or private source data enters Git; the scheduled job does not submit external actions. The mounted destination identity remains pinned and is rechecked before writing and pruning. Raw keyring staging stays under the owner-protected encrypted data volume and dead-PID staging artifacts are cleaned on a later backup. Signal requests finish the active cleanup path; startup waits are bounded and unknown lock owners remain fail-closed. Missing volume, unsafe paths, unexpected lock owners, failed snapshots, or failed restore verification remain failures. This does not prove availability of the owner's physical volume, restore correctness for real household content, or a second device copy.
- Evidence: `packages/platform/backup/schedule-lock.mjs`, `packages/platform/backup/scheduled-runner.mjs`, `packages/platform/deploy/macos-backup-agent.mjs`, `tests/platform/scheduled-backup.test.mjs`, `tests/platform/macos-backup-agent.test.mjs`, `RUNBOOK.md`, and `qualification/r0-status.json`.

## ADR-095: Serialize backup runs with LaunchAgent changes

- Status: accepted and implemented on public `main`; independent backup-scheduling review found no findings in scope.
- Decision: scheduled backup runs and service/schedule LaunchAgent installs and removals acquire the same owner-only configuration guard. A run retains the guard through service recovery. A stale guard is never automatically unlinked; the owner inspects its PID and quarantines it only after confirming no Family OS operation is active.
- Rationale: serializing only removals left an install/remove race, while check-then-unlink stale cleanup could delete a replacement live guard. Fail-closed recovery preserves exclusive ownership without a non-atomic stale-lock cleanup path.
- Guardrails: the guard contains only the process ID and mode 0600. The run lock remains separate and destination checks still pin the backup filesystem identity. An ambiguous or stale guard blocks further manager operations until operator review.
- Evidence: `packages/platform/backup/schedule-lock.mjs`, `packages/platform/backup/scheduled-runner.mjs`, `tools/manage-backup-agent.mjs`, `tools/manage-launch-agent.mjs`, `tests/platform/scheduled-backup.test.mjs`, `evidence/implementation/deployment/scheduled-backup-focused-2026-12-03.log`, `evidence/implementation/deployment/scheduled-backup-audit-2026-12-03.md`, and `evidence/implementation/deployment/scheduled-backup-host-smoke-2026-12-03.log`.

## ADR-096: Add Family OS to an unused private Tailscale HTTPS port without disturbing peer routes

- Status: accepted and deployed on the approved owner Mac on 2026-12-04; household-only ACL qualification is still pending.
- The owner Mac already hosts unrelated tailnet-only Serve routes. Rejecting every nonempty Serve configuration prevented the prepared private deployment path even though HTTPS port 443 was unused.
- Add HTTPS 443 only when free and no explicit public Funnel route exists. Preserve existing peer Serve entries; refuse collisions or unknown Funnel status shapes; never reset or disable existing routes.
- The owner approved neutral machine name `family-hub` and Certificate Transparency disclosure. HTTPS 443 now proxies only to the app on loopback. Replacement aliases on 8443 and 8711 were verified with normal TLS validation and HTTP 200; the dashboard host allowlist was migrated and its read-only doctor passed. Existing 8765 configuration was left unchanged. Stale old-host aliases remain in Serve status because the old node hostname no longer resolves and clearing them via reset could disrupt 8765.
- Funnel remains disabled. Read-only Tailscale Admin inspection confirms `group:household` has two users; the existing grant allows that group to all destinations and ports. The proposed narrower grant targets only `family-hub` and required service ports, but would remove the household devices' access to other tailnet nodes. Do not apply it until the owner approves that tradeoff. Verify off-tailnet denial and intended household devices afterward.
- Evidence: `packages/platform/deploy/tailscale-serve.mjs`, `tests/platform/tailscale-serve.test.mjs`, `evidence/implementation/deployment/r0-private-network-migration-2026-12-04.md`, and `evidence/implementation/deployment/r0-oauth-clamav-2026-12-04.md`.

## ADR-097: Qualify backup before staged sensitive-data onboarding

- Status: accepted; owner hardware and restore verification remain open.
- Decision: require a non-sensitive backup and isolated restore on an owner-controlled, separately mounted encrypted volume before importing actual household financial or retailer records. After owner-authorized sources and actual records are staged, create and restore a second backup containing those records before routine household use.
- Rationale: the app's database encryption and synthetic restore tests do not prove that the owner has a usable separate recovery destination or that real source artifacts and records can be recovered.
- Guardrails: inspect an existing volume before using it; do not format, erase, or repurpose it. Keep backups outside the app checkout and live data/key directories; keep passphrases separate. If no eligible volume exists, do not enter sensitive data and do not call the recovery gate complete. The pause applies only to owner-dependent data qualification; unrelated R1–R3 work stays deferred.
- Evidence: `evidence/implementation/r0-live-automation-audit-2026-12-05.md`, `qualification/r0-status.json`, and the backup/restore tests referenced by the R0 status file.

## ADR-098: Preserve HTML email block boundaries in Amazon parsing

- Status: accepted in isolated A1/W1 development; not deployed.
- Decision: trim presentation whitespace on each side of an HTML-rendered newline before converting the body to parser lines. Persisted parser versions 1.1.0 and 1.2.0 remain accepted; the current Amazon order adapter is 1.2.1.
- Rationale: HTML block indentation was mistaken for an RFC folded header and collapsed separately labeled item facts. The failure reproduced on the exact supported fixture and hid explicit item fields.
- Guardrails: unknown, conflicting, and unsupported facts remain unknown/unverified; no generic deadline or eligibility is inferred. Strict-complete observations may be saved automatically as unverified source observations without the redundant confirmation step; conflicts stay in exception review. Owner confirmation is still required before a Wallet payment link, while lifecycle observations remain state-neutral.
- Evidence: `tests/importers/importers.test.mjs`, `evidence/logs/a1-amazon-r0-focused-unit-2026-12-05.log`, and `evidence/implementation/amazon-automation-measurement/fixture-results-2026-12-05.json`.

## ADR-099: Persist only strict-complete Amazon confirmations as unverified observations

- Status: accepted in isolated A1/W1 development; not deployed.
- Decision: auto-persist a Gmail Amazon confirmation only when the versioned supported source, current authorized mailbox mode, unique exact order identity/date/total/currency, primary provenance, and fully reconciled item quantities and source-line totals all pass. Keep the surrounding review pending and label every source-derived fact unverified.
- Rationale: a separate owner confirmation for each complete, internally consistent source message added no new safety evidence, while exceptions and ambiguous facts still require review.
- Guardrails: never owner-confirm on behalf of the household, link Wallet payment/refund effects, infer absent deadlines or eligibility, choose an item outcome, or contact a merchant. Duplicate delivery remains idempotent; item keep/return/exchange decisions remain owner-controlled and are accepted only while an automatic order is pending or after owner confirmation. A rejected observation cannot produce item decisions, return intents, or review actions. Unsupported and conflicting messages stay exceptions.
- Evidence: `packages/modules/purchases/repository.mjs`, `packages/platform/connectors/gmail-oauth.mjs`, `packages/platform/db/migrations/0042_purchase_automatic_observations.sql`, `tests/purchases/automatic-observations.test.mjs`, `tests/purchases/repository.test.mjs` (`T-PR-AUTO-OBS-06` and `T-PR-AUTO-OBS-07`), the expanded Gmail integration regression, `tests/e2e/automatic-purchase-observations.spec.ts`, and the synthetic measurement report.

## ADR-100: Propose card products from exact private account-name observations

- Status: accepted in the isolated W1 development candidate; not deployed or qualified on a household source.
- Reuse authorized Plaid transaction observations and the pinned public product catalog. Build a stable SHA-256 reference from the local source-account namespace and provider account ID, return only that opaque reference, and never send either raw identifier to the browser or logs. Group active credit observations by that reference.
- Propose a product only when every distinct account name observed for one account maps to the same unique normalized catalog product. Ambiguous, issuer-only, unresolved, or conflicting names remain exceptions. The product suggestion and account mask remain unverified until the owner confirms the held card; the mask is limited to four digits.
- On owner confirmation, persist the existing encrypted `card_account` record with source observation provenance and public catalog hints. Keep public annual fee as an estimate, catalog benefit text as an outline, and accepted offer, issuer eligibility, applicable benefit terms, exact renewal, and reward balance unknown. Do not create benefit contracts or advance bonus progress from catalog text or transaction observations.
- Evaluate current connector credentials, connector/account state, active source consent, owner-private entity scope, active membership, and the latest required Plaid disclosure before allowing an observation into card discovery. Revocation withdraws discovery authorization immediately while keeping historical observations readable to their owner.
- Rationale: one confirmation can replace manual issuer/product/mask entry where a provider account name is an exact product match, while unsupported cases stay visible and no account terms are invented.
- Evidence: `packages/platform/connectors/plaid-transactions.mjs`, `apps/web/components/card-issuer-discovery.tsx`, `apps/web/components/wallet-cards.tsx`, `tests/platform/plaid-transactions.test.mjs`, `tests/wallet/card-catalog.test.mjs`, `tests/e2e/wallet-card-catalog.spec.ts`, and `evidence/implementation/w1-card-discovery/README.md`.

## ADR-101: Queue exact issuer activity for owner bonus review

- Status: accepted in the isolated W1 development candidate; not deployed.
- Decision: surface a transaction only when an active, currently authorized credit observation belongs to the exact linked active card, has exact USD minor-unit facts, and falls within the exact dates of an owner-confirmed offer. Prefill its provenance-bound record. Require an explicit owner terms attestation and a separate eligible/excluded choice before changing progress.
- Guardrails: scan authorized locally persisted pages up to 25,000 observations and display a truncation warning if more remain; provider history stays unknown even when local pages are exhausted. Pending, refunded, disputed, stale, revoked, wrong-card, wrong-currency, malformed, missing-date and out-of-window records cannot become eligible automatically. Server-side checks re-fetch and match the observation and are idempotent. No offer or benefit is inferred from merchant text; no provider, issuer or merchant action is submitted.
- Rationale: exact account and period matching removes repeated transaction typing while preserving issuer eligibility as a human decision.
- Evidence: `packages/modules/wallet/src/issuer-bonus-candidates.ts`, `apps/web/lib/wallet-bonus-http.ts`, `apps/web/components/wallet-bonus-center.tsx`, `tests/wallet/issuer-bonus-candidates.test.mjs`, `tests/e2e/wallet-bonuses.spec.ts`, and `evidence/implementation/w1-card-bonus-automation-review-2026-12-05.md`.

## ADR-102: Reconcile only exact owner-linked issuer benefit credits

- Status: accepted in the isolated W1 development candidate; not deployed or qualified on a household source.
- Decision: identify a repeated issuer-credit description only from at least two posted negative USD credit-account observations across distinct calendar months for the same currently authorized opaque account reference. Never infer cadence from repetition. Offer it for a specific benefit only after the owner confirms exact benefit terms, clean private evidence, the linked active card, and the exact credit descriptor. Prefill source amount, date, posting state and provenance, then require a separate per-credit owner confirmation before creating one private usage record.
- Guardrails: scan authorized locally persisted pages up to 25,000 observations and show truncation if older local pages remain; provider/statement coverage remains unknown. Pending items stay pending; current authorization, card linkage, exact descriptor, amount, date and stable identity are rechecked server-side on write; replays return the existing use and tampering fails closed. Source revocation removes candidates after refresh. No purchase-to-benefit merchant matching, cadence, eligibility, source coverage or benefit terms are inferred. Nothing is added to a canonical ledger automatically.
- Privacy compatibility: wallet persistence permits only an exact 64-character lowercase hexadecimal `issuerAccountRef` SHA-256 value and exact `familyos://issuer-observation/<UUID>` references. Other account identifiers and long numeric strings remain rejected.
- Evidence: `packages/modules/wallet/src/issuer-benefit-candidates.ts`, `packages/modules/wallet/src/benefit-workflow.ts`, `apps/web/lib/wallet-benefit-http.ts`, `apps/web/components/wallet-benefits.tsx`, `packages/modules/wallet/persistence.mjs`, the issuer-benefit and wallet-persistence unit tests, `tests/e2e/wallet-benefit-issuer-candidates.spec.mjs`, and `evidence/implementation/w1-benefit-credit-matching/README.md`.

## ADR-103: Capture one exact-order Amazon return attachment under new Gmail consent

- Status: accepted in the isolated A1 development candidate; not deployed or qualified against a real mailbox.
- Decision: following explicit Gmail v6 event-evidence consent, retain only a single explicitly named PDF with readable text when a parsed unverified Amazon return event and the body share one exact order reference; screen message and extracted PDF text for credential/payment markers in the isolated parser, require matching PDF MIME/extension/magic and a 10 MiB bound, encrypt it in the owner-private artifact store, and require a clean local scan. Expose the artifact through the existing Return Mode evidence list.
- Guardrails: discard the raw MIME message; fail closed for ambiguous, multiple, missing, unsupported, opaque image, unreadable, mismatched, sensitive, oversize, or non-exact content. Do not OCR images, decode QR payloads, infer return deadlines or methods, change order/package/refund/Wallet state, link an unmatched event, or submit a merchant action. Existing v5 opt-ins do not cover the expanded retention purpose; v6 is a separate required consent.
- Rationale: remove the redundant manual upload for a supported authorized return label while preserving the existing owner review and evidence gate.
- Evidence: `packages/platform/importers/index.mjs`, `packages/platform/importers/process.mjs`, `packages/platform/importers/parser-child.mjs`, `packages/platform/connectors/gmail-oauth.mjs`, `packages/platform/db/migrations/0043_gmail_return_attachment_disclosure.sql`, `tests/importers/importers.test.mjs`, `tests/platform/gmail-oauth.test.mjs::A1-RETURN-GMAIL-ATTACHMENT-01/02`, `evidence/logs/a1-return-label-unit-2026-12-05.log`, four-profile `evidence/logs/a1-return-label-consent-e2e-2026-12-05.log`, and `evidence/implementation/amazon-automation-measurement/return-label-capture-2026-12-05.md`.

## ADR-104: Scan bounded local issuer history for card, benefit, and bonus review

- Status: accepted in the isolated A1/W1 development candidate; not deployed.
- Decision: discover card names, repeated issuer credits, and bonus activity by traversing locally persisted, currently authorized transaction observation pages up to 25,000 rows. Group card-account candidates server-side and return only opaque account references, a four-digit mask, current account name, exact catalog match or exception, and bounded scan metadata to the browser.
- Rationale: a fixed latest-100 window can miss older held-card observations, benefit statement credits, or bonus activity that the provider has already stored locally. A bounded full-local scan expands reconciliation without implying that provider history is complete.
- Guardrails: all local pages exhausted still means provider and statement coverage are unknown; reaching the bound shows that older local pages were not checked. Revoked observations never enter current proposals. Exact card matches require owner confirmation. Benefit contracts, bonus eligibility, ledger postings, cadence, and card ownership are not inferred. HTTP list requests remain capped at 100 rows; raw transactions are not returned by the card-discovery summary. Cursor stalls, malformed pages, conflicting duplicate identities, and invalid query shapes fail closed.
- Evidence: `apps/web/lib/issuer-observation-history.mjs`, `packages/modules/wallet/issuer-card-discovery.mjs`, `apps/web/lib/plaid-http.ts`, `apps/web/lib/wallet-benefit-http.ts`, `apps/web/lib/wallet-bonus-http.ts`, `tests/wallet/issuer-observation-history.test.mjs`, `tests/wallet/issuer-card-discovery.test.mjs`, `tests/e2e/wallet-card-catalog.spec.ts`, and `evidence/implementation/w1-issuer-history-expansion-2026-12-05.md`.

## ADR-105: Prepare one owner-created Gmail Personal-mode source for R0

- Status: accepted as an owner setup candidate; no OAuth client, mailbox consent, or live source exists yet.
- Decision: for the single R0 Amazon-order mailbox, prefer Google OAuth Personal mode when its account holder is also the Google project creator. Google documents that Personal mode avoids the 7-day External-Testing refresh-token limit and is limited to that one creating Google account. Keep the least-privilege Gmail scope, `gmail.readonly`, and do not ask other household members to authorize this client. Use delegated Outlook `Mail.Read` if the Amazon inbox is Outlook or the Google creator/account constraints do not fit.
- Rationale: R0 needs one sustained, read-only mailbox path; it does not need every family member's mailbox. A one-owner source can automate supported order and lifecycle intake while the app separately enforces scoped household sharing.
- Guardrails: package-delivery monitoring is an approved Gmail use case, but this decision does not claim Google policy approval for the full Family OS purpose or waive server-side restricted-data requirements. If Google or an account administrator requires a paid assessment, verification, or broader access, stop and do not incur the cost. Do not leave an External app in Testing for ongoing polling, store email passwords, reveal OAuth secrets in chat/Git/logs, or treat source coverage as complete. The owner must create the provider client, verify the callback, read the disclosure, consent in the provider browser, and confirm refresh behavior.
- Evidence: [Google Gmail scopes](https://developers.google.com/workspace/gmail/api/auth/scopes), [approved Gmail uses and Limited Use policy](https://developers.google.com/workspace/workspace-api-user-data-developer-policy), [Google Personal mode account limits and token behavior](https://support.google.com/cloud/answer/15549945), [refresh-token expiration](https://developers.google.com/identity/protocols/oauth2#expiration), `RUNBOOK.md`, and `evidence/implementation/r0-live-automation-audit-2026-12-05.md`.

## ADR-106: Surface catalog benefit hints in the Benefits review flow

- Status: accepted in the isolated W1 candidate; not deployed.
- Decision: reuse benefit descriptions already attached to a catalog-matched held card. Show them in the Benefits workspace with source class, snapshot date and official product-page link. A user action may prefill only the description title and linked card in the existing exact-terms form; carry the cited public description into the form as context.
- Guardrails: never copy a public hint into private evidence, allowance, cadence, eligibility, enrollment, or account-effective dates. Leave account applicability unknown; require owner-supplied private evidence and explicit review before any balance or benefit use is confirmed. Accept only HTTPS product links.
- Rationale: remove repeated typing and search friction while keeping public descriptions separate from actual account terms.
- Evidence: `apps/web/components/wallet-benefits.tsx`, `apps/web/app/globals.css`, `tests/e2e/wallet-benefit-issuer-candidates.spec.mjs`, `evidence/implementation/w1-catalog-benefit-prefill-2026-12-06.md`, and its four viewport screenshots.

## ADR-107: Use one explicit action to confirm an exact benefit-credit match

- Status: accepted in the isolated W1 candidate; not deployed.
- Decision: remove the redundant checkbox-plus-save sequence for a transaction that already matches the owner's confirmed benefit descriptor and linked card. A single amount-labelled confirmation button is the owner's assertion that the exact issuer credit belongs to that benefit.
- Guardrails: the button is available only for the exact current candidate; the server rechecks active consent, source observation, account link, descriptor, amount, date and idempotent identity. Pending status and benefit eligibility remain unchanged/unknown. Ambiguous matches remain exceptions; no merchant or financial action is submitted.
- Rationale: reduce one repetitive owner interaction per exact match without weakening source and identity checks.
- Evidence: `tests/e2e/wallet-benefit-issuer-candidates.spec.mjs` (Chromium/WebKit desktop/mobile), `tests/wallet/issuer-benefit-candidates.test.mjs`, `evidence/logs/w1-benefit-one-click-e2e-2026-12-06.log`, and the rendered issuer-review screenshots.

## ADR-108: Resolve issuer-credit ambiguity across every active benefit

- Status: accepted in the isolated W1 development candidate; not deployed.
- Decision: generate exact issuer-credit suggestions against every active owner-private benefit, independent of the current UI page. Exclude an observation already linked to any benefit. If one unused observation matches multiple active benefits, expose an exception and do not permit a usage write.
- Guardrails: the write path recomputes current source authorization, active card and benefit records, exact descriptor/date/amount, duplicate linkage, and all competing matches. Pagination cannot hide a conflicting benefit; a stale browser candidate cannot bypass ambiguity. Owner confirmation remains required; eligibility, provider completeness, and issuer policy remain unknown.
- Rationale: page-local matching could surface a false unique match in a high-volume wallet, while per-benefit deduplication could offer one source credit more than once.
- Evidence: `apps/web/lib/wallet-benefit-http.ts`, `tests/e2e/wallet-benefit-issuer-candidates.spec.mjs`, and `evidence/implementation/w1-benefit-global-match-ambiguity-2026-12-06.md`.

## ADR-108: Retain only explicitly authorized exact-order QR PNG evidence

- Status: accepted in the isolated A1 development candidate; not deployed.
- Decision: add one narrowly supported Gmail return-image path: exact-order Amazon return messages may retain a single PNG only after a separate append-only owner consent, bounded isolated QR-presence scan, encrypted owner-private storage, and a clean local malware scan. Reuse the existing artifact and Return Mode workflows.
- Guardrails: do not return, persist separately, or log decoded QR text; do not OCR other visible image text; block unsupported, malformed, unbounded, or no-QR files; keep QR event/merchant state unverified; do not infer deadlines, eligibility, expiry, drop-off options, carrier acceptance, refunds, or submit merchant actions. Existing image evidence remains private source history if future capture consent is switched off.
- OSS: pin `@zxing/library@0.23.0` (Apache-2.0) and `pngjs@7.0.0` (MIT); use ZXing only for QR presence detection. The upstream decoder reports maintenance-only status, so keep its scope small and rerun dependency audits on upgrades. Existing `jsqr@1.4.0` stays dev-only.
- Rationale: remove one supported label-upload step when the exact authorized return message already supplies a genuine scannable PNG, without treating QR decoding as merchant validation.
- Evidence: `packages/platform/importers/index.mjs`, `packages/platform/importers/process.mjs`, `packages/platform/importers/parser-child.mjs`, `packages/platform/db/migrations/0044_gmail_return_qr_image_consent.sql`, `packages/platform/connectors/gmail-oauth.mjs`, `apps/web/components/gmail-connector.tsx`, `tests/importers/importers.test.mjs`, `tests/platform/gmail-oauth.test.mjs`, and `evidence/implementation/amazon-automation-measurement/return-qr-png-2026-12-06.md`.

## ADR-109: Cue review of an exact unverified return-by observation

- Status: accepted in the isolated A1 candidate; not deployed.
- Decision: when strict automatic Amazon order observation includes an exact item-level return-by date explicitly sourced from that same clean authorized email artifact, create the existing private `purchases.deadline_review` action at import time. The action is a review cue only and has no deadline reference or countdown.
- Guardrails: require a valid ISO date, an unverified status, a nonempty source ID, the exact evidence artifact ID, and a valid UTC capture instant. Do not create a due date, deadline record, eligibility or return method, or financial/merchant effect. Dismiss the task when the owner keeps the item or rejects the order. Never synthesize a date for unknown, disputed, stale, or unprovenanced facts.
- Rationale: automatic orders do not require a redundant order-confirmation action; surfacing this narrowly observed fact keeps a potentially important item from being silently omitted from the existing review inbox.
- Evidence: `packages/modules/purchases/repository.mjs`, `tests/purchases/repository.test.mjs` (`T-PR-AUTO-OBS-08`), and `evidence/implementation/amazon-automation-measurement/automatic-return-date-review-cue-2026-12-06.md`.

## ADR-110: Suppress quoted order text without structured evidence

- Status: accepted in the isolated A1 candidate; not deployed.
- Decision: when an Amazon order-confirmation phrase has no structured facts, keep it as an owner-review candidate unless the body explicitly says no purchase/order was made or placed, or that the text does not refer to a purchase/order. Suppress only that explicit non-purchase case. Normalize sparse confirmations as pending reviews with unknown identity/date/total and zero item rows; do not automatically observe or confirm them.
- Guardrails: unsupported or conflicting true orders remain exceptions; no sender header is treated as proof of Amazon origin. An explicitly negated quoted phrase creates no purchase review, lifecycle record, retained source artifact, or malware scan. Increment parser provenance versions so updated classification behavior is distinguishable in stored observations.
- Rationale: a quoted support phrase with explicit non-purchase language was a synthetic false positive, but suppressing all confirmations without structured facts would hide a potentially genuine sparse order. Keep one exception review only for the positive-but-incomplete case and discard only the explicit negative case.
- Evidence: `packages/platform/importers/index.mjs`, `tests/importers/importers.test.mjs`, `tests/platform/gmail-oauth.test.mjs` (`A1-GMAIL-QUOTED-ORDER-01`), and `evidence/implementation/amazon-automation-measurement/fixture-results-2026-12-06.json`.
# ADR-111: Apply the strict automatic order-observation gate to Outlook

- Status: accepted for the isolated A1 candidate; not deployed.
- Reuse the exact Gmail source-evidence, clean-scan, one-order identity, exact date/currency, and complete item-line arithmetic gate for explicitly authorized Microsoft Graph messages. Keep distinct Outlook parser/trust identifiers and an explicit database source kind so provider provenance cannot be interchanged.
- A qualifying row remains owner-private and `pending_review`; extracted facts remain unverified, source coverage remains unknown, and no payment, wallet, merchant, or confirmed-ledger effects occur. Conflicts and missing facts stay in owner review.
- The existing Outlook poller otherwise made the owner confirm the same complete order again before deciding on its items. Removing this redundant click is the only automatic action added; item outcomes remain owner choices.
- Evidence: `evidence/implementation/outlook-automatic-orders-2026-12-06.md` and `tests/platform/microsoft-graph-oauth.test.mjs`.

## ADR-112: Prefill only supported public welcome-bonus hints

- Status: accepted for the isolated W1 candidate; not deployed.
- Reuse the exact active held-card record and pinned catalog signup-bonus hint only when its reward unit, positive amount, explicit USD minimum spend, description, and HTTPS issuer page normalize safely.
- Prefill a draft, never an owner-confirmed bonus contract. Leave start/end dates, current offer evidence, evidence-check date, and account acceptance empty; eligibility remains unknown. Keep unsupported or incomplete catalog hints unprefilled.
- Measure all available hints explicitly: 154/251 met the strict mapping in the pinned snapshot; this is snapshot field coverage only, not issuer or household coverage.
- Evidence: `evidence/implementation/w1-welcome-bonus-hint-prefill-2026-12-06.md`, the focused helper unit test, and the four-profile browser flow.

## ADR-113: Review exact issuer purchase-to-benefit matches without inferring benefit use

- Status: accepted for the isolated W1 candidate; not deployed.
- Reuse currently authorized, owner-scoped issuer transaction observations. Detect only repeated, posted, positive USD purchase descriptors on one linked active credit account and require the owner to link that exact descriptor to private, owner-confirmed benefit terms.
- Surface a review candidate only for an exact descriptor, active linked card, current terms/date window, account-scoped benefit, and non-revoked source. Exclude already-used transactions and turn multi-benefit matches into exceptions.
- The transaction amount is not the benefit amount. Require one owner-entered applied amount, bound it to the source transaction amount, and require explicit confirmation before writing a use. Keep eligibility unknown; make no automatic allowance, eligibility, merchant, or financial action.
- Keep `issuerPurchaseMatch` independent from statement-credit matching; validate the selected pattern against currently authorized stored history and the linked issuer account at write time. Use deterministic event identity and idempotent owner-bound persistence.
- Synthetic measure: 4/4 exact descriptor candidates for one repeated fixture; when a competing rule was added, three unconsumed candidates became exceptions and zero were assigned. One repeated purchase saved with one amount entry and one confirmation; above-source amount rejected; exact retry returned duplicate and changed-amount retry returned conflict. These measures do not estimate real issuer accuracy or household effort.
- Evidence: `evidence/implementation/w1-benefit-purchase-matching-2026-12-06.md` and `evidence/logs/w1-benefit-purchase-match-*.log`.

## ADR-114: Carry exact matched mailbox refund notices into an owner review

- Status: accepted for the isolated A1 candidate; not deployed.
- Reuse the existing owner-authorized lifecycle event capture, exact Amazon order mapping, clean private artifact and return/refund expectation. Prefill only one unambiguous exact-order notice with an explicit amount whose currency matches the expectation. Suppress duplicates and ambiguous cases into review exceptions.
- A mailbox notice is an unverified merchant claim. Accept `.eml` evidence for that claim only; never accept it as proof of a bank posting/reversal, and do not change posted totals, bonus progress or allocations from the message. Require later owner-confirmed financial evidence for canonical effects.
- Keep confirmation as an explicit owner action and expose that the sender is unverified. On revocation or household scope mismatch, remove the suggestion.
- Synthetic measure: 6/6 review values prefilled, 0 typed, and two owner actions to record the claim after a return expectation already exists. This does not measure actual mailbox performance or total household effort.
- Evidence: `evidence/implementation/a1-mailbox-refund-review-2026-12-06.md`, tests listed there and four-profile screenshots.

## ADR-115: Batch benefit hints without weakening private-record identifier checks

- Status: accepted in the isolated W1 candidate; not deployed.
- Decision: a saved card with a current pinned catalog product can create one deterministic owner-private, unknown-terms benefit draft for each public benefit outline. Retries deduplicate by the owner card, product and outline identity. A draft cannot affect balance or matching until exact account terms are confirmed against available private evidence.
- Citation safety: retain the existing long-numeric-identifier guard. Filter catalog citation URLs that would trip it before they enter private wallet records, persist available/total/omitted counts, and visibly mark citation coverage partial. Keep the raw pinned catalog snapshot unchanged. Never normalize or rewrite a rejected URL into a different citation.
- Guardrails: issuer applicability, benefit allowance, cadence, dates, timezone, enrollment and evidence stay unknown/empty. A draft update is owner-scoped, bound to its original account, version-checked, evidence-validated, and cannot replace the server-persisted catalog hint. R0 and the deployed release are unchanged.
- Evidence: `evidence/implementation/w1-benefit-catalog-batch-review-2026-12-06.md`; `packages/modules/wallet/src/catalog-benefit-drafts.ts`; `apps/web/lib/wallet-benefit-http.ts`; `tests/wallet/catalog-benefit-drafts.test.mjs`; `tests/e2e/wallet-benefit-catalog-drafts.spec.mjs`.

## ADR-116: Withhold catalog URLs rejected by private wallet persistence

- Status: accepted in the isolated W1 candidate; not deployed.
- Decision: project only catalog URLs that pass the wallet's existing full-numeric-identifier guard. Keep the public snapshot unchanged, retain safe citations, preserve exact source counts, and display omissions. Do not weaken the encrypted record validator or rewrite URLs.
- Status labels also retain the four source values (`active`, `discontinued`, `invite_only`, `unknown`) so the picker does not convert unknown or invite-only products into false discontinued claims.
- Full-snapshot synthetic measure: **21/428** official URLs are withheld; **74** cited URLs across **58/428** products are withheld. Affected active-card save and safe-source display passed Chromium/WebKit desktop/mobile, and the persistence guard remained unchanged.
- Evidence: `tests/wallet/card-catalog.test.mjs` (`W1-CATALOG-07`), `tests/e2e/wallet-card-catalog.spec.ts` (`W1-CATALOG-07`), `evidence/logs/w1-catalog-url-filter-e2e-four-profile-2026-12-06.log`, and `evidence/implementation/w1-automation-effort-audit-2026-12-06.md`.

## ADR-117: Batch owner decisions for exact issuer bonus candidates

- Status: accepted for the isolated W1 candidate; not deployed.
- Keep every issuer transaction eligibility unknown until the owner explicitly selects `Eligible` or `Exclude`. Present choices per observation and one save action per offer review; show the save control only after at least one choice is selected.
- Persist each observation through the existing API in sequence. Preserve deterministic observation-to-record identity so retries are idempotent. After a partial failure, remove completed choices and retain failed/unprocessed choices; clear only choices the server proves stale or revoked.
- Synthetic interaction measure: `N + 1` decision/save actions instead of `2N`; two selected candidates take 3 actions rather than 4, with one untouched candidate still unknown. This is not live source qualification or time-saved measurement.
- On explicit refresh, clear unsaved choices. After other writes, retain a pending choice only when the candidate's complete source facts still match the snapshot the owner reviewed.
- Evidence: `evidence/implementation/w1-bonus-batch-review-2026-12-06.md`, `tests/e2e/wallet-bonuses.spec.ts`, and `evidence/logs/a1-w1-bonus-batch-release-e2e-2026-12-06.log`.

## ADR-118: Batch exact issuer-credit use confirmations

- Status: accepted for the isolated W1 candidate; not deployed.
- Group only observations that share the same owner-confirmed benefit and exact issuer descriptor. Keep each amount, date, source, and per-credit confirmation visible; retain individual confirmation as the fallback.
- The one group action is an explicit owner decision to record every currently listed observation as benefit use. It does not confirm issuer eligibility, infer a reset cadence, or change the existing source coverage state.
- Submit each observation through the existing owner-scoped usage endpoint in sequence with its stable idempotency key. On partial failure, remove successes and leave failures visible for retry; do not replay completed rows.
- Synthetic measure: one explicit confirmation recorded four exact $7.00 credits instead of four individual confirmations (75% fewer clicks). A forced 422 left one row unresolved after three successful writes; its retry reused the same action ID. This is not live accuracy or household time saved.
- Evidence: `evidence/implementation/w1-benefit-credit-batch-review-2026-12-06.md`, `tests/e2e/wallet-benefit-issuer-candidates.spec.mjs`, and `evidence/logs/w1-benefit-credit-batch-e2e-four-profile-2026-12-06.log`.

## ADR-119: Auto-observe exact Amazon item identity with explicit unknown price/date

- Status: accepted for the isolated A1 candidate; not deployed.
- Decision: remove the redundant order-confirmation action when a supported authorized-mail observation contains one exact Amazon order reference and each named item unit has a unique source-line identity, exact positive quantity, complete unit ordinals, and current source/evidence/hash provenance. Order date and total may remain unknown.
- Monetary facts are all-or-nothing per source line: a present tuple must include exact unit amount, line total and currency with reconciled arithmetic; priced lines must agree on currency. A wholly unknown tuple is allowed only with a reason and current provenance. Mixed, stale, disputed, or conflicting monetary facts remain exceptions. A present order total requires currency.
- Keep the import review `pending_review`, all source facts unverified, coverage unknown, and issuer/payment/return/refund/merchant effects absent. The owner still chooses every item outcome and confirms any payment link. Never infer a deadline or eligibility from an unknown date or price.
- Synthetic measure: a no-date/no-price order auto-observes one order and two units with **13/50** declared fields populated and 37 unknown. A second fixture with exact line prices but no order total/date populates **19/50** fields with 31 unknown. Both skip the separate order-confirmation click and still require two owner item choices. These are not household coverage, precision, or time-saved measurements.
- Evidence: `evidence/implementation/amazon-automation-measurement/partial-order-identity-2026-12-06.md`, `tests/purchases/automatic-observations.test.mjs`, `tests/purchases/repository.test.mjs`, `tests/platform/gmail-oauth.test.mjs`, and `tests/e2e/automatic-purchase-observations.spec.ts`.

## ADR-120: Screen separately consented JPEG return QR attachments in the isolated parser

- Status: accepted for the isolated A1 candidate only; production remains unchanged.
- Decision: support one exact-order `.jpg`/`.jpeg` attachment only when filename, `image/jpeg` MIME, and JPEG signature agree, the attachment is under the existing size cap, and the owner separately opts in to JPEG QR retention while enabling lifecycle-evidence capture. Keep JPEG consent append-only and distinct from PNG consent; recheck it before artifact retention.
- Decode with pinned pure-JavaScript `jpeg-js@0.4.4` under the existing permission-limited parser child, capped at 8 megapixels, 64 MiB decoder memory, and 4096 pixels per side. Reuse ZXing only to detect QR presence; return a boolean, zero temporary decoded buffers, and never persist QR content. Retain the original encrypted image only after a clean local malware scan.
- Reasons: the previous path retained PNGs and readable-text PDFs but left exact-order JPEG QR labels owner-assisted. A bounded pure-JS parser dependency avoids a native module in the restricted process. The package declares BSD-3-Clause, has zero dependencies, and is pinned by manifest/lock/SBOM; its last release is old (2022), which remains a maintenance limitation. See the [upstream package](https://github.com/jpeg-js/jpeg-js), [v0.4.4 package metadata](https://github.com/jpeg-js/jpeg-js/blob/v0.4.4/package.json), and [v0.4.4 release](https://github.com/jpeg-js/jpeg-js/releases/tag/v0.4.4).
- Scope: no OCR, no image-only or embedded-PDF QR extraction, no visible-text screening, no QR validation against Amazon, no deadline/eligibility/drop-off/acceptance/refund inference, and no merchant action. Synthetic detection/replay checks establish only the tested behavior; live source coverage and accuracy remain unknown.
- Evidence: `evidence/implementation/amazon-automation-measurement/return-qr-jpeg-2026-12-06.md`, `tests/importers/importers.test.mjs`, `tests/platform/gmail-oauth.test.mjs`, `tests/e2e/gmail-disclosure.spec.ts`, and `evidence/logs/a1-return-jpeg-disclosure-e2e-four-profile-2026-12-06.log`.

## ADR-121: Prefill only exact recurring statement-credit hints from the public card snapshot

- Status: accepted for the isolated W1 development candidate only; stable production remains unchanged.
- Decision: when one exact catalog description contains exactly one uniquely attributable USD statement-credit amount and explicit month, quarter, semiannual, or calendar-year cadence, prefill only the editable cap and cadence fields after the owner selects that benefit outline. The full source description and snapshot date remain visible. The parser may ignore one preceding headline amount only when it is a credit label before a comma and does not contain the recurring cap; all other ambiguous money/cadence combinations fail closed.
- Boundary: the two values are not auto-saved, do not establish applicability, eligibility, enrollment, freshness, or complete catalog coverage, and cannot become confirmed terms without private evidence and owner confirmation. Do not infer account terms from “per year,” spending thresholds, insurance limits, or unrelated monthly activity.
- Reason: precise preparation reduces two repeated field entries while keeping account decisions tied to current evidence. The pinned community snapshot has 28 supported descriptions among 1,760 (16 products); all other outlines remain title-only/manual review.
- Evidence: `packages/modules/wallet/catalog-benefit-suggestions.mjs`, `tests/wallet/catalog-benefit-suggestions.test.mjs`, `tests/e2e/wallet-benefit-catalog-drafts.spec.mjs`, and `evidence/implementation/w1-benefit-term-suggestions-2026-12-06.md`.

## 2026-12-06 — Prefill exact refund matches, preserve owner confirmation

Only a unique exact transaction reference plus exact integer-cent expected-net amount and currency can populate the refund allocation draft. This removes repeat entry without claiming that a source match proves the actual refund belongs to the merchant return. Clean private evidence and the unchecked owner-confirmation box remain required before persistence; ambiguous or mismatched cases get no action affordance. No merchant or issuer action can be submitted from this workflow. The exact rationale, owner action count, cross-browser result and screenshots are in `evidence/implementation/a1-refund-exact-reference-prefill-2026-12-06/README.md`.

## ADR-122: Preserve issuer identity in exact card discovery

- Status: accepted for the isolated A1/W1 candidate; not deployed.
- Decision: normalize each observed account name against each catalog product using only that product issuer's aliases. Remove plain four-digit masking only when terminal; keep embedded product digits. A short product core is eligible only when the full normalized product label is exact, or the issuer is explicit. Retain ambiguity when multiple exact product cores remain.
- Reason: removing every issuer alias from every account name caused a demonstrated Macy’s American Express to Macy’s generic-card false match and dropped the exact Shop Your Way 5321 label. A full 428-product catalog self-test now has zero wrong matches and keeps unresolved identities explicit.
- Boundary: pinned-catalog self-tests and synthetic account names do not establish any issuer's actual account-label coverage or held-card inventory. Exact candidates still require owner review and evidence.
- Evidence: `packages/modules/wallet/card-catalog.mjs`, `tests/wallet/issuer-card-discovery.test.mjs`, and `evidence/implementation/w1-card-discovery/catalog-match-self-test-2026-12-06.json`.

## ADR-123: Parse explicit English month-name dates in authorized-mail observations

- Status: accepted for the isolated A1/W1 candidate; not deployed.
- Decision: accept exact English month-name dates only behind existing explicit date labels for order, shipment, item delivery/deadline, and return lifecycle facts. Continue strict Gregorian validation and keep facts unverified with original message provenance.
- Boundary: invalid dates and conflicting labels remain unknown/exceptions. The parser does not calculate a return window, eligibility, delivery date, or drop-off method from an order date.
- Evidence: parser adapter versions 1.2.3/1.0.3, `tests/platform/amazon-email-date-challenge.test.mjs`, and `evidence/implementation/amazon-automation-measurement/date-challenge-results-2026-12-06.json`.

## ADR-124: Capture narrow brand-name-free Amazon lifecycle notices

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: a brand-name-free message in an already authorized read-only mailbox may produce an unverified Amazon lifecycle hint only when it has one exact Amazon-format order reference, one strong lifecycle phrase, and one lifecycle type. A generic tracking-number label does not qualify. Mark the hint `requiresExactOrderMatch`; link it only through the existing exact order and owner-confirmed Amazon-account mapping path.
- Boundary: message headers and body are not sender authentication. The hint keeps source trust unverified and coverage unknown, creates no order, and has no canonical purchase, deadline, eligibility, return, refund, wallet, or merchant effects. Missing/multiple references and mixed lifecycle signals remain withheld. Mailbox-only parsing remains disabled for local file imports.
- Reason: the independent synthetic set contained a shipment notice with an exact order reference but no Amazon brand marker. The previous parser discarded it. A broad tracking-number fallback briefly caused carrier-return fixtures to be treated as shipments; strong lifecycle phrases plus return-acceptance precedence prevent that false event while preserving the receipt path.
- Evidence: `evidence/implementation/amazon-automation-measurement/markerless-lifecycle-v7-2026-12-07.md`, `tests/importers/importers.test.mjs`, Gmail and Outlook worker tests, and fixture set `familyos-amazon-mail-independent-v7`.

## ADR-125: Reconcile exact issuer evidence automatically, preserve owner-only judgments

- Status: accepted for the isolated A1/W1 candidate; production remains unchanged.
- Decision: the persistent worker may draft private benefits from a saved catalog card, capture issuer-host-allowlisted public term snapshots with field-level provenance/effective dates, and automatically write a unique posted statement credit to one owner-confirmed benefit rule only after current-source, exact-descriptor, effective-period cap and evidence checks pass. Exact posted purchases inside a confirmed welcome-offer period are tracked as bonus activity with eligibility unknown.
- Boundary: a public source does not confirm personalized cardholder terms, enrollment or eligibility. Ambiguous, conflicting, stale, pending, unauthorized and over-cap facts remain exceptions. Bonus eligibility, purchase-to-benefit amount and keep/return decisions remain owner judgments. Merchant payment matching requires exact normalized merchant identity and remains a review suggestion; no external financial or merchant action is submitted.
- Evidence: evidence/implementation/w1-benefit-credit-matching/README.md, tests/wallet/issuer-benefit-intelligence.test.mjs, tests/wallet/issuer-transaction-reconciler.test.mjs, and the three four-profile Playwright logs listed there.

## ADR-126: Resolve issuer monetary schedules by explicit effective version

- Status: accepted for the isolated A1/W1 candidate; production remains unchanged.
- Decision: resolve amount schedules and coverage limits per source URL using explicit effective-from/effective-through dates and freshness of the matching source-content hash. Compare only current effective schedules across sources. Retain expired/undated source passages as evidence; they cannot prefill current terms. Overlapping periods, current source disagreement, or stale active evidence remain disputed/unknown.
- Reason: before this correction, an expired amount and a new effective amount from one issuer URL remained disputed forever. A SQLite regression now observes two disagreeing overlapping sources, then a non-overlapping $700 source revision; current amount, cadence and effective date resolve to that revision while previous snapshots remain recorded.
- Boundary: this is parser and repository behavior on synthetic issuer text; it is not real issuer terms coverage or a personalized account assertion.
- Evidence: packages/modules/wallet/issuer-benefit-worker.mjs and tests/wallet/issuer-benefit-intelligence.test.mjs.

## ADR-127: Freshness belongs to each issuer source and projected revision

- Status: accepted for the isolated A1/W1 candidate; production remains unchanged.
- Decision: persist freshness per source URL/content snapshot and resolve each public-term field only from fresh evidence whose explicit effective period includes the projection date. A latest unmatched source snapshot still participates in freshness, so an older matching passage cannot be presented as current after the source changes. A failed fetch updates the draft projection to stale. Derive revision idempotency from the projected issuer-term content so a freshness-state change can persist without reusing a consumed source-snapshot action key.
- Boundary: page capture and public terms never establish account applicability, enrollment, or personalized cardholder terms. Historical candidates remain evidence only and cannot fill current account fields when stale.
- Review-form prefill additionally requires a fresh source that matched this benefit and non-disputed, non-stale effective-date fields; inconsistent stored projections leave the editable fields blank.
- Evidence: `packages/modules/wallet/issuer-benefit-worker.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, and `evidence/implementation/a1-w1-issuer-freshness-refund-reconciliation-2026-12-07.md`.

## ADR-128: Link only exact unique full issuer refunds to bonus purchases

- Status: accepted for the isolated A1/W1 candidate; production remains unchanged.
- Decision: attach an issuer refund to a persisted bonus purchase only when the authorized active source, card account, normalized merchant, currency, exact full amount, posted state, temporal order, and purchase identity produce one unique match. Partial refunds, repeated matching purchases, competing refunds, missing merchant identity, or previously refunded purchases remain unresolved.
- Boundary: a source match does not prove issuer bonus treatment. Refund eligibility remains unknown until owner review; the system does not submit merchant or financial actions.
- Evidence: `packages/modules/wallet/src/issuer-bonus-candidates.ts`, `packages/modules/wallet/issuer-transaction-reconciler.mjs`, persisted database regressions in `tests/wallet/issuer-transaction-reconciler.test.mjs` and `tests/e2e/wallet-bonuses.spec.ts`, and the 2026-12-07 issuer freshness/refund evidence note.

## ADR-129: Use same-issuer history to support one exact card product label

- Status: accepted for the isolated A1/W1 candidate; production remains unchanged.
- Decision: group active authorized credit observations by opaque account reference. Propose a catalog product only when at least one distinct account name exactly resolves to one product and every other name either resolves to that same product or resolves only to that product's issuer. Persist the exact product-name observation as candidate evidence even if a later issuer-only name exists.
- Boundary: a generic issuer label alone, ambiguous label, another unique product, conflicting issuer, or absent precise product label never chooses a card. The owner must confirm each held-card account. Product, eligibility, annual fee, offer, and benefits remain separate facts.
- Evidence: `packages/modules/wallet/issuer-card-discovery.mjs`, `tests/wallet/issuer-card-discovery.test.mjs`, `tests/e2e/wallet-card-catalog.spec.ts`, and `evidence/implementation/a1-w1-card-discovery-same-issuer-corroboration-2026-12-07.md`.

## ADR-130: Discover bounded issuer-linked card terms

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: after fetching a catalog-cited public issuer product page, discover only explicitly linked benefits/offer/card terms or rates-and-fees pages on that same host or an exact issuer hostname already allowlisted (with a single `www.` alias). Persist at most eight discovered sources per product, with their parent URL, and let the persistent worker acquire them on later ticks. Keep page scripts disabled and existing HTTPS/redirect/response bounds in force.
- Boundary: source pages stay public-source candidates. No account applicability, personalized enrollment, currentness, monetary allowance, or eligibility is inferred. Unreadable, script-only, blocked, stale, undated, ambiguous, or conflicting sources remain visible failures/unknowns. Discovery never causes external account, payment, or merchant actions.
- Reason: the previous worker never followed issuer-published terms links; static product URL availability therefore overstated retrievable benefit terms. A read-only sample now records access failures, linked-page availability, and exact-title passage counts separately.
- Evidence: migration `packages/platform/db/migrations/0047_issuer_benefit_linked_sources.sql`, implementation/tests in `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `packages/modules/wallet/issuer-benefit-worker.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, and `evidence/implementation/a1-w1-linked-issuer-term-discovery-2026-12-07.md`.

## ADR-131: An old issuer edition stays historical after a recent fetch

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: when an issuer document contains an explicit source-edition date older than the 45-day evidence window, fields backed only by that edition project as stale with their source candidates retained. A fresh fetch does not refresh the edition. Current-term review prefill is blocked, visible source summaries explain the stale edition, and retained quotes are labeled with their edition state. Sources without a stated edition date remain `unknown` for edition freshness and still require explicit benefit-level effective dates for monetary projection.
- Boundary: an edition date describes the published source version; it does not establish personalized card terms, eligibility, enrollment, or account-level effective dates. Candidate values from an old edition are not current financial facts.
- Reason: a recent retrieval of Chase's `2026-06-11` Guide to Benefits previously allowed some values with explicit but old benefit dates to remain `observed_unconfirmed`. A live public-document pass persisted those passages to a synthetic encrypted wallet record, exposing that fetch freshness alone was insufficient.
- Evidence: `packages/modules/wallet/issuer-benefit-worker.mjs`, `apps/web/components/wallet-benefits.tsx`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, `tests/e2e/wallet-benefit-catalog-drafts.spec.mjs`, and `evidence/implementation/a1-w1-chase-benefit-guide-pdf-2026-12-07.md`.

## ADR-132: Separate benefit exclusions from reward earning exclusions

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: classify statements that qualifying purchases do not earn points, miles, cash back, or other rewards under `rewardExclusions`; reserve `exclusions` for benefit qualification or availability restrictions.
- Reason: a read-only current issuer product page placed a points-earning restriction beside the benefit amount. Treating it as a benefit exclusion could mislead owner review and downstream benefit matching even though the source sentence was captured correctly.
- Boundary: both fields remain source-backed, effective-date-aware candidates. They do not establish personalized applicability or any owner's actual reward treatment.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `packages/modules/wallet/issuer-benefit-worker.mjs`, the effective-dated Chase parser regression in `tests/wallet/issuer-benefit-intelligence.test.mjs`, and the four-profile source disclosure regression in `tests/e2e/wallet-benefit-catalog-drafts.spec.mjs`.

## ADR-133: Require exact HTML item evidence for Amazon lifecycle correlation

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: an authorized delivery or return message may contribute an unverified item ASIN only from a fully qualified HTTPS URL on the bounded Amazon host set, when its anchor title exactly matches one explicit item/product label in the message. Store source provenance and an anchor ordinal, not the link URL or query string. Relative links, multiple item names, conflicting ASINs, and conflicting event-bound body/link evidence remain unresolved.
- Boundary: the event still needs the exact mapped order reference for repository correlation. An ASIN/date stays unverified and cannot establish eligibility, drop-off, merchant authenticity, return completion, refund receipt, or canonical Wallet effects. The owner retains the keep/return decision and any external action.
- Reason: order HTML already carried product identity, while later return/delivery evidence could omit a body ASIN even when the same email included the exact item title and official product link. Leaving that evidence unused caused a preventable item-match exception; guessing from arbitrary or relative links would create false financial/return associations.
- Evidence: packages/platform/importers/index.mjs, tests/importers/importers.test.mjs, the encrypted Gmail/SQLite regression A1-GMAIL-HTML-ASIN-RETURN-01 in tests/platform/gmail-oauth.test.mjs, and evidence/implementation/a1-w1-amazon-html-lifecycle-2026-12-07.md.

## ADR-134: Preserve issuer benefit components without guessing aggregate terms

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: retain separately sourced monetary components with their amount kind, cadence, scope, and passage evidence. When multiple components make a scalar aggregate ambiguous, project the scalar as unknown while retaining the schedule candidates. Keep booking/purchase minimums out of benefit-allowance amounts. Distinguish merchant credit from statement credit, and preserve annual periods as unspecified unless the source identifies calendar-year or anniversary cadence.
- Parser follow-up: semantic benefit headings may join only the immediate following source body when that body explicitly supplies the monetary kind; repeated heading/body amounts are not duplicated. Footnote markers do not turn a sentence into a heading, and merchant choices such as “rides or orders” do not mark nearby schedule values as alternatives. Extraction semantics are versioned as `issuer-benefit-intelligence@7`, so cached v6 snapshots are reprocessed from identical source bytes and propagated once.
- Boundary: all public terms remain candidates. Undated editions, personal applicability, enrollment, eligibility, and owner-specific offer terms are not confirmed from a public page. Same-scope conflicting values remain disputed and cannot prefill as current terms.
- Reason: current Amex and Citi pages use compound amount language; the old scalar extraction could mark valid components as conflicts, interpret a booking minimum as a benefit cap, or guess a statement-credit kind and annual anchor. A read-only Capital One page also showed that successful HTML retrieval does not imply monetary-term coverage.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, `evidence/logs/a1-w1-issuer-benefit-v7-full-unit-2026-12-07.log`, and `evidence/implementation/a1-w1-issuer-source-structure-and-lifecycle-2026-12-07.md`.

## ADR-135: Bind issuer review to the exact source revision

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: make issuer-term review obligations snapshot-specific. A replay of an unchanged content revision is idempotent; a new source revision reopens review even after a prior revision was completed. Validate that the exact source reference remains latest, allowlisted, fresh, and effective when saving owner-reviewed terms. Persist the reviewed benefit and complete its corresponding obligation atomically.
- Boundary: public issuer clauses remain candidates. Owner confirmation is required for exact-account applicability. Conflicting effective schedules remain separately visible and disputed; stale/undated source claims cannot be treated as current. The grammar changes increment parser semantics to `issuer-benefit-intelligence@8` and reprocess retained source bytes without inventing a new source revision.
- Reason: an owner could otherwise finish review against an older content snapshot, miss a later conflicting edition, or leave the saved benefit and review action in inconsistent states after a partial write.
- Evidence: `packages/modules/wallet/issuer-benefit-review.mjs`, `packages/modules/wallet/issuer-benefit-worker.mjs`, `apps/web/lib/wallet-benefit-http.ts`, `tests/wallet/issuer-benefit-review-persistence.test.mjs`, and `evidence/implementation/a1-w1-source-bound-issuer-review-2026-12-07.md`.

## ADR-136: Create owner work for initial term gaps and label historical source evidence

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: on an explicitly effective, fresh, matched issuer snapshot, create one private review obligation when the first source contains source-bound benefit clauses or an exact USD credit amount that is not represented by the confirmed rule. A standalone amount mismatch may generate review when cadence/scope is unresolved, but it cannot populate the allowance schedule. Keep stale, undated, unmatched, conflicting, and personalized applicability values unknown.
- Evidence presentation: label each source quote as the latest fetched snapshot or an earlier captured snapshot and show its capture date. The effective-term summary remains limited to the active source candidate; visible history remains auditable without implying that an old passage is current.
- Reason: a saved allowance could match the first source while eligibility, merchant constraints, exclusions, and reversal terms remained unreviewed; an exact amount change could also escape exception generation when cadence was absent. Historical and current values were both visible without a per-quote capture date, inviting a false currentness inference.
- Evidence: `packages/modules/wallet/issuer-benefit-review.mjs`, `apps/web/components/wallet-benefits.tsx`, `tests/wallet/issuer-benefit-review.test.mjs`, `tests/wallet/issuer-benefit-review-persistence.test.mjs`, `tests/e2e/wallet-benefit-catalog-drafts.spec.mjs`, and `evidence/implementation/a1-w1-issuer-review-initial-source-detail-and-capture-history-2026-12-07.md`.

## ADR-137: Bind issuer amounts to their own source clauses

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: classify and scope each monetary amount against its local source clause. A neighboring statement credit, merchant/property credit, estimated value, insurance limit, or reward exclusion cannot lend its type or cadence to another amount. If a local amount type remains ambiguous, keep it unknown; preserve independently classifiable components. A multi-kind benefit has no scalar `amountKind`.
- Migration: advance the parser to `issuer-benefit-intelligence@9`. On the next candidate worker pass, retained snapshots parsed as v8 are reprocessed from the same source bytes, without creating a new source revision; existing freshness, effective-date, encryption, and source-provenance rules still apply.
- Reason: a reproduced mixed clause mislabeled a statement credit as a merchant credit, while a nearby estimated value could erase or inherit the real credit schedule. This could mislead later owner review and benefit reconciliation.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, and `evidence/implementation/a1-w1-issuer-benefit-mixed-amount-binding-2026-12-07.md`.

## ADR-138: Persist issuer money only when the exact source snapshot supports it

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: allow long minor-unit strings through the wallet identifier guard only under the structured issuer-term money fields when the value appears in a persisted parser snapshot for the same catalog product and benefit, and the wallet evidence references that exact snapshot. The normal long-identifier guard remains active elsewhere and the payment-card Luhn check still runs after the source-candidate check.
- Reason: the general eight-digit guard rejected a legitimate `$100,000` insurance limit represented as `10,000,000` minor USD. That prevented the source worker from updating one of eighteen prepared benefit records. Broadly relaxing the guard would allow account-like values to bypass storage protection.
- Verification: tests cover accepted source-backed schedule/coverage amounts, rejection of unbacked large values and fabricated snapshot references, and continued rejection of Luhn-valid card data. A fresh public source run projected all 18/18 synthetic benefit drafts while keeping all personal applicability unknown.
- Evidence: `packages/modules/wallet/persistence.mjs`, `tests/wallet/persistence.test.mjs`, and `evidence/implementation/a1-w1-issuer-benefit-v11-live-persistence-2026-12-07.md`.

## ADR-139: Keep per-transaction maxima separate from annual allowance cadence

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: bind an explicit `per transaction` or `each purchase` ceiling to its own scope. When a per-unit maximum follows another amount without a clear separator and does not state a cadence after its amount, do not inherit the preceding annual cadence. Preserve the ceiling as a separate candidate with unknown cadence rather than counting it as a second annual allowance.
- Migration: advance parser semantics to `issuer-benefit-intelligence@11`; reprocess v10 content snapshots in place without creating a new source revision.
- Reason: the live Chase product page states `$500 annually with a maximum of $250 per transaction`. Parser v10 attached annual cadence to both figures and dropped the transaction scope, which could overstate benefit allowance and mislead utilization matching.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, `tests/wallet/issuer-benefit-review-persistence.test.mjs`, and `evidence/implementation/a1-w1-issuer-benefit-v11-live-persistence-2026-12-07.md`.

## ADR-140: Require product identity before merging issuer benefit sources

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: issuer-host allowlisting is necessary but not sufficient to bind terms to a product. Catalog links, issuer-discovered terms URLs, and final redirect URLs must contain the product's identifying name tokens, with explicit sibling-variant checks for business/corporate/secured/student/tier/X slugs, unless the exact source URL is curated for that product. Persisted snapshots that fail the same product test are excluded from benefit projections and counted as unrelated source rows. Do not infer source applicability from issuer domain alone.
- Reason: a fresh Sapphire Reserve run followed issuer-host links to Sapphire Preferred and generic cardmember pages. Those pages generated Reserve-title matches and could mix sibling-card values into Reserve candidates. The candidate now rejects the known Preferred URL and prevents a previously stored sibling-card snapshot from affecting a Reserve wallet record.
- Tradeoff: source acquisition coverage is now 225 of 247 benefit products, leaving 22 without a product-specific candidate. Nine links accepted by the earlier host-only gate were excluded: six lacked enough product identity, and three omitted a sibling-variant qualifier. The stricter source boundary is intentionally allowed to reduce coverage until explicit product-specific sources are curated.
- Verification: cross-product persistence regression; product-source candidates across the full benefit catalog; five-issuer worker run; parser conflicts/freshness/replay tests; Chromium/WebKit desktop/mobile benefits and return/payment browser tests. No issuer terms become owner-confirmed through acquisition.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `packages/modules/wallet/issuer-benefit-worker.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, and `evidence/implementation/a1-w1-issuer-benefit-product-scope-2026-12-07.md`.

## ADR-141: Require source authentication before excluding an Amazon order reference from PAN scanning

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: a Luhn-valid 3-7-7 number is exempted from full-PAN scanning only when exactly one distinct reference is explicitly labeled as an Amazon order reference, the raw EML has one Amazon.com sender, and one `mx.google.com` Authentication-Results header reports a passing Amazon DKIM or DMARC identity. A separate PAN still blocks retention. Missing, ambiguous/multiple-reference, or non-Gmail authentication evidence fails closed.
- Reason: Amazon order references can satisfy Luhn and were being rejected by the raw-email retention boundary. Exempting any Amazon-labeled body span could also let an unauthenticated message disguise a card number as an order ID, so the exception remains tied to raw-source headers and one exact labeled span.
- Verification: importer tests cover the authenticated reference, unauthenticated lookalike, multiple distinct references, and a separate PAN in the same message; the Gmail worker integration processes synthetic cases with authenticated source headers and preserves the broader sensitive-data boundary.
- Evidence: `packages/platform/importers/index.mjs`, `tests/importers/importers.test.mjs`, `tests/platform/gmail-oauth.test.mjs`, and `evidence/implementation/a1-w1-amazon-persisted-lifecycle-qualification-2026-12-07.md`.

## ADR-142: Reconcile issuer wallet projections when a stable bank observation changes

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: fingerprint the current authorized issuer observation and last worker-projected wallet record. When a provider revises the same observation ID, update the existing automatic record only if its current wallet fingerprint still matches the worker's prior projection. Version-scope update IDs so a return to an earlier source value cannot replay a stale command receipt. Recover a worker stop between its wallet command and projection checkpoint when the current value exactly matches the newly derived source. Reflect pending/posted transitions; archive a derived record when its source is removed, unauthorized, or no longer uniquely attributable; recompute exact refund links after purchase changes. If wallet data diverged from the worker's recorded projection, preserve it and create one owner review action.
- Boundary: this reconciliation changes only automatic benefit-use/bonus-posting records from the owner-authorized issuer source. It does not confirm personalized benefit eligibility, welcome-offer eligibility, Amazon payment allocation, merchant acceptance, return completion, or posted refund treatment. Provider coverage and owner effort remain unknown.
- Reason: the Plaid importer updates rows in place while keeping `observation_ref` stable, but the prior downstream reconciler used that reference as a permanent deduplication key. Source corrections could leave obsolete derived wallet facts active.
- Verification: SQLite-backed tests for amount correction, pending transition, source revocation/removal, exact-refund de-linking, replay, and owner edit conflict; Node 26.13 full suite 570/570, zero skips; typecheck/build/bundle/971-ID scope checks. See `evidence/implementation/a1-w1-issuer-transaction-source-revisions-2026-12-08.md`.

## ADR-143: Scope shared issuer clauses to the benefit they govern

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: attach curated shared legal clauses only to the explicit product-benefit outline they support. For OnePay, shared points-program purchase clauses may populate `cashrewards-program`; they cannot manufacture matches or exclusions for annual fees, foreign-transaction fees, credit-score tools, card controls, or network perks. Parse source list rows as received rather than assuming browser-rendered numbering, and decode the observed numeric HTML apostrophe entity.
- Reason: the live page omits its visible list numbering from fetched text. The prior candidate also appended shared reward clauses to every benefit outline for the OnePay card, creating unsupported matches for card lock, no foreign transaction fee, and World Mastercard benefits.
- Boundary: source candidates stay unconfirmed and are effective-dated only by explicit issuer evidence. A fresh fetch does not make an old issuer edition current; source terms do not establish household enrollment or personal applicability.
- Verification: the six-product public-source run persists 40/40 synthetic drafts and removes the three unsupported OnePay outline matches; regressions reject cross-benefit contamination and preserve all seven exclusions. Full Node suite 573/573; typecheck, build, frozen bundle, and release-scope checks pass. Evidence: `evidence/implementation/a1-w1-issuer-benefit-source-qualification-v17-2026-12-11.md`.

## ADR-144: Reconcile exact Amazon order updates without replacing known or owner-reviewed facts

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: when an authorized clean mailbox source repeats one exact Amazon order reference, fill only empty facts whose current state is `unknown`, and only while the canonical order is a private pending automatic observation with undecided child items. Match item units by exact ASIN or exact normalized name with compatible unit ordinal. Preserve existing facts and provenance; do not merge stale, disputed, owner-confirmed, or decided facts. A different populated value, ambiguous item identity, inaccessible record, or update after owner confirmation becomes a separately linked non-automatic exception.
- Safety: revalidate the source batch/artifact, clean-scan and retention state, owner scope, and mailbox authorization inside the write transaction after asynchronous encryption. Store updates with the existing record's AES-GCM context and versioned command/audit/outbox path. Keep imported deadlines unverified; if a newly sourced exact date appears, queue one owner review action and no countdown.
- Reason: the exact order deduplicator previously linked complementary later email evidence but dropped its new date, total, currency, item amount, and explicit timing facts. This suppressed useful automation while the source evidence existed.
- Verification: three-message Gmail worker/SQLite fixture (sparse HTML order, later order update, exact return evidence), repository replay/conflict/confirmed-order regressions, retention revocation during asynchronous encryption, and actual AES-GCM persistence. The fixture measured six new order/item facts, zero manual record-entry actions, one owner item decision, 3/3 replay suppression, and source coverage `unknown`. Full Node suite 576/576, zero skips; typecheck/build/bundle/971-ID scope and `git diff --check` pass.
- Evidence: `packages/modules/purchases/repository.mjs`, `tests/fixtures/amazon-order-update-lifecycle-v1.json`, `tests/platform/gmail-oauth.test.mjs`, `tests/purchases/repository.test.mjs`, and `evidence/implementation/a1-w1-amazon-order-update-reconciliation-2026-12-11.md`.

## ADR-145: Preserve source scope across issuer benefit headings

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: treat each semantic HTML heading as a source-scope boundary during text normalization. Deduplicate repeated navigation/footer rows only within one heading region; retain identical legal clauses repeated under separate benefit headings. Apply named-sibling filtering to every structured term field so a clause naming another catalog benefit cannot populate the current benefit's schedule, merchant rules, enrollment, eligibility, exclusions, renewal, expiration, reversals, or reward rate.
- Parsing: recognize inflected renewal verbs such as “renews” and exclude those clauses from amount-cadence inference. Advance the parser version so persisted same-content snapshots are reprocessed with the new field-scope rules.
- Reason: the parser already isolated some amount passages but could leak non-money terms from a sibling benefit, erase repeated clauses across headings, and miss common renewal wording. These defects could make automated benefit preparation incomplete or assign a correct clause to the wrong card benefit.
- Verification: two-benefit negative/positive clause fixture; six-product issuer-source run against temporary encrypted file-backed SQLite records with close/reopen readback and SHA-256 source identifiers. Full Node suite 577/577; typecheck, build, bundle (638 wallet/971 total IDs), release scope (794/142/35), and targeted payment/return browser paths pass. Current source evidence is still partial; personalized applicability remains unknown.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `tools/qualification/issuer-benefit-representative-sources.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, and `evidence/implementation/a1-w1-issuer-benefit-section-scope-2026-12-11.md`.

## ADR-146: Pin FlexPerks benefit terms to exact U.S. Bank card routes

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: allowlist only the exact U.S. Bank FlexPerks Travel Rewards FAQ and Program Rules URLs for `us-us-bank-flexperks-travel-rewards`. Map “Airline Allowance” to the catalog's award-ticket incidental-reimbursement benefit only for this product. Preserve the per-round-trip award-ticket amount scope as source text, not annual cadence. Store the $25 statement-credit schedule and source restrictions as unconfirmed candidates. Missing issuer edition/effective dates leave the resolved schedule unknown; retrieval time is not an effective date.
- Reason: the pinned catalog had only an archived URL for this product while U.S. Bank publishes card-specific FAQ and Program Rules pages. Exact path and product binding improve acquisition without widening the issuer allowlist or treating another U.S. Bank card's terms as FlexPerks terms.
- Verification: exact-source and cross-product negative tests; parser regression proves $25 is money, redemption points are not an award, per-ticket scope is retained, and effective dates stay unknown. Two official source snapshots persisted through encrypted file-backed SQLite close/reopen. In the 16-product run, both FlexPerks sources succeeded, one of two catalog benefits matched, and both applicability values remained unknown. Full Node suite 586/586, focused issuer/persistence suite 57/57; typecheck, build, bundle and 971-ID release-scope checks pass.
- Evidence: `evidence/implementation/a1-w1-issuer-benefit-intelligence-v20-2026-12-11.md`; source hashes and field readback: `evidence/logs/a1-w1-issuer-source-coverage-v19-2026-12-11.json`.

## ADR-147: Preserve source-edition precision and redacted evidence provenance

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: preserve a source edition month as month precision and keep any separately stated program-effective date as distinct evidence. Do not synthesize a day or use document-level effective dates as a benefit's effective period. Treat long-number quote redaction as a specific provenance state: retain the source snapshot reference and exact redaction reason while leaving unsupported resolved values unknown.
- Source boundary: normalize PDF TOC leaders/page numbers and use exact product-scoped section boundaries when the catalog omits a section. Unmatched sections must not flow into the preceding benefit.
- Reason: the USAA guide's issue month and program date are distinct; dotted TOC labels caused noncatalog coverage sections to bleed into Extended Warranty; and a privacy-redacted long-number quote blocked an otherwise snapshot-bound source projection.
- Verification: USAA TOC and date-separation regressions; encrypted SQLCipher close/reopen/readback across 17 synthetic product records (87/87 projected); redacted quote metadata integration regression; v22 full suite, strict typecheck, optimized build, bundle and release-scope checks. Candidate passage coverage is 48/87, structured field coverage is 156/1,566 slots, and all 87 applicability values remain unknown. The generated catalog inventory finds 237/247 benefit products have allowlisted source candidates; 10 have none.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `packages/modules/wallet/issuer-benefit-worker.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, and `evidence/implementation/a1-w1-issuer-benefit-intelligence-v22-2026-12-11.md`.

## ADR-148: Redact long numeric sequences in persisted issuer clause candidates

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: redact long numeric sequences in extracted clause candidate values before wallet projection, while preserving explicit ISO and slash-form dates. Keep the original source quote withheld with the existing `long_numeric_identifier_guard` provenance reason and retain the exact source snapshot reference. Do not weaken the general wallet identifier guard.
- Migration: advance parser semantics to `issuer-benefit-intelligence@23`; reprocess retained v22 snapshots from identical source bytes without creating a new source revision.
- Reason: a live Ritz-Carlton source clause included a phone number. Quote redaction withheld the quote, but the unredacted clause candidate triggered the wallet identifier guard and rejected one otherwise valid source projection.
- Verification: numeric-clause regression preserves an explicit date and withholds the phone-bearing quote; the 18-product encrypted SQLCipher close/reopen run projected 96/96 benefit drafts with zero projection failures. Passage coverage is 50/96 and is not independently adjudicated; all 96 applicability values remain unknown.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, `tools/qualification/issuer-benefit-representative-sources.mjs`, and `evidence/implementation/a1-w1-issuer-benefit-intelligence-v23-2026-12-11.md`.

## ADR-149: Allow numeric issuer source URLs only from the exact persisted product snapshot

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: permit a long-number URL only below `catalogHint.issuerTerms` when a referenced snapshot exists in `issuer_benefit_term_snapshots` for the exact catalog product and the stored URL equals the value being persisted. Keep generic identifier screening and the payment-card Luhn check active. Unbacked, changed, cross-product, or out-of-scope numeric URLs remain rejected.
- Reason: an official ICBC product page uses a long numeric route ID, and a wallet projection of its otherwise safe source-bound benefit was rejected as a full account identifier.
- Verification: encrypted SQLite persistence test accepts the exact persisted product/snapshot URL, rejects an arbitrary numeric URL, and retains the existing sourced-money and Luhn regressions. The 19-product run projects 97/97 benefit drafts with zero failures.
- Evidence: `packages/modules/wallet/persistence.mjs`, `tests/wallet/persistence.test.mjs`, and `evidence/implementation/a1-w1-issuer-benefit-intelligence-v24-2026-12-11.md`.

## ADR-150: Bind ICBC Premier Visa Signature source passages to its exact product

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: allowlist the official ICBC product listing URL only for `us-icbc-us-premier-visa-signature`. Recognize the exact bullet-prefixed Visa Signature Concierge line as that product's benefit passage; do not merge the page into ICBC Preferred Visa or its separate shared Visa-benefit section. Source terms remain candidates.
- Boundary: the official page exposes no edition or benefit effective date. Do not infer currentness or personalized eligibility from retrieval time. The parser improves passage identification only; structured fields and account applicability remain unknown unless an exact source clause supports them.
- Reason: one benefit-bearing ICBC product had no official source candidate, and the official product page's bullet-prefixed label did not match the short catalog title under the existing precise matcher.
- Verification: product-specific source positive/negative tests; actual public-page source run matched 1/1 ICBC benefit outline and projected its synthetic record; applicability stays unknown. The overall 19-product passage count is 51/97 and is not independently adjudicated.
- Evidence: official source at `https://www.icbc-us.com/en/column/1438058793715253373.html`, `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, and the v24 qualification report.

## ADR-151: Keep issuer card-reward rules source-bound and unselected until resolved

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: extract card-level earning clauses, explicit clause-bound rates/caps/over-cap terms, exclusions and explicit effective dates into the existing issuer snapshot and private wallet projection. Reparse retained identical source bytes when parser semantics change. Compare only freshly fetched, non-stale candidates with the same normalized clause structure; report value disagreements across sources separately from differing tiers within one source. Do not infer a date from fetch time, merge paraphrases, choose among ambiguous tiers, or calculate household earnings from unconfirmed or personalized-unknown rules.
- Reason: the 428-product discovery catalog identifies products but does not provide a sufficiently structured, current or personalized reward schedule. Early regex extraction also duplicated illustrative examples and could misclassify explicitly negated earning clauses.
- Verification: source parser and SQLCipher replay/persistence tests, including a negative case that keeps parenthetical merchant/eligibility conditions distinct; 19-product public-source qualification with close/reopen readback; and conflict/tier UI flows in Chromium desktop and WebKit mobile. The sample produced 36 fresh comparable rates, zero effective dates, 35 unknown-applicability products and one unresolved within-source variant group; it is not independent precision/recall or household qualification.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `packages/modules/wallet/issuer-benefit-worker.mjs`, `apps/web/lib/wallet-benefit-http.ts`, `apps/web/components/wallet-benefits.tsx`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, `tests/e2e/wallet-benefit-catalog-drafts.spec.mjs`, and `evidence/implementation/a1-w1-card-reward-intelligence-2026-12-12.md`.

## ADR-152: Reject impossible issuer effective dates and reparse source snapshots

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: issuer date extraction must validate calendar components with a UTC round trip. Never accept JavaScript-normalized dates such as February 31. Invalid dates remain unknown; retrieval time does not supply a replacement effective date. Increment the parser version whenever date semantics change so identical retained source bytes are reparsed.
- Reason: a reproduced invalid ISO source date was accepted because `Date.parse` returned a normalized timestamp. An impossible date must not enter benefit or reward effective-date selection.
- Verification: invalid February 31 and month 13 remain unknown; valid leap-day evidence remains accepted; source snapshot worker tests persist the current parser version and reparse identical bytes after version changes.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, and `evidence/implementation/a1-w1-r0-automation-safety-qualification-v37-2026-12-12.md`.

## ADR-153: Persist catalog welcome-bonus references without inventing account terms

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: when automatic card preparation finds a supported community-catalog signup-bonus hint, persist one deterministic private estimated reference through the existing encrypted wallet/event path. Keep catalog snapshot metadata distinct from issuer evidence. Leave offer dates, issuer evidence, owner confirmation, and personalized eligibility unset until the owner verifies the accepted offer. Suppress duplicate references when an active owner-confirmed offer exists and make worker replay idempotent.
- Reason: card discovery followed by a form-only prefill still leaves routine record creation to the household. Persisting an explicitly unconfirmed reference completes that safe preparation step without treating public community data as a personal issuer offer.
- Verification: SQLCipher create/close/reopen/replay and confirmed-offer deduplication tests; 12 Chromium/WebKit desktop/mobile E2E cases; 610 full Node tests; build, typecheck, 971-ID scope and bundle checks. The pinned community snapshot yielded 187/251 normalizable bonus hints; this does not establish live source completeness, current offer accuracy, eligibility, transaction attribution, or household effort reduction.
- Evidence: `packages/modules/wallet/src/catalog-bonus-drafts.ts`, `packages/modules/wallet/issuer-benefit-worker.mjs`, `apps/web/components/wallet-bonus-center.tsx`, `tests/wallet/catalog-bonus-automation.test.mjs`, and `evidence/implementation/a1-w1-persisted-bonus-reference-automation-v38-2026-12-12.md`.

## ADR-154: Do not require a general issuer URL to persist a community bonus estimate

- Status: accepted for the isolated A1/W1 candidate; stable production remains unchanged.
- Decision: a safe, strictly normalized community signup-bonus hint may produce a private estimated reference when the sanitized product record has no safe issuer URL. Represent the URL as null and say it is missing in the interface. A catalog or product URL is never accepted-offer evidence. The household card record must be active; the catalog product's application status does not decide whether an existing household card is held.
- Reason: URL availability is unrelated to whether the snapshot contains a usable hint, and requiring it withheld 11 otherwise supported references. The prior coverage test also used raw catalog data and the product's issue status; use sanitized catalog records and active household card records for future measurement.
- Verification: 184/251 snapshot hints normalize through the production-safe record projection versus 173/251 with the prior URL gate; eleven link-less states pass responsive browser checks and one link-less record is created by the issuer-discovery-to-catalog-worker chain, persisted in file-backed SQLCipher, reopened, and replayed without duplication. Full unit/browser/build/typecheck/bundle/971-ID checks pass. This is community-hint preparation breadth only, not official coverage or account eligibility.
- Evidence: `packages/modules/wallet/src/catalog-bonus-drafts.ts`, `apps/web/components/wallet-bonus-center.tsx`, `tests/wallet/bonus-catalog-hints.test.mjs`, `tests/e2e/wallet-bonus-catalog-hints.spec.ts`, and `evidence/implementation/a1-w1-bonus-reference-coverage-and-source-link-correction-v39-2026-12-12.md`.

## ADR-155: Keep rule-specific effective dates off benefit-wide terms

- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: do not promote an effective-from date from a clause that scopes it to an eligibility, merchant, minimum, exclusion, or other narrow rule into the benefit-wide effective range. Retain the exact date-bearing clause as source evidence. Attach a date to an amount schedule only when the same source sentence states the schedule and its date. Preserve unknown/stale state when the source does not date the benefit schedule.
- Reason: the worker uses benefit-level dates during reconciliation of multiple term fields. A date for one booking restriction must not make every benefit amount, cadence, enrollment, or merchant term appear effective on that date.
- Verification: synthetic Amex-shaped parser and persisted-projection regression confirms the date remains in source clauses, benefit-wide dates stay unknown, and no dated/current schedule is created; 2/2 targeted tests, 615/615 full unit tests, build/typecheck, and 8/8 Chromium/WebKit desktop/mobile card-to-benefit browser cases pass. Official product page: `https://www.americanexpress.com/us/credit-cards/card/platinum/`. Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `packages/modules/wallet/issuer-benefit-worker.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, and the v41 implementation note.

## ADR-156: Keep headline allowance totals separate from recurring source schedules

- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: preserve an issuer headline amount as a candidate with unknown cadence unless the source independently states its period. Bind each recurring amount, type, cadence, and scope to its own source sentence. Parse currency decimals with a boundary that cannot backtrack from `$12.95` to `$12` before punctuation.
- Reason: one public Platinum page places annual headline caps beside smaller recurring-period allowances. Concatenating the heading with paragraph text falsely gives the headline the paragraph's monthly or quarterly cadence. A reproduced trailing-comma case also truncated `$12.95` to `$12`, which can materially misstate a financial term.
- Verification: fixture assertions preserve `$155`/`$12.95 per month`, `$400`/`$100 per quarter`, and other annual headline versus recurring schedule pairs; the persisted source report records candidates only. The full Node 26.13 suite passes 616/616; focused term tests pass 4/4; card/benefit E2E passes 8/8; 24 return-date cases pass across Chromium/WebKit desktop/mobile; payment matcher passes 5/5.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, and `evidence/implementation/a1-w1-issuer-benefit-intelligence-v42-2026-12-12.md`.

## ADR-157: Keep expanded issuer benefit evidence product-scoped and unresolved until dated

- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: add official consumer benefit outlines only for their exact product IDs. Bound the Chase Sapphire Preferred terms page to its Preferred section and stop before J.P. Morgan Reserve or Reserve shared-card sections. Permit the observed Preferred rewards-agreement redirect only as one exact source-to-target pair. Preserve source passages, amount schedules, cadence, enrollment, merchant constraints, eligibility, exclusions, renewal and date evidence as candidates. Do not resolve personal applicability, currentness, or calculation eligibility from source presence or retrieval time.
- Reason: the existing 428-product catalog contains useful but frequently unstructured community outlines; exact official-source terms can reduce repeated setup and downstream review, while shared pages, promotional variants and undated agreements can contaminate benefit or reward decisions if treated as confirmed.
- Verification: exact-product source and redirect positive/negative tests; Preferred/Reserve section-boundary parser test; Gold/Preferred SQLCipher close/reopen public-source qualification; 26/26 benefit draft persistence/projection. The sample has 128/546 candidate-bearing structured slots; 26/26 personal applicability states remain unknown; all five fresh comparable Preferred reward rates are undated; no independent accuracy adjudication or elapsed-time baseline exists. No household calculation uses these candidates.
- Evidence: `packages/modules/wallet/card-catalog.mjs`, `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `tests/wallet/card-catalog.test.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, and `evidence/implementation/a1-w1-official-benefit-intelligence-lifecycle-v46-2026-12-12.md`.

## ADR-158: Parse split Amex Gold reward rows without promoting undated rates

- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: for the exact official Amex Gold card URL only, join a rate heading, category heading and following detail row into one issuer-multiplier candidate. Bind explicitly stated annual spend caps to that candidate using integer minor units, including the issuer's `$K` abbreviation. Do not infer a per-dollar denominator, effective dates or personal applicability, and exclude rows outside the exact earning section.
- Reason: the official page's split HTML headings yielded no structured reward candidates in the 21-product sweep, and a broad merge could misclassify nearby promotion and benefit copy. The source also omits an edition date, so it cannot support current household calculations.
- Verification: the split-heading fixture checks six exact source candidates, both annual caps, an unrelated 9X negative case and the issuer footnote marker; live public-source persistence confirmed six candidates after encrypted database close/reopen. All six remain undated, and applicability is unknown. The reward conflict/unresolved-tier screens pass 8/8 across Chromium/WebKit desktop/mobile. Full suite 621/621, optimized build, typecheck, frozen 971-ID bundle and scope map pass.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, `evidence/logs/a1-w1-issuer-benefit-broad-v48-2026-12-12.json`, and `evidence/implementation/a1-w1-issuer-reward-tier-capture-v48-2026-12-12.md`.


## ADR-159: Canonicalize exact retired Chase URLs and attribute attempts by persisted source state

- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: map only exact Preferred and Reserve retired catalog paths, including the Preferred slash/no-slash variant, to their current product-specific Chase pages. Permit the Reserve rewards-agreement redirect only from its exact official route to the verified Reserve PDF. Keep other paths and cross-host redirects subject to the existing allowlists.
- Reason: the 21-product sample observed three failed Reserve/Preferred routes and a blocked Reserve agreement redirect. A second review found that the runner paired failed acquisitions to HTTP request URLs by array index, which was inaccurate when a redirect produced multiple requests. Acquisition attribution must use the worker's persisted source identity.
- Verification: focused tests check exact alias deduplication, Reserve PDF allow/deny boundaries and worker-source persistence. The runner now reads `source_url` and `last_attempt_at` for each unique worker tick. A refreshed 21-product encrypted close/reopen run acquired 42/42 source attempts; 130/130 drafts projected. These fetch and passage counts do not establish complete terms or accuracy. Full Node 26.13 suite: 623/623; optimized build and post-build typecheck pass; frozen 638-wallet/971-requirement bundle and 971 release-scope mapping pass.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `tools/qualification/issuer-benefit-representative-sources.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, and `evidence/logs/a1-w1-issuer-benefit-broad-v49-2026-12-12.json`.


## ADR-160: Preserve catalog product and evidence-generation boundaries

- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: retain legacy products in search, but do not project current financial facts when their only evidence is an archived page or belongs to a successor product/issuer generation. Show a dated source-scope note and source link in the UI; keep identifier-bearing evidence URLs out of wallet-record persistence. Skip benefit-draft creation when the pinned safe outline is empty.
- Reason: the discontinued Wells Fargo Bilt 1.0 community row linked to separate Bilt Card 2.0 products, and six other rows had only 2016–2021 archived issuer pages. Their catalog benefits and terms were not supported as current evidence.
- Verification: product projection/privacy tests cover all seven exclusions; bonus-reference tests reject archived hints while preserving an in-scope no-link synthetic reference; rendered card-catalog E2E verifies picker/saved state and display-only evidence links. Full suite 625/625; build, typecheck, bundle, scope map and diff check pass.
- Evidence: `packages/modules/wallet/card-catalog.mjs`, `apps/web/components/card-catalog-picker.tsx`, `apps/web/components/wallet-cards.tsx`, `tests/wallet/card-catalog.test.mjs`, `tests/wallet/bonus-catalog-hints.test.mjs`, and `evidence/implementation/a1-w1-catalog-source-scope-v51-2026-12-12.md`.


## ADR-161: Fetch exact issuer tracking redirects and store canonical evidence URLs

- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: for the exact observed USAA and Wells Fargo product routes, allow only the pinned same-host tracking redirect target. Fetch that exact target because the issuer redirects back to it when the tracking parameters are removed. Canonicalize the final URL before snapshot, evidence, linked-source discovery or wallet projection persistence. Unrecognized query parameters and every other product route continue to fail closed.
- Reason: source acquisition initially rejected these public redirects; removing the query before the request then reproduced redirect loops on 14 attempts. Source URLs with query tracking identifiers must not become evidence identities, while successful retrieval is needed for issuer source coverage.
- Verification: worker test proves the exact redirect is requested and the persisted source URL contains no query; tests reject altered/unknown parameters. All-in-scope synthetic SQLCipher run: 289/332 successful attempts, 1,766/1,766 drafts persisted and read back. Passage precision is not independently adjudicated; only 2,699/37,086 field slots have candidates and 257/258 fresh comparable rates are undated. Full suite 633/633; optimized build, typecheck, frozen bundle and release-scope map pass.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `packages/modules/wallet/issuer-benefit-worker.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, `evidence/logs/a1-w1-issuer-benefit-all-in-scope-v59-2026-12-12.json`, and `evidence/implementation/a1-w1-issuer-source-exact-redirect-qualification-v59-2026-12-12.md`.


## ADR-162: Canonicalize only the three verified current Bank of America business-card aliases

- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: normalize the observed obsolete Business Advantage Customized Cash, Travel Rewards, and Unlimited Cash source paths (with and without their slash redirect form) to the exact current product-specific official pages. Keep product identity and host validation mandatory; do not enable other redirects from these pages or broaden the Bank of America allowlist.
- Reason: the three sampled community paths followed a harmless path-normalization redirect and then moved to a product-specific current issuer page. The redirects were blocked because the final location changed to the issuer's `business` subdomain, even though the exact card product identity remained in the official URL. The Unlimited Cash source also duplicated the same final candidate after normalization.
- Verification: focused test checks all three aliases, rejects unexpected query parameters, and persists a worker snapshot only for the current exact product URL. The all-in-scope run reduces the source candidate URL count by one through deduplication and records 291/331 successful attempts; 40 failures remain. Full suite 634/634, build, typecheck, frozen bundle and release-scope mapping pass.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, `evidence/logs/a1-w1-issuer-benefit-all-in-scope-v60-2026-12-12.json`, and `evidence/implementation/a1-w1-issuer-source-canonicalization-qualification-v60-2026-12-12.md`.


## ADR-163: Run source acquisition before same-tick dependent projections

- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: the persistent worker polls authorized Gmail, Outlook, and Plaid sources before purchase/wallet effects, issuer transaction reconciliation, benefit preparation, reminder scheduling, action-inbox projection, and notification delivery. Downstream workers therefore observe rows and evidence created in the current tick before the worker sleeps.
- Reason: the previous order ran all downstream tasks before provider polling. Each fresh purchase, return, issuer transaction, or card observation waited at least one idle worker interval for propagation. Plaid card discovery also preceded benefit preparation by a later cycle.
- Verification: one regression asserts worker ordering; a database-backed synthetic Hosted Link fixture runs an actual transaction sync through `runWorker`, persists and discovers the card, then verifies benefit drafts are persisted in the same tick. Extracted terms and applicability remain unconfirmed; the fixture does not fetch live terms. Full Node 26.13 suite passes 635/635 with zero skips; build/typecheck, frozen 638-wallet/971-requirement bundle, and 971-ID release mapping pass.
- Evidence: `apps/worker/index.mjs`, `tests/platform/worker.test.mjs`, `tests/platform/plaid-transactions.test.mjs`, and `evidence/logs/a1-w1-unit-v61-2026-12-12.log`.


## ADR-164: Persist exact Amazon payment recommendations in the worker

- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: after source polling and issuer transaction reconciliation, prepare encrypted owner-private recommendations for confirmed Amazon orders only when a currently qualified posted card purchase exactly matches merchant, card suffix, minor-unit amount, currency, and order date. Use one shared strict candidate qualifier in worker and UI. Treat a transaction that exactly matches multiple orders as a conflict for every affected order. Keep recommendations separate from payment allocations and require owner review/confirmation before recording an association.
- Reason: computing candidates only after the owner opened a payment form repeated routine ledger lookup and did not make the result available to downstream worker flows. Automatic allocation would assert the parties' association without an explicit record; a recommendation removes that lookup while retaining the owner attestation. Cross-order matching is a concrete collision mode that a per-order uniqueness check misses.
- Verification: encrypted SQLCipher repository test covers exact persistence, owner isolation, cross-order ambiguity, replay, changed cardholder evidence and zero automatic allocations; worker test covers same-tick fan-out; Chromium desktop/mobile E2E captures pre-confirmation field population and verifies no duplicate Wallet ledger row after owner confirmation. Full suite 636/636, no skips; optimized build, typecheck, frozen bundle (638 wallet/971 requirements) and release-scope map (R1=794/R2=142/R3=35) pass.
- Evidence: `packages/modules/wallet/payment-candidates.mjs`, `packages/modules/purchases/repository.mjs`, `apps/worker/index.mjs`, `tests/purchases/payment-allocation-repository.test.mjs`, `tests/e2e/purchase-returns.spec.mjs`, and `evidence/implementation/a1-w1-worker-prepared-amazon-payment-reconciliation-v62-2026-12-12.md`.


## 2026-12-12 — Preserve explicit benefit-level dates on same-source schedule candidates (v63)
- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: when an issuer benefit's effective-from or effective-to field is explicitly observed and unambiguous in a captured benefit candidate, retain that date on amount-schedule candidates from the same exact product and source snapshot if the schedule lacks a more local date. Keep disputed, stale, missing, or source-mismatched dates absent. Do not derive dates from capture time or use a date from another benefit/source.
- Reason: issuers sometimes state the effective range in a separate sentence; persisted benefit-level date evidence was otherwise lost when building per-schedule review candidates, causing a stale owner rule to prefill and hiding current conflicts. Review remains bound to the exact current source snapshot.
- Verification: the encrypted SQLCipher worker test asserts source snapshot identity and dates for unique and competing schedules. The rendered form prefills the fresh $130 candidate and the conflict screen lists only the fresh $130/$140 schedules across Chromium/WebKit desktop/mobile. The broad 240-product run remains low-coverage and unadjudicated; no personal applicability or household calculation is inferred. Full unit, optimized build, typecheck, bundle, and 971-ID scope checks pass.
- Evidence: `packages/modules/wallet/issuer-benefit-worker.mjs`, `tests/wallet/issuer-benefit-review-persistence.test.mjs`, `tests/e2e/wallet-benefit-catalog-drafts.spec.mjs`, and the v43 effective-schedule logs.

## 2026-12-12 — Canonicalize only observed product-specific issuer routes (v67)
- Status: accepted for the isolated candidate; stable production unchanged.
- Decision: canonicalize the observed Barclays Princess product-page alias, the exact Wells Fargo Choice Privileges slash/referral variants for its two matching products, and the exact Chase Disney terms-to-PDF redirect. Persist only clean canonical evidence URLs. Reject unobserved query parameters and do not reuse a route for a different product.
- Reason: these exact routes were confirmed in live public-source qualification. The previous fail-closed redirect policy unnecessarily lost four source acquisitions. Product identity and issuer host checks remain mandatory; generic Frontier and Attune root redirects remain blocked.
- Verification: candidate normalization tests and a database-backed Disney worker redirect test pass. Live source qualification persists the Princess source, both Disney sources, and both Choice Privileges sources through synthetic encrypted database close/reopen. See `evidence/logs/a1-w1-issuer-redirect-followup-v65-2026-12-12.json`, `evidence/logs/a1-w1-issuer-choice-redirect-qualification-v66-2026-12-12.json`, and `evidence/logs/a1-w1-issuer-benefit-all-in-scope-v67-2026-12-12.json`.
- Limit: source candidates and parser outputs remain unconfirmed for personalized applicability; overall field candidate coverage is 7.18% and the Amazon household source is still synthetic.

## 2026-12-12 — Keep issuer source bodies bounded while accepting current Bilt guides (v69)
- Status: accepted for the isolated candidate; stable production unchanged.
- Decision: raise the issuer response maximum from 8 MiB to 12 MiB. Continue rejecting any declared or streamed response that exceeds that fixed bound before parsing.
- Evidence: two current official Bilt benefit PDFs are 9.2 MiB and 10.2 MiB. The public-source worker persisted both through encrypted database close/reopen; focused source coverage created and read back all 37 associated benefit drafts. A worker regression verifies a declared 12 MiB + 1 response is rejected before reading its body.
- Reason: the prior bound omitted directly relevant official benefit evidence. The observed 12 MiB ceiling captures these files while preserving a hard memory/input limit; no URL allowlist or confidence rules changed.
- Limit: source field coverage, personal applicability, precision, and household effort remain unqualified by this targeted run. See `evidence/implementation/a1-w1-bounded-issuer-pdf-coverage-v69-2026-12-12.md`.

## 2026-12-12 — Keep mixed-product issuer JSON fail-closed (v70)
- Status: accepted for the isolated candidate; stable production unchanged.
- Decision: do not ingest Capital One's `application/json` page-model route through generic recursive text extraction. Continue the existing unsupported-content-type behavior until that page model has an exact, tested VentureOne section boundary.
- Evidence: diagnostic extraction of the visible `content` subtree matched one catalog benefit, five clauses, and three reward-rate candidates, while also including Venture X and unrelated co-brand copy. The experiment was not persisted; the sanitized counts are in `evidence/logs/a1-w1-ventureone-json-scope-diagnostic-v70-2026-12-12.json`.
- Reason: source evidence must be tied to the correct product. Higher apparent field coverage is not acceptable if cross-card data can contaminate a household rule.
- Limit: one VentureOne official JSON source remains unsupported; the HTML product page is still acquired. This keeps a real source limitation visible.

## ADR-165: Fan out product-scoped issuer snapshots to each matching private account (v91)
- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: after any successful or failed issuer source attempt, reconcile the product-scoped snapshot into every active private card account using the exact supported product/version. When a new account's drafts are prepared and a source snapshot is already persisted, project that snapshot without waiting for a second issuer fetch. Keep each account's encrypted benefit records, source-bound review action, and owner scope separate.
- Reason: the source schedule is keyed by issuer/product/source URL, but the previous worker projected only into the triggering account. Another account holding the same card could remain without issuer evidence until the shared source became due again; a later-added account could wait a full refresh cycle.
- Verification: encrypted database regression proves two existing accounts receive one fetched snapshot and a third later-added account immediately reuses it; each applicability state remains unknown. Focused issuer tests 83/83 and full unit tests 645/645 pass; the rendered benefit E2E suite passes 40/40 across Chromium/WebKit desktop/mobile.
- Limit: source acquisition and field coverage remain incomplete (298/330 attempts; 7.33% of structured benefit-field slots with candidates; 265/267 fresh comparable reward rates undated; 4 unresolved variants; zero corroborated groups). The behavior does not qualify household eligibility, real data, elapsed-time savings, R0 or production.
- Evidence: `evidence/implementation/a1-w1-product-wide-benefit-projection-v91-2026-12-12.md` and the logs linked there.

## ADR-166: Project failed-refresh freshness to every matching card account (v92)
- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: after an issuer refresh failure, retain the latest source evidence and recompute its freshness for every active private account holding the exact supported product. Do not delete historical terms or keep a stale value looking current in accounts that did not trigger the shared product fetch.
- Verification: the encrypted file-backed worker test persists three matching account projections (including one added after acquisition), advances beyond the source freshness window, returns an HTTP 503 for refresh, and confirms the old allowance is retained with `stale` state in all three private benefit records. Focused issuer tests pass 83/83 and the full Node 26.13 suite passes 645/645 with zero skips.
- Limit: this preserves freshness semantics across local encrypted projections only. It does not establish source reachability, issuer term truth, personal eligibility, actual household records, or R0 qualification. The unchanged 240-product source report remains at 298/330 attempts and 7.33% candidate-bearing structured fields.
- Evidence: `evidence/implementation/a1-w1-product-wide-benefit-freshness-v92-2026-12-12.md` and `evidence/logs/a1-w1-unit-v92-2026-12-12.log`.

## ADR-167: Keep Wyndham business benefit facts source-bound and unselected without effective dates (v93)
- Status: accepted for the isolated automation candidate; stable production unchanged.
- Decision: pin only the observed Wyndham and exact Barclays term routes to this card product. Normalize the malformed co-brand terms link to the exact official perks page. Parse the cardmember 4% minimum in its cardmember clause and exclude the ordinary 2% member rate. For free-night redemption, retain only exact Business-card terms or the exact Business-card Barclays route; exclude the shared 10–25% family range and other card variants' rates. Retain redemption-edition, schedule, eligibility, and merchant clauses with source provenance; do not infer effective dates from page capture time or a program-wide terms date, and do not infer which card-opening edition a household account uses.
- Reason: the official terms distinguish member from cardmember rates and vary the discount by property. Other passages specify account-open-date redemption editions, qualifying terms, and annual credit caps. Treating those values as generally current or household-applicable would create false financial confidence.
- Verification: live public-source qualification fetched 4 unique snapshots successfully (5 requests including the pinned redirect), matched 11/11 catalog benefit outlines, and persisted 11 drafts, 44 projections, 55 revisions, and exact source candidates. The final Business-card discount candidates exclude the 25% Premier rate and generic range. All 11 applicability states remain unknown. Tests: 650/650 unit, 40/40 rendered wallet browser cases across four desktop/mobile Chromium/WebKit profiles; build, typecheck, bundle, and scope checks pass.
- Limit: source coverage is still partial and synthetic household persistence does not establish actual household effort, card terms, program eligibility, date applicability, or live qualification. The all-scope run refreshed coverage to 302/333 attempts, 2,825/39,028 candidate-bearing fields (7.24%), 264/266 undated reward rates, four unresolved variants, zero corroborated groups, and 1,774 unknown applicability decisions. Stable production and all 638 wallet/971 requirement IDs remain unchanged.
- Evidence: `evidence/implementation/a1-w1-issuer-benefit-wyndham-source-v93-2026-12-12.md`, `evidence/logs/a1-w1-wyndham-file-backed-qualification-v50-2026-12-12.json`, `evidence/logs/a1-w1-wyndham-live-source-qualification-v5-2026-12-12.json`, `evidence/logs/a1-w1-issuer-benefit-coverage-summary-v93-2026-12-12.json`, and v93 test logs.

## ADR-168: Parse source-edition dates from observed embedded terms markup (v52)
- Status: accepted for the isolated automation candidate; stable production unchanged.
- Decision: For the observed Wyndham terms page only, normalize a bounded source-header excerpt containing embedded HTML and literal escaped line breaks before matching a parenthetical date directly below a terms heading. Continue to store it only as `sourceAsOf`; never copy it into program, benefit, reward, or account effective-date fields.
- Reason: live acquisition demonstrated that clean fixtures did not reflect the source worker's actual normalized page representation. Treating capture time as an edition date would be inaccurate; dropping the explicit source date hides freshness evidence.
- Verification: live public acquisition and encrypted SQLite close/reopen persist `2026-10-29` at day precision. Four of four sources succeeded; 11/11 drafts persisted/projected; 44 projections applied; all benefit effective intervals and personal applicability remain unknown. Full unit suite 651/651, zero skipped; typecheck, build, bundle, and scope checks pass. The all-scope run reopened 240 databases and persists 1,774 drafts, but only 2,813/39,028 field slots have candidates; 1,068/1,774 outlines match, 265/267 reward candidates are undated, four variants remain unresolved, and none is corroborated.
- Limit: one source encoding is corrected; issuer-wide source and term coverage, independent accuracy adjudication, and household applicability remain incomplete. Owner time saved remains unmeasured. All-scope figures are not a broad coverage gain and were slightly below v93.
- Evidence: `evidence/implementation/a1-w1-wyndham-source-edition-encoding-v52-2026-12-12.md`, `evidence/logs/a1-w1-wyndham-file-backed-qualification-v52-2026-12-12.json`, and `evidence/logs/a1-w1-issuer-benefit-coverage-summary-v52-2026-12-12.json`.

## ADR-169: Keep issuer benefit renewal separate from allowance cadence (parser v62)
- Status: accepted for the isolated automation candidate; stable production unchanged.
- Decision: populate the renewal field only from explicit renewal language. Account-anniversary definitions and recurring allowance periods remain cadence or eligibility evidence; merchant posting delays remain processing/expiration evidence. Keep missing, conflicting, stale, or personalized terms unselected.
- Reason: an “each account anniversary year” statement establishes a period, not necessarily an issuer action that renews a benefit. Reusing that clause as both cadence and renewal overstated the source.
- Verification: Disney Inspire public-source qualification prepared, encrypted-persisted, closed/reopened, and projected 3/3 drafts; exact-unit and neighboring-section tests pass. A full 240-product acquisition rerun persisted 301/332 source snapshots. Full suite 653/653, zero skipped; typecheck, build, bundle, and frozen scope checks pass.
- Limit: 2/254 comparable reward rates have explicit effective dates; four variants unresolved, zero corroborated rules, all personalized applicability unknown, and field candidate coverage 7.37%. Amazon remains fixture-only and actual owner effort is unmeasured.
- Evidence: `evidence/implementation/a1-w1-issuer-benefit-cadence-renewal-boundary-v62-2026-12-12.md`, `evidence/logs/a1-w1-issuer-benefit-coverage-summary-v62-2026-12-12.json`, and v62 logs.

## ADR-170: Scope Amex Membership Rewards PDF terms by exact table row (parser v64)
- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: acquire the November 2026 Membership Rewards PDF only for the exact Everyday Preferred and Classic Green product IDs. Verify its five-row consumer roster and row order before extracting a card's rates. Retain the month-precision source edition separately from rule effective dates. Parse purchase-count bonus returns/credits as a reward adjustment. Keep all reward candidates unselected without an explicit rule interval and household applicability.
- Reason: the terms PDF contains parallel product rows. A prose-wide parse can leak neighboring cards' reward rates; a source edition month does not prove a rule's valid interval; and the 30-purchase bonus explicitly reduces counts for returns/credits.
- Verification: the synthetic fixture matches the publicly acquired $6,000 annual cap and 30-purchase billing-cycle threshold. Live source acquisition persisted one benefit and three reward candidates; SQLCipher close/reopen and unchanged-source replay retained one snapshot and one draft. The failed product-mismatch source stayed fail-closed. Focused tests 133/133; selected browser flows 8/8; return conflict regression 4/4 desktop/mobile Chromium/WebKit.
- Limit: one product and public source only; no independent issuer-term adjudication, personalized account applicability, broad Amex/current-rate claim, real household data, or actual owner effort. Prior 240-product coverage remains 7.24% candidate-bearing structured fields with four unresolved variants and 1,774 unknown applicability decisions.
- Evidence: `evidence/implementation/a1-w1-amex-mr-source-benefit-v64-2026-12-12.md`, `evidence/logs/a1-w1-amex-mr-source-persistence-v64-2026-12-12.json`.

## ADR-171: Keep public issuer acquisition offers separate from accepted household bonuses
- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: persist product-scoped public offer passages as source-linked candidates on the private review record. Where no complete community hint exists, create a deterministic issuer-only review candidate with unknown tracked reward, spend, and dates. Preserve source snapshot identity and freshness. Never infer which offer a household account accepted or start spend matching from public product text.
- Reason: a useful source candidate can automate routine preparation while preserving personalized offer and authorization boundaries; silently skipping cards without community hints and silently treating a public offer as a household contract are both incorrect.
- Verification: two synthetic positive paths, a sibling-product negative fixture, encrypted SQLite replay/reopen, and 24/24 Chromium/WebKit desktop/mobile rendered review executions. Focused worker tests 4/4; typecheck and optimized build passed; release-scope check verified all 971 mappings and the bundle check passed. A separate public-source sample fetched 3/3 allowlisted pages, matched 11/11 selected benefits, and replayed identical cached bytes idempotently twice.
- Limit: the three-page sample found zero public welcome-offer candidates and zero fresh comparable/effective-dated reward rates; 64/242 selected benefit fields had candidates and all 11 personal applicability states stayed unknown. Authored fixtures are not independently adjudicated; no coverage, precision, false-match, exception-rate, or owner-time measurement exists for the full product catalog or household. Owner acceptance and exact personalized dates remain unknown.
- Evidence: `evidence/implementation/a1-w1-official-acquisition-offer-chain-2026-12-12.md` and its cited browser log/screens.

### ADR-171 verification addendum — explicit unresolved variants
- New evidence: source snapshots can yield different public welcome offers for the same exact product. The projection retains both candidates in deterministic order, stores `multiple_public_candidates_unreconciled`, and keeps the bonus contract's financial reward and threshold unknown.
- Interface boundary: a community catalog draft is headed as a welcome-offer reference with an unverified state until owner confirmation; official candidates remain individually cited. A candidate-specific review action does not confirm the user's personalized offer.
- Verification: 5/5 encrypted worker tests; 4/4 focused parser tests; 24/24 browser executions across Chromium/WebKit desktop/mobile; typecheck, optimized build, 638-wallet/971-ID bundle, and 971-ID release mapping pass.
- Limit: selected public pages returned zero welcome-offer candidates. No household source coverage, precision, false-match rate, or owner-time saving is established. Stable production is untouched.

## ADR-172: Merge only compatible cross-source benefit schedule candidates

- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: deduplicate or enrich an amount-schedule candidate only within the exact product/benefit projection and only when amount, currency, kind, effective interval, and all explicit cadence/scope evidence are compatible. A generic candidate may inherit the unique more-specific cadence/scope profile; conflicting profiles stay separate. Preserve every source URL and snapshot reference on consolidated candidates and source evidence. Do not promote an undated schedule to a current value.
- Reason: the live Amex Gold pages independently state a $10 monthly Uber Cash amount and a $120 annual maximum; one page's headline omits cadence and cap scope. Keeping both generic and specific duplicates creates an unnecessary review conflict, while cross-combining two independently specific but mismatched profiles could invent terms. Effective date and account applicability remain separate uncertainty boundaries.
- Verification: synthetic encrypted worker regression covers two-source persistence, replay, compatible candidate consolidation, changed-source conflict separation, and date/applicability unknown states. A public-source sample persisted/reopened 8/8 drafts, acquired 2/2 sources, replayed 2/2 snapshots idempotently, and found 38/176 candidate-bearing benefit fields for the single sampled product. Issuer suite 94/94; full suite 660/660; typecheck, optimized build, bundle integrity and 971-ID scope checks pass.
- Limit: no independent human adjudication, catalog-wide v66 rerun, live household source, time-saved measurement, or personal applicability qualification. The latest all-catalog sample (prior parser/worker) remains 2,825/39,028 structured fields with candidates, 1,076/1,774 passage matches, 302/333 acquisitions, and all personal applicability unresolved. Zero manual draft-creation actions reflect a synthetic pre-seeded card.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `packages/modules/wallet/issuer-benefit-worker.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, `evidence/implementation/a1-w1-issuer-benefit-cross-source-partial-schedules-2026-12-12.md`, and the sanitized qualification result.

### ADR-172 verification follow-up — representative source sample

The 21-product v66 run reopened 21/21 encrypted stores, acquired 42/42 sources, persisted/projected 137/137 benefit drafts, had zero wallet write failures, and passed unchanged replay for all 21 products. It matched 98/137 benefit outlines and found 434/3,014 candidate-bearing fields (14.40%), with 45 stale and all 137 personal applicability values unknown. This is a selected public-source sample; no human accuracy review or household effort measurement was performed. The 240-product prior-parser result remains the latest all-catalog baseline and was not rerun under v66.

The subsequent v66 all-catalog run closes that last measurement gap: 240/240 encrypted database reopens, 1,774/1,774 drafts persisted/projected, 284/331 source attempts succeeded, 1,059/1,774 passages matched, and 2,772/39,028 fields have candidates (7.10%). 373/376 fresh comparable reward rates are undated; 5 variants remain unresolved; all 1,774 applicability values are unknown. Since public pages changed between runs, the lower aggregate is not attributed to the code change. No independent human review or household effort measurement exists; stable production and R0 are unchanged. See `evidence/implementation/a1-w1-issuer-all-catalog-v66-2026-12-12.md`.


## ADR-173: Preserve exact day windows and product scope for issuer acquisition offers

- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: acquire the official Bank of America Premium Rewards product disclosure only for that exact catalog product; preserve its offer window as `windowDays` and keep month windows separate. Store a public offer as a deterministic owner-review candidate, with applicability and personalized dates unknown. Keep the APR index date separate from source-edition and benefit-effective dates. Retain reward-rate, refund, eligibility, exclusion, and closure clauses only with their official source snapshot identity.
- Reason: an exact 90-day term cannot safely become a 3-month term, a public product offer cannot prove the household's accepted offer, and a variable-rate index date is unrelated to the offer or benefit effective period. Exact sibling-product scoping prevents Premium Rewards evidence from populating Premium Rewards Elite.
- Verification: actual public source acquired and persisted through the worker; 3/3 source attempts succeeded; 3 snapshots and 7/7 benefit drafts persisted; 2/7 benefit outlines matched; one private deterministic offer-review record preserved 60,000 points, $4,000 minimum spend, and 90 days; replay produced no additional attempt or duplicate record. Focused source and worker regressions pass; full Node 26.13 suite 667/667, typecheck, 638-wallet/971-ID bundle, and 971-ID scope checks pass.
- Limit: actual source is public and sourced, but no independent term adjudication, owner account, accepted offer, or current effective date was observed. Five benefit outlines remain unmatched; all seven household applicability states remain unknown. No owner effort or savings measurement was performed, and no R0 gate changed.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `packages/modules/wallet/issuer-benefit-worker.mjs`, `packages/modules/wallet/src/bonus-workflow.ts`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, `tools/qualification/issuer-benefit-live-source.mjs`, and `evidence/logs/a1-w1-bofa-premium-rewards-worker-v73-2026-12-13.json`.

## ADR-174: Group owner review for exact issuer benefit-purchase candidates

- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: after a complete authorized transaction scan, create one owner-private review action per benefit for the current set of unique posted observations that match an owner-confirmed exact purchase descriptor. Bind the obligation to the sorted observation identities and source fingerprints. Keep ambiguous, pending, or unauthorized evidence out; do not derive the applied credit amount or eligibility from purchase spend. Withdraw a superseded task when the source set changes, and leave current tasks stable on replay. Link the task to the private benefit workflow without exposing raw transaction references in action output.
- Reason: purchase candidates were visible only after navigating to Wallet Benefits, so newly observed exact matches did not proactively surface owner work. Grouping avoids one inbox interruption per purchase while preserving each transaction as a separate owner-reviewed candidate.
- Verification: synthetic encrypted SQLite and Chromium/WebKit desktop/mobile exercises cover four candidates, one grouped task, private scope, source correction, replay, and task withdrawal after exact owner entry. A 25,000-observation truncated-history case changes the candidate set and confirms an existing open task is reused instead of multiplying current tasks. Full suite 668/668; typecheck, build, frozen bundle and 971-ID map pass.
- Limit: this is source-triggered review preparation only. It does not auto-create benefit use, decide which purchases qualified, or show actual savings. Owner effort/time and live provider coverage remain unknown; stable production is unchanged.
- Evidence: `packages/modules/wallet/issuer-transaction-reconciler.mjs`, `packages/platform/action-center/index.mjs`, `apps/web/components/action-inbox.tsx`, `tests/wallet/issuer-transaction-reconciler.test.mjs`, `tests/e2e/wallet-benefit-issuer-candidates.spec.mjs`, and `evidence/implementation/a1-w1-purchase-benefit-review-inbox-2026-12-13.md`.

## ADR-175: Use persisted source identity to select current issuer benefit terms

- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: the source-state `last_content_sha256` identifies the current capture even when multiple revisions share a capture timestamp. Historical snapshots remain provenance-backed candidates, but do not contribute current term values. Conflicting current monetary schedules with the same kind, currency, and cadence remain disputed when the scope is equal or one scope is unstated; an expired freshness check clears the usable value and marks it stale. A corrected latest revision can clear a superseded historical dispute.
- Reason: timestamp ordering alone can select a superseded source capture on ties, and an unknown scope cannot safely disambiguate two different amounts. Persisted content identity and explicit stale state prevent that evidence from becoming a current household term.
- Verification: an encrypted-worker regression first failed by selecting the superseded snapshot; after the fix, a newer same-time revision replaced the old conflict and preserved earlier amounts as historical evidence. Full suite 674/674, scoped WebKit return-conflict 2/2, payment matcher tests 6/6 with 2/2 exact unique results and zero false suggestions on the independent 12-case fixture, typecheck, optimized build, bundle integrity and 971-ID map passed. The v75 240-product public-source persistence/replay run is summarized separately in the implementation evidence.
- Limit: this does not increase effective-date availability or prove source matching accuracy. In the public run only 2/406 fresh comparable reward rates were explicitly effective-dated, every personalized applicability decision remained unknown, and no owner effort or household savings were measured.
- Evidence: `packages/modules/wallet/issuer-benefit-worker.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, `tests/wallet/issuer-benefit-review-persistence.test.mjs`, and `evidence/implementation/a1-w1-issuer-benefit-source-identity-v75-2026-12-13.md`, and `evidence/logs/a1-w1-purchase-payment-merchant-boundary-v75-2026-12-13.log`.


## ADR-176: Keep source-stated post-cap cash-back tiers in one reward schedule

- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: when one source clause explicitly states a percentage before an annual spend cap and a lower percentage afterwards, store both percentages and the exact cap/cadence in the same source-backed reward candidate. Do not infer an effective date or household account eligibility.
- Reason: omitting the second tier can overstate reward projections beyond the issuer's stated cap. Splitting one sentence into separate candidates also creates a false same-source disagreement; a single tier schedule retains its relation and provenance.
- Verification: parser regression confirms a 200-basis-point rate through 5,000,000 minor units per calendar year followed by 100 basis points thereafter; the persisted live public-source projection survives database close/reopen and unchanged replay. Full suite 675/675, typecheck, optimized build, bundle and 971-ID release mapping passed. The sourced rate rendered and its source clause opened in four Chromium/WebKit desktop/mobile browser profiles.
- Limit: the public page did not state source-effective dates; personalized account terms and applicability remain unknown. No household spending calculation or savings qualification is claimed.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, and `evidence/implementation/a1-w1-issuer-benefit-source-intelligence-v76-2026-12-13.md`.

## ADR-177: Preserve fixed-night acquisition awards as certificate candidates

- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: represent a bounded issuer welcome-offer clause that awards a fixed number of free nights as `certificate`, with the count and unit label intact through source persistence, candidate projection, and owner-review prefill. Continue to require source-bounded offer context and retain the exact stated spend/window. Do not map the public candidate to an accepted offer, set account dates, or attribute transaction spend.
- Reason: the existing offer model supported certificates, but issuer parsing and projection silently dropped a common travel-reward form. Converting it to points or an estimated dollar value would be unsupported.
- Verification: section-boundary parser test, private encrypted worker qualification across the personal/business card pair, and rendered Chromium/WebKit desktop/mobile review forms all retain the offer type and leave acceptance unchecked. The 240-product run replayed 315/315 successful public sources unchanged and persisted the two Hyatt review drafts with exact product scoping.
- Limit: full-catalog candidate-bearing benefit term slots were 7.26%; only 3/407 fresh comparable reward rates were explicitly effective-dated and all 33 public welcome offers had unknown account applicability and no exact dates. Passage precision and household effort/time savings were not independently measured. All account acceptance and benefit applicability remain owner decisions.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `packages/modules/wallet/issuer-benefit-worker.mjs`, `apps/web/components/wallet-bonus-center.tsx`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, `tests/e2e/wallet-bonus-catalog-hints.spec.ts`, and `evidence/implementation/a1-w1-hyatt-issuer-offer-certificate-chain-v79-2026-12-13.md`.

## ADR-178: Preserve merchant-account setup and merchant boundaries as source candidates

- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: when exact product-scoped issuer text instructs a cardmember to add/link the card to a merchant account, retain an unconfirmed enrollment/setup requirement. Preserve a separate explicit merchant/territory clause for review. Do not treat either public clause as proof of personal eligibility or actual transaction qualification.
- Reason: a source saying “add your Gold Card to your Uber account” affects whether the allowance can be used, and “orders and rides with Uber in the U.S.” defines its merchant and geography. Hiding these conditions behind an unstructured passage adds avoidable owner research and creates false matches if treated as generic credit.
- Verification: exact Amex Gold source terms are parsed and persisted through encrypted worker close/reopen, with two issuer sources corroborating the monthly and annual schedules and source evidence retained. The UI source-review E2E passed Chromium desktop and WebKit mobile. U.S. Bank product mismatch routes remain fail-closed.
- Limit: pages state no effective edition/date for the observed schedules and cannot establish the held account's terms or eligibility. No transaction-to-benefit automatic matching or household time/value is qualified by this selected source run.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `tools/qualification/issuer-benefit-representative-sources.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, `evidence/implementation/a1-w1-issuer-benefit-link-and-program-term-coverage-v81-2026-12-13.md`, and `evidence/logs/a1-w1-selected-issuer-benefit-program-terms-v81-2026-12-13.json`.

## ADR-179: Compare and render source-stated issuer multiplier tiers

- Status: accepted for the isolated A1/W1 candidate; stable production unchanged.
- Decision: on the exact Amex Gold source route, attach a post-cap multiplier only when a nearby explicit restaurant/supermarket category label and matching already-parsed annual cap are present. Include issuer multiplier candidates in cross-source comparisons, and compare the headline rate, post-cap rate, cap value, cadence, and spend currency. Render the source-specific schedule in both candidate and disagreement review. Never select an effective or personalized household earning rate from public terms alone.
- Reason: the Gold source states 4X category rewards only up to annual thresholds and 1X thereafter. The parser previously kept the cap but missed the lower post-cap tier. Multiplier rates were also excluded from comparison and appeared as “Rate unavailable” in conflicts; this could conceal a source difference or overstate a spending projection.
- Verification: official product-page acquisition persisted the $50,000 restaurant and $25,000 supermarket calendar-year caps with 1X post-cap rates, then unchanged source replay survived encrypted database reopen. Parser tests cover matching and mismatching multipliers; Chromium desktop and WebKit mobile exercise both the post-cap schedule and 4X/5X source conflict. The 109-test issuer suite, 28-test lifecycle suite, 11/11 browser suite per project, typecheck, bundle gate, and 971-ID scope map pass.
- Limit: issuer product pages have no explicit source-effective date in this capture; actual household terms/applicability, independently adjudicated source precision, spending optimization, time saved, and savings remain unknown. The full 240-product run has 318 acquired snapshots and 1,108/1,774 benefit-outline matches, but this is coverage, not precision: 15 products have no successful source and 500/508 fresh reward candidates remain undated. Production and R0 are unchanged.
- Evidence: `packages/modules/wallet/issuer-benefit-intelligence.mjs`, `apps/web/components/wallet-benefits.tsx`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, `tests/e2e/wallet-benefit-catalog-drafts.spec.mjs`, and `evidence/implementation/a1-w1-issuer-reward-tier-reconciliation-v82-2026-12-13.md`.
