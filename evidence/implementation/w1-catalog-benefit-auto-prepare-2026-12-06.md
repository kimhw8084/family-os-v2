# Automatic public benefit review drafts — 2026-12-06

## Behavior

When an owner saves a card selected from the pinned public product catalog, Family OS now calls the existing idempotent catalog-draft path in the same save flow. It creates one private review record per supported public benefit outline. If draft preparation fails after the card is saved, the screen says so and directs the owner to retry from Benefits; the card itself is not reported as failed.

Every generated draft retains its catalog snapshot and source references, while its account terms and applicability remain `unknown`. `ownerConfirmedTerms` stays false. Unknown drafts cannot produce transaction-to-benefit candidates or a benefit balance. The owner still verifies actual card terms, enrollment, applicability, and any personalized offer from issuer evidence.

## Synthetic measurement

- Saving a synthetic Chase Sapphire Preferred card creates **4** private benefit review drafts from one catalog selection/save flow.
- **0** drafts are owner-confirmed or treated as applicable. This fixture creates **0** benefit usage records and makes no transaction match.
- The flow removes the separate “Prepare missing reviews” action for each catalog-matched card. Elapsed time saved is not measured.
- Card catalog and issuer-discovery browser suite: **16/16** passes across Chromium and WebKit desktop/mobile. Strict TypeScript check passes.

## Limits

This is a synthetic UI/API qualification, not a real household card or issuer-data result. The pinned 0.4.2 catalog is a non-complete community snapshot. Product identification, current personalized terms, account applicability, issuer enrollment, live transaction coverage, matching accuracy on household data, and owner time saved remain unmeasured. The change is isolated to `codex/a1-w1-automation-foundation`; production and R0 records were not changed.
