# Official acquisition offer chain — 2026-12-12

## Change

The issuer source worker now turns supported public welcome-offer passages into persisted, source-linked candidates on the matching card's private bonus review record. If the community catalog has no complete reward/spend hint, a deterministic issuer-only review record is created from the captured official candidate; unknown reward values are not copied into the offer's tracked financial fields. Existing community estimates remain separate from issuer terms.

Each candidate carries the exact source snapshot reference, source URL, capture time, freshness, source edition date when explicit, captured evidence quote, reward unit/value, supported spend threshold and duration, and explicit account-applicability/currentness uncertainty. Source URLs pass wallet persistence only when a snapshot row exists for the same product. Public offer dates remain unknown unless the parser finds explicit dates. Candidate evidence never confirms an account offer, creates bonus activity, or contributes to spend progress. Owner review still supplies account acceptance, exact dates, and terms confirmation.

The persisted worker response reports `bonusPropagatedCount` separately from benefit propagation. Replay uses deterministic record/action IDs; encrypted SQLite close/reopen retained the source-to-candidate link without creating another contract.

Parser revision is `issuer-benefit-intelligence@65`; same-content stored issuer snapshots are reparsed under this version.

## Qualification

- Parser: synthetic source-bound examples cover a cash offer, Membership Rewards points, and a negative Capital One sibling-card variant. The fixtures exercise reward denomination, amount, spend, duration, evidence, unknown dates, and unknown applicability. They do not establish independent issuer-term precision.
- Worker/database: 4/4 `tests/wallet/catalog-bonus-automation.test.mjs` passed. This includes discovery → official source fetch → persisted candidate, database reopen, replay, community-hint and issuer-only paths, no duplicate draft, and no automatic bonus attribution.
- Rendered review: 24/24 browser executions passed across Chromium/WebKit desktop/mobile for `tests/e2e/wallet-bonus-catalog-hints.spec.ts`. Both enriched and issuer-only candidates display the evidence link and uncertainty; the review control fills terms but leaves account dates blank when absent and the owner-confirmation box unchecked.
- Typecheck and optimized production build passed; release-scope verification preserved 971 requirement mappings and `tools/check_bundle.py` passed. The full unit suite and exact-release audit were not run for this scoped change.

## Representative public-source read

Two synthetic cards (Chase Disney Inspire and Amex Gold) were run through three currently allowlisted official issuer sources. All three requests succeeded, all 11/11 catalog benefit outlines matched, and 64/242 benefit field slots (26.45%) had candidates; 159 candidate values were retained. All 11 personal applicability states remain unknown. Six raw reward-rate candidates were parsed, but zero were considered fresh comparable/effective-dated candidates. No welcome-offer candidate appeared in these three captures, so no bonus review record was created. Both exact cached-response replays were idempotent: zero new snapshots, benefit draft versions unchanged, and bonus review records unchanged. The selected sample does not estimate coverage for the 428-product catalog. The sanitized result is `evidence/logs/a1-w1-official-acquisition-public-sample-2026-12-12.json`.

## Measured boundary

One authored synthetic card with a public community hint automatically gained one persisted official offer candidate; a second synthetic card with no usable community hint automatically gained one issuer-only review candidate. These are 2/2 selected fixture paths, not a coverage estimate for the 428-product catalog. The three-source public sample found no welcome-offer candidate; application offers may be absent from public product pages. No authorized household card was used, and no independent precision, false-match, exception-rate, or owner-time study exists. Where candidates are present, account comparison/acceptance and missing personalized terms remain owner-controlled. Stable production and R0 gate status are unchanged; all 971 requirements remain preserved and R1–R3 remain deferred.

## Conflict reconciliation and rendered clarity update

The worker test acquires two distinct official welcome passages for the same supported card product, persists both candidates through encrypted database readback, and verifies replay does not create a duplicate. It records `multiple_public_candidates_unreconciled`, orders the candidate list deterministically, and leaves the tracked reward in a nonfinancial status with a null threshold. No candidate becomes an accepted account offer.

Rendered review now replaces community-hint amounts in the primary card heading with “Welcome offer reference,” states that amount and eligibility are unverified, and labels the state “Unverified reference.” Captured official variants remain visible with per-source evidence and an explicit review action. The user still confirms personalized applicability and dates.

Verification on the final UI: full Node 26.13 suite 659/659 with zero skips; 5/5 worker/database tests; 4/4 parser tests; all 6 catalog-candidate E2E cases passed in each of Chromium desktop, WebKit desktop, Chromium mobile, and WebKit mobile (24/24); typecheck and optimized production build passed. The 638-wallet/971-requirement bundle and all 971 release mappings passed. Browser screenshots are the four candidate screenshots listed below. This remains synthetic UI/worker qualification: the representative 3-page public sample produced zero welcome candidates, and no real household source coverage, term precision, false-match rate, or owner effort was measured.

## Evidence files

- `evidence/logs/a1-w1-official-acquisition-offer-e2e-2026-12-12.log`
- `evidence/screens/wallet-bonus-official-offer-candidate-chromium-desktop.png`
- `evidence/screens/wallet-bonus-official-offer-candidate-webkit-mobile.png`
- `evidence/screens/wallet-bonus-issuer-only-candidate-chromium-desktop.png`
- `evidence/screens/wallet-bonus-issuer-only-candidate-webkit-mobile.png`
- Final qualification logs: `evidence/logs/a1-w1-official-offer-full-unit-final-2026-12-12.log`, `evidence/logs/a1-w1-official-offer-worker-final-2026-12-12.log`, `evidence/logs/a1-w1-official-offer-parser-final-2026-12-12.log`, `evidence/logs/a1-w1-official-offer-e2e-final-2026-12-12.log`, and final typecheck/build/bundle/release-scope logs in the same directory.
