# Gmail cursor and backfill evidence

Requirement: `PL039` — process per-owner source cursors, backfills and incremental changes independently.

## Behavior implemented

- Each Gmail connector keeps its search query, page token, in-flight page IDs, scan start and completed search cursor inside its existing owner-context encrypted OAuth token bundle.
- A newly connected source starts with the exact owner-approved Gmail search and advances through bounded pages. After the last page, the worker stores the UTC scan-start second. Subsequent cycles intersect the same query with Gmail's `after:<Unix seconds>` operator and overlap by one second; source-account/message-ID uniqueness absorbs repeats.
- The worker stores round and page progress before a provider request. A retry retains the same cycle boundary. A legacy encrypted bundle preserves/drains any already-fetched page, discards an untrusted legacy continuation token, then runs a new full backfill before enabling incremental searches.
- If the augmented search exceeds the existing 512-character query bound, the connector repeats the exact owner query for that cycle. It does not truncate or silently change the source scope.
- Candidate import status and source coverage remain unverified/`unknown`. The cursor only searches messages matching the current query. It does not detect changes to older messages, establish the correctness or completeness of the owner's query, or qualify a live mailbox.

## Independent test oracles

`T-PL039-GMAIL-CURSOR-01` verifies the sequence `full query → next page → one-second-overlap query → next advanced query`, an independently calculated Unix-second boundary, one repeated message, exactly two persisted message imports and owner-review actions, encrypted cursor/query state, and unknown coverage.

`T-PL039-GMAIL-CURSOR-02` rewrites a synthetic encrypted token bundle into the pre-cursor shape with an in-flight page. It verifies the pending message is preserved, the old continuation token is not called, a full owner-query backfill occurs, the overlap remains idempotent, and two distinct source messages are retained.

`T-PL039-GMAIL-CURSOR-03` creates two separate synthetic owner households with different mailbox queries. It interleaves four worker ticks and independently checks each connector's full search, cursor boundary, message import and private review history.

Focused connector suite: 29/29. Full suite: 303/303 with zero skips. Targeted Gmail disclosure/import E2E: 12/12 across Chromium and WebKit desktop/mobile emulation with zero skips. Typecheck, production build, frozen bundle validation, and whitespace checks pass when their result logs report success.

## Source constraints and live status

Google documents that `messages.list` supports `q` and `pageToken`, returns newest-first results, and that exact date filtering can use Unix seconds. `users.history.list` exposes a mailbox-wide history cursor and change types, but has no equivalent free-form query parameter; using it would read references outside this connector's owner-selected search boundary. References:

- [Gmail message listing](https://developers.google.com/workspace/gmail/api/guides/list-messages)
- [Gmail query filtering and Unix-second dates](https://developers.google.com/workspace/gmail/api/guides/filtering)
- [Gmail history listing parameters](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.history/list)

No OAuth client is configured and no real mailbox was contacted. This evidence is synthetic engineering behavior only; source coverage remains `unknown`, `PL039` remains `IMPLEMENTED_UNVERIFIED`, and no family-use qualification is claimed.
