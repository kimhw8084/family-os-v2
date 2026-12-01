# Family OS v2 application

Family OS is a private household web application with an installable PWA shell, encrypted SQLite storage, encrypted source artifacts, a local malware-scan gate, owner-scoped wallet records, and persisted order review decisions. The supplied design bundle remains binding; all 971 requirement IDs are retained.

This checkout uses synthetic fixtures only. CSV order import is owner-authorized and manual; scanner failure keeps files blocked. Amazon and mailbox sources are not connected, item coverage is unknown until reconciled with an authorized inventory, and no merchant action is submitted. The current implementation is not a production or household qualification pass: many ID-level requirements, device checks, source coverage, and external deployment gates remain open.

## Owner setup

Follow [RUNBOOK.md](RUNBOOK.md) before installation. Keep the environment file, keys, application data, scanner databases, and encrypted backups outside this checkout. The production start command runs the web app and persistent worker together, binds only to a loopback or private interface, and holds a lock that prevents backup while either service is active.

```sh
FAMILY_OS_ENV_FILE=/absolute/private/path/family-os.env npm run install:private
FAMILY_OS_ENV_FILE=/absolute/private/path/family-os.env npm run start
```

The first-owner bootstrap token and encryption keys are created in separate owner-run operations. The application never collects bank or retailer passwords. PWA install, TLS, actual device access, authorized source setup, backup destination, and seven-day observation require the owner and are not represented by browser-emulation checks.

## Engineering commands

```sh
npm run test:unit
npm run typecheck
npm run test:e2e
npm run build
npm run verify:release
```

Exact requirements, noncompensatory gates, and evidence live under `qualification/`. Engineering qualification and live household qualification are reported separately. A failed release verifier is an open gate, not a waiver.
