# Item-level deadline review automation

## Behavior

When an imported order is confirmed, each item with unknown, unverified, or disputed return timing automatically gets an owner-visible action linked to that exact item. The source fact remains distinct from a confirmed deadline: no countdown, platform deadline, generic return window, or drop-off assumption is created. Replaying confirmation is idempotent. Choosing `keep` closes the action with a versioned transition; choosing return/exchange creates a new review obligation if timing is still unresolved.

## Product interaction

The action inbox uses a divider-led task row. `Review item` opens the exact private item; acknowledgement is secondary; less common transitions remain in a keyboard-operable disclosure. On phone, actions stack with 44px targets. The action page copy explains that this is an owner-visible task and does not contact a merchant or bank. Desktop and mobile screenshots were opened and visually inspected after the browser journey.

When the owner must supply an exact date that the authorized source did not contain, the form now links the imported order's private evidence automatically. It no longer exposes an editable artifact UUID; only the missing date and its location in the source are owner-assisted. That fact remains explicitly unverified.

## Evidence

- `repository-final.log`: 19/19 purchase repository tests pass, including PR038 and PR057.
- `unit-full-final.log`: 320/320 root unit/integration tests pass; 0 skipped.
- `purchase-decision-four-surfaces-final.log`: 4/4 focused browser journeys pass (Chromium/WebKit desktop and mobile). Exercises order confirmation, deadline task creation, keep suppression, exact-item review navigation, private note and owner-asserted deadline behavior.
- `purchase-decision-auto-source-four-surfaces.log`: final rerun after removing the manual evidence-ID field; verifies the saved observation still references the exact order artifact and captures real viewport screens.
- `action-calendar-four-surfaces-final.log`: action/calendar page and route contracts pass on all four browser profiles (8/8).
- `full-e2e-two-workers.log`: the current 105-test suite passes on all four profiles (420/420) at two workers.
- `full-e2e-final.log`: retained six-worker diagnostic; 400/420 passed, 15 failed and 5 did not run amid browser timeouts/auth instability and SQLite contention.
- `exact-release-audit-final.log`: full project verifier still exits blocked: 971 IDs, 0 engineering passes, 197 implemented-but-unverified, 774 not started, 981 gate failures, no release commit.
- `evidence/screens/purchase-deadline-review-*.png` and `purchase-deadline-review-target-*.png`: real rendered viewport captures from the synthetic browser journeys.

## Qualification boundary

These are synthetic local engineering checks, not a live retailer connection or family-use qualification. Gmail is not configured for this household, source completeness is unknown, exact merchant terms and return methods are not automatically available, and no external merchant/bank action is sent. An unresolved source date remains owner review work.
