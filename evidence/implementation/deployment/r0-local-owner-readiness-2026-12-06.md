# R0 local owner-readiness recheck — 2026-12-06

## Read-only production boundary

From the owner Mac, default TLS validation succeeded for `https://family-hub.tailnet.invalid/login` (**200**). An unauthenticated request to `/api/v1/admin/system-health` returned **401**. The migrated service URLs `https://family-hub.tailnet.invalid:8443/` and `https://family-hub.tailnet.invalid:8711/` returned **200**. No request or configuration change touched port 8765.

Follow-up read-only curl returned login **200**, TLS verification result **0**, and peer **<family-hub-tailscale-ip>**, matching the currently documented Family Hub address. The full TLS hostname remains `family-hub.tailnet.invalid`, with the neutral machine label and no personal-name component. The `tailscale` CLI is still unavailable on this shell path, so this follow-up could not refresh the Admin ACL document or inspect current Serve state. No Tailscale setting or route was changed.

The production LaunchAgent working directory is `$OWNER_HOME/FamilyOS-production-main`; that checkout is clean `main` at `3379362764da64a11fa92c14c26fb6bb4a525fe3`. The isolated automation candidate remains in a separate worktree and was not merged, pushed, or deployed.

The last sanitized Tailscale Admin review found two accounts in `group:household`, whose grant still permits all tailnet devices and ports. No ACL or route was changed. The narrowed diff and its possible effect on unrelated household connectivity remain documented in `r0-acl-inspection-2026-12-05.md`; the old 8765 route is stale and has not been repaired. There is no non-household tailnet identity or off-tailnet phone available for a live denial test. Funnel was previously verified disabled; no Serve/Funnel command was available on this shell path during this recheck.

## Recovery and scanner

`diskutil list external physical` returned no external physical device; `/Volumes` contained only the internal `Macintosh HD` mount. No destination was formatted, erased, or written. The scheduled Family OS backup remains uninstalled until an already-encrypted separate APFS volume is connected.

The production Mac had ClamAV **1.5.5**, but the database was **28202** from Dec 5. A normal `freshclam` run on Dec 6 updated `daily.cld` to **28203**, reported **Database test passed**, and exited successfully. A clean non-sensitive `package.json` scan returned **OK**. The six-hour `com.familyos.clamav-update` LaunchAgent is loaded, runs every 21600 seconds, and reports last exit code 0. `freshclam` printed `ERROR: NULL X509 store` before the successful update; Cisco-Talos issue [#1421](https://github.com/Cisco-Talos/clamav/issues/1421) records this Homebrew/macOS warning alongside successful database test and update. The local successful signature test and scan, rather than the warning text alone, are the qualification evidence. No household artifact was scanned.

## Still owner-only

- Connect an owner-controlled, already-encrypted external APFS volume. The operator can then inspect it without formatting, install the existing schedule, and exercise a non-sensitive archive and separate-directory restore.
- Approve or decline the exact proposed household ACL diff only after reviewing its effect. It would limit `group:household` to Family Hub TCP 443/8443/8711/8765 and deny its access to other tailnet destinations/ports; the stale 8765 URL remains a separate limitation.
- Use the actual iPhone to verify private URL access with Tailscale on, denial on cellular with Tailscale off, PWA installation, consented push delivery, and the real QR/label workflow.
- After a successful empty-data restore, authorize one mailbox account holder's read-only OAuth and staged source import; reconcile actual Amazon history, then add actual cards and review real benefit/bonus evidence. Repeat backup/restore with staged records before normal household use.

Gmail/Outlook OAuth remain unconfigured and production has no connected source or household financial/merchant records. The worker heartbeat last observed at 03:18 CST was healthy but had no successful source job. A later authenticated view and phone/notification action still requires owner participation. R0 remains open; this file does not qualify any gate or allow controlled use.

## Read-only follow-up — 2026-12-06

The bundled CLI was found at `/Applications/Tailscale.app/Contents/MacOS/Tailscale` after the first PATH-only lookup. Its Serve status lists the new `family-hub` routes on 443, 8443, and 8711 as **tailnet only**; Funnel status lists no public route (all displayed routes are tailnet only). It also still lists old-host aliases on 8443/8711 and the existing 8765 route on the prior hostname. No route, ACL, machine name, or setting was changed. Read-only TLS requests to the new host returned 200 on 8443/8711 and 200 for the Family OS login/manifest on 443; `/api/v1/admin/system-health` returned 401 without an application session. The prior hostname did not resolve in this shell, including its 8765 URL. No 8765 configuration was changed. The current ACL review still shows `group:household` restricted by account identity only, with all devices/ports; the sanitized narrowing diff and its connectivity effect remain in `r0-acl-inspection-2026-12-05.md` and await owner approval.

Current local `launchctl` checks show `com.familyos.private` loaded, `com.familyos.clamav-update` loaded, and the scheduled Family OS backup LaunchAgent **not loaded**. The external physical-volume listing still has no attached destination. The isolated push-settings E2E run passed 16/16 across Chromium/WebKit desktop/mobile using synthetic subscriptions, including explicit consent, generic subscription metadata, denied permission fallback, and delivery-failure recovery. This did not contact a real push service or device. The actual notification gate remains open.

## Current endpoint verification — 2026-12-06

Using the bundled Tailscale CLI, read-only Serve status confirms `https://family-hub.tailnet.invalid` on 443 and replacement routes on 8443/8711 are **tailnet only**. No public Funnel route is configured. The existing 8765 route remains on the previous hostname; there is no new-host 8765 route, and no 8765 setting was changed. Old-host aliases for 8443/8711 remain in the Serve map. No route, ACL, MagicDNS/HTTPS setting, or machine name was modified.

The 443 certificate SAN is exactly `family-hub.tailnet.invalid`. From the owner Mac, `/login` returned HTTP **200** with TLS verification **0** and the local Tailscale address; `/api/v1/session` returned **401** unauthenticated. The new-host 8443 and 8711 routes each returned HTTP **200** with TLS verification **0**. This verifies the local tailnet path and mandatory application authentication; it does not verify an iPhone request, off-tailnet denial, or denial to another tailnet identity. The current account-group grant remains the two-household-account policy recorded in `r0-acl-inspection-2026-12-05.md`; it permits all devices/ports for those accounts and has not been narrowed pending explicit owner approval. R0 remains open.
