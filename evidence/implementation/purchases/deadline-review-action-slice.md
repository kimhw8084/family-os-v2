# Purchase deadline review actions

Date: 2026-11-27 (America/Chicago)  
Implementation commit: `2ab765a`  
Qualification status: local engineering slice; no live merchant date or policy is verified

## Behavior

- An owner-cited item deadline creates a private, owner-assigned `purchases.deadline_review` action in the same transaction as the encrypted observation. The action carries only the opaque item and evidence references; it contains no date, locator, merchant value, or purchase amount.
- The open obligation is idempotent across request replay and corrections. The existing task is reused while unresolved; a later observation after completion or dismissal receives a new version-keyed obligation.
- Migration `0019_persist_action_kind.sql` stores the validated action category. Existing actions migrate to `platform.generic`. The action inbox uses fixed safe copy for deadline review and continues to project timing as unknown.
- The owner sees a link to the exact item. A private, authenticated, no-store context route returns only that owner’s review, order and single item. Another household member cannot access the context without an item grant. Delegating the task requires explicit metadata-sharing confirmation and does not expose the private artifact or owner-only link.
- Marking a task done remains a human assertion. No item deadline becomes confirmed, no countdown or push is scheduled, and no merchant/bank action is submitted.

## Verification

| Check | Result | Evidence |
| --- | --- | --- |
| Focused purchase and action-center suite | 24 passed, 0 failed, 0 skipped | `evidence/logs/p10-deadline-review-focused-unit.log` — SHA-256 `e5a731c24f3c7a8e7a30feceaced96647927d7631ec8f174c4aebe61671eb929` |
| Root unit suite | 267 passed, 0 failed, 0 skipped | `evidence/logs/p10-purchase-deadline-review-unit.log` — SHA-256 `6a4c3ef3f4aa026383f53af0f2fa0d05a5ba8da8940acc49fcfd732601e21967` |
| Strict typecheck | Passed | `evidence/logs/p10-purchase-deadline-review-typecheck.log` — SHA-256 `eeb39a93ffbf40ba068a5a40bfda5043ba6707935e9c6852ae05eace33f3230d` |
| Production build | Passed; includes the authenticated item-context route | `evidence/logs/p10-purchase-deadline-review-build.log` — SHA-256 `2ec11402aa02a85535ce5e7df7a6581ae9760ce23283db3aa423ad67a2180401` |
| Item deadline to inbox to exact item | 1 test × Chromium/WebKit desktop/mobile = 4 passed | `evidence/logs/p10-purchase-deadline-review-e2e.log` — SHA-256 `b55058b7727e09c15dfe32c833e0986a39050daf03926e2656a581c422f7174b` |
| Screenshots | Action inbox, linked item, and order decision view in all four profiles | `evidence/screens/purchase-deadline-review-*.png`, `purchase-deadline-review-target-*.png`, `purchase-order-decisions-*.png` |
| Bundle and evidence-ledger integrity | Passed; 971 exact IDs and 638 preserved wallet IDs | `evidence/logs/p10-deadline-review-integrity.log` — SHA-256 `424fe904c4c70961d586031931fdb135c176d7c4ba80410d6426bac0d26eb0e3` |

The repository test uses the real context-bound AES-GCM cryptor and synthetic evidence. It verifies that task projections keep timing unknown, replay creates one action, corrections reuse the unresolved action, the owner can fetch the exact item, a non-owner cannot fetch it, and explicit task delegation does not expose the item link or artifact reference. E2E uses isolated synthetic encrypted SQLite fixtures and tests the authenticated page flow.

## Remaining limits

This creates a review task, not a verification decision. It does not fetch merchant policy, determine item eligibility, confirm delivery, compute a deadline countdown, or send an alert. Manual dates remain owner assertions. The action does not directly verify or resolve its own evidence; Q0–Q8 and exact-release audit remain open, and no real owner source/device/deployment was used.
