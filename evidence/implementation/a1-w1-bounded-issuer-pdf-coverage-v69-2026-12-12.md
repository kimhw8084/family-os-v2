# Bounded issuer PDF acquisition recovery (v69)

## Change

The 8 MiB issuer-response ceiling rejected two current official Bilt card benefit PDFs whose observed response sizes were 9,217,251 and 10,238,455 bytes. The worker bound is now 12 MiB. Responses with a declared or streamed size above the limit remain rejected; a regression verifies a declared 12 MiB + 1 response is stopped before body reads. No host, redirect, parser-confidence, or applicability rule was weakened. Intelligence version: `issuer-benefit-intelligence@46`.

## Evidence

Using the worker against the two current public issuer sources with separate synthetic owner records and encrypted databases, all six observed source attempts across Bilt Obsidian and Palladium persisted. The run closed and reopened both databases before readback, prepared 37/37 benefit drafts automatically, and matched 11 and 15 benefit outlines, respectively. The two products had 68/777 field slots with source candidates (8.75%); all 37 personalized applicability decisions remain unknown. No elapsed owner-time reduction was measured. Aggregate report: `evidence/logs/a1-w1-bilt-terms-source-qualification-v69-2026-12-12.json`.

## Limit

This does not establish Bilt account applicability, source interpretation precision, or household results. The v70 all-catalog follow-up quantified the effect: four previously size-limited attempts now persist, for a net +39 candidate-bearing benefit fields (7.21% to 7.32% across 37,086 slots). The current catalog report still shows 241/242 comparable reward rates without explicit effective dates and all 1,766 applicability decisions unknown. See `evidence/logs/a1-w1-issuer-benefit-all-in-scope-v70-2026-12-12.json`. Stable production and R0 remain unchanged.
