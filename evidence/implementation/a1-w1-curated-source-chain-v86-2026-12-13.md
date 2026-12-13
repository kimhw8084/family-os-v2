# A1/W1: issuer-curated source identity through automatic benefit preparation

Date: 2026-12-13
Candidate: `codex/a1-w1-automation-foundation`
Classification: synthetic private records + issuer public source; not household qualification

## Defect and change

The card catalog now includes one separately issuer-curated Synchrony Lowe’s product alongside 428 OpenCard community products. Its card record retained `family-os-issuer-curated@2026-12-13`, but the benefit automation path still assumed every product used `opencard-db@0.4.2`. The mismatch affected deterministic draft idempotency, encrypted URL validation, benefit read projection, evidence-backed owner-term validation, and worker propagation. The initial rendered catalog test verified card provenance and draft count but did not inspect the saved benefit source ID, so this defect was not previously visible.

Source IDs are now product-bound. Draft preparation uses the catalog product's source ID; duplicate checks require the same product and source ID; the benefit API verifies the saved source ID against that product; persistence allows a public identifier URL only for that product's pinned source; and the issuer worker updates drafts only when their product and source identity match. Community products retain their existing ID. Account-specific terms remain unset.

## Persisted worker qualification

An isolated synthetic database test creates the card record and lets the worker automatically prepare four unknown benefit drafts. It limits the source tick to the pinned Synchrony agreement, then verifies the source snapshot and matching benefit draft after encrypted persistence. The draft retains the curated source ID, exact source link, matching benefit evidence, and unknown applicability. The source reward-program projection keeps the two source-stated rates and the account/card-link condition distinct from the benefit outline. It does not turn the October 2026 agreement edition into a rule-effective date.

The rendered browser flow passes with Chromium desktop and WebKit mobile projects. It saves the synthetic held-card example, finds all four private drafts through the API, verifies their applicability and terms remain unknown, and verifies the curated source identity survives readback.

## Cross-workflow evidence

The 26-case Amazon parser benchmark covers two synthetic fixture sets. It identifies 12 order cases, with 8 eligible for automatic observation. Across eligible orders/items it populates 156/343 fields (45.48%); 187 fields remain unknown. Four order cases require exception handling, and the fixture estimates three owner order confirmations plus 15 item keep/return decisions. Curated-fixture classification, extraction, expected explicit-field completeness, and deterministic parser replay each score 100%; these fixtures are not independent real-source accuracy evidence. Persisted duplicate rate is unmeasured in this parser report.

Persisted order tests cover seven additional synthetic cases: four auto-observed orders, three held for ambiguity or missing/unsupported evidence, one cross-provider exact duplicate attached to the existing order, and zero duplicate canonical rows. A later exact update enriches three facts, queues one deadline review, retains two conflicts for owner review, and causes no false canonical overwrite.

The exact encrypted mailbox lifecycle fixture persists an HTML order, an exact later update, return evidence, and a genuine QR image created from synthetic bytes. It retains one canonical order, enriches six facts, matches the return event to that order as unverified evidence, screens and persists the original QR artifact, suppresses all four messages on replay, and survives two database restarts. There are zero owner data-entry actions and one necessary item disposition decision in this preseeded fixture. The separate 26-message multi-template database fixture deliberately contains no canonical orders for its lifecycle references and reports zero cross-message matches; it does not measure lifecycle correlation coverage.

## Verification

- Wallet and scoped purchase persistence suite: 350/350 passed.
- Issuer-curated benefit propagation through encrypted persistence: passed.
- Amazon exact lifecycle, QR evidence, database restart, and replay test: passed.
- Wallet catalog E2E: passed in Chromium desktop and WebKit mobile.
- TypeScript check and optimized production build: passed.
- Bundle integrity: 638 preserved wallet requirements; 971 total IDs preserved.
- Release mapping: all 971 IDs remain mapped (R1=794, R2=142, R3=35).

## Limits

The live Lowe’s source run acquired 1/3 URLs and matched 1/4 benefit outlines. Its eight populated benefit fields out of 88 possible are candidate presence, not completeness or accuracy. Actual mailbox or issuer coverage, source precision, personalized applicability, owner effort, and household savings remain unknown. R0 and stable production are unchanged; R1–R3 and all 971 original requirements remain preserved.
