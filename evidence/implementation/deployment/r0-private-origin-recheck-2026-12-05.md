# Private production URL recheck — 2026-12-05

Read-only verification from the owner Mac on the connected tailnet. No deployment, route, ACL, credential, key, or data was changed.

- `https://family-hub.tailnet.invalid/login`: HTTP 200 with normal TLS verification (`ssl_verify_result=0`).
- Unauthenticated `/wallet`: HTTP 307 to sign-in; `/api/v1/wallet/records?limit=1`: HTTP 401. `/manifest.webmanifest` and `/sw.js` both returned HTTP 200 over normal TLS.
- `/api/v1/wallet/records?recordType=card_account` without a session: HTTP 401 with normal TLS verification (`ssl_verify_result=0`). Application authentication is mandatory for wallet data.
- Tailscale Serve reports the Family OS HTTPS origin on port 443 as **tailnet only**, proxying to loopback port 3000. The existing 8443 and 8711 routes remain tailnet-only and point to their existing local services; 8765 remains on its existing host/port. All displayed routes are tailnet-only; Funnel was not enabled.
- `com.familyos.private` is loaded in `launchctl`.
- The production checkout remains clean `main` at `3379362764da64a11fa92c14c26fb6bb4a525fe3`.

This verifies the route and authentication boundary from a tailnet-connected Mac. It does not prove denial from an off-tailnet network, denial to a non-household tailnet identity, access from the physical iPhone, or successful iPhone installation/notification. Those still require owner device verification. The configured household ACL remains account-group scoped but grants those accounts all tailnet devices and ports; no policy edit was applied because a safe narrower allowlist has not been reviewed against all existing household device/service use.
