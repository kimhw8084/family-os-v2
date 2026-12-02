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
