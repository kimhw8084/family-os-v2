# Public engineering status

Snapshot: 2026-12-01. This is a source and engineering evidence update; it is not a qualified production or household release.

- Requirements: 971 total (all 638 wallet controls retained); 213 implemented but unverified, 758 not started, 0 passed engineering qualification.
- R1: 209 implemented but unverified, 585 not started; no release commit, six engineering gates open, and 801 scoped verification blockers.
- R002 replaces static overview placeholders with persisted, permission-scoped card and action summaries plus Gmail, Outlook, and issuer connector health. Its desktop summary uses shared dividers; phones reflow the same facts into a compact ledger. API failures stay unavailable, and connected status remains distinct from unknown source coverage. This is not a consolidated household card view or a live integration claim.
- PR027 records explicit delivery-exception observations; its timeline keeps coverage unknown and does not assert delivery or a return deadline.
- PR029 shows delivery evidence against the matching item and keeps delivery, eligibility, and return deadlines unverified. Its return workflow explains missing facts in plain language and never starts a return clock.
- PR071 records separately reviewed owner-asserted return authorization and completion dates, preserves saved values when stale duplicate submissions conflict, and submits no merchant action.
- The Returns workspace now shows delivery, item-deadline and eligibility facts as a compact ledger; keeps unverified email date candidates ahead of manual details; and collapses retailer-entered controls until opened. Selecting a candidate opens an owner review with the date and private evidence prefilled, while canonical state stays unknown.
- Synthetic interaction evidence: Returns source-first UI has three journeys × Chromium/WebKit desktop/mobile (12/12 executions, zero skips), and R002 overview has four journeys × Chromium/WebKit desktop/mobile (16/16, zero skips). Strict TypeScript passed and phone/desktop renders were inspected. These changes do not change source coverage or R1 qualification.
- Phone app-bar refinement removes the duplicate route title from the sticky bar, preserves a 44px Family OS home target and visible focus treatment, and keeps the page heading as the sole route title. Three synthetic browser checks passed in Chromium narrow viewport, Chromium phone emulation, and WebKit phone emulation (3/3, zero skips); Chromium confirms the keyboard-visible focus ring at the phone layout. The rendered capture was inspected. This does not change R1 qualification.
- Focused repository tests passed 21/21; PR071 and PR029 browser flows passed in four Chromium/WebKit desktop/mobile profiles (8 executions, zero skips); strict typecheck passed. Browser evidence is synthetic.
- Live household qualification is blocked: no owner-authorized and reconciled source coverage, private deployment, physical device verification, delivered alerts, witnessed recovery, or seven-day observation has passed.
- Development data is synthetic. No bank or retailer credentials are stored and no merchant or financial actions are submitted.

This repository snapshot contains synthetic engineering records only. Browser captures show synthetic fixtures. It does not contain household financial records, machine-local runtime data, or private deployment configuration.

Ledger command examples use `$NODE26_BIN` in place of a workstation-specific executable path; set it to a Node 26.13.0-or-newer `bin` directory before running those examples.
