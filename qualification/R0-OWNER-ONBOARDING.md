# R0 owner onboarding and authorization — one consolidated session

**Current state (2026-12-03):** stable production `main` is clean at `e0e895c` and pushed. Exact-main schema, typecheck, production build, 67 focused safety tests, dependency audit, and bundle checks pass. A synthetic encrypted-backup host drill passed and cleaned up its LaunchAgents/data. The Tailscale app is installed and connected; three unrelated tailnet-only routes exist on 8443/8711/8765, port 443 is unused, and no Family OS route or service is installed. The helper preserves those routes and handles foreground sessions. No household data or source authorization exists, and `qualification/r0-status.json` remains `NOT_READY`. Do not enter real data until the owner selects and consents to a private origin and completes this checklist.

## 1. Choose private access

- Choose an existing owner-controlled private HTTPS origin, or use Tailscale Serve on the prepared Mac. If using Tailscale, keep the app bound to `127.0.0.1`, use Serve only, never Funnel, and connect both phones to the tailnet.
- On the [Tailscale DNS admin page](https://login.tailscale.com/admin/dns), enable MagicDNS and HTTPS certificates only after changing the Mac's MagicDNS machine name to a non-identifying value. The certificate hostname is published to the public Certificate Transparency ledger; explicitly accept that disclosure. Tailscale's [HTTPS setup guide](https://tailscale.com/docs/how-to/set-up-https-certificates) describes this exact sequence. Keep Funnel disabled. Set `FAMILY_OS_ORIGIN` to the final `https://` origin before configuring OAuth callbacks.
- Confirm that the origin is inaccessible outside the intended private network and that the Family OS sign-in page remains available.

## 2. Prepare owner-only secrets and start the service

- Follow [RUNBOOK.md](../RUNBOOK.md) to create the environment file outside Git with mode `0600`, private data/key directories with mode `0700`, and a separate backup passphrase file with mode `0600`. Set `FAMILY_OS_BACKUP_DIRECTORY` to an owner-only directory on a separately mounted encrypted volume; the scheduler refuses the live data filesystem and symlinked destinations.
- Use `/Users/haewonkim/FamilyOS-production` as the stable release checkout. First create a valid owner-only `FAMILY_OS_ENV_FILE` with an absolute private `FAMILY_OS_DATA_DIR`, key directory, loopback bind/port, origin and locally generated auth secret. Then sync and install the exact pushed release: `git pull --ff-only origin main` followed by `FAMILY_OS_ENV_FILE=/absolute/private/path/family-os.env npm run install:private`. `install-private.sh` validates and sources that file before it installs dependencies or builds; it fails if the file is absent or invalid. Never place secret values in chat, Git or a transcript.
- Set a random stable auth secret, private origin, loopback bind/port, database and payload key IDs, and OAuth credentials only after provider setup below. Do not send passwords, client secrets, passphrases, or tokens in chat or store them in Git.
- Create the two encryption keys with the runbook commands. Generate a one-time first-owner bootstrap token without displaying it in shell history or logs: `umask 077; openssl rand -hex 32 > "$FAMILY_OS_DATA_DIR/bootstrap.token"; chmod 600 "$FAMILY_OS_DATA_DIR/bootstrap.token"`. On macOS, copy it locally with `pbcopy < "$FAMILY_OS_DATA_DIR/bootstrap.token"`, paste it into `/setup`, and clear the clipboard with `pbcopy </dev/null`; the app consumes the token. Invite household members afterward and set only the intended sharing scopes.
- Install and verify the macOS LaunchAgent with `FAMILY_OS_ENV_FILE=/absolute/private/path/family-os.env npm run service:install`. Then start the optional Tailscale Serve route if selected, using `PATH="/Applications/Tailscale.app/Contents/MacOS:$PATH" FAMILY_OS_ENV_FILE=/absolute/private/path/family-os.env npm run serve:private:tailscale` on this Mac because the bundled CLI is not on the default shell `PATH`. Confirm both the private login route and worker heartbeat before continuing.
- With the encrypted backup volume mounted and the app service healthy, install the daily backup job using `FAMILY_OS_ENV_FILE=/absolute/private/path/family-os.env npm run backup:schedule:install`. Confirm status and the first restore-verified snapshot in `FAMILY_OS_DATA_DIR/maintenance/backup-scheduler.log`.

## 3. Authorize one read-only mailbox and the optional free financial feed

- Select the Gmail or Outlook account that actually receives Amazon confirmations and return/refund messages. Register its OAuth application at the exact origin and callback listed in the runbook; write client credentials to the owner-only environment file and restart the service.
- For Gmail, authorize only the existing read-only `gmail.readonly` scope. Do not rely on an external consent project left in Testing for ongoing polling: Google documents seven-day refresh-token expiry there. Confirm the applicable restricted-scope/personal-use verification and server-data assessment requirements before consent. If the owner cannot establish sustainable authorization, leave Gmail disconnected and choose Outlook if it holds the Amazon messages.
- If using card transaction ingestion, use Plaid only after confirming the account is on its free Trial, that the household has remaining Production Item capacity, and that no paid-plan upgrade will be made. The Trial limit is 10 Production Items; Transactions becomes monthly billed after an upgrade. Otherwise, keep Plaid disconnected and import card statements when needed.
- Authorize through Family OS as the account holder. No retailer, issuer, or mailbox password is entered into the app.

## 4. Reconcile household facts and coverage once

- Add the actual held cards using owner-confirmed issuer/product/last-four/opened/renewal details. Review the benefits, welcome bonuses, payment dates, expiry dates, and any churning history the available sources do not provide. Family OS does not infer missing terms from a card name.
- Let the worker ingest mailbox and transaction events. Compare the imported Amazon orders against the selected mailbox date range and Amazon history export; mark every gap and account explicitly. A connected source does not prove complete history.
- Review item-level return deadlines and eligibility from evidence. Import genuine Amazon return QR codes or labels from an owner-authorized source. Keep/return decisions, actual merchant return submissions, and drop-off remain owner actions; do not enter a guessed date or claim an unsupported drop-off option.
- After source authorization, routine transaction logging is not expected. Initial card/offer confirmation, decision-making, and importing a genuine label when it is not present in email remain owner-assisted tasks.

## 5. Verify the actual family devices, alerts, and recovery

- Install the PWA on the household's actual iPhone and Android devices over the private HTTPS origin. Sign in as the intended members and test scoped sharing, touch navigation, and mobile Return Mode with a genuine imported label.
- Enable notifications on those devices, send a consented test, and confirm actual delivery. Keep undelivered reminders visibly pending; a browser-emulation pass does not count.
- Confirm a scheduled encrypted backup exists on the separate volume, then restore it to a different private location. Confirm the owner, member scopes, cards, source coverage, orders, evidence, and return/refund state after restore.
- Only after every R0 gate passes should the household begin controlled use and the seven-day observation period.

## Automation and limits

Once authorized, the persistent worker polls and retries the selected mailbox and optional Plaid source. Amazon automation uses read-only order/return/refund email and owner-selected imports; Family OS has no direct Amazon consumer-account adapter, does not sign in to Amazon, and does not submit retailer or financial actions. The app keeps coverage unknown until reconciliation and will not manufacture return windows, source completeness, or drop-off eligibility.
