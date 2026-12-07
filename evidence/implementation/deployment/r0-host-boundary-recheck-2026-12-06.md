# R0 host boundary and recovery recheck — 2026-12-06

Read-only checks against the current owner Mac and production origin. No production source, private data, secrets, route, ACL, volume, or LaunchAgent configuration was changed.

| Check | Result | Limit |
| --- | --- | --- |
| `https://family-hub.tailnet.invalid/login` | HTTP 200; TLS verification result 0 | From the owner Mac only. No iPhone/on-tailnet or cellular/off-tailnet request in this check. |
| PWA manifest, service worker and Apple touch icon | HTTP 200; TLS verification result 0 | Served install assets only; no physical installation or push delivery. |
| Unauthenticated session and owner-health APIs | HTTP 401; TLS verification result 0 | Confirms authentication is mandatory from an unauthenticated client. The root route redirects to sign-in. |
| Migrated service ports | HTTPS GET on 8443 and 8711 each returned HTTP 200; TLS verification result 0 | Both existing services remain reachable from the owner Mac. Port 8765 was not contacted or changed. |
| Production checkout | `main` at `69f6ea1fe4eede90033cf43116e288e3c3d7c9dc` | A read-only `git status` shows screenshot artifacts modified, with no source-code changes. This turn did not write to that checkout; development remains isolated in `codex/a1-w1-automation-foundation`. |
| Family OS runtime | `com.familyos.private` is loaded; encrypted database reports worker state `healthy`, heartbeat `2026-12-06T09:16:48Z`; authenticated owner page refreshed at 03:18 America/Chicago | Queue is empty; there is no successful source job yet. This is a point-in-time check; host sleep or shutdown pauses automation. |
| Backup scheduler and destination | Actual LaunchAgent label `com.familyos.private.backup` not loaded; `/Volumes` contains only `Macintosh HD`; no separate physical encrypted APFS volume | No backup write, format, or erase was attempted. Backup/recovery is not qualified. |
| Malware scanner | ClamAV 1.5.5; signature set 28202 dated 2026-12-05 00:24:21; benign `package.json` scan returned `OK`, exit 0 | Does not establish a scan of actual household evidence or long-running scanner health. |
| Tailscale Serve | Neutral host routes ports 443, 8443 and 8711; port 8765 remains only under the prior hostname. No Funnel route is present. | No Serve configuration changed. The 8765 route was not contacted. |
| Tailscale boundary | Read-only Admin review confirms `group:household` has two users and its current grant is `dst: *`, `ip: *`; no policy change was made | This keeps existing peer access intact. A proposed host-and-port restriction would also remove household-device access to other tailnet nodes; owner approval is required before applying it. No non-household identity or off-tailnet phone was available for a denial test. |
| Live source and record state | Google/Microsoft OAuth clients are absent. Production has 0 connectors, 0 card records, 0 orders/items and 0 active push subscriptions. The owner page shows 0 evidence files. VAPID configuration is valid. | Source coverage, deadline coverage and actual matching accuracy are unknown; synthetic fixtures are not household evidence. No real notification can be confirmed without a physical device subscription. |
| Synthetic notification/OAuth checks | Push unit suite 9/9; OAuth cross-site browser flow 4/4 and push settings 16/16 across Chromium/WebKit desktop and mobile; logs are in `evidence/logs/r0-live-push-unit-2026-12-06.log` and `evidence/logs/r0-live-oauth-push-e2e-2026-12-06.log` | These use isolated synthetic records and a stub provider. They do not demonstrate live Google consent, mailbox ingestion, or delivery to an iPhone. |

This recheck does not qualify the household network boundary, actual notification delivery, physical-device PWA installation, real source ingestion, or backup recovery. The private deployment is reachable and protected by sign-in from this Mac, but R0 remains open.

## Later same-day verification

- Repeated HTTPS checks still return `/login` 200, unauthenticated owner health 401, and the 8443/8711 services 200, each with TLS verification result 0.
- Read-only Serve status still lists 443/8443/8711 as tailnet-only; Funnel reports no public route. The current household ACL and the stale prior-host 8765 route remain unchanged.
- `freshclam --version` reports ClamAV 1.5.5 with signature database 28203 dated 2026-12-06 00:28:47 UTC. A local benign `package.json` scan returned `OK`. The updater LaunchAgent is present; the backup LaunchAgent is absent.
- `diskutil list external physical` returned no external physical device; `/Volumes` contains only the internal `Macintosh HD` volume. No formatting, backup write, or restore was attempted.
- This shell check adds no evidence for an iPhone, unauthorized tailnet identity, off-tailnet denial, live notification, mailbox OAuth, household records, or independent-location recovery.
