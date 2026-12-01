# Cross-mailbox order and return-receipt linking

Date: 2026-12-01. Status: `IMPLEMENTED_UNVERIFIED`. Synthetic provider responses and household records only.

## Behavior

Gmail and Microsoft Graph Outlook remain independently authorized sources owned by their account holders. A source owner may enter an Amazon account label on each source. The system normalizes the label by trimming whitespace and lowercasing it; it does not infer the value from an email address, sender, or message. A cross-provider candidate link requires both current source consents, both active private mappings, clean retained artifacts, the exact Amazon order reference, and an eligible private order/package relationship. Current connector/event disclosure versions are checked again at the match boundary.

The link means only “these private email hints have an exact order reference and the owner mapped both sources together.” It does not verify the Amazon identity, sender, order line, item, delivery, deadline, return eligibility, package handoff, refund, issuer transaction, or source completeness. An exact candidate is visible in the private order timeline with provider/source facts and an `unverified` label. Coverage stays unknown. A tracking mismatch creates an idempotent owner-only Action. Neither outcome changes canonical order, item, return, package, refund, ledger, bonus, or card state.

When two retained receipt messages on the same private order have identical complete receipt values and confidence states, the timeline shows one visual event with a count and both provider names. Its expanded view retains both individual artifact IDs, owner labels, and capture times. Shared unknown eligibility/method facts and the state-neutrality explanation appear once. This is presentation-only; incomplete or differing observations remain separate, and no persisted evidence is merged.

Revoking either source mapping detaches the corresponding match and retires its pending review action. Outlook mappings are also revoked by source-consent revocation, source-account disable, or connector revocation, so a valid non-UI authorization change cannot leave an active Amazon mapping behind. Repository reads recheck owner scope, current consent, mapping, clean artifact, exact reference, and the normalized account label. Database triggers enforce private same-owner scope and prevent direct writes that violate the active mapping relationship.

## Evidence

- Migration: `packages/platform/db/migrations/0039_cross_mailbox_amazon_identity.sql`.
- Revocation-boundary migration: `packages/platform/db/migrations/0040_outlook_mapping_revocation_paths.sql`.
- Repository match/read logic: `packages/modules/purchases/repository.mjs`.
- Gmail service test `T-PR004-GMAIL-CORRELATION-01`: different labels block matching; equal labels after case/space normalization permit exact-reference matching; source revocation detaches; there are no package events or ledger entries.
- Cross-provider negative case: an exact Outlook order and package reference cannot be written when the Outlook label disagrees with the Gmail order label. `T-PL093-OUTLOOK-06` verifies that consent revocation, disabling the source account, and connector revocation all persist an Outlook mapping as revoked; the existing mapping-revoke trigger performs link/action cleanup.
- Outlook lifecycle test `T-PL-OUTLOOK-EVENT-03`: same-source receipt, mismatch, replay, private scope and revoke remain safe.
- Focused integrated service suites: 48 passed, 0 failed, 0 skipped (`evidence/logs/cross-mailbox-provider-integration-final.log`). The new cross-provider negative asserts that an exact Outlook receipt cannot link when the owner labels disagree. Outlook mappings also revoke on generic consent revocation, source-account disable and connector revocation; the mapping trigger detaches matches and dismisses its review actions.
- The current full unit suite passes 375/375, zero skips; focused Gmail/Graph integration passes 48/48, zero skips. Logs: `evidence/logs/cross-mailbox-ui-unit-final.log` and `evidence/logs/cross-mailbox-ui-focused-integration-final.log`.
- The seven-flow Gmail/source browser suite passes 28/28 in development and 28/28 against the production build, zero skips across Chromium/WebKit desktop and phone. It asserts one visible receipt moment, two preserved source records, matched unknown eligibility/method facts, unknown coverage, and no state change. Strict logs: `evidence/logs/cross-mailbox-ui-grouped-receipts-four-surface-dev-final2.log` and `evidence/logs/cross-mailbox-ui-grouped-receipts-four-surface-production-final2.log`.
- Current production build and TypeScript check pass in `evidence/logs/cross-mailbox-ui-grouped-receipts-build-final.log` and `evidence/logs/cross-mailbox-ui-grouped-receipts-typecheck-final.log`. The exact-release gate remains blocked across the full 971-ID program.
- Desktop and phone order timeline and expanded source-detail captures: `evidence/screens/gmail-event-lifecycle-timeline-chromium-desktop.png`, `evidence/screens/gmail-event-lifecycle-details-chromium-desktop.png`, and the corresponding Chromium phone and WebKit desktop/phone captures. The expanded Outlook detail identifies the owner label, leaves return eligibility/method and coverage unknown, and states that the email does not change purchase or Wallet state.

## Limits

No real Gmail or Outlook connection was authorized or accessed; provider credentials are unset. A source label is not verified Amazon identity. Only supported email patterns are parsed, and searches/Inbox delta do not establish complete order, return, or refund history. There is no qualified US Amazon buyer feed, issuer feed, merchant policy/authorization feed, carrier tracking API, sender authentication, or live source completeness reconciliation. This slice is synthetic engineering evidence and does not qualify household use.
