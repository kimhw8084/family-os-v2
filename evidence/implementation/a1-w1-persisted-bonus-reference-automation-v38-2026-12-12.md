# Persisted card-to-welcome-bonus reference automation — v38

## Change

The existing encrypted issuer-benefit preparation worker now creates one stable, private welcome-bonus reference alongside benefit drafts when a recognized household card record matches a supported community-catalog bonus hint. A deterministic namespaced record reference and the existing encrypted event/database path make preparation replay-safe. An existing active owner-created welcome offer on the same card suppresses the reference; an existing reference is not duplicated. Products without a benefit outline can still receive a bonus reference.

The reference is explicitly an estimate derived from a community discovery snapshot. It does not claim an account-specific offer: issuer source evidence and source-as-of are null; account start/end dates are null; status is `estimated`; owner-confirmed terms are false. Catalog snapshot date and duration remain labeled as reference hints. The owner review action carries only catalog values into the offer form and leaves account dates, official offer evidence, and confirmation blank. The generic card product page is not represented as evidence for an accepted bonus. An owner-confirmed offer hides the redundant catalog reference.

The pinned `opencard-db@0.4.2` fixture contains 251 signup-bonus hints. The existing strict supported-unit, USD-spend and safe-money normalization accepts 187 (74.5%); 64 remain unsupported or incomplete and receive no candidate. This measures normalization and preparation breadth on a pinned community snapshot only. It is not current issuer coverage, parsing accuracy, personalized eligibility, real-card discovery, transaction matching, live source coverage, or measured household time saved.

## Persistence and interface qualification

- Encrypted SQLCipher file-backed test creates the reference from a synthetic card, closes and reopens the database, verifies retained unconfirmed fields, then replays the preparation worker without creating a duplicate.
- A confirmed same-card welcome offer suppresses a new catalog reference.
- Browser tests exercise the persisted reference and owner review in Chromium and WebKit on desktop and mobile. Screenshots: `evidence/screens/wallet-bonus-persisted-candidate-chromium-desktop.png`, `evidence/screens/wallet-bonus-persisted-candidate-chromium-mobile.png`, and `evidence/screens/wallet-bonus-persisted-candidate-webkit-mobile.png`.
- Full Node 26 suite: 610 passed, 0 failed/cancelled/skipped — `evidence/logs/a1-w1-full-unit-v38-node26-2026-12-12.log`.
- Candidate reference E2E: 12 passed across Chromium/WebKit desktop/mobile — `evidence/logs/a1-w1-bonus-candidate-e2e-v38-2026-12-12.log`.
- Production build, post-build TypeScript check, immutable bundle check (638 wallet IDs / 971 total), release mapping (971; R1 794 / R2 142 / R3 35), and scoped diff check passed — logs prefixed `a1-w1-bonus-candidate-` in `evidence/logs/`.

## Limits and release boundary

All card, catalog, and database records in these tests are synthetic. The candidate does not ingest issuer account offers, discover held cards, establish bonus eligibility or exact dates, reconcile transactions, or complete a live family workflow. Actual source authorization, current official terms, encrypted external backup/restore, owner devices/alerts, household source coverage, and owner effort remain unqualified. Stable production and all nine R0 gate statuses are unchanged; this isolated A1/W1 candidate is not approved for sensitive household use.
