# Amazon lifecycle template expansion v7 — 2026-12-07

## Change

The isolated A1 candidate now recognizes a narrow class of authorized-mail lifecycle notices that omit the Amazon brand marker. The notice must contain one exact Amazon-format order reference, one unambiguous lifecycle type, and a specific lifecycle phrase. Tracking-number wording alone is insufficient. The candidate is marked `requiresExactOrderMatch`, remains `unverified`, keeps coverage `unknown`, and has no canonical effects. Existing worker correlation still requires the owner's active Amazon-account mapping and an exact existing order; this parser change creates neither an order nor a financial or return state.

The parser continues to leave brand-free messages with no reference, multiple references, conflicting lifecycle types, and local file imports without this mailbox-only candidate. When one message contains both a generic travel phrase and a more specific return acceptance receipt, the parser preserves the receipt candidate and suppresses the generic lifecycle candidate.

## Synthetic measurements

Fixture set `familyos-amazon-mail-independent-v7` contains 21 cases, including 7 order cases. All measurements below are curated synthetic fixtures, not a real mailbox sample:

- Candidate precision, supported-candidate recall, explicit-fact precision, and explicit-field completeness: **100%** on this fixture set; **0** false positive and **0** false negative candidates.
- Automatic order persistence eligibility: **4/7** cases. Those four records cover **8** item units and have **84/200 fields (42%)** populated. Across all six normalized cases, **95/243 fields (39.1%)** are populated. Populated facts are unverified; the other fields remain unknown.
- Deterministic parser replay: **21/21**. Gmail and Outlook worker replay tests each retain one event row and one evidence artifact per source message.
- Minimum fixture owner work: **2** order-confirmation actions and **9** known item keep/return decisions. The benchmark does not estimate time, live mailbox interactions, or event follow-up burden.
- Source coverage remains **unknown**; persisted duplicate rate is not measured by the parser benchmark.

The expanded generic return example extracts an explicit authorization date and return deadline, while leaving its lifecycle event date unknown. It creates no return eligibility, method, or drop-off claim. Owner decisions remain required.

## Verification

- Scoped importer, Gmail, and Outlook suites: **93/93** passed.
- Full Node unit suite: **513/513** passed, zero skips.
- Typecheck and optimized production build: passed.
- Bundle verification: all **638** wallet IDs and **971** requirement/test mappings preserved; release scope remains R1=794, R2=142, R3=35.
- Production and `main` were not modified or deployed.

Evidence: [fixture-results-2026-12-07.json](fixture-results-2026-12-07.json), [full unit log](../../logs/a1-w1-generic-lifecycle-full-unit-2026-12-07.log), and `tests/fixtures/amazon-automation-evaluation.json`.

## Remaining qualification

This does not establish household source coverage, exact match accuracy on the owner's email, return/refund reconciliation, or automation value on live records. R0 remains open with `controlledUseAllowed=false`: physical encrypted recovery media and separate-location restore, owner-authorized mailbox and actual Amazon/card data, household/device tests, and genuine notification delivery remain owner-dependent.
