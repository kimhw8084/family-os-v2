# Gmail source provenance evidence

## PL040 engineering slice

- The private import row preserves Gmail's `internalDate` as a canonical UTC provider timestamp, separately from the app's local import/capture time. Missing, malformed or unsafe millisecond values persist as `NULL`; the RFC 5322 `Date` header and local clock are not substitutes. Older rows migrate to `NULL`.
- The import row already stores the private source account ID, source message ID and whole-message SHA-256. Each parsed MIME attachment contributes a decoded-content SHA-256, byte length, ordinal and parent-message provenance to the owner-encrypted preview. The importer clears decoded attachment bytes after fingerprinting and never persists attachment filenames, MIME headers or file bytes in the preview.
- At most 100 fingerprints are emitted per message. Unsupported byte representations and overflow remain explicit through `unknown` entries or `partial` status. An attachment-bearing message still fails the existing raw-artifact retention guard until a clean local scan has established safe retention.
- The Gmail list view shows “Gmail timestamp” and “Imported” independently using semantic time elements. Provider `internalDate` is not labeled as proof of original receipt time because Gmail may derive it from the `Date` header for API-migrated mail.
- Screenshot critique first caught the ambiguous “Received” label and a separator wrapping to the start of a second phone line. The label now names Gmail's narrower provider timestamp, and each timestamp is a compact wrap-safe pair. The final Chromium/WebKit desktop and phone screenshots were inspected after interaction; no horizontal overflow or new actionable issue remained in this changed area.
- Source completeness remains unknown; all fixtures are synthetic and OAuth remains unconfigured.

## Assertions

- `T-PL040-GMAIL-SOURCE-01`: independently expected UTC conversion, private origin/message/hash row, owner-encrypted attachment fingerprint, artifact-byte exclusion and cross-owner denial.
- `T-PL040-GMAIL-SOURCE-02`: absent and unsafe provider timestamps remain null; no timestamp fallback occurs.
- `T-PL040-MIME-ATTACHMENT-01`: independent fixed SHA-256 fixtures, provenance, byte/name exclusion and the 100-part bound.
- Rendered Gmail list interaction asserts the provider UTC value and accessible timestamp element across Chromium/WebKit desktop and mobile projects, with no horizontal overflow.

Google primary source: [Gmail users.messages resource](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages).

## Verification record

- Full root unit/integration suite: 306 passed, zero failures or skips (`full-unit.log`).
- Gmail disclosure and imported-review browser journey: 12 passed across Chromium and WebKit desktop and iPhone-size emulation (`e2e.log`). The rendered test checks both timestamps, their semantic `datetime` values, and page overflow after the owner review interaction.
- Strict typecheck, production build, bundle validation (638 wallet IDs preserved, 971 total requirements), and `git diff --check` passed (`typecheck.log`, `build.log`, `bundle-check.log`, `diff-check.log`).
- All test inputs are synthetic; no mailbox or merchant was contacted, and no external action was submitted. Engineering implementation is not evidence of live source coverage or family qualification.
