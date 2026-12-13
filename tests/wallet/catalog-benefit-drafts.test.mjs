import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPayloadCryptor } from "../../packages/platform/crypto/index.mjs";
import { createWalletRepository } from "../../packages/modules/wallet/persistence.mjs";
import { CARD_CATALOG_SNAPSHOT, getCardCatalogProductById } from "../../packages/modules/wallet/card-catalog.mjs";
import { catalogBenefitDraftCommands } from "../../packages/modules/wallet/src/catalog-benefit-drafts.ts";
import { currentBenefitBalance } from "../../packages/modules/wallet/src/benefits.ts";
import { fixture } from "../platform/helpers.mjs";

const ACCOUNT = "86666666-6666-4666-8666-666666666601";
const OTHER_ACCOUNT = "86666666-6666-4666-8666-666666666602";
const NOW = "2026-12-06T12:00:00.000Z";
const PRODUCT = "us-amex-blue-cash-everyday";

test("catalog benefit drafts preserve exact public hints while every account term stays unknown", () => {
  const result = catalogBenefitDraftCommands({ accountRef: ACCOUNT, productId: PRODUCT, now: NOW });
  assert.equal(result.drafts.length, 9);
  assert.equal(result.alreadyPreparedCount, 0);
  assert.equal(result.unsupportedCount, 0);
  for (const draft of result.drafts) {
    assert.match(draft.recordRef, /^[0-9a-f-]{36}$/);
    assert.match(draft.clientActionId, /^[0-9a-f-]{36}$/);
    assert.equal(draft.data.id, draft.recordRef);
    assert.equal(draft.data.accountId, ACCOUNT);
    assert.equal(draft.data.status, "unknown");
    assert.equal(draft.data.ownerConfirmedTerms, false);
    assert.equal(draft.data.provenance, null);
    assert.equal(draft.data.capMinor, null);
    assert.equal(draft.data.cadence, null);
    assert.equal(draft.data.timezone, null);
    assert.equal(draft.data.enrollmentRequirement, "unknown");
    assert.equal(draft.data.enrollment.status, "unknown");
    assert.equal(draft.data.sourceEvidenceRef, null);
    assert.equal(draft.data.catalogHint.applicability, "unknown");
    assert.equal(draft.data.catalogHint.version, "opencard-db@0.4.2");
    assert.match(draft.data.catalogHint.officialUrl, /^https:\/\//);
    assert.equal(draft.data.catalogHint.sourceCount, 2);
    assert.equal(draft.data.catalogHint.sourceOmissionCount, 1);
    assert.equal(draft.data.catalogHint.sourceUrls.length, 1);
    assert.equal(draft.data.catalogHint.sourceUrls.some((source) => /91101-10-0/.test(source)), false);
  }
  const draft = result.drafts[0];
  const balance = currentBenefitBalance({
    rule: draft.data,
    asOf: "2026-12-06",
    enrollment: draft.data.enrollment,
    uses: [],
  });
  assert.equal(balance.status, "unknown");
  assert.equal(balance.confirmedRemaining, null);
});

test("catalog draft IDs are stable across retry and existing owner drafts are not duplicated", () => {
  const first = catalogBenefitDraftCommands({ accountRef: ACCOUNT, productId: PRODUCT, now: NOW });
  assert.ok(first.drafts[0]);
  assert.ok(first.drafts[1]);
  const retry = catalogBenefitDraftCommands({ accountRef: ACCOUNT, productId: PRODUCT, now: "2026-12-07T12:00:00.000Z" });
  assert.deepEqual(retry.drafts.map(({ recordRef, clientActionId }) => ({ recordRef, clientActionId })),
    first.drafts.map(({ recordRef, clientActionId }) => ({ recordRef, clientActionId })));

  const result = catalogBenefitDraftCommands({
    accountRef: ACCOUNT,
    productId: PRODUCT,
    existing: [
      { accountId: ACCOUNT, catalogHint: { version: "opencard-db@0.4.2", productId: PRODUCT, benefitId: first.drafts[0].data.catalogHint.benefitId } },
      { accountId: OTHER_ACCOUNT, catalogHint: { version: "opencard-db@0.4.2", productId: PRODUCT, benefitId: first.drafts[1].data.catalogHint.benefitId } },
    ],
    now: NOW,
  });
  assert.equal(result.drafts.length, 8);
  assert.equal(result.alreadyPreparedCount, 1);
  assert.equal(result.unsupportedCount, 0);
  assert.equal(result.drafts.some((draft) => draft.data.catalogHint.benefitId === first.drafts[0].data.catalogHint.benefitId), false);
  assert.equal(result.drafts.some((draft) => draft.data.catalogHint.benefitId === first.drafts[1].data.catalogHint.benefitId), true);
});

test("issuer-curated benefit drafts keep exact source identity through idempotent preparation", () => {
  const productId = "us-synchrony-mylowes-pro-rewards-amex";
  const product = getCardCatalogProductById(productId);
  const first = catalogBenefitDraftCommands({ accountRef: ACCOUNT, productId, now: NOW });
  assert.equal(first.drafts.length, 4);
  assert.equal(first.drafts.every((draft) => draft.data.catalogHint.version === product.catalogSourceId), true);
  assert.equal(product.catalogSourceId, "family-os-issuer-curated@2026-12-13");

  const ignoredCommunityIdentity = catalogBenefitDraftCommands({
    accountRef: ACCOUNT,
    productId,
    existing: [{ accountId: ACCOUNT, catalogHint: {
      version: "opencard-db@0.4.2", productId, benefitId: first.drafts[0].data.catalogHint.benefitId,
    } }],
    now: NOW,
  });
  assert.equal(ignoredCommunityIdentity.drafts.length, 4,
    "a community snapshot identity cannot suppress a draft for a separately issuer-curated product");
  assert.equal(ignoredCommunityIdentity.alreadyPreparedCount, 0);

  const exactReplay = catalogBenefitDraftCommands({
    accountRef: ACCOUNT,
    productId,
    existing: first.drafts.map((draft) => ({ accountId: ACCOUNT, catalogHint: {
      version: draft.data.catalogHint.version, productId, benefitId: draft.data.catalogHint.benefitId,
    } })),
    now: NOW,
  });
  assert.equal(exactReplay.drafts.length, 0);
  assert.equal(exactReplay.alreadyPreparedCount, 4);
});

test("catalog draft creation rejects malformed account and discontinued or unsupported products", () => {
  assert.throws(() => catalogBenefitDraftCommands({ accountRef: "not-a-uuid", productId: PRODUCT, now: NOW }), /account_reference_invalid/);
  assert.throws(() => catalogBenefitDraftCommands({ accountRef: ACCOUNT, productId: "not-a-product", now: NOW }), /catalog_product_unavailable/);
  assert.throws(() => catalogBenefitDraftCommands({ accountRef: ACCOUNT, productId: "us-bank-of-america-free-spirit", now: NOW }), /catalog_product_unavailable/);
});

test("an active held account can prepare catalog hints for an unavailable application product", () => {
  const productId = "us-td-aeroplan-visa-signature";
  const result = catalogBenefitDraftCommands({ accountRef: ACCOUNT, productId, allowHeldAccount: true, now: NOW });
  assert.equal(result.drafts.length, 1);
  assert.equal(result.drafts[0].data.catalogHint.productId, productId);
  assert.equal(result.drafts[0].data.status, "unknown");
  assert.equal(result.drafts[0].data.ownerConfirmedTerms, false);
  assert.equal(result.drafts[0].data.catalogHint.applicability, "unknown");
  assert.throws(() => catalogBenefitDraftCommands({ accountRef: ACCOUNT, productId, now: NOW }), /catalog_product_unavailable/,
    "the default standalone draft API continues to reject products unavailable for new applications");
});

test("recognized Platinum source additions become replay-safe unknown benefit drafts automatically", () => {
  const productId = "us-amex-platinum";
  const result = catalogBenefitDraftCommands({ accountRef: ACCOUNT, productId, now: NOW });
  const addedIds = ["hotel-credit", "clear-credit", "resy-credit", "digital-entertainment-credit", "lululemon-credit", "walmart-plus-credit", "oura-ring-credit"];
  assert.equal(result.drafts.length, 13);
  assert.equal(result.unsupportedCount, 0);
  for (const benefitId of addedIds) {
    const draft = result.drafts.find((item) => item.data.catalogHint.benefitId === benefitId);
    assert.ok(draft, `${benefitId} is prepared automatically`);
    assert.equal(draft.data.status, "unknown");
    assert.equal(draft.data.ownerConfirmedTerms, false);
    assert.equal(draft.data.ownerConfirmedEnrollment, false);
    assert.equal(draft.data.capMinor, null);
    assert.equal(draft.data.cadence, null);
    assert.equal(draft.data.effectiveFrom, null);
    assert.equal(draft.data.effectiveTo, null);
    assert.equal(draft.data.catalogHint.applicability, "unknown");
    assert.equal(draft.data.catalogHint.attribution, "issuer");
  }
  const retry = catalogBenefitDraftCommands({ accountRef: ACCOUNT, productId, now: "2026-12-07T12:00:00.000Z" });
  assert.deepEqual(retry.drafts.map(({ recordRef, clientActionId }) => ({ recordRef, clientActionId })),
    result.drafts.map(({ recordRef, clientActionId }) => ({ recordRef, clientActionId })));
});

test("catalog drafts remain available when an official product URL is withheld", () => {
  const result = catalogBenefitDraftCommands({ accountRef: ACCOUNT, productId: "us-icbc-us-premier-visa-signature", now: NOW });
  assert.equal(result.drafts.length, 1);
  for (const draft of result.drafts) {
    assert.equal(draft.data.catalogHint.officialUrl, null);
    assert.equal(draft.data.catalogHint.officialUrlWithheld, true);
    assert.equal(draft.data.catalogHint.sourceCount, 1);
    assert.equal(draft.data.catalogHint.sourceOmissionCount, 1);
    assert.equal(draft.data.catalogHint.sourceUrls.length, 0);
    assert.equal(draft.data.status, "unknown");
    assert.equal(draft.data.catalogHint.applicability, "unknown");
  }
});

test("every in-scope catalog benefit outline persists as an encrypted owner-private draft", () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const walletRepository = createWalletRepository(db, createPayloadCryptor({
    activeKeyId: "all-catalog-benefit-test",
    resolveKey: () => Buffer.alloc(32, 0x5c),
  }));
  try {
    const products = CARD_CATALOG_SNAPSHOT.products
      .map(({ id }) => getCardCatalogProductById(id))
      .filter((product) => product?.benefits.length > 0);
    assert.equal(products.length, 240);
    let outlineCount = 0;
    let persistedCount = 0;
    for (const product of products) {
      const result = catalogBenefitDraftCommands({
        accountRef: randomUUID(), productId: product.id, allowHeldAccount: true, now: NOW,
      });
      assert.equal(result.unsupportedCount, 0, product.id);
      outlineCount += product.benefits.length;
      for (const draft of result.drafts) {
        const created = walletRepository.createWalletRecord(owner, {
          recordRef: draft.recordRef, recordType: "benefit", schemaVersion: 1, status: "active",
          data: draft.data, clientActionId: draft.clientActionId, now: NOW,
        });
        assert.equal(created.replayed, false, `${product.id}:${draft.data.catalogHint.benefitId}`);
        persistedCount += 1;
      }
    }
    assert.equal(persistedCount, outlineCount);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM wallet_records WHERE record_type = 'benefit'").get().count, outlineCount);
  } finally { close(); }
});

test("new current issuer outlines enter the same automatic unknown-terms draft path", () => {
  const reserve = getCardCatalogProductById("us-chase-sapphire-reserve");
  const result = catalogBenefitDraftCommands({ accountRef: ACCOUNT, productId: reserve.id, now: NOW });
  const expected = [
    "ihg-platinum-status", "apple-subscriptions", "doordash-membership", "doordash-promos",
    "stubhub-credit", "lyft-ride-credit-points", "peloton-credit-points",
  ];
  for (const benefitId of expected) {
    const draft = result.drafts.find((item) => item.data.catalogHint.benefitId === benefitId);
    assert.ok(draft, benefitId);
    assert.equal(draft.data.status, "unknown");
    assert.equal(draft.data.ownerConfirmedTerms, false);
    assert.equal(draft.data.enrollmentRequirement, "unknown");
    assert.equal(draft.data.catalogHint.applicability, "unknown");
  }
  assert.equal(result.unsupportedCount, 0);
});
