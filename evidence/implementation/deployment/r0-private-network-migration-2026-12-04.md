# R0 private network deployment and service migration — 2026-12-04

This is sanitized production evidence. The exact private tailnet origin and previous identifying hostname are omitted; the neutral HTTPS hostname is delivered directly to the owner. No secret values, user account details, household data, or private keys are recorded here.

## Deployment

- Source: clean public `main` commit `a9dc4604cd63398881d038309f3e00a9a52a5e8f`; the separate development worktree was not used or modified.
- Production install completed from the clean release after a valid owner-only environment file existed. Auth schema, strict typecheck, and production build passed. The supervised web/worker LaunchAgent is loaded, the app is loopback-bound, and the worker heartbeat is healthy with no pending backlog.
- The production certificate was inspected locally without saving or displaying the private key. The complete certificate hostname contains only the owner-approved neutral machine label and the tailnet DNS suffix; it does not contain the owner’s name or other personal text. Certificate Transparency disclosure of the neutral label was accepted by the owner.
- Tailscale Serve state shows HTTPS 443 proxying to the Family OS loopback app and the routes are tailnet-only. Funnel remains disabled. No tailnet ACL change has been made; household-only access is not yet qualified.
- Existing peer service routes on 8443 and 8711 have replacement aliases under the neutral hostname. Verified with certificate validation: each replacement endpoint returned HTTP 200. The dashboard service's allowlist was changed only to its replacement private URL, then its read-only doctor passed health/readiness, assets, security headers, API, loopback listener, LaunchAgent, and Serve-route checks.
- The pre-rename Serve configuration retains old-host aliases for the peer services and port 8765. The old hostname no longer resolves. The 8765 route/configuration was not changed; do not reset Serve to clean stale aliases, because that could alter the route the owner asked to preserve. Funnel status reports all routes as tailnet-only.
- HTTPS requests to Family OS `/login` and `/setup` returned 200. An unauthenticated household API request returned 401. The real owner session and its Secure/Lax cookie have not yet been verified.

## Remaining owner boundary

- Tailscale Admin authentication is required to inspect the current access policy. The existing policy will be preserved; a minimal household-only diff must be shown to the owner and approved before it is applied. Off-tailnet denial and household-device access remain to be tested.
- The owner must complete the first account setup and verify access on the household's actual devices. Account credentials and the local one-time bootstrap token were not recorded here.
- No separate physical encrypted backup destination is attached. Do not authorize real mailbox ingestion, populate actual card/order data, or begin normal sensitive-data use until a separate encrypted backup and a restore review pass.
- No mailbox, Amazon order, held-card record, genuine return label/QR, household member, or live notification has been qualified. Coverage remains unknown; synthetic evidence is not represented as live automation.

## Live endpoint checks

The following checks were run from the production host with normal TLS certificate verification enabled; the hostname is intentionally withheld from this public record:

| Service | Private port | Result |
| --- | ---: | --- |
| Family OS login route | 443 | HTTP 200 |
| Existing peer service A | 8443 | HTTP 200 |
| Existing peer service B | 8711 | HTTP 200 |
| Unauthenticated Family OS household API | 443 | HTTP 401 |

Port 8765 was not modified. A direct probe is not evidence that its service is currently healthy; its existing Serve configuration was preserved as requested.

## Release meaning

This establishes a functioning private HTTPS deployment and migration endpoints, not household-only ACL qualification, actual source coverage, real owner-session qualification, device notification delivery, recovery, or permission for normal sensitive-data use. R0 remains `OWNER_SETUP_REQUIRED`; `controlledUseAllowed` remains `false`.
