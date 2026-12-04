# R0 current-main verification and owner boundary

- **Release source:** `e0e895c060d79709d6040cd17f3c7423c8467082`, `main` (`Handle foreground Tailscale status routes`).
- **Remote:** `git ls-remote origin refs/heads/main` returned the same SHA after push.
- **Host:** macOS 26.6.2, Node v26.13.0. FileVault reports On. No Family OS LaunchAgent or backup LaunchAgent is installed; no Family OS service or route is running.
- **R0 focused safety suite:** `node --experimental-strip-types --test tests/platform/authz-household.test.mjs tests/platform/crypto.test.mjs tests/platform/artifacts.test.mjs tests/platform/backup-restore.test.mjs tests/platform/scheduled-backup.test.mjs tests/platform/macos-launch-agent.test.mjs tests/platform/macos-backup-agent.test.mjs tests/platform/private-launcher.test.mjs tests/platform/private-service.test.mjs tests/platform/worker.test.mjs tests/platform/tailscale-serve.test.mjs` — exit 0, **67 passed / 0 failed / 0 skipped**. Log: `r0-current-main-safety-e0e895c-2026-12-03.log`.
- `npm run auth:schema` — exit 0; pinned Better Auth/passkey schema matches migration 0002. Log: `r0-current-main-auth-schema-e0e895c-2026-12-03.log`.
- `npm run typecheck` — exit 0. Log: `r0-current-main-typecheck-e0e895c-2026-12-03.log`.
- `npm run build` — exit 0; optimized production build completed. Log: `r0-current-main-build-e0e895c-2026-12-03.log`.
- `npm audit --omit=dev` — exit 0; 0 vulnerabilities. Log: `r0-current-main-npm-audit-e0e895c-2026-12-03.log`.
- `python3 tools/check_bundle.py` — exit 0; 638 immutable wallet IDs, 971 unique requirement/test IDs, 45 screen contracts and bundle file checksums verified. Log: `r0-current-main-bundle-check-e0e895c-2026-12-03.log`.
- `git diff --check` and `python3 -m json.tool qualification/r0-status.json` — exit 0 after evidence updates.
- Independent targeted review of the Tailscale foreground/Funnel fix found no remaining concrete R0 blocker: `r0-independent-review-e0e895c-2026-12-03.md`.

## Backup host concurrency regression

The current host-level regression was executed against `002625b6b08adc42d326c2ed2e4f0e64b032fc0b`. The only source changes from that code to `e0e895c` are the Tailscale Serve status guards; backup implementation and tests did not change. With synthetic records and an encrypted APFS sparsebundle, the test held both backup/config locks, raced schedule install/remove and service install/remove, and confirmed all four failed closed. It verified the archive and isolated restore, service recovery and `/login` HTTP 200, then removed both temporary LaunchAgents, detached the volume and deleted the synthetic workspace. It does **not** qualify a physically separate household backup device or owner records.

Host log: `r0-backup-host-concurrency-002625b-2026-12-03.log`. It identifies the exact commit and shows UTC timestamps crossing midnight; the host's local timezone was America/Chicago.

## Tailscale host inspection and change boundary

Read-only inspection of the installed Tailscale app showed private listeners on 8443, 8711 and 8765, HTTPS 443 unused, and no explicit `AllowFunnel` route. The deployment helper now adds Family OS only on unused port 443, checks the loopback login endpoint, refuses a port collision or explicit public Funnel route, and deep-compares the prior Serve configuration after removing only the new 443 listener. No live Tailscale configuration, DNS name, HTTPS certificate, OAuth setting or Family OS service was changed. The owner must pick a non-identifying node name and consent to the public Certificate Transparency hostname disclosure.

## Automation and coverage status

No mailbox, Amazon history, issuer/card feed, owner card, notification endpoint, physical phone, or household record is connected. Therefore there is no defensible household automation coverage percentage or measured manual-time reduction. Synthetic tests demonstrate worker polling, retries and idempotent event handling only. Once the owner authorizes a mailbox, the worker can automatically process supported order/return/refund messages. It cannot access Amazon account history directly; missing messages, actual card facts, item decisions, missing genuine QR/labels, merchant return/drop-off and reconciliation remain owner work. Coverage stays unknown until compared to account-holder history.

## Nine R0 gates — exact remaining work

1. **Private deployment — owner setup:** choose a private origin; rename the Tailscale node to a non-identifying name; enable MagicDNS/HTTPS and accept Certificate Transparency disclosure; install Tailscale on both household phones; install service and verify private-only access.
2. **Persistent runtime — owner setup:** create owner-only environment/data/key paths; install and observe the LaunchAgent and worker heartbeat/restart on the owner configuration.
3. **Encrypted storage/recovery — owner setup:** mount a separate encrypted backup volume, set passphrase/destination, install daily backup, verify a snapshot and restore real household data/artifacts to another private location.
4. **Household auth/sharing — owner setup:** bootstrap the real owner, invite intended members, and verify actual record scopes and revocation.
5. **Wallet core — owner setup:** add actual held cards and owner-confirmed offer, benefit, bonus, renewal and lifecycle terms; retain provenance for source-backed facts.
6. **Email/Amazon coverage — owner setup:** choose a mailbox that receives the relevant Amazon messages, create sustainable read-only OAuth consent, authorize it, map the Amazon account and reconcile message/order history. Amazon has no direct consumer-account adapter; optional Plaid is limited to a verified free Trial and is not required.
7. **Purchase/return/refund — owner setup:** review real item deadlines/evidence, load genuine QR/labels, complete merchant return/drop-off externally, then verify receipt/refund and wallet/bonus/closure effects.
8. **Physical PWA/notifications — owner setup:** install on actual iPhone and Android, verify authenticated touch workflows, enable a consented real push and confirm receipt.
9. **Security/release audit — local engineering complete; owner qualification:** verify the running URL is unreachable off-tailnet and still requires sign-in; complete private-host notification and owner-data recovery checks.

This is engineering evidence only. `qualification/r0-status.json` remains `NOT_READY`, `controlledUseAllowed` remains false, and R1–R3 are outside this active delivery target.

## Verification log SHA-256

```text
f3e4881fcac028e642b417267a0e2e870ab588d221f57bc7ee32ffb37a340289  r0-backup-host-concurrency-002625b-2026-12-03.log
a37a403c1d8148a681f5468b874443f30fe09d4a934ded7d37cb02119294d150  r0-current-main-auth-schema-e0e895c-2026-12-03.log
866622cb324f7512e8032a6283dd3474011cbfaf3dd3ccbe4c16c8b21ea25405  r0-current-main-build-e0e895c-2026-12-03.log
487212cee87df9342f1e658a1ffc5c49f617b83f0691766b8574b9ee6b5414a5  r0-current-main-bundle-check-e0e895c-2026-12-03.log
6d8c5c8f3d7684adb070417bd608d01ae90aa3dc26a65af03ffda4955f38d9a3  r0-current-main-npm-audit-e0e895c-2026-12-03.log
29e9deffb6544f837660492d74faca3e431f6e83baac69d7376f271f5ad8978c  r0-current-main-safety-e0e895c-2026-12-03.log
eeb39a93ffbf40ba068a5a40bfda5043ba6707935e9c6852ae05eace33f3230d  r0-current-main-typecheck-e0e895c-2026-12-03.log
```
