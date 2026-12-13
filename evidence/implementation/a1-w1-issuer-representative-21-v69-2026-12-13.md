# A1/W1 representative issuer-source persistence and replay v69

Date: 2026-12-13 (America/Chicago)
Scope: isolated `codex/a1-w1-automation-foundation` candidate; synthetic household records and public issuer sources only.

## Persistence and replay

The qualification acquired issuer pages for 21 representative card products. It created an encrypted file-backed SQLite database per product, prepared and projected each product's catalog benefit drafts, closed and reopened each database, then read the persisted records back. All **21/21** databases reopened successfully. The second pass reused the same source bytes: all **21/21** product replays were idempotent, with no changes to source snapshot, benefit draft, or bonus review record counts. It acquired and persisted **44/44** public source responses; none failed in this pass.

## Coverage and freshness

- Benefit source passages matched **99/137** catalog outlines across **16/21** products. The matching corpus has no independent human precision/recall adjudication.
- **455/3,014** structured benefit-term slots contained candidates (**15.1%**); 44 slots were stale and 2559 had no candidate.
- Five of 44 sources had an explicit issuer edition date, and all five were stale at capture. The other 39 editions were unknown.
- The sample extracted 100 card reward rate candidates; 71 were comparable and fresh for review, but **0/71** had an explicit rule-effective date. Five welcome-offer candidates had no explicit offer dates and unknown applicability.
- Nine card reward groups were corroborated across sources, with no disagreement in this sample; one product variant group remained unresolved. Corroboration does not establish that a rate applies to a household account.

## Owner-effort limits

The worker prepared **137** synthetic benefit drafts, four bonus review drafts, and five public welcome-offer candidates. It reports zero manual record-creation actions and zero owner interactions because the synthetic card scenarios were preseeded. The sample still needs four owner offer-acceptance decisions and 137 personalized applicability decisions. No elapsed time or household work saved was measured.

## Evidence

Sanitized aggregate source, structured-field, replay, and synthetic owner-effort metrics are in `evidence/logs/a1-w1-issuer-source-coverage-v69-2026-12-13.json`; the repository does not retain the full per-source acquisition output. The issuer parser/worker suite passes **98/98**; the full Node suite passes **664/664** with zero skips. These results do not establish real household data, source precision, current personal terms, or R0 use qualification.
