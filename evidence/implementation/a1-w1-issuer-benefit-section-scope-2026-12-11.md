# Issuer benefit section scope and durable source qualification

Date: 2026-12-11 (America/Chicago)

Candidate: isolated `codex/a1-w1-automation-foundation`, based on the already-pushed `a5a3a54` candidate plus this uncommitted qualification change. Stable production was not changed. All card records were synthetic; sources were public issuer pages and PDFs from the existing host allowlist.

## Defects reproduced and corrected

- Non-money term extraction read all matched passage sentences even when an exact clause named only a sibling benefit. A Hotel Credit section containing Streaming Credit enrollment and expiry terms incorrectly produced those terms on the hotel candidate. Parser v18 now applies benefit-scope filtering to enrollment, merchant constraints, eligibility, exclusions, reward exclusions, renewal, expiration, reversals, and reward rates as well as the amount fields. Clauses naming another benefit are retained only for that named candidate; unlabelled shared terms still require the existing product-scoped boundaries.
- HTML normalization previously removed exact duplicate text globally. When an issuer repeated an identical legal clause under two benefit headings, the second heading lost its own clause before section matching. Normalization now deduplicates repeated page chrome within a heading region while preserving identical source text across semantic heading regions.
- The renewal classifier handled `renewal` but missed the common verb `renews`. It now recognizes renewal inflections and prevents those clauses from being mistaken for amount cadence.

The targeted two-benefit fixture verifies both sides: sibling-only clauses leave the Hotel Credit's seven legal fields unknown, while the named Streaming Credit receives source-backed candidate terms. The test includes the same clauses repeated under both headings, which verifies HTML normalization keeps the repeated section context. Every resulting candidate remains `observed_unconfirmed`; the parser does not infer household eligibility or effective dates.

## Six-product source and persistence probe

The representative-source qualification runner now uses six temporary SQLCipher file-backed SQLite databases. It closes and reopens each with the same in-memory-only random database key before reading benefit records back through the encrypted wallet repository. It records exact content hashes for each successful issuer URL. Temporary directories and databases are removed after each product.

The v18 run fetched **16/18** public source requests; two Chase requests failed. It matched a public passage for **32/40** benefit outlines and persisted **40/40** prepared benefit records after database reopen across six synthetic product records. These counts describe this small acquisition run, not matching precision, source completeness, or real account applicability. The **16/16** persisted source contents have SHA-256 identifiers in the run output.

Structured terms remain incomplete: **127/680** field slots had candidates (**226** candidate values), **49** field states were stale, **11** unknown field states retained candidate evidence, and all **40/40** personalized applicability values stayed unknown. The probe required zero manual benefit-record creation and zero qualification-owner interactions *after each synthetic card record already existed*. Time saved was not measured. Actual household card discovery, source authorization, term adjudication, transactions, eligibility, and owner effort remain unqualified. Freshly fetched bytes did not turn stale or undated issuer editions into current effective terms.

## Verification

- Full Node 26.13 unit suite: **577/577**, zero failures, zero skips (`evidence/logs/a1-w1-full-unit-benefit-section-scope-v18-2026-12-11.log`).
- The exact-payment matcher and edited return-date conflict were re-run as browser flows across Chromium and WebKit desktop and mobile: **8/8** executions passed. The payment suggestion still requires owner confirmation; the refreshed conflict preserves the owner's date, clears stale candidate evidence, and reopens review. The source/merchant mismatch unit cases are in the full suite. Browser evidence: `evidence/logs/a1-w1-exact-payment-merchant-e2e-2026-12-11.log` and `evidence/logs/a1-w1-return-date-source-conflict-e2e-2026-12-11.log`.
- Strict typecheck and optimized Next.js build passed. Bundle verification retained all **638 wallet IDs** and all **971 requirement/test mappings**; release-scope verification retained R1/R2/R3 at **794/142/35**. `git diff --check` passed for the parser change.
- File-backed source-persistence run: `evidence/logs/a1-w1-six-issuer-source-run-v12-2026-12-11.json`; stderr: `evidence/logs/a1-w1-six-issuer-source-run-v12-2026-12-11.stderr.log`.

No screen changed in this work. It does not change R0 gates or household source coverage. Stable production and the preserved 971-ID specification are unchanged; R1–R3 remain deferred.
