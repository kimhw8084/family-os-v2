# Wyndham source-edition date in embedded terms markup (parser v52)

## Defect and correction

The official Wyndham Rewards terms page identifies its source edition as effective October 29, 2026. Its page payload embeds a second HTML fragment with escaped markup and literal `\\r\\n` sequences. A clean HTML fixture captured the date, but the worker's actual normalized page text did not. The first live v51 file-backed run therefore still persisted an unknown `sourceAsOf`; that run is retained only as a reproduction, not a pass.

Parser v52 normalizes markup only within the bounded first 12,000 source characters used for this narrowly scoped terms-heading fallback. It searches each terms-heading/date pair, so an earlier navigation heading cannot mask the source body. The date remains source-edition provenance and does not set `sourceEffectiveFrom`, a benefit-wide interval, or personalized applicability.

## Qualification

The v52 qualification fetched the four pinned public sources for synthetic Wyndham Earner Business data. It closed and reopened its encrypted SQLite file before reading projections back.

- Four of four source attempts succeeded; all 11 benefit outlines had a matched passage.
- Eleven of eleven drafts were prepared, persisted, and projected; 44 downstream projection updates completed with zero wallet write failures.
- The Wyndham terms snapshot persisted `sourceAsOf=2026-10-29` at day precision. Its source-effective date remains unknown.
- All 11 personalized applicability values remain unknown, and none of the 11 benefit-wide effective-from/to fields gained a candidate.
- The targeted synthetic fixture contained 96 candidate values across 38 of 242 structured field slots. Passage precision was not independently adjudicated; elapsed household time saved was not measured.
- No issuer credentials, household records, or external financial/merchant actions were used.

The sanitized targeted aggregate is `evidence/logs/a1-w1-wyndham-file-backed-qualification-v52-2026-12-12.json`. The full source report is temporary local data and is not published.

The parser-v52 all-in-scope refresh reopened 240 encrypted databases and persisted 1,774/1,774 drafts. It acquired 302/333 source attempts, matched 1,068/1,774 benefit outlines, and populated 2,813/39,028 structured term slots (7.21%). Of 267 fresh comparable reward-rate candidates, 2 were explicitly dated and 265 were undated; four variant groups remain unresolved, none corroborated, and all 1,774 personal applicability states remain unknown. The matched-outline and field-slot counts were slightly lower than the v93 refresh, so this parser correction is not a broad coverage gain. The all-scope aggregate is `evidence/logs/a1-w1-issuer-benefit-coverage-summary-v52-2026-12-12.json`; no retrieved passage text is included.

## Verification

- Parser regression uses the escaped representation observed in the fetched page and verifies the edition/benefit-date boundary.
- Full Node 26.13 suite: 651/651, zero skipped — `evidence/logs/a1-w1-unit-v52-node26-2026-12-12.log`.
- TypeScript check, optimized build, frozen bundle check, and 971-ID release-scope map pass. The build log is `evidence/logs/a1-w1-build-v52-2026-12-12.log`.
- No UI changed; browser UI suites were not rerun for this source-metadata-only correction.

## Remaining limits

This parser correction repairs one real source-date capture, not issuer-wide benefit coverage. The 428-product community catalog is not verified issuer coverage. Many benefits still lack source-backed structured fields and explicit effective intervals; available candidate matches have not been independently adjudicated. Personal terms remain owner-unconfirmed. Stable production, R0 gate status, and the preserved 971-ID specification are unchanged; R1–R3 remain deferred.
