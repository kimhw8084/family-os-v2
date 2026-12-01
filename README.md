# Family OS v2

Family OS is an in-progress, private-first household application for credit-card benefits and purchase, return, and refund workflows. The repository contains the Next.js web/PWA application, SQLite persistence, encrypted source storage, owner-scoped household permissions, background workers, and synthetic engineering fixtures.

## Qualification status

This source snapshot is **not ready for family use with real data**. The exact release verifier currently reports 0 of 971 requirements qualified, 207 implemented but unverified, 764 not started, and 981 release-gate failures. All 638 wallet requirements remain in scope. Gmail, Outlook, Amazon, issuer, and merchant source coverage is not established for any household; return eligibility and refund completeness must not be inferred. Browser emulation is not a real iPhone or Android installation or a private deployment qualification.

Use synthetic fixtures only. Do not enter household financial or retailer data until the engineering release gates and a separate owner-led live qualification pass. No financial or merchant actions are submitted by the application.

## Run locally

Use Node.js 26 (see `.nvmrc`) and follow [RUNBOOK.md](RUNBOOK.md) to provision an owner-controlled private data directory, encryption keys, and a private bind address. Keep secrets, application data, and backups outside the checkout.

```sh
npm ci
npm run typecheck
npm run test:unit
npm run build
```

For a private installation and start, use the scripts and environment requirements in `RUNBOOK.md`. Do not expose the app on a public interface. The PWA shell and browser tests do not qualify real devices, TLS, push delivery, deployment, or source completeness.

## Design and requirements

The supplied design and requirements remain in `design/`, `master/`, `modules/`, and `qualification/`. Requirement IDs are binding; engineering and live household qualification are separate. Source research is included under `evidence/source-research/`; workstation logs, local screenshots, and machine-specific progress files are intentionally not part of this public snapshot.

## Sources and privacy

Supported source adapters are optional and remain disabled until an owner configures and authorizes them. Never store bank or retailer passwords. Do not treat email parsing, a one-time Amazon archive import, a read-only issuer feed, or any individual source as complete household coverage. The app must show unknown or stale status when evidence is incomplete. Manual import is a free fallback, not a substitute for the requested automatic source coverage.

No paid data, API, or hosted service is mandatory. Optional provider terms and account limits must be reviewed by the owner before connection. Synthetic tests do not establish live provider authorization or coverage.
