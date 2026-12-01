# PL047 parser process isolation

Imported source parsing now runs in a dedicated Node 26 process with explicit allowed operation/MIME pairs. Supported website imports use this path for Amazon ZIP archives and owner-mapped order CSV. The existing optional Gmail source uses it for EML preview parsing. A statement preview wrapper is available for CSV, OFX, PDF and EML; the current web upload route does not expose that wallet statement workflow yet.

The parent enforces 25 MiB input, 16 KiB JSON metadata, 256 MiB output, 30 seconds wall time, a 640 MiB V8 old-space ceiling, at most two active parser children, and a queue capped at eight waiters with a five-second wait. A parent supervisor samples child RSS every 500 ms and kills a process over 1 GiB. Failure to measure RSS also fails closed. The sampled RSS ceiling can overshoot between samples and is not a kernel memory limit; host deployment limits remain required.

The child uses Node 26 permission mode. It is granted read access only to parser source directories, `node_modules`, and the root package manifest. Runtime assertions reject any child that unexpectedly has network, filesystem-write, child-process, worker-thread, or repository-root read permission. The child environment intentionally omits OAuth, database, app-auth and encryption-key variables. Parser stderr is discarded, raw input is cleared in the child after extraction, and only bounded structured output returns to the parent.

Supported pairs:

| Operation | MIME |
| --- | --- |
| Amazon shopping-history archive | `application/zip` |
| Owner order CSV inspection and normalization | `text/csv` |
| Gmail message preview after OAuth and owner consent | `message/rfc822` |
| Statement preview adapter | `text/csv`, `application/x-ofx`, `application/pdf`, `message/rfc822` |

The general import upload endpoint rejects MIME types for which its current flow has no supported parser, including images and plain text. It accepts Amazon ZIP and CSV only. This is parser isolation evidence, not evidence of household source coverage, Amazon buyer API access, live Google authorization, or complete import inventory. Unknown source coverage remains unknown, and all external actions remain owner-only.

Production browser qualification: `production-scanner-e2e.log` records both the clean import-to-review journey and EICAR quarantine on Chromium/WebKit desktop and phone profiles (8/8); `unsupported-mime-production-e2e.log` records authenticated rejection with no artifact persistence (4/4). Screenshot hashes for the eight desktop/phone clean/quarantine states are in `screenshots.sha256`; I inspected the desktop preview and mobile clean/quarantine captures. The screenshots retain synthetic data and visibly show unknown amount, delivery, return deadline, and source coverage where the fixture does not establish those facts.

The parent supervisor now has deterministic fault-injection coverage for wall-time termination, sampled RSS breaches, RSS-monitor failures, active-capacity saturation, and queue expiry (`T-PL047-05` through `T-PL047-07`). Each scenario asserts the fixed error code/status, child termination, and slot release. The production wall/RSS/queue limits remain unchanged. A failed child with a structured parser error remains distinguishable from a child killed without valid output.

A first development-browser diagnostic exposed a Next.js bundled `URL` incompatibility while resolving the child path. The child path now uses the resolved module directory, and the final production-build journeys pass. An interrupted test also left a dev server holding the default port; that process belonged to this test and was stopped before final runs. No test failure or skip is waived.
