# Issuer benefit source qualification — parser v17

Date: 2026-12-11 (America/Chicago)

Candidate: isolated `codex/a1-w1-automation-foundation`, based on `ede9d20`. Stable production is unchanged. This run used only six synthetic card records in temporary encrypted SQLite databases and publicly accessible, issuer-allowlisted pages/PDFs. No household financial or retailer data, credentials, or external financial/merchant action was involved.

## Defects reproduced and corrected

The actual OnePay Rewards Terms HTML represents the seven purchase-exclusion categories as unnumbered list items; numbering was generated for presentation and was absent from the source text given to the parser. The live page also uses the hexadecimal HTML apostrophe entity in the traveler's-check clause and places whitespace inside the curly quoted `Purchase` term. Parser v17 recognizes the real normalized source rows, decodes the entity, and retains the lead-in, all seven source categories, and both Walmart-specific scope limits. The exclusion field remains bounded at 16 evidence clauses.

The preceding candidate parser appended the OnePay shared points clauses to every benefit outline for that product. The resulting public-source run reported unsupported matches for `card-lock`, `no-fx-fee`, and `world-mastercard-benefits`. Parser v17 limits these shared reward-program clauses to the `cashrewards-program` catalog outline. A negative regression asserts that unrelated benefit outlines receive neither a manufactured source match nor the reward exclusions.

The OnePay Rewards Terms page states an edition date of August 20, 2026. At the December 11 local capture, the page bytes were freshly fetched but the issuer edition exceeded the 45-day freshness threshold. The linked Synchrony agreement PDF has a revision label but no explicit effective date for its Rewards section. Parser v17 preserves that distinction: the webpage edition remains stale, the agreement edition remains unknown, and neither capture time nor the PDF's general revision label becomes a CashRewards effective date. Personalized applicability and account-level effective dates remain unknown.

## Source-worker results

The six-product synthetic worker run created and persisted **40/40** catalog benefit drafts. It found a public passage for **32/40** outlines, after removing three unsupported OnePay matches; this is outline-match coverage, not source completeness, precision, or recall. **16/18** public source requests succeeded; the two failures were Chase sources. All **40/40** personal applicability states remained unknown.

For OnePay CashRewards, **7/7** drafts persisted and **3/7** benefit outlines matched a public passage. Three official source URLs were observed by the worker; the Rewards Terms page reports the stale August 20 edition, while the PDF's Rewards-section edition remains unknown. The CashRewards program candidate preserves four terms-page reward-rate clauses and three agreement rate clauses as source-backed unconfirmed candidates. No current account-level rate or personal qualification is asserted.

Across the 40 drafts and 17 tracked structured fields per draft, the worker persisted **235 field candidate values**. **127/680 field slots** had at least one candidate; **553/680** had no candidate. There were **47 stale field states** and **11 unknown field states with candidate evidence**; freshness is tracked separately from source observation. These totals are diagnostic counts, not correctness rates.

Preparation required **zero manual benefit-record creation actions** and **zero qualification-owner interactions after a synthetic card record already existed**. **40** personalized applicability decisions remain unresolved. Household card discovery, source authorization, adjudication effort, elapsed time saved, live coverage, and field-level precision/recall were not measured.

## Safety and verification

- Issuer parser, persistence, replay, conflict, and freshness suite: **37/37** passed, zero skipped.
- Full Node 26.13 unit suite: **573/573** passed, zero skipped.
- The direct cross-module purchase/issuer/refund/bonus persistence and matcher subset passed **46/46**, covering automatic order observations, source revision, exact merchant-backed payment suggestions, refund and bonus reversals, closure blockers, and replay (`evidence/logs/a1-w1-cross-module-automation-persistence-2026-12-11.log`).
- TypeScript typecheck and optimized build: passed.
- Bundle verifier: passed; **638 wallet IDs / 971 total requirement IDs** preserved.
- Release scope checker: passed; **971 mappings** preserved and R1/R2/R3 remain 794/142/35.
- Edited return-date conflict: **4/4** Chromium/WebKit desktop/mobile profiles passed; owner-entered date remains while conflicting evidence is cleared and review is reopened.
- Exact payment link: **5/5** matcher tests and **4/4** Chromium/WebKit desktop/mobile profiles passed. Merchant identity, masked card suffix, amount, currency, and order date must match; the user still confirms the link.
- The source, diagnostics, and test logs are in `evidence/logs/a1-w1-six-issuer-source-run-v8-2026-12-11.json`, `evidence/logs/a1-w1-issuer-v17-*.log`, `evidence/logs/a1-w1-return-date-source-conflict-e2e-2026-12-11.log`, and `evidence/logs/a1-w1-exact-payment-merchant-*.log`.

The issuer sources were reviewed directly: [OnePay Rewards Terms](https://www.onepay.com/legal/onepay-rewards-terms) and the [Synchrony OnePay account agreement](https://apply.syf.com/cs/groups/public/documents/et_tcdoc/e079073.pdf). No app screen changed in this correction.

Production was not modified. No household source, card, order, refund, notification, or restore was qualified. All nine R0 gates remain as previously recorded; R1–R3 remain deferred. This candidate run is engineering evidence only and does not authorize normal household use.
