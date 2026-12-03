# Public engineering status — 2026-12-03

This public repository contains synthetic engineering fixtures only. It is not a deployed or qualified household service.

- **Active delivery target:** R0 private controlled use. `qualification/R0-ACCEPTANCE.md` is the finite gate. `qualification/r0-status.json` remains `NOT_READY`; `controlledUseAllowed` is false.
- **Local engineering evidence:** Node 26.13 typecheck and production build pass; immutable 638-wallet/971-requirement bundle check passes. R0 navigation passed Chromium and WebKit at desktop and mobile sizes (4/4, zero skips). LaunchAgent safety, release navigation, and private-bind tests pass 9/9.
- **Deployment preparation:** a clean stable `main` checkout and production build are prepared. The optional macOS LaunchAgent was installed, exercised on loopback with an empty synthetic database, restarted successfully after worker termination, then removed. Encrypted backup/restore also passed for the empty synthetic database. No family service is running and private HTTPS is not configured.
- **Live household blockers:** no owner OAuth authorization or mailbox/Amazon history reconciliation; no real held-card inventory; no physical iPhone or Android PWA check; no delivered notification test; no owner-host backup/restore review with real records and artifacts. Gmail's restricted read-only scope and seven-day refresh-token behavior in external Testing mode require a sustainable owner-approved consent configuration. Plaid Transactions is usable without charge only if the owner confirms the free Trial and its 10-item limit; upgrades can create monthly billing. Coverage is unknown until reconciled against authorized sources. File imports are an owner-assisted fallback.
- **Next step:** complete the consolidated owner host/source/device onboarding after local release checks. Do not use real household records until the R0 gates pass.
- **Deferred scope:** all original 971 requirements, including the 638 wallet controls and R1–R3 verification inputs, remain preserved; R1–R3 completion is not an R0 prerequisite.

No bank or retailer passwords are stored, no merchant or financial action is submitted, and no mandatory paid data or API dependency has been added.
