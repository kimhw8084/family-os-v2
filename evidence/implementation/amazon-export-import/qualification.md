# PR005 Amazon archive intake — scoped engineering evidence

**Status:** `IMPLEMENTED_UNVERIFIED`. The parser and secure preview path are implemented for a bounded owner-selected archive; this is not a qualified Amazon account connector or a family-ready automated intake path.

## What was exercised

| Check | Result | Evidence |
|---|---:|---|
| ZIP parser and provenance cases | 6/6 | `tests/purchases/amazon-export.test.mjs`; `focused-tests.log` |
| Full unit suite | 299/299, zero skipped | `unit.log` |
| Default private-import E2E, deterministic missing-scanner profile | 16/16, zero skipped across Chromium/WebKit desktop and phone emulation | `private-imports-e2e.log` |
| Explicit local ClamAV E2E | 8/8, zero skipped across Chromium/WebKit desktop and phone emulation | `local-scanner-e2e.log` |
| Shared Nova screen contracts after the sticky-header correction | 60/60 in each browser/viewport profile (240 total), zero skipped; recaptured all 45 route shells in all four profiles | `screen-contracts-after-topbar.log`; `../../screenshots/` |
| Strict app typecheck | exit 0 | `typecheck.log` |
| Production build | exit 0 | `build.log` |
| Frozen bundle and exact requirement ledger | pass; 638 wallet IDs and 971 total IDs preserved; PR005 is the only status changed in this slice | root `tools/check_bundle.py`; `python3 tools/evidence_ledger.py validate` |
| Exact-release verifier | blocked as expected: 0/971 `PASS_ENGINEERING`, 981 failures, no release commit | `exact-release-audit.log` |
| Visual review | one WebKit sticky-header translucency issue found and fixed; refreshed screenshots and an opaque-header/viewport regression assertion are in the local-scanner suite | `independent-review.md`; `../../screens/amazon-export-clean-scan-*`; `../../screens/amazon-export-eicar-quarantined-*` |

The local scanner used ClamAV 1.5.5 with the refreshed daily database recorded in `freshclam-update.log`. In synthetic browser flows, a documented-shape ZIP was scanned clean, previewed, and saved as an idempotent private `pending_review`; an EICAR test string inside a synthetic ZIP was quarantined and never previewed or written to canonical orders. The ordinary browser profile still deliberately points at a missing scanner and proves that upload processing remains fail-closed without one. Scanner path: `/opt/homebrew/bin/clamscan`, selected explicitly for the local-only run.

## Implemented boundary

- The bounded in-memory archive reader supports documented EU `Your Shopping History.zip` JSON fields and a legacy order CSV shape. It does not unpack files to disk and rejects unsafe paths, encrypted members, malformed data, duplicates, unsupported types, and expansion-limit violations.
- An owner-selected file is encrypted at rest and cannot be parsed until a fresh local clean scan. Extracted observations retain content-hash and member/row/JSON-path provenance. An order total is not allocated to items; unknown amount, delivery, return deadline, eligibility, method, purchaser, and source coverage remain unknown.
- A clean scan proves only that this exact synthetic archive passed this installed scanner/signature set. It does not prove an Amazon account is authentic, complete, current, or US-export-compatible.

## Not qualified / not implemented by this slice

- No real Amazon archive, live Amazon account, mailbox, retailer account, payment/issuer source, QR code, label, or household data was used.
- Amazon's published `Your Shopping History.zip` example is EU portability evidence. No US customer export shape or Amazon-supported continuous account feed is qualified. A file upload is a one-time fallback, not continuous automatic ingestion.
- The requirement also mentions authorized saved order pages; this slice does not implement or claim that path.
- There is no source inventory reconciliation or proof that every household order/item/field has been captured. Gmail OAuth remains disabled/unconfigured; the separate authorized Gmail worker path has not been connected to an owner mailbox.
- This Mac's ClamAV binary and signatures do not provision or qualify another deployment host. A production owner must install and maintain a scanner, validate its freshness and operation, and observe fail-closed behavior on that host.
- No eligible return method, generic return window, deadline, drop-off acceptance, refund, issuer credit, bonus effect, or merchant action is inferred or submitted.

The source register remains `SRC-AMZ-ARCHIVE: ENGINEERING_SYNTHETIC_ONLY`; its live status is `NOT_CONNECTED`, with source coverage `unknown`. No release gate or household qualification is waived by these tests.
