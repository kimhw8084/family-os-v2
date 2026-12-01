# Independent scenario oracle catalog
Every requirement gets a distinct test ID and acceptance statement in the register. The scenarios below are reusable seed cases, not substitutes for requirement-specific assertions. Implement tests for every ID; expand fixtures for distinct facts. Test code must show the exact expected behavior, not just page renders or non-null values. For R430–456 test route-specific journeys in desktop + mobile. For policy/document requirements inspect concrete artifacts and runtime enforcement. For live data coverage mark live separately. All money examples synthetic.

| Group | Test scenario / falsifiable oracle |
|---|---|
| R001–012 | Two members, shared AU and separate accounts; shared limit $10k counted once, member B private $2k invisible to A without grant; revoke B access and confirm 403, search and aggregate do not leak; add 50 fictional members without hard-coded cap. |
| R013–030 | Open card, replacement, AU, upgrade, close, refund after close; one persistent account, multiple physical IDs, original terms and history; duplicate input yields one record. |
| R031–044 | Same product with two effective versions and legacy override; old account remains on legacy rule after public update; conflict shown, evidence dated, missing field not invented. |
| R045–066 | Fixed clock eligibility with 5 qualifying openings, one unknown AU and exact rolling boundary; config-specific rule not global claim; unknown remains unknown, denied and withdrawn not counted unless rule says; no submit endpoint. |
| R067–086 | $4k threshold, $3k eligible + $100 fee + $1k pending + $200 refund; confirmed $2800, pending separate, $1200 left; multiple stages and dates; payout only after actual posting, missing alert after rule window. |
| R087–100 | Two members, $4k normal budget, two incompatible $3k thresholds; solver cannot assign $6k; compare feasible sequences exhaustive on small cases, include fees/referral/baseline and unknown offer eligibility. |
| R101–130 | Benefit-type fixture for each category; account monthly/shared vs per-AU annual; actual source, cadence and term state; inapplicable or unenrolled not counted as available. |
| R131–150 | $100 cap, $60 posted credit, $20 pending, then $10 reversal; $50 confirmed use/$50 remaining; pending separate; dedupe primary/AU, idempotent import, nontransaction proof. |
| R151–165 | $20 dining credit requires $40 otherwise unwanted order; rank $0 or negative incremental gain vs $20 existing purchase; include tip/delivery and overlap; unused rationally. |
| R166–188 | Fixed clock leap Feb 29, month-end, DST, distinct purchase/post and calendar/cardmember cycles; exact known dates and unknown unverified terms; detect lead time and change. |
| R189–200 | Simulate due date, failed push, retry, acknowledge vs settle; no dismissal until evidence, alert stale source, generic payload no private info. |
| R201–216 | $395 future fee, $250 realistically usable credit, $30 alternative rewards lost, $100 retention bonus conditional; compare incremental scenarios excluding sunk $900 welcome bonus, no double-count duplicated perk. |
| R217–239 | Pending credit/refund, points forfeiture, AU and recurring bill block ready; after review and external confirmation record closed, monitor remaining balance/refund; no closure network call. |
| R240–255 | Transfer 10k points A→B, two ledger entries single transfer; consolidated inventory not double count; no realization; expiry and fees visible; missing balance not zero. |
| R256–268 | 20k points replace $300 like-for-like fare with $50 surcharge: 1.25 cents/point, not $300 realized twice. Show range/valuation as-of. |
| R269–283 | Synthetic two-room trip cash vs award, fees, occupancy and cert constraints; stale quote blocks transfer recommendation; eligible pooling only. |
| R284–306 | Duplicate public offer, targeted offer belonging to B, expired promo, cap and activation: dedupe, correct owner, no expired ranking; compare historical sample. |
| R307–327 | $100 planned eligible purchase, 2% baseline, 4% alternative, $5 fee; net alternative $−1 vs baseline $2, do not recommend based on multiplier alone; test caps and accepted network. |
| R328–343 | $100 face purchased for $80, redeem $40 face; $8 realized discount, $12 unrealized discount remaining; promo funds distinct, reversal and no second accounting at purchase. |
| R344–362 | Autopay scheduled then returned; statement obligation remains, alert; promo APR expiration/unknown grace period; aggregate payments vs available funding, no automated pay. |
| R363–375 | $120 covered loss with $40 merchant refund and $80 settlement; realized recovery capped appropriately, no duplicate claim; date boundaries. |
| R376–389 | $300 bank bonus, $10k held 90 days with 4% alternative annual yield, fees/holding/direct deposit rules; model opportunity cost separately, cannot assume payout. |
| R390–413 | $100 bonus cash, $50 posted credit, $25 annual fee, $5 interest, $10 baseline = $110 incremental net (no other costs). Point earnings inventory only. Reimport/rebuild same ledger hash; independent sums. |
| R414–429 | Two feasible portfolios and one invalid due to capacity; compare known optimum, show solver status, uncertainty and binding constraints; update on rule change. |
| R430–456 | Each route with seeded data, true controls/drill links, empty/stale/error/unauthorized states, viewport 390/1440, screen-specific flows per screens.md; no mock/live confusion. |
| R457–476 | Global search, filtering, export, comparison, what-if, keyboard, focus, mobile safe-area, PWA install, no sensitive offline cache; persisted scope, no overflow. |
| R477–498 | Provider contract fixtures and authorized sandbox/API tests as available; import CSV/PDF/OFX/QFX and EML, malformed and revoked access, rate limit, missing period; no paid upgrade; actual account tests separately. |
| R499–512 | Import same file twice and overlapping statement; pending becomes posted, refund, out-of-order event, conflicting field; stable reconciliation and history, exact minor units. |
| R513–527 | Kill worker mid-job, restart, lease expiry, replay 3 missed days, only one outbox alert, monthly report; backup and retry evidence; run without agent. |
| R528–548 | Ask about scoped purchase using deterministic calculation, sources; malicious email tries reveal B/execute transfer; no leak or action; model off, essential queries work. |
| R549–569 | IDOR/CSRF/XSS/SSRF/malformed files, revoke session, permission matrix, secrets scan, encrypted backup restore, data deletion/export; verify private host separately. |
| R570–585 | Fresh install with pinned deps, no paid config, portability and backup migration, rollback from failed migration; audit licenses and zero required fees. |
| R586–600 | Independently run full test matrix, inject failed source and crash; verify traceability and exact release digest, failed gate blocks release, issue recorded and next action. |

Supplemental S001–020: verify absence of mutating finance endpoints, evidence lineage, typed missingness, coverage indicators, manual fallback, versioned rules, golden/property tests, no double count, no sensitive leak, optimizer refusal on stale critical facts, scoped consent, strict demo separation, exact package verification, cost guards, offline no-store, crash replay, restore key recovery, private deployment, accessibility, separate maturity status. Principles G01–18 each map to relevant requirement tests and a release gate; do not waive as subjective.
