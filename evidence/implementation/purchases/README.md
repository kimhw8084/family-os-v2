# Purchase Domain Implementation Evidence

This evidence bundle covers the pure TypeScript purchase domain and the limited private repository slice in `packages/modules/purchases/`, plus Node tests in `tests/purchases/`. All test data is synthetic. No retailer, issuer, bank, mailbox, carrier, or household source was connected; no merchant or financial action was submitted.

## Verification

- Runtime: Node `v26.13.0` with built-in TypeScript stripping.
- Full domain, repository, refund and scale suite: `rtk node --experimental-strip-types --test tests/purchases` — **56 passed, 0 failed, 0 skipped**. Log: `refund-pagination-tests.log`.
- Application type check: `rtk npm run typecheck` — **passed**. Log: `refund-pagination-typecheck.log`.
- Production application build including private refunds and paginated order/item routes — `rtk npm run build` — **passed**. Log: `refund-pagination-build.log`.
- The Q7 CSV normalizer test in the same suite processed 10,000 synthetic orders/50,000 units in 365 ms on Node `v26.13.0`. This is a local normalization timing only.

The CSV lists only IDs for which a named assertion exists. `IMPLEMENTED_UNVERIFIED` means code and a local assertion exist; it does not mean the requirement is fully qualified or passes integration, security, browser, load, recovery, release, or live-household gates. Each note narrows the observed assertion where an ID is broader than this domain slice.

## Implemented domain boundaries

- Money uses integer minor units and ISO-shaped currency values. Largest-remainder allocation uses `BigInt` products and a stable ID tie-break; missing bases remain unknown.
- Order ingestion normalizes source observations, detects duplicate source imports and conflicts, and reports completeness only against a supplied expected inventory.
- Item decisions use expected versions. Return intents are internal records; owner submission, merchant authorization, package progress, and merchant receipt remain separate states.
- Migration `0007_purchase_returns.sql` and the purchase repository persist owner-reported merchant return references, multiple method options and terms, explicit selected method, one package checklist per current intent, owner receipt evidence references, and append-only tracking corrections. All mutations require owner scope and versions; encrypted values use the platform payload cryptor.
- The authenticated `/returns` workspace and same-origin API permit owner-assisted entry, package checklist steps, and clean-scanned PDF/PNG/JPEG evidence import. Method eligibility, exact deadlines, location/drop-off eligibility, source coverage, carrier acceptance and refund settlement stay unknown unless independently evidenced. The app never generates or renders a merchant label/QR and never submits merchant actions.
- Deadline and eligibility resolution preserves unknown, estimated, stale, and disputed facts. Generic guidance never becomes confirmed item eligibility. Date-only deadlines retain a separate timezone field.
- Return artifacts must be imported, non-synthetic, attached to an active authorization and package, evidenced, and unexpired before their reference is made accessible.
- Trip proposals require a current merchant authorization, a listed method, item-specific eligible location evidence, method availability dates, a full confirmed deadline with evidence references, verified opening-hours evidence, packaging readiness, and manual route time/fee inputs with evidence references. Owner-entered route estimates retain their owner-asserted provenance. The planner groups stops while keeping packages separate and labels bounded search incomplete; each assignment returns the source evidence IDs and package/authorization versions used.
- Refunds separate merchant-issued/pending observations from posted funds, keep cash and noncash tender classes distinct, require clean owner evidence and explicit allocations, surface duplicate source identities, and refuse to guess how an ambiguous partial reversal splits across expectations. A refund changes principal recovery only; incremental gain remains zero.
- Cross-module bonus projection builds an owner-evidence-gated negative refund activity only for the exact linked original bonus purchase and explicit issuer treatment. The purchase outbox event is idempotent and contains references/status only; it does not persist into wallet bonus records or recompute wallet progress.

## Remaining local scope gaps

The purchase module remains incomplete. This slice does not implement a verified merchant authorization importer, automatic order ingestion/coverage reconciliation, carrier/retailer/bank/mailbox adapters, a persistent wallet refund consumer, bonus-progress recomputation in wallet-owned records, notifications/action-inbox writes, support/warranty remedies, mobile QR/label scan mode, route optimization UI, or complete return/refund closure effects. Owner-reported authorization fields do not establish merchant acceptance or live eligibility. Image/PDF import uses the existing encrypted artifact path; device camera capture and offline scan packets are not implemented. Pure calculation functions remain caller-owned and supplied `verified` status is not independently established by this repository. The optimizer uses manually supplied times and fees, not a map/routing service. The repository does not yet enforce one concurrent return per unit, support a full item-allocation set per authorization, or persist all domain-event histories. Partial refund reversals are retained and disputed instead of being silently apportioned.

No PR or CX row in this bundle should be promoted to `PASS_ENGINEERING` based on these module tests alone. No live qualification is claimed.

## Owner-reviewed purchase repository slice

`packages/modules/purchases/repository.mjs` exports `createPurchaseRepository(db, payloadCryptor)`. The injected payload cryptor exposes exactly `sealJson(value, context)` and `openJson(envelope, context)`. The repository supplies `{ householdId, ownerId, recordRef, purpose, schemaVersion }` context and stores only returned envelopes; it does not select or load a key and contains no cryptographic implementation. A platform `createPayloadCryptor()` adapter must authenticate this context and own key choice, rotation, recovery, and custody. Test crypto is explicitly a Base64 test double and proves no cryptographic confidentiality.

Migration `packages/platform/db/migrations/0004_purchases.sql` creates private import-review/order/unit tables, encrypted decision history, and append-only internal return-intent rows. Import creation requires an active membership, owner-scoped platform import batch and artifact, matching source hashes, a clean malware scan, and active/retained artifact state. It accepts only platform batches in `received` or `preview`; it does not mutate platform-owned `import_batches.status`. The platform currently has no import-preview transition service. Raw file bytes stay in external artifact storage.

Unknown and stale facts persist only with a reason and source/evidence/captured-at provenance. Credential, payment-account identifier, and raw file/media/QR/label fields are rejected from normalized payloads before persistence. Order confirmation and rejection, plus item keep/return/exchange choices, use platform entity authorization and optimistic versions. Decisions are restricted to the current private record owner; a confirmed order is required before a unit decision. An internal `owner_prepared` return intent is never submitted to a merchant, and only the latest matching decision is marked current. Outbox and audit payloads carry status and opaque references, not merchant/item content.

Repository behavior is covered by the full 56-test suite listed above, including AES-GCM round-trip and owner-scope negatives. PR067/PR069/PR070/PR109/PR110/PR111/PR113/PR124 have only the exact tested `IMPLEMENTED_UNVERIFIED` slices recorded in the traceability CSV. No full purchase qualification, live source coverage, verified merchant/carrier integration, or live household operation is claimed.

## Persisted owner-reported refund slice

Migration `0009_purchase_refunds.sql` adds private expectation, observation, and owner-confirmed allocation records. Amounts, dates, source identifiers, original-purchase links, evidence references, and correction reasons stay inside platform cryptor envelopes. The purchase package receives only the existing `{sealJson(value, context), openJson(envelope, context)}` interface; each record is bound to its household, owner, record reference, purpose, and schema version. Database rows retain SHA-256 idempotency/fingerprint values, record kind, evidence status, and scope refs, not refund principal or source transaction text.

Authenticated, same-origin endpoints are `/api/v1/purchases/refunds`, `/api/v1/purchases/refunds/expectations`, `/api/v1/purchases/refunds/observations`, and `/api/v1/purchases/refunds/allocations`. `/refunds` has owner-report forms and a reconciliation view. The workspace labels all records `owner_asserted`; only clean active private evidence can support a posted observation or allocation. Source identity may be unknown or partial, date-only values retain their IANA timezone separately, no date remains unknown, and no processing window is inferred. Events carry opaque refs and status, not principal. The API does not submit merchant or issuer actions.

The wallet integration boundary is intentionally incomplete: a consumer must read the purchase allocation, evidence artifact, and exact original `bonus_posting` through owner-scoped services; verify the owner, source record, posted/eligible original purchase, and explicit issuer refund treatment; use the allocation event ID as its idempotency key; create one negative refund posting linked to that original activity; and recompute only the owning bonus progress. No semantic wallet service currently exposes that full operation, so the purchase branch does not write wallet records or claim persisted cross-module bonus effects. The pure projector and reference-only allocation event are locally tested; persisted wallet effects remain unverified.

Focused verification after the refund slice is complete:

- `rtk node --experimental-strip-types --test tests/purchases` — see `refund-pagination-tests.log`.
- `rtk npm run typecheck` — see `refund-pagination-typecheck.log`.
- `rtk npm run build` — see `refund-pagination-build.log`.
- Repository tests exercise PR126–PR135 and PR149 with encrypted payload checks, idempotency/conflict behavior, owner/evidence authorization, date/tender unknowns, partial refund and reversal cases, duplicate-source dispute, and no-principal outbox payloads. Cross-module CX005 exercises an independent $6,150 − $350 = $5,800 oracle, exact original bonus activity linkage, owner scope, and unknown issuer treatment.

These tests do not establish a wallet-owned persistent refund consumer, source-provider coverage, production deployment, browser/device qualification, or real household operation. All test records use synthetic merchant, source, identity, and evidence values; no live data or external action was used.

## Q7 persisted scale and keyset paging evidence

`createPurchaseImportReview` accepts at most 10,000 orders and 50,000 unit observations per review and rejects excess input without trimming. Source artifact and upload limits remain 25 MiB. The normalized persisted review payload cap is 256 MiB; observations are encrypted independently under the platform payload cryptor. The acceptance-sized synthetic fixture serialized to **5,735,192 bytes** and exercised the production platform AES-GCM `createPayloadCryptor` with an ephemeral test key, not the Base64 unit-test double.

On Node `v26.13.0`, the persisted synthetic fixture imported 10,000 orders/50,000 units and traversed all orders through 100 owner-scoped pages of 100 in **6,160 ms** in the isolated Q7 run (`q7-persisted-performance.log`); the full purchase suite measured **3,931 ms** for the same operation (`refund-pagination-tests.log`). Timing varied between runs. The database was the test fixture’s in-memory SQLite database; no production disk, hardware, deployment, or real data was measured. This demonstrates repository capacity and AES-GCM encrypted round-trip behavior; it does not qualify Q7’s <=30-second end-to-end import, 100k transaction load, 5k return load, route optimizer benchmark, dashboard/search p95, or production host performance.

Migration `0013_purchase_keyset_paging.sql` adds composite owner-scoped indexes for review, order and item cursors. Review history uses `(created_at DESC, review_ref DESC)`; order and unit pages use `(ordinal, stable_ref)`. Cursor anchors must exist inside the authenticated owner/household scope. API page sizes are 1–100, with no lifetime result cap. `GET /api/v1/purchases/reviews`, `GET /api/v1/purchases/reviews/:reviewRef`, and `GET /api/v1/purchases/reviews/:reviewRef/orders/:orderRef/items` expose cursors. The owner review UI loads review and order pages incrementally and fetches item units on demand. Cursors are navigation values only and contain no source content or secrets.
