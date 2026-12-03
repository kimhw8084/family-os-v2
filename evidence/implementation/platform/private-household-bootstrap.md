# PL001 — Private first-owner household setup

**Engineering state:** Implemented, not engineering-qualified. **Live state:** Not connected.

## Behavior verified

- `/setup` presents a dedicated first-owner flow for a household name, owner identity, Family OS password, and one-time bootstrap token. The token and account password are masked; the page explicitly says bank and retailer passwords are neither requested nor stored.
- The bootstrap endpoint accepts only same-origin JSON with a bounded body and the exact host-held token. It reads the token only from a private file outside the checkout, rejects symlink or weak-permission paths, compares token digests in constant time, and records one-time bootstrap completion atomically with household creation.
- First-owner bootstrap binds a new private household and active owner membership to the authenticated session. Public sign-up without an invitation is rejected. A wrong token is rejected in the browser with an inline announced error, without navigation or a session cookie.

## Verification

- Unit: `tests/platform/authz-household.test.mjs` — 7 passed, 0 failed, 0 skipped. Log: `evidence/logs/pl001-household-unit.log`.
- Browser: `tests/e2e/auth-boundary.spec.ts` — 9 scenarios passed in each of Chromium desktop, WebKit desktop, Chromium mobile and WebKit mobile (36 total, 0 failed, 0 skipped). This includes first-owner bootstrap success through the fixture's isolated API setup, the setup form's wrong-token error state, open-enrollment rejection and bootstrap replay rejection. Log: `evidence/logs/pl001-household-e2e.log`.
- TypeScript: `npm run typecheck` passed. Log: `evidence/logs/pl001-household-typecheck.log`.
- Render review: inspected actual Chromium desktop and mobile captures; the setup form keeps field order consistent with the task (household, owner, email, password), uses a single focused surface, and exposes the invalid-token state inline. Captures: `evidence/screens/pl001-first-owner-setup-chromium-desktop.png`, `evidence/screens/pl001-first-owner-setup-chromium-mobile.png`, `evidence/screens/pl001-first-owner-setup-webkit-desktop.png`, `evidence/screens/pl001-first-owner-setup-webkit-mobile.png`.

## Limits

All users, credentials and households are synthetic. The successful browser fixture initializes through the isolated bootstrap API before page tests; it does not prove a real owner completing setup on a private deployment. There is no physical-device install, real invitation delivery, owner authorization, live source connection or household-use observation. This evidence supports `IMPLEMENTED_UNVERIFIED` only.
