# PL042 — Amazon source deduplication

## Qualified behavior in this slice

An import is linked to an existing purchase only when it carries the exact Amazon order-reference shape `NNN-NNNNNNN-NNNNNNN`, the candidate is confirmed after owner-scoped fingerprint lookup, at least one active clean source reference supports the candidate, and no known order date, total, or currency facts contradict. The exact reference and purchase observations remain encrypted; the clear-text lookup value is a SHA-256 fingerprint. Date, amount, item title, and source text are never used alone as transaction identity.

Each independent clean source artifact is preserved as a private append-only reference. Conflicting or ambiguous matches remain separate review records and show their conflict state. Replaying the same content is idempotent. A concurrent exact match rolls back its tentative write and retries against the committed identity. Existing duplicate identities are not silently canonicalized during migration.

The order review shows the current source count. A native keyboard-operable disclosure shows each source's relation, captured time, and short opaque evidence reference. Mobile action buttons remain ahead of provenance in the reading order; the source disclosure has a minimum 44 px phone target. Source coverage and merchant authenticity remain explicitly unknown.

## Evidence

- `tests/purchases/repository.test.mjs` — `T-PL042 SOURCE-01`: exact forwarded-message/export match, preservation of both references, distinct same-fact order, conflicting total, concurrent match, non-strict identifier, and cross-owner privacy negative.
- `tests/e2e/purchase-returns.spec.mjs` — `T-PL042 / CX001 / CX002`: two independent synthetic artifacts link to one strict-format Amazon identity, the visible disclosure exposes both source records, owner confirmation and payment linking persist, and Wallet totals remain unchanged.
- `full-unit.log` — 310 tests passed; 0 failed, skipped, canceled, or todo.
- `e2e.log` — the source-provenance and owner-confirm/payment-link interaction passed in Chromium desktop, WebKit desktop, Chromium mobile emulation, and WebKit mobile emulation; 0 failed or skipped.
- `typecheck.log`, `build.log`, `bundle-check.log`, and `diff-check.log` — strict typecheck, production build, frozen-bundle validation, and whitespace checks passed after the UI update.
- `ledger-validation.log` — the evidence ledger still has exactly 971 IDs and preserves all 638 wallet IDs after PL042 was recorded.
- `exact-release-audit.log` — the full release gate remains blocked: 0/971 engineering passes, 188 `IMPLEMENTED_UNVERIFIED`, 783 `NOT_STARTED`, Q0–Q8 incomplete, and no exact release commit.
- `../../screens/purchase-source-provenance-chromium-desktop.png`, `../../screens/purchase-source-provenance-webkit-desktop.png`, `../../screens/purchase-source-provenance-chromium-mobile.png`, and `../../screens/purchase-source-provenance-webkit-mobile.png` — current viewport captures inspected after the interactive browser run.

## Boundaries

All fixtures and browser data are synthetic. No mailbox, Amazon account, issuer, merchant, device, or production service was connected. This is identity-level deduplication for an explicit order number, not proof that all orders or item facts were imported, nor proof that an email belongs to the purchaser. Automatic source authorization, live source coverage, merchant policy/return eligibility, actual return artifacts, refund reconciliation, issuer effects, and exact-release qualification remain open. A missing or unsupported order identity stays a separate record for owner review.

No dependency or paid service was added.
