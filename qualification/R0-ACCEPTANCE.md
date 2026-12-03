# R0 private household release — finite acceptance checklist

R0 is the initial controlled-use release, not completion of the original 971-ID program. Preserve all R1–R3 requirements and verifiers unchanged. Do not mark a gate ready without linked evidence from actual behavior.

## Engineering qualification

- [ ] **Private production boundary:** owner-controlled host and stable private HTTPS origin; no public route; authentication remains mandatory; development and production data are isolated.
- [ ] **Persistent runtime:** web app and worker start under a supervised owner command, restart safely, expose health, and shut down cleanly. Ingestion retries are idempotent.
- [ ] **Encrypted persistence:** database and source artifacts are encrypted at rest; keys and environment files stay outside Git with owner-only permissions; logs redact sensitive content.
- [ ] **Recovery:** scheduled encrypted offline backup, integrity check, restore to a new directory, sign-in and record/artifact review, and documented rollback are exercised.
- [ ] **Household access:** owner and household accounts authenticate; sharing is explicit and scoped; cross-household and unauthorized reads/writes fail closed.
- [ ] **Wallet operations:** held-card inventory, evidence-backed benefits, expiration alerts, welcome-bonus progress, renewal/payment deadlines, and basic card/churning history persist across restart. Money and dates are deterministic; unknown/stale values are visible.
- [ ] **Authorized source path:** at least one existing Gmail or Outlook read-only OAuth adapter can be configured without passwords. Worker ingestion and revocation work. Amazon source coverage is measured and gaps are explicit. Historical order imports remain a documented fallback.
- [ ] **Purchase/return operations:** Amazon order ingestion produces item-level records. Return dates are grounded in item/order evidence or shown unknown; no generic policy window is assumed. Keep/return decisions, genuine imported return QR/labels, mobile Return Mode, drop-off tracking, return receipts, pending refunds, and bonus/refund effects persist and reconcile.
- [ ] **Notifications and source health:** consent and delivery state are clear; worker/source failures surface for owner action; no reminder is represented as delivered until delivery is confirmed.
- [ ] **Interaction quality:** actual rendered desktop and mobile screens support primary owner workflows, are keyboard/touch accessible, and expose loading, empty, error, disabled, and recovery states. Browser automation and screenshots cover Chromium and WebKit at desktop and mobile sizes. Hide unfinished functions.
- [ ] **Focused safety checks:** financial edge cases have independent expected-value assertions; privacy, permission, OAuth revocation, ingestion replay, malformed imports, artifact access, worker restart, backup tampering, and restore failures have negative tests. No known critical/high reachable vulnerability or mandatory paid dependency remains.

## Owner onboarding and live qualification

These checks require owner-controlled accounts and devices. Synthetic tests do not satisfy them.

- [ ] Provision the private host and HTTPS; confirm the URL is inaccessible outside the owner's private network and sign-in is required.
- [ ] Create owner accounts and authorize invited household members with intended scopes.
- [ ] Authorize the selected read-only email source. Reconcile message coverage and Amazon accounts/orders against the mailbox owner's expected range. Record missing history explicitly.
- [ ] Add actual held cards and source-backed benefit, bonus, and renewal values. Owner confirms each value and source; no passwords are entered into Family OS.
- [ ] Install the PWA on physical iPhone and Android devices used by the household; verify sign-in, shared scope, touch workflows, and a genuine imported QR/label render.
- [ ] Send a consented test notification and confirm actual delivery on intended devices. Verify quiet hours and the owner fallback path.
- [ ] Create a fresh encrypted backup and restore it to a new private location; owner confirms expected records and artifacts.
- [ ] Start controlled household use only after the checks above pass. Begin seven-day observation then; record incidents and coverage gaps.

## Status discipline

Allowed states: `NOT_READY`, `LOCAL_WORK`, `OWNER_SETUP_REQUIRED`, `OWNER_QUALIFICATION`, `READY_FOR_CONTROLLED_USE`.

Current state starts at `NOT_READY`. Track each checklist item in `qualification/r0-status.json` with status, evidence path, and owner requirement. A checklist item without actual linked evidence is not a pass. `READY_FOR_CONTROLLED_USE` means the initial gate passed; it does not mean seven-day operational qualification or full R1–R3 completion.
