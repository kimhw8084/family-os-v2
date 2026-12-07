# W1 issuer connection-status accuracy — 2026-12-06

## Defect and correction

The bonus endpoint treated the always-present Plaid service object as evidence that a source was connected. With no Plaid link in the database, it returned `no_authorized_observations`, causing the UI to say no bonuses were in a current source snapshot. That conflated a disconnected issuer with a connected issuer that had not supplied authorized transaction observations.

The endpoint now checks the persisted owner-private connector statuses first. No active connected connector returns `not_connected`; a connected source with no authorized observations returns `no_authorized_observations`; a source with records returns the existing scanned/truncated states. The Plaid status operation is owner-only: household members retain the generic `not_connected` status and cannot infer another member's issuer connection. Non-authorization lookup errors return `unknown`, never a false disconnected/empty claim. Provider history coverage remains `unknown` in every state.

The bonus empty state now distinguishes no connection, active connection with no authorized observations, and unknown status. It still offers the source settings route without implying issuer completeness or personalized bonus terms.

## Qualification

- Existing bonus API privacy flow now asserts the owner sees `not_connected` on an empty installation and a member receives no private offers or connection signal.
- New isolated rendered empty-state E2E verifies the disconnected explanation. A second route-injected screen regression verifies that `unknown` does not render disconnected copy.
- The source-status spec passes **8/8** browser runs (two cases × Chromium/WebKit desktop/mobile). The purchase/refund and bonus API regression matrix passes **24/24** browser runs (four cases × four projects for purchase/refund, one API privacy case × four, and one empty screen case × four). Captures: `evidence/screens/wallet-bonus-no-source-{chromium,webkit}-{desktop,mobile}.png`.
- The full synthetic Node suite passes **481/481** with zero skips; typecheck and optimized production build pass. No new dependency was added.

## Limits

No Plaid or issuer source is connected to production. The connected-empty state is computed from persisted synthetic-compatible owner-scoped connector records; this test does not establish real institution coverage or transaction completeness. Catalog offer discovery, exact account terms, eligibility, and live household effort remain unqualified. Production and R0 gate status are unchanged.
