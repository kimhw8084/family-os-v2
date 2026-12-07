# Narrow benefit-term suggestions from the public card catalog — 2026-12-06

## Workflow

The isolated W1 Benefits screen already let a user select a public benefit outline and fill the exact-term form's name and held-card fields. It now also extracts the cap and cadence when one recurring statement-credit amount is explicit in that outline's description. Selecting **Add name to terms form** pre-fills the title, linked card, and the two supported fields in one action.

The parser accepts a unique amount linked to the words “statement credit” and an explicit monthly, quarterly, semiannual, or calendar-year cadence. It rejects multiple competing cap/threshold values, generic “per year” language, insurance limits, unrelated monthly activity, and unsupported cadence patterns. One narrowly permitted extra amount is a lead-in credit label before a comma, such as the "$84 Disney Streaming Credit" title followed by the explicit "$7 monthly statement credit". That headline value is never selected as the recurring cap.

The source class, pinned catalog version, verification date, complete description, citation-omission count, and official product link remain in view. Suggested fields are editable, and the UI states that they are public hints requiring exact issuer review. Prefill itself performs no write: the browser test reads back zero saved benefit terms after the fields populate. A usable balance or match still requires private evidence, exact current terms, eligibility and enrollment review, and owner confirmation.

## Measured scope

- The pinned OpenCard DB snapshot contains 1,760 benefit outlines across 428 products; 247 products have benefit descriptions.
- The conservative parser returns 28 amount/cadence suggestions across 16 of those products: 1.59% of outlines. The remaining 1,732 outlines keep amount and cadence blank.
- A hand-checked false-positive example from the same snapshot — a $25 statement credit requiring three consecutive monthly taxi/rideshare transactions — remains blank. Multi-amount terms and threshold-like statements are tested to fail closed.
- For each eligible synthetic outline, the form avoids two repeated field entries. Selecting the outline remains one explicit owner action; no actual household time or end-to-end source accuracy is measured.
- The snapshot is community data, can be incomplete or stale, and does not establish that a household member holds the card or qualifies for the benefit. No live card, mailbox, issuer source, or household record was used.

## Verification

- Parser unit suite: 3/3 passing, including an all-1,760-outline coverage count and deterministic money/cadence examples. Log: `evidence/logs/w1-benefit-term-suggestion-unit-2026-12-06.log`.
- Interactive outline-to-prefill-to-evidence-backed review: 4/4 passing across Chromium desktop/mobile and WebKit desktop/mobile. The test confirms both fields are populated, source caveat is visible, prefill is not persisted, and the existing private-evidence confirmation boundary still works. Log: `evidence/logs/w1-benefit-term-suggestion-e2e-four-profile-2026-12-06.log`.
- TypeScript check and optimized Next build pass: `evidence/logs/w1-benefit-term-suggestion-typecheck-2026-12-06.log` and `evidence/logs/w1-benefit-term-suggestion-build-2026-12-06.log`.
- Frozen requirement/bundle and release-scope checks pass: 638 wallet requirements and all 971 requirement mappings remain intact. `git diff --check` passes.
- Rendered Chromium/WebKit desktop and phone-sized screenshots: `evidence/screens/wallet-benefit-catalog-suggestion-{chromium-desktop,webkit-desktop,chromium-mobile,webkit-mobile}.png`; hashes are in `evidence/implementation/w1-benefit-term-suggestion-screenshots.sha256`. The user-visible form was reviewed at both desktop and mobile sizes after the interaction.

This is isolated development work only. It was not copied to stable production, did not modify R0 gate status, and does not qualify live household automation.
