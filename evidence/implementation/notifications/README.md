# Optional private Web Push slice

## Implementation scope

This slice adds an owner-consented, opt-in Web Push path to the existing private Settings and persistent worker flows. An authenticated household member opts in separately on each browser by pressing **Enable push for this device**. The browser permission prompt is not opened automatically. Family OS stores the push endpoint and browser keys only as a context-bound AES-256-GCM payload; the endpoint lookup digest is scoped by household and owner. The registration is private to that member, has a versioned `web_push` consent record, and can be revoked per browser or for all of that member's subscriptions.

The Web Push API is disabled unless all three private environment values are valid and configured:

```text
FAMILY_OS_WEB_PUSH_VAPID_PUBLIC_KEY
FAMILY_OS_WEB_PUSH_VAPID_PRIVATE_KEY
FAMILY_OS_WEB_PUSH_VAPID_SUBJECT
```

The public and private VAPID keys must be a matching P-256 pair. The subject must be an HTTPS URL or a `mailto:` address. No values or keys ship in the repository. The UI returns the public key only to the authenticated member over a no-store response. If configuration, browser support, secure context, or permission is unavailable, the private Action inbox and calendar remain the free fallback.

The worker uses the shared `action_center_projection`, confirmed `deadlines`, and existing `notification_attempts` ledger. It schedules only active, owner-owned actions with an evidenced, exactly confirmed deadline and an active subscription/consent. Date-only deadlines use 09:00 in their evidenced timezone on the due date; exact instants use a reminder 24 hours before. Dates over 30 days away are picked up as they enter the scheduling horizon. Unknown, estimated, stale, disputed, superseded, past, or timezone-ambiguous dates are not pushed. A delivery rechecks current membership, action visibility, action state, deadline state/version, and push consent before decrypting the endpoint and calling the transport.

Every payload is fixed to `Family OS` / `You have a household action to review.` and `/actions`. The public service worker ignores payload preview text and permits only `/actions` and `/calendar` same-origin click targets. Notification titles, bodies, URLs, tags, logs, and action metadata contain no card, amount, merchant, purchase, return, receipt, QR/label, member, or deadline detail. The only configured endpoint hosts are the Google FCM, Apple Web Push, and Mozilla Push service domains. Other providers are unsupported.

Transient delivery failures use a SQLite lease and bounded retries (30, 60, and 120 seconds; four attempts maximum). Permanent failures and exhausted retries invalidate that subscription, cancel its other pending attempts, and appear as one generic Settings recovery status linking to the in-app Action inbox. A successful send clears the sanitized failure state. A provider acceptance followed by a worker crash before its local success write can cause a duplicate generic message after lease recovery; Web Push cannot provide end-to-end exactly-once delivery.

## Package and service qualification

- Reuses the already pinned `web-push` **4.0.0**, license **MPL-2.0**; `package.json` and `package-lock.json` were not changed. `npm view web-push@4.0.0 version license` returned `4.0.0` and `MPL-2.0`.
- Adds no package, paid API, paid source, hosting service, email provider, or new data dependency. The web push services are browser platform endpoints used only after explicit member opt-in and owner VAPID configuration.
- Uses the application's existing local encrypted SQLite database, payload cryptor, session identity, membership/record authorization, action/deadline projection, and persistent worker. No financial or retailer action is submitted.
- `npm ci` completed with **0 vulnerabilities** across 131 audited packages.

## Engineering verification

All test data and browser subscriptions were synthetic. No VAPID credentials were stored. No provider request or real notification was sent.

| Command / evidence | Result |
| --- | --- |
| `rtk python3 tools/check_bundle.py` | PASS: 638 preserved wallet IDs, 971 unique requirements/tests, 45 screen contracts, bundle checksums and traceability inputs |
| `rtk npm run test:unit` | 248 passed, 0 failed, 0 skipped |
| `rtk npm run typecheck` | PASS |
| `rtk npm run build` | PASS, Next.js 16.4.6 production build |
| `FAMILY_OS_TEST_PORT=3114 … npm run test:e2e -- --workers=2 --grep PL066` | 16 passed across Chromium/WebKit desktop/mobile |
| `tests/platform/push-notifications.test.mjs` | 9 ID-level tests: consent/encryption, owner isolation, schedule replay, DST/date determinism, generic payload, current permission checks, missing/revoked subscriptions, endpoint failure, retry/outage, API origin checks, VAPID validation, and persistent worker invocation |
| `tests/e2e/push-settings.spec.ts` | Settings fallback, explicit-only permission prompt, opt-out, denied browser permission, and generic failure recovery in all four browser profiles. Push Manager and API surfaces are synthetic/mocked; this is not provider or physical-device delivery qualification. |

The repository E2E launcher requires its data directory to be a direct child of `os.tmpdir()`. On this Mac that resolved under `/var/folders/.../T`; `/tmp/family-os-push` is rejected by the launcher. Browser tests used unique port **3114** and an isolated directory under that system temp root.

### Logs and screenshots

SHA-256 digests are recorded here so these local artifacts can be checked after handoff.

| Artifact | SHA-256 |
| --- | --- |
| `evidence/implementation/notifications/unit.log` | `856b9e5fa36afa68e5649bad007f03327dee3c5aab2e4b20ac461710a9b41e8b` |
| `evidence/implementation/notifications/typecheck.log` | `2606db412423aa6f74f86ac4136d1db8d781faa2a693245c1024c6c5c65082c3` |
| `evidence/implementation/notifications/build.log` | `d23dfb2444516a575cc9b2755fcc0bae2cca795134b0ac10ae30be6f4a394558` |
| `evidence/implementation/notifications/e2e.log` | `a3565e99409c2c70de9c0780341d2e27515383261e7d280b5e514e6fbb9aafe6` |
| `tests/platform/push-notifications.test.mjs` | `4d42358a96c3388a59078608dd47bd6096689ef7dc717221e48935d483900bdd` |
| `tests/e2e/push-settings.spec.ts` | `2de5ddba1c5981884699c356c9e76be07af4b731af4fe7e95cb5abfbcfa32ad1` |
| `push-settings-fallback-chromium-desktop.png` | `6b027a6a1a0ce7929804a0c582bc502f78f3d3e29e1e7b2ce764d38b021e3f1c` |
| `push-settings-fallback-chromium-mobile.png` | `7059b09ad3b2a86b77b85a4fe8d548477887525fb7e52dd2c85d7531cbee241b` |
| `push-settings-fallback-webkit-desktop.png` | `22f5c7f8cab2898eedd25a24b2b564be40e99a139cb92dbd660d5d7d78e0f694` |
| `push-settings-fallback-webkit-mobile.png` | `11be524ae1ed8431cc358f40ed4a2c4e3037cedb0615aa1b053dd162cc59fdf9` |
| `push-settings-consent-chromium-desktop.png` | `498229bcdd92fc6d10af9e23ecbaadfebf7d0c59f9539e141d8c715a5de321c7` |
| `push-settings-consent-chromium-mobile.png` | `2d2720efd0b10c866cc319cbc5ee9e5c00b83ced9bcc104e9e67e8785a4fd9ea` |
| `push-settings-consent-webkit-desktop.png` | `a8ae02b652e3b40f243204dcc621ca589fe5b26ace54c1220fe2b71828e9dbea` |
| `push-settings-consent-webkit-mobile.png` | `2b51ea4d76ba75d4c6d24c188adcb245c9382645acefd13879516ac9d0e066db` |

## Candidate requirement traceability

These are candidates for root's independent requirement audit; this slice does not change the central requirement status ledger.

| Requirement ID | Slice evidence / limit |
| --- | --- |
| `S009` | Fixed generic notification preview and safe same-origin click route; domain/API and four-profile UI tests |
| `PL011` | Delivery rechecks active membership, owner scope, current action/deadline version, and active consent on every attempt; negative tests |
| `PL066` | Disabled browser permission, missing/revoked subscriptions, endpoint failures, and bounded transient retry surface in-app fallback; authorized email is not implemented |
| `PL069` | One generic Settings recovery state/link is shown for push failure; missed-worker monitoring and a durable integration action record are not implemented here |
| `PL075` | Reuses the existing action/deadline projection and notification-attempt service; no duplicate deadline calculator |
| `R012` | Exact confirmed action deadlines only; push is restricted to the action owner, not an explicitly delegated assignee or other shared member |
| `R190` | Optional push is implemented. Email delivery is unsupported; the existing action inbox/calendar remain available. |
| `R371` | Confirmed deadline-backed actions can be pushed generically; no claim-specific provider or claim workflow is added. |
| `R453` | Push opens the existing owner-authenticated action inbox; no alert text identifies the underlying action. |
| `PR106` | QR/label evidence and return method data are excluded from push payloads and notification URLs. |

## Live qualification still required

Engineering qualification is not household live qualification. No actual VAPID keys, browser permission, endpoint provider, physical iPhone/Android installation, worker observation, or notification delivery was exercised. A real owner must configure a private VAPID key pair and subject, use an HTTPS private deployment, opt in from each intended device, verify browser permission and provider delivery, check revocation and worker failure handling, and observe the running installation before live coverage can be claimed. This slice supports only owners' own notifications; assignees and email remain in-app/owner-assisted.
