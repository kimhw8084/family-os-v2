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
import { issuerBenefitSourceCandidates } from "../../packages/modules/wallet/issuer-benefit-intelligence.mjs";
import { createIssuerBenefitIntelligenceWorker } from "../../packages/modules/wallet/issuer-benefit-worker.mjs";
import { createIssuerTransactionReconciler } from "../../packages/modules/wallet/issuer-transaction-reconciler.mjs";
import { catalogBonusDraftCommand } from "../../packages/modules/wallet/src/catalog-bonus-drafts.ts";
import { issuerBonusActivityCandidates } from "../../packages/modules/wallet/src/issuer-bonus-candidates.ts";
import { validateBonusContractData } from "../../packages/modules/wallet/src/bonus-workflow.ts";
import { fixture } from "../platform/helpers.mjs";

const NOW = "2026-12-07T12:00:00.000Z";
const PRODUCT_ID = "us-icbc-us-premier-visa-signature";
const DISNEY_PRODUCT_ID = "us-chase-disney-inspire";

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

test("official issuer offer acquisition flows into the private bonus draft with provenance and no account-level inference", async () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "family-os-issuer-offer-chain-"));
  const path = join(root, "household.sqlite3");
  const encryptionKey = Buffer.alloc(32, 0x65);
  const product = getCardCatalogProductById(DISNEY_PRODUCT_ID);
  const sourceUrl = "https://creditcards.chase.com/rewards-credit-cards/disney/inspire";
  assert.ok(product?.signupBonus && product.officialUrl === sourceUrl);
  const ownerId = "synthetic_issuer_offer_owner";
  const issuerAccountRef = createHash("sha256").update("synthetic Disney card account").digest("hex");
  const sourceHtml = `<html><body><h3>$200 Statement Credit</h3>
    <p>New cardmember offer: earn a $200 statement credit after spending $1,000 in the first 3 months.</p>
    <h3>Card Benefits</h3><p>Cardmembers receive eligible account benefits subject to the full terms.</p></body></html>`;
  let db;
  try {
    db = openDatabase(path, { encryptionKey });
    const household = createHousehold(db, { ownerUserId: ownerId, displayName: "Synthetic Home", now: NOW });
    let owner = resolvePrincipal(db, { householdId: household.householdId, userId: ownerId });
    let walletRepository = repository(db);
    const cardRef = randomUUID();
    const data = cardData(cardRef, product, issuerAccountRef);
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data, clientActionId: randomUUID(), now: NOW,
    });
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async (url) => {
        assert.equal(String(url), sourceUrl);
        return new Response(sourceHtml, { status: 200, headers: { "content-type": "text/html" } });
      },
    });
    assert.equal((await worker.runOneTick({ now: NOW })).kind, "catalog_benefit_preparation");
    const command = catalogBonusDraftCommand({ recordRef: cardRef, data }, NOW);
    assert.ok(command);
    let record = walletRepository.readWalletRecord(owner, command.recordRef);
    assert.equal(record.data.ownerConfirmedTerms, false);
    const acquired = await worker.runOneTick({ now: NOW });
    assert.equal(acquired.success, true, JSON.stringify(acquired));
    assert.equal(acquired.bonusPropagatedCount, 1, "one source snapshot automatically updates the existing private card offer draft");
    record = walletRepository.readWalletRecord(owner, command.recordRef);
    const projected = record.data.catalogHint.issuerOffers;
    assert.equal(projected.state, "source_candidates_unconfirmed");
    assert.equal(projected.partialCoverage, true);
    assert.equal(projected.applicability, "unknown");
    assert.deepEqual(projected.candidates.map(({ rewardKind, rewardMinor, minimumSpendMinor, windowMonths, startsOn, endsOn }) =>
      ({ rewardKind, rewardMinor, minimumSpendMinor, windowMonths, startsOn, endsOn })), [{
      rewardKind: "cash", rewardMinor: 20_000, minimumSpendMinor: 100_000, windowMonths: 3, startsOn: null, endsOn: null,
    }]);
    const issuerSource = projected.candidates[0].sources[0];
    assert.equal(issuerSource.url, sourceUrl);
    assert.match(issuerSource.snapshotRef, /^[0-9a-f-]{36}$/);
    assert.equal(issuerSource.freshness, "fresh");
    assert.equal(issuerSource.evidenceQuote, "New cardmember offer: earn a $200 statement credit after spending $1,000 in the first 3 months.");
    assert.equal(record.data.ownerConfirmedTerms, false);
    assert.equal(record.data.startsOn, null);
    assert.equal(record.data.endsOn, null, "public duration never becomes this account's deadline");
    assert.equal(record.data.sourceEvidenceRef, null, "public terms are candidate evidence, not account acceptance evidence");
    assert.equal(record.data.reward.value, "20000", "source acquisition does not overwrite the separate community estimate");
    assert.deepEqual(issuerBonusActivityCandidates({
      contract: record.data,
      card: { recordRef: cardRef, status: "active", data },
      observations: [{ observationRef: randomUUID(), issuerAccountRef, amountMinor: 200_000, currency: "USD", transactionDate: "2026-12-01", pending: false, sourceAuthorized: true }],
    }), [], "public offer candidates cannot trigger spend attribution or bonus completion");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM wallet_records WHERE record_type = 'bonus_contract'").get().count, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM wallet_records WHERE record_type = 'bonus_posting'").get().count, 0);

    const version = record.version;
    db.close();
    db = openDatabase(path, { encryptionKey });
    owner = resolvePrincipal(db, { householdId: household.householdId, userId: ownerId });
    walletRepository = repository(db);
    record = walletRepository.readWalletRecord(owner, command.recordRef);
    assert.equal(record.data.catalogHint.issuerOffers.candidates[0].sources[0].snapshotRef, issuerSource.snapshotRef,
      "the evidence link remains durable across encrypted database reopen");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots WHERE product_id = ?").get(DISNEY_PRODUCT_ID).count, 1);
    db.prepare("UPDATE issuer_benefit_source_state SET next_attempt_at = ? WHERE product_id = ?")
      .run("2026-12-14T11:59:59.000Z", DISNEY_PRODUCT_ID);
    const replay = await createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async (url) => {
        assert.equal(String(url), sourceUrl);
        return new Response(sourceHtml, { status: 200, headers: { "content-type": "text/html" } });
      },
    }).runOneTick({ now: "2026-12-14T12:00:00.000Z" });
    assert.equal(replay.success, true, "a scheduled same-content refresh still runs through the source worker");
    assert.equal(replay.changed, false);
    assert.equal(replay.bonusPropagatedCount, 0, "volatile fetch time does not rewrite unchanged offer evidence");
    record = walletRepository.readWalletRecord(owner, command.recordRef);
    assert.equal(record.version, version, "same-content source refresh leaves the private candidate revision unchanged");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots WHERE product_id = ?").get(DISNEY_PRODUCT_ID).count, 1,
      "same-content refresh retains one immutable issuer snapshot");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM wallet_records WHERE record_type = 'bonus_contract'").get().count, 1,
      "replay never duplicates the household offer draft");
  } finally {
    db?.close();
    encryptionKey.fill(0);
    rmSync(root, { recursive: true, force: true });
  }
});

test("source-backed offer discovery still creates a private review candidate when the community catalog has no complete bonus hint", async () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "family-os-issuer-only-offer-"));
  const path = join(root, "household.sqlite3");
  const encryptionKey = Buffer.alloc(32, 0x66);
  const product = getCardCatalogProductById(DISNEY_PRODUCT_ID);
  const sourceUrl = "https://creditcards.chase.com/rewards-credit-cards/disney/inspire";
  const sourceHtml = `<html><body><h3>New cardmember offer</h3>
    <p>Earn a $200 statement credit after spending $1,000 in the first 3 months.</p></body></html>`;
  let db;
  try {
    db = openDatabase(path, { encryptionKey });
    const household = createHousehold(db, { ownerUserId: "synthetic_no_catalog_hint_owner", displayName: "Synthetic Home", now: NOW });
    const owner = resolvePrincipal(db, { householdId: household.householdId, userId: "synthetic_no_catalog_hint_owner" });
    const walletRepository = repository(db);
    const cardRef = randomUUID();
    const data = { ...cardData(cardRef, product, createHash("sha256").update("synthetic issuer only account").digest("hex")), catalogSignupBonusHint: null };
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data, clientActionId: randomUUID(), now: NOW,
    });
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository, fetchImpl: async (url) => {
        assert.equal(String(url), sourceUrl);
        return new Response(sourceHtml, { status: 200, headers: { "content-type": "text/html" } });
      },
    });
    const prepared = await worker.runOneTick({ now: NOW });
    assert.equal(prepared.kind, "catalog_benefit_preparation");
    assert.equal(prepared.bonusDraftCreatedCount, 0, "an incomplete community hint is not converted into a financial estimate");
    const acquired = await worker.runOneTick({ now: NOW });
    assert.equal(acquired.success, true);
    assert.equal(acquired.bonusPropagatedCount, 1, "official source evidence triggers its own review workflow");
    const records = walletRepository.listWalletRecords(owner, { recordType: "bonus_contract", limit: 20 });
    assert.equal(records.length, 1);
    const candidate = records[0];
    assert.equal(candidate.data.catalogHint.kind, "issuer_acquisition_offer_review");
    assert.equal(candidate.data.catalogHint.issuerOnly, true);
    assert.equal(candidate.data.ownerConfirmedTerms, false);
    assert.equal(candidate.data.reward.kind, "status", "unknown public offer terms are not converted into a numeric account reward");
    assert.equal(candidate.data.thresholdMinor, null);
    assert.equal(candidate.data.startsOn, null);
    assert.equal(candidate.data.endsOn, null);
    assert.equal(candidate.data.catalogHint.issuerOffers.candidates[0].rewardMinor, 20_000);
    assert.equal(candidate.data.catalogHint.issuerOffers.candidates[0].minimumSpendMinor, 100_000);
    assert.deepEqual(issuerBonusActivityCandidates({
      contract: candidate.data, card: { recordRef: cardRef, status: "active", data },
      observations: [{ observationRef: randomUUID(), issuerAccountRef: data.issuerAccountRef,
        amountMinor: 200_000, currency: "USD", transactionDate: "2026-12-01", pending: false, sourceAuthorized: true }],
    }), [], "publicly discovered terms cannot trigger transaction-to-offer attribution");
    await worker.runOneTick({ now: "2026-12-07T12:00:05.000Z" });
    assert.equal(walletRepository.listWalletRecords(owner, { recordType: "bonus_contract", limit: 20 }).length, 1,
      "worker replay is idempotent when the community catalog has no offer amount");
  } finally {
    db?.close();
    encryptionKey.fill(0);
    rmSync(root, { recursive: true, force: true });
  }
});

test("different official welcome offers remain separately visible and explicitly unreconciled", async () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const walletRepository = repository(db);
  const product = getCardCatalogProductById("us-amex-gold");
  const [sourceA, sourceB] = issuerBenefitSourceCandidates(product);
  assert.ok(sourceA && sourceB && sourceA !== sourceB);
  const cardRef = randomUUID();
  const data = { ...cardData(cardRef, product, createHash("sha256").update("synthetic conflicting issuer offer card").digest("hex")),
    catalogSignupBonusHint: null };
  const sourceText = new Map([
    [sourceA, `<h2>New cardmember offer</h2><p>Earn 60,000 Membership Rewards points after you spend $4,000 in purchases within 6 months.</p>`],
    [sourceB, `<h2>New cardmember offer</h2><p>Earn 75,000 Membership Rewards points after you spend $6,000 in purchases within 6 months.</p>`],
  ]);
  try {
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data, clientActionId: randomUUID(), now: NOW,
    });
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async (url) => {
        const document = sourceText.get(String(url));
        assert.ok(document, `only curated product source routes may be fetched: ${String(url)}`);
        return new Response(document, { status: 200, headers: { "content-type": "text/html" } });
      },
    });
    assert.equal((await worker.runOneTick({ now: NOW })).kind, "catalog_benefit_preparation");
    let acquired = await worker.runOneTick({ now: NOW });
    assert.equal(acquired.success, true);
    acquired = await worker.runOneTick({ now: "2026-12-07T12:00:00.001Z" });
    assert.equal(acquired.success, true);
    assert.equal(acquired.bonusPropagatedCount, 1);
    const candidates = walletRepository.listWalletRecords(owner, { recordType: "bonus_contract", limit: 20 });
    assert.equal(candidates.length, 1);
    const review = candidates[0].data;
    assert.equal(review.catalogHint.issuerOffers.reconciliationState, "multiple_public_candidates_unreconciled");
    assert.deepEqual(review.catalogHint.issuerOffers.candidates.map(({ rewardUnits, minimumSpendMinor, corroboratingSourceCount }) =>
      ({ rewardUnits, minimumSpendMinor, corroboratingSourceCount })), [
      { rewardUnits: 60_000, minimumSpendMinor: 400_000, corroboratingSourceCount: 1 },
      { rewardUnits: 75_000, minimumSpendMinor: 600_000, corroboratingSourceCount: 1 },
    ]);
    assert.equal(review.ownerConfirmedTerms, false);
    assert.equal(review.reward.kind, "status", "no conflicting variant becomes the tracked welcome offer");
    assert.equal(review.thresholdMinor, null);
  } finally { close(); }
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
