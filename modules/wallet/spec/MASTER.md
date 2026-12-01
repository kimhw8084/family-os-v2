# Product contract
The household is the economic unit; each owner retains account-specific rules, consent and visibility. Optimize incremental realized wealth relative to a realistic no-churning baseline. Prevent avoidable fees, lost rewards, deadlines, duplicate spend attribution and improper closing. Treat all account information as evidence-based, time-varying and potentially incomplete. No guarantee of approvals, never-loss outcomes, exhaustive access to private offers, or guaranteed optimal future returns.

## Additional mandatory controls (S001–S020; beyond 618 baseline)
| ID | Contract |
|---|---|
| S001 | Read-only financial integrations. Owner completes any payment, application, closure, product change, purchase, claim, enrollment or transfer externally. Capture confirmation, never execute. |
| S002 | Preserve originals encrypted, use reversible correction events; provenance at field level includes as-of and scope. |
| S003 | Typed missingness: unknown, unavailable, not applicable, not enrolled, stale, estimated, conflicted, confirmed; zero is a value, not missing. |
| S004 | Source-specific coverage and reconciliation show account periods, last success, next attempt and unresolved gaps. |
| S005 | Manual fallback must be one-time onboarding/import and exception-only maintenance where possible, never secretly label manual as automatic. |
| S006 | Rule versions include applicability, local timezone, effective interval and evidence; source disputes quarantine changes. |
| S007 | Calendar and monetary calculations have explicit fixed-clock golden and property tests; no floating point money. |
| S008 | Duplicate/refunded transfers and pending postings cannot inflate benefit, bonus or realized value. |
| S009 | Never expose private data in a notification preview, URL, cache, browser analytics, Git or external AI by default. |
| S010 | All optimizer output has alternatives, confidence, binding constraints, provenance and no speculative action on stale critical data. |
| S011 | Owner-only permission grants for each provider and email scope; revocation disables access and invalidates sessions. |
| S012 | No live-mode fixture, fake success, invented issuer rules, or placeholder navigation; explicit demo environment separation. |
| S013 | Independent release verification from clean checkout, no test skip masking, exact artifact checksums. |
| S014 | No paid trials that auto-convert, unapproved external accounts, or paid fallback. Provider cap and cost guard. |
| S015 | PWA safe offline: public shell + explicitly opted-in redacted non-sensitive snapshot; authenticated pages network-only, no persistent sensitive cache. |
| S016 | Host reboot recovery, missed job replay, idempotency, clock drift alerts and external outage detection limitations stated. |
| S017 | Owner can export/decrypt/restore without proprietary service; documented recovery including keys. |
| S018 | Family use only, no public signup, no monetization, no general banking/accounting replacement. |
| S019 | Accessibility WCAG 2.2 AA target, physical iOS validation separate from browser emulation; critical mobile flows one hand usable. |
| S020 | Requirement-level automation state + engineering state + live evidence state; never infer full coverage from passed unit tests. |

## Delivery sequence and dependencies
P0 audit OSS, license, current provider capabilities, choose ADRs and lock versions; no private data. P1 identity, DB, wallet and security; P2 catalog, adapters, imports, provenance and benefits; P3 deadlines, payments and alerts; P4 application, eligibility, welcome bonuses and churning plan; P5 closure and retention; P6 ledger and ROI; P7 all screen flows and responsive design (build UI continuously in earlier phases); P8 purchase/promotions/benefit optimization; P9 rewards/travel/gift/claims/bank bonuses; P10 optimization and concierge; P11 release, security and acceptance; P12 persistent jobs, operations and live owner onboarding. Cross-cutting security, tests and source verification begin P0. Dependencies: P1→P2→P3/P4→P5/P6→P8/P9/P10; P7 shell at P1 and full at P10; P11 after all; P12 operational design starts P1. Priorities never mean optional final scope.

## Scope boundary
US first; all held variants, public cards discovery not a promise that every historical product worldwide is known. General market/loyalty sources subject to access; private targeted data can be unknown. No automated actions or manufactured spending. No generic investment portfolio or budgeting system. User did not specify their exact card inventory, server OS, family identities, bank access, cash-flow constraints, notification channel or mobile device versions; use synthetic data, cross-platform install, configurable settings and a single owner onboarding flow. Zero mandatory fees excludes existing hardware/electricity/subscriptions and is not a promise of eternal provider free tiers.
