# R0 local production reachability recheck — 2026-12-06

Read-only checks from the owner Mac; no production files, keys, secrets, routes, ACLs, backups, or live records were modified.

| Check | Result | Limit |
| --- | --- | --- |
| `https://family-hub.tailnet.invalid/login` | HTTP 200; TLS verification 0 | Verified from this Mac only; not from a household phone or off-tailnet network. |
| Unauthenticated wallet records API | HTTP 401; TLS verification 0 | Sign-in boundary is mandatory for this route; owner bootstrap and household account qualification remain pending. |
| Existing tailnet services | ports 8443 and 8711 each HTTP 200; TLS verification 0 | Their functionality was rechecked by HTTP response only; port 8765 was untouched. |
| PWA assets | manifest and service worker each HTTP 200; TLS verification 0 | Physical iPhone installation, home-screen launch, permission grant, and delivered notification remain untested. |
| Production checkout | clean `main` at `3379362764da64a11fa92c14c26fb6bb4a525fe3` | Development candidate remains separate. |
| Runtime services | `com.familyos.private` and `com.familyos.clamav-update` listed by `launchctl` | This check did not establish a fresh worker heartbeat, post-restart polling, or notification delivery. |
| Malware scanner | ClamAV 1.5.5, signature database 28202 dated 2026-12-05 | Version and signature age are current; this recheck did not scan a real imported artifact. |
| Backup destination | `/Volumes` showed only `Macintosh HD`; no separate physical encrypted APFS destination or backup agent was present | No formatting, erasure, or backup write attempted. Recovery is not qualified. |
| Live integrations and records | Prior 2026-12-05 authenticated audit: 0 mailbox/issuer sources, messages, cards, benefits, orders, returns, refunds or device push subscriptions | Coverage and actual automation performance remain unknown; synthetic fixtures are not household results. |

The approved private hostname is neutral, and this check exposed no identifying hostname component in the certificate hostname. The household ACL was not changed. Its current grant and missing unauthorized-tailnet-device test remain documented in `r0-acl-inspection-2026-12-05.md`.

## Authenticated owner check — 2026-12-06 00:41 America/Chicago

The existing owner session on the private production origin is valid. The Household screen shows one active member (the owner), with no family invitations or shareable records. This confirms that owner bootstrap is complete; family onboarding and scoped-sharing checks are not. The Integrations screen reports the worker running with a heartbeat at 00:41, zero queued/active/attention jobs, no successful source job, no connected sources, and zero retained evidence. Gmail and Microsoft OAuth clients are not configured. Host free space was 54.5 GB of 460.4 GB.

The Settings screen confirms that this in-app browser does not expose Web Push APIs. A separate local synthetic Chromium Web Push smoke attempt also failed before subscription: the headless browser reported notification permission `denied`, so no push provider request or notification delivery occurred (`evidence/logs/w1-local-synthetic-push-2026-12-06.log`). This is a test-environment limitation, not device delivery evidence. The production VAPID configuration was already validated in the Dec 5 authenticated audit; a physical iPhone installation and notification permission/delivery are still required.

The live Tailscale Serve map remains tailnet-only: the neutral Family Hub serves HTTPS 443 and the migrated 8443/8711 endpoints. The prior host retains 8443/8711 and 8765; no route, ACL, or Funnel setting was changed. The ACL still grants the household group all tailnet devices/ports, so household-only destination/port enforcement, an unauthorized-device denial, and off-tailnet denial remain unverified. The legacy service responses returned HTTP 200 with TLS verification on the prior local recheck.

The production LaunchAgent is loaded; the scheduled-backup LaunchAgent is not loaded. Only the internal Macintosh HD is mounted at `/Volumes`. Official ClamAV daily signatures are version 28202 built 2026-12-05 06:24 UTC and pass signature verification; the updater's latest exit code is 0. A benign repository `package.json` scan returned clean. No family or merchant records were read or added.

**R0 remains open.** The immediate physical dependency for any sensitive-data onboarding is an owner-controlled, already-encrypted separate APFS destination. After the owner connects it, the operator must inspect without formatting, create a non-sensitive encrypted backup and restore it to a separate private path. Actual source data may then be staged with authorization, followed by a second restore before routine use. Owner mailbox OAuth, card confirmation, household accounts, physical iPhone access, genuine push delivery, and household boundary checks remain separately required.

## Authenticated live refresh and migrated-route check — 2026-12-06 01:05 America/Chicago

The authenticated production Integrations page was refreshed in the owner session. The worker is **Running** with heartbeat updated at 01:05; there has been no successful source job, the queue is 0 queued/0 active, and 0 jobs need attention. Gmail and Outlook OAuth are both unconfigured; there is no connected source, imported message, evidence file, or automatic history comparison. Source coverage and household automation outcomes remain **unknown**. The owner is signed in, with one active household member and no invitations or scoped shares. Production free space is 54.4 GB of 460.4 GB.

Read-only Tailscale checks confirm the approved neutral host's Family OS login on HTTPS 443 returns 200 with verified TLS. The two migrated service endpoints return 200 with verified TLS: port 8443 serves the existing Smart Minority family map, and port 8711 serves Codash. Their replacement URLs are `https://family-hub.tailnet.invalid:8443/` and `https://family-hub.tailnet.invalid:8711/`.

The current Serve configuration also retains 8443 and 8711 aliases for the prior hostname, and a prior-host-only 8765 route. The prior hostname no longer resolves to an online Tailscale peer; pinning that hostname to Family Hub still fails the TLS handshake on all three ports. The neutral hostname has no 8765 web route and `https://family-hub.tailnet.invalid:8765/` also fails TLS. Port 8765 and the Serve configuration were not changed. Do not treat the historical aliases or port 8765 as verified working routes.

The effective household grant remains limited by identity to the two accounts in `group:household`, but its destination and port selectors are still wildcards. It has not been changed. No non-household tailnet identity or off-tailnet client is available for a real negative test. The ACL diff in `r0-acl-inspection-2026-12-05.md` would keep 8765 permitted on the Family Hub IP while denying those accounts access to other tailnet destinations/ports; it does not repair the stale 8765 hostname route. Owner approval is still required before applying that security-sensitive policy change.

`diskutil list external physical` shows only the iOS Simulator disk image, not an owner-controlled external physical backup drive. The scheduled-backup agent remains absent. No media was formatted, erased, or written. No real mailbox, wallet, order, return, refund, or notification record was added.
