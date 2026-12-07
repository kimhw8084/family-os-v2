# W1 issuer benefit-credit matching — isolated candidate

Date: 2026-12-05

Branch: `codex/a1-w1-automation-foundation`

Production: unchanged, clean `main` at `3379362764da64a11fa92c14c26fb6bb4a525fe3`

## What operates automatically

The candidate scans currently authorized private issuer observations from all locally persisted pages, up to a visible 25,000-observation ceiling. It groups only posted, negative, two-decimal USD observations from credit accounts by an opaque source-account hash and the exact normalized transaction descriptor. At least two observations in distinct calendar months produce a **repeated description** suggestion; no cadence or benefit is inferred.

For benefit usage review, the owner must first create a private benefit record from evidence and confirm its exact terms, source artifact, active linked card and exact statement-credit descriptor. Then the app can surface matching source observations with their amount, currency, date, posting state, descriptor and provenance prefilled. The owner must confirm each credit separately. The UI does not choose purchase transactions for benefits, confirm eligibility, create benefit terms from the public catalog, or post an external action.

The API rechecks current consent and connector/account authorization, active card linkage, owner-confirmed benefit terms, exact descriptor, amount, currency, date, posting state and evidence reference before creating a usage record. The record ID is deterministic from the benefit and issuer observation. Replays are idempotent. Revoked source observations stop appearing in candidates after refresh; historical source data remains owner-private.

## Synthetic measurement

| Measure | Observed result | Meaning |
| --- | ---: | --- |
| Source observations | 4 synthetic posted USD credits | One exact descriptor, one opaque account, four distinct months |
| Repeated-description patterns | 1 | Suggestion only; the four rows do not establish cadence |
| Candidate issuer-credit observations | 4 | Each carries prefilled amount, date, posting state, exact descriptor and source provenance |
| Owner-confirmed use records | 1 of 4 | One $7.00 source credit was confirmed; three stayed unreviewed |
| Benefit balance oracle | $3.00 remaining | Synthetic $10.00 cap minus one $7.00 confirmed use, computed in integer cents |
| Owner actions for one matched credit | 2 | Check that the exact issuer credit belongs to the benefit; confirm its use |
| Duplicate retry | Reused existing record | HTTP 200 duplicate response and same deterministic record identity |
| Tampered source amount | Rejected | $7.01 in place of $7.00 returned HTTP 422 |
| Consent revocation | 0 visible candidates after refresh | API and rendered UI removed candidates; existing history remained private |
| Live source coverage | Unknown | No household issuer source was connected; this is not a live accuracy score |

The synthetic benefit was supplied with owner-confirmed terms and a clean synthetic artifact. This test does **not** measure time or effort to gather or enter benefit terms. In the product, benefit terms remain a manual evidence-backed setup task; the catalog descriptions do not contain a complete structured benefit contract. Field coverage and matching accuracy on actual household records are unmeasured.

## Qualification evidence

- Unit suites cover repeated-description detection, exact card/benefit linkage, source authorization and revocation, exact amount/date/currency/descriptor checks, unknown cadence, party-scope rejection, duplicate identity and benefit-use validation.
- Wallet persistence allows only an exact 64-character lowercase hex issuer-account hash and exact `familyos://issuer-observation/<UUID>` references. Other long numeric values and nonconforming issuer references remain rejected.
- Interactive Playwright scenario passed **4/4 profiles**: Chromium desktop, WebKit desktop, Chromium mobile and WebKit mobile. It exercises creation, review, explicit confirmation, persisted use, independent remaining-balance oracle, idempotent retry, tamper rejection, source revocation and refresh behavior.
- TypeScript `--noEmit` check passed.
- Rendered viewport screenshots: `evidence/screens/wallet-benefit-issuer-review-chromium-desktop.png`, `wallet-benefit-issuer-review-webkit-desktop.png`, `wallet-benefit-issuer-review-chromium-mobile.png`, and `wallet-benefit-issuer-review-webkit-mobile.png`.
- Test logs: `evidence/logs/a1-w1-benefit-credit-matching-unit-final-2026-12-05.log`, `evidence/logs/a1-w1-benefit-credit-matching-four-profile-final-2026-12-05.log`, and `evidence/logs/a1-w1-benefit-credit-matching-typecheck-2026-12-05.log`.

## Limits and release boundary

The issuer scan stops at 25,000 locally persisted observations and reports when older local pages remain unchecked. Even a full local scan cannot prove that the provider supplied complete issuer or statement history; coverage remains unknown. The candidate only identifies exact statement credits already linked to a manually recorded benefit contract. Purchase-to-benefit applicability, public-catalog-to-structured-term extraction, cadence inference, cardholder eligibility and complete source coverage are not implemented. No actual mailbox, issuer account, card, benefit, source observation, device or backup was used.

This candidate is not deployed to the private production URL and does not qualify any R0 gate. Production stays isolated until changes pass scoped review. The physical encrypted backup/restore, live household source authorization and reconciliation, owner device installation/notification, and real-record recovery requirements remain open. The original 971 requirements and 638 wallet requirements remain preserved and deferred per R0 scope.
