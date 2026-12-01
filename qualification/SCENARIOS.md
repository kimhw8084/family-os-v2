# New scenario oracle catalog
Use fixtures/scenarios.json plus independent expected calculations. Each scenario is a minimum; expand per requirement with distinct positive/negative assertions. Original wallet cases retained in modules/wallet/qualification/SCENARIOS.md. No generic assertion counts an entire group.

| Scenario | Input/expected outcome |
|---|---|
| PL-AUTH | Alice private order/QR, Bob shared task; Bob sees safe task metadata only; direct ID/search/export/SSE/notification/worker unauthorized denied; revocation immediately closes access |
| PL-SYNC | Two clients edit v3 keep/return; first commits v4, second 409, no duplicate intent; replay same client ID unchanged; delegate acknowledged |
| PL-INGEST | Same order email forwarded and export repeated, one order and two source refs; malformed attachment quarantined, no execution; missing fields unknown |
| PL-DEADLINE | Date-only deadline Nov 30 vs explicit ship-by Dec 7; independent obligations; timezone/DST/short month; changed deadline invalidates old alert; restart recovers missed job |
| PL-EXT | Module register/unregister without data deletion; event v2 unsupported safely dead-lettered; replay produces identical projection; no direct foreign module writes |
| PL-SEC | Malicious HTML/email instructions, path traversal, SSRF, zip bomb, CSRF, unauthorized attachment; blocked; encrypted restore same hash, no secret log; fixtures isolated |
| PL-UX | Real persisted filter/search, touch/keyboard, permission and offline state; observed time distinct from estimates; no refund as profit |
| PR-ORDER | Two $10 units + $5 unit, $1 discount allocated 40/40/20 cents; sums $24; split shipping, duplicate import, cancellations; stable unit IDs |
| PR-DELIVERY | Two packages different delivery dates; one missing; no false delivered status, separate decision clocks, one unit marked return |
| PR-POLICY | Generic 30 days with no item evidence => estimated/unknown not confirmed; item-specific extension overrides; request/drop-off distinct; nonreturnable reason |
| PR-AUTH | Intent no merchant mutation; seller approval pending, then authorization with two methods; change invalidates old code; two units allocated once |
| PR-TRIP | A UPS-only, B Kohl's-only, C both; group only eligible options, no shared package absent authorization; compare route fees/time with supplied estimates; impossible deadline flagged |
| PR-CARRIER | Human dropped assertion not accepted evidence; receipt for one package only; other package stays open; delayed tracking and lost package action |
| PR-REFUND | $100 expected, $80 posted => $20 unresolved; confirmed $20 fee => $80 expected; advance $100 before drop remains open; reversal creates -$100 and reopens; split tender not all cash |
| PR-WARRANTY | Expired return only review verified protection; price adjustment not assumed; warranty and merchant reimbursement dedup |
| PR-UI | Purchase, decision, authorization, trip, genuine synthetic-marked artifact, receipt, refund, exception, analytics and integration screens tested in desktop/mobile; no fake buttons |
| CX-LEDGER | $6150 eligible spend, $350 qualifying refund, $5800 confirmed, $200 short; intent only forecast. Refund principal $350 not gain; duplicate email/bank observation one refund; closure flag pending; refund reversal reopens; private wallet details hidden in shared order; replay idempotent |

For group coverage use actual source variants (synthetic redacted fixtures plus authorized live evidence later), randomized quantities, split tender and event ordering, missing data, timezones and negative permissions. Independent expected output not derived from function under test. Generate per-ID assertions during implementation and record exact command and evidence; this design catalog is not passing test evidence.
