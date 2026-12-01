# Return workspace interaction pattern

Use the item facts and source-first disclosure pattern when a workflow contains a useful automated observation plus a less common owner-entered fallback.

1. Lead with the item decision and the facts that resolve the immediate question: delivery, item deadline, and merchant eligibility.
2. Keep unknown values visible with a short human-readable reason. Do not turn unknown into a date, warning badge, or implied negative result.
3. Put an exact-order source candidate above manual controls. Label its confidence and match scope next to the date. A candidate may prefill a field, but it cannot change canonical state.
4. Collapse retailer-entered options until the owner opens them. Selecting a source candidate can open the detail form while keeping the source and uncertainty in view.
5. Require private evidence and an explicit owner review before saving dates. Keep merchant and carrier actions outside the application unless a separately qualified, explicitly authorized integration exists.
6. On phones, show the three decision facts as a two-column ledger and keep each source candidate and disclosure at least 44 CSS pixels high. On desktop, retain the same hierarchy in a single reading column instead of turning each fact into a card.

The Returns route applies this pattern in `apps/web/components/purchase-returns.tsx` and `apps/web/components/purchase-returns.module.css`. Its synthetic browser contract is `tests/e2e/purchase-returns.spec.mjs#PR029 / PR071`; the run captures the closed state, candidate-to-review state, package journey, and stale-form conflict on Chromium and WebKit desktop and mobile emulation.
