# Independent R0 deployment review — e0e895c

- **Reviewed commit:** `e0e895c060d79709d6040cd17f3c7423c8467082` on public `main`.
- **Review mode:** read-only independent code review; no files changed and no tests run by reviewer.
- **Prior finding resolved:** a nonempty `Foreground` map in Tailscale Serve/Funnel status had been mistaken for a public Funnel route. The helper now traverses each foreground ServeConfig and inspects its explicit `AllowFunnel` map, while ignoring tailnet-only Web/TCP/Services listeners and failing closed on unknown nested fields.
- **Collision safety:** foreground listeners are included in the port check, so an existing 443 listener fails before any configuration command. Tests cover tailnet-only foreground state, explicit foreground Funnel allowance, and foreground 443 collision. The helper issues `tailscale serve --bg`, never a reset or Funnel command; post-configuration verification compares all pre-existing Serve state after removing only the new 443 entry.
- **Reviewer result:** no remaining concrete R0 blocker in this diff; no route overwrite or Funnel-enablement path identified.
- **Independent-source basis:** Tailscale's official `ServeConfig` schema documents `Foreground` as a map of session IDs to ephemeral `ServeConfig` values and `AllowFunnel` as the public Funnel allowlist: [Tailscale ServeConfig source](https://github.com/tailscale/tailscale/blob/main/ipn/serve.go).
- The reviewer did not independently execute the regression suite. Current-main test/build/audit results are in the adjacent `r0-current-main-*-e0e895c-2026-12-03.log` files.
