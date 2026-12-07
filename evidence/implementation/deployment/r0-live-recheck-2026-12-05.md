# R0 live private-app recheck — 2026-12-05

This is an on-host production observation. It changes no production files, network policy, sources, records, or notification subscriptions. The production checkout remains clean `main` at `3379362764da64a11fa92c14c26fb6bb4a525fe3`; the isolated A1/W1 candidate is not deployed.

## Private app and runtime

- The private HTTPS origin passed certificate verification. Unauthenticated `/` returned `307` to `/login`; `/login` returned `200`.
- Tailnet Serve reports the Family Hub application on `443` as tailnet-only. No public Funnel route appeared.
- The replacement routes on `8443` and `8711` returned `200` over verified HTTPS. Serve still lists their prior hostname aliases; that previous hostname did not resolve from this host during the check. The `8765` Serve entry remains present under its prior hostname and was not changed; its configured loopback backend currently refuses connections, so service functionality could not be verified. No action was taken on `8765`.
- The production owner's authenticated browser session loaded the application. The household-health view reported the worker running, a recent heartbeat, no successful source job yet, zero queued/active jobs, and zero retained evidence files.

## Sources and household data

- The authenticated integration screen reports no connected mailbox, no imported messages, and no matching Amazon history. Google and Microsoft OAuth are not configured; mailbox authorization and automatic-import consents are off.
- The screen says no complete Amazon buyer feed and no qualified issuer or merchant-return/refund feed is available. Actual source coverage, card/order records, return evidence, and refund reconciliation therefore remain unknown or absent; synthetic evidence is not live coverage.
- No external physical backup device was listed by `diskutil list external physical`. Recovery is not qualified.

## Notifications

- The owner's production settings screen reported no browser subscriptions. The ChatGPT in-app browser used for this check does not expose Web Push APIs. No subscription or test push was created or sent.
- Physical Safari/Chrome PWA installation, push permission, and delivered notification still require an actual household phone. The in-app Action inbox and calendar remain available as fallback.

## Isolated automation candidate evidence

- Deterministic fixture evaluation: 8/8 candidate classifications; 7/7 supported-pattern recall and precision; 37/37 explicitly asserted facts extracted; 8/8 deterministic parser replays.
- Only 2/4 synthetic order examples meet strict automatic-observation criteria. Those require zero redundant order-confirmation actions, but still require four item-level keep/return choices. The other two order cases are exceptions. None of these figures measures the household mailbox, history, field coverage, false-match rate, or time saved.
- Focused current-code tests passed: 22 Amazon/catalog/benefit/bonus tests and 62 Gmail/purchase-repository tests, with zero failures or skips. Persisted auto-capture is exercised by the latter. Four-profile automatic-observation UI and W1 interaction evidence remains linked in the existing implementation reports.

R0 remains `OWNER_SETUP_REQUIRED`; no gate status is promoted by this recheck. The original 971-ID scope and 638 wallet requirements remain unchanged and deferred beyond R0.
