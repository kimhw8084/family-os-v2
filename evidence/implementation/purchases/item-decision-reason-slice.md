# Owner-entered reason on per-unit purchase decisions

Status: implemented, synthetic engineering evidence only. Requirement `PR064` remains `IMPLEMENTED_UNVERIFIED`; no merchant policy or live source is qualified.

## Behavior

- Every imported item unit keeps its own `keep`, `return`, or `exchange` decision. A return maps to the internal desired outcome `refund`; an exchange remains `exchange`.
- The owner can attach a bounded reason to the next decision. The reason is stored with the exact item in encrypted, append-only decision history and appears in the owner-only order and return views.
- A supplied reason is marked `owner_asserted`; an omitted reason is recorded as `unknown`. Reasons never verify merchant eligibility or acceptance and are never submitted to the merchant.
- Credential/payment secret markers and Luhn-valid full card numbers are rejected before the decision persists. Repository tests also confirm rejected reasons do not advance the item version.
- The owner closure API consumes linked and unmatched refund links. Unknown issuer treatment remains an unknown blocker; the closure checklist neither assumes forfeiture nor changes account lifecycle.

## Verification

- Focused purchase repository suite: 16 passed, 0 failed/skipped.
- Full root unit suite: 268 passed, 0 failed/skipped.
- Per-unit decision and cited deadline journey: Chromium/WebKit desktop/mobile 4/4, 0 skips.
- Refund blocker closure journey: Chromium/WebKit desktop/mobile 4/4, 0 skips.
- Strict TypeScript check and production build passed.
- Rendered desktop and mobile states were reviewed. Exact local logs, screenshots, hashes, and implementation checkout identifiers are retained in the private engineering workspace and are not reproduced in this public note.

The first browser attempt sent JSON `null` for an omitted reason; the route correctly rejected it. The UI now omits the optional field. The failed run remains in `evidence/logs/p12-decision-reason-e2e.log`, and successful retries are retained beside it.

Implementation commit identifiers are retained in the private engineering record.
