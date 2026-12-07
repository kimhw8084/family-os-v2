# W1 issuer purchase-to-benefit matching — 2026-12-06

## Status and boundary

This is an isolated development candidate on `codex/a1-w1-automation-foundation`. The stable private production checkout/release was not changed. The E2E fixture and every measure below are synthetic. No household card, transaction, benefit, mailbox, source authorization, or private evidence was used.

## Workflow added

- Reuses the current owner-scoped, consent-checked issuer transaction history and existing encrypted benefit/use records.
- Detects repeated, posted, positive USD transaction descriptions only when at least two observations span at least two months. Exact descriptors are grouped by issuer account; repeats only produce a pattern hint.
- A benefit can link to a pattern only after the owner has saved exact source-backed terms and explicitly confirms that descriptor belongs to those terms. Purchase matching is separate from statement-credit matching.
- Current review suggestions require an active linked card, active authorized observations, an exact owner-linked descriptor, account-scoped owner-confirmed benefit terms, and the benefit's effective date range. Required-but-unconfirmed enrollment yields no match. Eligibility remains `unknown`.
- The review groups rows by benefit and descriptor. Source-supplied transaction amount/date/posting state and evidence reference are visible. The applied benefit amount is never inferred: the owner enters and confirms it. The API requires a positive amount no greater than the source purchase, rechecks source consent, exact match, cross-benefit ambiguity and deterministic event identity, and persists one encrypted owner-scoped use. Same-source retries are idempotent; revocation removes suggestions.
- Overlapping benefit matches are held as exceptions and are not attributed. Existing credit-reversal and bonus logic are unchanged.

## Synthetic measurement

The source fixture contains 109 authorized transaction observations: 101 unrelated filler rows, four repeated exact statement credits, and four repeated purchases at the same exact descriptor across four months.

| Measurement | Result | Interpretation |
| --- | ---: | --- |
| Purchase descriptors meeting repeated-pattern gate | 1 | One deliberately repeated synthetic descriptor |
| Exact candidates surfaced | 4/4 | Exact synthetic-string match against one explicitly linked rule; not real eligibility precision |
| Source facts populated for candidates | 8 categories | Descriptor, linked card/rule, transaction amount/currency, date, posting state, source reference/label, stable identity; eligibility is explicitly unknown |
| Applied benefit amount inferred | 0 | Owner enters one amount for each transaction they accept |
| Synthetic accepted-use interaction | 1 amount entry + 1 confirmation | Plus one-time benefit/descriptor linkage; no wall-clock time study |
| Above-purchase amount attempt | rejected | The fixture's $27.00 transaction rejected a $27.01 benefit use |
| Duplicate retry | Exact retry returns 200 duplicate; conflicting amount retry returns 409 | One saved event only; same-source fact changes are not silently treated as identical |
| Multi-benefit ambiguity | 3/3 remaining purchases held; 0 attributed | A deliberately added second rule produced exceptions, not guessed assignment |
| Revoked source after refresh | 0 candidates | Current consent is rechecked on read and write |

The four candidate matches are trivially exact because the fixture was constructed with one repeated matching descriptor. They do not estimate real issuer descriptor quality, benefit applicability, category-based rules, provider history completeness, automatic savings, or household coverage. The one-time merchant-rule link, each per-use amount, and each confirmation remain manual. Actual field and effort measures need owner-authorized live source observations after R0 recovery qualification.

## Qualification evidence

- Wallet unit suite: **128/128** passed.
- Focused issuer-benefit E2E: **4/4** Chromium/WebKit desktop/mobile runs passed. Each run covers credit review continuity, purchase pattern creation, amount-bound validation, owner-entered use, stable event identity, duplicate retry, competing-rule exceptions, current-consent revocation, and the actual rendered UI interaction.
- Typecheck, optimized production build, release scope (**971 requirement mappings**), frozen bundle (**638 wallet IDs**), and `git diff --check` passed.
- Rendered candidate-review screens were visually inspected after tightening repetitive rows into benefit/merchant groups:
  - [Chromium desktop]($OWNER_HOME/.codex/worktrees/r0-automation-release-audit/family-os/evidence/screens/wallet-benefit-purchase-review-chromium-desktop.png)
  - [WebKit desktop]($OWNER_HOME/.codex/worktrees/r0-automation-release-audit/family-os/evidence/screens/wallet-benefit-purchase-review-webkit-desktop.png)
  - [Chromium mobile]($OWNER_HOME/.codex/worktrees/r0-automation-release-audit/family-os/evidence/screens/wallet-benefit-purchase-review-chromium-mobile.png)
  - [WebKit mobile]($OWNER_HOME/.codex/worktrees/r0-automation-release-audit/family-os/evidence/screens/wallet-benefit-purchase-review-webkit-mobile.png)
- Logs: `evidence/logs/w1-benefit-purchase-match-{wallet-unit,e2e,typecheck,build,scope,bundle,diff-check}-2026-12-06.log`.

## Remaining limit

This only reduces repetitive entry after terms and an exact merchant descriptor have already been reviewed. It does not discover complete issuer terms, infer eligibility, derive the applied credit amount from a purchase, or qualify a household source. Production still has no authorized financial source or actual held-card population, and R0 remains open behind owner ACL/device/source and encrypted-destination recovery qualification.
