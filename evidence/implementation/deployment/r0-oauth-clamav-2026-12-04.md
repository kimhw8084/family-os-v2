# R0 callback, scanner, and worker qualification — 2026-12-04

This is local engineering evidence only. All accounts and source data were synthetic. The authorization provider was simulated on loopback; no live provider credentials, mailbox contents, household records, merchant actions, or financial actions were used.

## OAuth regression

- Reproduced the reported defect in a real Chromium browser against the production route: after a top-level cross-site provider return, the `SameSite=Strict` authenticated session cookie was absent while the callback-scoped `SameSite=Lax` state cookie was present. The callback could not retain the authenticated owner session.
- Changed the Better Auth session cookie to `SameSite=Lax`. The cookie remains `HttpOnly`; it is `Secure` for an HTTPS-configured origin. Unsafe application writes retain same-origin checks. OAuth callback state remains callback-path scoped, HttpOnly, Lax, expiring, owner/session bound, and single-use. PKCE verifier remains encrypted and required for code exchange.
- Added `tests/e2e/oauth-cross-site-callback.spec.mjs`. It starts a synthetic owner session, follows a real browser top-level cross-site redirect through a loopback provider, verifies the callback returns to the authenticated household after owner-denied consent, then verifies state replay is rejected.
- Final command: `npm run test:e2e -- tests/e2e/oauth-cross-site-callback.spec.mjs` — Chromium desktop, WebKit desktop, Chromium mobile, and WebKit mobile: **4/4 passed, 0 skipped**.
- Focused auth/session and Gmail OAuth unit tests: **40/40 passed**. These include owner binding, state validation, replay protection, PKCE, exact read-only scope, and revocation boundaries.

## ClamAV and persistent worker

- Installed ClamAV 1.5.5 was refreshed from the official database mirror. Daily signatures are version 28201, dated 2026-12-04; `scanWithClamAV` accepted a real benign stdin scan as `clean/no_detection`.
- Set the private runtime's `FAMILY_OS_CLAMSCAN_PATH` to the installed absolute binary path without changing any existing key or secret. Added the owner LaunchAgent `com.familyos.clamav-update`, which checks for official signature updates every six hours. The initial launch exited 0. Logs are not written.
- Focused worker, encrypted-artifact, and ClamAV tests: **20/20 passed**. Worker tests include one-time recovery of overdue internal work after an outage/restart.
- After rebuilding and restarting only Family OS, the encrypted runtime health record showed worker `healthy`, zero queued backlog, and a fresh heartbeat. The app returned `/login` 200 and `/setup` 200; an unauthenticated household API request returned 401. The app remains bound to loopback until the Tailscale hostname and access policy are approved.

## Release state

- Auth schema check, TypeScript check, and production build passed after the cookie change.
- No live Tailscale route or ACL change has been made. The current MagicDNS hostname is identifying; renaming it invalidates the two existing working service URLs, so the owner must choose whether to migrate those URLs to the proposed neutral hostname.
- Read-only storage inspection found no external physical disk and no configured Time Machine destination. The current empty app data directory is 6.06 MB before owner records or artifacts. Minimum safe backup storage is a separate owner-controlled encrypted APFS volume with room for the database, encrypted artifact blobs, and the chosen retention history; capacity must be rechecked after real source authorization. Nothing was mounted, formatted, or overwritten.
- This evidence does not qualify a real mailbox, Amazon history or coverage, card inventory, physical device, delivered notification, private tailnet ACL, or a household backup restore. Controlled household use remains blocked.
