# Read-only Tailscale ACL inspection — 2026-12-05

This records an owner-authorized, read-only inspection in Tailscale Admin. No policy, tag, device approval, Serve route, SSH rule, or Funnel setting was changed.

## Effective household grant

The `group:household` definition has two account entries and is the only grant source. The exact relevant grant is:

```json
{
  "src": ["group:household"],
  "dst": ["*"],
  "ip": ["*"]
}
```

The account identifiers are intentionally omitted. No other grant source was present. This is household-scoped by account, not by individual device or service port: every device signed in to either household account can reach tailnet devices and ports under this grant. A third, non-household tailnet identity is not present for a negative-member test.

## Optional least-privilege hardening — not required for the current service route

No policy or device change has been applied. The inspected policy proposed no change to keep the authorized household routes working; the rule below was recorded only as optional hardening, not as a deployment prerequisite. It would replace only the wildcard household grant with the Family Hub Tailscale IP and the ports whose Serve routes must remain available:

```diff
 "grants": [
   {
     "src": ["group:household"],
-    "dst": ["*"],
-    "ip": ["*"]
+    "dst": ["<family-hub-tailscale-ip>"],
+    "ip": ["tcp:443", "tcp:8443", "tcp:8711", "tcp:8765"]
   }
 ]
```

This would use the currently assigned Tailscale IP of `family-hub`; no tag, account membership, machine identity, or device reauthentication changes. The existing `tagOwners`, `ssh`, Serve configuration, HTTPS routes, and Funnel setting would remain unchanged. It is not needed to serve the current household app and replacement URLs, and it would block household access to unrelated tailnet services.

**Effect:** both household accounts can reach only TCP 443, 8443, 8711, and 8765 on `family-hub`. The existing Family OS and 8443/8711 services remain reachable, and the 8765 route is not altered. Household access to every other tailnet device and every other port would be denied. This may break unrelated household device-to-device connections. Preserve the current policy text for rollback.

Tailscale grants support Tailscale IP destinations and explicit TCP port allowlists. See [policy syntax](https://tailscale.com/docs/reference/syntax/policy-file) and [grants syntax](https://tailscale.com/docs/reference/syntax/grants).

The production Family OS login screen rejects unauthenticated requests, but the account-group policy alone does not prove off-tailnet denial. An intended iPhone request, a cellular request with Tailscale disabled, and a real unauthorized-device denial remain owner qualification. Do not apply the proposed narrowing unless the owner explicitly approves its impact, and do not mark the network gate complete from this admin review alone.

## Route reachability recheck — 2026-12-06

The 8443 and 8711 services both return HTTP 200 with verified TLS at the approved neutral hostname. Their replacement URLs are recorded in `r0-local-recheck-2026-12-06.md`. The old-host aliases remain in Serve configuration but the old hostname no longer resolves to an online tailnet peer; when pinned to the current Family Hub IP, TLS fails. The existing 8765 Serve route still uses only the old hostname, has no neutral-host route, and could not be reached with verified TLS. No route or port 8765 setting was changed.

Accordingly, no ACL change is required for the currently approved routes, and the optional diff above remains unapplied. If the owner later requests narrower tailnet access, review its effect on unrelated services first: it would deny both household accounts access to all other tailnet destinations and ports, and it cannot restore the stale old-host 8765 URL. The service must not be described as preserved/verified at 8765. No new ACL diff is proposed here.
