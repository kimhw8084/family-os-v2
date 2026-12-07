# Amazon partial order identity — 2026-12-06

## Change

The isolated purchase repository previously required an exact order date, order total, currency, and fully priced item lines before it would skip the order-confirmation step. This forced the owner to re-enter an otherwise uniquely identified order when the source email omitted price or date, even though the importer already retained those missing facts as unknown with provenance.

The candidate now permits an automatic, pending, unverified observation when all of the following hold:

- the mailbox adapter and trust identity match Gmail or Outlook;
- there is exactly one order with an exact Amazon order reference and matching merchant-order identity;
- the named item units have current source/evidence/hash provenance, exact line identities, known positive quantities and complete, non-repeating unit ordinals; and
- each line has either a complete, source-backed monetary tuple whose unit arithmetic reconciles, or all three monetary facts explicitly unknown with current provenance.

Order date and order total/currency may be unknown. A present order total still requires a present currency. Stale, disputed, conflicting, mixed-currency or partially populated monetary tuples are rejected from the automatic path. Source coverage remains unknown, the review stays `pending_review`, and missing data does not create a date, price, return deadline, eligibility, method, refund, payment link, or merchant action.

## Qualification evidence

- Synthetic fixture set v6: **17/17** classifications, **14/14** supported-candidate precision/recall, **0** false positives, **0** false negatives, and **17/17** deterministic parser replays. This is an exact-label parser regression set, not household source coverage or a general accuracy estimate.
- Auto-persist eligibility: **4/7** order messages (57.1%). The no-price/no-date case records one order and two units with **13/50** declared order/item schema fields populated and 37 unknown. The exact-line-price/no-order-total case records **19/50** fields with 31 unknown. Conflicting identity, identity-free sparse mail, and unsupported wording remain exceptions.
- Across automatic fixture orders: **80/200** schema fields populated (40%); every populated field remains unverified and **120** are explicitly unknown. Four order-confirmation interactions are avoided in these four synthetic examples; eight item outcome decisions remain. Household time saved is not measured.
- Parser/repository tests: **38/38** pass. A worker integration test verifies encryption/scan-gated persistence, exact unknown fields, an item decision, and idempotent duplicate polling: **1/1** pass.
- Orders UI: **20/20** browser runs across five flows and Chromium/WebKit desktop/mobile. The partial flow displays unknown amount, date, eligibility and source coverage without inventing values, while retaining independent owner item decisions. Its banner now describes the actual exact-identity threshold and unknown date/price behavior. See `evidence/screens/purchase-partial-automatic-observation-*.png` and `partial-order-screenshots.sha256`.
- Full Node unit suite: **495/495**; TypeScript check, production build, auth schema, 971-ID bundle guard, R1/R2/R3 scope map, screenshot checksums and `git diff --check` pass. Logs are under `evidence/logs/a1-amazon-partial-*.log`.

The benchmark cannot estimate live Amazon/template coverage, source authorization, mailbox completeness, real extraction precision, true deadline coverage, refund reconciliation accuracy, exception frequency, or owner time saved. Those require an authorized real mailbox and observation; all production services and R0 records remain unchanged.

Full deterministic fixture output: `fixture-results-2026-12-06-partial-order-v6.json`.

This report preserves the original **80/200 (40%)** parser result. Re-running the same fixture against the current order adapter 1.2.5 yields **84/200 (42%)**, including **14/50** fields for the no-price example and **20/50** for the priced-lines example. The current-code output is `fixture-results-2026-12-06-partial-order-v6-current-code.json`; order eligibility remains **4/7**, and no household source coverage is established.
