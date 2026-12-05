# R0 live automation and safety audit — 2026-12-05

This audit records the exact qualified release and what the running household application does today. It separates real host observations from synthetic workflow qualification. The private URL, tailnet ID, account identifiers, environment values, keys, and personal data are intentionally omitted.

## Observed production state

- The supervised production checkout is clean `main` at `3379362764da64a11fa92c14c26fb6bb4a525fe3`, outside the development worktree. No application source was changed in this audit.
- The Tailscale hostname is `family-hub`; the certificate has no personal name. Serve reports HTTPS 443, 8443, and 8711 as tailnet-only. Funnel is off. The app origin has a valid TLS certificate and an unauthenticated request redirects to sign-in. The already signed-in owner session survived a controlled LaunchAgent restart.
- The existing 8443 and 8711 routes returned HTTP 200 with normal TLS verification. The 8765 route remains on its existing host and was not changed. A tailnet iPhone peer answered a ping, but Safari installation, PWA scope, and device notification delivery were not exercised.
- Live owner-only system health after restart: worker `healthy`; zero queued/leased jobs; zero jobs needing attention; no source connections; zero retained evidence files/bytes; no successful source job yet. The authenticated owner remains signed in.
- The production owner environment file is mode `0600`; the data directory and key directory are outside Git and mode `0700`; the SQLite file is mode `0600` with an encrypted (non-SQLite plaintext) header; two separate key files are mode `0600`. No secret values were read into the audit output.
- The live HTTPS origin served the PWA manifest, service worker, and 192/512-pixel icons with valid TLS and HTTP 200. The manifest declares a root-scoped standalone install. The live owner-only VAPID keys and contact subject pass the adapter's configuration validator. This qualifies push configuration only; no device subscription or actual delivery has been observed.
- ClamAV reports signature database `28202`, dated 2026-12-05 00:24 UTC. The LaunchAgent is loaded and the signatures are current at this check.
- No physical external volume is attached; the only external-disk listing is an iOS Simulator disk image. Time Machine has no destination. `FAMILY_OS_BACKUP_DIRECTORY` is unset, the scheduled-backup LaunchAgent is not loaded, and recovery is not qualified. Nothing was formatted or erased.
- Gmail and Outlook OAuth are unconfigured. The issuer activity/benefit feed is not implemented or qualified. There are no actual mailboxes, orders, held cards, benefits, transactions, return cases, refund observations, or source-coverage reconciliations in Family OS.

## Maximum automation currently available

| Workflow | What runs automatically | What remains owner work / not available |
| --- | --- | --- |
| Amazon order email | After owner OAuth, explicit opt-in, clean malware scan, and supported message template, a persistent worker can create an idempotent encrypted **pending review candidate** with field provenance. | It does not establish source completeness, create a canonical order automatically, decide keep/return/exchange, infer missing delivery/deadline/eligibility/method facts, or submit a merchant action. One-time Amazon archive import requires the owner to obtain and map the archive. |
| Item deadlines | A supported item-specific, explicit “Return by” date can populate a sourced suggestion. | Missing/ambiguous dates remain unknown and need evidence/owner review. No generic return window is applied. |
| Card discovery and benefits | Exact ledger/bonus/benefit calculations and persistence run after sourced facts are entered and confirmed. CSV/OFX imports can reduce transaction re-keying. | No issuer feed, automatic card discovery, automatic benefit catalog source, or live benefit-to-transaction matcher is qualified. Initial held-card and offer/benefit facts still need owner entry and evidence review. |
| Return evidence | A separately opted-in supported message can create a provenance-bound, unverified lifecycle/receipt observation after clean scan. Return case/package workflow, imported artifact display, refund observations, and wallet/bonus reversals are implemented. | No Amazon return-eligibility, carrier-acceptance, issuer-refund, or drop-off feed is qualified. A genuine QR/label must be imported from an owner-authorized source when absent; physical return/drop-off and outcome confirmation remain owner actions. |
| Notifications | The worker can send only a generic deadline notification to an opted-in browser subscription; in-app actions remain the fallback. | No subscription is registered on a real device and no real delivery has been observed. Embedded Codex browser lacks Web Push APIs. |

### Population and effort measurements

- **Live household:** 0 connected mailbox sources; 0 ingested messages; 0 purchase candidates; 0 canonical orders/items; 0 known item deadlines; 0 cards/benefits/bonus matches; 0 return/refund observations; 0 retained evidence files. Coverage is **unknown**, not 0% complete. With no actual source sample, field coverage, matching accuracy, exception rate, and time saved are **not measurable**. Do not claim live automation from the synthetic run.
- **Synthetic parser fixture only:** one constructed confirmation contains two items. The parser filled 8/10 defined item fact fields on the first item and 4/10 on the second (12/20 = 60% of those fixture slots). It extracted the explicit order reference/date/exact total and an explicit first-item delivery and return-by date. It left the second item’s arrival estimate out of delivery facts and kept absent seller/fulfillment/condition, eligibility, and return methods unknown. The result remains `owner_review_required`, `sourceTrust=unverified`, and `coverageStatus=unknown`; it does not create a canonical order. This single fixture measures extraction on that template, **not** population quality or matching accuracy on a mailbox.
- **Owner effort:** actual interaction count cannot be estimated with zero real records. Once connected, supported email candidates reduce repetitive order/item typing, but the owner still reviews each candidate and decides item outcomes; missing fields require evidence or manual review. Card setup and sourced benefit confirmation are still manual. No real-world exception rate or time reduction is available yet.

## Engineering evidence from this audit

- `npm ci`: 157 packages added, 164 audited, zero vulnerabilities.
- Focused unit qualification across wallet math/persistence, independent financial oracles, OAuth, authorization, worker, artifact, backup/restore, notifications, imports, Amazon parsing, return/refund effects: **237 passed, 0 failed, 0 skipped**. The financial oracle suite includes 2,000 generated exact-minor-unit cases.
- Browser qualification covered push settings, Gmail disclosure, Gmail import review/source coverage, and purchase/return/refund flows in Chromium and WebKit desktop and phone-sized profiles. The initial run exposed two stale desktop screenshots that still displayed deferred R1–R3 navigation; functional assertions passed and all mobile assertions passed. Updated only those two desktop baselines, then reran the full matrix: **104/104 passed** across all four browser/viewport projects. Push tests used synthetic browser permission/subscription behavior; no real device delivery was represented.
- `npm audit --omit=dev`: zero vulnerabilities. `python3 tools/check_bundle.py`: pass; all 638 wallet IDs, 971 requirement/test IDs, checksums, and 45 screen contracts remain intact.
- Controlled production restart: `launchctl kickstart -k` on only `com.familyos.private` succeeded; the LaunchAgent returned, worker heartbeat was healthy, and the authenticated owner session still worked.
- Earlier exact-release evidence reproduces and fixes the cross-site OAuth callback regression with `SameSite=Lax`; Secure/HttpOnly, PKCE, one-time state binding, callback session binding, and CSRF boundary remain covered by the release tests. No real provider authorization was made here.

## Sustainable mailbox setup constraint

The current integration screen explicitly says both provider OAuth clients are unconfigured; it sends no connection request. Gmail requires the restricted `gmail.readonly` scope. Google documents that external OAuth projects left in Testing issue Gmail refresh tokens that expire after seven days, and that server storage/transmission of restricted-scope data triggers additional security-assessment requirements unless an applicable exception applies. Microsoft’s delegated `Mail.Read` is available for personal Microsoft accounts but grants read access to the signed-in mailbox, with the connector limited to Inbox polling. Provider selection, app registration, consent, and real authorization are owner-controlled steps; credentials must be entered only into the private owner environment file, never chat or Git.

- [Gmail API scope classifications](https://developers.google.com/workspace/gmail/api/auth/scopes)
- [Google OAuth refresh-token behavior](https://developers.google.com/identity/protocols/oauth2)
- [Google restricted-scope verification and exceptions](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification)
- [Microsoft Graph permissions reference](https://learn.microsoft.com/graph/permissions-reference?view=graph-rest-1.0)

## R0 gate state

The nine finite gates and owner-required actions are in `qualification/r0-status.json`. Private hosting, authentication, supervised runtime, encryption at rest, and synthetic workflows have engineering evidence. Private-network denial from a separate off-tailnet device, household invite/scope checks, real mailbox/card/Amazon/reconciliation data, genuine device notifications, and independent encrypted backup/restore remain unverified. `controlledUseAllowed` remains `false`; the Mac must remain awake and online for continuous work.

Next owner action: connect an **already encrypted** external APFS volume to this Mac. Do not format or erase any device. After it mounts, the operator will inspect the destination identity and free space, set the existing owner-only backup path without displaying secrets, install the scheduled backup, make a non-sensitive archive, restore to a new private location, and verify it. Only then should staged real mailbox/card/order ingestion begin, followed by a second backup/restore containing actual records before normal household use.
