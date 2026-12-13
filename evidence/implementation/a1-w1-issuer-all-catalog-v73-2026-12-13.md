# v73 all-catalog issuer-source acquisition and persistence qualification

Date: 2026-12-13 (America/Chicago)
Branch: isolated `codex/a1-w1-automation-foundation`; stable production unchanged.

## Coverage and acquisition

The pinned catalog contains 428 products, of which 240 in-scope products have benefit outlines and at least one product-allowlisted official-source candidate (306 URLs total). Seven archived/known-scope products remain excluded from projected benefit facts. Candidate URL coverage does not mean the source can be fetched or supplies applicable terms.

The live public-source run attempted 338 acquisitions, succeeded on 307, and failed closed on 31 (10 HTTP status, 15 product mismatch, 5 blocked redirects, 1 unsupported content type). It persisted 307 source snapshots. At least one passage matched on 176/240 products; 1,116/1,774 benefit outlines had a passage match. There was no independent precision or recall adjudication.

## Persistence and structured fields

The qualification closed and reopened all 240 encrypted file-backed databases before readback. It prepared and persisted/projected 1,774/1,774 synthetic benefit drafts, with no missing projections or wallet-write failures. This all-catalog sweep did not perform an unchanged-source replay; replay is covered by focused worker integration tests.

Across 39,028 benefit-term field slots, 2,953 (7.57%) had candidates, 44 were stale, 1,431 were unknown with candidates, and 36,075 had no candidate. A candidate or passage is source evidence, not an applicable or current household term.

The Premium Rewards product independently passed this file-backed run: its database was reopened; 3/3 source attempts succeeded; 7/7 benefit drafts persisted; 2/7 outlines matched; one issuer-only bonus review and one source-derived offer candidate persisted; all seven applicability values remained unknown. Its PDF reward source retained three rate candidates and one 90-day offer candidate with no source edition date.

## Reward and effort limits

There were 401 fresh comparable reward-rate candidates; 3 had explicit effective dates and 398 did not. Five product variant groups remain unresolved; 21 rule groups are structurally corroborated. The run captured 39 public welcome-offer candidates, none with explicit offer dates, and all have unknown applicability. Thirty-three private bonus review drafts and 33 personalized offer-acceptance decisions remain. All 1,774 benefit applicability decisions remain owner-specific.

The fixture recorded zero manual record-creation actions and zero owner interactions because it seeded synthetic card scenarios. It did not measure household effort, time saved, false-match rates, or realized value. The previous v70 raw totals differed; live pages changed between runs, so this is a refreshed baseline and not a controlled estimate of parser improvement. The sanitized v70 comparison is retained in `evidence/logs/a1-w1-issuer-source-coverage-all-240-v70-2026-12-13.json`.

## Verification boundary

This is engineering qualification using public issuer pages and synthetic households. It does not qualify household source authorization, accepted card terms, Amazon/mailbox ingestion, R0 production safety, or live savings. Stable production is unchanged and R1–R3 remain deferred. Sanitized aggregate and per-field counts: `evidence/logs/a1-w1-issuer-source-coverage-all-240-v73-2026-12-13.json`.
