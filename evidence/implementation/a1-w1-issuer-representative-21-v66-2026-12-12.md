# A1/W1 — 21-product issuer-source qualification on parser v66

Status: isolated development candidate. Stable production and R0 gate status are unchanged. This run uses public issuer pages and synthetic held-card records only.

## Results

The source runner created 21 synthetic card scenarios, then prepared and persisted all 137 catalog benefit drafts. The encrypted file-backed SQLite database was closed/reopened for all 21 products before readback. The worker acquired 42/42 source attempts, projected source evidence into all 137 drafts, and produced no wallet projection write failures. All 21 unchanged-source replays were idempotent. Source passages matched 98/137 benefit outlines (71.53%); this is not independently adjudicated precision or recall.

Structured candidates occupy **434/3,014 fields (14.40%)** across this selected product sample. **45** fields are stale, **145** remain unknown despite candidates, and **2,580** have no candidate. Coverage is uneven: schedule candidates exist in 35/137 benefits; merchant constraints in 35/137; enrollment in 29/137; eligibility in 27/137; exclusions in 22/137; expiration in 12/137; renewal in 3/137; enrollment deadlines in 4/137; effective-from in 1/137 and effective-to in 5/137. Every one of the **137 personal applicability** states remains unknown.

The runner found 4 automatically persisted bonus review drafts and 5 public welcome-offer candidates; 4 offer-acceptance decisions remain owner-specific. Zero record-creation interactions reflect preseeded synthetic cards. No household time saving was measured.

## Source limits

The catalog has 428 products, including 247 benefit-bearing products. The pinned source inventory currently has at least one allowlisted source for 240 products and 302 URL candidates; 7 products remain excluded because only archived/retired evidence is available. URL inventory does not prove source reachability or term coverage. This representative run has no failures, but it does not replace the latest all-catalog baseline: 302/333 source attempts succeeded, 1,076/1,774 benefit outlines matched, and 2,825/39,028 structured fields contained candidates (7.24%). The parser/worker change has not been remeasured across all 240 current-source products.

No independent human review of the 98 passage matches was performed. Effective terms, personalized applicability, acquisition offers, false matches, exception rate, and actual owner interactions require separate qualification. No source or product value was silently promoted from a candidate to a current household term.

Machine summary: [`a1-w1-issuer-representative-21-v66-qualification-2026-12-12.json`](../logs/a1-w1-issuer-representative-21-v66-qualification-2026-12-12.json).
