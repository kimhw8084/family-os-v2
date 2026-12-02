# Source-empty and renewal mobile refinement

Date: 2026-12-01  
Application commit: `768d7d390dae61b895a4dd76cd6454ed0ab386ab`  
Environment: production build, isolated synthetic household per spec and browser profile.

## Changes reviewed

- The source-empty overview's primary “Connect sources” link inherited text-link styling from a CSS module. Its foreground and background were both `rgb(23, 23, 23)`, making the label unreadable. The module now excludes the shared global button class using a literal class-token selector. A Playwright WCAG contrast calculation requires at least 4.5:1 for this small label.
- The renewal review form no longer compresses into two columns on phones. At the mobile breakpoint it uses a single column, 16px input text, and a full-width save action. The mobile interaction asserts a minimum 44px height and a width above 85% of the form.
- Playwright screenshot baselines cover the source-empty action region and renewal save action in Chromium and WebKit, desktop and mobile.
- The overview focus outline now uses the defined Nova `--focus` token. The test asserts a clean default state, tab order through the source action in Chromium, a visible 2px focus outline, and a screenshot of the focused region against the page surface. On this WebKit host, tabs do not cycle links with the platform's default setting; after confirming keyboard modality, the test explicitly focuses the link to verify its focus-visible treatment. This does not assert WebKit's system-level link traversal setting.

## Verification evidence

- `evidence/logs/ui-refinement-followup-e2e.log`: 24/24 test executions passed, 0 skipped, across the four production browser profiles (five overview tests and one renewal/eligibility integration test per profile). Screenshot assertions ran without update mode.
- `evidence/logs/ui-refinement-followup-typecheck.log` and `...-build.log`: TypeScript and optimized production build passed.
- `evidence/logs/ui-refinement-followup-audit.log`: production dependency audit found 0 vulnerabilities.
- `evidence/logs/ui-refinement-followup-bundle.log`: verified all 638 immutable wallet IDs, all 971 requirement IDs, file checksums, and 45 screen contracts.
- `evidence/logs/ui-refinement-followup-scope.log`: verified 971 release mappings (R1=794, R2=142, R3=35).
- `evidence/logs/ui-refinement-followup-r1-gate.log`: R1 remains blocked with 585 `NOT_STARTED`, 209 `IMPLEMENTED_UNVERIFIED`, and 801 failures.
- `evidence/logs/ui-refinement-followup-full-gate.log`: original full release remains blocked with 758 `NOT_STARTED`, 213 `IMPLEMENTED_UNVERIFIED`, and 981 failures.
- `evidence/logs/ui-accessibility-followup-build.log`, `ui-accessibility-final-e2e.log`, and `ui-accessibility-region-snapshot-refresh.log`: build passed; 24/24 final production interactions passed without skips; all four focus-region baselines were created and visually reviewed.

The rendered baselines are `tests/e2e/household-overview.spec.ts-snapshots/source-empty-next-actions-*.png`, `source-action-keyboard-focus-*.png`, and `tests/e2e/wallet-eligibility-renewals.spec.ts-snapshots/renewal-save-action-*.png`. The overview CTA label is legible on both viewport classes, the focus ring is visible against the page, and the mobile renewal action is one line and full width.

## Qualification boundary

This corrects two UI defects and adds regression coverage. All records and data were synthetic. It does not qualify real source ingestion, notifications, deployment, household devices, backup recovery, or the seven-day observation; it does not change the R1 or full-release gate result.
