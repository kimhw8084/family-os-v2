# Owner-private closure review slice

Date: 2026-11-27 (America/Chicago)

## Implemented behavior

- `/wallet/closure` provides an owner-only checklist per active private card account. Terms require a source label, safe HTTPS citation or clean retained owner-private artifact, review date, source date, and owner confirmation before the source is treated as confirmed.
- Obligations support bonus, reward balance, benefits, refunds, disputes, payments, reservations, claims, recurring charges, and authorized users. A resolved manual obligation requires its own dated source and owner confirmation. Unknown, stale, or open values remain blocking.
- Readiness requires confirmed account-specific terms, no open/unknown obligations, and an explicit owner attestation. `ready_for_owner_review` describes a manual review checkpoint only.
- System refund links are projected into the checklist. Refunds with an unknown purchase-to-account relationship remain globally visible and block each account; account-linked refund links attach to the owning account. Manual checklist edits cannot clear system blockers. Bonus contract progress is calculated from matching posted activities, while payout/expiry state remains a conservative unknown blocker.
- `closure_check` records are encrypted and versioned in the wallet repository. Same-action create retries replay the saved data; concurrent updates use expected versions. Owner, membership, same-origin, UUID, private-artifact, and unknown-evidence checks are exercised.
- No issuer or merchant endpoint is contacted. The route never submits a closure request or changes account lifecycle. Issuer coverage remains unknown and live issuer source is not connected.

## Verification evidence

- Unit: Node 26.13.0 `npm run test:unit` — 247 passed, 0 failed, 0 skipped. See `closure-review-unit.log`.
- Browser: `FAMILY_OS_TEST_PORT=3117 node tools/run-e2e.mjs tests/e2e/wallet-closure.spec.mjs --workers=1` under Node 26.13.0 — Chromium and WebKit desktop/mobile emulation 4 passed, 0 failed. Synthetic account-linked bonus progress and refunds, an unmatched refund, calculated bonus spend, readiness blocking, same-action replay, anonymous and household-member denial, cross-origin writes, unsafe HTTP source rejection, private persistence and all four responsive layouts were exercised. See `closure-review-e2e.log`.
- Strict app TypeScript check: `npm run typecheck` — exit 0. See `closure-review-typecheck.log`.
- Production build: `npm run build` — exit 0; `/api/v1/wallet/closure` is emitted as a dynamic route. See `closure-review-build.log`.
- Bundle check: `python3 tools/check_bundle.py` — exact 971 requirement IDs, 638 frozen wallet IDs, 45 screen contracts and checksums pass.
- Ledger: `python3 tools/evidence_ledger.py validate` — exact 971-row denominator passes. The overall ledger remains 151 `IMPLEMENTED_UNVERIFIED`, 820 `NOT_STARTED`, 0 `PASS_ENGINEERING`; this slice does not promote any row to an engineering pass.
- Desktop/mobile screenshots: `evidence/screens/wallet-closure-chromium-desktop.png`, `wallet-closure-webkit-desktop.png`, `wallet-closure-chromium-mobile.png`, and `wallet-closure-webkit-mobile.png`.

## Exact slice limitations

The owner-entered checklist cannot prove that source terms or an obligation inventory are complete. No issuer connection, closure recommendation, external closure observation, post-closure balance monitoring, fee refund monitoring, real iPhone/Android device check, production deployment, backup-host observation, or seven-day household operation was performed. These remain unqualified; the browser fixtures are synthetic.
