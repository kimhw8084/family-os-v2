import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createWalletRepository } from "../../packages/modules/wallet/persistence.mjs";
import { createPayloadCryptor } from "../../packages/platform/crypto/index.mjs";
import { calculateBenefitBalance } from "../../packages/modules/wallet/src/benefit-workflow.ts";
import { bonusProgress } from "../../packages/modules/wallet/src/bonus-workflow.ts";
import { issuerBenefitUseRecordRef } from "../../packages/modules/wallet/src/issuer-benefit-candidates.ts";
import { createIssuerTransactionReconciler } from "../../packages/modules/wallet/issuer-transaction-reconciler.mjs";
import { fixture } from "../platform/helpers.mjs";

const NOW = "2026-12-07T12:00:00.000Z";
const DATE = "2026-12-01";

function makeObservation({ amountMinor, name, merchantName = name, accountRef, date = DATE, pending = false, authorized = true, observationRef = randomUUID() }) {
  return {
    observationRef, issuerAccountRef: accountRef, accountType: "credit", amountMinor,
    minorUnitExponent: 2, currency: "USD", transactionDate: date, pending, state: "active",
    sourceAuthorized: authorized, sourceLabel: "Mock linked bank", merchantName, name,
    observedAt: NOW,
  };
}

function makeRule({ id, cardRef, label, descriptor, evidenceRef }) {
  const provenance = {
    sourceId: "owner-confirmed-fixture", evidenceRef, capturedAt: NOW, asOf: DATE, policyVersion: "test-v1",
  };
  return {
    id, label, accountId: cardRef, currency: "USD", capMinor: 5_000, cadence: "monthly",
    timezone: "America/Chicago", anniversaryAnchor: null, effectiveFrom: "2026-01-01", effectiveTo: null,
    scope: "account", enrollmentRequired: false, status: "confirmed", provenance,
    enrollment: { status: "confirmed", value: false, provenance }, enrollmentRequirement: "not_required",
    sourceEvidenceRef: evidenceRef, sourceLabel: "Issuer evidence reviewed by owner", ownerConfirmedTerms: true,
    ownerConfirmedEnrollment: true,
    issuerCreditMatch: {
      version: 1, descriptor, sourceEvidenceRef: evidenceRef, sourceAsOf: DATE,
      observedCount: 2, distinctMonthCount: 2, ownerConfirmed: true,
    },
    issuerPurchaseMatch: null,
  };
}

function seedRecord(walletRepository, owner, { recordRef, recordType, data }) {
  walletRepository.createWalletRecord(owner, {
    recordRef, recordType, schemaVersion: 1, status: "active", data,
    clientActionId: randomUUID(), now: NOW,
  });
}

test("authorized posted credits and offer-window purchases are automatically persisted once, with ambiguous attribution held", () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-reconcile-test", resolveKey: () => Buffer.alloc(32, 0x52) });
  const walletRepository = createWalletRepository(db, cryptor);
  const cardRef = randomUUID();
  const accountRef = createHash("sha256").update("synthetic-issuer-account").digest("hex");
  const sourceEvidence = `familyos://issuer-observation/${randomUUID()}`;
  const credit = makeObservation({ amountMinor: -1_500, name: "STREAMING CREDIT", accountRef });
  const travelCredit = makeObservation({ amountMinor: -2_000, name: "TRAVEL CREDIT", accountRef });
  const purchase = makeObservation({ amountMinor: 12_345, name: "GROCERY MARKET", accountRef });
  const ambiguous = makeObservation({ amountMinor: -2_500, name: "SHARED CREDIT", accountRef });
  const unauthorized = makeObservation({ amountMinor: -900, name: "STREAMING CREDIT", accountRef, authorized: false });
  const cappedFirst = makeObservation({ amountMinor: -4_000, name: "CAP CREDIT", accountRef,
    observationRef: "55555555-5555-4555-8555-555555555551" });
  const cappedSecond = makeObservation({ amountMinor: -3_000, name: "CAP CREDIT", accountRef,
    observationRef: "55555555-5555-4555-8555-555555555552" });
  const observations = [credit, travelCredit, purchase, ambiguous, unauthorized, cappedFirst, cappedSecond];
  const card = {
    id: cardRef, lifecycle: "active", issuerAccountRef: accountRef,
    product: { status: "confirmed", value: "Synthetic issuer card", provenance: null },
  };
  seedRecord(walletRepository, owner, { recordRef: cardRef, recordType: "card_account", data: card });

  const streamingRule = makeRule({ id: randomUUID(), cardRef, label: "Streaming credit", descriptor: "STREAMING CREDIT", evidenceRef: sourceEvidence });
  const travelRule = makeRule({ id: randomUUID(), cardRef, label: "Travel credit A", descriptor: "TRAVEL CREDIT", evidenceRef: sourceEvidence });
  const duplicateTravelRule = makeRule({ id: randomUUID(), cardRef, label: "Travel credit B", descriptor: "TRAVEL CREDIT", evidenceRef: sourceEvidence });
  const ambiguousRuleA = makeRule({ id: randomUUID(), cardRef, label: "Shared credit A", descriptor: "SHARED CREDIT", evidenceRef: sourceEvidence });
  const ambiguousRuleB = makeRule({ id: randomUUID(), cardRef, label: "Shared credit B", descriptor: "SHARED CREDIT", evidenceRef: sourceEvidence });
  const cappedRule = { ...makeRule({ id: randomUUID(), cardRef, label: "Capped credit", descriptor: "CAP CREDIT", evidenceRef: sourceEvidence }), capMinor: 5_000 };
  for (const rule of [streamingRule, travelRule, duplicateTravelRule, ambiguousRuleA, ambiguousRuleB, cappedRule]) {
    seedRecord(walletRepository, owner, { recordRef: rule.id, recordType: "benefit", data: rule });
  }

  const offerRef = randomUUID();
  const bonusSource = `familyos://issuer-observation/${randomUUID()}`;
  const contract = {
    recordRef: offerRef, id: offerRef, title: "Owner confirmed welcome offer", offerType: "welcome",
    reward: { kind: "points", value: "50000", currency: null }, currency: "USD", thresholdMinor: 300_000,
    startsOn: "2026-11-01", endsOn: "2027-01-31", status: "confirmed",
    provenance: { sourceId: "owner", evidenceRef: bonusSource, capturedAt: NOW, asOf: DATE, policyVersion: "owner-v1" },
    accountRef: cardRef, sourceLabel: "Owner reviewed offer terms", sourceEvidenceRef: bonusSource,
    sourceAsOf: DATE, ownerConfirmedTerms: true,
  };
  seedRecord(walletRepository, owner, { recordRef: offerRef, recordType: "bonus_contract", data: contract });

  let listCalls = 0;
  const service = {
    listTransactions(requestPrincipal, { cursor = null } = {}) {
      assert.equal(requestPrincipal.householdId, owner.householdId);
      assert.equal(requestPrincipal.userId, owner.userId);
      listCalls += 1;
      if (cursor !== null) throw new Error("unexpected cursor");
      return { items: observations, nextCursor: null };
    },
  };
  const reconciler = createIssuerTransactionReconciler(db, { walletRepository, plaidTransactionsService: service });

  try {
    const first = reconciler.runOneTick({ now: NOW });
    assert.deepEqual(first, {
      attempted: true, success: true, scanned: observations.length,
      benefitCreated: 2, bonusCreated: 1, bonusRefundCreated: 0, ambiguousCredits: 2, truncated: false,
    });
    assert.equal(listCalls, 1);

    const benefitUseRef = issuerBenefitUseRecordRef(streamingRule.id, credit.observationRef);
    const benefitUse = walletRepository.readWalletRecord(owner, benefitUseRef);
    assert.equal(benefitUse.recordType, "benefit_use");
    assert.equal(benefitUse.data.sourceEvidenceRef, `familyos://issuer-observation/${credit.observationRef}`);
    assert.equal(benefitUse.data.amountMinor, 1_500);
    assert.equal(benefitUse.data.evidence, "confirmed");
    assert.equal(benefitUse.data.posting, "posted");
    assert.equal(benefitUse.data.sourceLabel, "Automatically reconciled · STREAMING CREDIT");
    const balance = calculateBenefitBalance(streamingRule, [benefitUse.data], NOW);
    assert.equal(balance.confirmedUsed.minor, 1_500);
    assert.equal(balance.confirmedRemaining.minor, 3_500);
    assert.throws(() => walletRepository.readWalletRecord(owner, issuerBenefitUseRecordRef(travelRule.id, travelCredit.observationRef)),
      (error) => error?.code === "not_found", "a transaction matching two confirmed benefit rules is not automatically attributed");
    assert.throws(() => walletRepository.readWalletRecord(owner, issuerBenefitUseRecordRef(streamingRule.id, unauthorized.observationRef)),
      (error) => error?.code === "not_found", "a source observation without current authorization is never persisted");
    const cappedUseRef = issuerBenefitUseRecordRef(cappedRule.id, cappedFirst.observationRef);
    const cappedUse = walletRepository.readWalletRecord(owner, cappedUseRef);
    assert.equal(cappedUse.data.amountMinor, 4_000);
    assert.throws(() => walletRepository.readWalletRecord(owner, issuerBenefitUseRecordRef(cappedRule.id, cappedSecond.observationRef)),
      (error) => error?.code === "not_found", "a later credit that exceeds the remaining period cap stays unassigned");

    const bonusActivityRow = db.prepare(`SELECT record_ref AS recordRef FROM wallet_records
      WHERE household_id = ? AND owner_id = ? AND record_type = 'bonus_posting'`).get(owner.householdId, owner.userId);
    assert.ok(bonusActivityRow);
    const bonusActivity = walletRepository.readWalletRecord(owner, bonusActivityRow.recordRef);
    assert.equal(bonusActivity.data.contractRef, offerRef);
    assert.equal(bonusActivity.data.amountMinor, purchase.amountMinor);
    assert.equal(bonusActivity.data.eligibility, "unknown");
    assert.equal(bonusActivity.data.ownerConfirmedEligibility, false);
    assert.equal(bonusActivity.data.sourceEvidenceRef, `familyos://issuer-observation/${purchase.observationRef}`);
    const progress = bonusProgress(contract, [bonusActivity.data]);
    assert.equal(progress.confirmedSpend.minor, 0);
    assert.equal(progress.unresolvedActivityMinor, purchase.amountMinor,
      "automatic spend tracking does not claim issuer eligibility or count toward the welcome bonus");

    const beforeUse = benefitUse.version;
    const beforeBonus = bonusActivity.version;
    const replay = reconciler.runOneTick({ now: "2026-12-07T12:01:01.000Z" });
    assert.equal(replay.benefitCreated, 0);
    assert.equal(replay.bonusCreated, 0);
    assert.equal(walletRepository.readWalletRecord(owner, benefitUseRef).version, beforeUse);
    assert.equal(walletRepository.readWalletRecord(owner, bonusActivityRow.recordRef).version, beforeBonus);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM wallet_records WHERE household_id = ? AND owner_id = ? AND record_type = 'benefit_use'")
      .get(owner.householdId, owner.userId).count, 2, "replay creates no duplicate private use records");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM wallet_records WHERE household_id = ? AND owner_id = ? AND record_type = 'bonus_posting'")
      .get(owner.householdId, owner.userId).count, 1, "replay creates no duplicate bonus activities");
  } finally {
    close();
  }
});

test("an explicitly labeled exact posted issuer refund auto-links to one persisted offer purchase and replays safely", () => {
  const { db, principal, close } = fixture();
  const owner = principal();
  const cryptor = createPayloadCryptor({ activeKeyId: "issuer-refund-reconcile-test", resolveKey: () => Buffer.alloc(32, 0x6b) });
  const walletRepository = createWalletRepository(db, cryptor);
  const cardRef = randomUUID();
  const accountRef = createHash("sha256").update("synthetic-issuer-refund-account").digest("hex");
  const purchase = makeObservation({ amountMinor: 12_345, name: "AMAZON.COM PURCHASE", merchantName: "Amazon.com",
    date: "2026-11-20", accountRef });
  const refund = makeObservation({ amountMinor: -12_345, name: "AMAZON.COM REFUND", merchantName: " amazon.com ",
    date: "2027-02-02", accountRef });
  const card = {
    id: cardRef, lifecycle: "active", issuerAccountRef: accountRef,
    product: { status: "confirmed", value: "Synthetic issuer card", provenance: null },
  };
  seedRecord(walletRepository, owner, { recordRef: cardRef, recordType: "card_account", data: card });
  const contractRef = randomUUID();
  const contract = {
    recordRef: contractRef, id: contractRef, title: "Confirmed synthetic offer", offerType: "welcome",
    reward: { kind: "points", value: "50000", currency: null }, currency: "USD", thresholdMinor: 300_000,
    startsOn: "2026-11-01", endsOn: "2026-11-30", status: "confirmed",
    provenance: { sourceId: "owner", evidenceRef: "synthetic-offer-evidence", capturedAt: NOW, asOf: DATE, policyVersion: "test-v1" },
    accountRef: cardRef, sourceLabel: "Owner reviewed synthetic offer", sourceEvidenceRef: "synthetic-offer-evidence",
    sourceAsOf: DATE, ownerConfirmedTerms: true,
  };
  seedRecord(walletRepository, owner, { recordRef: contractRef, recordType: "bonus_contract", data: contract });
  const service = { listTransactions(requestPrincipal) {
    assert.equal(requestPrincipal.userId, owner.userId);
    return { items: [refund, purchase], nextCursor: null };
  } };
  const reconciler = createIssuerTransactionReconciler(db, { walletRepository, plaidTransactionsService: service });
  try {
    const first = reconciler.runOneTick({ now: NOW });
    assert.deepEqual(first, {
      attempted: true, success: true, scanned: 2, benefitCreated: 0,
      bonusCreated: 2, bonusRefundCreated: 1, ambiguousCredits: 0, truncated: false,
    });
    const rows = walletRepository.listWalletRecords(owner, { recordType: "bonus_posting", limit: 10 });
    const purchaseRecord = rows.find((record) => record.data.kind === "purchase");
    const refundRecord = rows.find((record) => record.data.kind === "refund");
    assert.ok(purchaseRecord && refundRecord);
    assert.equal(refundRecord.data.amountMinor, -12_345);
    assert.equal(refundRecord.data.originalPurchaseIdentity, purchaseRecord.recordRef);
    assert.equal(refundRecord.data.sourceEvidenceRef, `familyos://issuer-observation/${refund.observationRef}`);
    assert.equal(refundRecord.data.eligibility, "unknown");
    assert.equal(refundRecord.data.ownerConfirmedEligibility, false);
    const progress = bonusProgress(contract, rows.map((record) => record.data));
    assert.equal(progress.confirmedSpend.minor, 0);
    assert.equal(progress.unresolvedActivityMinor, 24_690,
      "source-matched buy and refund remain unresolved until issuer eligibility is reviewed");

    const beforeVersions = new Map(rows.map((record) => [record.recordRef, record.version]));
    const replay = reconciler.runOneTick({ now: "2026-12-07T12:01:01.000Z" });
    assert.equal(replay.bonusCreated, 0);
    assert.equal(replay.bonusRefundCreated, 0);
    const after = walletRepository.listWalletRecords(owner, { recordType: "bonus_posting", limit: 10 });
    assert.equal(after.length, 2);
    for (const record of after) assert.equal(record.version, beforeVersions.get(record.recordRef));
  } finally {
    close();
  }
});
