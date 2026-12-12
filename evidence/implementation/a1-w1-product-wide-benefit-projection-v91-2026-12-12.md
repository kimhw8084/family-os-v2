# Product-wide issuer benefit projection — v91

## Change

Issuer source schedules are product scoped because their underlying public terms are the same for a specific card product. Previously, a successful source fetch updated only the account whose worker tick triggered that fetch. Other household accounts holding the exact same product could wait until another source refresh before receiving issuer candidates. A card added after a successful fetch also received no candidates until the next refresh.

The candidate now projects a fetched product snapshot into each active, private, supported-version account holding that exact product. Newly prepared account drafts reuse a persisted product snapshot immediately. Benefit records remain encrypted and owner scoped; review obligations are created per benefit record. Applicability remains unknown and the worker does not confirm personalized terms.

## Verification

- Regression uses two accounts present before the first fetch, then a third account added after the snapshot has been cached. It checks all three encrypted benefit projections after worker ticks and confirms that the exact source fetch is not repeated for the third account.
- Focused issuer suite: 83/83 passed, including source deadline persistence and product-wide fan-out.
- Full unit suite: 645/645 passed, zero skipped.
- Rendered wallet benefit suite: 40/40 passed across Chromium and WebKit desktop/mobile.
- Typecheck, optimized Next build, bundle check, and frozen release-scope check passed. The checks preserve all 638 wallet IDs and all 971 requirement mappings (R1=794, R2=142, R3=35).
- The source-candidate activation deadline and issuer review action were inspected in rendered desktop and mobile browser tests. The action review stays bound to the exact benefit record.

Logs: `evidence/logs/a1-w1-issuer-benefit-unit-v83-2026-12-12.log`, `evidence/logs/a1-w1-wallet-benefit-e2e-v89-2026-12-12.log`, `evidence/logs/a1-w1-unit-v91-2026-12-12.log`, `evidence/logs/a1-w1-typecheck-v90-2026-12-12.log`, `evidence/logs/a1-w1-build-v91-2026-12-12.log`, `evidence/logs/a1-w1-bundle-v90-2026-12-12.log`, and `evidence/logs/a1-w1-release-scope-v90-2026-12-12.log`.

## Evidence and release boundary

The latest all-in-scope source run is summarized without source URLs or passages in `evidence/logs/a1-w1-issuer-benefit-coverage-summary-v76-2026-12-12.json`: 240 in-scope products, 298/330 source attempts successful, 173 products with a matched passage, and 1,087/1,773 benefit outlines matched. Only 2,861/39,006 structured benefit-field slots (7.33%) had candidates; 265/267 fresh comparable reward-rate candidates were undated, four product variant groups remain unresolved, and zero reward groups were corroborated. Personalized applicability remains unknown for all 1,773 drafts. All source matches remain unadjudicated candidate evidence.

The synthetic qualification creates 1,773 benefit drafts without manual record-creation actions. It measures zero owner interactions only for its preseeded public-source fixture, does not measure elapsed household time savings, and does not qualify actual cards, Amazon orders, source authorization, notification delivery, backups, devices, or controlled use. Stable production and the nine R0 gate statuses are unchanged. The frozen 971-ID specification is preserved; R1–R3 remain deferred.
