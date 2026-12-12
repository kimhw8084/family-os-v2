# Bonus-reference coverage correction and source-link gate removal — v39

## Demonstrated workflow gap

Catalog welcome-bonus preparation required `catalogOfficialUrl` even though that generic page was never treated as accepted-offer evidence. This prevented some held-card references from being prepared for review when the pinned community catalog had a bonus hint but its issuer URL was withheld by the catalog safety filter. The UI now keeps those references actionable, displays that no issuer product link is present, and continues to leave offer evidence and account dates empty. The duplicate issuer label is removed from the linked-account line when the product name already includes the issuer.

## Corrected source-breadth measurement

An audit of the v38 measurement found that its test helper passed raw catalog values and catalog application status instead of the sanitized `getCardCatalogProductById()` data and active household card status used by the worker. The previous **187/251** figure is superseded and must not be used as qualification evidence.

Against the pinned, sanitized `opencard-db@0.4.2` product view and an active household card record, **173/251** community signup hints satisfy the existing strict reward-unit, positive integer/decimal money, USD spend, and description policy when the prior issuer-URL requirement is applied. Removing that non-evidentiary URL gate allows **184/251 (73.3%)** to create safe, private estimated references. **11** of those have no safe issuer product link; the link is explicitly omitted. **67** hints still lack a supported complete reward or USD-spend representation and remain unprepared. These figures measure normalization against a pinned community snapshot only, not official-term completeness, current offer accuracy, account eligibility, source coverage, or household effort saved.

## Qualification and boundary

- A file-backed encrypted SQLCipher integration starts with a synthetic authorized exact issuer account observation. The issuer transaction reconciler creates a private `discovered` card record; the automatic catalog worker then creates the no-link bonus reference. The test verifies unknown card status and offer dates stay unknown, the estimated candidate is excluded from transaction matching, and database close/reopen plus worker replay do not duplicate it.
- Full Node 26.13 suite: **611 passed**, 0 failed/cancelled/skipped — `evidence/logs/a1-w1-full-unit-v39-node26-2026-12-12.log`.
- Welcome-bonus browser flow: **16 passed** across Chromium/WebKit desktop/mobile — `evidence/logs/a1-w1-bonus-candidate-e2e-v39-2026-12-12.log`.
- Inspected rendered no-link states: `evidence/screens/wallet-bonus-reference-no-issuer-url-chromium-desktop.png` and `evidence/screens/wallet-bonus-reference-no-issuer-url-chromium-mobile.png`.
- Build, TypeScript, frozen bundle, 971-ID release-scope map, and diff checks pass — `evidence/logs/a1-w1-bonus-candidate-*-v39-2026-12-12.log`.

All source observations and browser records are synthetic. Routine card and bonus record creation is automatic in this tested chain. An owner still must confirm that the discovered account is held and verify the accepted issuer offer; the auto-created object remains estimated with `ownerConfirmedTerms=false`, null source evidence/date and null account dates until then, and it cannot trigger matching. Production and all R0 gate statuses remain unchanged. Actual household source authorization, held-card coverage, accepted offer details, recovery and owner-effort measurements remain open.
