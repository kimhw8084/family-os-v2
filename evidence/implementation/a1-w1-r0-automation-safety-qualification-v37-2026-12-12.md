# A1/W1 source-date and Amazon lifecycle safety qualification v37

Status: isolated candidate only. Production is unchanged. The original 971 requirements remain preserved, with R1–R3 deferred. This evidence is synthetic engineering qualification, not household qualification.

## Defects corrected

- `packages/modules/wallet/issuer-benefit-intelligence.mjs` now rejects impossible ISO calendar dates using a UTC date round trip. Previously `Date.parse` normalized dates such as `2026-02-31`, allowing a source term to be assigned an invalid effective boundary. The parser version is now `issuer-benefit-intelligence@36`, so retained identical bytes are reparsed under the corrected rule. February 31 and month 13 remain unknown; an actual leap day remains accepted.
- `packages/platform/importers/index.mjs` now unwraps the CommonJS default namespace exposed by the pinned `@zxing/library` when screening imported PNG/JPEG labels. The prior code read nonexistent named exports and consistently failed QR screening in the installed Node environment.
- `packages/platform/importers/process.mjs` keeps the child wall-deadline timer referenced until the child closes. Timeout, RSS, monitor-failure, and queue tests previously cancelled because the process could exit before an unreferenced deadline fired; the bounded kill behavior now completes deterministically.

## Persisted workflow evidence

`A1-GMAIL-HTML-ASIN-RETURN-01` now runs the sparse HTML order, exact later update, return-email evidence, and an exact-order QR label through an authorized synthetic Gmail worker. It uses a temporary encrypted SQLCipher database and encrypted artifact directory. The test closes/reopens the database twice, reconstructs the worker and repositories, and replays all four source messages.

Measured result: one canonical order; six additional order/item facts sourced by later evidence; two exact item return-date candidates kept unverified; one exact-order QR artifact screened once and available in Return Mode after restart; one owner keep/return disposition; zero routine data-entry actions; four of four message replays suppressed without duplicate source observations or rescanning. The event is `matched_unverified`; the image authorization payload is not persisted in plaintext; no purchase return case or external merchant action is created from mailbox evidence.

The labels, mailbox, and source coverage are synthetic/unknown. The test does not measure real Amazon completeness, household effort, transaction/payment match rate, refund posting, or recovery to a separate physical location.

## Verification

- Full Node 26.13 suite: 607 passed, 0 failed, 0 cancelled, 0 skipped.
- Focused date, QR, exact-order lifecycle, and parser-process bound tests: 10 passed.
- `npm run build`: passed.
- `npm run typecheck`: passed after the build completed. A concurrent initial build/typecheck overlap hit a transient generated `.next/types/validator.ts` / missing `routes.js` race; clean sequential typecheck passed.
- `python3 tools/check_bundle.py`: passed; all 638 wallet IDs and 971 total requirements remain intact.
- `npm run release:scope:check`: passed; 971 mappings, R1=794 / R2=142 / R3=35.
- `git diff --check`: passed.

Logs: `evidence/logs/a1-w1-full-unit-v37-node26-2026-12-12.log`, `evidence/logs/a1-w1-build-v37-2026-12-12.log`, `evidence/logs/a1-w1-typecheck-v37-2026-12-12.log`, `evidence/logs/a1-w1-bundle-v37-2026-12-12.log`, and `evidence/logs/a1-w1-scope-v37-2026-12-12.log`.

## Remaining measured automation gaps

The latest broad public-source sample is still 19 synthetic cards: 59/97 benefit outline passage matches, 250/2,037 candidate-bearing structured benefit fields, zero of 40 fresh comparable reward rates with explicit effective dates, and unknown personalized applicability for all 97 drafts. These are extraction-coverage measures, not independently adjudicated accuracy. Amazon fixture population remains 8/12 automatic order observations, 174/417 source-populated fields (all unverified), three synthetic order confirmation decisions, and 15 item disposition decisions. No household owner-effort baseline is measured. Actual mailbox/card authorization, source completeness, backup restore, household devices, notifications, and real-use observation remain outstanding. Stable production and all nine R0 gate states remain unchanged.
