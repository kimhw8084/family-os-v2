# Owner-entered reason on per-unit purchase decisions

Status: implemented, synthetic engineering evidence only. Requirement `PR064` remains `IMPLEMENTED_UNVERIFIED`; no merchant policy or live source is qualified.

## Behavior

- Every imported item unit keeps its own `keep`, `return`, or `exchange` decision. A return maps to the internal desired outcome `refund`; an exchange remains `exchange`.
- The owner can attach a bounded reason to the next decision. The reason is stored with the exact item in encrypted, append-only decision history and appears in the owner-only order and return views.
- A supplied reason is marked `owner_asserted`; an omitted reason is recorded as `unknown`. Reasons never verify merchant eligibility or acceptance and are never submitted to the merchant.
- Credential/payment secret markers and Luhn-valid full card numbers are rejected before the decision persists. Repository tests also confirm rejected reasons do not advance the item version.
- The owner closure API consumes linked and unmatched refund links. Unknown issuer treatment remains an unknown blocker; the closure checklist neither assumes forfeiture nor changes account lifecycle.

## Verification

- Focused purchase repository suite: 16 passed, 0 failed/skipped — [`item-decision-reason-tests.log`]($OWNER_HOME/.codex/worktrees/familyos-wallet-purchase-effects/family-os/evidence/implementation/purchases/item-decision-reason-tests.log), SHA-256 `4024e7408fdb9d9848ef491e04465182bcb11093acbe8175c2a8f3675c1169ad`.
- Full root unit suite: 268 passed, 0 failed/skipped — [`p12-purchase-reasons-unit.log`]($OWNER_HOME/.codex/worktrees/familyos-wallet-purchase-effects/family-os/evidence/logs/p12-purchase-reasons-unit.log), SHA-256 `1ab403e4bb00cb5b3e2786546bdd810ffbde1b17e143f84265c14aa2cb92500d`.
- Per-unit decision and cited deadline journey: Chromium/WebKit desktop/mobile 4/4, 0 skips — [`p12-decision-reason-e2e-verified.log`]($OWNER_HOME/.codex/worktrees/familyos-wallet-purchase-effects/family-os/evidence/logs/p12-decision-reason-e2e-verified.log), SHA-256 `e79372465908558d2892de98566f55861e35821526b998f14f1c1f3386c79954`.
- Refund blocker closure journey: Chromium/WebKit desktop/mobile 4/4, 0 skips — [`p12-wallet-closure-refund-e2e-final.log`]($OWNER_HOME/.codex/worktrees/familyos-wallet-purchase-effects/family-os/evidence/logs/p12-wallet-closure-refund-e2e-final.log), SHA-256 `3fd65ea02e0ae4c4286f9c0afd3b594797ac04c3294c6f2864f21302d05110f7`.
- Strict TypeScript check and production build passed: `evidence/logs/p12-purchase-reasons-typecheck.log` (SHA-256 `de5c52bedbfc6afd65e568572cb7171c357256ab4184b6c2d49eeccf7e025e73`) and `evidence/logs/p12-purchase-reasons-build.log` (SHA-256 `722f45cda186f566bb8e0e184b7920ae82a82f237b6f615034d6354c3dbe202d`).
- Screenshots: `evidence/screens/purchase-order-decisions-{chromium-desktop,webkit-desktop,chromium-mobile,webkit-mobile}.png` and `evidence/screens/wallet-closure-{chromium-desktop,webkit-desktop,chromium-mobile,webkit-mobile}.png`.

The first browser attempt sent JSON `null` for an omitted reason; the route correctly rejected it. The UI now omits the optional field. The failed run remains in `evidence/logs/p12-decision-reason-e2e.log`, and successful retries are retained beside it.

Implementation commit: `3d51b793db8f065af80c7e0b3af01145768a422b`.
