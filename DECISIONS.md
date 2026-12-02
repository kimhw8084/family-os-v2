# Family OS v2 decisions

Updated: 2026-12-01.

- Deliver through independently qualified R1, R2, and R3 releases while preserving all 971 original IDs, 638 wallet IDs, 45 screen contracts, and the original full-release verifier.
- Keep 177 R2/R3 IDs deferred from R1 but open in the final scope.
- Run browser workflows against a production build and isolated synthetic household databases. Do not count a mock or fixture as live integration coverage.
- Keep source coverage, merchant return windows, eligibility, and freshness unknown until exact provenance supports them. Keep manual/import fallbacks for missing authorized sources.
- Never store bank or retailer passwords, bypass authentication, incur paid service/API costs, submit external financial/merchant actions, or publish live household records, QR codes, labels, logs, or backups.
- Continue the Nova monochrome system. Empty source states prioritize one automatic source action and one quieter fallback, with concise explicit unknowns and item-level evidence requirements.
- The owner explicitly requested reviewed synthetic-safe code and evidence be pushed to the public GitHub `main`. Keep private/runtime data out of public commits and verify every push SHA against `refs/heads/main`.
- ADR-088 (2026-12-01): In CSS modules, target shared global utility classes with an explicit global selector or a literal class-token attribute; bare local `.button` selectors are rewritten and can silently restyle a global button. Protect primary-action contrast with a WCAG small-text assertion and capture the source-empty composition per browser/viewport profile.
- ADR-089 (2026-12-01): Keep keyboard focus rings on the shared Nova `--focus` token and capture them in their page context. A control-only crop can hide whether the ring contrasts with the surrounding surface, so the regression baseline includes the focused action region.

## ADR-090: Offer optional tailnet-only HTTPS for private phone access

- Status: implemented; synthetic command checks passed, live deployment not performed.
- Decision: provide an owner-invoked Tailscale Serve helper that proxies the production app from `127.0.0.1` to the host's matching HTTPS `.ts.net` name. Require a connected Tailscale CLI (1.52.0 or newer), a successful loopback login check, and no pre-existing Serve or Funnel routes. After configuration, verify that the requested `host:443` root handler alone proxies to the expected loopback port. Never configure Funnel. Keep the app's own authentication enabled and retain the existing private HTTPS path as the default deployment choice.
- Rationale: this gives an optional private phone-access path without binding the app to a LAN or public interface or adding a mandatory hosted service. Tailnet access depends on the owner-managed Tailscale control plane, and HTTPS hostnames can be disclosed through public Certificate Transparency records; the runbook calls out both facts.
- Evidence: `packages/platform/deploy/tailscale-serve.mjs`, `tools/serve-private-tailscale.mjs`, `scripts/serve-private-tailscale.sh`, and `tests/platform/tailscale-serve.test.mjs`. This does not establish private deployment, phone installation, TLS trust, notifications, backup recovery, or R1 qualification.
