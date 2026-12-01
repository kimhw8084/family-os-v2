# Family OS interface quality contracts

Use the supplied Nova monochrome tokens and compact, content-first composition as a starting point. Treat each route as a workflow with its own information order; share interaction behavior and accessibility rules without forcing every page into the same card layout.

## Authorized source setup

- Explain the permission scope, what metadata and content are read, initial/backfill coverage, cadence, unknown fields, source limits, and how local and provider access are revoked before the user connects an account.
- Keep provider authorization and downstream processing preferences as separate, visible decisions. Every extra background effect starts **off** and requires a distinct owner opt-in. Outlook order-review creation and lifecycle-evidence retention are independent consents; enabling one never enables the other.
- Start allowlists empty. Require the account holder to add a verified sender or source before enabling a scoped automatic path; never imply the allowlist narrows the provider's OAuth permission unless it actually does.
- Keep Connect disabled until required configuration and user choices are complete. Name each missing prerequisite beside the control. When not configured, prove that no external request occurs.
- Show `unknown` coverage until source inventory and period reconciliation prove otherwise. Do not call inbox events, a successful sync, or a parser preview complete account coverage.

## Responsive interaction and visual regression

- Preserve a single strong page title, clear task order, quiet separators, and direct inline status. Use cards only when they define a distinct task or information group.
- Present source facts at the narrowest scope the evidence establishes. An order-reference match does not imply an item match; keep dates on the order timeline until the source identifies a unique item. Show event-specific fields only for event types that can support them.
- State safety and source boundaries once at the relevant workflow level. Do not repeat the same no-action or unknown-coverage caveat in every row when one persistent section label makes the boundary clear.
- Keep mobile controls at least 44 CSS pixels high, avoid horizontal overflow, and ensure sticky headers/bottom navigation do not obscure the focused control or the task's next step.
- Wait for all above-the-fold and upstream async states before scrolling to a target or capturing a visual baseline. Assert focus, viewport bounds, and control state in addition to screenshots.
- Keep screenshot comparisons strict. If dev and production rendering differ only in font rasterization, maintain separate baselines by build mode; do not hide structural drift with a broad diff tolerance.
- Every new source or sensitive workflow needs rendered default, edited, disabled, stale/error, and permission-denied evidence at desktop and phone sizes. Include keyboard and touch interaction assertions.

## Read-only issuer activity

- Keep imported issuer observations in a clearly separate source section; they never become confirmed ledger entries by being fetched or displayed.
- Distinguish `checking`, `available`, `not configured`, and `status unavailable`. A failed request must not be rendered as disconnected or unconfigured; last-loaded details must be labeled as possibly stale.
- Keep the owner disclosure progressive and direct. Connection stays unavailable until configuration exists and the account holder confirms the free Trial status and no-upgrade condition. Explain the Item limit and that removal does not restore a slot before leaving Family OS.
- Preserve exact source amounts and explicit currency/precision uncertainty. Keep provider observations labeled unverified and coverage unknown until a separately qualified reconciliation proves otherwise.
- Provide a clear revocation control whose confirmation states that local polling stops immediately and provider removal/token erasure are queued; show pending removal as a distinct state.
- At phone widths, retain 44px touch rows and a scrollable consent flow. Test default unchecked controls, keyboard activation, unavailable status, unauthorized access, and the source-to-ledger boundary in Chromium and WebKit.

## Current implementation references

- `apps/web/components/microsoft-graph-connector.tsx`
- `tests/e2e/outlook-connector.spec.mjs`
- `evidence/implementation/microsoft-graph/qualification.md`
- `evidence/screens/outlook-connector-default-*` and `outlook-connector-edited-*`
- `apps/web/components/wallet-transactions.tsx`
- `tests/e2e/wallet-transactions.spec.mjs`
- `evidence/implementation/plaid-ui/README.md`
