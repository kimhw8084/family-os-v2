# Benefit catalog review prefill — 2026-12-06

## Scope and behavior

This isolated development-candidate refinement reuses the held-card catalog snapshot already stored with a card. The Benefits workspace exposes the product's public benefit descriptions with source class, snapshot date and official product-page link. “Add name to terms form” opens the existing owner review form and preselects the held-card record and outline title. A narrow parser also pre-fills an explicitly stated single recurring statement-credit cap and cadence as **public review hints** when the description supports exactly one unambiguous amount/cadence pair. The cited outline stays visible beside those inputs.

The suggested amount/cadence are not account terms: the user must check exact issuer terms and attach private clean-scanned evidence before a balance or transaction match can be confirmed. Eligibility, enrollment, effective dates, and private source evidence are never inferred. Ambiguous or multi-amount descriptions prefill no terms. The flow does not turn a public catalog description into a confirmed Wallet benefit. It removes retyping of up to four supported controls (benefit name, held card, amount and cadence) in the tested outline; household time saved remains unmeasured. The review keeps a concise provenance and source-coverage summary in view, with the original public description one tap away. On phone widths the edit form becomes a single column; focusing a field scrolls it clear of the fixed navigation.

## Measured evidence

- Pinned OpenCard DB snapshot: 428 US products; benefit descriptions exist for 247 products. This is a community snapshot, not issuer coverage or account applicability.
- Synthetic E2E fixture: one attached catalog outline was available on the Benefits screen; title, linked card, a narrowly parsed USD 209.00 annual cap and `calendar_annual` cadence prefilled as hints; private evidence, dates, enrollment and exact issuer terms remained unset. The UI labels the cap/cadence as coming from the public snapshot and states that the balance remains unknown.
- Existing discovery fixture: 1 exact proposal among 3 active synthetic credit accounts; 2 remained exceptions. This sample does not estimate real-world matching accuracy.
- Existing issuer-credit fixture: 4/4 exact-description credits were proposed after a synthetic confirmed benefit contract. The review used to take two owner actions (check + confirm); it now takes one explicit `Confirm USD 7.00 credit` action. The independent $3.00 remaining-balance oracle still passes. Eligibility stays unknown, and the server rechecks the exact current source observation before saving.
- Existing bonus fixture: 1 accepted candidate among 10 observations under exact card and date-window rules; three owner interactions remain for review and eligibility choice.
- Existing Amazon fixture: 2/4 synthetic orders met strict automatic observation persistence; the 2 eligible orders remove two order-confirmation clicks but still require four item decisions. This does not establish mailbox coverage.
- Household source coverage remains unknown. The deployed home still has 0 connected mailboxes or issuer sources, 0 imported household cards/benefits/orders/refunds, and no measured household owner effort.

## Qualification

- Focused catalog and benefit matching unit tests: 8 passed, 0 failed, 0 skipped (`evidence/logs/w1-catalog-benefit-focused-unit-2026-12-06.log`).
- Interactive catalog-to-benefit and issuer-credit flow: the initial final-audit run found a stale “name only” assertion and shared-fixture collisions across two issuer records. Assertions now check the actual sourced cap/cadence hint and explicit unknown/evidence state; each test gets a distinct descriptor and benefit label. After the layout refinement, final review passes **8/8** Chromium/WebKit desktop/mobile issuer scenarios (`evidence/logs/a1-w1-wallet-benefit-layout-final-2026-12-06.log`) and the unknown-draft/catalog review passes **4/4** profiles (`evidence/logs/a1-w1-wallet-benefit-drafts-final-2026-12-06.log`). The issuer-credit confirmation remains one owner action per exact row; Axe reported 0 violations in the original issuer-review run (`evidence/logs/w1-benefit-one-click-e2e-2026-12-06.log`).
- Card catalog owner flow: Chromium/WebKit desktop/mobile 4/4 passed (`evidence/logs/w1-catalog-provenance-e2e-2026-12-06.log`).
- TypeScript check, optimized Next build, frozen specification/bundle integrity and `git diff --check` passed (`evidence/logs/w1-catalog-benefit-typecheck-2026-12-06.log`, `evidence/logs/w1-catalog-benefit-build-2026-12-06.log`, `evidence/logs/w1-catalog-benefit-bundle-check-2026-12-06.log`).
- Rendered review flow: `evidence/screens/wallet-benefit-catalog-prefill-{chromium,webkit}-{desktop,mobile}.png` and `wallet-benefit-catalog-suggestion-{chromium,webkit}-{desktop,mobile}.png`. Both screenshot sets were visually inspected; hashes are recorded in `evidence/implementation/w1-catalog-benefit-prefill-screenshots.sha256` and `w1-benefit-term-suggestion-screenshots.sha256`.

The change is uncommitted and isolated in the development worktree. It was not pushed to `main`, deployed, or used with household data. It does not change R0 gate status or mark any of the 971 requirements complete.
