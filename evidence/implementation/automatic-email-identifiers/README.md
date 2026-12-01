# PR006 — Email message identifiers

## Implemented slice

The existing bounded, owner-authorized Gmail worker parses each fetched RFC822 message into its owner-private preview. The preview now preserves the message's direct `Message-ID`, `In-Reply-To`, and `References` values, plus identifiers found in recognized forwarded-message header blocks. Each extracted value is marked unverified and carries source hash, capture time, and header/body-line provenance. RFC folded continuations are unfolded before field recognition so an indented value cannot masquerade as a new header.

Parsing is bounded to 50 retained identifiers per field and 50 forwarded original identifiers; reference-list tokenization stops at a 65,536-character field limit. RFC dot-atoms are validated, and duplicate direct identity headers, malformed values, absent fields, omitted values, and oversized lists remain unknown or partial. The preview names invalid and truncated fields so a partial list cannot look complete. Text that merely resembles a `Message-ID` outside a recognized forwarded-header block is ignored. RFC identifiers are never used to authenticate a sender, deduplicate a provider message, establish source coverage, or make a canonical purchase change.

Identifiers are included only in the existing AES-GCM encrypted preview. The plaintext row and routine import list do not expose them. An owner can open the native `Message identifiers` disclosure from a message preview; it shows only values present, wraps long values, and keeps a visible 44px phone target with a settled open/closed cue. Missing fields stay omitted to keep the review compact, while present-but-unusable fields receive a concise reason summary. Sender authenticity and coverage limitations stay adjacent to the evidence.

## Verification

- `T-PR006` unit assertions cover direct header IDs and provenance, a forwarded original header block, folded References values, body spoof rejection, malformed dot-atoms, duplicate/missing values, the 50-item boundary, and the character-work cap.
- The Gmail worker integration asserts identifiers are absent from the plaintext database envelope and routine list, available only through the owner-private preview, and inaccessible to another household member.
- An independent review found and drove fixes for folded-header parsing, strict malformed-value checks, pre-tokenization resource limits, visible partial/unknown reasons, and disclosure discoverability. The owner boundary and encryption checks had no findings.
- Production Chromium/WebKit desktop and mobile Playwright interaction passed 1/1 on each profile (4/4). The test opens the disclosure, checks actual values and uncertainty copy, verifies the settled indicator, phone touch size, and mobile-navigation clearance, and saves start/end screenshots.
- Full integrated test suite: 326 passed, 0 failed, 0 skipped. Strict TypeScript check and production build passed. Frozen bundle and raw `git diff --check` are rerun after the evidence ledger update.

Logs: `unit-independent-final.log`, `typecheck-independent-final.log`, `build-independent-final.log`, `e2e-independent-four-profiles.log`, `bundle.log`, and `diff-check.log`. Screenshot hashes are in `screenshots.sha256`; rendered captures: `evidence/screens/gmail-message-identifiers-{start,end}-{chromium,webkit}-{desktop,mobile}.png`.

The exact-release verifier was rerun after updating PR006. It correctly remains `BLOCKED`: 0/971 engineering passes, 200 `IMPLEMENTED_UNVERIFIED`, 771 `NOT_STARTED`, 981 failures, and no release commit. Gate state and output are in `exact-release-audit.log`. The independent review closure is recorded in `independent-audit.md`.

## Limits

This qualifies only the synthetic parser, encrypted preview, owner boundary, and rendered interaction. Gmail is not connected in this checkout; Gmail's restricted-scope purpose/security approval and OAuth setup remain open. The selected Gmail query is a bounded message stream, not complete retailer or household history. Source coverage remains `unknown`; Amazon buyer history, issuer records, merchant eligibility, return methods, and refund settlement are not established by these identifiers. No real household email or merchant/financial action was used.
