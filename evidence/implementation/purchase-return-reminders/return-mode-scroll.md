# Return Mode phone entry and navigation

Date: 2026-11-29 (America/Chicago)

## Finding

The real WebKit phone screenshot after opening a lower-page package link showed the QR, but the only visible way back to the trip was above the viewport. A screenshot at the 390×844 CSS phone viewport made the lost scroll position visible. The original imported QR still rendered at its exact bytes, but the handoff was incomplete because its return navigation was not immediately reachable.

## Change

- Return Mode resets the document to the beginning of the exact package handoff when its trip or package changes.
- The browser journey now asserts the "Back to trip" link is inside the viewport before checking the QR.
- Refreshed the four browser-specific synthetic QR image baselines and four required route screenshots.

## Evidence

- Production build: return-mode-scroll-build.log; strict typecheck: return-mode-scroll-typecheck.log.
- Production targeted journey: return-mode-scroll-e2e.log, two tests per profile across Chromium/WebKit desktop and mobile (8/8 total).
- Final production E2E matrix after this UI fix: return-mode-scroll-final-full-e2e.log, 107/107 per profile (428/428 total).
- Final unit/integration suite on Node 26.13.0: return-mode-scroll-unit.log, 323/323 with zero skips. The system Node invocation before setting the required runtime failed before tests started and is retained separately as return-mode-scroll-unit-wrong-node.log.
- Exact release verification: exact-release-audit-final.log; BLOCKED at 0/971 passes, 198 IMPLEMENTED_UNVERIFIED, 773 NOT_STARTED, 981 failures, and no release commit.
- Phone render: ../../screens/purchase-return-synthetic-qr-webkit-mobile.png; Playwright visual baseline: ../../../tests/e2e/purchase-returns.spec.mjs-snapshots/return-mode-synthetic-qr-webkit-mobile.png.

The QR and all test records are synthetic. This confirms viewport navigation and exact private artifact rendering only; it does not qualify a live merchant label, authorization, expiry, drop-off method, source coverage, or external action.

## SHA-256

- Final full E2E: 6ecd56a0449239775f70c0f9d8d7ee64d09b2359dd06619d467b41ba33f17363
- Focused post-fix E2E: 1b1394e07a8ee20a7bbbf28ae6ba8a432e932f15d83a9b1c8cf1d59094da5e37
- Unit/integration: b5609fff5b84da5e22025a8f270c757840e9b41f1c97cda1e50f30ea568885ce
- Production build: b3a1a116cd818f3295869959e9399d91f4cdf317f1ea495f37522ca9c0dbd693
- Typecheck: eeb39a93ffbf40ba068a5a40bfda5043ba6707935e9c6852ae05eace33f3230d
- Production dependency audit: b1284b3ba9e66f429affb55af2292f3498c751d4fc17ef904954408b0a129d36
- Exact release audit: 458c1fb990722cc0d3c5a3e4b67d0e4d98021c13239cfd3a565f9bccf1f14a65
- Rendered phone QR screenshot: 44ad095aedeed24f15fbe1deb158ba22668844dae0475315a56187b081c579e6
