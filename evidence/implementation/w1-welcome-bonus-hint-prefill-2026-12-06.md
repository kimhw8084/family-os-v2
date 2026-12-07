# Held-card welcome-bonus hint prefill — 2026-12-06

## Behavior

The isolated Wallet candidate now reuses signup-bonus hints already stored on an exact held-card catalog match. A safe prefill creates a review draft only; it does not create bonus terms or evidence. It requires the pinned `opencard-db@0.4.2` snapshot, an active matched card, a valid HTTPS issuer product URL, an explicitly recognized cash/points/miles unit, explicit USD minimum spend, positive supported amounts, and a source description. The draft title stays compact on mobile while the hint row preserves the full program unit and value.

Offer dates, source label/reference/check date, accepted-account terms, and the owner-confirmation checkbox remain empty. The snapshot date and issuer page are visible next to the hint. The owner must verify the current offer, exact dates, source, and account acceptance before saving. Unsupported or incomplete hints stay unprefilled. Eligibility and source completeness remain unknown.

## Measured scope

- Pinned catalog: **428** US products; **251** have a signup-bonus hint.
- Original exact-unit mapping: **154/251 (61%)**. The explicit reward-unit alias map now qualifies **187/251 (74.5%)** hints for prefill, an increase of **33**. The other **64** remain unprefilled because fields fail the supported-unit, explicit-USD, positive-value, complete-description, active-product, or HTTPS-source checks. Unknown currencies, free-night awards, Bilt Cash, and OneKeyCash remain unsupported rather than being forced into cash/points/miles.
- An eligible draft fills **6/12** offer-form controls: title, welcome type, reward kind, reward amount, minimum spend, and linked held card. Dates and source evidence/check date remain owner work; the confirmation control remains unchecked.
- Synthetic browser scenario: one hint is displayed, six controls are prepared, the five account-specific confirmation/evidence inputs remain blank, and a subsequent owner-reviewed save persists only after the source, exact dates, and confirmation are supplied. No household records or real issuer data were used.
- Live household discovery, catalog applicability, accuracy, exceptions, and owner effort remain **unknown**. This is not a live automation or time-saved claim.

## Reward-unit alias follow-up — 2026-12-06

The browser now displays the source reward unit rather than collapsing every supported product into a generic “points” or “miles” label. The hint row keeps full units such as Hilton Honors bonus points, Membership Rewards points, AAdvantage miles, Flying Blue miles, and statement credit; the draft title uses compact forms such as “Hilton Honors points offer” so mobile users see it without horizontal scrolling. Generic-unit titles retain their prior format. The pinned-snapshot regression computes the same **187/251** eligibility result from all 251 hints and asserts that unsupported categories remain excluded.

## Qualification and design review

- Follow-up helper and pinned-snapshot unit tests: **5/5** pass (`evidence/logs/w1-bonus-catalog-hints-unit-alias-2026-12-06.log`).
- Interactive save and alias-rendering flows: **8/8** Chromium/WebKit desktop/mobile executions pass (`evidence/logs/w1-bonus-catalog-hints-alias-four-profile-2026-12-06.log`). The save test checks prepared fields, blank dates/source evidence, unchecked owner assertion, and the persisted request after review; the alias test checks the exact displayed and prefilled program unit.
- Rendered viewport captures were inspected: `evidence/screens/wallet-bonus-catalog-hint-{chromium,webkit}-{desktop,mobile}.png` and `evidence/screens/wallet-bonus-catalog-unit-alias-{chromium,webkit}-{desktop,mobile}.png`. Review exposed a mobile title clipping issue and redundant explanatory copy; the title now uses the distinguishing reward, copy is shorter, and four viewport profiles are rerun for both save and alias flows.
- Full Node unit suite: **483/483** pass (`evidence/logs/a1-w1-unit-post-bonus-alias-2026-12-06.log`); follow-up helper tests are 5/5 within that suite.
- TypeScript check and optimized build pass (`evidence/logs/w1-bonus-alias-typecheck-2026-12-06.log`, `evidence/logs/w1-bonus-alias-build-2026-12-06.log`). Frozen bundle and release-scope checks retain all **638 wallet IDs / 971 requirement IDs**.
- `git diff --check` passes. The capture review found and corrected the overly long mobile title before final browser qualification.

This candidate is committed locally as `5d2d6b6` on the isolated `codex/a1-w1-automation-foundation` branch and is undeployed. Production and the nine R0 statuses are unchanged. The original 971 requirements and all 638 wallet requirement IDs remain preserved.
