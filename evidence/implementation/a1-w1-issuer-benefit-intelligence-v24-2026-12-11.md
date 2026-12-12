# A1/W1 issuer benefit intelligence v24

Status: isolated candidate engineering evidence only. Stable production and all nine R0 gates are unchanged; the 971 requirement IDs remain preserved. No household data or financial/merchant action was used.

## Official ICBC card-specific source

Added the official [ICBC Premier Visa Signature product page](https://www.icbc-us.com/en/column/1438058793715253373.html) only for `us-icbc-us-premier-visa-signature`. The page lists several ICBC cards, so product identity is pinned to the exact product in the source registry and a negative test rejects merging it into ICBC Preferred Visa. Parser v24 recognizes the bullet-prefixed `24/7 Visa Signature Concierge Service` line as one passage for the matching benefit; it does not treat the page's separate shared Visa-benefit section as that benefit. The run persisted and projected **1/1** synthetic ICBC benefit draft and matched **1/1** outline.

The page has no explicit edition or benefit effective date. Its fetch time does not establish current terms, the bonus's personalized eligibility, enrollment, or account applicability. The one ICBC applicability state remains unknown. This reduces the catalog URL-candidate inventory from nine uncovered products to **eight**, without claiming page reachability or coverage for those eight.

## Numeric official source URL persistence boundary

The official ICBC route has a long numeric path identifier. The wallet's general identifier guard correctly rejected the source projection because that path looked like a financial identifier. The guard now accepts a numeric URL only below `catalogHint.issuerTerms` when the referenced snapshot exists in the encrypted database for the exact catalog product and its stored source URL equals the value. The card-number Luhn check still runs, and unbacked or changed numeric URLs remain rejected. A persistence regression checks the exact snapshot URL succeeds and an arbitrary 19-digit URL fails.

This is distinct from candidate-clause redaction in parser v23. Both protections remain in place; neither broadly relaxes wallet identifier screening.

## Encrypted persistence and source coverage

The current run used **19 synthetic held-card records**, one temporary encrypted SQLCipher database per product, and a database close/reopen/readback boundary. It fetched public allowlisted sources without credentials.

- Automatically prepared benefit drafts: **97/97**; encrypted persisted drafts after reopen: **97/97**; source projections: **97/97**; missing projections: **0**; captured projection write failures: **0**.
- Catalog benefit outlines with at least one public passage match: **51/97**. This is passage coverage, not independently adjudicated precision or recall.
- Public acquisitions: **35 succeeded; 2 failed**. The remaining failures are Chase URLs: `https://www.chase.com/personal/credit-cards/sapphire/reserve` (`issuer_source_http_status`) and `https://www.chase.com/sapphirereserve/rewardsagreement` (`issuer_source_redirect_blocked`).
- The pinned catalog contains **428** products, **247** with benefit outlines, and **295** allowlisted URL candidates for **239/247** products. Eight products have no product-relevant source URL candidate. Candidate availability does not establish acquisition, term completeness, or product applicability.
- Across 1,746 benefit-field slots (97 benefits × 18 fields), **159 (9.11%)** contain candidates: 274 candidate values across 78 observed/disputed slots, 67 stale slots, and 14 unknown slots with candidates. **1,587 slots** have no candidate.
- All **97/97** personal applicability decisions remain unknown. Source edition/effective-date uncertainty and stale terms remain explicit.
- The run starts with synthetic card records. Zero record-creation actions and zero qualification-owner interactions exclude real card discovery, source authorization, personalized decisions, household effort, and time saved; elapsed-time savings were not measured.

## Verification

- Full Node 26.13 suite: **590/590 pass; 0 skipped** — `evidence/logs/a1-w1-full-unit-v24-final-2026-12-11.log`.
- Focused issuer source tests: **49/49 pass** — `evidence/logs/a1-w1-icbc-source-focused-v24-2026-12-11.log`.
- Persistence tests: **12/12 pass**, including the exact-snapshot numeric URL boundary — `evidence/logs/a1-w1-issuer-source-url-guard-focused-v24-2026-12-11.log`.
- Strict TypeScript, optimized build, frozen bundle, release-scope, and `git diff --check` pass in corresponding `a1-w1-*-v24-final-2026-12-11.log` files. Bundle integrity remains 638 wallet IDs / 971 total requirements; R1=794, R2=142, R3=35.
- Encrypted source readback and catalog candidate inventory: `evidence/logs/a1-w1-issuer-source-coverage-v24-2026-12-11.json`; stderr is empty.

No real mailbox, card, transaction, Amazon order, refund, device, push notification, backup restore, household effort, or production behavior was qualified. The broad synthetic Amazon fixture remains **4/7** with **41.7%** field population. Keep stable production unchanged and R1–R3 deferred.
