# R0 local readiness and owner dependencies — 2026-12-05

This is a private deployment check, not a release or live household qualification. The qualified production checkout is clean `main` at `3379362764da64a11fa92c14c26fb6bb4a525fe3`. The isolated development branch is `codex/a1-w1-automation-foundation` at base `0eee67a22334f4d6da2f2ec9ecf9f64ea196bcbe`; production is its ancestor. No production source, database, keys, routes, ACL, or OAuth credentials were changed from this development checkout.

## Verified from this Mac

- Private Tailscale Serve is configured on HTTPS 443 with the neutral `family-hub` hostname. The hostname contains no personal name. Funnel remains off.
- The existing services on 8443 and 8711 were reachable with valid TLS and HTTP 200 at the last production audit. The 8765 route was left untouched. No route was changed in this checkout.
- The app redirects unauthenticated requests to sign-in; an unauthenticated wallet API request returns 401. The app is reachable only through the private host route as tested from this Mac.
- Production LaunchAgent was loaded and running; the worker heartbeat reported healthy. At the check there were no sources/jobs and no successful provider job. The Mac must remain awake, signed in, and online for polling and notifications.
- ClamAV 1.5.5 was installed; signature database 28202 was dated 2026-12-05 UTC. No household artifact was scanned.
- Manifest, service worker, root standalone scope, icons, and owner-only VAPID configuration were served over valid HTTPS. Browser E2E used synthetic permission/subscription behavior; no physical device was subscribed and no push was delivered.
- Four browser/viewport profiles passed synthetic push settings E2E: Chromium and WebKit at desktop and phone-sized viewports. A separate local Web Push transport smoke attempt reached a secure context and active service worker but Chromium reported notification permission `denied`; no subscription or push was created or sent (`evidence/logs/synthetic-web-push-roundtrip-2026-12-05.log`). This test does not qualify Safari on iPhone, Android, Tailscale device access, TLS trust on a phone, or delivery to that device.
- The source-free production audit found no OAuth client credentials, connected mailbox, card/offer/order/transaction, return/refund observation, or retained household evidence. Source coverage is unknown.

## Not qualified

- **Network boundary:** current Tailscale grant is scoped to two household accounts, but allows all their devices and ports. No policy edit was made. There is no non-household tailnet identity for an in-tailnet denial test. The owner still needs to verify the actual iPhone on/off Tailscale; the Tailscale admin session must review and approve any minimal ACL diff before it is applied.
- **Recovery:** no owner-controlled, separate encrypted physical APFS destination is attached; no production backup schedule is loaded; no separate-location restore is qualified. Do not enter actual household financial or retailer data until the non-sensitive backup/restore passes. After staged real records, repeat the backup/restore with those records before routine use.
- **OAuth:** provider clients are absent. Google explicitly lists email-based package-delivery monitoring as an approved Gmail use. For one designated Amazon inbox, Google OAuth Personal mode is a likely no-cost sustainable option when the mailbox owner is the project creator; it has no seven-day Testing expiry but can only authorize that single account. The owner must create the Personal-mode client, confirm any Workspace restrictions, review the read-only consent screen, and authorize in Google's browser. If that arrangement does not fit, delegated Outlook `Mail.Read` is a candidate when Amazon mail is in Outlook. A non-exempt server-side restricted-scope path may require verification/security assessment; do not incur any cost. Client credentials belong only in the private owner environment.
- **Household use:** owner bootstrap/invitations and their actual scope/revocation checks remain pending. No actual card or source facts have been onboarded.
- **Device notifications:** physical PWA installation, permission grant, delivery, and in-app fallback use on the owner's iPhone remain pending.
- **Operational recovery:** a normal host restart/worker observation with authorized sources and records remains owner qualification; sleep/offline periods pause the service.

## Nine R0 gates (source of truth: `qualification/r0-status.json`)

| Gate | Current status | Exact remaining work |
| --- | --- | --- |
| Private deployment | `OWNER_QUALIFICATION` | Verify sign-in and private URL from household iPhone; verify failure off Tailscale/cellular; review household ACL and in-tailnet denial boundary. |
| Persistent runtime | `OWNER_QUALIFICATION` | Keep host available; observe app/worker after owner restart with a real authorized source. |
| Encrypted storage and recovery | `OWNER_SETUP_REQUIRED` | Attach already-encrypted separate volume, inspect without formatting, create and restore non-sensitive backup; repeat after real records are staged. |
| Household auth and sharing | `OWNER_SETUP_REQUIRED` | Bootstrap owner, invite intended family members, verify scoped visibility and revocation on actual accounts. |
| Wallet core | `OWNER_SETUP_REQUIRED` | Only after staged recovery, enter actual held cards and review evidence-backed issuer benefits/offers; no automatic issuer discovery feed. |
| Authorized email and Amazon coverage | `OWNER_SETUP_REQUIRED` | Establish eligible sustainable read-only OAuth and mailbox consent; reconcile real history and current polling against the selected Amazon account/date period. |
| Purchase/return/refund | `OWNER_SETUP_REQUIRED` | Review real item dates and available return evidence; verify genuine receipts/refunds and resulting wallet/bonus effects; no merchant actions through the app. |
| Physical PWA and notifications | `OWNER_SETUP_REQUIRED` | Install on actual iPhone/Android intended by owner, enable consent, and verify a delivered notification and fallback. |
| Security and release audit | `OWNER_QUALIFICATION` | Verify real private-device boundary and complete actual source/device/recovery checks; do not infer qualification from synthetic suites. |

R0 remains `OWNER_SETUP_REQUIRED`; `controlledUseAllowed` remains `false`. No R0 or R1–R3 requirement status was promoted by this check.
