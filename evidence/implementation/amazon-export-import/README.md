# Amazon shopping-history archive ingestion

## Scope delivered

`PR005` now has a bounded private import path for an owner-selected Amazon order-history ZIP. The inbox recognizes an archive, stores it through the existing encrypted artifact path, and exposes parsing only after the local malware scan returns clean. The parser reads supported JSON and legacy CSV order files in memory; it never extracts a file to disk. It creates an encrypted `pending_review` with order and item observations through the existing purchase repository. Retrying the same clean archive is idempotent by the existing owner-scoped source-content hash.

The reader caps the compressed upload at 25 MiB, archive entry count at 2,000, total expanded size at 64 MiB, an individual structured member at 16 MiB, row/unit counts at 50,000, and JSON traversal at 500,000 nodes/96 levels. It rejects encrypted entries, unsafe or duplicate paths, unsupported member types, malformed ZIP/JSON/CSV, and expansion-limit violations. Filenames, address/profile JSON, order rows and source provenance remain private. The parser returns fixed safe error codes.

Amazon's 2026 EU compliance report documents a customer download named `Your Shopping History.zip`, JSON datasets with companion JSON Schema metadata, and an example `Physical Orders` schema with `orderId`, `orderDate`, `productName`, `website`, `currencyCode`, `quantity` and `totalOwed`. It explicitly describes EU portability scope. The parser has a synthetic fixture matching those documented fields, plus a legacy Amazon order-history CSV fixture; it does not claim that this schema or availability applies to a US consumer account. Source: [Amazon 2026 DMA compliance report, paragraphs 203–207 and Figure 8](https://assets.aboutamazon.com/b0/54/a0a5212848ab9ff4b3e452be21aa/2026-compliance-report.pdf).

## Provenance and safety

- Every extracted fact is `unverified` with a content hash and archive-member/row or JSON-path locator. Unavailable fields are `unknown` with a reason.
- `totalOwed` is retained only as an order total. The parser does not spread it across items or mistake it for line-item money. A line total is divided into per-unit minor units only when an explicit positive quantity exists.
- Owner-selected files do not authenticate Amazon, prove household/account coverage, or identify a purchaser. Coverage remains `unknown`.
- This archive cannot establish current delivery, item return eligibility, exact return deadlines, drop-off acceptance, shipment, refund, payment method, return method or merchant action. Those facts remain unknown and reviewable.
- Return/refund/cancellation/cart/subscription/replacement-named archive members are not classified as purchase-order files. Digital/physical distinctions are not yet qualified beyond source filename provenance; unsupported or ambiguous shapes must remain owner-reviewed.
- A clean scan is required before parsing. This Mac now has ClamAV 1.5.5 with refreshed signatures; synthetic clean-scan and EICAR-quarantine browser flows passed. The scanner is an owner-installed system dependency and is not bundled or provisioned by Family OS. No live Amazon archive has been obtained or tested.
- Dependency: `yauzl@3.4.0`, exact-pinned, MIT. It uses lazy entry iteration, central-directory parsing, entry-size validation and in-memory streams. No paid dependency was added.

## Evidence

Focused synthetic parser and repository tests: `tests/purchases/amazon-export.test.mjs`.

The tests cover exact minor units, per-unit allocation, source path provenance, explicit unknowns, archive-size/hash validation, malformed or encrypted members, traversal rejection, expansion limits, privacy filtering, accepted documented Amazon JSON fields, order-vs-item total treatment, clean-source persistence and duplicate replay. `tests/e2e/private-imports.spec.ts` covers the actual authenticated upload UI and confirms an archive cannot be previewed or leak order IDs when the local scanner is unavailable.

The four-profile browser flow measures visible import controls and touch areas, expands the native fingerprint disclosure by pointer or keyboard, verifies the exact SHA-256, and captures the real phone viewport with the fixed navigation in view. Design review drove 44px phone targets and a compact hash with full-value disclosure. It also caught and fixed text ghosting through the sticky header in WebKit; the local scanner E2E asserts the top bar is opaque while scrolled. See `../design-refinement/mobile-targets-contract-final.log`, `../design-refinement/mobile-touch-target-snapshot-verify.log`, the current scanner screenshots, and `independent-review.md`.

Latest engineering outputs are consolidated in `qualification.md`; individual raw logs remain next to it.

Status: `PR005` is `IMPLEMENTED_UNVERIFIED` for synthetic parser, persistence and fail-closed UI behavior. It is not an Amazon live connector, complete order discovery, US export schema qualification, complete coverage, or live-source qualification.
