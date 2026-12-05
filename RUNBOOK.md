# Private owner runbook

This runbook covers local installation, service start/stop, key setup, and encrypted offline backup recovery. It does not authorize mailbox or merchant access. Use synthetic data until the owner completes a separate onboarding and authorization step.

## Current R0 production state — 2026-12-05

The exact public `main` release is running on the approved Mac behind private Tailscale HTTPS on port 443; the app remains bound to loopback and requires Family OS authentication. Funnel is disabled. Existing services on 8443 and 8711 returned HTTP 200 with verified TLS after their host migration; 8765 was not changed. The runtime LaunchAgent and worker are healthy after a controlled restart. Keep this host awake and online for polling; automation pauses when it sleeps or is unavailable.

Read-only Tailscale Admin inspection found two accounts in `group:household`, the only grant source. Its existing grant permits all tailnet devices and ports for those accounts. No policy edit was made because narrowing to only the application host/ports could disrupt existing household connections. The exact sanitized grant and negative-test limits are in `evidence/implementation/deployment/r0-acl-inspection-2026-12-05.md`; verify access from the intended iPhone and denial from cellular with Tailscale disabled.

No household mailbox/card/order data exists. Gmail and Outlook OAuth are not configured, and issuer activity/benefit discovery is unavailable. A supported, consented email may create a pending review candidate; it is not a complete order history or an automatic keep/return decision. Coverage remains unknown until actual account/date ranges are reconciled. Do not use real sensitive records until a separate encrypted backup target is mounted and an empty-data archive is restored to a separate private path. After staged real-source import, repeat and inspect a restore before normal household use. No external volume is attached and the backup LaunchAgent is not installed yet. Nothing was formatted or erased.

At onboarding, connect an already-encrypted APFS volume and leave it mounted. First inspect its identity and encryption state, then let the local operator prepare the owner-only destination, install the backup schedule, create a non-sensitive archive, and restore it separately. Do not copy the production URL, account details, or secrets into public notes. Current evidence and gate states: `evidence/implementation/r0-live-automation-audit-2026-12-05.md` and `qualification/r0-status.json`.

## Local malware-scanner prerequisite

Amazon email and archive artifacts stay blocked unless the local scanner reports a clean result from official signatures no older than seven days. On this Mac, the private environment names `/opt/homebrew/bin/clamscan`. The owner LaunchAgent `com.familyos.clamav-update` runs `freshclam` against the installed official mirror every six hours; it writes no log output and does not run while the Mac is asleep. A failed or stale scan is fail-closed.

Check the updater without exposing its output file or environment secrets:

```sh
launchctl print "gui/$(id -u)/com.familyos.clamav-update" | rg 'state =|runs =|last exit code'
clamscan --version
```

The supported scan entry point is `scanWithClamAV`; it scans stdin without a plaintext temporary file or shell and rejects missing, stale, incomplete, or ambiguous scans. Do not mark imports clean from a scanner version string alone.

**Current qualification: not ready for family records or routine household use.** Gmail and Microsoft Graph OAuth are unconfigured; no mailbox, Amazon account, issuer feed, or source inventory has been reconciled. Synthetic tests exercise email ingestion only and do not establish provider access or household coverage. The local ClamAV installation described below was exercised only with synthetic archives on the development workstation. Do not treat this runbook's ability to start the app as live-source, device, alert, restore, or seven-day qualification. The intended use is automated ingestion; archive/CSV upload is only a free fallback, not an acceptable substitute for the unfinished automatic source coverage.

Optional email source settings are `FAMILY_OS_GOOGLE_OAUTH_CLIENT_ID`, `FAMILY_OS_GOOGLE_OAUTH_CLIENT_SECRET`, `FAMILY_OS_GOOGLE_OAUTH_REDIRECT_URI`, `FAMILY_OS_MICROSOFT_OAUTH_CLIENT_ID`, `FAMILY_OS_MICROSOFT_OAUTH_CLIENT_SECRET`, and `FAMILY_OS_MICROSOFT_OAUTH_REDIRECT_URI`. Leave them unset until the household's private origin, provider app registrations, required provider policy reviews, and owner consent flow are ready. Gmail uses `/api/connectors/google-gmail/callback`; Outlook uses `/api/connectors/microsoft-graph/callback`. Mailbox integrations read only after explicit account-holder authorization and remain separate from Amazon and card issuer feeds. They do not establish complete history, eligibility, return method, or refund coverage.

### Provider lifetime and cost gates

Family OS requests only `https://www.googleapis.com/auth/gmail.readonly` for Gmail. Google classifies that permission as a restricted scope. Google also documents that an external OAuth app left in **Testing** receives refresh tokens that expire after seven days, so that mode is not suitable for dependable ongoing polling. Before Gmail onboarding, the owner must review the current personal-use exception and verification/security-assessment requirements, publish/configure the consent project for the intended long-running private use, and confirm refresh behavior. A private host does not itself waive provider policy. See Google's [Gmail scope classifications](https://developers.google.com/workspace/gmail/api/auth/scopes), [OAuth token expiration rules](https://developers.google.com/identity/protocols/oauth2#expiration), and [restricted-scope verification and assessment guidance](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification). If the owner cannot establish a sustainable compliant consent configuration, keep Gmail disconnected and use Outlook if the authorized Amazon mailbox is there; otherwise use a one-time email archive import as a fallback.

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
