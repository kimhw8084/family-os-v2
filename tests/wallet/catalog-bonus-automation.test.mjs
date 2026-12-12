import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../../packages/platform/db/index.mjs";
import { resolvePrincipal } from "../../packages/platform/authz/index.mjs";
import { createHousehold } from "../../packages/platform/household/index.mjs";
import { createPayloadCryptor } from "../../packages/platform/crypto/index.mjs";
import { createWalletRepository } from "../../packages/modules/wallet/persistence.mjs";
import { getCardCatalogMetadata, getCardCatalogProductById } from "../../packages/modules/wallet/card-catalog.mjs";
import { createIssuerBenefitIntelligenceWorker } from "../../packages/modules/wallet/issuer-benefit-worker.mjs";
import { createIssuerTransactionReconciler } from "../../packages/modules/wallet/issuer-transaction-reconciler.mjs";
import { catalogBonusDraftCommand } from "../../packages/modules/wallet/src/catalog-bonus-drafts.ts";
import { issuerBonusActivityCandidates } from "../../packages/modules/wallet/src/issuer-bonus-candidates.ts";
import { validateBonusContractData } from "../../packages/modules/wallet/src/bonus-workflow.ts";
import { fixture } from "../platform/helpers.mjs";

const NOW = "2026-12-07T12:00:00.000Z";
const PRODUCT_ID = "us-icbc-us-premier-visa-signature";

function cardData(recordRef, product, issuerAccountRef) {
  return {
    id: recordRef,
    lifecycle: "discovered",
    issuerAccountRef,
    product: { status: "observed_unconfirmed", value: product.name, provenance: null },
    issuer: { status: "observed_unconfirmed", value: product.issuer, provenance: null },
    catalogProductId: product.id,
    catalogSnapshotVersion: getCardCatalogMetadata().version,
    catalogLastVerified: product.lastVerified,
    catalogOfficialUrl: product.officialUrl,
    catalogSignupBonusHint: product.signupBonus,
  };
}

function repository(db) {
  const cryptor = createPayloadCryptor({ activeKeyId: "catalog-bonus-test", resolveKey: () => Buffer.alloc(32, 0x63) });
  return createWalletRepository(db, cryptor);
}

test("authorized card discovery automatically prepares a no-link welcome reference through encrypted persistence and replay", async () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "family-os-catalog-bonus-"));
  const path = join(root, "household.sqlite3");
  const encryptionKey = Buffer.alloc(32, 0x64);
  const product = getCardCatalogProductById(PRODUCT_ID);
  assert.ok(product?.signupBonus);
  assert.equal(product.sourceScopeNote, null, "the community reference is not archived or excluded by source scope");
  const ownerId = "synthetic_bonus_owner";
  const issuerAccountRef = createHash("sha256").update("synthetic issuer account for bonus candidate").digest("hex");
  let db;
  try {
    db = openDatabase(path, { encryptionKey });
    const household = createHousehold(db, { ownerUserId: ownerId, displayName: "Synthetic Home", now: NOW });
    let owner = resolvePrincipal(db, { householdId: household.householdId, userId: ownerId });
    let walletRepository = repository(db);
    assert.equal(product.officialUrl, null, "the fixture exercises a product with no safe issuer URL");
    const controlCardRef = randomUUID();
    walletRepository.createWalletRecord(owner, {
      recordRef: controlCardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: { id: controlCardRef, lifecycle: "active",
        issuerAccountRef: createHash("sha256").update("control account").digest("hex"),
        product: { status: "owner_confirmed", value: "Existing synthetic card" } },
      clientActionId: randomUUID(), now: NOW,
    });
    const sourceObservation = {
      observationRef: randomUUID(), issuerAccountRef, accountType: "credit", amountMinor: 12_000,
      minorUnitExponent: 2, currency: "USD", transactionDate: "2026-12-01", pending: false,
      state: "active", sourceAuthorized: true, sourceLabel: "Synthetic authorized issuer source",
      merchantName: "SYNTHETIC MARKET", name: "SYNTHETIC MARKET", accountName: product.name,
      accountMask: "•••• 1234", observedAt: NOW,
    };
    const reconciler = createIssuerTransactionReconciler(db, { walletRepository, plaidTransactionsService: {
      listTransactions: () => ({ items: [sourceObservation], nextCursor: null }),
    } });
    const discovery = reconciler.runOneTick({ now: NOW });
    assert.equal(discovery.cardDiscovery.created, 1, "the authorized exact account name creates a private discovered card record");
    const inputCard = walletRepository.listWalletRecords(owner, { recordType: "card_account", limit: 20 })
      .find((record) => record.data.issuerAccountRef === issuerAccountRef);
    assert.ok(inputCard);
    assert.equal(inputCard.data.lifecycle, "discovered");
    assert.equal(inputCard.data.product.status, "observed_unconfirmed");
    assert.equal(inputCard.data.catalogOfficialUrl, null);
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async () => { throw new Error("This first tick must only prepare local catalog references"); },
    });
    const prepared = await worker.runOneTick({ now: NOW });
    assert.equal(prepared.kind, "catalog_benefit_preparation");
    assert.equal(prepared.bonusDraftCreatedCount, 1);
    const expected = catalogBonusDraftCommand(inputCard, NOW);
    assert.ok(expected);
    let candidate = walletRepository.readWalletRecord(owner, expected.recordRef);
    assert.equal(candidate.recordType, "bonus_contract");
    assert.equal(candidate.data.status, "estimated");
    assert.equal(candidate.data.ownerConfirmedTerms, false);
    assert.equal(candidate.data.accountRef, inputCard.recordRef);
    assert.equal(candidate.data.startsOn, null);
    assert.equal(candidate.data.endsOn, null, "catalog months are not converted to the account offer deadline");
    assert.equal(candidate.data.sourceEvidenceRef, null, "the general product URL is not accepted-offer evidence");
    assert.equal(candidate.data.sourceAsOf, null, "catalog publication time is not an issuer terms date");
    assert.equal(candidate.data.catalogHint.ownerOfferVerified, false);
    assert.equal(candidate.data.catalogHint.officialProductUrl, null);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM wallet_records WHERE record_type = 'bonus_contract'").get().count, 1);

    const observation = {
      observationRef: randomUUID(), issuerAccountRef, accountType: "credit", amountMinor: 12_000,
      minorUnitExponent: 2, currency: "USD", transactionDate: "2026-12-01", pending: false,
      state: "active", sourceAuthorized: true, sourceLabel: "Synthetic authorized source", name: "SYNTHETIC MARKET",
      observedAt: NOW,
    };
    assert.deepEqual(issuerBonusActivityCandidates({
      contract: candidate.data,
      card: { recordRef: inputCard.recordRef, status: "active", data: inputCard.data },
      observations: [observation],
    }), [], "estimated terms and missing offer dates never trigger bonus matching");

    db.close();
    db = openDatabase(path, { encryptionKey });
    owner = resolvePrincipal(db, { householdId: household.householdId, userId: ownerId });
    walletRepository = repository(db);
    candidate = walletRepository.readWalletRecord(owner, expected.recordRef);
    assert.equal(candidate.data.catalogHint.description, product.signupBonus.description);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM wallet_records WHERE record_type = 'bonus_contract'").get().count, 1,
      "the candidate is durably persisted in the private household database");
    await createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async () => { throw new Error("Synthetic issuer fetch intentionally unavailable"); },
    }).runOneTick({ now: "2026-12-07T12:00:05.000Z" });
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM wallet_records WHERE record_type = 'bonus_contract'").get().count, 1,
      "worker replay after database reopen does not duplicate the generated candidate");
  } finally {
    db?.close();
    encryptionKey.fill(0);
    rmSync(root, { recursive: true, force: true });
  }
});

test("an active owner-entered welcome offer suppresses a duplicate community reference", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const walletRepository = repository(db);
  const product = getCardCatalogProductById(PRODUCT_ID);
  assert.ok(product?.signupBonus);
  const cardRef = randomUUID();
  const issuerAccountRef = createHash("sha256").update("synthetic owner entered offer card").digest("hex");
  const data = cardData(cardRef, product, issuerAccountRef);
  try {
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data, clientActionId: randomUUID(), now: NOW,
    });
    const ownerOfferRef = randomUUID();
    walletRepository.createWalletRecord(owner, {
      recordRef: ownerOfferRef, recordType: "bonus_contract", schemaVersion: 1, status: "active",
      data: validateBonusContractData(ownerOfferRef, {
        title: "Owner accepted offer", offerType: "welcome", rewardKind: "points", rewardValue: "40000",
        currency: "USD", minimumSpend: "3000", startsOn: "2026-12-01", endsOn: "2027-03-01",
        accountRef: cardRef, sourceLabel: "Owner reviewed issuer notice", sourceEvidenceRef: "https://issuer.example/offer",
        sourceAsOf: "2026-12-01", ownerConfirmedTerms: true,
      }, NOW),
      clientActionId: randomUUID(), now: NOW,
    });
    const prepared = await createIssuerBenefitIntelligenceWorker(db, {
      walletRepository, fetchImpl: async () => { throw new Error("No external source request expected"); },
    }).runOneTick({ now: NOW });
    assert.equal(prepared.kind, "catalog_benefit_preparation");
    assert.equal(prepared.bonusDraftCreatedCount, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM wallet_records WHERE record_type = 'bonus_contract'").get().count, 1);
  } finally { close(); }
});
