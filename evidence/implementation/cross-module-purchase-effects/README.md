# Purchase refund to wallet effects slice

Status: engineering-tested, synthetic fixtures only. This note describes a bounded event-driven slice; it does not qualify live household sources, devices, deployment, or observation.

## P14 — owner-reviewed issuer refund treatment

`apps/web/app/api/v1/wallet/bonus-progress` now accepts an owner-only, same-origin, version-checked `PUT` for an existing active refund posting. The mutation may change only eligibility, the owner source label/reference, and the owner-confirmation flag; amount, currency, contract, date, posting state, and original purchase identity are reconstructed from the existing record and cannot be supplied as mutable fields. Anonymous access, stale record versions, and extra financial fields are rejected.

The owner may cite an HTTPS source locator or an exact private artifact reference. For an artifact reference the API requires a private, non-deleted, active-or-retained artifact, present encrypted blob, clean malware state, and a matching clean scan record. The `artifact:<uuid>` input form is normalized to the raw UUID before it enters the encrypted wallet record. This proves only that the owner cited available evidence; Family OS does not independently verify issuer terms or refund eligibility.

Worker replay preserves a known owner treatment only while the refund amount, currency, date, contract, original purchase, and cited reference still match. For an artifact citation, the artifact must still be private, non-deleted, active/retained, present, and backed by matching clean scan evidence; deleting it or invalidating that state returns the projected treatment to `unknown`. An HTTPS locator is only rechecked for safe URL shape and is never fetched or monitored. A subsequent full financial reversal changes the posting to reversed and reopens the unresolved principal.

The synthetic `CX-LEDGER` minimum scenario uses an independent exact-minor-unit oracle: one confirmed $6,150 purchase against a $6,000 threshold; one merchant-issued email notice and one $350 bank posting reconcile to $350 principal and $0 incremental gain. The open return intent leaves posted spend unchanged. Before owner review, spend remains $6,150 confirmed with $350 unresolved; after the owner cites a clean private artifact and marks the refund eligible, it becomes $5,800 confirmed and $200 short. Closure remains blocked. A shared order exposes only the owner-approved `label` and `state`, while the member cannot read the wallet refund. Replaying after consumer receipt loss preserves a still-valid owner review without adding records. Invalidating the cited artifact clears the review; reversing the bank posting returns bonus spend to $6,150, restores $350 unresolved, and keeps closure open.

This is still `IMPLEMENTED_UNVERIFIED` evidence. It uses synthetic owner input and does not prove live issuer policy, source completeness, or issuer-confirmed refund treatment.

## P15 — conditional bonus impact for an open return

The owner-only `/wallet/bonuses` view now joins the signed-in owner's active bonus contracts and postings to the owner's current refund workspace. A forecast is considered only for an active owner-confirmed posted bonus purchase and an exact linked refund expectation. Expected and posted net minor units are grouped by that original purchase; expectations with unresolved amounts are shown as open. Unknown or disputed reconciliation, currency mismatch, expectation above the original purchase, or missing exact values produces an `unknown` forecast rather than a numeric estimate.

The independent browser oracle uses $6,150 confirmed owner-eligible posted spend and a $6,000 threshold. A linked, open, owner-reported $350 refund expectation leaves the confirmed amount at $6,150 and the confirmed remaining amount at $0. Only the hypothetical case where the outstanding $350 later posts and qualifies under issuer terms shows $5,800 and a $200 shortfall. Issuer eligibility remains `unknown`. The callout says that the return remains available, no additional spending is suggested, and confirmed totals do not change before a refund posts and receives owner review. The return, refund expectation, and bonus forecast remain private to the owner; no external action is sent.

This satisfies bounded synthetic assertions for `CX006`, `CX007`, and `CX008` at `IMPLEMENTED_UNVERIFIED`. It does not discover household spending plans, make recommendations, verify issuer treatment, or qualify complete refund/source coverage. The pure forecast test also verifies that currency mismatch returns `unknown`.

## P16 — reward earning adjustment after refund or reversal

A signed-in owner may record an earning only for an active, exact posted USD purchase and a currently confirmed owner-private reward program. The owner supplies the exact rate, denominator, rounding rule and computed units and cites current private clean evidence. The server independently recomputes those units and rejects mismatches, unsafe or stale evidence, ineligible purchases, unconfirmed terms and duplicate purchase/program entries. A stable encrypted record identity prevents concurrent duplicates; the same command retry is idempotent. Balance snapshots remain independent from earning records.

The persistent purchase/wallet outbox worker now reconciles a reward earning whenever a linked exact refund changes or an owner-confirmed posted purchase reversal is added. It recomputes earning from net spend using the original earning terms and integer rounding, instead of subtracting separately rounded reward units. Deterministic encrypted adjustment projections make replay safe. A complete reversal archives the adjustment but preserves the original earning. Missing, stale or unclean evidence, unknown amounts, mismatched purchase/terms/currency, contradictory histories, over-refunds or unsupported coverage result in an unknown projection. The worker does not change balance snapshots or send external actions.

The independent synthetic oracle uses a $615.00 posted purchase at 2 points per $1: 12,300 units. An exact $35.00 posted refund recomputes net spend of $580.00 and 11,600 units, a 700-unit adjustment. An owner-confirmed $145.00 purchase reversal combined with that $10.00 refund recomputes zero net spend; an adjustment created before a full refund reversal is archived. Unclean evidence and invalid terms remain unknown. UI/API security checks reject anonymous and non-owner access, duplicate earning and altered computed units. No real reward provider was connected.

`CX009` is `IMPLEMENTED_UNVERIFIED` for this bounded synthetic slice. This does not qualify all reward program units, transfers, source completeness, real provider balances, statement credits or the full exact-release gate.

## P17 — private wallet economics ledger (`CX004`)

Wallet analytics now records owner-entered, encrypted economic events with distinct types for purchase/refund principal, cash bonuses, statement credits, reward redemption/savings/recovery, fees and costs, noncash credits, reward/transfer/cashback inventory, and avoided-loss estimates. The server parses exact USD decimals into integer cents and derives signs from the type. Unknown dates remain null. Only a dated, owner-confirmed event with an active private artifact and matching clean scan may be posted; unconfirmed pending or estimated events stay outside realized totals.

An event identity is derived from a normalized source reference hashed before persistence. Exact retries reuse the same record; reusing a reference with changed facts returns a conflict. Corrections append a posted reversal of the same kind, member and card account, with the opposite sign and an amount no greater than the unreversed remainder. Member writes and reads are scoped to the current signed-in owner identity; other household members cannot read or write the owner's records. Responses are private and no-store. The UI identifies coverage as owner-entered only and bank/issuer sources as not connected.

The independent synthetic oracle includes a $100.00 purchase principal, $40.00 refund principal, $18.50 realized redemption, $5.00 statement credit, $10.00 annual fee, $7.25 pending cashback inventory and $22.00 avoided-loss estimate. It expects $13.50 realized net after fees, −$46.50 cash flow, $40.00 refund principal (not gain), $7.25 inventory, and $22.00 estimated avoided loss (not cash). Negative cases cover anonymous access, member isolation, PAN-like identifiers, posted amounts without clean private evidence, changed idempotent replay, mismatched reversal kind/member/account, and over-reversal.

`CX004` is `IMPLEMENTED_UNVERIFIED` for this bounded owner-entry slice. It does not establish automatic account imports, complete household totals, issuer accounting, the remainder of the purchase-to-wallet event matrix, or exact-release qualification. No bank/issuer connection or external action is claimed.

## P18 — correction reporting and principal separation (`CX030`, `CX031`)

The same browser journey now appends a posted $10.00 reversal against the prior $100.00 purchase-principal event. The event remains linked to the original and is constrained to its type, member, card account, and remaining amount. The original entry stays visible in the private history. The summary changes cash flow from −$46.50 to −$36.50 and leaves realized net at $13.50. The $40.00 returned purchase principal and $22.00 avoided-loss estimate remain separate, so neither becomes reward gain or cash. This is a synthetic owner-entered correction; no merchant/bank feed is asserted to have sent it.

`CX030` and `CX031` are `IMPLEMENTED_UNVERIFIED` for this exact four-profile scenario. It does not establish complete household reconciliation, automatically detect account corrections, or qualify the exact release.

## P19 — issuer benefit credit reversal (`CX010`)

Benefit-use entries now allow a posted, negative reversal with `reversalOf` linked to the exact original posted use. The reversal requires a current owner-private clean-scanned attachment, owner confirmation, date, exact same benefit/account/member/currency and allowance period, and an amount within the unreversed remainder. The benefit API re-reads active history before accepting it; the allowance projection nets original use and reversal while retaining both events. The UI lists only confirmed posted credits and shows the remaining reversible amount.

The independent domain oracle records a $40.00 confirmed credit use and a $15.00 reversal, leaving $25.00 net used and $75.00 of a $100.00 monthly cap. The four-profile browser journey records a $12.34 use and a $2.34 reversal, changing remaining allowance from $87.66 to $90.00; both source events persist, and a $10.01 over-reversal against a $10.00 remainder is rejected. `CX010` is `IMPLEMENTED_UNVERIFIED` for explicit issuer-credit reversals only. A purchase refund by itself never changes the benefit allowance; purchase-to-credit linkage and issuer-specific refund treatment remain open. No issuer action or live source is claimed.

## P20 — complete purchase refund to bonus adjustment (`CX038`)

The bonus view now supplies exact total expected and posted net refunds separately to its deterministic forecast. A fully posted refund clears the conditional unposted-refund forecast instead of leaving a stale hypothetical. The linked negative bonus activity remains unresolved until owner review; posted money alone never proves issuer eligibility.

The four-profile UI/API scenario links a clean private $350 refund observation and owner-confirmed allocation to an exact $6,150 posted bonus purchase against a $6,000 threshold. The API rejects a $350.01 allocation against the $350 observation. The production outbox consumer runs against the isolated encrypted test database and persists one linked $350 refund activity. Before owner treatment review, confirmed eligible spend stays $6,150 and the refund remains unresolved. After the owner cites the private evidence and explicitly marks issuer treatment confirmed eligible, progress becomes $5,800 with $200 remaining. The negative amount is the refund of purchase principal, not reward gain. No merchant/issuer action is sent.

`CX038` is `IMPLEMENTED_UNVERIFIED` for this synthetic integration. It does not qualify source completeness, real issuer refund terms, unattended worker supervision, live devices, deployment, or household observation.

## Supported requirement IDs

- **CX004 (bounded):** private owner-entered USD ledger with exact type-derived signs, required private clean evidence for posted events, explicit unknown dates, separate principal/gain/inventory/estimate totals, deterministic hashed source identity, conflict-safe retries, and same-member/account bounded reversals. The browser flow verifies persistence, private scope and an independent exact-cent oracle; it does not qualify live account feeds or complete household totals.
- **CX030 / CX031 (bounded):** appending a posted source-backed purchase-principal reversal recalculates the private summary and retains both history entries. The exact oracle leaves $13.50 realized net unchanged while cash flow changes by $10.00, with $40.00 refunded principal and $22.00 avoided-loss estimates still separately labeled. These assertions do not prove all-source household totals.
- **CX010 (bounded):** an owner-confirmed issuer credit reversal is appended to the exact posted benefit use and recomputes the exact same-period allowance without deleting the source event. The merchant purchase refund branch remains unknown until purchase linkage and issuer terms are supported; no allowance is changed from refund alone.

- **CX005 (bounded):** a current owner-confirmed allocation can create a negative bonus activity only when its expectation names an exact owner-private `bonus_posting` purchase, its evidence is still clean/private, and the source observation is a known posted refund. The new activity uses exact minor units and keeps issuer refund treatment `unknown`. The bonus calculator therefore preserves confirmed spend and exposes the refund amount as unresolved; the worker never infers issuer eligibility.
- **CX006 / CX007 / CX008 (bounded):** an exact owner-linked open refund expectation produces a separate conditional threshold-shortfall alert while leaving confirmed bonus spend unchanged, suggesting no additional spending, and leaving the internal return intent available. The owner-facing scenario clearly marks issuer eligibility unknown and sets `externalActionSuggested: false` and `returnBlocked: false`.
- **CX011 / CX012 (refund blocker slice):** a persisted owner-private `refund_link` carries reconciliation status, principal recovered, and `incrementalGainMinor: 0`. The owner closure API consumes active linked and unmatched refund links alongside account-linked bonus obligations. Partial, reversed, unlinked, unverified, and unknown-issuer-treatment cases remain visible as owner-review blockers. It never closes an account or assumes forfeiture.
- **CX026 (transaction-boundary slice):** a refund expectation commits its source row, entity, command receipt, audit row and reference-only outbox event together. A test aborts the outbox insert and verifies every one of those writes rolls back; the success path observes one event. Worker consumers query the committed outbox.
- **CX027 (refund-consumer slice):** only committed `purchases.refund.allocation_confirmed` and `purchases.refund.observation_reported` events are read. Consumer receipts are durable. Wallet refs and command IDs are deterministic, so a replay after a wallet write but before receipt insertion reuses the same encrypted records. A delayed event for a superseded allocation rebuilds the current projection before receiving its receipt.

The refund projection rows below remain bounded to their named IDs. The separate P16 `CX009` row covers only exact owner-confirmed reward earning recomputation for linked posted refunds and purchase reversals. None of these slices claims statement-credit recalculation, full merchant source coverage, or automatic issuer treatment.

## Contract

`createPurchaseRepository(...).refundEffectWorkspace(principal, expectationRef)` returns one owner-scoped expectation and all of its observations, current allocations, append-only allocation history, and deterministic refund reconciliation. It avoids the household-wide page caps of the display workspace. The worker validates the owner membership and role, reads source facts through that repository method, and writes only via the encrypted wallet repository.

`processPendingPurchaseWalletEffects(db, { purchaseRepository, walletRepository }, { now, limit })` consumes supported outbox events. The worker is wired to call it each tick and is enabled at private worker startup with the same platform payload cryptor used by each repository.

For an accepted allocation, the wallet receives:

- one `bonus_posting` with `kind: refund`, `posting: posted`, exact negative `amountMinor`, `eligibility: unknown`, `ownerConfirmedEligibility: false`, the clean evidence reference, and the exact original bonus purchase reference;
- one `refund_link` record keyed to that expectation, with current allocation refs, activity refs, reconciliation state, principal recovery, zero incremental gain, unknown issuer treatment, source coverage `owner_reported_only`, and closure state.

For a fully reversed posted observation, the corresponding bonus refund posting is marked `posting: reversed`; the refund link remains an open closure obligation for owner follow-up. A missing purchase link or invalidated evidence creates no bonus activity and leaves the refund link open.

All monetary calculations use integer minor units. Wallet records are owner-private encrypted records. The consumer checks allocation lineage and event subject, source artifact, membership role, purchase owner, exact wallet purchase, and clean evidence before applying the bonus effect. A corrected allocation adds a new source record and supersedes the prior wallet projection through a new wallet-record revision; the source allocation remains append-only and its original amount is retained in wallet revision history. Current bonus progress includes only active projections for the current owner-confirmed allocations. If a current allocation loses evidence or fails its purchase/contract link, its prior wallet projection is archived. Replayed old allocation events still reconcile the current state instead of leaving stale bonus spend. No external merchant, issuer, or financial action is sent.

## Architecture decision

The worker owns the projection; the purchase repository remains the source of truth for refund allocations and observations, and the wallet repository remains the source of truth for bonus activities and closure projections. No cross-module table writes or migration were needed. The effect and receipt commits are separate, so deterministic record/action identities provide replay safety across a crash between them.

P14 adds an owner-facing, versioned treatment review on the encrypted wallet projection. It does not move eligibility decisions into the worker: the worker carries a valid owner assertion across replay but clears it when its cited evidence or matching refund facts are no longer valid.

## Known lifecycle gaps

- The owner closure API consumes linked and unmatched refund links and keeps unresolved cases blocked. No issuer closure action or account lifecycle change is automated.
- Owner-reviewed issuer treatment can now update the active wallet bonus projection, but it is not an issuer verification. The purchase refund link retains its independent closure obligation until the owner resolves that obligation through the existing closure workflow.
- Allocation corrections now reconcile superseded wallet projections and retain the old amount in revision history. This does not resolve issuer eligibility or statement-credit effects.
- The slice reads only owner-reported refund facts. It does not add issuer/bank ingestion, policy coverage, or proof that any provider source is complete or live.

## Verification

Commands and final outputs are retained in `logs/` next to this note after each phase verification:

- `logs/unit.log`: full unit suite (`npm run test:unit`).
- `logs/refund-effects.log`: purchase refund effects, purchase cross-module, and worker integration suites.
- `logs/refund-correction.log`: correction/reversal projection, purchase reconciliation, and worker integration suites.
- `../../logs/p11-refund-correction-unit.log`: full root unit suite after correction reconciliation (268 passed, 0 failed, 0 skipped).
- `../../logs/p11-refund-correction-typecheck.log`: strict TypeScript check (exit 0).
- `../../logs/p11-refund-correction-build.log`: production build (exit 0).
- `../../logs/p12-wallet-closure-refund-e2e-final.log`: the owner closure API/refund-blocker journey in Chromium/WebKit desktop/mobile (4/4; zero skips). This validates the closure view separately; the browser test does not invoke the refund worker.
- `../../logs/p13-cx026-cx027-unit.log`: full root unit suite after the outbox rollback test (269 passed, 0 failed, 0 skipped).
- `../../logs/p14-unit.log`: full root unit suite with the owner review and CX-LEDGER scenario (270 passed, 0 failed, 0 skipped).
- `../../logs/p14-typecheck.log`: strict TypeScript check after the owner treatment route and clean-artifact evidence gate.
- `../../logs/p14-build.log`: production build after the owner treatment route and clean-artifact evidence gate.
- `../../logs/p14-refund-treatment-e2e.log`: owner review journey in Chromium/WebKit desktop/mobile (4/4; zero skips), including imported private clean-artifact citation, anonymous rejection, stale-version conflict, and immutable amount.
- `../../screens/wallet-refund-treatment-{chromium-desktop,chromium-mobile,webkit-desktop,webkit-mobile}.png`: reviewed refund state across the four browser profiles.
- `../../logs/p15-unit.log`: full root unit suite after conditional forecast integration (271 passed, 0 failed, 0 skipped).
- `../../logs/p15-typecheck.log` and `../../logs/p15-build.log`: strict TypeScript check and production build for P15 (both exit 0).
- `../../logs/p15-e2e.log`: exact linked $350 return-expectation and bonus-shortfall journey in Chromium/WebKit desktop/mobile (4/4; zero skips).
- `../../logs/p15-wallet-bonuses-e2e.log`: bonus privacy and owner refund-treatment regression journeys in Chromium/WebKit desktop/mobile (8/8; zero skips; the file serializes its two shared-fixture writes).
- `../../logs/p15-wallet-bonuses-e2e-parallel-sqlite-lock.log`: retained first parallel-run failure showing `SQLITE_BUSY_SNAPSHOT` during concurrent member signup; serialization fixed the shared-fixture race and the default runner passes.
- `../../screens/bonus-return-forecast-{chromium-desktop,chromium-mobile,webkit-desktop,webkit-mobile}.png`: conditional forecast UI at desktop and mobile viewport sizes.
- `../../logs/p16-unit-full.log`: full root unit suite after reward event persistence and recomputation (276 passed, 0 failed, 0 skipped).
- `../../logs/p16-typecheck.log` and `../../logs/p16-build.log`: strict typecheck and production build after P16 (both exit 0).
- `../../logs/p16-wallet-rewards-e2e.log`: persisted reward earning, privacy, duplicate rejection, exact recomputation and invalid computed units in Chromium/WebKit desktop/mobile (4/4; zero skips).
- `../../logs/p16-purchase-closure-e2e.log`: purchase-return and wallet-closure regression journeys across Chromium/WebKit desktop/mobile (24/24; zero skips).
- `../../screens/wallet-rewards-{chromium-desktop,chromium-mobile,webkit-desktop,webkit-mobile}.png`: reward earning view at desktop and mobile viewport sizes.
- `../../logs/p17-ledger-unit-full.log`: full root unit suite after CX004 ledger integration (279 passed, 0 failed, 0 skipped).
- `../../logs/p17-ledger-typecheck.log` and `../../logs/p17-ledger-build.log`: strict typecheck and production build after P17 (both exit 0).
- `../../logs/p17-ledger-e2e-all-profiles.log`: persisted ledger, exact summary, replay, member privacy and negative cases in Chromium/WebKit desktop/mobile (4/4; zero skips).
- `../../screens/wallet-ledger-{chromium-desktop,chromium-mobile,webkit-desktop,webkit-mobile}.png`: P17 analytics/entry view across four browser profiles; phone form was visually reviewed after switching to a single column.
- `../../logs/p18-ledger-correction-e2e-all-profiles.log`: linked purchase-principal correction, rederived cash flow, unchanged realized gain and preserved history in Chromium/WebKit desktop/mobile (4/4; zero skips).
- `../../screens/wallet-ledger-correction-{chromium-desktop,chromium-mobile,webkit-desktop,webkit-mobile}.png`: private ledger after the exact linked correction.
- `../../logs/p19-benefit-reversal-unit.log`: full root suite after CX010 issuer-reversal support (280 passed, 0 failed, 0 skipped).
- `../../logs/p19-benefit-reversal-typecheck.log` and `../../logs/p19-benefit-reversal-build.log`: strict TypeScript check and production build (both exit 0).
- `../../logs/p19-benefit-reversal-e2e-all-profiles.log`: exact owner-private use/reversal, allowance recomputation, over-reversal rejection, anonymity/member isolation and UI flow in Chromium/WebKit desktop/mobile (4/4; zero skips).
- `../../logs/p19-benefit-reversal-e2e-initial-stale-oracle.log`: initial attempt caught the pre-reversal `$87.66` expected value after the new exact reversal correctly returned `$90.00`; the oracle was updated and all four profiles passed on rerun.
- `../../screens/wallet-benefit-reversal-{chromium-desktop,chromium-mobile,webkit-desktop,webkit-mobile}.png`: private benefit allowance and both retained source events after issuer reversal.
- `../../logs/p20-unit-full.log`: complete root unit suite after P20 (280 passed, 0 failed, 0 skipped).
- `../../logs/p20-typecheck.log` and `../../logs/p20-build.log`: strict typecheck and production build for P20 (both exit 0).
- `../../logs/p20-cx038-e2e-all-profiles.log`: complete purchase return, posted refund, clean-evidence allocation, production outbox consumer, owner issuer-treatment review, exact bonus recomputation and over-allocation rejection in Chromium/WebKit desktop/mobile (4/4; zero skips).
- `../../logs/p20-cx038-e2e-initial.log`: retained initial diagnostic run that exposed an incorrect app route and mismatched synthetic return reference; corrected before final qualification.
- `../../screens/cx038-purchase-refund-bonus-{chromium-desktop,chromium-mobile,webkit-desktop,webkit-mobile}.png`: private owner-reviewed bonus adjustment at desktop and phone viewports; these are synthetic screens.
- `../../logs/p20-full-e2e-matrix-serial-fixed-checks.log`: complete 85-test suite on Chromium desktop, WebKit desktop, Chromium mobile emulation, and WebKit mobile emulation (340/340 total; 0 failures, 0 skips). Tests ran serially to avoid shared synthetic SQLite fixture contention.
- `../../logs/p20-closure-all-profiles.log`: focused CX012 private closure and refund-blocker journey across all four browser profiles (4/4; 0 skips).
- `../../logs/p20-purchase-browser-targeted-serial-v2.log`: PR033 and CX038 purchase journeys across all four browser profiles (2/2 per profile; 0 skips).
- `../../logs/p20-unit-full-after-e2e-helpers.log` and `../../logs/p20-typecheck-after-e2e-helpers.log`: final unit suite (280/280; 0 skips) and strict TypeScript check (exit 0) after test helper edits.
- `../../logs/p20-bundle-check.log`: binding bundle checksum and requirement/screen/traceability validation (exit 0).
- `../../logs/p20-exact-release-audit.log`: exact-release verifier output; register shape and bundle are valid, but the release is correctly blocked by 0/971 passing requirement IDs, incomplete Q0–Q8, Q9 blocked, and no exact release commit.
- `../../logs/p20-full-e2e-matrix-2-worker-diagnostic.log`, `../../logs/p20-full-e2e-matrix-6-worker-diagnostic.log`, `../../logs/p20-full-e2e-matrix-6-worker-initial-diagnostic.log`, and `../../logs/p20-full-e2e-matrix-serial-closure-diagnostic.log`: retained intermediate runs; parallel WebKit runs exposed interaction instability, and the first serial run isolated the unchecked closure confirmation. The corrected serial 340/340 run above is the current full-matrix result.
- `logs/typecheck.log`: `npm run typecheck`.
- `logs/build.log`: `npm run build`.
- `SHA256SUMS.txt`: SHA-256 for the implementation, tests, note, and current phase logs. The manifest is regenerated after code or log changes.

The P20 browser journey invokes the production `processPendingPurchaseWalletEffects` outbox consumer against an isolated encrypted test database and drains the follow-up wallet event. It does not qualify the long-running worker supervisor, live source inputs, or host recovery. The separately verified owner closure API renders its persisted refund-link projection.

The `CX005`, `CX011`, `CX012`, `CX026`, and `CX027` mappings include bounded synthetic refund projection and worker assertions. `CX006`–`CX008` have a persisted forecast/browser slice in addition to pure arithmetic assertions. `CX009` has the P16 bounded exact reward recomputation slice, `CX004` the P17 owner-entered typed ledger slice, `CX030`/`CX031` the P18 correction/reporting checks, `CX010` the P19 evidenced issuer-credit reversal, and `CX038` the P20 complete synthetic purchase-refund-to-bonus UI/outbox flow described above. The register is 178/971 `IMPLEMENTED_UNVERIFIED`, 793 `NOT_STARTED`, and 0 `PASS_ENGINEERING`; no row here is an exact-release qualification. Automatic purchase-refund/issuer-credit treatment, broader event families, full reward and statement-credit lifecycles, source variants, all remaining requirement rows, exact-release gates, and live household qualification remain open.

## P21 — order-to-Wallet payment allocations (CX001/CX002)

The owner can link a confirmed purchase order to one or more existing posted Wallet purchase-principal entries. Each allocation is exact integer minor units in the same currency. A Wallet entry must have an active account/member relationship, current transaction-scoped clean private evidence, and a current owner-confirmed `account_party` record for the same member, account, supported role, and effective transaction date. A shared payment can fund multiple orders up to its source amount; an order can have split tender up to its confirmed total. Hashed source locks serialize cross-order and order-total caps. Corrections append a revision and retain the prior allocation; raw IDs and the ledger reference stay encrypted or hashed. Reconciliation becomes unknown when the current payment, cardholder, membership, account, or evidence source no longer qualifies.

The link is an owner assertion and source coverage remains `owner_entered_only`; the UI says issuer verification is `not_connected`. It does not create a second Wallet ledger event, rewrite a posted amount, establish issuer authorization, or submit any external action. A payment missing current cardholder evidence is not offered as an allocatable source.

The independent exact arithmetic scenarios use a $400 order split into $125 and $275 posted payments, a single $400 payment shared by two orders, a correction that preserves lineage, and rejection when combined allocations exceed a source or order cap. Repository tests additionally check encrypted cross-link storage, idempotent retries, stale evidence and archived cardholder evidence. The browser journey is synthetic and verifies an owner link while asserting that the Wallet ledger entry count and total remain unchanged.

Verification artifacts:

- `../../logs/p21-payment-allocation-focused-tests.log`: payment allocation validator and repository tests (7/7 passed; 0 skipped).
- `../../logs/p21-payment-allocation-unit-full.log`: full unit suite (287/287 passed; 0 skipped).
- `../../logs/p21-payment-allocation-typecheck.log`: strict TypeScript check (exit 0).
- `../../logs/p21-payment-allocation-e2e-all-profiles.log`: CX001/CX002 owner flow on Chromium and WebKit desktop and mobile emulation (4/4 passed; 0 skipped).
- `../../logs/p21-full-e2e-matrix-all-profiles.log`: full serial regression matrix, 86/86 passed in each of Chromium desktop, WebKit desktop, Chromium mobile emulation, and WebKit mobile emulation (344/344; zero skips).
- `../../logs/p21-payment-allocation-build.log`: production build completed successfully (exit 0).
- `../../logs/p21-payment-allocation-layout-fix-e2e-chromium.log`: focused Chromium desktop regression for the corrected private Wallet ledger layout (2/2 passed).
- `../../logs/p21-full-e2e-matrix-parallel-diagnostic.log`, `../../logs/p21-full-e2e-matrix-serial-fixture-diagnostic.log`, `../../logs/p21-payment-allocation-regression-e2e-cold-start-diagnostic.log`, `../../logs/p21-payment-allocation-regression-e2e-pointer-failure-diagnostic.log`, `../../logs/p21-payment-allocation-production-e2e-chromium.log`, and `../../logs/p21-wallet-ledger-pointer-with-payment.log`: retained diagnostic runs; not qualification evidence.
- `../../screens/purchase-payment-links-{chromium-desktop,chromium-mobile,webkit-desktop,webkit-mobile}.png`: synthetic order and linked-payment screen captures.

CX001 and CX002 move to `IMPLEMENTED_UNVERIFIED` for the described synthetic allocation/link flow only. They do not qualify issuer-side payment identification, actual cardholder authorization, current merchant-order ingestion, source completeness, full wallet/order reconciliation, or exact release. The root register now records 180/971 `IMPLEMENTED_UNVERIFIED`, 791 `NOT_STARTED`, and 0 `PASS_ENGINEERING` (wallet 62, platform 36, purchases 65, cross-module 17). The exact-release audit `../../logs/p21-exact-release-audit.log` returned `BLOCKED` (exit 1; 0/971 `PASS_ENGINEERING`; 981 blockers; Q0–Q8 incomplete; Q9 blocked; no release commit). The exact-release gates remain unsatisfied.
