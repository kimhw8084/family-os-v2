# Held-card welcome-bonus hint prefill — 2026-12-06

## Behavior

The isolated Wallet candidate now reuses signup-bonus hints already stored on an exact held-card catalog match. A safe prefill creates a review draft only; it does not create bonus terms or evidence. It requires the pinned `opencard-db@0.4.2` snapshot, an active matched card, a valid HTTPS issuer product URL, an explicitly recognized cash/points/miles unit, explicit USD minimum spend, positive supported amounts, and a source description. The draft title stays compact on mobile while the hint row preserves the full program unit and value.

Offer dates, accepted-account terms, and the owner-confirmation checkbox remain empty. Public provenance is prefilled only from the pinned snapshot and exact hint date; a query/fragment URL is displayed but not used as a saved citation. The owner must verify the current offer, exact dates, source, and account acceptance before saving. Unsupported or incomplete hints stay unprefilled. Eligibility and source completeness remain unknown.

## Measured scope

- Pinned catalog: **428** US products; **251** have a signup-bonus hint.
- Original exact-unit mapping: **154/251 (61%)**. The explicit reward-unit alias map now qualifies **187/251 (74.5%)** hints for prefill, an increase of **33**. The other **64** remain unprefilled because fields fail the supported-unit, explicit-USD, positive-value, complete-description, active-product, or HTTPS-source checks. Unknown currencies, free-night awards, Bilt Cash, and OneKeyCash remain unsupported rather than being forced into cash/points/miles.
- All **187** eligible drafts prefill the public-source label and exact hint-specific source date. **182/187** also prefill a clean HTTPS citation with no query or fragment; the other five retain the issuer link for review but leave the citation field blank.
- On the 182 clean-citation drafts, **9/12** controls are prefilled: title, welcome type, reward kind, reward amount, minimum spend, linked held card, source label, citation URL, and hint-specific source date. On the five drafts without a clean citation, **8/12** are prefilled. Offer dates remain blank and owner confirmation remains unchecked.
- Synthetic browser scenario: the form prepares public facts and citation provenance while leaving exact account dates and acceptance for the owner. No household records or real issuer data were used.
- Live household discovery, catalog applicability, accuracy, exceptions, and owner effort remain **unknown**. This is not a live automation or time-saved claim.

## Reward-unit alias follow-up — 2026-12-06

The browser now displays the source reward unit rather than collapsing every supported product into a generic “points” or “miles” label. The hint row keeps full units such as Hilton Honors bonus points, Membership Rewards points, AAdvantage miles, Flying Blue miles, and statement credit; the draft title uses compact forms such as “Hilton Honors points offer” so mobile users see it without horizontal scrolling. Generic-unit titles retain their prior format. The pinned-snapshot regression computes the same **187/251** eligibility result from all 251 hints and asserts that unsupported categories remain excluded.

## Qualification and design review

- Follow-up helper and pinned-snapshot tests: **7/7** pass (`evidence/logs/w1-bonus-citation-prefill-unit-2026-12-06.log`), including exact counts for the 182 clean citations and five withheld citations.
- Interactive save and alias-rendering flows: **8/8** Chromium/WebKit desktop/mobile executions pass (`evidence/logs/w1-bonus-citation-prefill-e2e-2026-12-06.log`). The flow checks public fields, blank offer dates, unchecked owner assertion, and the persisted request after owner review.
- Rendered viewport captures were inspected: `evidence/screens/wallet-bonus-catalog-citation-prefill-{chromium,webkit}-{desktop,mobile}.png`. The mobile review exposed a clipped provenance label; it was shortened to `OpenCard DB opencard-db@0.4.2` and the four profiles were recaptured.
- Strict typecheck passes (`evidence/logs/w1-bonus-citation-prefill-typecheck-2026-12-06.log`). Frozen bundle and release-scope checks retain all **638 wallet IDs / 971 requirement IDs**.
- Full Node unit suite passes **513/513** and the optimized web build succeeds (`evidence/logs/w1-bonus-citation-prefill-full-unit-2026-12-06.log`, `evidence/logs/w1-bonus-citation-prefill-build-2026-12-06.log`).
- `git diff --check` passes. The capture review found and corrected the overly long mobile title before final browser qualification.

This follow-up is part of the isolated `codex/a1-w1-automation-foundation` candidate and is undeployed. Production and the nine R0 statuses are unchanged. The original 971 requirements and all 638 wallet requirement IDs remain preserved.
