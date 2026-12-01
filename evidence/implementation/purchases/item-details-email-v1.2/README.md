# Amazon email item details, adapter v1.2.0

## Change

The authorized Gmail Amazon order-email adapter now retains explicitly labeled per-item seller (`Seller` / `Sold by`), fulfillment (`Fulfillment`, `Fulfillment method` / `Fulfilled by`), and condition (`Condition` / `Item condition`) facts. Each value keeps field-level source provenance and remains `unverified`. Duplicate, empty, or absent labels stay `unknown`. Normalization remains compatible with persisted v1.1.0 previews so a previously queued automatic import can retry without losing or inventing facts.

The Orders item-detail disclosure now shows these fields with their status or the reason a value is unknown. No image reference is extracted or fetched. PR011 remains partially implemented and unverified; product image reference support is outstanding. This change does not authenticate Amazon, establish source coverage, infer return eligibility, or submit a merchant action.

## Verification

- Importer tests: 22 passed, 0 failed, 0 skipped (`importer-tests.log`). The fixtures cover unambiguous labels, duplicate seller labels, unknown absent fields, provenance, and v1.1.0 retry compatibility.
- Full unit/integration suite: 340 passed, 0 failed, 0 skipped (`full-unit.log`).
- Typecheck and production build pass (`typecheck.log`, `build.log`).
- Production E2E: the persisted purchase-item display passed in Chromium and WebKit desktop/mobile (4/4, `purchase-ui-e2e.log`). The actual synthetic Gmail poll → encrypted import review → Orders item details path also passed in all four profiles (4/4, `gmail-order-e2e.log`).
- Twelve synthetic viewport screenshots are listed in `screenshots.sha256`; rendered WebKit phone and Chromium desktop states were visually inspected.

## Commands

```sh
node --experimental-strip-types --test tests/importers/importers.test.mjs
npm run test:unit
npm run typecheck
npm run build
FAMILY_OS_E2E_USE_PRODUCTION=1 npm run test:e2e -- tests/e2e/purchase-returns.spec.mjs --grep PR011
FAMILY_OS_E2E_USE_PRODUCTION=1 npm run test:e2e -- tests/e2e/gmail-import-review.spec.mjs --grep CORRELATION-02
```

All data, accounts, emails, artifacts, and browser screenshots in this evidence set are synthetic. No live Gmail account or Amazon source was used.
