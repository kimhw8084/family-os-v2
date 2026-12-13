# A1/W1 — all-catalog issuer-source qualification, parser v66

Status: isolated development candidate only. Stable production is unchanged. This run uses public issuer pages and synthetic held-card records; no household records, issuer-account credentials, mailbox, or financial actions were used.

## Persistence and source acquisition

The runner closed and reopened **240 encrypted SQLite databases**. It prepared, persisted, and source-projected **1,774/1,774** catalog benefit drafts, with zero wallet projection write failures. It attempted 331 allowlisted source acquisitions: **284 succeeded and 47 failed closed** (26 HTTP-status failures, 15 product-identity mismatches, 2 blocked redirects, 3 fetch failures, and 1 unsupported response type). Successful acquisitions produced 1,059 passage matches across 1,774 outlines on 161 products. These are matching counts, not verified precision.

## Coverage and unresolved terms

Structured candidates occupy **2,772/39,028 fields (7.10%)**. Of the full field set, 45 are stale, 1,344 are unknown despite candidates, and 36,256 have no candidate. Candidate availability remains especially low for transaction-sensitive reward terms: only 10/1,774 reward-rate fields and 26/1,774 reward-unit fields have candidates. There are three fresh comparable reward candidates with explicit effective dates, while 373 remain undated. Five product-variant groups are unresolved; 17 reward-rule groups are corroborated. Public source edition dates do not substitute for rule-effective dates.

The source worker retained 39 public welcome-offer candidates; all 39 have unknown personal applicability, and 33 owner acceptance decisions remain. Every one of the **1,774 benefit applicability** states is unknown. Public pages cannot establish which account holds the benefit, accepted offer, current personal term, or eligibility.

The 428-product community catalog includes 247 benefit-bearing products. Seven archived or retired products are excluded from current source matching; the remaining 240 have 302 allowlisted URL candidates. That URL inventory does not prove reachability or term coverage.

The current measured all-catalog result is lower than the prior all-scope run: 47 rather than 31 failed source attempts, 1,059 rather than 1,076 passage matches, and 2,772 rather than 2,825 candidate-bearing fields (7.10% rather than 7.24%). Pages can change between runs; this was not a controlled same-content parser comparison, so the delta is recorded without attributing it to code.

## Household value limit

The fixture created zero manual record-creation interactions because the held cards were preseeded. Owner effort and elapsed time saved were not measured. Passage precision, false-match rate, offer applicability, and real-source coverage were not independently adjudicated. These numbers do not demonstrate household readiness or usable automatic optimization. The stable production release, R0 gates, and all 971 original requirement IDs remain unchanged.

Sanitized machine summary: [`a1-w1-issuer-all-catalog-v66-qualification-2026-12-12.json`](../logs/a1-w1-issuer-all-catalog-v66-qualification-2026-12-12.json).
