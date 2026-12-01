# P0 OSS and source-data evaluation

Evaluation date: 2026-11-26. No external service account was created and no paid API or service was used. Candidate repositories were cloned to temporary directories outside the application checkout; local app source remained unmodified.

## Wallet/product candidates

| Candidate | Pin / license | Reproduced evidence | Decision and limits |
|---|---|---|---|
| `nociza/crdits` | `6411f8e1cd3795095dffb9e587198cb4e2ed3ba4`; code MIT. Catalog/data/art license must be reviewed separately before reuse. | `npm ci`; `npm test`: 94 unit tests + 2 render tests passed, 0 skips; catalog validates 11 cards; build passed. Node 26.13.0. `npm audit`: 16 findings (1 critical, 4 high, 11 moderate), including a critical React Server Components finding in the locked graph. | Do not adopt whole app/dependencies/data. Useful behavior may be checked as a comparison oracle only; no source data is treated as confirmed household truth. Small project, one-user storage boundary, Vite/Vinext beta, and current dependency findings fail the app's security and maturity gates. |
| `lg/use-your-benefits` | `6d555db34f662b6977e7cefbc0b1acb2ee4f37df`; README states MIT. No root LICENSE file was present at this pin. | Repository/package inspected. It is a static React/Vite browser app with localStorage and data focused on Amex Platinum and Chase Sapphire Reserve; dependency ranges are not fully pinned. No test or build was run because its stated storage and two-product scope fail the household platform boundary. | Reject as runtime foundation. Its merchant/benefit policy entries may inform source discovery only; never assert their 2026 values without owner/product-specific issuer evidence. |
| `thedavidweng/opencard-db` | `b3f34f81b2a0f11a36a5eab4ce5ce5eaa109ea6a`, repository version `0.4.2`; code MIT, data CC BY 4.0, card art remains issuer-owned. | Schema, contributor rules, API, versioned export structure and license files inspected. Community catalog stores official-source URLs and `last_verified`, but warns data may lag or contain errors. | Potential owner-reviewed catalog import only, with per-card attribution, pinned snapshot hash and original source dates. Never use it as proof of individual eligibility, issuer terms, or current offers. Do not copy artwork. Full test/build not run because it is not an application dependency. |
| `andenacitelli/credit-card-bonuses-api` | `30639ebe21f22e9268870f4b048c0400cfcbafaa`; code license is MIT with an added Commons Clause that prohibits selling a product or service whose value derives substantially from the software. No distinct data license or issuer-source lineage was established. | Data-only read-only mirror; README says generated daily from a private monorepo. No package manifest or issuer/account-specific eligibility interface at root. | Reject: the added commercial restriction is not a suitable app dependency, data redistribution terms are unclear, and it cannot establish individual eligibility. No automated import. |

## Selected implementation candidates (exact packages pinned during P1)

The installed Node runtime is `v26.13.0`; npm is `11.20.0`. Registry metadata on 2026-11-26 reported the following current versions and licenses. This is a candidate set, not yet a resolved lockfile or release qualification.

| Package | Registry version | License | Intended use / next gate |
|---|---:|---|---|
| `next` | 16.4.6 | MIT | Installed for self-hosted App Router and route handlers; build + security review still ongoing. |
| `react`, `react-dom` | 19.3.1 | MIT | Installed UI runtime. |
| `better-sqlite3` | 13.2.0 | MIT | Initially installed local SQLite binding; replaced during P2 with an API-compatible encrypted build after the page/WAL privacy gap was identified. |
| `better-sqlite3-multiple-ciphers` | 13.2.0 | MIT | Adopted under ADR-007. Stable release metadata specifies Node 22+ and ships macOS/Linux/Windows prebuilds. It embeds SQLite 3.54.1 and SQLite3 Multiple Ciphers 2.7.1; exact current platform build, full suite, wrong-key rejection, encrypted page/WAL checks, and npm audit are covered under `evidence/logs/p2-runtime-crypto-*`. The underlying project recommends authenticated SQLeet by default and documents that header bytes 16–23 are unencrypted; retain encrypted host storage and do not imply an independent cryptographic audit. |
| `better-auth`, `@better-auth/passkey` | 1.7.28 | MIT | Installed candidate for local passkey/session auth; integration, patched advisory verification, origin/cookie tests, and household authorization remain open. |
| `tailwindcss`, `@tailwindcss/postcss` | 4.3.5 | MIT | Installed to compile local responsive styles. Nova tokens/components remain local source. |
| `@playwright/test` | 1.65.1 | Apache-2.0 | Installed; Chromium and WebKit binaries are local. Four desktop/mobile browser projects are configured. |
| `postal-mime` | 4.2.1 | MIT-0 | Installed candidate for bounded EML parsing; parser sandbox/size limits and hostile-input tests remain open. |
| `web-push` | 4.0.0 | MPL-2.0 | Installed candidate for generic action notifications; owner VAPID setup, consent, provider failures, and real iOS/Android delivery remain unqualified. |
| `zod` | 4.6.7 | MIT | Installed request/source schema validation candidate. |
| `typescript` | 5.9.3 | Apache-2.0 | Installed compiler; full monorepo typecheck remains open. |

The current lockfile uses `better-sqlite3-multiple-ciphers@13.2.0` and reports zero findings from full and production npm audits on 2026-11-26. The audit must be repeated on the final lock. `drizzle-orm`, `shadcn`, and `vitest` were evaluated but not installed: SQL migrations remain authoritative, Nova styling is local CSS, and Node's built-in test runner is used for domain slices.

Before installation, verify upstream release notes, security advisories, full transitive licenses, and Node support. The candidate's audit findings are not inherited; every selected lockfile gets a fresh audit before use.

## Official platform references reviewed

- Next.js PWA guide documents app manifests, service workers, home-screen install, and web push. The project's security boundary still forbids caching private routes or artifacts.
- Better Auth documents SQLite adapters and a passkey plugin using WebAuthn; it supports user-verification configuration. This does not itself implement household record authorization.
- SQLite WAL guidance and the `better-sqlite3` maintainers' concurrency notes support a single-host embedded store; high-write scaling remains a measured gate.

## Reproduction artifacts

- `crdits-npm-test.log` — exact `npm test` output from the pinned clone.
- `crdits-npm-audit.json` — full `npm audit --json` output; exit code 1 because the candidate graph has known advisories.
- OpenCard DB tests were not run because Bun is not installed in the host and no application code/data was adopted from it. Its licensing, schema, source policy, and pinned checkout were inspected. This is not evidence of a Family OS test pass.

See [Next.js PWA guide](https://nextjs.org/docs/app/guides/progressive-web-apps), [Better Auth passkey docs](https://www.better-auth.com/docs/plugins/passkey), [Better Auth database docs](https://www.better-auth.com/docs/concepts/database), [multiple-ciphers Node release](https://github.com/m4heshd/better-sqlite3-multiple-ciphers/releases), [SQLite3 Multiple Ciphers overview](https://utelle.github.io/SQLite3MultipleCiphers/), and [OpenCard DB licensing and API](https://github.com/thedavidweng/opencard-db).

