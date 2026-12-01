# Owner-cited item deadline evidence slice

Date: 2026-11-27 (America/Chicago)  
Starting checkpoint: `c81595a`  
Implementation commit: `1a0fb87`  
Qualification status: local engineering slice only; no live merchant evidence

## Behavior

- A confirmed purchase item can store one current owner observation per deadline kind: request-by, ship-by, drop-off-by, receive-by, pickup-at, or refund follow-up.
- The owner must provide an exact date-only value, its basis, timezone when the source shows one, a private clean-scanned artifact ID, and a short source locator. Generic offsets and default return windows are not computed.
- The application writes a new append-only entity version for every correction. The current UI projection returns the newest fact by deadline kind while earlier encrypted facts remain in history.
- The date, basis, timezone and source locator are encrypted with owner/household/event/purpose-bound AES-GCM context. Event, audit and command records contain only IDs, version, deadline kind and `owner_asserted` status.
- Manual observations always remain `owner_asserted`. They appear as unverified date observations, never as a merchant-confirmed date or countdown. Saving them does not schedule a notification or contact a merchant.
- Unclean, deleted, missing or non-private evidence, non-owner requests, pending orders, invalid dates/timezones, and source locators containing common credential markers or Luhn-valid full PANs are rejected.

## Verification

| Check | Result | Evidence |
| --- | --- | --- |
| Focused domain/repository suite | 25 passed, 0 failed, 0 skipped | `evidence/logs/p9-purchase-item-deadlines-focused-unit.log` — SHA-256 `feb4e8ff0896c2668730950d5efb13dca8035c0bd44664e7f9a5aa188adf6fc2` |
| Root unit suite | 267 passed, 0 failed, 0 skipped | `evidence/logs/p9-purchase-item-deadlines-unit.log` — SHA-256 `26d9f0cb8a17c028eddeaf4397857a7e4a34069cb25a148c1b563d07bd9e7d88` |
| Strict TypeScript check | Passed | `evidence/logs/p9-purchase-item-deadlines-typecheck.log` — SHA-256 `eeb39a93ffbf40ba068a5a40bfda5043ba6707935e9c6852ae05eace33f3230d` |
| Production build | Passed; dynamic deadline route included | `evidence/logs/p9-purchase-item-deadlines-build.log` — SHA-256 `0ab981f571d3f92ec47993dc0a4545928db59a0f9e1538b7cbb4ed2615ff31ef` |
| Owner deadline browser journey | 1 test × Chromium/WebKit desktop/mobile = 4 passed | `evidence/logs/p9-purchase-item-deadlines-e2e.log` — SHA-256 `c3050f38a94992e80030a13ef504e908b37508ece007ea7b300136406a12ddf1` |
| Screenshots | Four profile captures, including one saved owner date | `evidence/screens/purchase-order-decisions-{chromium-desktop,webkit-desktop,chromium-mobile,webkit-mobile}.png` |

The repository assertion uses the real AES-GCM cryptor and verifies wrong-purpose decryption fails. Other household data and browser fixtures are synthetic. No real Amazon account, Gmail mailbox, delivery event, merchant return authorization, or phone was used.

## Remaining limits

This does not provide a live delivery-quality classification, verified merchant policy snapshots, authorized return eligibility, or confirmed deadlines. Deadline corrections are retained, but delivery-date correction workflows remain open. Generic CSV/OFX/PDF/image imports still lack comprehensive sensitive-data detection. No deadline reminder is created from an owner assertion. Requirements PR042, PR044, PR055 and PR056 remain `IMPLEMENTED_UNVERIFIED`, not release-qualified.
