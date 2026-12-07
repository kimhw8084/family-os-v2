# Batch review of pinned benefit hints — 2026-12-06

## Candidate behavior

The isolated W1 candidate reuses public benefit descriptions already attached to an exact card-product match. From the Benefits workspace, the owner can prepare one deterministic, private, unknown-terms draft for every outline on a held card. The action is repeat-safe: existing drafts for that owner card/product/benefit ID are not duplicated. An outline can then be reviewed in the existing benefit workflow with its title/card and public description prefilled; if a narrow parser finds exactly one explicit recurring statement-credit amount/cadence pair, those controls are presented as public review hints as well. The compact source summary remains visible, the full original description is one tap away, and narrow mobile layouts present the form as a single column with focus scrolling clear of the bottom navigation.

Draft creation itself records no cap or cadence as an account fact. Public cap/cadence suggestions stay labeled as hints, do not change balances, and do not establish exact terms, timezone, effective dates, issuer applicability, enrollment, eligibility, evidence, or source coverage. A draft stays out of balances and matching until exact terms are checked against private clean evidence and the owner confirms them. The update is owner-scoped, version-checked, keeps its original card/product identity, and cannot replace its catalog provenance.

## Measured synthetic preparation

- Amex Blue Cash Everyday fixture: **9/9** public descriptions became deterministic unknown-terms drafts from one preparation action; **0** unsupported descriptions.
- Draft review: **9** benefit names and card selections were prepared without typing. **Eight repeated draft-start interactions were removed** in this one scenario. Each benefit still needs its own source/evidence/terms review; this is not an eight-click reduction in the full verification process or a time-saved estimate.
- A separate exact Amex Green outline review prefilled title, card, USD 209.00 cap, and calendar-annual cadence from a single unambiguous public statement-credit sentence. The UI keeps the private evidence field blank and the balance explicitly unknown. The owner must verify current account terms and attach clean private evidence; ambiguous public descriptions produce no amount/cadence hint.
- The exact-citation filtering guard rejects one of the fixture's two cited URLs. The retained URL remains unchanged, the total and omitted count are stored, and the partial citation disclosure is visible.
- Browser test then confirmed one synthetic exact $120.00 annual allowance only against a clean private synthetic attachment. The test verified integer-cent balance result, unknown applicability, persisted version change, no extra usage candidates, and idempotent batch replay. This does not create real account terms.
- The separate exact-outline review verifies four prefilled controls (name, exact held-card link, USD 209.00 public hint, annual cadence), a blank private-evidence field, a visible unknown balance, a one-tap original-description disclosure, and that the focused phone field clears the fixed navigation. Issuer review and draft review pass 8/8 and 4/4 Chromium/WebKit desktop/mobile runs, respectively; screenshots were inspected at both viewport classes. These are fixture checks, not live terms or household coverage.
- Anonymous API call returned **401**, wrong-origin write returned **403**, unknown/foreign account returned **404**, and repeat batch returned **200** with all nine previously prepared.

The one-card Amex fixture does not establish source completeness, real benefit accuracy, real account applicability, household coverage, owner time, or any live automation result.

## Catalog URL privacy regression follow-up

Auditing all 428 pinned products found **21 official product URLs** and **74 citation URLs across 58 products** that would be rejected by the unchanged wallet persistence long-numeric-identifier rule. The safe catalog projection now withholds only those URLs before card/draft persistence, keeps the raw OpenCard DB snapshot intact, retains all other safe citation URLs and reports total/omitted counts. The source's product states also remain exact: `active`, `discontinued`, `invite_only`, and `unknown`.

An active affected AARP/Barclays product was searched, reviewed, and saved as an encrypted private held-card fixture. The official URL and numeric citation were omitted, the safe AARP citation remained available, and the previous HTTP 422 save failure was resolved. This path passed with zero Axe violations in Chromium/WebKit desktop/mobile profiles.

## Qualification evidence

- Unit tests: `tests/wallet/catalog-benefit-drafts.test.mjs`; full pinned-catalog URL-guard regression in `tests/wallet/card-catalog.test.mjs`.
- Browser tests: `tests/e2e/wallet-benefit-catalog-drafts.spec.mjs` passes **4/4** Chromium/WebKit desktop/mobile; the full `tests/e2e/wallet-card-catalog.spec.ts` passes **16/16** (four scenarios × four profiles).
- Logs: `evidence/logs/w1-benefit-catalog-unit-2026-12-06.log`, `evidence/logs/w1-benefit-catalog-draft-e2e-four-profile-2026-12-06.log`, `evidence/logs/w1-catalog-url-filter-unit-2026-12-06.log`, and `evidence/logs/w1-catalog-url-filter-e2e-four-profile-2026-12-06.log`.
- Rendered review/save screenshots are `evidence/screens/wallet-benefit-catalog-{draft-review,review-saved}-{chromium-desktop,webkit-desktop,chromium-mobile,webkit-mobile}.png` and `evidence/screens/wallet-card-catalog-url-{review,omission}-{chromium-desktop,webkit-desktop,chromium-mobile,webkit-mobile}.png`.
- Final candidate verification: Node 26.13.0 full suite **489/489**, TypeScript check, optimized Next.js build, frozen bundle (638 wallet / 971 total IDs), and release-scope map (R1 794 / R2 142 / R3 35) passed. No requirement was waived.

This is isolated development work only. Production, OAuth secrets, Tailscale ACL/Serve/Funnel, the owner environment, and household records were not changed. R0 remains open.
