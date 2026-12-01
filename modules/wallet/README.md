# Family Wallet Intelligence / FWI
**Implementation handoff v1.0 · 2026-11-26 · Private US household**

This archive is a design baseline, not a running financial application. It includes 600 individually numbered functional requirements, 18 governing principles, additional mandatory controls, 27 screen contracts, a visual reference and a verification protocol. No real financial data or credentials are included. Requirement wording is compacted from the preceding conversation; IDs and intent are preserved. Do not use the static prototype for real decisions.

## Start with one Codex goal
1. Extract this archive into a new private project directory, e.g. `family-wallet-intelligence` (do not put real statements in Git).
2. Open that directory in Codex. If starting an empty repo, initialize Git locally. Run `python3 tools/check_design.py` to verify the baseline.
3. Open `GOAL.txt` and paste its single line in the Codex composer. `AGENTS.md` is the persistent instruction file. Do not paste 600 requirements into the composer; the files are authoritative.
4. Allow Codex to run local builds, tests, and approved public research. Never provide bank passwords to an agent or grant it unrestricted financial account access. Owner onboarding is a separate stage.
5. Open `design/preview.html` in a browser to see the responsive direction, or resize to mobile. It is a local interactive design reference with fictional data; full screen requirements are in `design/screens.md`.

## Reading order
- `GOAL.txt`, `AGENTS.md`, `spec/MASTER.md`: scope and work contract.
- `spec/requirements.json` / `.csv` / `.md`: synchronized requirements and test IDs; `requirements-source.txt` and `principles.txt` are compact source.
- `spec/ARCHITECTURE.md`, `spec/DOMAIN.md`, `spec/AUTOMATION.md`, `spec/SECURITY.md`: implementation contracts.
- `design/DESIGN.md`, `design/tokens.css`, `design/screens.md`, `design/preview.html`: visual and interaction design.
- `qualification/ACCEPTANCE.md`, `qualification/SCENARIOS.md`, `qualification/evidence-template.json`, `qualification/traceability.csv`: qualification.
- `spec/SOURCES.md`: dated research leads and official documentation, not audited dependencies.
- `fixtures/scenarios.json`: fictional fixed-clock golden cases.

## Definition of finished
**Engineering qualified**: all 618 baseline items plus supplemental controls implemented and verified, 27 screens usable on web and mobile, deterministic core works with no paid service and no LLM, reproducible release and deployment instructions. Live-data-dependent features have real, tested adapters and honest conditional statuses; fixture-only mocks are not live evidence.

**Household production qualified**: owner-authorized account enrollment, actual inventory reconciliation, actual provider and device checks, backup/restore and operational observation are also passed. The owner must be available for consent, MFA, and actual data review. If unavailable, publish `ENGINEERING_QUALIFIED / LIVE_ONBOARDING_BLOCKED` only when the engineering criteria really pass; never say the household is fully connected. A missing critical implementation is not an onboarding blocker.

No public SaaS, no credit card applications or transfers executed by software, no bank credential collection. Existing personal hardware, USD/US cards first, installable mobile web PWA (no native app store requirement). No fixed model or hosting subscription. Technology defaults can be changed only with a documented superior qualification result.
