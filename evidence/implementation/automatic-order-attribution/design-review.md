# Rendered review: order attribution and item identity

## Findings from the actual browser capture

1. The order workspace and every imported review were both outlined, creating a nested-card composition on a screen whose content is already a queue.
2. Six order attribution facts repeated the entire extraction explanation after `Unknown`. This made the mobile disclosure noisy and pushed the item decision farther down the screen.
3. The attribution and item identifier summaries were otherwise easy to locate and open with a touch target meeting the 44px contract; the source-line grouping and unit identity stayed distinct.

## Changes and verification

- Converted the inner import surface to a divider-led row. The main purchase workspace remains the page's one enclosing panel.
- Reduced missing values to `Unknown`. The localized reason is retained in the persisted fact, a title and an accessible label, without changing the unknown/unverified state.
- Kept order/item details progressive, preserving explicit owner decisions, per-source line identity, exact-deadline provenance and the no-merchant-action boundary.
- Re-ran the purchase journey after the changes in Chromium desktop, WebKit desktop, Chromium mobile emulation, and WebKit mobile emulation: 4/4 passed, zero skips.
- Reopened the final desktop attribution and phone item-identifier viewport captures. Unknown values are compact; no horizontal overflow or clipped control is present in the captured states. These are synthetic fixtures, not household records.

## Remaining scope

This is a focused review of the order attribution and item identity interaction, not the product-wide design acceptance gate. It does not certify every route, keyboard path, physical device, private deployment, or family operation. Broader release qualification is still blocked.
