# Unified screen contracts
All 27 existing wallet screen contracts remain required; see modules/wallet/design/screens.md. Map wallet-specific routes under /wallet; overview/calendar/action center/health/settings/search use common shell and scoped projections. Every original function remains accessible; shared views do not reduce required workflow count. The following 18 contracts extend them. All routes are real persisted workflows with scoped queries, source freshness and evidence drawer, mobile list alternative, keyboard, empty/error/stale/denied/offline states, and click-through metrics.

| ID | Route | Desktop content and interactions | Mobile behavior |
|---|---|---|---|
| U01 | / | Consolidated KPI cards: net rewards, refund principal, unresolved amounts, avoidable loss, measured time; prioritized actions and coverage | Attention first; tap KPI drilldown |
| U02 | /actions | Unified queue, owner/assignee, urgency, source, acknowledge/delegate/defer/complete, distinguish verified | One-tap action cards, swipe not required |
| U03 | /calendar | Unified deadline/event month, agenda, filters, unknown date queue | Agenda default; date picker |
| U04 | /inbox | Ingestion queue, originals vs parsed fields, approve correction, retry, source | Upload/receipt capture, review sheet |
| U05 | /orders | Order and item list, search, owner/merchant/date/status, image fallback, amount/decision/deadline | Item cards, quick decision |
| U06 | /orders/:id | Item allocations, shipments, tender, policy, linked wallet, return history | Stacked detail, evidence sheet |
| U07 | /decisions | Undecided and due items, bulk keep/return with conflict check, item quantity | One-tap keep/return/exchange, pending state |
| U08 | /returns | Board or table by intent/authorization/package/refund obligations; filter and assign | Status tabs, prioritized cards |
| U09 | /returns/:id | Method options, item and package lists, deadlines, costs, selected method, QR protected, refund components | Full-screen sections and checklist |
| U10 | /returns/trips | Feasible stop group planner, fees/time/effort alternatives, assignment and handoff | Trip cards, launch Return Mode |
| U11 | /returns/trips/:id/mode | Protected one-package-at-a-time scan view, item image/name, original code/label, checklist, receipt | Full-screen, large tap controls, optional secure expiring packet |
| U12 | /refunds | Expected/issued/posted/reversed, aging, cash vs noncash, matching and evidence | Refund cards, review discrepancy |
| U13 | /exceptions | Unverified deadlines, missing source coverage, ambiguous matches, failed jobs, support packet | Urgent issue list, resolve sheet |
| U14 | /purchases/history | Completed/expired/denied/accepted discrepancy, chronological evidence | Search and filters |
| U15 | /purchases/analytics | Return rate, principal, avoided loss separately, fees, measured time, merchant/member breakdown | Stacked charts + accessible tables |
| U16 | /integrations | Per-owner consent, source capabilities, coverage, last successful sync, reconnect/revoke/import | Setup wizard and source status |
| U17 | /household | Members, role, sharing grants, task handoffs, activity, devices | Owner-approved invite/revoke, shared vs private |
| U18 | /search | Permission-scoped results across wallet/orders/actions/docs, filters, evidence | Command search and result cards |

Navigation: Desktop Overview, Actions, Calendar, Inbox; Wallet group (all existing screens); Purchases group (Orders, Decisions, Returns, Trips, Refunds, Analytics); shared Search, Integrations, Household, Settings. Mobile Home/Cards/Orders/Actions/More. Keep direct URLs and browser back. Prototype is visual reference only, not production implementation. Existing wallet preview unchanged and available separately.
