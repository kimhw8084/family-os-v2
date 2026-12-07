# R0 live owner-session recheck — 2026-12-06

This is a read-only check of the deployed main release and owner-authenticated Family OS screens. No production source, data, environment, Tailscale policy, Serve route, or notification setting was changed.

## Deployed release and boundary

- The supervised production checkout is clean `main` at `3379362764da64a11fa92c14c26fb6bb4a525fe3`; the isolated A1/W1 development worktree remains separate.
- HTTPS succeeds from the owner Mac with normal certificate verification. `/` redirects to sign-in, `/login` returns 200, and unauthenticated `/api/v1/session` returns 401. The PWA manifest, service worker, and Apple icon return 200.
- Tailscale Serve lists Family OS on 443 and the migrated services on 8443/8711 as tailnet-only. Funnel has no public route. The unchanged 8765 route remains on its previous hostname and is not verified as reachable. No port 8765 setting was changed.
- The 8443 and 8711 endpoints each returned 200 with valid TLS. These tests originate on the owner Mac; iPhone, non-household tailnet, and off-tailnet denials remain untested.
- The deployed auth source uses `SameSite=Lax`; its `Secure` attribute follows the configured HTTPS origin. The synthetic OAuth browser regression passed on Chromium/WebKit desktop/mobile (4/4), and the deployed-release focused unit suite below passed. No live Google consent was attempted.

## Live application state

The owner-authenticated Integrations screen at 2026-12-06 3:54 PM showed the worker **Running**, heartbeat current at 3:54 PM, no successful source job, 0 queued/active jobs, 0 jobs needing attention, 0 evidence files, and 56.0 GB free. No Gmail or Outlook OAuth credentials, connected mailboxes, or imported messages exist. Coverage is explicitly unknown. The Transactions screen showed no issuer connection or imported transactions; activity is owner-entered only. Settings showed no active push subscriptions.

The current environment file is owner-only (`0600`) and its origin is the private HTTPS origin. Gmail and Microsoft client IDs, secrets, and redirect settings are absent. Nothing from that environment file or any token was printed.

## Local qualification on the exact deployed checkout

Command: `npm run test:unit -- tests/platform/authz-household.test.mjs tests/platform/backup-restore.test.mjs tests/platform/scheduled-backup.test.mjs tests/platform/macos-backup-agent.test.mjs tests/platform/worker.test.mjs tests/platform/gmail-oauth.test.mjs tests/platform/push-notifications.test.mjs` using Node 26.13.0.

Result: **87 passed, 0 failed, 0 skipped**. This includes household authorization, encrypted backup/restore integrity, backup concurrency guards, Gmail owner binding/state/PKCE/read-only scope/revocation, private push authorization and retry behavior, and worker recovery of overdue work after restart.

The synthetic push settings browser suite passes 16/16 across Chromium/WebKit desktop/mobile. It creates no real provider request or device notification. ClamAV is 1.5.5 with signature database 28203 dated 2026-12-06; its update LaunchAgent is loaded. The Family OS backup LaunchAgent is not loaded, and no external physical volume is attached.

## Remaining owner qualification

- No ACL edit is required or pending. The inspected policy proposed no change; the narrower Family Hub rule in `r0-acl-inspection-2026-12-05.md` is optional analysis only and remains unapplied. The physical iPhone on-tailnet and cellular off-tailnet checks remain owner qualification. No separate non-household tailnet identity is available for a denial test.
- Attach an already-encrypted, owner-controlled APFS backup destination. No formatting or erasure is authorized. After inspection, run a non-sensitive backup and separate-location restore before any real financial/merchant records are staged; repeat after the staged import.
- Use the physical iPhone on and off Tailscale to verify access, install the PWA, grant notification permission, and confirm an actual generic notification.
- Supply sustainable read-only OAuth configuration through the owner-only environment and authorize the mailbox holder. Then reconcile actual Amazon history, populate held cards and sourced terms, and review genuine return/refund evidence.
- Invite only intended household members and verify scoped sharing and revocation. Keep the Mac awake/online and check service health after restart.

All nine R0 gates remain open and `controlledUseAllowed` remains false. There are still zero real household records; engineering tests and synthetic fixtures are not live automation evidence.
