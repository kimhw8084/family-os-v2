# Linked issuer term acquisition — 2026-12-07

## Qualification boundary

This is an isolated `codex/a1-w1-automation-foundation` candidate. Stable production and owner data were not changed. The online sample below used unauthenticated, read-only GETs against public issuer pages; no page text or account data was retained in the audit note. A URL candidate or exact catalog-title passage is not a claim that a term is complete, current, accurate, or applicable to a cardholder.

## Automated source chain

- The card worker still creates private unknown benefit drafts when an owner-authorized catalog card is persisted.
- When an allowlisted catalog product page links a card benefit guide, rewards/offer terms, card terms, or rates/fees page, the worker stores up to eight discovered URLs per product. It follows only same-host URLs or an exact issuer hostname already on that issuer's allowlist (plus its `www.` alias), strips the two already-supported referral parameters, rejects unknown query strings, credentials, fragments, and long numeric path identifiers, and does not execute page JavaScript.
- A discovered source is queued in the existing source-state table and fetched on a later persistent worker tick. The source row, immutable content snapshot, extracted fields, encrypted private draft projection, and UI source disclosure retain the referring page. A script-only/empty page is stored as a visible safe failure (`issuer_source_text_empty`); it does not become a successful empty terms snapshot or block a different usable source.
- Repeat fetches use the existing URL/content-hash identity. Re-discovering an existing link does not duplicate source rows; an unchanged page refreshes freshness without duplicating its immutable terms snapshot. Freshness, explicit effective dates, disagreement, and personalized applicability rules are unchanged.

The new behavior is source reach, not a new automatic financial decision. Public issuer evidence still cannot confirm a household's exact account version, enrollment, or eligibility. Ambiguous, stale, undated, or conflicting evidence remains unknown/disputed.

## Public read-only sample

Method: for each named pinned product, fetch the last URL returned by `issuerBenefitSourceCandidates`, then follow only candidates returned by the production link filter and parse linked HTML with the production text and benefit-title parser. Eight products were sampled sequentially.

| Measure | Result |
| --- | ---: |
| Product pages sampled | 8 |
| Product-page HTTP 200 | 6 |
| Product-page 403 / 404 | 1 / 1 |
| Allowlisted linked candidates from successful pages | 6 |
| Linked HTML responses HTTP 200 | 3 |
| Linked page with no static text (client-rendered) | 1 |
| Exact catalog benefit-title passages | 2, on 1 product |
| Observed field candidates on those passages | `amountKind` 1; `cadence` 1; `enrollmentRequirement` 1; `merchantConstraints` 2; `eligibility` 2; `exclusions` 1; `renewal` 1 |
| Amount schedules, reward rates, effective dates, expiration | 0 observed candidates in this sample |

Products sampled: Chase Sapphire Reserve, Amex Platinum, Capital One Venture X, Synchrony/Verizon Visa, Synchrony/Cathay Pacific, Barclays/Hawaiian, FNBO/ANA, and Alliant Visa Signature. Chase returned 404 and Alliant returned 403 for the selected catalog page. Capital One produced the two exact-title passages. The ANA-linked FNBO page returned HTTP 200 but no extractable static text. These are access and parser-reach results, not precision/recall: no independent reviewer adjudicated every passage, and no account terms were available to compare.

The current pinned catalog has 428 products, with benefit descriptions on 247. Static allowlisted URL candidates exist for 234/247 benefit-bearing products; 13 have none. That is URL availability only. The sample shows that live retrieval and useful matched fields are substantially narrower. There are still zero authorized household card/source records and zero measured household time saved.

## Verification

- Full Node 26.13.0 suite: **540/540 passed, zero skipped** — `evidence/logs/a1-w1-linked-terms-full-unit-final-2026-12-07.log`.
- Source parser/worker unit set: **17/17 passed**, including malicious-domain/subdomain rejection, unknown query rejection, numeric-path rejection, empty-source failure, persisted parent provenance, freshness refresh, duplicate-link replay, same-source content replay, and effective-date conflict controls.
- Authenticated benefit-screen E2E: **4/4 passed** across Chromium desktop/mobile and WebKit desktop/mobile — `evidence/logs/a1-w1-linked-terms-e2e-final-2026-12-07.log`. The flow checks stale amount withholding and expands the source disclosure to show the referring page. Captures: `evidence/screens/wallet-benefit-linked-source-{chromium,webkit}-{desktop,mobile}.png`.
- Typecheck, optimized build, bundle verification, 971-ID/release-scope check, and `git diff --check` pass — the correspondingly named `evidence/logs/a1-w1-linked-terms-*-final-2026-12-07.log` files.

## Remaining limits

1. The observed public source sample did not provide current dated amounts or caps. No confidence threshold was lowered to turn title matches into current terms.
2. Some issuer pages block automated reads or expose content only after client-side JavaScript. The worker intentionally does not execute third-party page scripts; those sources remain visibly unavailable/unknown until an authorized, safer source path exists.
3. No live mailbox/card/transaction data, physical backup restore, household iPhone, or real notification was used. R0 remains open; R1–R3 remain deferred; stable production is unchanged.
