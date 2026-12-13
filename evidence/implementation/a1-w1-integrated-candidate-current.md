# A1/W1 integrated automation candidate (rolling)

Date: 2026-12-13 (America/Chicago)

Candidate: `9ced1b91040be88fbacde8848b1acd5f01904769`
Stable production: unchanged (`main` at `0eee67a22334f4d6da2f2ec9ecf9f64ea196bcbe`)

## Focused qualification

- **84/84** Node 26.13 tests passed across seven focused files covering persisted purchase/payment matching, merchant identity, Amazon order create/update/replay, deadline review, refund allocation and correction/reversal, bonus recomputation, worker fanout, and source lifecycle.
- **2/2** Chromium desktop rendered E2E tests passed from an isolated copy of the candidate: owner-confirmed purchase-to-Wallet linking and refund/reversal follow-ups through bonus and payment work.
- The repository matcher independently requires exact normalized merchant identity. Payment candidates remain recommendations until owner-confirmed allocation; a merchant notice remains distinct from a posted refund; refund corrections/reversals recompute current bonus effects and reopen applicable work.

## What the synthetic evidence measures

- The seven-order persisted regression auto-observes **4/7** exact synthetic order cases; **3/7** remain held for conflict, missing identity facts, or unsupported language. Replay produced no duplicate canonical orders. One exact later update enriched three order facts and three item units, queued one deadline review, retained two conflicts, and caused zero false overwrites.
- The separate 26-message parser sample qualifies **8/12** order cases for automatic observation and populates **156/343 (45.5%)** declared fields on those eligible cases. Its effort model retains three order-confirmation and 15 item keep/return decisions. These are fixture counts, not household interactions or time saved.
- Source-bound card/benefit/bonus preparation is synthetic. No held-card inventory, actual issuer coverage, personalized benefit eligibility, mailbox coverage, return/refund accuracy, household effort, or financial value has been established from real records.

## Staged real-data gates

1. **Recovery hardware:** read-only inspection found no external physical disk or mounted volume under `/Volumes`; only the internal `Macintosh HD` is mounted. Owner action: connect an already-encrypted APFS backup volume. Do not format it. Then the agent can install the private schedule and verify an empty/non-sensitive archive by restoring to a separate directory.
2. **Source consent:** after that restore check, owner action: choose the mailbox receiving Amazon notices and complete its read-only Google or Microsoft OAuth consent in the private app. The agent can then import, reconcile coverage, and report field population and exceptions without asserting generic deadlines or retailer eligibility.
3. **Controlled household use:** stage actual records, perform another encrypted backup and separate-location restore, and review real matches. Owner-only dispositions remain limited to genuine choices, authentication/consent, ambiguous personalized terms, and physical-device checks (iPhone PWA access and confirmed push delivery). Stable production must remain untouched until qualification and release review.

R1–R3 and the immutable 971-ID specification are preserved. This candidate is not live-household qualified; no real records were used in these tests.
