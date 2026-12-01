# Import parser OSS evaluation

Reviewed 2026-11-26 using exact-version npm registry metadata (`npm view ... --json`), package lock integrity, installed package manifests and license files, focused synthetic parser calls, and `npm audit`.

| Package | Exact pin | License / integrity | Fit and decision | Remaining concern |
|---|---:|---|---|---|
| `csv-parse` | `7.0.3` | MIT; `sha512-YFd3QM/yo17vH91L1IOZuvl09zM0zEEtdfTcOCKWcMdM++MNaQSyp09slXyFCLaPXvHstQFx/xC8myiFHSMUvw==` | Mature strict CSV parser used with synchronous parsing, duplicate headers rejected, column/record/row/input caps, explicit mappings, and no extra runtime dependencies. Avoids a custom CSV grammar. | No statement schema or source coverage semantics; mapping is owner supplied. Full file is parsed in memory within the 25 MiB cap. |
| `ofx-js` | `1.1.2` | MIT; `sha512-aKGgu+/vF70vvPpjSuAiTy+jroSb2JVtKDf72U9ZgCf8/zZk/lOuzRbOc73Fn9xdecolBOBW5i1c6uVkj0r1zw==` | Small maintained OFX parser used for real bank and card statement calls; no runtime dependencies. FITIDs are hashed in output and duplicate/conflicting records are reported. | Format/parser breadth is limited to statement transaction lists. Its package publishes a `prepare: tsc` script; pinned lockfile install and package code review are required. A byte cap bounds input, but there is no OS process isolation in this slice. |
| `pdfjs-dist` | `6.5.438` | Apache-2.0; `sha512-vg8Pw1x+AFKy4AMDvhuWl5cOYV8d698UoEANoFFhc79hqXDnZQqnOXoxw3HG907WHOg1JYOvLhP756boddFxpA==` | Mozilla PDF.js legacy Node build extracts text without rendering or network fetches. Evaluation, XFA, worker fetch, automatic fetch, and font-face paths are disabled; pages/text are capped. | Node engine `>=22.13.0 || >=24`; optional native canvas is not used. PDF text layout is varied; only narrow rows parse. No OCR. |
| `postal-mime` | `4.2.1` (already pinned before this slice) | MIT-0; `sha512-uFQnu6TPJe5IGzj3ZIjzAYCk7qnVYM3KFvo0JpRFftJKtxJcUSMgTaWsIXDakTKfN71fUULhjNNVbNonim5f0Q==` | RFC 5322/MIME parsing avoids a hand-written email parser; parser receives bytes only and no sender identity is trusted. | EML is just a local file observation. It does not authorize mailbox access or establish sender authenticity. |

No mandatory paid data or API package is introduced. The tests exercise each selected parser with synthetic content and assert normalized values, unknown values, provenance, trust state, hostile content handling, and resource/error boundaries. No external account credentials, mailbox calls, merchant calls, or live data are used.

## Audit snapshot

`npm audit --json` and `npm audit --omit=dev --json` both exited successfully on 2026-11-26 with 0 info, low, moderate, high, and critical advisories in their respective trees. See the adjacent `npm-audit*.json` files for complete machine-readable output. This snapshot does not imply that the entire application has been security qualified.

