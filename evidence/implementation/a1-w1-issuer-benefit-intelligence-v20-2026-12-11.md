# A1/W1 issuer benefit intelligence v20

Status: isolated development candidate only. Stable production and all nine R0 gates are unchanged. No real household records, issuer accounts, mailbox, or financial actions were used.

## What changed

- Added the exact U.S. Bank FlexPerks Travel Rewards FAQ and Program Rules pages to that product's allowlisted issuer sources. The same issuer's Altitude Reserve route is explicitly rejected for FlexPerks.
- Mapped the official “Airline Allowance” heading to the catalog's `award-ticket-incidental-reimbursement` benefit only for FlexPerks. The source states an up-to-$25 statement credit per round-trip airline award ticket, with card/channel restrictions. The parser retains the per-ticket scope, does not classify redemption points as awarded points, and does not infer annual cadence.
- Both captured pages lacked an explicit issuer edition/effective date. Their $25 schedule remains a source-bound candidate with resolved value unknown. The capture time does not make it current or establish a household account's eligibility.
- Advanced the parser version to `issuer-benefit-intelligence@20` so stored same-content source snapshots are re-evaluated under the new product alias and scope rules.
- The existing identifier guard continues to block long account-like numbers. It permits the two exact catalog-pinned public Barclays AARP product URLs only when product ID, catalog version, and approved public-URL fields match. A changed URL, cross-product assignment, or unlisted URL remains rejected. This fixes the card-save 422 reproduced by the browser test; it does not weaken payment-card or PAN checks.

## Source and persistence evidence

`tools/qualification/issuer-benefit-representative-sources.mjs` ran at `2026-12-12T03:50:57.011Z` UTC against 16 synthetic held-card records and publicly accessible issuer pages. Each product used a separate encrypted SQLCipher SQLite file, which was closed and reopened before wallet-record readback; temporary stores and keys were removed after each run.

- Benefit drafts persisted: **82/82**.
- Catalog descriptions with at least one public passage match: **42/82**. This is coverage only; there is no independent human adjudication of parser precision or recall.
- Parser-generated structured term candidates: **248 values**. The original count was incorrectly labeled as populated slots; the corrected v22 runner counts candidate-bearing slots directly.
- Stale field states: **54**.
- Personalized applicability: **82/82 unknown**.
- Public source acquisitions: **32 succeeded; 2 failed**, both Chase requests.
- FlexPerks: **2/2 source pages acquired, 1/2 catalog benefits matched, 2/2 drafts persisted, 2/2 applicability values unknown**.
- FlexPerks FAQ SHA-256: `a20770aa7326bbbbfd9873a5895c44acbf5b4e47658fb207c7f497e6fbc49425`.
- FlexPerks Program Rules SHA-256: `f4db54b79c66960a958da20d309d77a785e9a0cad5d26d63b1f9bc98c575753d`.
- Source pages: [U.S. Bank FlexPerks FAQ](https://rewards.usbank.com/benefits/card/FlexPerksTravelBenefits/faqs) and [U.S. Bank FlexPerks Program Rules](https://rewards.usbank.com/benefits/card/FlexPerksTravelBenefits/program-rules). The public FAQ states the $25 allowance per qualifying round-trip award ticket and the 90-day request window; current account applicability and source edition remain unverified.

Only 16 of the 247 benefit-bearing catalog products were included in this representative sample. Eleven products still have no product-specific allowlisted source candidate. Zero owner interactions in this run means only that cards were synthetically pre-created; it excludes card discovery, OAuth, authorization, personalized term review, and any household effort. Eighty-two personalized decisions remain unknown; elapsed savings were not measured.

## Verification

- Full Node 26.13 suite: **586/586 pass; 0 skipped** — `evidence/logs/a1-w1-full-unit-benefit-automation-v20-final-2026-12-11.log`.
- Focused issuer/persistence suite: **57/57 pass; 0 skipped** — `evidence/logs/a1-w1-issuer-benefit-and-persistence-focused-v20-final-2026-12-11.log`.
- TypeScript, optimized Next build, `git diff --check`, frozen bundle, and release-scope integrity passed — `evidence/logs/a1-w1-benefit-automation-{typecheck,build,diffcheck,bundle,scope}-v20-final-2026-12-11.log`.
- Frozen integrity remains **638 wallet requirements / 971 total IDs**; release scope remains R1=794, R2=142, R3=35.
- Fresh final-code E2E runs passed **28/28 wallet card/source-review tests** and **64/64 purchase/return tests** across Chromium and WebKit desktop/mobile — `evidence/logs/a1-w1-wallet-source-v20-rendered-e2e-2026-12-11.log` and `evidence/logs/a1-w1-purchase-source-v20-lifecycle-e2e-2026-12-11.log`. The purchase/return run rechecks the edited return-date conflict and exact merchant/payment regressions in `tests/e2e/purchase-returns.spec.mjs`. Current UI screens were visually inspected in `evidence/screens/wallet-benefit-reward-units-*` and `evidence/screens/wallet-card-catalog-pinned-issuer-url-*`. The v20 changes are source/parser and persistence rules; no screen component changed in this extension.
- The broader synthetic cross-module lifecycle suite is documented in `evidence/logs/a1-w1-cross-module-automation-persistence-2026-12-11.log`. It does not qualify actual Amazon mailbox history, deadline coverage, refunds, card discovery, benefit usage, owner effort, backup restore, or device notifications.

## Remaining blockers

Public source matching is partial, structured candidate coverage remains sparse, two Chase requests fail, and 82 personalized terms remain unresolved. The broader Amazon baseline remains **4/7** strict automatic persistence and **42%** field population. There is no real household source authorization, live record reconciliation, measured family effort/time saved, physical-device notification qualification, separate-location recovery qualification, or R0 production-release evidence from this candidate. Keep stable production unchanged until the owner-controlled R0 gates pass.
