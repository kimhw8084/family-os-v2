# Conservative card-name corroboration — 2026-12-07

Branch: `codex/a1-w1-automation-foundation`. Production remains unchanged. All issuer account labels and account references in this slice are synthetic.

Card discovery groups only currently authorized active credit observations by opaque provider account. A group may now produce a product candidate when one distinct account label exactly matches one catalog product and every other distinct label either repeats that exact product or identifies only the same issuer. The returned observation reference, visible label, mask and date come from the exact product-name observation, even when a later generic issuer-only label exists. A second unique product, an ambiguous label, another issuer, or no exact product label remains an exception.

## Measured effect

- The expanded independent fixture contains **4** synthetic credit-account groups: **2** conservative exact candidates, **1** product-name conflict, and **1** issuer-only group. The previous fixture contained 1 candidate from 3 groups; the added positive case tests exact product evidence plus same-issuer-only history.
- Both proposals resolve to the expected product (**2/2** on this curated fixture). This is a fixture assertion, not a general precision or real-source accuracy estimate. Live source coverage remains unknown.
- The browser flow confirms both candidates explicitly and persists the product-specific observation reference and masked card tail. Owner review remains **one confirmation per card**; Family OS does not infer that a new account exists or add a card without confirmation.
- Distinct account references for the same product remain separate. The UI warns when a product is already present and still asks the owner to confirm the additional account's last four.

## Safety and verification

- Unit tests keep exact name conflicts ambiguous, keep issuer-only accounts unresolved, and prove that generic issuer-only activity cannot replace the exact product observation as the proposal evidence.
- The rendered card-discovery flow verifies two conservative candidates, two unresolved exceptions, exact persisted observation references, keyboard confirmation, and Axe with zero violations. The existing card catalog file passes 4 scenarios × Chromium/WebKit desktop/mobile (**16/16** browser executions).
- Focused discovery unit tests pass **3/3**; the full suite passes **534/534, 0 skipped**. Strict typecheck, optimized build, bundle integrity, and 971-ID scope checks pass. Logs: `evidence/logs/a1-w1-card-name-corroboration-focused-2026-12-07.log`, `evidence/logs/a1-w1-final-unit-2026-12-07.log`, `evidence/logs/a1-w1-card-name-corroboration-e2e-2026-12-07.log`, `evidence/logs/a1-w1-card-name-corroboration-typecheck-2026-12-07.log`, `evidence/logs/a1-w1-card-name-corroboration-build-2026-12-07.log`, `evidence/logs/a1-w1-final-bundle-2026-12-07.log`, and `evidence/logs/a1-w1-final-scope-2026-12-07.log`. Current captures are `evidence/screens/a1-w1-card-discovery-corroboration-*`.
- The pinned community catalog has 428 products. It does not establish which products the owner holds, account eligibility, current terms, bonuses, or benefit applicability. No real issuer account, card, transaction, mailbox, or household record was used. No financial or merchant action was performed.
