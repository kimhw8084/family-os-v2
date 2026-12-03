# Implemented interface patterns

This file records reusable implementation patterns added alongside the binding Nova design in `DESIGN.md`. It does not replace or alter the frozen visual specification.

## Evidence facts

Use `EvidenceFacts` for compact groups of sourced values. Keep labels above values, align money and dates in predictable columns, and select two, three, or four columns according to the information group. Three and four column layouts collapse to two columns on phone widths. Do not wrap each fact in an individual card.

Unknown values render as `Unknown`. Keep the extraction reason in the `title` and accessible name so density does not erase why a value is missing. Never style an unknown value as a warning badge or imply a deadline, eligibility, or source result that is absent.

## Source-first review disclosure

When a reliable connector can surface a candidate but the owner must still verify its scope, show the source candidate before owner-entered fallback controls. Keep source, confidence, match scope, and the consequence of choosing the candidate adjacent. A source candidate may open and prefill a review form, but it must not promote a fact to canonical state. Collapse long fallback forms until the owner asks to edit them. Keep the facts that answer the immediate question in a compact ledger, with concise human-readable reasons for unknown values. See `design/RETURN-WORKSPACE-INTERACTION.md` and the Returns route browser evidence.

## Empty states and household overview

- Do not place a generic empty state in another rounded card. Keep it in a constrained desktop reading column with a quiet top and bottom rule and one direct next action. Add a status line only when it clarifies a domain decision; do not repeat global source coverage on unrelated empty screens. On desktop, place the action beside the explanation; on phones, use the available width and stack it below with a 44px target.
- Build the household overview from authenticated, persisted action, wallet, and connector APIs. Keep each request private and uncached; treat an unavailable read as its own retryable state, never as zero or disconnected.
- Group counts with shared dividers, not metric cards. Label member-scoped records accurately, avoid unsupported money totals, and show exact task dates only with their source status. Unknown timing stays explicit.
- Keep the desktop overview summary as one divider-led row; on phones, reflow the same facts into a compact, readable ledger so labels and evidence notes do not compete in three narrow columns.
- On phones, keep the sticky app bar for Family OS identity and place the route title in the page heading; do not repeat a short route title in both places. The brand remains a 44px home link, with a `--focus` keyboard ring tested at the phone viewport.
- Show provider connection state separately from account/history coverage. A connected feed always retains `Coverage unknown` until reconciled; a last successful read timestamp does not prove completeness or freshness.
- Lead with next actions and the visible card inventory, then show mailbox/issuer source health. Keep source setup and file backfill available in the empty state, without sending owners to routine manual data entry.
- Verify the overview at desktop and phone widths, including persisted data after reload, disconnected sources, partial API failures, 44px touch targets, and no horizontal overflow. Keep its divider-led structure so future routes do not fall back to generic container stacks.
- For an automation-first workflow, lead a true empty state with the authorized source setup path; keep file upload as an explicit backfill. A source-first action does not imply the source is connected or complete.
- Name the automated work in human terms. State whether a supported source creates a private review or updates canonical household state, and say when routine manual entry is no longer needed. Keep the opt-in unchecked until its disclosure is read; identify facts that remain unverified.
- Separate an empty collection from an unavailable read. When the query fails, retain the error state and retry action without rendering “no records” or a source-coverage conclusion.
- Evidence: `tests/e2e/household-overview.spec.ts`, `tests/e2e/screen-contracts.spec.ts`, and ADR-060. Browser records are synthetic; no live source coverage is represented.

## Role-aware private health

- Resolve the active household role before requesting an owner-only aggregate. A normal member state must not trigger a forbidden request and then render it as an operational error.
- Keep the owner-only scope visible in one quiet sentence so privacy does not look like a broken screen. Reserve alert colors and retry controls for a failed request the current user is allowed to make.
- Keep server authorization in place even when the UI avoids the request; client-side role checks improve the experience but do not grant data access.
- Evidence: `apps/web/components/system-health.tsx`, `tests/platform/system-health.test.mjs`, and `tests/e2e/gmail-disclosure.spec.ts`. Synthetic account and browser sessions only.

## Action inbox hierarchy

- Render an open obligation as one divider-led row inside the queue surface. Do not wrap each task in another card or repeat its type as a badge when the title already names the work.
- Put the action's subject first, then its state and owner, then the source timing. When the deadline is unknown, say so directly and keep the task due date absent.
- Make the direct subject link the primary control for a record-specific task. Keep acknowledgement beside it; move deferral, completion and delegation into a native, keyboard-operable “More actions” disclosure.
- Keep the disclosure closed by default, maintain its visible focus ring, and use a 44px minimum target on phones. Do not show “assigned to you” and a second redundant assignee sentence for the same task.
- Verify the collapsed desktop/phone composition and keyboard-expanded state in the real browser. Assert the no-nested-card/no-redundant-badge structure so future controls preserve the queue rhythm.
- Keep task titles on a reviewed system vocabulary. Owner-entered labels can contain sensitive context, so never render those labels into the shared action projection; use a safe title for each known action kind and a neutral fallback for unknown kinds.
- For an owner reminder derived from an exact, confirmed, retained source date, give the internal decision date the stronger type scale and the source return date plus buffer a quieter second line. Preserve both as semantic `<time>` values and make the exact item the primary control. This reminder must never imply return eligibility, drop-off permission, or a merchant action.
- Distinguish a genuine empty queue from a failed load. A transient API error gets an alert and a retry control; it must not be paired with copy suggesting the household has no work.

## Message review hierarchy

- Show one event summary and one record summary. Merge order confirmation with its order facts instead of repeating the same reference and date in separate panels.
- Put item identity and amount first, then item-specific delivered and return dates, then eligibility and method. Keep missing dates explicit.
- State source trust and coverage once at the decision point. Put parser limitations close to the affected facts and keep the full authorization disclosure above the connector action.
- A message can carry both an order candidate and a later shipment, delivery, return, or refund signal. Show both in the same review hierarchy; do not hide a lifecycle signal because an order candidate exists.
- If a specific lifecycle line appears alongside order-confirmation language, classify the lifecycle fact independently and keep all matched type hints in provenance. An unverified delivery signal remains distinct from shipment and never changes canonical state.
- Show the encrypted evidence-retention result at the message level, adjacent to its extracted facts. Keep permission separate, default it off, and use a safe scan/consent status without repeating sensitive content.
- In source authorization, summarize scope, retention, and possible effects once, then give each automation option a short distinct label with its own unchecked control. Keep the clean-scan requirement and unverified-state boundary adjacent without repeating the full disclosure in every checkbox.
- Let users collapse the full source disclosure after reading it, but keep a short scope/retention/effects summary visible. Do not enable the authorization checkbox until the full details have been opened in the current setup flow.
- Make a required disclosure control look interactive in both states: a visible directional cue must change when open, and its phone hit target must be at least 44px high. Preserve the native `details`/`summary` keyboard and expanded-state behavior.
- On mobile, stack section-level actions below their labels. Preserve a comfortable hit target and prevent action text from collapsing into narrow columns.
- When a lifecycle message matches one explicit order reference from the same mailbox, combine its clean encrypted-evidence state, “Possible exact order reference · unverified,” and direct order-review link in one compact message. Keep the event evidence and order review as separate records; do not imply line-item identity or update canonical purchase, return, refund, bonus, or Wallet state.
- Put save, revoke, and correction feedback beside the control that caused it. Name the changed state and the immediate data consequence once; keep the copy short enough to scan at phone width. Test that the status and its next action are visible beneath sticky chrome after a real interaction, and capture that viewport separately from full-page review images.
- Show ambiguity as a stopped match with no target. An unmatched exact reference can be retried by the persistent worker; avoid asking the owner to re-enter it. Missing references remain unknown and are not retried as if the message carried a key.
- For every source-health surface, give “last attempt”, “last successful read”, and “coverage” independent rows. A failed attempt may advance freshness but must preserve the previous success; empty history gets a plain, specific state. A successful bounded read does not imply complete account or date coverage. Keep optional source identity labels in a native disclosure so the common status view remains concise, with a 44px summary hit target and immediate keyboard/touch feedback when opened.
- Source-driven workspaces put authorized imported records and unresolved exceptions before owner transcription. Keep manual entry collapsed, label it owner-assisted, and provide a direct route to source coverage when feeds are disconnected. A failed first read is “unavailable,” a true empty result is “no records,” and a failed refresh labels retained records as stale. Never let a manual form imply that automated coverage exists.
- Keep item title, seller, condition, fulfillment and product imagery source-bounded. Capture an explicitly labeled seller/condition/fulfillment value with per-field provenance and visible unverified status in the item-detail disclosure; duplicate or absent labels stay unknown. Do not render or fetch arbitrary remote product images; do not imply the image exists when the source supplied none.
- Keep the registered source's owner, authorization kind, consent, provider capabilities, recorded cost and coverage window together in a native disclosure. Keep attempt and last-success timestamps independently visible in the compact status view; do not display private mailbox identity. A bounded connector inventory must label unregistered one-time imports and undiscovered sources honestly rather than suggesting that the source register is complete.
- For an opted-in automatic source import interrupted by a recoverable provider or local scanner failure, queue a persisted bounded retry against the exact original message and content hash. Show the retry count and due/worker-waiting state; do not ask the owner to re-enter routine facts while retry is queued. Stop on changed content, sensitive data, exhausted retries, or revoked source consent, then offer the owner-assisted fallback. A successful retry still creates an unverified pending order review.
- When an opted-in worker has already created a private pending purchase review, expose its direct review link in the message summary. Do not make the owner reopen a preview just to find the record the worker created; keep “unverified” adjacent to the link so direct access does not read as confirmation.
- Keep imported previews in a divider-led list rather than nesting an evidence card inside a section card. Put privacy, verification and coverage status once in the section header; show retry count/due time on one compact status line. Keep preview and inbox actions visually quiet but at least 44px tall on phones.
- Do not badge the default `preview` state when the adjacent control already exposes the preview action. Reserve state chips for non-default processing states. Render informational status rows with quiet markers instead of alert-weight borders.
- Give source-recovery UI a deterministic visual baseline at the summary level: freeze the synthetic browser clock, keep assertions for the displayed due time separate, and compare an unmasked Chromium/WebKit desktop/phone screenshot. Scroll the summary clear of fixed chrome before capture; retain the viewport screenshot for the full interaction.
- Report expected-inventory reconciliation separately from source coverage. A matched set means only that imported IDs match the supplied expected list; keep source coverage `unknown` unless the provider or owner supplies a complete, evidenced date-range inventory. Show both missing and unexpected IDs; do not call a count-only sync `complete`.
- Keep expected-inventory comparison out of routine logging. Infer the period and expected IDs from a clean imported archive on the server; give the owner only account and archive selectors plus an explicit same-account confirmation. Put that confirmation before the primary action in DOM and visual order. Hide dependent controls until both prerequisites exist; empty states link directly to Gmail setup and the optional one-time archive import. Capture the real scrolled viewport separately from the full component pixel baseline so sticky navigation is not mistaken for content.
- Any long page section that can be targeted, screenshot-tested, or opened from an in-page link must reserve scroll space for the sticky header and phone navigation. Do not let browser-driven `scrollIntoView` put the selected form or evidence under chrome; verify that all controls remain visible after the target is brought into view.

## Verification requirement

After changing an evidence layout, run the actual owner path in Chromium and WebKit at desktop and phone emulation. Wait for app hydration and the route's private-data requests before capturing, assert the visible unknown state and its accessible reason, inspect each rendered screenshot, and retain all four screen artifacts with the test log.

## Private issuer follow-up history

- Treat closed-card follow-up as owner-reported history only. Keep the unresolved refund and closed lifecycle visible; do not turn an event into issuer verification, an automatic reminder, a refund decision, or a card action.
- Encrypt event facts together under authenticated context bound to household, owner, refund and event. Keep event metadata out of plaintext columns and audit detail. Append only; replay against the same request is idempotent.
- Reject both common credential language and labeled numeric identifiers at the domain boundary, even when the event remains encrypted. Keep raw notes short, display the owner-reported boundary next to the timeline, and clear the case reference and note before a new entry.
- In a component with multiple concurrent refreshes, apply only the latest request result so a late initial response cannot replace newer history. Preserve keyboard and touch activation for the native timeline disclosure and primary action.
- On phones, bring the safety boundary fully above fixed navigation before treating a viewport capture as complete. Verify its bounds against the actual nav rectangle after scrolling. Keep the entire saved timeline readable and test beyond the default small-history case.
- Never label a future plan as a reminder unless a real persisted action and scheduler were created. Say explicitly when a date is only an owner note.

## Navigation and route states

- Navigation uses a 20-unit viewBox with quiet 1.55px monochrome stroke icons. Icons are decorative; labels and `aria-current` remain the accessible meaning.
- Resolve nested routes to the longest matching route before setting active state. A route may have one active desktop navigation item; broad parent prefixes must not highlight multiple destinations.
- Mobile navigation uses an opaque surface so fixed controls do not reduce the contrast of content beneath them. Interactive targets stay at least 44px high.
- On phones, a checkbox's entire visible label is its touch target, at least 44px high. Pointer tests tap the label row rather than the tiny native checkbox; keyboard tests still toggle the accessible input directly. This keeps mobile interaction tests faithful to the intended target and prevents missing a 16px control near sticky chrome.
- Phone buttons and icon controls use at least a 44px-by-44px target; the five primary navigation items retain 48px height. On routes that show an uploaded source fingerprint, keep the exact SHA-256 available through a native disclosure and show only a compact prefix/suffix until requested. The four-profile importer journey checks disclosure keyboard/pointer behavior, exact revealed hash, and the measured phone target; the route-contract suite measures visible controls on every screen in both phone engines.
- On a deep route outside the four primary mobile destinations, let the `More` control own the active state; never mark a broader parent destination such as Cards active solely because the route shares a prefix.
- Return Mode is a focused label/QR handoff. Hide global navigation only on that exact route, reset scroll to the top on entry so the back control is in the first phone viewport, retain a clear way back, use one page-level main landmark, and keep the owner-reported authorization and unknown expiry visible beside the original artifact. Assert the back control with toBeInViewport() in the real phone browser journey.
- A route without loaded records gets one concise empty-state surface: the user-facing condition, one sentence explaining what evidence can populate it, and a relevant next action. Keep source-coverage state at the source or decision it qualifies; do not stamp a generic “unknown” footer on unrelated screens or repeat the page title/description in a generic workspace card.
- When one empty-state panel is the sole child of a 12-column page grid, span all columns. Keep its copy line length bounded inside the panel so desktop whitespace stays purposeful without collapsing the content into one narrow track.
- When a prerequisite blocks a form, show the next actionable prerequisite and link to it; avoid a tall empty form shell. Hide dependent controls until they have a valid context.
- Render internal coverage and lifecycle enums in owner-facing language. Keep the exact machine value in API/evidence records, not as unexplained snake_case in the interface.
- Capture phone screenshots at the real viewport. Full-page stitching can place fixed navigation over unrelated content and must not stand in for an interacted viewport state; assert the fixed bar is visible and its controls do not cover the current primary action.
- On phones, reserve root scroll padding for both sticky header and fixed bottom navigation. After bringing a below-fold primary action into view, assert its bounds finish above the navigation bar.
- For a tall section with sticky page chrome, keep the actual viewport capture and baseline compact decision components separately. Avoid whole-section locator screenshots that crop sticky navigation into the component image.
- For a stable, high-value UI state, pair the actual viewport capture with a per-browser Playwright image baseline and a real primary-action interaction. Keep platform-specific snapshots separate so legitimate browser font rendering is not hidden behind a loose cross-engine tolerance.
- Consent screenshots must distinguish the default unchecked state, the expanded disclosure before choice, and a later selected state. Do not label an already-consented render as the default state.
- Refund reporting follows one visible dependency chain: item return intent, owner-reported return case, expected refund, reported event, then posted-evidence allocation. Replace each unavailable form with its exact prerequisite and a direct link; keep owner reporting separate from merchant or issuer actions.
- Distinguish repeated purchase units only from imported `unitOrdinal` and `sourceQuantity` facts. Never infer an ordinal from the visible row position because pagination, sorting, or missing units can make that attribution false.
- Currency formatting owns its currency marker. Do not add an adjacent currency prefix to a formatter result; assert the rendered amount and absence of duplicated markers.
- A mobile navigation sheet declared as a modal dialog must move focus into the sheet, contain Tab and Shift+Tab, close on Escape, make the underlying page inert, and restore focus to its trigger. After route selection, move focus to the new page heading.
- Keep the household identity visible in the compact phone header. Remove the whole breadcrumb prefix together so a hidden household name does not leave a floating separator.
- Give sticky navigation an opaque page surface. Translucent blur lets moving text ghost through the route label and controls in WebKit; verify the header while the page is scrolled in Chromium and WebKit.
- On phone widths, keep the active route and household identity in the header; move secondary theme and sign-out actions into the keyboard-contained More sheet. Give the route title a shrinkable, ellipsized track so long wallet labels cannot widen the page.
- Never let a page-level link collapse into a multi-line control beside a narrow mobile title. Stack it below the title and summary on phone widths, preserve a single-line label, and keep its touch area within the viewport.
- Long evidence-entry forms with rules, citations, and explicit coverage confirmations use one column on phones. Keep related field groups intact and avoid two-column labels that wrap above cramped controls.
- A synthetic QR test fixture must encode an explicit non-merchant test payload, decode locally before import, and decode again from the private artifact endpoint after retrieval. Capture Return Mode at the actual phone viewport, not with full-page stitching. Such a fixture proves the rendering and privacy path only; it is not evidence of a merchant authorization or live label.
# Source timestamps and imported evidence

- Show provider time separately from app import time using semantic `<time>` elements and a short provenance label. Use the provider's real field name where its semantics are narrower than “received”; unknown provider time stays “Unknown,” and must not inherit a message header or local processing time.
- Put aggregate coverage at the source/section level when it applies to every row. Avoid repeating “coverage unknown” on each row once that context is visible, while keeping record-level trust beside the action that depends on it.
- Derived evidence fingerprints remain owner-private and source-linked. Do not display or log attachment names, byte content, hashes or storage paths in the routine list view.
- Evidence: Gmail import review in Chromium and WebKit desktop/mobile emulation; `evidence/screens/gmail-import-review-{chromium,webkit}-{desktop,mobile}.png`.

## Immutable source retention

- Treat source bytes, hash, origin, capture time, provider time and import linkage as one immutable snapshot. Change retention only through an owner-scoped append-only event; never edit or reuse the original provenance to point at a replacement file.
- Offer “Retain source” and “Return to active” as reversible, low-emphasis actions. Source removal is a separate two-step action: ask inline, state what metadata stays, and warn that older encrypted backups may restore the source until they are deleted or removal is reapplied after restore.
- Lock reads immediately after an owner records removal. Persist a safe-code cleanup queue in the encrypted database and retry unlink from the worker with backoff; keep the source fingerprint and provenance row for downstream audit. Do not call a pending unlink “removed.”
- In lists, expose a compact state label and put controls in a native keyboard-operable disclosure. After deletion, hide scan/preview actions whose required bytes no longer exist. Keep phone summary and action targets at least 44px high.
- Evidence: `PL041`, `tests/platform/artifacts.test.mjs`, `tests/platform/worker.test.mjs`, and four-profile `tests/e2e/private-imports.spec.ts`; final screenshots in `evidence/screens/source-retention-*.png`.

## Purchase source deduplication

- Match purchases only by the exact explicit Amazon order-number shape. Hash for lookup, then decrypt and compare the stored observation. Date, amount, item title, and email subject are supporting facts, never transaction identity.
- If both sources provide a date, total, or currency and those facts disagree, keep the new import as a separate review row. Mark both source links as conflicting so a duplicate-looking reference never silently erases a financial discrepancy.
- A repeated order with compatible known facts remains one purchase, while each clean artifact gets its own owner-scoped evidence link. A source replay for the same content is idempotent; a forwarded or exported copy with different bytes adds a second source reference.
- Show source count beside the order state. Put source date, short opaque evidence reference, and match state in a native `details` disclosure; no hashes, file names, emails, message bodies, or merchant credentials belong in the list view.
- Keep the summary keyboard operable and give it a 44px phone target. Verify a real order review on Chromium and WebKit desktop and phone layouts; assert source count before opening and source provenance after opening.
- Evidence: `T-PL042-SOURCE-01`, `evidence/implementation/source-deduplication/`, and purchase review browser screenshots.

## Purchase attribution and compact unknowns

- Keep merchant order ID, payment reference, carrier tracking reference, purchaser, seller, and retailer account as distinct facts. A mailbox identity can identify the evidence account; it does not prove the buyer, seller, or retailer account.
- Give each parsed source line a stable source-line identity, then distinguish quantity units with source-provided ordinals. Never derive a source line, SKU, ASIN, variant, purchaser, seller, or payment reference from neighboring values.
- Render missing values as the single word `Unknown`; expose the specific extraction reason through a title and accessible name. Keep provenance in the persisted fact and evidence view without repeating long parser explanations in every row.
- Keep order and item facts collapsed until requested. Use divider-led rows inside the purchase workspace instead of an additional rounded border around each import. Keep decisions and exact deadline assertions explicit and owner-controlled; they do not submit merchant actions or invent eligibility.
- Reuse the current imported order's private evidence reference automatically when an owner adds a date the connector could not extract. Never ask the owner to copy/paste an opaque artifact UUID; collect a source location only when an exact owner-assisted fact is needed, and keep it explicitly unverified.
- Evidence: `T-PR007/PR008/PR009-GMAIL-01`, `T-PR007/PR008/PR009-UI-01`, and `evidence/implementation/automatic-order-attribution/`.

## Automatically matched lifecycle evidence

- Place a retained message observation beside the exact order it matches, not only in the source inbox. Render it as a compact chronological timeline so the owner does not need to reopen Integrations to understand an order update.
- Recheck the active owner-private Gmail source, current disclosure and connector consent, account mapping, clean evidence artifact, same-source order record, and exact decrypted order reference when the timeline is read. A revoked mapping or consent removes the link from the view immediately.
- Say “exact order reference” to describe the match. Keep sender identity and message claims explicitly unverified; a mailbox match is not proof Amazon sent the message, identified a line item, or authorizes a return/refund.
- Keep extracted claims and evidence metadata read-only. Never turn the message into order confirmation, delivery, item-level deadline, return eligibility/method, refund reconciliation, Wallet activity, bonus progress, or merchant action without a separate qualified source and matching rule.
- Show a short event label and explicit date when present; place the mailbox label, capture time, artifact reference, and unknown return eligibility/method behind a native keyboard-operable disclosure. Do not render the message body, credentials, or tracking facts when the parser did not find a unique explicit value.
- Evidence: `T-PR004-GMAIL-CORRELATION-01`, `T-PR004-GMAIL-CORRELATION-02`, `evidence/implementation/gmail-event-correlation/timeline-browser-matrix.log`, and the four `gmail-event-lifecycle-timeline-*` captures.

## Automatic return receipt hints

- Retain carrier return receipt messages only after a versioned owner opt-in, the provider's authorized query/Inbox boundary, safe-content checks, and a clean local malware scan. Encrypt source evidence and parsed facts under the source owner.
- Extract acceptance language from the message body, and extract a timestamp only when its explicit label includes an ISO timestamp and timezone. Use a labeled location, carrier, tracking number, or order reference only when it is unique. Keep missing, duplicate, ambiguous, timezone-free, and unrecognized values unknown.
- Show a supported receipt on the matched private order timeline as a short event label, explicit event date, and source-specific extracted facts. Collapse detailed source metadata by default, keep it keyboard/touch accessible, and keep coverage unknown. Never treat message text, sender headers, or a mailbox timestamp as proof of carrier acceptance.
- Cross-provider matching requires the exact order reference plus the same active, owner-entered account label after whitespace and case normalization. Do not infer identity from mailbox addresses, sender domains, shared household membership, or message content. The label remains an unverified grouping hint.
- Do not change dropped-off, in-transit, received, refund, deadline, eligibility, Wallet, or bonus state from this hint. Revoke of either source mapping removes the timeline link. A tracking mismatch creates one owner-only review task, without changing package state.
- Evidence: `T-PR112-RETURN-RECEIPT-01`, `T-PR112-GMAIL-RETURN-RECEIPT-01`, `T-PR004-GMAIL-CORRELATION-01/02`, `evidence/implementation/gmail-return-receipts/`, `evidence/logs/cross-mailbox-provider-integration.log`, and the four-profile event timeline captures in `evidence/screens/`.

## Automation-first purchase intake

- Put ongoing, owner-authorized source intake before one-time file import. Explain the scheduled path and link to its current authorization status; never imply a provider connection or source coverage that is not recorded.
- When multiple providers can supply the same signal, keep the intake action provider-neutral and name only the currently implemented providers in the adjacent explanation. Do not leave a Gmail-only call to action after adding Outlook support.
- Keep archive/CSV upload available as a clearly labeled backfill disclosure. Preserve encrypted-at-rest intake, malware scanning, preview, owner review, retention, and explicit unknowns inside that path.
- Say which events can create review drafts and which decisions remain with the owner. A source match does not prove completeness, merchant authenticity, return eligibility, or an exact deadline.
- Assert in the rendered route contract that the connect action is primary and the one-time archive form stays collapsed until requested. Routine purchase logging must not become the default empty state.
- For route evidence, reset scroll to the top before each capture, inspect desktop and phone layouts, and check browser errors, touch targets, sticky-navigation clearance, and empty/error/loaded states.
- For native form visual baselines, use explicit label line heights and place the target at a stable viewport origin before capture. Avoid relying on automatic scrolling from a long page, where a fractional scroll offset can shift controls by one pixel across runs.
- Evidence: ADR-044 and the four-profile logs/screens under `evidence/implementation/automatic-order-attribution/` and `evidence/screenshots/`.

## Email message identity evidence

- Parse RFC Message-ID, In-Reply-To, References, and original identifiers only from recognized forwarded-header blocks. Unfold RFC continuation lines before identifying fields; preserve the original field boundary and body-line provenance.
- Bound both retained values and parser work. Malformed dot-atoms, invalid tokens, duplicate direct headers, missing values, oversized fields, and omitted values must remain explicit unknown/partial states instead of looking complete.
- Store identifiers only inside the owner-encrypted preview. Keep them out of the routine import list, logs, plaintext columns, and shared household projections.
- Show long identifiers in a native collapsed disclosure after the owner opens a message preview. Label them unverified, distinguish absent fields from present-but-unusable fields, show invalid/omitted/truncated counts, and never use them to authenticate a sender or claim source coverage.
- Keep the disclosure summary keyboard operable, visibly expandable, and at least 44px high on phones; wrap identifiers within the content column instead of widening the page. Wait for the disclosure transition to settle before taking interaction screenshots.
- Evidence: `T-PR006`, `evidence/implementation/automatic-email-identifiers/`, and the paired `start/end` captures at `evidence/screens/gmail-message-identifiers-{start,end}-{chromium,webkit}-{desktop,mobile}.png`.

## Content-sized empty collections

- Keep an empty collection's message close to its section heading. Do not vertically center a short empty state in a large fixed-height region or stretch the card to fill unused viewport space.
- Remove a nested card when a divider can clearly separate the collection from the preceding workflow. Prefer one concise line explaining why the collection is empty; keep the next useful action in the owning workflow rather than duplicating it in every empty section.
- In rendered tests, assert the empty-state content bounds at desktop and phone sizes, then inspect screenshots for excess blank space and sticky-navigation interaction.
- For related wallet records, use one divider-led workspace instead of nesting each subsection and record inside another rounded card. Keep the source status and owner-assisted disclosure in the same reading sequence, make empty collection height follow its content, and reserve borders for a true change of task or record.
- On narrow screens, stack section copy and its secondary action so the text keeps the full reading width. Keep action labels on one line and measure touch controls at 44px or larger; desktop can retain its side-by-side composition.
- Evidence: `tests/e2e/wallet-benefits.spec.mjs`, `tests/e2e/wallet-rewards.spec.mjs`, pixel snapshots under `tests/e2e/wallet-{benefits,rewards}.spec.mjs-snapshots/`, and refreshed route captures under `evidence/screenshots/`. Synthetic records only.

## One explanation per workflow

- Let the page title identify the workspace. Use a second sentence only when it adds a fact the workflow itself does not already explain.
- Put authorization boundaries, source limits and uncertainty beside the relevant connection or decision. Do not repeat them in a page introduction and again in the primary workflow.
- Keep the primary workflow action visible early in the reading order. Remove an empty introduction instead of filling it with generic orientation copy.
- Add a rendered contract when removing repeated copy is intentional, then inspect desktop and phone screenshots to ensure the main action still reads clearly.
- Evidence: `evidence/implementation/purchase-return-reminders/design-review.md` and the Import inbox route contract.

## Event-generated recovery actions

- When a verified reversal makes a previously reconciled obligation uncertain again, create the payment follow-up and affected-item review in the same idempotent transaction as the observation.
- Route each task to the exact owning workspace or item. State that timing is unknown when no qualified date exists; never create a generic deadline to make the task feel complete.
- Keep the event and derived projection visible without submitting a merchant or issuer mutation. A member sees the task only if the existing owner scope or explicit sharing policy permits it.
- In the Action inbox, lead with the recovery action, keep state and timing adjacent, and use a direct workflow link before secondary acknowledgement controls. Check the actual desktop and phone render, scroll clearance, touch targets and keyboard focus.
- Evidence: `T-CX040`, `evidence/implementation/cx040-refund-reversal/`, and `evidence/screens/cx040-refund-reversal-actions-*.png`.

## Owner-scoped automation health

- Put worker heartbeat, the owner's durable queue, source freshness, evidence totals and available local storage together at the top of source settings. Keep the current worker observable as Running, Starting, Stopped, Stale, or Not observed; never turn a missing heartbeat into success.
- Scope queues, connectors and retained evidence by both the selected household and record owner. Report provider attempt/success timestamps separately, and keep source coverage Unknown until its independent reconciliation rule passes.
- Do not return source/account identifiers, artifact references, filenames, private paths, or provider credentials in the health projection. Return only aggregate counts, bounded source labels, recorded status and timestamps. Use no-store responses and keep the route owner-only.
- Render a zero-source state with the authorized source action. On phones, stack operational facts and make status refresh touch accessible; retain the same evidence-backed state distinctions without shrinking the desktop layout.
- Evidence: `T-PL100`, `evidence/implementation/platform/system-health/`, and production Chromium/WebKit desktop and phone captures. All source data is synthetic.

## Private multi-mailbox source settings

- Let an active owner or member add each mailbox they personally control. Ask Google to select the account and deduplicate against a provider-verified address held only in the encrypted source credential. Never return or display that address; use the user's own source label or a short opaque source reference.
- If a legacy connection has no encrypted identity under the current consent, stop before sending a second authorization request and explain the owner action needed. Do not silently migrate a disclosure receipt or claim the next mailbox read covers the missed account.
- Use a two-column settings composition on desktop: the authorization workflow stays primary, operational source status stays beside it, and import/coverage history begins the next row. On phones, stack the same decision order into one column. Keep the authorization disclosure card singular, render status with rules rather than an empty card, and shrink empty status to its actual content.
- Verify the address never appears in the rendered page, desktop and mobile layouts use their intended number of columns, source details expand by keyboard and touch, and the add-mailbox action remains gated by full disclosure review.
- Use viewport captures for sticky app shells. A full-page screenshot can make fixed navigation appear over source details even though it is pinned to the live viewport; capture the initial viewport and a separate scrolled viewport for expanded source status.
- Evidence: `T-PL093-GMAIL-MULTI-ACCOUNT-02`, `evidence/implementation/gmail-oauth/multi-account-and-member-worker.md`, and `evidence/screens/gmail-multi-account-{ui,sources}-*.png` plus `gmail-order-auto-consent-*.png`. Status and identities in this browser test are explicitly synthetic.

## Optional mailbox source consent and filters

- State the provider permission separately from the app's filtering behavior. A sender rule reduces which messages are opened; it does not narrow a mailbox-wide OAuth grant or mean the source covers every relevant message.
- Start sender filters empty unless the account holder has explicitly selected a verified address/domain. Require a rule before connecting and name both missing provider configuration and missing owner input beside the disabled action.
- Keep automatic draft creation as its own unchecked, revocable consent. Parsed transactions remain unverified. Never default merchant eligibility, deadlines, returns, refunds, issuer activity or coverage from an email source.
- Avoid cost claims in source UI unless the account's license and hosting terms have been checked. Prefer a visible `Coverage unknown` state and a concise explanation of what the provider reads, how filtering works, and what the worker never changes.
- For phone captures, place the source heading below the sticky top bar and the entire consent row above the fixed bottom navigation. Test both bounds, 44px targets, disabled contrast, and screenshot snapshots for default and edited states in Chromium/WebKit desktop and phone profiles.
- Evidence: `T-PL093-OUTLOOK-E2E-01`, `tests/e2e/outlook-connector.spec.mjs-snapshots/`, `evidence/implementation/microsoft-graph/qualification.md`, and `evidence/implementation/microsoft-graph/screenshots.sha256`. OAuth is intentionally unconfigured and no live mailbox is represented.

## Exact duplicate evidence in lifecycle timelines

- Group separate observations into one visual timeline moment only when they belong to the same order, the event is a supported receipt type, every receipt identity fact is present, and all extracted values and confidence states match exactly. Never merge or delete the persisted observations.
- Keep each source's owner label, artifact reference and capture time separately inspectable. Show identical extracted eligibility/method facts and the state-neutrality explanation once for the group; keep missing coverage and eligibility explicitly unknown.
- If a required fact is absent, source confidence differs, or any value differs, render the observations separately. This is a reading aid only: grouping cannot deduplicate events, resolve a return, or change order, package, refund, card, bonus or Wallet state.
- Test both the single-observation and grouped cases, assert one visible timeline moment and all individual provenance records, and inspect collapsed/expanded phone and desktop renders. Do not use a visual count label as evidence that the underlying feed is complete.
- Evidence: `T-PR004-GMAIL-CORRELATION-02`, `evidence/logs/cross-mailbox-ui-grouped-receipts-four-surface-dev-final.log`, `evidence/logs/cross-mailbox-ui-grouped-receipts-four-surface-production-strict.log`, and `evidence/screens/gmail-event-lifecycle-{details,timeline}-*.png`.

## Wallet transaction review

- Separate source connection state from transaction history. Say “issuer sync not connected” when no issuer feed exists and label entries by the source that actually produced them; never present owner-entered ledger records as imported bank transactions.
- Give activity rows a direct reading order: kind/date and exact amount first, then member/posting/evidence state, then private source provenance. Keep unknown dates explicit and preserve uncertainty beside each event.
- Put search, posting/evidence, and member filters beside the history. Label search scope as loaded activity when the view is cursor-paged. Make refresh and older-page loading explicit; do not imply a search covers unloaded history.
- Keep statement transcription as an owner-assisted fallback in analytics. Routine transaction review should not open a manual-entry form. A source-status link does not itself establish a bank connection.
- For phones, keep search full width, place two filters side by side, preserve 44px targets, and leave safe space for fixed navigation. Capture the initial viewport and a separate activity viewport; a full-page screenshot can overlay fixed navigation over rows.
- Evidence for the current implementation is synthetic and owner-entered only: `evidence/implementation/wallet/transactions-workspace/` and `evidence/screens/wallet-transactions-*.png`.

## Dense source-comparison rows

- Use explicit integer line heights for compact state, date, count, and evidence text so small report rows keep a stable vertical rhythm across browser engines. When a mobile grid becomes a single column, align each row to its own start edge instead of sharing a desktop baseline.
- For visual regression around native selects and checkboxes, keep semantic, touch-target, overflow, and keyboard assertions exact. Anchor long-page targets to an integer viewport position and use fixed viewport crops when an element's rasterized bounds vary by one pixel. Keep any pixel tolerance local to those control-heavy captures; do not raise the suite-wide threshold.
- Inspect the actual desktop and phone captures after baseline changes. A refreshed image must represent the intended current composition, not merely silence a mismatch.
- Evidence: `apps/web/app/globals.css`, `tests/e2e/gmail-import-review.spec.mjs`, and the Amazon coverage captures in `evidence/screens/`.
