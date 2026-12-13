# A1/W1 — issuer schedule candidates reconcile compatible source evidence

Status: isolated development candidate only. Stable production and R0 gate status are unchanged. No household records, issuer accounts, mailbox, or financial actions were used.

## Change

Parser v66 recognizes an issuer-stated annual upper bound as a maximum-accumulation scope while retaining its explicit annual cadence. It suppresses only a less-specific unscheduled heading amount when the same captured product source provides a matching, more-specific schedule. The monthly amount and annual maximum remain separate terms.

The worker now consolidates duplicate amount-schedule candidates across fresh snapshots for the exact product and benefit only when amount, currency, kind, and explicit effective interval match and the candidates' known cadence/scope profiles do not conflict. A wholly generic candidate may inherit one compatible, more-specific profile; two different specific profiles remain separate. Every consolidated candidate preserves the supporting public source URL and opaque snapshot reference. Stale or explicitly effective-dated terms remain distinct candidates. No schedule value is selected without an explicit effective date.

## Verification

The regression uses the two exact public American Express Gold issuer pages. After encrypted SQLCipher close/reopen, both pages project all 8 benefit drafts. The `Uber Cash` candidate contains a $10 monthly amount and a separate $120 annual maximum, with both source snapshot references attached to each schedule. Since the pages do not state an effective interval, the resolved schedule remains `unknown` and its value remains `null`. Personalized applicability remains unknown.

An unchanged two-source replay remains idempotent: two snapshots before and after, with no wallet-record revision. A changed source revision that introduces a per-transaction scope retains the older generic candidate, annual maximum, and per-transaction term separately rather than cross-combining incompatible scope evidence.

The sanitized source result is [`a1-w1-amex-gold-cross-source-qualification-2026-12-12.json`](../logs/a1-w1-amex-gold-cross-source-qualification-2026-12-12.json). The focused issuer worker/parser suite passes **94/94**, including stale-edition, effective-date, conflict, source-scope, replay, and database persistence cases. This candidate change does not alter screens.

## Limits

This is a one-product public-source engineering sample, not evidence of catalog-wide extraction quality. For this product, 38/176 field slots have candidates (21.59%); 138/176 have none, 14 remain unknown despite having candidates, and all 8 personal-applicability decisions remain unknown. No independent human adjudication of passage precision/recall or household owner-time measurement was performed. The measured zero record-creation actions reflect a pre-seeded synthetic card and are not a household time-saving result.

The most recent all-catalog baseline remains 302/333 source acquisitions, 1,076/1,774 benefit outlines with a passage match, and 2,825/39,028 structured fields with candidates (7.24%); those figures predate this parser and projection change and have not been rerun here. All 971 original IDs and the 638 wallet requirements remain preserved; R1–R3 remain deferred.
