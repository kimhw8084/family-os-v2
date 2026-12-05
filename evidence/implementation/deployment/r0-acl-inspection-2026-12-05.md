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

## Change decision and remaining verification

**Proposed ACL diff: none.** Replacing the existing all-device/all-port household grant with a host/port allowlist could break unrelated device connections or existing household services. The approved 443, 8443, and 8711 HTTPS routes remain tailnet-only; port 8765 was not touched; Funnel remains disabled. Keep the existing policy unless the owner explicitly asks for a narrower device/port scope and identifies all existing routes that must keep working.

The production Family OS login screen rejects unauthenticated requests, but the account-group policy alone does not prove off-tailnet denial. An intended iPhone request, a cellular request with Tailscale disabled, and a real unauthorized-device denial remain owner qualification. Do not mark the network gate complete from this admin review alone.
