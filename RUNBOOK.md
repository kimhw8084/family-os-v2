# Private owner runbook

This runbook covers local installation, service start/stop, key setup, and encrypted offline backup recovery. It does not authorize mailbox or merchant access. Use synthetic data until the owner completes a separate onboarding and authorization step.

### v79 Hyatt offer-chain qualification — isolated candidate

Use Node 26.13 or newer. Raw qualification output includes source excerpts; write it to a mode-0600 temporary file and commit only a reviewed aggregate.

```sh
umask 077
rtk proxy /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node tools/qualification/issuer-benefit-representative-sources.mjs --all-in-scope --verify-unchanged-replay > /tmp/family-os-issuer-v79-raw.json 2> /tmp/family-os-issuer-v79.stderr
```

The 2026-12-13 full 240-product run persisted 1,774 benefit drafts, 315 public-source snapshots, and two Hyatt issuer offer reviews in separate encrypted synthetic databases and replayed all 315 successful source captures unchanged. The selected Hyatt pair attempted nine sources, succeeded on seven, and matched 11/23 benefit outlines. It does not establish offer acceptance, personal applicability, overall source precision, or household effort. Sanitized counts are in `evidence/logs/a1-w1-issuer-benefit-coverage-v79-2026-12-13.json`.

### v74 current issuer sweep and Corporate Platinum route check — isolated candidate

Use Node 26.13 or newer. The detailed all-scope JSON may contain public-source excerpts; keep raw output private and commit only the sanitized aggregate under `evidence/logs/`.

```sh
umask 077
rtk proxy /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types tools/qualification/issuer-benefit-representative-sources.mjs --all-in-scope --verify-unchanged-replay > /tmp/family-os-a1-w1-all-catalog-replay-latest.json 2> /tmp/family-os-a1-w1-all-catalog-replay-latest.stderr
```

The 2026-12-13 run persisted 1,774 drafts and 310 source snapshots across 240 encrypted stores, replayed 310/310 successful sources unchanged, and matched 1,094/1,774 benefit outlines. It does not establish source precision, personal applicability, household coverage, or time saved. The sanitized result is `evidence/logs/a1-w1-issuer-source-coverage-all-240-v74-2026-12-13.json`.

```sh
umask 077
rtk proxy /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types tools/qualification/issuer-benefit-representative-sources.mjs us-amex-corporate-platinum --verify-unchanged-replay > /tmp/family-os-amex-corporate-platinum-source-smoke.json 2> /tmp/family-os-amex-corporate-platinum-source-smoke.stderr
```

This selected run now fetches the current exact Corporate Platinum page, persists three benefit drafts, and replays its source unchanged. It is not a full-catalog refresh; personal applicability remains unknown. See `evidence/logs/a1-w1-amex-corporate-platinum-source-route-v74-2026-12-13.json`.

The same command after v75 also acquires the official [Corporate Platinum Benefit Terms](https://www.americanexpress.com/en-us/business/corporate/cards/platinum-card/benefit-terms-assurance-disclosures/) page and replays both product sources. The selected run populated candidates in 22/66 benefit-field slots. The pages do not establish explicit rule-effective dates, expiration, enrollment deadline, or personal applicability. See `evidence/logs/a1-w1-amex-corporate-platinum-benefit-terms-v75-2026-12-13.json`.

### v76 discovered-card cascade integration regression — isolated candidate

```sh
rtk proxy /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types --test --test-name-pattern='authorized transaction card discovery automatically cascades' tests/wallet/issuer-transaction-reconciler.test.mjs
```

The synthetic scenario exercises transaction-sourced card discovery, private benefit and unaccepted bonus review preparation, source acquisition, source-to-benefit projection, and idempotent replay. It does not qualify a live bank connection or source.

## Current R0 production state — 2026-12-06

The exact public `main` release is running on the approved Mac behind private Tailscale HTTPS on port 443; the app remains bound to loopback and requires Family OS authentication. Funnel is disabled. Existing services on 8443 and 8711 returned HTTP 200 with verified TLS after their host migration; their replacement URLs are `https://family-hub.tailnet.invalid:8443/` and `https://family-hub.tailnet.invalid:8711/`. Port 8765 was not changed and is currently only routed under a prior hostname that no longer resolves; it is not verified reachable. The owner account is bootstrapped and the production application/worker are healthy at the latest read-only check (2026-12-06 03:18 America/Chicago), with no queued jobs, no successful source jobs, and no connected OAuth source. Only one household member is active; no family invitations or scoped shares exist. Web Push is configured, but no physical device is subscribed. Keep this host awake and online for polling; automation pauses when it sleeps or is unavailable.

Read-only Tailscale Admin inspection found two accounts in `group:household`, the only grant source. Its existing grant permits all tailnet devices and ports for those accounts. No policy edit was made because narrowing to only the application host/ports could disrupt existing household connections. The exact sanitized grant, the stale 8765 route, and negative-test limits are in `evidence/implementation/deployment/r0-acl-inspection-2026-12-05.md`; verify access from the intended iPhone and denial from cellular with Tailscale disabled.

No household mailbox/card/order data exists. Gmail and Outlook OAuth are not configured, and issuer activity/benefit discovery is unavailable. In the isolated development candidate, supported Gmail orders can be automatically saved as unverified observations without a redundant order-confirmation click when the exact Amazon order reference, item names, unit counts, and evidence provenance are available. Purchase date or price may stay explicitly unknown; any present line-price values must reconcile. Conflicting or incomplete identities remain exceptions. This is not complete order history or an automatic keep/return decision. Owners still choose each item's outcome, and a card-payment link requires owner confirmation. Coverage remains unknown until actual account/date ranges are reconciled. Do not use real sensitive records until a separate encrypted backup target is mounted and an empty-data archive is restored to a separate private path. After staged real-source import, repeat and inspect a restore before normal household use. No external volume is attached and the backup LaunchAgent is not installed yet. Nothing was formatted or erased. The development change has not been deployed to production.

The isolated W1 candidate also reuses exact held-card catalog signup-bonus hints: **187/251** hints meet its strict prefill gate and prepare six of twelve draft controls. Offer dates, current source evidence, source-check date, and account acceptance remain blank. This is pinned community-snapshot coverage only; the owner still verifies terms and the feature is not deployed. Details and evidence: `evidence/implementation/w1-welcome-bonus-hint-prefill-2026-12-06.md`.

The isolated candidate now keeps issuer benefit fields source-bound and effective-dated, persists per-source freshness, suppresses stale prefill, and links an exact unique full issuer refund to its persisted purchase and bonus activity with treatment still unknown. The parser retains separately scoped issuer amounts and avoids treating booking minimums as benefit allowances; three anonymous official-page observations matched only 8/13 catalog headings and established no current account terms. Synthetic checks create 9/9 unknown benefit drafts from one saved catalog card; they do not establish live household source coverage or personalized account terms. The candidate is not deployed. Do not use these fixtures as household records or treat the public catalog as a complete benefit intelligence source. Detailed limits and verification evidence: `evidence/implementation/a1-w1-issuer-freshness-refund-reconciliation-2026-12-07.md` and `evidence/implementation/a1-w1-issuer-source-structure-and-lifecycle-2026-12-07.md`.

The isolated card-discovery candidate also allows one exact product label to be supported by issuer-only names from that same account; a conflicting or ambiguous product label still blocks a proposal. A 4-group synthetic fixture produces 2 exact candidates while retaining 2 exceptions, and the owner still confirms each proposed card. This is not a live discovery rate. Evidence: `evidence/implementation/a1-w1-card-discovery-same-issuer-corroboration-2026-12-07.md`.

An isolated W1 follow-up prepares private benefit review drafts in one action for each saved catalog-matched card. It does not infer applicability or exact terms and is not in production. The current Amex Blue Cash Everyday fixture creates nine unknown drafts from nine public descriptions; one of two citation links is withheld by the private identifier guard. A full snapshot pass found 21/428 official product URLs and 74 citation URLs across 58 products that the unchanged wallet identifier guard must withhold; affected product savings are qualified in all four browser profiles. See `evidence/implementation/w1-benefit-catalog-batch-review-2026-12-06.md` and `evidence/implementation/w1-automation-effort-audit-2026-12-06.md`.

At onboarding, connect an already-encrypted APFS volume and leave it mounted. First inspect its identity and encryption state, then let the local operator prepare the owner-only destination, install the backup schedule, create a non-sensitive archive, and restore it separately. Do not copy the production URL, account details, or secrets into public notes. Current evidence and gate states: `evidence/implementation/r0-live-automation-audit-2026-12-05.md` and `qualification/r0-status.json`.

The authenticated 2026-12-06 check confirms private app access and a current worker heartbeat, but finds no mailbox source, imported message, completed source job, family member, or physical backup volume. The backup LaunchAgent is not loaded. The in-app browser lacks Web Push APIs; a local headless notification smoke check was denied permission before subscription. See `evidence/implementation/deployment/r0-local-recheck-2026-12-06.md`; no R0 gate was promoted. In the isolated candidate, saved-card benefit outlines prefill only the card and title, and one explicit click confirms an exact linked-card credit candidate; account terms, eligibility, and source authorization remain owner-reviewed. See `evidence/implementation/w1-catalog-benefit-prefill-2026-12-06.md`.

## Latest candidate automation qualification — 2026-12-08

The 2026-12-12 A1/W1 candidate extends the background issuer workflow: an exact product match in owner-authorized issuer activity can be saved as a private unconfirmed card draft, then a persistent worker prepares its catalog benefit drafts and product-scoped public-source checks. The synthetic SQLCipher integration created one draft from one exact account group, preserved a separate ambiguous account as an exception, and created no second card on replay. A 137-account fixture completed over two bounded worker ticks; the wallet page can load all source groups in pages of 20. The browser path requires one owner confirmation for the exact held account and keeps personal terms unknown. The source page body in the integration was a local fixture. This candidate is not deployed, source coverage is not live-qualified, and the current household production still has no connected card source. Do not treat the candidate workflow as live card discovery or household savings. See `evidence/implementation/a1-w1-card-discovery-benefit-chain-2026-12-12.md` and its test logs.

The isolated A1/W1 candidate added OnePay CashRewards to its six-product encrypted-SQLite source run. The official canonical terms URL succeeded without relaxing redirect checks; 40/40 synthetic benefit drafts persisted, 36/40 outlines matched at least one public source passage, and 16/18 fetch attempts succeeded. OnePay's card section yielded four rate candidates, membership conditions, merchant constraints, exclusions, and refund-adjustment evidence. Its displayed source-edition date is August 20, 2026, older than the 45-day freshness window at capture, so those candidates are stale; the account effective period and personal applicability remain unknown. These are public-source engineering results, not household coverage, current account terms, or independently verified broad precision. See evidence/implementation/a1-w1-onepay-source-acquisition-and-lifecycle-2026-12-08.md.

The isolated candidate processes a 26-message synthetic Gmail fixture through its SQLite worker path: 11 order-review candidates, 8 automatic order observations, 21 captured order/lifecycle events, 21 clean-scanned artifacts, and 26/26 replay deduplication. In the same authored fixture set, normalized field presence is 174/417 overall (41.7%) and 156/343 (45.5%) among eligible orders. The corpus has no matching canonical orders, so it produces no cross-message matches; a separate order/return test verifies exact return correlation. Parser/oracle agreement is fixture-specific, the estimated 3 order confirmations and 15 item decisions are not measured household effort, and source coverage remains unknown. No real household mailbox or record was used, and this candidate is not running in production. See `evidence/implementation/a1-w1-amazon-persisted-lifecycle-qualification-2026-12-07.md` before interpreting these figures.

## Local malware-scanner prerequisite

Amazon email and archive artifacts stay blocked unless the local scanner reports a clean result from official signatures no older than seven days. On this Mac, the private environment names `/opt/homebrew/bin/clamscan`. The owner LaunchAgent `com.familyos.clamav-update` runs `freshclam` against the installed official mirror every six hours; it writes no log output and does not run while the Mac is asleep. A failed or stale scan is fail-closed.

Check the updater without exposing its output file or environment secrets:

```sh
launchctl print "gui/$(id -u)/com.familyos.clamav-update" | rg 'state =|runs =|last exit code'
clamscan --version
```

The supported scan entry point is `scanWithClamAV`; it scans stdin without a plaintext temporary file or shell and rejects missing, stale, incomplete, or ambiguous scans. Do not mark imports clean from a scanner version string alone.

On 2026-12-06 at 05:34 CST, `freshclam` advanced the daily database from 28202 to 28203 and reported a successful database test. A benign `package.json` smoke scan returned `OK`; the six-hour update LaunchAgent is loaded with last exit code 0. This confirms scanner availability and current signatures, not scanning or qualification of any household evidence. Logs: `evidence/logs/r0-clamav-signature-refresh-2026-12-06.log` and `evidence/logs/r0-clamav-smoke-scan-2026-12-06.log`.

**Current qualification: not ready for family records or routine household use.** Gmail and Microsoft Graph OAuth are unconfigured; no mailbox, Amazon account, issuer feed, or source inventory has been reconciled. Synthetic tests exercise email ingestion only and do not establish provider access or household coverage. The local ClamAV installation described below was exercised only with synthetic archives on the development workstation. Do not treat this runbook's ability to start the app as live-source, device, alert, restore, or seven-day qualification. The intended use is automated ingestion; archive/CSV upload is only a free fallback, not an acceptable substitute for the unfinished automatic source coverage.

Optional email source settings are `FAMILY_OS_GOOGLE_OAUTH_CLIENT_ID`, `FAMILY_OS_GOOGLE_OAUTH_CLIENT_SECRET`, `FAMILY_OS_GOOGLE_OAUTH_REDIRECT_URI`, `FAMILY_OS_MICROSOFT_OAUTH_CLIENT_ID`, `FAMILY_OS_MICROSOFT_OAUTH_CLIENT_SECRET`, and `FAMILY_OS_MICROSOFT_OAUTH_REDIRECT_URI`. Leave them unset until the household's private origin, provider app registrations, required provider policy reviews, and owner consent flow are ready. Gmail uses `/api/connectors/google-gmail/callback`; Outlook uses `/api/connectors/microsoft-graph/callback`. Mailbox integrations read only after explicit account-holder authorization and remain separate from Amazon and card issuer feeds. They do not establish complete history, eligibility, return method, or refund coverage.

### Provider lifetime and cost gates

Family OS requests only `https://www.googleapis.com/auth/gmail.readonly` for Gmail. Google classifies it as restricted, and its approved Gmail uses explicitly include package-delivery status monitoring. Google **Personal mode** is a possible no-cost authorization path for one designated mailbox: the same Google account that owns the Amazon inbox must create the client and is the only account that can authorize it. Personal mode avoids the unverified-app screen and 7-day test-token expiration, but it is a permanent single-account choice. It does **not** by itself establish that this app's processing fits Google's restricted-data policy or qualifies for any security-assessment exception. Confirm the allowed application type, Limited Use conditions, and whether an assessment applies before requesting real mailbox access. If Google or a Workspace administrator blocks access or requires paid review, stop; do not pay or seek a workaround. Do not leave a standard External project in **Testing** for ongoing use: those Gmail refresh tokens expire after seven days. Configure the OAuth redirect URI as the private value of `FAMILY_OS_ORIGIN` followed by `/api/connectors/google-gmail/callback`; enter client values only in the private owner environment, never in Git or chat. See Google's [Personal mode setup and limits](https://support.google.com/cloud/answer/15544987), [Gmail scope classifications](https://developers.google.com/workspace/gmail/api/auth/scopes), [approved Gmail uses and Limited Use policy](https://developers.google.com/workspace/workspace-api-user-data-developer-policy), [OAuth token expiration rules](https://developers.google.com/identity/protocols/oauth2#expiration), and [restricted-scope verification and assessment guidance](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification). If Personal mode is unsuitable, use delegated Outlook `Mail.Read` only when the authorized Amazon mailbox is Outlook; otherwise a one-time email archive is a manual fallback, not ongoing automation.

The optional issuer connection uses Plaid Transactions Production and is prequalified only for an owner-verified free Trial. Plaid's Trial is free for up to 10 Production Items, and Transactions is a monthly subscription product on paid plans. Upgrading while a Transactions item still exists begins billing; do not upgrade or create an item unless the owner confirms the account remains on Trial and has item capacity. Remove the Plaid item before any future paid-plan upgrade unless the owner separately approves that price. Sandbox credentials do not qualify live financial data. See [Plaid Trial limits and billing rules](https://plaid.com/docs/account/billing/) and [Plaid pricing models](https://support.plaid.com/hc/en-us/articles/16194632655895-How-much-does-Plaid-cost-and-what-are-the-pricing-models). No Plaid item or owner mailbox has been connected for this release.

### Amazon automation boundary

The available Amazon path is order/return/refund email recognized from an authorized Gmail or Outlook mailbox, plus owner-selected historical file import. Family OS has no direct Amazon consumer-account adapter. It never stores an Amazon password, signs in to a retailer account, submits a return or refund, or assumes mailbox history is complete. Reconcile visible order coverage against the owner-selected Amazon history range. Real QR codes and return labels must be imported from an owner-authorized source or by the owner from the Amazon return workflow; Return Mode displays genuine imported bytes and does not create them. Keep/return choices and merchant drop-off remain household decisions/actions. Routine transaction logging is not required after sources are connected, but the owner must confirm the initial card inventory and any offer/benefit terms that the authorized financial feed does not supply.

## Private paths and environment

Choose paths on an owner-controlled encrypted volume. Keep them outside the checkout. Create an environment file with mode `0600`, a data directory with mode `0700`, and a distinct key directory with mode `0700`. The environment file is sourced as a shell file and must contain only owner-authored assignments; do not put it in Git.

Required environment assignments:

```sh
FAMILY_OS_DATA_DIR=/absolute/private/path/data
FAMILY_OS_KEY_DIRECTORY=/absolute/private/path/keyring
FAMILY_OS_ACTIVE_KEY_ID=payload-v1
FAMILY_OS_DATABASE_KEY_ID=database-v1
FAMILY_OS_KEY_IDS=payload-v1,database-v1
FAMILY_OS_AUTH_SECRET=owner_generated_stable_secret
FAMILY_OS_ORIGIN=https://private-hostname.example
FAMILY_OS_BACKUP_PASSPHRASE_FILE=/absolute/private/path/backup-passphrase.txt
FAMILY_OS_BACKUP_DIRECTORY=/absolute/path/on/separate-encrypted-volume/FamilyOS
FAMILY_OS_BIND_HOST=127.0.0.1
FAMILY_OS_PORT=3000
```

Set `FAMILY_OS_ORIGIN` to the exact private HTTPS origin used by household devices. The start script accepts loopback, private IPv4, and private IPv6 addresses; it rejects wildcard and public addresses. The default bind is loopback. Do not expose the app on a public interface. If phones need access, bind to an owner-controlled private VPN or LAN address and provide trusted HTTPS at that private origin.

The backup passphrase file must contain one random passphrase of at least 32 bytes and have mode `0600`. Keep it separately from the backup files and the data directory. The stable auth secret and any future OAuth client settings are not embedded in the backup; retain the environment file separately in a private secret manager or encrypted offline copy.

`FAMILY_OS_BACKUP_DIRECTORY` must be an owner-only (`0700`) directory on a separately mounted encrypted volume, outside the app checkout, live data and key directories. Keep the passphrase outside that volume where practical. The scheduled macOS job refuses a same-filesystem destination, symlinked paths, unsafe permissions, and destinations overlapping the checkout or live data.

### Optional private phone access with Tailscale Serve

This owner-operated option keeps Family OS bound to `127.0.0.1` and serves it over HTTPS only to devices on the owner's Tailscale network. It is not configured by installation and is not required when another owner-controlled private HTTPS path is available. Use only a Tailscale Serve route; never enable Funnel, which exposes a service to the public internet. The app's own sign-in remains required.

**Current R0 production state (2026-12-04):** the approved owner Mac is configured with tailnet-only HTTPS Serve on 443. The exact private hostname is provided directly to the owner and is intentionally omitted from this public repository. Existing peer services were verified at replacement URLs on 8443 and 8711; the pre-existing 8765 configuration was left unchanged. Funnel is disabled. The tailnet access policy has not been changed; household-only access and off-tailnet denial still require owner review and verification. Do not rerun the generic route setup below on this production host as routine onboarding.

Before using it, install and sign in to Tailscale on the host and each household phone, enable MagicDNS and HTTPS certificates for the tailnet, and choose a non-identifying host name. Tailscale publishes HTTPS certificate names in Certificate Transparency, a public ledger. The Tailscale documentation describes [Serve HTTPS](https://tailscale.com/docs/reference/tailscale-cli/serve), [enabling HTTPS and its public name disclosure](https://tailscale.com/docs/how-to/set-up-https-certificates), and the [difference between Serve and public Funnel](https://tailscale.com/docs/reference/funnel-vs-sharing).

Set `FAMILY_OS_ORIGIN` in the owner-only environment file to this host's exact `https://<machine>.<tailnet>.ts.net` name. Keep `FAMILY_OS_BIND_HOST=127.0.0.1` and `FAMILY_OS_PORT=3000`. Start Family OS first, then from a second terminal run:

```sh
PATH="/Applications/Tailscale.app/Contents/MacOS:$PATH" \
FAMILY_OS_ENV_FILE=/absolute/private/path/family-os.env npm run serve:private:tailscale
```

On this Mac, the Tailscale app's bundled CLI works, but it is not installed in the default shell `PATH`; keep the prefix above when starting or inspecting Serve from a terminal.

The helper checks the connected node name, local login page, and existing Serve/Funnel configuration. It can add Family OS on unused HTTPS port `443` alongside existing tailnet-only listeners on other ports; it refuses a `443` collision or an explicitly public Funnel route, then verifies that every pre-existing Serve route stayed unchanged. Confirm the resulting origin from a phone with Tailscale connected; then sign in to Family OS. If the helper reports that post-configuration verification failed, inspect `tailscale serve status` before changing anything. To stop the route, first confirm only Family OS uses port `443`, then run `tailscale serve --https=443 off`. Keep the origin and machine name private where practical; the certificate hostname itself is publicly observable.

Create the private directories and files before first run. Then source the environment file only in the current shell when explicitly creating keys:

```sh
umask 077
install -d -m 700 /absolute/private/path
install -m 600 /dev/null /absolute/private/path/family-os.env
install -m 600 /dev/null /absolute/private/path/backup-passphrase.txt
```

Edit those files with an owner-controlled editor. Generate the passphrase into the file without printing it to terminal history or logs.

## Install and provision

Run from the checkout:

```sh
FAMILY_OS_ENV_FILE=/absolute/private/path/family-os.env npm run install:private
set -a
. /absolute/private/path/family-os.env
set +a
FAMILY_OS_KEY_ID="$FAMILY_OS_ACTIVE_KEY_ID" npm run keys:create
FAMILY_OS_KEY_ID="$FAMILY_OS_DATABASE_KEY_ID" npm run keys:create
```

`install:private` checks the Node version, installs the pinned lockfile, checks the auth migration and TypeScript, then builds the app. `keys:create` creates the two random owner-only keys; it refuses to overwrite existing key files. If key creation fails, stop and inspect the path permissions without copying keys into the checkout.

## Start and stop

Start both the web application and persistent worker with:

```sh
FAMILY_OS_ENV_FILE=/absolute/private/path/family-os.env npm run start
```

The launcher creates a private lock, starts both processes, and stops both on `Ctrl+C` or a termination signal. If a process is killed forcibly, check that both processes are stopped before removing a stale `.family-os-running.lock` directory. The web runtime and worker fail closed without the launcher lock. Do not run the worker or Next production server directly.

### Optional supervised macOS service

For a host that will stay awake and logged in, the macOS LaunchAgent can start the same private launcher at login and restart it after a process failure. It runs as the installing user; it does not run before that user logs in or while the host sleeps. Tailscale Serve, provider credentials, and network access are configured separately.

Install from a clean, stable `main` checkout outside Codex worktrees after `install:private` has built the app and the owner data directory and environment file are ready:

```sh
FAMILY_OS_ENV_FILE=/absolute/private/path/family-os.env npm run service:install
npm run service:status
```

The LaunchAgent stores only the environment-file path and a restricted executable search path; it does not copy secrets into the plist. Installation waits for both the private login endpoint and the encrypted worker heartbeat. Check Integrations → Household automation after installation and verify the restart behavior during owner onboarding.

Remove supervision without deleting records, keys, or backups:

```sh
FAMILY_OS_ENV_FILE=/absolute/private/path/family-os.env npm run service:remove
```

Removal unloads the job and waits for the service lock to clear before deleting the LaunchAgent file. If it reports a remaining lock, inspect the web and worker processes before retrying. Use `npm run start` for an owner-controlled foreground session after removal.

If daily backup scheduling is installed, remove it first; service removal refuses to unload the web/worker while the backup agent remains configured. Schedule removal unloads future timer runs, lets any active snapshot finish cleanup, waits for its lock to clear, then removes its plist. Do not terminate the Node backup process or force-detach the backup volume while a run is active.

ClamAV is an optional free local system dependency. Without a recent official signature database, uploads remain encrypted and blocked; there is no fallback that treats an unavailable scan as clean. Set `FAMILY_OS_CLAMSCAN_PATH` only to an owner-installed ClamAV executable. Signature refresh and operating-system package maintenance belong to the owner host.

## Source file retention

In **Inbox → Private import history**, expand **Source file and retention** to mark an original retained or return it to active retention. **Remove source file** is a separate confirmed action. Family OS blocks reads as soon as removal is recorded; the worker removes the encrypted file from active storage and retries if the local volume is unavailable. The immutable checksum and provenance remain for audit. Earlier backups still contain an encrypted copy and can restore the source to an earlier state. Delete those backup copies separately, or reapply the removal after restoring an older backup.

## Encrypted offline backup

For a foreground session, stop Family OS with `Ctrl+C` before a manual backup. If the supervised LaunchAgent is active, unload it first with `npm run service:remove`; backups are refused while the launcher lock exists. Create a backup in an owner-only destination outside the checkout and application data directory:

```sh
install -d -m 700 /absolute/private/path/backups
FAMILY_OS_ENV_FILE=/absolute/private/path/family-os.env npm run backup -- /absolute/private/path/backups/family-os-YYYY-MM-DD.fosb
```

The backup command checkpoints SQLite, checks its integrity and artifact inventory, snapshots the encrypted database, copies encrypted artifact envelopes and the configured key files, then protects the complete stream with AES-256-GCM using a scrypt-derived key. The backup file is created atomically with mode `0600`; existing files are never overwritten. Store at least one copy on a separate owner-controlled encrypted device. The passphrase file is not copied into the backup.

The archive builder stages the encrypted database/artifact envelopes and keyring under the private `FAMILY_OS_DATA_DIR` on the owner-controlled encrypted volume. The isolated scheduled-restore check also uses that volume and removes its temporary restore tree when finished. A power loss can leave a hidden `.family-os-backup-stage-*`, `.family-os-backup-verify-*`, or partial encrypted `.*.fosb.*.tmp` artifact. The next scheduled backup removes only matching owner-only artifacts whose recorded PID is confirmed absent. Keep the data volume encrypted and inspect unknown/reused PIDs before manually moving leftovers.

The offline format and scrypt parameters are versioned in `packages/platform/backup/index.mjs`. Treat both the backup and its passphrase as recovery-critical. Keep the OS encrypted-volume backup as an independent recovery layer.

### Daily scheduled backup on macOS

Keep the host logged in and awake at the chosen schedule time. After the private service is installed and verified, mount the separate encrypted backup volume and add `FAMILY_OS_BACKUP_DIRECTORY` to the owner-only environment file. The scheduler defaults to 03:15 local time; optional `FAMILY_OS_BACKUP_HOUR` and `FAMILY_OS_BACKUP_MINUTE` assignments select another daily time.

```sh
FAMILY_OS_ENV_FILE=/absolute/private/path/family-os.env npm run backup:schedule:install
FAMILY_OS_ENV_FILE=/absolute/private/path/family-os.env npm run backup:schedule:status
```

Each run pauses only the supervised Family OS web/worker launcher, creates an encrypted snapshot, restores it into an isolated temporary directory to verify it, retains the newest 30 scheduled archives, then waits for a healthy app and worker. The private maintenance log is `FAMILY_OS_DATA_DIR/maintenance/backup-scheduler.log`; it records event names, sizes, counts and sanitized error codes only. If backup validation or restore verification fails, the job does not rotate older archives and still tries to restart the service. A missing or unmounted volume causes the backup to fail; it must not be treated as a successful backup. The runner pins and rechecks the mounted directory identity before writing, verifying and pruning; a replaced mountpoint is rejected and an unverified fallback-path archive is removed. Startup is gated for the duration of a valid scheduled backup lock, and a dead-owner lock is reclaimed only after its owner process is confirmed gone. A live backup lock blocks app startup for up to four hours, then startup fails closed with `backup_lock_wait_timeout`; inspect the job before clearing anything.

Remove the schedule without deleting backups or records. The backup runner and all service/schedule LaunchAgent installs and removals use the same private configuration guard. A backup holds it until the snapshot and service recovery finish, so an overlapping change fails closed without unloading either job. If a backup is active, retry after `backup_verified`:

```sh
FAMILY_OS_ENV_FILE=/absolute/private/path/family-os.env npm run backup:schedule:remove
```

Do not store the only backup copy on the same physical device as the application. Mount and unlock the destination before installing the schedule and confirm the first successful snapshot in the maintenance log.

### Scheduled-backup lock recovery

#### Configuration guard

The configuration guard is `$FAMILY_OS_DATA_DIR/.family-os-backup-config.lock` and contains only the owner PID. It is shared by backup runs and LaunchAgent changes. Neither the application nor a manager automatically removes a stale configuration guard; this avoids a check-then-unlink race that could remove a newly acquired live guard. If a command reports `backup_configuration_lock_stale`, inspect the owner before recovery:

1. Read the PID and inspect its command with `ps -p <pid> -o pid=,command=`. If it is a Family OS backup runner or a LaunchAgent manager, leave the guard in place and wait. If the PID is absent or belongs to an unrelated process, confirm there is no Family OS backup runner or install/removal command in progress.
2. Quarantine the stale owner-only file, then retry one operation. Never remove a guard with an active or ambiguous owner.

   ```sh
   install -d -m 700 "$FAMILY_OS_DATA_DIR/maintenance"
   mv "$FAMILY_OS_DATA_DIR/.family-os-backup-config.lock" \
     "$FAMILY_OS_DATA_DIR/maintenance/backup-config-lock-review-$(date -u +%Y%m%dT%H%M%SZ)"
   ```

#### Backup run lock

The backup lock contains only a version, PID and the scheduled script path. A dead owner is reclaimed on the next start. If the startup waiter reports `backup_lock_pid_reused` or `backup_lock_process_unknown`, do not delete the lock while a backup process might still be active.

1. Inspect `launchctl print gui/$(id -u)/com.familyos.private.backup` and the lock metadata at `$FAMILY_OS_DATA_DIR/.family-os-backup-running.lock/owner.json`. Confirm the `pid`, then inspect `ps -p <pid> -o pid=,command=`. The metadata contains no credentials.
2. If the command is the Family OS scheduled backup, leave the lock in place and wait for the private maintenance log to report completion. If it is still alive after the four-hour bound, first check that the volume is mounted, has free space and is responsive. Do not kill a backup that is still making progress.
3. If the PID is reused or process identity is unknown, unload the scheduled agent only if it is still loaded: `launchctl print gui/$(id -u)/com.familyos.private.backup` then, if present, `launchctl bootout gui/$(id -u) "$HOME/Library/LaunchAgents/com.familyos.private.backup.plist"`. Confirm no process command references this checkout's `tools/scheduled-backup.mjs` and no service/worker process is using the same data directory.
4. After confirming the lock owner is absent and no backup is writing, quarantine rather than delete the owner-only lock directory:

   ```sh
   install -d -m 700 "$FAMILY_OS_DATA_DIR/maintenance"
   mv "$FAMILY_OS_DATA_DIR/.family-os-backup-running.lock" \
     "$FAMILY_OS_DATA_DIR/maintenance/backup-lock-review-$(date -u +%Y%m%dT%H%M%SZ)"
   ```

   Then rerun `backup:schedule:remove` and `service:remove` in that order. Do not touch an ambiguous lock or staging directory until process ownership is established. If a verified Family OS backup process is genuinely unresponsive and the owner accepts abandoning that run, send `SIGKILL` only after the checks above; the next start will reclaim its dead-owner lock and the next backup will clean interrupted staging artifacts.

## Restore drill

Restore only to a new, empty private directory. The command authenticates the whole backup before use, verifies every file checksum, validates the keyring, opens the encrypted database, runs SQLite and foreign-key checks, and compares the database artifact inventory with the restored encrypted files.

```sh
FAMILY_OS_ENV_FILE=/absolute/private/path/family-os.env npm run restore -- \
  /absolute/private/path/backups/family-os-YYYY-MM-DD.fosb \
  /absolute/private/path/restored-data
```

After a successful restore, change the environment file so `FAMILY_OS_DATA_DIR` names the restored directory, `FAMILY_OS_KEY_DIRECTORY` names its `keyring` subdirectory, and `FAMILY_OS_KEY_IDS` / active key IDs match the restore output. Confirm the auth secret and origin are correct. Run installation checks, start privately, sign in, and confirm imported records and artifacts through owner review. Keep the original backup unchanged until that exercise succeeds.

### Code and data rollback

If a release causes an operational failure, preserve the current checkout SHA and the live data directory before changing anything. From the stable private checkout, stop the scheduled backup job and app service, then move the local `main` checkout to a previously verified code SHA and rebuild it. This is a private-host rollback only; do not force-push or rewrite GitHub history.

```sh
FAMILY_OS_ENV_FILE=/absolute/private/path/family-os.env npm run backup:schedule:remove
FAMILY_OS_ENV_FILE=/absolute/private/path/family-os.env npm run service:remove
git status --short
git rev-parse HEAD
git reset --hard <previously-verified-code-sha>
npm ci
npm run auth:schema
npm run typecheck
npm run build
```

If data recovery is also needed, restore a verified archive to a new empty private directory. Update the owner environment file to point `FAMILY_OS_DATA_DIR` at that restored directory and `FAMILY_OS_KEY_DIRECTORY` at its `keyring`; preserve the owner auth secret and private origin. Start the app, confirm the worker heartbeat, sign in, and verify expected records and genuine evidence with the owner. Keep the original live directory and backup untouched until recovery is accepted. Reinstall service supervision and the backup schedule only after the recovered app has passed those checks and the separate encrypted volume is mounted.

## Qualification boundary

Browser and WebKit emulation does not qualify real iPhones, Android devices, TLS trust, push delivery, always-on host behavior, live Amazon or bank data, or actual source completeness. Archive/CSV uploads are one-time owner-selected fallbacks, not continuous household ingestion; Gmail polling remains disabled until an owner configures and authorizes it. Do not infer item-specific return windows, eligibility, drop-off methods, or source coverage. Do not submit retailer or financial actions. The runbook must be updated after owner-host, device, source, alert, and seven-day operational qualification.

## Current R0 handoff snapshot — 2026-12-05

The private app and worker are running on the owner Mac behind tailnet-only HTTPS; sign-in is mandatory, the worker heartbeat is healthy, and local ClamAV signatures are current at the last check. The current tailnet rule grants the household group access from all of its devices to all ports. No ACL edit has been applied. Do not broaden access or enable Funnel. See `evidence/implementation/deployment/r0-local-readiness-2026-12-05.md` for all nine current gate statuses and exact remaining work.

No separate encrypted physical backup destination is attached. The next recovery step is owner-only: connect an already-encrypted APFS volume and leave it mounted without formatting or erasing it. Once visible, inspect its identity and permissions, then run the documented non-sensitive archive and isolated restore automatically; do not import actual household data before that passes. After authorized mailbox/card/order records are staged, create and restore the second real-record backup before routine use.

Mailbox authorization is not ready for an actual account; provider client settings are absent. Google's current Gmail policy explicitly lists email-based package-delivery monitoring as an approved use. A no-cost Personal-mode client is a candidate for R0's one designated inbox when its owner creates the client and is the only Google account that will authorize it; it avoids the 7-day Testing token expiry but cannot authorize other household Google accounts. The owner must confirm the mailbox owner is the app creator, review the visible Gmail read-only disclosure, and authorize in the provider's own browser. Do not leave External OAuth in Testing for ongoing use. If Google or the account's Workspace administrator requires additional security review/assessment, stop and do not incur a cost. Keep all credentials out of chat/Git/logs; configure them only in the private owner environment.

An optional Plaid Production Trial connector can poll read-only transaction observations after the owner verifies that this installation is on the free Trial plan and confirms no upgrade. It has a 10-Item limit across the installation, and a consumed slot is not restored by disconnecting. It displays account mask/type and transaction facts and may surface an explicit annual-fee review signal; it does not create a Wallet card, post to the canonical ledger, match benefits, or advance welcome bonuses. The owner must complete Plaid's hosted authentication; code and local tests do not establish trial eligibility or real-source coverage.

Synthetic device tests pass in Chromium/WebKit desktop and phone-sized profiles, but no physical phone is installed or subscribed. Owner iPhone Safari/Tailscale steps and a user-visible notification confirmation are required for device qualification. The owner Mac must stay awake and logged in; worker automation pauses during sleep/offline periods.

### Isolated W1 card-discovery candidate — not deployed

The development branch adds **Matches from issuer activity** to **Wallet → Cards** after a read-only Plaid source is connected. It checks only active credit accounts represented by the latest 100 transaction observations whose source is currently authorized, groups them using an opaque source-account reference, and proposes a public catalog product only for a unique exact account-name match. Revocation removes an observation from discovery immediately; owner-visible historical evidence remains. The owner confirms each held account once; issuer and product fields, available four-digit mask, source provenance, and catalog hints are then filled for the private card record. Ambiguous and unsupported names stay review exceptions. Public fee and benefit facts are estimates/outlines; the UI does not claim account-specific eligibility, accepted bonus terms, benefit usage, or complete source coverage.

This section describes an isolated engineering candidate. It is absent from the currently deployed `main` release, uses synthetic data in its evidence, and does not qualify a household source. Do not enter or synchronize sensitive records until the existing physical-volume and restore gates in `qualification/r0-status.json` pass. Full synthetic measurements are in `evidence/implementation/w1-card-discovery/README.md`.

### Isolated W1 purchase-to-benefit review — not deployed

With an authorized issuer transaction source, the candidate lists repeated posted purchase descriptors by linked card. While adding exact benefit terms, the owner may select one repeated descriptor only after checking it against private terms and confirming the link. Later matching purchases are grouped by benefit and descriptor. Each row prepopulates the merchant, issuer card, gross transaction amount, date, posting state, and source; the owner still enters the benefit amount actually applied and presses **Record use**. Verify benefit eligibility and that amount against the issuer/source record first. An exact merchant match does not prove benefit qualification, enrollment, or amount. Ambiguous benefits are exceptions; revoked source consent removes suggestions. The candidate scans bounded stored issuer observations and cannot claim full provider history. It has only synthetic qualification and is not deployed; see `evidence/implementation/w1-benefit-purchase-matching-2026-12-06.md`. Do not use sensitive household records until physical encrypted backup and separate-location restore pass and source authorization begins.

### Isolated W1 issuer benefit-credit review — not deployed

The development candidate groups only currently authorized, posted negative USD credit-account observations with the same exact statement descriptor on one linked active card. After the owner manually records exact benefit terms from private evidence and confirms that descriptor belongs to that benefit, matching credit observations appear with amount, date and source provenance prefilled. The owner can confirm one exact candidate with a single amount-labelled action. Candidate generation checks every active benefit independent of the displayed page, excludes credits already linked to any benefit, and holds observations matching multiple benefits as exceptions. The write endpoint recomputes current source consent, card and benefit links, exact descriptor, amount, date, competing matches and stable event identity. A retry is idempotent, tampering fails closed, and revocation removes candidates after refresh. This candidate does not infer purchase-to-benefit applicability, cadence or eligibility, does not auto-create benefit terms, scans only bounded locally stored issuer observations (provider history coverage remains unknown), and is not in production. Its synthetic measurements and screenshots are in `evidence/implementation/w1-benefit-credit-matching/README.md` and `evidence/implementation/w1-benefit-global-match-ambiguity-2026-12-06.md`.


### Isolated Gmail return-label evidence — not deployed

The development candidate's Gmail event-evidence consent is v6; existing v5 consent does not authorize return-label/QR attachment retention. With lifecycle-evidence consent, it keeps at most one exact-order named readable-text PDF, PNG QR, or JPEG QR within the 10 MiB cap. PDFs are screened for readable text and sensitive values in the isolated parser. PNG and JPEG QR attachments each need their own append-only opt-in; the bounded permission-limited parser returns only whether a QR was detected. It never returns or retains the QR payload. Images require a clean local malware scan before the original encrypted bytes enter the private evidence store; the original email is discarded. Return Mode can select the clean artifact; the owner still reviews evidence and decides each item/return action. Image-only PDFs and PDF-embedded QR remain unsupported; image text outside a QR is not screened. The candidate does not determine eligibility, infer a generic deadline, choose drop-off, reconcile an issuer refund, or act on a merchant. Unsupported/ambiguous attachments require the existing assisted-import path. This isolated synthetic candidate is not available in stable production; see `evidence/implementation/amazon-automation-measurement/return-label-capture-2026-12-05.md`, `return-qr-png-2026-12-06.md`, and `return-qr-jpeg-2026-12-06.md`.

### Isolated mailbox refund notice review — not deployed

When the current owner-authorized Gmail/Outlook connector captures a clean Amazon refund notice and its active Amazon-account mapping matches one exact imported order with one open refund expectation, the candidate can offer a prefilled merchant-notice review in `/refunds`. Review the unverified amount/date and source, then explicitly record the claim. Do not treat it as money received: `.eml` evidence is accepted for merchant notices only. The notice does not alter posted totals, bonus progress or refund allocation. Reconcile only after importing and owner-confirming separate bank/issuer evidence. Duplicate notices, ambiguous expectations and currency conflicts stay exceptions. This is synthetic-only, undeployed, and does not establish source coverage; see `evidence/implementation/a1-mailbox-refund-review-2026-12-06.md`.

### Isolated W1 recurring credit hint — not deployed

When a saved card has a public catalog outline whose exact description contains one unambiguous recurring statement-credit amount and explicit cadence, selecting **Add name to terms form** also prefills those two editable fields. The narrow parser covers 28 of the pinned 1,760 benefit outlines (16 products). It rejects generic annual wording, multiple competing caps or thresholds, insurance limits, and a $25 taxi credit tied to three monthly transactions. The on-screen snapshot date and source description remain visible; the values are not saved until a later owner submission, and still need exact current issuer evidence, account eligibility, enrollment, and source dates. This is a convenience for review, not live benefit discovery or a confirmed Wallet rule. Synthetic unit/browser evidence and the exact coverage limits are in `evidence/implementation/w1-benefit-term-suggestions-2026-12-06.md`.

### Isolated A1 refund allocation suggestion — not deployed

The candidate's `/refunds` screen may offer a compact **Review** action for a unique exact source-reference refund that matches the expected net amount and currency. Review the expected and posted amounts plus both short references, select the clean imported evidence, verify the association, check the owner-confirmation box, and submit. This records a household allocation only; it does not contact a merchant or issuer. Amount mismatches, ambiguous matches and missing evidence stay manual. This interaction is synthetic-only and is not available on the production release. Qualification evidence and owner-effort measurement are in `evidence/implementation/a1-refund-exact-reference-prefill-2026-12-06/README.md`.

### Isolated A1/W1 automation chain — 2026-12-07

Candidate development is on codex/a1-w1-automation-foundation at the user's qualification checkpoint; it is not installed or deployed. It adds issuer-source term snapshots, automatic safe benefit-credit and bonus-activity persistence, merchant-checked Amazon payment suggestions, and stale return-date evidence clearing. Synthetic qualification and its limits are recorded in evidence/implementation/w1-benefit-credit-matching/README.md. Do not use sensitive household data or mark R0 gates complete based on this branch; production and the owner-dependent recovery/source/device gates remain unchanged.

Issuer term review separately tracks a stale source edition versus a recent fetch. The bounded Chase example captured a stale benefits guide and a product page with an explicit benefit start date; the latter produced amount and eligibility candidates while leaving personal applicability unknown. Point-earning restrictions have their own `rewardExclusions` field so a purchase that earns no points is not misread as an excluded benefit. Treat all public passages as unconfirmed candidates and check source dates, account terms, enrollment, and clean private evidence before confirming anything. See `evidence/implementation/a1-w1-chase-benefit-guide-pdf-2026-12-07.md` and the source/replay logs referenced there.

### Linked issuer-term source qualification — 2026-12-07

The isolated candidate now follows bounded issuer-published terms links from already allowlisted catalog pages and stores each discovered source's parent URL. Do not deploy the candidate or use household records based on these checks. Eight public product pages were sampled read-only; only six returned HTTP 200, three linked pages returned usable HTML, and exact benefit-title matching yielded two passages on one card product with no dated amounts or schedules. The full result and blocked-source limits are in `evidence/implementation/a1-w1-linked-issuer-term-discovery-2026-12-07.md`. Real household source authorization, independent term review, recovery restore, devices and notification delivery remain open R0 qualification work.

### Issuer guide edition freshness — 2026-12-07

In the isolated candidate, distinguish the last successful HTTP fetch from the issuer's explicit edition date. A recent fetch of a guide that is more than 45 days past its stated “in effect/effective as of” date leaves terms backed only by that edition stale, blocks current allowance prefill, and retains source quotes as dated evidence. A source with no stated edition date stays `unknown`; it is not made current by capture time or catalog metadata. The read-only Chase Sapphire Reserve guide fetch matched 13/18 candidate benefit headings, but the `2026-06-11` edition is stale; no current allowance terms or cardholder applicability were qualified. Synthetic persistence/replay and rendered browser evidence are in `evidence/implementation/a1-w1-chase-benefit-guide-pdf-2026-12-07.md`. This candidate is not deployed. Stable production, household data, and R0 gate status remain unchanged.

### Issuer parser v7 cache refresh — candidate maintenance

The isolated candidate parser is `issuer-benefit-intelligence@7`. When this candidate runs against source bytes already captured under v6, its worker reparses the unchanged content hash and updates the private benefit projection once; it does not create a duplicate source revision. Public issuer terms remain unconfirmed, and undated pages do not populate current account facts. Verification is in `evidence/logs/a1-w1-issuer-benefit-v7-full-unit-2026-12-07.log` and `evidence/implementation/a1-w1-issuer-source-structure-and-lifecycle-2026-12-07.md`.

### Isolated Amazon HTML lifecycle item match — not deployed

The A1/W1 candidate may take an unverified ASIN from a fully qualified HTTPS Amazon product link in an authorized return/delivery email only when one explicit item/product label exactly matches the anchor title. The exact mapped order reference is still required. Conflicting or relative links stay unresolved. After the owner chooses “return”, exact item-bound authorization/deadline dates may appear as unverified review candidates. The owner still chooses the item outcome and submits any external return; the connector does not authenticate a sender, infer eligibility or a generic window, or submit a merchant action. This is synthetic engineering evidence only and is unavailable in stable production; see evidence/implementation/a1-w1-amazon-html-lifecycle-2026-12-07.md.

### Source-bound issuer review — isolated candidate, not production

The current `codex/a1-w1-automation-foundation` candidate links an issuer change action to the exact latest allowlisted source snapshot. Replays do not duplicate actions; later revisions re-alert after review; save and completion are atomic. Current conflicting schedules appear as separate dated/source-labeled candidates. Public terms and personalized applicability remain unconfirmed until the owner checks the exact account. The curated source UI fixture populated five values without manual value entry and required three owner actions; this does not measure actual household time saved. Issuer evidence is still sparse (9/13 benefit headings in a three-page public sample, not precision/current-terms coverage) and Amazon's broader synthetic baseline remains 4/7 orders and 42% of fields. Stable production is unchanged; keep all actual-source and financial-data onboarding behind R0 recovery and authorization gates. Full evidence and limits: `evidence/implementation/a1-w1-source-bound-issuer-review-2026-12-07.md`.

### Initial source details and historical quote dates — candidate update

A first fresh, matched, explicitly effective source can raise one private benefit review when it adds previously unrepresented clauses, even when the saved allowance matches. A mismatched exact USD credit amount can also raise a review while incomplete cadence/scope remains unconfirmed. In the evidence disclosure, compare the “latest fetched snapshot” and “earlier captured snapshot” labels and capture dates. Continue to verify the exact card account and evidence before saving. All public issuer facts remain unconfirmed candidates, and no effect reaches stable production. Synthetic qualification and limits: `evidence/implementation/a1-w1-issuer-review-initial-source-detail-and-capture-history-2026-12-07.md`.

### Compound issuer amounts — parser v9 candidate update

When a passage contains multiple dollar amounts or value types, review each source-bound schedule component separately. Parser v9 binds amount, type, cadence, and supported scope to local wording; it does not turn estimated value into an allowance, and mixed types do not get a scalar amount kind. Existing v8 snapshots are eligible for parser-only replay from the retained content hash; this must not create a new source revision. All extracted public terms remain unconfirmed and exact-card applicability remains owner-controlled. Synthetic qualification and coverage limits: `evidence/implementation/a1-w1-issuer-benefit-mixed-amount-binding-2026-12-07.md`.

### Repeat the issuer source-to-persistence check — candidate only

From the A1/W1 checkout, run `/Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node tools/qualification/issuer-benefit-live-source.mjs`. It fetches the allowlisted public Chase Sapphire Reserve page without credentials and processes one synthetic card in an in-memory encrypted database. Exit 0 means all catalog benefit drafts received source projections; it does **not** mean all benefits matched, that page terms are current, or that any household card is eligible. Inspect `sourceCoverage`, `sourceAsOf`, and each field's state in the JSON output. The run stores no household records and does not contact production. Source coverage and limitations are recorded in `evidence/implementation/a1-w1-issuer-benefit-v11-live-persistence-2026-12-07.md`.

### Representative product-scoped issuer sources — isolated candidate

Run `node tools/qualification/issuer-benefit-representative-sources.mjs` under Node 26.13 or newer to qualify the persistent source worker against six synthetic card records and public issuer pages (Chase Sapphire Reserve, Amex Platinum, Citi Strata Premier, Capital One Venture X, Synchrony Verizon Visa, and OnePay CashRewards). The script uses a temporary SQLCipher file-backed database for each product, closes/reopens it before encrypted wallet readback, captures SHA-256 identifiers for successful issuer sources, submits no financial or merchant action, and removes the temporary directory after each product. It reports source matches, source failures, structured field evidence, stale/unknown counts, and draft persistence. Treat a passage match as unconfirmed source evidence, not complete benefit terms, owner applicability, a live household result, or a broad precision score. Parser v18 and the durable source-readback run are recorded in `evidence/implementation/a1-w1-issuer-benefit-section-scope-2026-12-11.md` and `evidence/logs/a1-w1-six-issuer-source-run-v12-2026-12-11.json`.

### Issuer transaction source corrections — isolated candidate

When the same issuer observation ID receives revised fields, the candidate reconciler updates only records whose saved wallet fingerprint still matches its previous projection. Version-scoped command IDs permit source corrections to revert safely. If the worker stops after writing a wallet revision but before saving its projection checkpoint, the next pass repairs the checkpoint only when the record exactly matches the newly derived source value. If a record diverged, the worker preserves it and creates an owner review action, `Review changed bank match`. If an observation is pending, unauthorized, removed, or no longer uniquely attributable, its automatic benefit-use/bonus projection is revised or archived and the exception stays visible. Do not treat automated bonus activity as eligible spend. This behavior is covered with synthetic SQLite observations only; verify actual household source freshness and transaction coverage during authorized onboarding. Migration and evidence: `packages/platform/db/migrations/0048_issuer_transaction_reconcile_projections.sql` and `evidence/implementation/a1-w1-issuer-transaction-source-revisions-2026-12-08.md`.

### Latest parser v18 source qualification

The actual OnePay source encodes its seven exclusions as unnumbered HTML list rows and includes numeric apostrophe entities. Parser v17 handled those rows and limited shared terms to the CashRewards program outline. Parser v18 now scopes all structured fields to the named benefit, retains identical clauses repeated under distinct HTML benefit headings, and recognizes “renews” language. The current six-product run persisted 40/40 synthetic benefit drafts after closing/reopening encrypted file-backed SQLite, matched 32/40 outlines, and fetched 16/18 source requests successfully. These counts are not a precision/recall measure. Current field candidate sparsity (127/680 slots), stale terms (49 field states), two failed Chase sources, and unknown personal applicability (40/40) are recorded in `evidence/implementation/a1-w1-issuer-benefit-section-scope-2026-12-11.md` and `evidence/logs/a1-w1-six-issuer-source-run-v12-2026-12-11.json`.

### Parser v20 and current FlexPerks source qualification — isolated candidate

The worker now includes the exact official U.S. Bank FlexPerks Travel Rewards FAQ and Program Rules URLs. They are bound to the discontinued FlexPerks Travel Rewards product, not U.S. Bank generally or another card. The parser maps “Airline Allowance” to the card's award-ticket incidental-reimbursement benefit, preserves its $25 candidate and per-round-trip award-ticket scope, and retains source channel restrictions. Neither page exposes an issuer edition date in the fetched material; the schedule remains an unknown-effective-date candidate, and account applicability remains unknown. The 16-product run uses synthetic pre-created cards, one temporary encrypted SQLCipher database per product, close/reopen readback, then removal of temporary database and key. It records 82/82 persisted drafts, 42/82 passage matches, **248 candidate values** (not field slots; the previous 16.8% slot-coverage description was incorrect), 54 stale field states, two failed Chase acquisitions, and 82/82 unknown applicability. Passage matches are not independent precision/recall. See the corrected v22 field-slot measure and expanded sample in `evidence/implementation/a1-w1-issuer-benefit-intelligence-v22-2026-12-11.md` and `evidence/logs/a1-w1-issuer-source-coverage-v22-2026-12-11.json`.

Run from the candidate checkout with Node 26.13 or newer:

```sh
/Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node tools/qualification/issuer-benefit-representative-sources.mjs
```

This fetches only exact public URLs in the allowlist, uses synthetic held cards, submits no financial or merchant action, and writes no household record. It does not establish current or personalized terms. Before real sensitive records are imported, require owner source authorization and the separate-location backup/recovery gate. These candidate results do not change stable production.

### v22 source boundary, edition precision, and persistence qualification — isolated candidate

The issuer worker prepares unknown private benefit drafts after an owner-authorized catalog card appears and then polls the exact product-relevant allowlisted sources. The 17-product run persisted and read back 87/87 drafts through encrypted file-backed SQLCipher after close/reopen; 48/87 benefit outlines matched at least one passage, and two Chase URLs failed. All 87 personal applicability states are unknown. The corrected field measure is 156/1,566 candidate-bearing slots (9.96%), with 272 candidate values and 1,410 slots without a candidate; do not confuse candidate values with populated field slots. The catalog source inventory has URL candidates for 237/247 benefit products and no candidate for 10; the sample does not establish complete catalog coverage, parser precision/recall, actual household source coverage, or time saved. See `evidence/implementation/a1-w1-issuer-benefit-intelligence-v22-2026-12-11.md`.

### Exact Amazon order updates — isolated A1/W1 candidate

On the candidate, later authorized email evidence with the same exact Amazon order reference can fill a missing date, total, currency, or item fact on an undecided pending automatic observation. It preserves the first source evidence and does not create another canonical order. Different populated facts, ambiguous line-item identity, or updates after owner confirmation create an exception for review. A newly observed explicit return date remains unverified and creates a review cue, never a countdown by itself. A return message can be associated with an order/item, but the owner still chooses keep/return and no merchant action is submitted. Synthetic measurement and the three-message fixture are in `evidence/implementation/a1-w1-amazon-order-update-reconciliation-2026-12-11.md`; actual mailbox coverage and household effort remain unknown, and this candidate change is not in stable production.

### v23 source-projection privacy correction and current sample — candidate only

The v23 issuer parser redacts long numeric sequences from extracted clause values before wallet persistence, preserves explicit dates, and withholds the original quote when it contains a long numeric identifier. Existing v22 snapshots are reparsed from the same stored source bytes. The representative-source runner uses 18 synthetic held cards and temporary encrypted SQLCipher databases; it closes and reopens each database before reporting persisted benefit projections. Latest result: 96/96 drafts persisted and projected; 50/96 benefit outlines have a passage match; 34 of 36 source requests succeeded. Two Chase URLs failed. The catalog inventory has product-relevant URL candidates for 238/247 benefit-bearing products, not verified source coverage; the run samples only 18. Across 1,728 structured benefit-field slots, 159 (9.20%) have candidates and 1,569 do not. All personal applicability remains unknown. These counts do not establish precision/recall, current terms, household outcomes, or time saved. See `evidence/implementation/a1-w1-issuer-benefit-intelligence-v23-2026-12-11.md` and `evidence/logs/a1-w1-issuer-source-coverage-v23-2026-12-11.json`. Do not deploy from this evidence; stable production and all R0 gates remain unchanged.

### v24 ICBC source, snapshot URL guard, and current sample — candidate only

The representative-source runner now includes the official ICBC Premier Visa Signature card listing, pinned only to that product. Its bullet-prefixed concierge line matches one catalog benefit. The page has no explicit edition/effective date; the candidate remains unconfirmed and personal applicability is unknown. Wallet persistence permits a numeric URL only beneath issuer-term data when the referenced encrypted snapshot verifies the exact URL and exact product; arbitrary or fabricated numeric URLs remain blocked. Current result: 19 synthetic cards, 97/97 drafts persisted after SQLCipher close/reopen and projected, 51/97 outline passage matches, 35 successful source acquisitions and two failed Chase URLs. The catalog inventory has allowlisted URL candidates for 239/247 benefit-bearing products and no candidate for eight; this run samples 19. Candidate fields occupy 159/1,746 slots (9.11%). All 97 personal applicability values remain unknown. These counts do not establish precision/recall, current terms, household outcomes, or time saved. See `evidence/implementation/a1-w1-issuer-benefit-intelligence-v24-2026-12-11.md` and `evidence/logs/a1-w1-issuer-source-coverage-v24-2026-12-11.json`. Do not deploy from this evidence; stable production and all R0 gates remain unchanged.

### v26 card-level reward intelligence — isolated candidate only

Run `/Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node tools/qualification/issuer-benefit-representative-sources.mjs` from the A1/W1 checkout. It uses 19 synthetic cards, fetches only exact public allowlisted issuer URLs, persists into temporary encrypted SQLCipher databases, and closes/reopens each database before readback. Inspect `cardRewardProgramCoverage`, `structuredFieldCoverage`, `sourceCoverage[].failedSources`, and each product's `cardRewardReconciliation`. Current evidence has 36 fresh comparable rate candidates and zero explicit rate effective dates; card applicability is unknown throughout. A parser candidate or successful exit does not establish current terms, eligibility, source completeness, or household earnings. No rate candidate may feed a household calculation until evidence is effective, resolved, and qualified for that exact account. Logs/report: `evidence/logs/a1-w1-card-reward-intelligence-source-qualification-2026-12-12.json` and `evidence/implementation/a1-w1-card-reward-intelligence-2026-12-12.md`. This is candidate engineering evidence only; do not deploy from it or start sensitive household use without the separate R0 gates.

### v35 issuer benefit and promotion candidates — isolated candidate only

The latest parser is `issuer-benefit-intelligence@35`. Rerun the exact 19-card representative-source qualification with `/Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node tools/qualification/issuer-benefit-representative-sources.mjs`. It uses synthetic cards and temporary encrypted SQLCipher databases, closing and reopening each database before readback. Current evidence: 97/97 drafts persisted, 59/97 benefit outlines matched source passages, 37 source fetches succeeded and two Chase requests failed; 250/2,037 structured benefit slots contain candidates; 0/40 fresh comparable reward rates have explicit effective dates; and all 97 personalized applicability decisions remain unknown. For the exact BOH product source, inspect the 50% capped promotion separately from base reward rates; a statement-period month is not an exact day. Its 3×/2×/1× category multipliers do not establish a per-dollar basis. The five benefit drafts persist automatically, but no household eligibility or time saved is qualified. Do not use these public source candidates in household calculations or treat this synthetic run as source coverage.

### v36 durable Amazon worker chain — isolated candidate only

Measure the current 26-message synthetic order fixture with `/Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node tools/measure-amazon-automation.mjs`. It reports parser candidates, exact labelled facts, automatic-observation eligibility, field presence, owner decisions and explicit exceptions; no value is confirmed and source coverage stays unknown. To repeat file-backed SQLCipher persistence, process-restart and replay qualification, run `/Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types --test --test-name-pattern='A1-GMAIL-LIFECYCLE-FIXTURE-DB-01' tests/platform/gmail-oauth.test.mjs`. The fixture stores 26 messages in an encrypted database, reopens it, rebuilds the worker, and replays. It does not claim real Gmail coverage; event messages without an exact canonical order remain unlinked. Current logs and scope: `evidence/logs/a1-w1-amazon-automation-current-candidate-2026-12-12.json` and `evidence/implementation/a1-w1-amazon-automation-cross-persistence-v36-2026-12-12.md`.

### v37 exact-order Return Mode and source-date regressions — isolated candidate only

Use the pinned Node runtime rather than the machine's default `node`: `/Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node`. Run the complete suite with `/Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types --test`. The exact-order HTML/update/return/QR workflow, strict effective dates, opt-in PNG/JPEG evidence, and parser timeout bounds are in `tests/platform/gmail-oauth.test.mjs`, `tests/wallet/issuer-benefit-intelligence.test.mjs`, `tests/importers/importers.test.mjs`, and `tests/platform/parser-process.test.mjs`. Expected synthetic lifecycle evidence: one order; six facts enriched; one exact-order QR artifact retained encrypted; two database restarts; four replay duplicates suppressed without rescanning; zero routine field-entry actions; one owner disposition; source coverage unknown; external actions false. The event remains unverified.

For release checks, run `npm run build` before `npm run typecheck` (do not run them concurrently because Next regenerates `.next/types`); then `python3 tools/check_bundle.py` and `npm run release:scope:check`. Full test evidence is `evidence/logs/a1-w1-full-unit-v37-node26-2026-12-12.log`; implementation and remaining source/household limits are in `evidence/implementation/a1-w1-r0-automation-safety-qualification-v37-2026-12-12.md`. These checks do not qualify live household automation, backup recovery, phones, notifications, or real source coverage.

### v38 automatic welcome-bonus references — isolated candidate only

The automatic issuer-benefit preparation worker can create an encrypted, replay-safe estimated welcome-bonus reference from a recognized card's supported community catalog hint. The candidate deliberately has no issuer evidence, personalized terms, account start/end dates, or owner confirmation. Its public catalog snapshot date and duration are hints only. To rerun the file-backed persistence/deduplication checks, use the pinned runtime: `/Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types --test tests/wallet/catalog-bonus-automation.test.mjs`. For strict normalization across the pinned catalog, run `/Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types --test tests/wallet/bonus-catalog-hints.test.mjs`. Browser interaction/screenshot evidence is in `tests/e2e/wallet-bonus-catalog-hints.spec.ts` and `evidence/logs/a1-w1-bonus-candidate-e2e-v38-2026-12-12.log`. This improves synthetic preparation only; it does not qualify actual held-card discovery, an accepted issuer offer, household source coverage, or time saved. Do not enable sensitive household use on these results.

### v39 URL-less catalog references — isolated candidate only

The sanitized product projection may have no safe issuer URL. If the community reward hint otherwise normalizes, the worker can still store an estimated reference with a null product link; the UI states the link is missing. It remains unconfirmed and has no offer evidence or account dates. Use `evidence/logs/a1-w1-bonus-candidate-e2e-v39-2026-12-12.log` and `evidence/screens/wallet-bonus-reference-no-issuer-url-*2026-12-12.png` for the desktop/mobile rendered flow. Correct production-shaped snapshot count: 184/251 references, of which 11 have no safe issuer link; the prior 187 count was an invalid test-fixture measurement. See `evidence/implementation/a1-w1-bonus-reference-coverage-and-source-link-correction-v39-2026-12-12.md`. No real source or household qualification is implied.

The SQLCipher integration starts from a synthetic authorized exact account-name observation, exercises private issuer card discovery, hands the resulting card to the catalog-preparation worker, and closes/reopens/replays the database. It creates a reviewable estimated reference without a general product URL and verifies no account dates or issuer offer citation are inferred. Owner card confirmation and accepted-offer verification remain explicit decisions; neither is represented as a live household action.

### v42 issuer term extraction and return-date regression — isolated candidate only

The latest report `evidence/logs/a1-w1-issuer-source-representative-v42-2026-12-12.json` is sanitized: it contains coverage aggregates, not captured source text. The 19-card run creates synthetic card records and encrypted temporary SQLCipher databases, closes/reopens them before readback, and prepares source-backed benefit candidates. If you rerun `tools/qualification/issuer-benefit-representative-sources.mjs`, keep raw output in `/tmp`, produce a sanitized aggregate report, then remove the raw output. Public-source passage matches and catalog URL candidates are not verified coverage or account terms.

Use `/Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node` for qualification. The current Node 26.13 unit result is 616/616, and `npm run build` must precede `npm run typecheck`. To rerun the edited return-date conflict and adjacent flows in all browsers, run `/Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node tools/run-e2e.mjs tests/e2e/purchase-returns.spec.mjs --project=chromium-desktop --project=webkit-desktop --project=chromium-mobile --project=webkit-mobile --grep=PR071`. The test scrolls to the checkbox after filling an input because headless iPhone WebKit keeps a reduced layout viewport when it models the software keyboard. The checkbox still uses a normal native pointer interaction; no force click is used.

Latest scoped checks: exact merchant/payment matcher 5/5; card-to-benefit preparation E2E 8/8; refreshed return-date flow 24/24; frozen bundle 638 wallet IDs / 971 requirements; release scope R1=794, R2=142, R3=35. Full logs and limitations are in `evidence/implementation/a1-w1-issuer-benefit-intelligence-v42-2026-12-12.md`. Stable production stays unchanged; use synthetic data only until owner authorization and staged recovery qualification.

### v46 official benefit source qualification — isolated candidate only

Run the public issuer source worker only with synthetic product accounts, from this A1/W1 checkout, using the pinned runtime `/Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node`. The qualification command is:

```sh
rtk /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node tools/qualification/issuer-benefit-representative-sources.mjs > /tmp/familyos-a1-w1-issuer-benefits-raw.json
```

The raw report contains public source excerpts. Keep it outside the checkout, do not attach it to a release, and summarize only counts/statuses in a sanitized report. The v46 sanitized aggregate is `evidence/logs/a1-w1-issuer-benefit-official-lifecycle-v46-2026-12-12.json`; implementation limits are in `evidence/implementation/a1-w1-official-benefit-intelligence-lifecycle-v46-2026-12-12.md`. The run covers only two synthetic products and current public source fetches; it reopens each encrypted temporary database before readback. It is not actual card discovery, account applicability, independent parser accuracy, or household time saved.

The current result is 26 persisted/projected drafts, zero scripted record-creation actions from seeded cards, 26 applicability decisions left for an owner, and no elapsed-time baseline. It identifies one failed obsolete Chase Preferred URL. Do not use the five undated reward-rate candidates in any household calculation. Do not replace unknown/stale terms with fetched-at dates. After changing implementation, run the full unit suite, then optimized build, then post-build typecheck; run `python3 tools/check_bundle.py` and `npm run release:scope:check`. The current evidence logs are `a1-w1-unit-v42-2026-12-12.log`, `a1-w1-build-v42-2026-12-12.log`, `a1-w1-typecheck-v43-2026-12-12.log`, `a1-w1-bundle-v42-2026-12-12.log`, and `a1-w1-release-scope-v42-2026-12-12.log`. Stable production remains unchanged, and all 971 IDs remain preserved.

### v47 representative issuer-source sweep — isolated candidate only

The expanded run reused the script's exact product-ID allowlist and the two new supported consumer products:

```sh
rtk /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node tools/qualification/issuer-benefit-representative-sources.mjs us-chase-sapphire-reserve us-chase-ritz-carlton-rewards us-icbc-us-premier-visa-signature us-amex-platinum us-citi-strata-premier us-capital-one-venture-x us-synchrony-verizon-visa us-synchrony-walmart-onepay-cashrewards us-barclays-holland-america-line-rewards-visa us-barclays-priceline-vip-rewards-visa us-barclays-rci-elite-rewards-world-mastercard us-barclays-wyndham-rewards-earner us-barclays-wyndham-rewards-earner-plus us-cb2-visa-signature us-crate-and-barrel-visa-signature us-td-aeroplan-visa-signature us-us-bank-altitude-reserve us-us-bank-flexperks-travel-rewards us-usaa-rewards-visa-signature us-amex-gold us-chase-sapphire-preferred > /tmp/familyos-a1-w1-issuer-benefits-21-raw.json
```

The raw JSON contains source excerpts; retain it only in a private temporary location and do not commit, attach or publish it. Sanitized aggregate: `evidence/logs/a1-w1-issuer-benefit-broad-v47-2026-12-12.json`. The 21 synthetic SQLCipher databases closed/reopened before readback; 130/130 drafts persisted and projected. Current evidence: 44/51 public-source attempts succeeded; 423/2,730 sampled field slots have candidates; 39/44 source snapshots have no explicit edition date; all 45 fresh comparable reward rates are undated; one same-source reward variant remains unresolved. Passage matches do not establish accuracy. Zero fixture interactions only describe preseeded synthetic cards; personal applicability remains unknown for all 130 drafts and elapsed-time savings was not measured. Do not use these data in household calculations or change the production release from this evidence.

### v48 Amex Gold split-heading rewards — isolated candidate only

Parser `issuer-benefit-intelligence@43` parses the exact Amex Gold product page's five category multipliers, explicit 1X base tier and split-row annual spend caps. It stores the two cap values in integer minor units, excludes unrelated promotional text, does not infer a per-dollar denominator, and leaves currentness/applicability unknown. Run the focused parser regression with:

```sh
rtk /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types --test --test-name-pattern='Amex Gold split|Sapphire Preferred source sections|shared terms page|A1-ISSUER-SOURCE-EXACT-PRODUCT' tests/wallet/issuer-benefit-intelligence.test.mjs tests/wallet/card-catalog.test.mjs
```

The final full-suite and release evidence is `a1-w1-unit-v43-2026-12-12.log`, `a1-w1-build-v43-2026-12-12.log`, `a1-w1-typecheck-v44-2026-12-12.log`, `a1-w1-bundle-v43-2026-12-12.log`, `a1-w1-release-scope-v43-2026-12-12.log`, and the sanitized 21-product report `a1-w1-issuer-benefit-broad-v48-2026-12-12.json`. Reward source conflict/unresolved-tier screens passed all four Chromium/WebKit desktop/mobile profiles: `a1-w1-gold-reward-e2e-v43-2026-12-12.log`. Source dates remain unknown; do not calculate household rewards from these rates. Keep stable production unchanged.

### v41 issuer benefit source qualification — isolated candidate

Use Node 26.13.0 for the representative public-source persistence run. Keep its raw JSON output in `/tmp` because it contains captured source excerpts; the committed v41 summary at `evidence/logs/a1-w1-issuer-source-representative-v41-2026-12-12.json` contains aggregate coverage only. It covers 19 synthetic product accounts and does not establish household source authorization, account applicability, parser precision, or savings. Re-run the parser and persisted date-scope tests with `/Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types --test --test-name-pattern='rule-specific date|separate eligibility clause' tests/wallet/issuer-benefit-intelligence.test.mjs`. Do not treat candidate URLs or passage matches as confirmed financial terms.


### v49 Chase source and broad issuer coverage — isolated candidate only

Parser is `issuer-benefit-intelligence@44`. Run the complete representative source sweep only with synthetic product accounts, keeping the raw output (which includes public-source passages) outside the checkout:

```sh
rtk /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node tools/qualification/issuer-benefit-representative-sources.mjs > /tmp/familyos-issuer-broad-v49-raw.json
```

The sanitized aggregate is `evidence/logs/a1-w1-issuer-benefit-broad-v49-2026-12-12.json`. Focused source/parser tests:

```sh
rtk /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types --test tests/wallet/issuer-benefit-intelligence.test.mjs
```

This 21-product run closes/reopens all 21 encrypted temporary databases before readback. It recorded 42/42 successful source attempts and persisted all 130 prepared benefit drafts. It has candidate values in 408/2,730 benefit-field slots; only 5/42 snapshots carry an explicit edition date. Seven catalog benefit products have no allowlisted source candidate. The 42 comparable reward-rate candidates remain undated and household applicability is unknown; no calculations may use them. The 0 manual creation actions and 0 owner interactions describe preseeded synthetic cards only; elapsed time saved is not measured. The runner attributes outcomes from persisted worker source-state rows, not raw redirect-request indexes. The full Node 26.13 suite passes 623/623 with zero skips, the optimized build and post-build typecheck pass (`evidence/logs/a1-w1-unit-v44-2026-12-12.log`, `evidence/logs/a1-w1-build-v44-2026-12-12.log`, `evidence/logs/a1-w1-typecheck-v44-2026-12-12.log`); frozen-bundle verification and the 971 release-scope map pass (`evidence/logs/a1-w1-bundle-v44-2026-12-12.log`, `evidence/logs/a1-w1-release-scope-v44-2026-12-12.log`). These checks do not qualify real household automation or production use; stable production and R0 remain unchanged.

### v51 catalog evidence scope — isolated candidate only

Products with archived-only issuer pages or a successor-generation mismatch remain searchable, but their benefit/fee/reward/bonus hints and current snapshot dates are withheld. Seven such rows are source-scoped out; the remaining 240 benefit-bearing catalog products have at least one allowlisted candidate URL. This is candidate inventory, not acquired coverage. Current 21-product sample: 408/2,730 structured fields have candidates, 67 stale, only 5/42 sources have edition dates, and all 42 comparable reward candidates lack effective dates and applicability. Do not use them in household calculations. The sanitized report and limitations are `evidence/logs/a1-w1-issuer-benefit-broad-v51-2026-12-12.json` and `evidence/implementation/a1-w1-catalog-source-scope-v51-2026-12-12.md`.

The final local engineering checks for this candidate are recorded in `a1-w1-unit-v53-2026-12-12.log` (625/625), `a1-w1-build-v53-2026-12-12.log`, `a1-w1-typecheck-v53-2026-12-12.log`, `a1-w1-bundle-v53-2026-12-12.log` (638 wallet / 971 total), and `a1-w1-release-scope-v53-2026-12-12.log` (R1=794, R2=142, R3=35). Card-catalog browser results are 32/32 and focused source-scope cases 8/8 across Chromium/WebKit desktop/mobile. These synthetic/public-source checks do not establish household usability or benefit accuracy. Keep stable production unchanged and wait for owner recovery/source authorization before staged real-data qualification.

### v59 exact issuer redirect verification — isolated candidate

Re-run the worker's tracking-redirect and product-scope cases:

```sh
rtk /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types --test --test-name-pattern='verified issuer tracking redirects|exact USAA tracking redirect|source redirects follow only the pinned' tests/wallet/issuer-benefit-intelligence.test.mjs
```

For the all-product engineering run, keep the raw JSON outside the checkout because it contains captured public-source excerpts:

```sh
umask 077
rtk /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node tools/qualification/issuer-benefit-representative-sources.mjs --all-in-scope > /tmp/familyos-issuer-all-in-scope-raw.json
```

The sanitized committed result is `evidence/logs/a1-w1-issuer-benefit-all-in-scope-v59-2026-12-12.json`. It covers synthetic cards only. Current metrics are 289/332 source attempts, 1,766/1,766 draft records persisted across 240 encrypted database reopen/readbacks, 1,049 passage candidates (not precision), and 2,699/37,086 structured fields with candidates. Only 1/258 fresh comparable reward-rate candidates is explicitly dated; 257 are undated, four source variants unresolved, and applicability remains unknown. Remove the raw `/tmp` file after inspection. Never represent this run as authorized household coverage or live financial advice.

The date-conflict browser regression runs all four mobile/desktop Chromium/WebKit profiles:

```sh
rtk /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node tools/run-e2e.mjs tests/e2e/purchase-returns.spec.mjs --grep='refreshed source conflict clears stale prefilled evidence' --project=chromium-desktop --project=webkit-desktop --project=chromium-mobile --project=webkit-mobile
```

Results are in `evidence/logs/a1-w1-return-conflict-e2e-v58-2026-12-12.log`. Exact merchant payment matching is covered by `tests/purchases/payment-suggestion.test.mjs`; direct return candidate state tests are in `tests/purchases/return-date-draft.test.mjs`. Full final verification: `a1-w1-unit-v59-2026-12-12.log`, `a1-w1-build-v58-2026-12-12.log`, `a1-w1-typecheck-v58-2026-12-12.log`, `a1-w1-bundle-v58-2026-12-12.log`, and `a1-w1-release-scope-v58-2026-12-12.log`. Stable production and R0 statuses remain unchanged; continue staged real-data qualification only after owner recovery and source authorization.

### v60 current issuer source qualification — isolated candidate only

Re-run all currently in-scope benefit products using only public official sources and synthetic cards. Raw output contains public-source excerpts; keep it under a private temporary directory and remove it after review:

```sh
umask 077
rtk /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node tools/qualification/issuer-benefit-representative-sources.mjs --all-in-scope > /tmp/familyos-issuer-all-in-scope-raw.json
```

The committed sanitized report is `evidence/logs/a1-w1-issuer-benefit-all-in-scope-v60-2026-12-12.json`. It measures 291/331 source attempts, 1,766 benefit drafts persisted through 240 encrypted database close/reopens, and 2,729/37,086 structured fields with candidates (7.36%). Passage candidates are not adjudicated accuracy. Six of 291 sources have an edition date; one has an explicit effective date. Only 2/257 fresh comparable earning rates are dated; four source variants remain unresolved, and all personal applicability is unknown. The sanitized report lists the per-product failure codes without storing source URLs or excerpts.

The three exact Bank of America alias tests run in the v60 unit suite (`a1-w1-unit-v60-2026-12-12.log`). Final build/type/bundle/scope logs are `a1-w1-build-v60-2026-12-12.log`, `a1-w1-typecheck-v60-2026-12-12.log`, `a1-w1-bundle-v60-2026-12-12.log`, and `a1-w1-release-scope-v60-2026-12-12.log`. Keep stable production unchanged; actual household source authorization, backup recovery and owner qualification are still required before live financial data is used.

### v61 worker fan-out and Amazon evidence

The focused fan-out and source-to-card-to-benefit persistence regressions are:

```sh
rtk /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --test --test-name-pattern='A1-AUTOMATION-FANOUT-01' tests/platform/worker.test.mjs
rtk /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --test --test-name-pattern='PLAID-LINK-SYNC-01' tests/platform/plaid-transactions.test.mjs
rtk /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --test --test-name-pattern='A1-GMAIL-LIFECYCLE-FIXTURE-DB-01|A1-GMAIL-HTML-ASIN-RETURN-01' tests/platform/gmail-oauth.test.mjs
```

The 26-case parser evaluation is in `evidence/logs/a1-w1-amazon-automation-evaluation-v61-2026-12-12.json`; it is synthetic and explicitly reports unknown source coverage. It records 8/12 automatic order candidates, 4 exception orders, 41.73% value population (all unverified), 3 expected order confirmations and 15 owner keep/return decisions. The database worker fixture verifies 26/26 replay deduplication; the exact-order lifecycle fixture separately verifies one order update, six additional fields, unverified return evidence, encrypted QR retention and two encrypted DB restarts. Do not combine these fixtures into a claim of live household accuracy or coverage.

Final v61 verification logs: `a1-w1-unit-v61-2026-12-12.log`, `a1-w1-build-v61-2026-12-12.log`, `a1-w1-typecheck-v61-2026-12-12.log`, `a1-w1-bundle-v61-2026-12-12.log`, and `a1-w1-release-scope-v61-2026-12-12.log`. Stable production and R0 gate status are unchanged; actual-source authorization and recovery qualification remain necessary.

### v62 worker-prepared payment recommendations — candidate only

Run the persisted qualification and rendered flow with isolated synthetic data:

```sh
rtk /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types --test --test-name-pattern='A1-AUTOMATION-PAYMENT-01' tests/purchases/payment-allocation-repository.test.mjs
rtk /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node tools/run-e2e.mjs tests/e2e/purchase-returns.spec.mjs --grep='T-PL042 / CX001 / CX002' --project=chromium-desktop --project=chromium-mobile
```

The encrypted repository test covers exact unique persistence, owner-only reads, a second matching order changing both recommendations to ambiguity, no auto-created allocation, replay no-op and a date-bounded cardholder evidence change withdrawing both recommendations. The UI captures the prepared recommendation before the owner attestation, then verifies the confirmed link does not create another Wallet ledger entry. Screens: `evidence/screens/purchase-payment-links-worker-prepared-chromium-desktop.png` and `...-chromium-mobile.png`. Logs: `a1-w1-payment-match-e2e-v62-2026-12-12.log`, `a1-w1-unit-v62-2026-12-12.log`, `a1-w1-build-v62-2026-12-12.log`, `a1-w1-typecheck-v62-2026-12-12.log`, `a1-w1-bundle-v62-2026-12-12.log`, and `a1-w1-release-scope-v62-2026-12-12.log`.

This removes manual exact-card selection and amount entry in a synthetic exact-match case; it still requires order confirmation and the owner's payment/cardholder attestation. It does not qualify a real mailbox or financial source, establish matching precision, or measure household time saved. The latest broad issuer-source limits are recorded in the v60 source report; do not use the undated/unadjudicated benefit candidates as account terms or calculations. Keep the candidate separate from production and R0 remains open.

## Candidate source qualification — v67

Run the public-source engineering sweep with Node 26.13 or newer: `node tools/qualification/issuer-benefit-representative-sources.mjs --all-in-scope`. The qualification uses a synthetic owner per product, an encrypted file-backed database, and public issuer pages; it closes/reopens each database before reading results. Reports must be sanitized to aggregate counts and error codes before committing. It does not use household financial data or establish personal applicability.

Current result: 240 products, 1,766 persisted benefit drafts, 275 successful source snapshots from 327 attempts, and 2,661/37,086 structured field slots with candidates. Preserve unknown/stale/disputed states and keep personal terms unconfirmed. Do not use 238 undated reward rates for time-bound calculations. Keep generic-source redirects blocked. This candidate remains separate from stable production; actual household use still depends on R0 owner/source/recovery/device qualification.

The v68 repeat adds product-scoped failure attribution. It confirms the only remaining redirect blocks are Frontier Business and Attune generic pages; it reports 276 successful snapshots from 328 attempts and 2,675/37,086 candidate-bearing fields. Use `evidence/logs/a1-w1-issuer-benefit-all-in-scope-v68-2026-12-12.json` as the current aggregate report. It contains no raw URLs or retrieved source text. The 240 database close/reopen cycles, zero manual draft-creation actions, and 1,766 remaining applicability decisions are synthetic engineering measurements; they do not establish real owner effort or applicability.

The v70 report supersedes v68: 280/328 attempts persisted, 2,714/37,086 field slots have candidates, and 241/242 fresh comparable reward rates remain undated. The 12 MiB bound captures two current official Bilt PDFs (9.2 and 10.2 MiB) while still rejecting responses above the limit. Three generic issuer routes and Capital One's mixed-product JSON page model remain fail-closed. Report: `evidence/logs/a1-w1-issuer-benefit-all-in-scope-v70-2026-12-12.json`. Do not treat the increase in source candidates as an applicability or precision pass.


### v63 benefit effective-date propagation and current limits — candidate only

The worker preserves explicitly observed, unambiguous effective dates from the same product-specific benefit/source snapshot when they are stated separately from its amount schedules. A disputed or absent date stays absent. The regression persists current $130/$140 source candidates through SQLCipher and checks desktop/mobile review behavior in Chromium and WebKit. Focused logs are `a1-w1-effective-schedule-persistence-unit-v43-2026-12-12.log`, `a1-w1-effective-schedule-candidates-e2e-v43-2026-12-12.log`, and `a1-w1-return-conflict-e2e-v63-2026-12-12.log`.

The refreshed all-in-scope report is `evidence/logs/a1-w1-issuer-benefit-all-in-scope-v63-2026-12-12.json`. It closes/reopens 240 synthetic encrypted databases and reads 1,766/1,766 prepared drafts. Only 2,666/37,086 benefit-field slots have candidates; 248/250 fresh comparable reward rates lack dates and none of the candidate rule groups is corroborated. Every personal applicability decision remains unknown. Raw public-source excerpts and URLs were omitted from the committed report; the mode-restricted temporary raw file was removed after aggregation. Do not use these terms in personal calculations or describe this as live household coverage.

Amazon evidence remains separate: the 26-case synthetic evaluation qualifies 8/12 order cases for automatic observation and preserves four conflict/incomplete/unsupported exceptions, with 174/417 normalized fields populated but unverified. Three order confirmations and 15 keep/return decisions remain. Full verification logs are `a1-w1-unit-v63-2026-12-12.log`, `a1-w1-build-v63-2026-12-12.log`, `a1-w1-typecheck-v63-2026-12-12.log`, `a1-w1-bundle-v63-2026-12-12.log`, and `a1-w1-release-scope-v63-2026-12-12.log`. Stable production and R0 gates remain unchanged; source authorization, actual records, physical recovery, device/notification proof, and measured household effort remain outstanding.

### v91 product-wide issuer snapshot projection — isolated candidate only

The issuer worker caches public terms by exact issuer/product/source identity. After acquisition, the candidate projects those terms into every active private account holding that exact supported card product. New benefit drafts reuse a persisted snapshot as soon as they are prepared. Personalized eligibility stays unknown, each benefit action stays tied to its private record, and no issuer fetch or source candidate submits a merchant or financial action.

Re-run the focused database regression and the rendered desktop/mobile wallet checks with Node 26.13:

```sh
rtk proxy /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types --test tests/wallet/issuer-benefit-intelligence.test.mjs
rtk proxy /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node tools/run-e2e.mjs --project=chromium-desktop --project=webkit-desktop --project=chromium-mobile --project=webkit-mobile tests/e2e/wallet-benefits.spec.mjs tests/e2e/wallet-benefit-catalog-drafts.spec.mjs tests/e2e/wallet-benefit-issuer-candidates.spec.mjs
```

Logs are `evidence/logs/a1-w1-issuer-benefit-unit-v83-2026-12-12.log`, `evidence/logs/a1-w1-wallet-benefit-e2e-v89-2026-12-12.log`, `evidence/logs/a1-w1-unit-v91-2026-12-12.log`, `evidence/logs/a1-w1-typecheck-v90-2026-12-12.log`, `evidence/logs/a1-w1-build-v91-2026-12-12.log`, `evidence/logs/a1-w1-bundle-v90-2026-12-12.log`, and `evidence/logs/a1-w1-release-scope-v90-2026-12-12.log`. The sanitized v76 summary (`evidence/logs/a1-w1-issuer-benefit-coverage-summary-v76-2026-12-12.json`) reports only 7.33% candidate-bearing structured benefit fields; it is public-source synthetic evidence, not an actual household qualification. Stable production and R0 statuses are unchanged; controlled use remains disallowed until the actual owner recovery, source, household, return/refund, device, notification, and private-boundary checks pass.

### v92 freshness regression

The issuer worker's multi-account test now also verifies that an unavailable refresh after the 45-day freshness window retains historical evidence while projecting `stale` to each held-card account. Re-run with:

```sh
rtk proxy /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types --test tests/wallet/issuer-benefit-intelligence.test.mjs
rtk proxy /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types --test
```

Evidence: `evidence/logs/a1-w1-issuer-benefit-unit-v92-2026-12-12.log` and `evidence/logs/a1-w1-unit-v92-2026-12-12.log`. The full suite passed 645/645, zero skipped. No live mailbox, issuer-account, Amazon, backup, phone, or notification qualification is implied.

### v93 Wyndham issuer candidate recheck

This command contacts only pinned public issuer/co-brand sources and writes engineering evidence using a synthetic encrypted in-memory household fixture. It creates no live owner records and does not confirm applicability:

```sh
rtk proxy /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types tools/qualification/issuer-benefit-representative-sources.mjs us-barclays-wyndham-rewards-earner-business > evidence/logs/a1-w1-wyndham-file-backed-qualification-v50-2026-12-12.json
rtk proxy /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types --test tests/wallet/issuer-benefit-intelligence.test.mjs tests/wallet/card-catalog.test.mjs tests/purchases/payment-suggestion.test.mjs tests/purchases/return-date-draft.test.mjs
rtk proxy /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types --test
```

The v93 run passed 650/650 unit tests and 40/40 wallet benefit browser cases across Chromium/WebKit desktop/mobile; build, typecheck, bundle, and scope checks passed. The targeted source run closed and reopened its encrypted file-backed SQLite database before readback. See `evidence/implementation/a1-w1-issuer-benefit-wyndham-source-v93-2026-12-12.md` and `evidence/logs/a1-w1-*-v93-2026-12-12.log`. This is public-source engineering qualification only. Keep every undated schedule candidate and personal applicability unknown, and do not deploy these candidate changes before the actual R0 qualification.

The all-scope source qualification is reproducible with:

```sh
rtk proxy /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types tools/qualification/issuer-benefit-representative-sources.mjs --all-in-scope
```

Its full local JSON includes public-source evidence excerpts. Publish the sanitized aggregate `evidence/logs/a1-w1-issuer-benefit-coverage-summary-v93-2026-12-12.json` for coverage reporting; do not describe the 7.24% candidate-bearing field coverage as complete or owner-qualified.

### Parser v52 source-edition regression

Reproduce the live Wyndham terms edition capture with:

```sh
rtk proxy /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node tools/qualification/issuer-benefit-representative-sources.mjs us-barclays-wyndham-rewards-earner-business
rtk proxy /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types --test tests/wallet/issuer-benefit-intelligence.test.mjs
```

The committed sanitized result is `evidence/logs/a1-w1-wyndham-file-backed-qualification-v52-2026-12-12.json`. The fetch uses four pinned public source candidates and synthetic card data in an encrypted file-backed SQLite database that is closed/reopened before readback. The page edition date is `2026-10-29`; this is source freshness evidence only. Keep benefit-wide dates and all 11 personalized applicability states unknown. The targeted run does not qualify broad issuer coverage, live household data, or time saved.

The v52 all-scope refresh is recorded in `evidence/logs/a1-w1-issuer-benefit-coverage-summary-v52-2026-12-12.json`: 302/333 public source attempts, 1,068/1,774 matched benefit outlines, 2,813/39,028 candidate-bearing structured fields (7.21%), and 1,774 unknown personal applicability states. This supersedes v93 as the latest measurement, not as proof of coverage improvement. Full detailed output includes public source text and must remain local; publish only the sanitized aggregate.

### Parser v62 cadence/renewal and source coverage recheck

Run the exact Disney product through its public pinned source using a synthetic account. The command emits full public-source evidence, so keep it in a private temporary path and publish only the sanitized aggregate:

```sh
rtk proxy /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types tools/qualification/issuer-benefit-representative-sources.mjs us-chase-disney-inspire > /tmp/family-os-disney-source-v62.json 2> /tmp/family-os-disney-source-v62.stderr.log
rtk proxy /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types tools/qualification/issuer-benefit-representative-sources.mjs --all-in-scope > /tmp/family-os-issuer-all-scope-v62.json 2> /tmp/family-os-issuer-all-scope-v62.stderr.log
rtk proxy /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types --test
rtk proxy npm run typecheck
rtk proxy npm run build
rtk proxy python3 tools/check_bundle.py
rtk proxy npm run release:scope:check
```

The current sanitized report is `evidence/logs/a1-w1-issuer-benefit-coverage-summary-v62-2026-12-12.json`. It excludes public source URLs and excerpts. Current measurement: 301/332 persisted source attempts; 1,102/1,774 matched outlines; 2,876/39,028 candidate-bearing fields (7.37%), 45 stale; 2/254 fresh comparable reward candidates explicitly dated; four variants unresolved; zero corroborated rule groups; and 1,774 unknown personalized applicability decisions. This is engineering evidence only. Do not use synthetic candidates as confirmed household terms or claim source coverage/time savings from fixtures.

### Parser v64 exact-product public-source qualification and replay

Run this focused source check with the supported Node runtime. It uses a synthetic card and encrypted temporary database, closes/reopens the database before reading records, then repeats an unchanged public fetch and verifies one snapshot and one draft remain. Full source payload output is written outside the repository; publish only the sanitized result.

```sh
rtk proxy /opt/homebrew/opt/node@26/bin/node tools/qualification/issuer-benefit-representative-sources.mjs us-amex-everyday-preferred --verify-unchanged-replay > /tmp/family-os-amex-source-v64.json
rtk proxy /opt/homebrew/opt/node@26/bin/node --experimental-strip-types --test tests/wallet/issuer-benefit-intelligence.test.mjs tests/purchases/payment-suggestion.test.mjs tests/wallet/issuer-transaction-reconciler.test.mjs tests/wallet/issuer-bonus-candidates.test.mjs tests/wallet/catalog-bonus-automation.test.mjs tests/purchases/automatic-observations.test.mjs tests/purchases/refund-wallet-effects.test.mjs tests/purchases/return-date-draft.test.mjs
```

The current sanitized result is `evidence/logs/a1-w1-amex-mr-source-persistence-v64-2026-12-12.json`. Source edition month and fetch freshness do not establish a rule-effective date. Card rate candidates and account eligibility remain unselected/unknown until exact terms and owner applicability are supported. The source-mismatch attempt is an explicit failed-closed exception. This is one product's engineering qualification, not household source coverage or time savings.

### A1/W1 official acquisition-offer candidate checks

Run these focused candidate checks on the isolated branch. The worker test uses temporary encrypted SQLite and synthetic issuer HTML; the browser test uses the isolated synthetic E2E account. These checks do not authorize household source use or production rollout.

```sh
rtk proxy /opt/homebrew/opt/node@26/bin/node --experimental-strip-types --test tests/wallet/catalog-bonus-automation.test.mjs
rtk proxy /opt/homebrew/opt/node@26/bin/node --experimental-strip-types --test --test-name-pattern='Disney Inspire official sections|issuer welcome offer intelligence|Capital One official benefit summaries' tests/wallet/issuer-benefit-intelligence.test.mjs
rtk proxy /opt/homebrew/opt/node@26/bin/node tools/run-e2e.mjs tests/e2e/wallet-bonus-catalog-hints.spec.ts
rtk npm run typecheck
rtk npm run build
rtk npm run release:scope:check
rtk proxy python3 tools/check_bundle.py
rtk proxy /opt/homebrew/opt/node@26/bin/node --experimental-strip-types tools/qualification/issuer-benefit-representative-sources.mjs us-chase-disney-inspire us-amex-gold --verify-unchanged-replay
```

The source command uses temporary synthetic cards and current allowlisted public issuer pages. Unchanged replay captures and replays each successful source's request/redirect sequence, verifies request URL identity, and checks that each sequence is fully consumed. The current selected public sample found no public welcome offers and is not a catalog coverage measure. The worker creates or enriches only an unconfirmed review candidate. Public values cannot establish account acceptance, offer-window dates, spending eligibility, or bonus progress. Browser evidence and limits are recorded in `evidence/implementation/a1-w1-official-acquisition-offer-chain-2026-12-12.md` and sanitized aggregate `evidence/logs/a1-w1-official-acquisition-public-sample-2026-12-12.json`.

### v73 Citi co-brand canonical route requalification — isolated candidate

```sh
umask 077
rtk proxy /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types tools/qualification/issuer-benefit-representative-sources.mjs us-citi-aadvantage-executive us-citi-aadvantage-mileup --verify-unchanged-replay > /tmp/family-os-citi-aadvantage-source-smoke.json 2> /tmp/family-os-citi-aadvantage-source-smoke.stderr
```

The last focused run acquired 3/3 sources, persisted 17 synthetic benefit drafts and one public offer review candidate, and replayed all 3 sources unchanged. Treat 13/17 outline passage matches as source candidates only; product applicability and source edition dates remain unknown. This does not refresh all-catalog coverage or household effort.

### v73 all-catalog source replay qualification — isolated candidate

Use Node 26.13 or newer; retain raw output privately because detailed JSON contains public-source excerpts. The committed aggregate contains counts only.

```sh
umask 077
rtk proxy /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types tools/qualification/issuer-benefit-representative-sources.mjs --all-in-scope --verify-unchanged-replay > /tmp/family-os-issuer-all-scope-replay.json 2> /tmp/family-os-issuer-all-scope-replay.stderr
rtk proxy /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types --test tests/wallet/issuer-transaction-reconciler.test.mjs tests/wallet/catalog-bonus-automation.test.mjs tests/purchases/automatic-observations.test.mjs tests/purchases/payment-allocation-repository.test.mjs tests/purchases/refund-wallet-effects.test.mjs tests/purchases/return-date-draft.test.mjs tests/purchases/payment-suggestion.test.mjs
rtk proxy /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types --test
rtk proxy python3 tools/check_bundle.py
rtk proxy python3 tools/generate-release-scope.py --check
```

For aggregate-only inspection, read `evidence/logs/a1-w1-issuer-all-catalog-replay-v73-2026-12-13.json`. Successful-source replay is not a source-currentness or completeness check. Products without a successful source are counted separately. The 22-field instrumented denominator includes possibly non-applicable fields; candidate-bearing slot percentage is not semantic recall. Synthetic drafts and zero owner interactions do not measure household effort. No R0 gate or production release changes from this qualification.

### Conflict-safe issuer offer review, 2026-12-12

Re-run the scoped synthetic workflow on Node 26.13 or newer:

```sh
rtk proxy /opt/homebrew/opt/node@26/bin/node --experimental-strip-types --test tests/wallet/catalog-bonus-automation.test.mjs
rtk proxy /opt/homebrew/opt/node@26/bin/node --experimental-strip-types --test --test-name-pattern='Disney Inspire official sections|issuer welcome offer intelligence|issuer welcome offer dates|Capital One official benefit summaries' tests/wallet/issuer-benefit-intelligence.test.mjs
rtk proxy env FAMILY_OS_E2E_ARTIFACT_TAG=issuer-offer-review /opt/homebrew/opt/node@26/bin/node tools/run-e2e.mjs tests/e2e/wallet-bonus-catalog-hints.spec.ts
rtk proxy env PATH=/opt/homebrew/opt/node@26/bin:$PATH npm run typecheck
rtk proxy env PATH=/opt/homebrew/opt/node@26/bin:$PATH NEXT_TELEMETRY_DISABLED=1 npm run build
rtk proxy python3 tools/check_bundle.py
rtk proxy python3 tools/generate-release-scope.py --check
```

### A1/W1 exact benefit-purchase review chain

On the isolated candidate, verify the worker-to-inbox path with a synthetic encrypted issuer fixture. It confirms that exact posted merchant matches create one grouped private review task, the task opens the matching benefit workflow, and each transaction still requires the owner to confirm any actual applied amount. It does not authorize a live issuer source or deployment.

```sh
rtk proxy /opt/homebrew/opt/node@26/bin/node --experimental-strip-types --test tests/wallet/issuer-transaction-reconciler.test.mjs tests/platform/action-center.test.mjs
rtk proxy /opt/homebrew/opt/node@26/bin/node tools/run-e2e.mjs tests/e2e/wallet-benefit-issuer-candidates.spec.mjs --grep='posted owner-configured' --workers=1
```

Rendered evidence and the exact Node 26.13 command/results are in `evidence/implementation/a1-w1-purchase-benefit-review-inbox-2026-12-13.md` and `evidence/logs/a1-w1-benefit-purchase-review-e2e-2026-12-13.log`.

The conflict fixture verifies that separately captured 60,000-point/$4,000 and 75,000-point/$6,000 candidates remain unresolved after encrypted persistence and replay; neither is entered as accepted account terms. The UI presents community hints as unverified references, and does not fill the personal confirmation checkbox. These synthetic checks do not qualify household coverage, source precision, or savings. Latest logs and screenshots are under `evidence/logs/a1-w1-official-offer-*-final-2026-12-12.log` and `evidence/screens/wallet-bonus-*-candidate-*`.

### v75 issuer source identity and all-catalog replay

Run on Node 26.13 or newer from the isolated A1/W1 candidate. The raw output contains public-source excerpts; keep it under `/tmp` and publish only the sanitized aggregate.

```sh
rtk proxy zsh -fc 'umask 077; /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types tools/qualification/issuer-benefit-representative-sources.mjs --all-in-scope --verify-unchanged-replay > /tmp/family-os-issuer-catalog-v75.json 2> /tmp/family-os-issuer-catalog-v75.stderr.log'
rtk proxy /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types --test
rtk npm run typecheck
rtk npm run build
rtk proxy python3 tools/check_bundle.py
rtk npm run release:scope:check
```

The current sanitized output is `evidence/logs/a1-w1-issuer-benefit-all-catalog-v75-2026-12-13.json`; the implementation note records its exact limits. The persisted `last_content_sha256` selects the current source revision even when captures tie on timestamp. A public source capture or parsed schedule is not an effective date unless the issuer states that date; do not treat the all-catalog candidate-bearing-slot percentage as semantic coverage, accuracy, or household eligibility.


### v76 capped cash-back tiers and all-catalog source replay

Run on Node 26.13 or newer from the isolated A1/W1 candidate. Keep captured public text only in the private temporary output; publish the sanitized aggregate.

```sh
rtk proxy zsh -fc 'umask 077; /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types tools/qualification/issuer-benefit-representative-sources.mjs --all-in-scope --verify-unchanged-replay > /tmp/family-os-issuer-catalog-v76.json 2> /tmp/family-os-issuer-catalog-v76.stderr.log'
rtk proxy /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types --test
rtk npm run typecheck
rtk npm run build
rtk proxy python3 tools/check_bundle.py
rtk npm run release:scope:check
```

The sanitized output is `evidence/logs/a1-w1-issuer-benefit-all-catalog-v76-2026-12-13.json`; implementation details and limits are in `evidence/implementation/a1-w1-issuer-benefit-source-intelligence-v76-2026-12-13.md`. The report's candidate-bearing-slot ratio is not semantic completeness, the parser does not invent effective dates, and personal applicability stays unknown until separately sourced and owner-qualified.

### v81 selected issuer program-term qualification

Use Node 26.13 or newer from the isolated A1/W1 candidate. The qualification uses synthetic card records and public sources only. Restrict raw output because it contains full public-source clause evidence, then review the emitted counts before publishing it.

```sh
rtk proxy zsh -fc 'umask 077; /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types tools/qualification/issuer-benefit-representative-sources.mjs us-amex-gold us-us-bank-business-altitude-power us-us-bank-business-leverage --verify-unchanged-replay > /tmp/family-os-issuer-selected-v81.json 2> /tmp/family-os-issuer-selected-v81.stderr.log'
rtk /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --experimental-strip-types --test tests/wallet/issuer-benefit-intelligence.test.mjs
rtk /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node tools/run-e2e.mjs --project=chromium-desktop --project=webkit-mobile tests/e2e/wallet-benefit-catalog-drafts.spec.mjs --grep='A1 issuer activation deadlines render as source candidates'
```

The selected output and limits are recorded in `evidence/implementation/a1-w1-issuer-benefit-link-and-program-term-coverage-v81-2026-12-13.md`. All product and account applicability remains unconfirmed without owner evidence. A zero synthetic owner-interaction count is not a household effort metric.

### v82 issuer multiplier tier and replay qualification

Use Node 26.13 or newer from the isolated A1/W1 candidate. The script uses synthetic card records and public official sources; keep its source clauses in a private temporary file.

```sh
rtk proxy zsh -fc 'umask 077; /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node tools/qualification/issuer-benefit-representative-sources.mjs us-amex-gold us-us-bank-business-altitude-power us-us-bank-business-leverage --verify-unchanged-replay > /tmp/family-os-issuer-selected-v82.json 2> /tmp/family-os-issuer-selected-v82.stderr.log'
rtk /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --test tests/wallet/issuer-benefit-intelligence.test.mjs
rtk /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --test tests/wallet/issuer-transaction-reconciler.test.mjs tests/wallet/issuer-benefit-candidates.test.mjs tests/wallet/issuer-bonus-candidates.test.mjs tests/purchases/return-date-draft.test.mjs tests/purchases/payment-suggestion.test.mjs
rtk /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node tools/run-e2e.mjs tests/e2e/wallet-benefit-catalog-drafts.spec.mjs --project=chromium-desktop --project=webkit-mobile
rtk /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node node_modules/typescript/bin/tsc --noEmit -p apps/web/tsconfig.json
rtk python3 tools/check_bundle.py
rtk python3 tools/generate-release-scope.py --check
```

Candidate outputs are in `evidence/logs/*v82-2026-12-13*`; result interpretation and household limitations are in `evidence/implementation/a1-w1-issuer-reward-tier-reconciliation-v82-2026-12-13.md`. The 4X-to-1X schedules remain undated public candidates, not personal rates. The 971-ID mapping and all 638 wallet requirements remain preserved.

### v82 all-in-scope public source coverage and replay

This read-only acquisition run processes 240 supported product scenarios, creates temporary synthetic encrypted databases, and repeats each successful captured request/redirect response sequence to verify unchanged replay. Keep the raw report private because it contains full public-source excerpts; the committed evidence file is a counters-only aggregate with source clauses removed.

```sh
rtk proxy zsh -fc 'umask 077; /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node tools/qualification/issuer-benefit-representative-sources.mjs --all-in-scope --verify-unchanged-replay > /tmp/family-os-issuer-all-v82.json 2> /tmp/family-os-issuer-all-v82.stderr.log'
```

The checked aggregate is `evidence/logs/a1-w1-issuer-benefit-all-catalog-v82-2026-12-13.json`. It records 318/345 source successes, 27 fail-closed routes, 318/318 unchanged replays, 1,108/1,774 benefit-outline matches, and source/field/date limitations. Candidate coverage is not source precision or personal applicability; zero seeded owner interactions are not household-effort evidence.

### v82 integrated worker and purchase lifecycle verification

Run the same-tick worker and persisted lifecycle checks on Node 26.13 or newer:

```sh
rtk /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node --test tests/platform/worker.test.mjs tests/platform/plaid-transactions.test.mjs tests/wallet/issuer-transaction-reconciler.test.mjs tests/wallet/issuer-benefit-intelligence.test.mjs tests/wallet/issuer-benefit-candidates.test.mjs tests/wallet/issuer-bonus-candidates.test.mjs tests/purchases/return-date-draft.test.mjs tests/purchases/payment-suggestion.test.mjs tests/purchases/refund-wallet-effects.test.mjs
rtk /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node tools/run-e2e.mjs tests/e2e/automatic-purchase-observations.spec.ts tests/e2e/purchase-returns.spec.mjs --project=chromium-desktop --project=webkit-mobile --grep='A1 observation:|A1 partial observation:|conflicting exact-item deadline|refreshed source conflict|Return Mode displays|refund projection reverses|refund matching prefills'
rtk /Users/haewonkim/.nvm/versions/node/v26.13.0/bin/node node_modules/typescript/bin/tsc --noEmit -p apps/web/tsconfig.json
rtk python3 tools/check_bundle.py
rtk python3 tools/generate-release-scope.py --check
```

The current results are 170/170 lifecycle tests and 14/14 selected Chromium/WebKit browser cases. The persisted outputs are `evidence/logs/a1-w1-integrated-lifecycle-v82-2026-12-13.log` and `evidence/logs/a1-w1-purchase-cross-module-e2e-v82-2026-12-13.log`. They use synthetic source observations and do not establish household automation coverage or effort savings. The typecheck and optimized build logs are `evidence/logs/a1-w1-typecheck-v82-2026-12-13.log` and `evidence/logs/a1-w1-build-v82-2026-12-13.log`.
