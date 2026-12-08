# Product-scoped issuer benefit source and lifecycle qualification

**Candidate:** `codex/a1-w1-automation-foundation`  
**Qualification:** engineering-only; synthetic private SQLite records and public issuer pages; stable production unchanged  
**Source capture:** 2026-12-08 UTC / 2026-12-07 America/Chicago  
**Credentials or household financial records:** none

## Product identity boundary

The previous host-only link crawler followed Sapphire Preferred and generic cardmember pages from the Sapphire Reserve page. Those pages produced Reserve title matches and could merge sibling-card limits and clauses into Reserve drafts. This was a source attribution defect even though each URL was on a configured issuer domain.

Parser v13 derives distinctive product-name tokens, admits catalog source links only when the path identifies that product (or the URL is explicitly curated/product-owned), and applies the same rule to linked terms pages and redirects. Persisted snapshots from prior broad discovery are excluded from term reconciliation when their source path identifies a different product. The projection still counts excluded source-state rows so the rejection is inspectable. A regression inserts a matching `$999` Preferred-card passage into the Reserve database and verifies it cannot reach the Reserve wallet draft; the same product-scoped Reserve source remains eligible. Parser fields keep `deductibles` separate from coverage limits, persist only against exact snapshot evidence, and show the deductible as an unconfirmed policy candidate in the rendered benefits UI.

The sibling-variant review adds explicit checks for business/corporate/secured/student/tier/X product markers and rejects prefix collisions such as Venture vs. VentureOne. A regression covers Amex personal vs. Business Platinum, Venture vs. Venture X, and Venture vs. VentureOne. Strict product/variant source candidates are available for **225/247** benefit products; **22** currently have none. The previous host-only count was 234: nine links were excluded, including six with insufficient product identity and three that omitted a sibling-variant qualifier. This is a deliberate source-coverage reduction until product-specific sources are curated.

## Five-card public-source run

The persistent issuer worker ran against the same synthetic encrypted database boundary for each product, automatically prepared drafts, fetched allowlisted official sources, stored source snapshots, and projected structured evidence. It performed no owner or merchant action.

| Card source | Catalog benefits | Any source passage match | Drafts persisted | Source fetches succeeded / failed |
| --- | ---: | ---: | ---: | ---: |
| Chase Sapphire Reserve | 18 | 18 | 18 | 4 / 2 |
| Amex Platinum | 6 | 6 | 6 | 1 / 0 |
| Citi Strata Premier | 2 | 2 | 2 | 2 / 0 |
| Capital One Venture X | 5 | 2 | 5 | 1 / 0 |
| Synchrony Verizon Visa | 2 | 1 | 2 | 5 / 0 |
| **Total** | **33** | **29** | **33** | **13 / 2** |

“Any source passage match” means the parser found a catalog title passage in a product-scoped public source. It is not an independently reviewed precision score, complete-term coverage, card ownership, current eligibility, or verified applicability. The Chase failures were one HTTP-status failure and one blocked cross-domain redirect. The Sapphire Preferred and generic cardmember pages were not fetched into the Reserve product set after the fix.

## Structured field quality

For the 33 prepared benefit records, the merged-source projection contained 32 amount-schedule candidates, but only **1** record had an explicitly effective current schedule; **1** was stale, **11** retained candidates with unresolved effective dates, and the rest had no candidates. Coverage-limit evidence had 36 candidates but zero current resolved records and 9 stale records. Deductible evidence had 2 candidates and zero current resolved records. Enrollment, merchant, eligibility, exclusions, renewal, expiration, and effective-date fields remain individually unknown, stale, or source candidates according to evidence; missing dates were not inferred from retrieval time.

All **33/33** personalized applicability values remain `unknown`. The worker created **33/33** records without manual record-creation actions (0); the qualification itself used 0 owner interactions, and it leaves 33 personalized applicability decisions unresolved. No household time-saving baseline was measured. A source passage match must not be described as benefit coverage or an eligible cardholder outcome.

The known wrong-product match is covered by a deterministic regression. No human reviewed every passage in this five-card set, so aggregate false-positive precision and recall remain unmeasured. Public marketing pages often omit a source edition date or effective period; the system preserves that uncertainty instead of presenting their figures as current allowances.

## Lifecycle and safety regression evidence

- Focused persisted source, transaction, refund, bonus, payment, return-date, and owner-review suites: **39/39**.
- Full Node 26.13 unit suite: **568/568**, zero skips.
- Product-scoped issuer parser suite: **33/33**; issuer parser plus source-backed money persistence: **44/44** (including acquisition, sibling-card exclusion, conflict, freshness, and replay cases).
- Browser catalog-benefit flow: **12/12** across Chromium/WebKit desktop/mobile. Includes a real rendered deductible review candidate and Axe scan of the terms panel; screenshots are `evidence/screens/wallet-benefit-deductible-{chromium-desktop,webkit-desktop,chromium-mobile,webkit-mobile}.png`.
- Browser stale-return-draft and exact-payment flows: **8/8** Chromium/WebKit desktop/mobile.
- TypeScript check, optimized Next build, `python3 tools/check_bundle.py`, 971-ID release-scope check, and `git diff --check`: passed.

The product-scoped public-source run is reproducible with `tools/qualification/issuer-benefit-representative-sources.mjs`; its machine output is `evidence/logs/a1-w1-issuer-benefit-five-issuer-sources-2026-12-07.log`. The exact Reserve field output is `evidence/logs/a1-w1-issuer-benefit-multi-source-v13-2026-12-07.log`. Browser and lifecycle logs are recorded under `evidence/logs/a1-w1-benefit-deductible-browser-e2e-2026-12-07.log` and `evidence/logs/a1-w1-return-payment-safety-browser-e2e-2026-12-07.log`.

## Remaining qualification boundary

Actual household card inventory, transaction-to-benefit accuracy, Amazon order/refund coverage, source false-match precision, owner effort, and time saved remain unqualified until the owner authorizes sources and the required encrypted backup/restore checks pass. Stable production is unchanged; no R0 gate was advanced, and R1–R3 remain deferred.
