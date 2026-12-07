import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fixture, NOW } from '../platform/helpers.mjs';
import { NotFoundError } from '../../packages/platform/authz/index.mjs';
import { getScopedEntity, updateVisibility } from '../../packages/platform/authz/index.mjs';
import { createImportBatch } from '../../packages/platform/sources/index.mjs';
import { createArtifactMetadata } from '../../packages/platform/sources/index.mjs';
import { createKeyResolver, createPayloadCryptor, destroyKeyResolver } from '../../packages/platform/crypto/index.mjs';
import { createPurchaseRepository } from '../../packages/modules/purchases/repository.mjs';
import { createWalletRepository } from '../../packages/modules/wallet/persistence.mjs';
import { listActionInbox } from '../../packages/platform/action-center/index.mjs';
import { bonusProgress, validateBonusActivityData, validateBonusContractData } from '../../packages/modules/wallet/src/bonus-workflow.ts';
import { validateRewardBalanceData, validateRewardEarningData, validateRewardProgramData } from '../../packages/modules/wallet/src/reward-workflow.ts';
import { assessRefundClosureReadinessFromRecords, processPendingPurchaseWalletEffects, PURCHASE_WALLET_EFFECTS_CONSUMER_ID } from '../../packages/modules/purchases/refund-wallet-effects.mjs';
import { runWorker } from '../../apps/worker/index.mjs';

const SOURCE_HASH = 'b'.repeat(64);
const REFUND_HASH = 'c'.repeat(64);

function markArtifactOwnerDeleted(db, principal, artifactId) {
  db.prepare(`INSERT INTO artifact_retention_events
    (retention_event_id, artifact_id, household_id, owner_id, sequence, from_state, to_state, occurred_at)
    SELECT ?, a.artifact_id, e.household_id, e.owner_id, a.retention_version + 1, a.retention_state, 'owner_deleted', ?
    FROM source_artifacts a JOIN entity_registry e ON e.entity_ref = a.entity_ref
    WHERE a.artifact_id = ? AND e.household_id = ? AND e.owner_id = ?`)
    .run(randomUUID(), NOW, artifactId, principal.householdId, principal.userId);
}

function cryptoFixture() {
  const resolver = createKeyResolver({ activeKeyId: 'refund-effects-test-key', keys: { 'refund-effects-test-key': Buffer.alloc(32, 0x73) } });
  return { resolver, cryptor: createPayloadCryptor({ activeKeyId: resolver.activeKeyId, resolveKey: (keyId) => resolver.resolveKey(keyId) }) };
}

function addCleanArtifact(db, owner, { hash, mimeType, parserId }) {
  const batch = createImportBatch(db, owner, {
    idempotencyKey: `refund-effects-${randomUUID()}`,
    contentSha256: hash,
    inputMime: mimeType,
    inputSizeBytes: 128,
    parserId,
    parserVersion: 'test-1',
    now: NOW,
  });
  const blobRef = `blob:${randomUUID()}`;
  const artifact = createArtifactMetadata(db, owner, {
    importBatchId: batch.importBatchId,
    contentSha256: hash,
    sniffedMimeType: mimeType,
    declaredMimeType: mimeType,
    byteSize: 128,
    receivedAt: NOW,
    capturedAt: NOW,
    encryptedBlobRef: blobRef,
    now: NOW,
  });
  db.prepare(`INSERT INTO encrypted_artifact_blobs
    (blob_ref, artifact_id, household_id, owner_id, idempotency_key, byte_size, file_name, storage_state, stored_at)
    VALUES (?, ?, ?, ?, ?, 128, ?, 'present', ?)`)
    .run(blobRef, artifact.artifactId, owner.householdId, owner.userId, `artifact-${artifact.artifactId}`, `blob-${randomUUID()}.json`, NOW);
  const row = db.prepare(`SELECT a.content_sha256, e.household_id, e.owner_id FROM source_artifacts a
    JOIN entity_registry e ON e.entity_ref = a.entity_ref WHERE a.artifact_id = ?`).get(artifact.artifactId);
  db.prepare(`INSERT INTO artifact_scan_evidence
    (scan_id, artifact_id, household_id, owner_id, content_sha256, engine_id, engine_version, signature_version, verdict, detail_code, scanned_at)
    VALUES (?, ?, ?, ?, ?, 'synthetic-av', '1.0', 'test-1', 'clean', 'fixture_clean', ?)`)
    .run(randomUUID(), artifact.artifactId, row.household_id, row.owner_id, row.content_sha256, NOW);
  db.prepare(`UPDATE source_artifacts SET malware_scan_status = 'clean' WHERE artifact_id = ?`).run(artifact.artifactId);
  return artifact;
}

function refundOrderInput(artifactRef) {
  return {
    source: { evidenceId: artifactRef, contentSha256: SOURCE_HASH, capturedAt: NOW },
    coverage: {
      expectedOrderCount: { value: null, status: 'unknown', reason: 'Synthetic export has no complete order count', provenance: { sourceId: 'synthetic.orders', evidenceId: artifactRef, capturedAt: NOW } },
      policyFreshness: { value: null, status: 'unknown', reason: 'No policy snapshot is included', provenance: { sourceId: 'synthetic.policy', evidenceId: artifactRef, capturedAt: NOW } },
    },
  };
}

async function buildFixture({
  linked = true,
  purchaseAmountMinor = 15_500,
  contractMinimumSpendMinor = 12_000,
  refundExpectedMinor = 3_500,
  firstRefundMinor = 1_500,
  refundSourceIdentity = null,
  enableRewardEarning = false,
  accountLifecycle = null,
} = {}) {
  const f = fixture();
  const owner = f.principal();
  const { resolver, cryptor } = cryptoFixture();
  const purchases = createPurchaseRepository(f.db, cryptor);
  const wallet = createWalletRepository(f.db, cryptor);
  try {
    const orderArtifact = addCleanArtifact(f.db, owner, { hash: SOURCE_HASH, mimeType: 'text/csv', parserId: 'synthetic.amazon_orders' });
    const refundEvidence = addCleanArtifact(f.db, owner, { hash: REFUND_HASH, mimeType: 'application/pdf', parserId: 'synthetic.refund_evidence' });
    const importBatchId = f.db.prepare('SELECT import_batch_id FROM source_artifacts WHERE artifact_id = ?').get(orderArtifact.artifactId).import_batch_id;
    const review = await purchases.createImportReview(owner, {
      importBatchId,
      sourceArtifactId: orderArtifact.artifactId,
      normalizedObservations: refundOrderInput(orderArtifact.artifactId),
      orders: [{ payload: { merchantOrderId: 'SYN-ORDER-REFUND-001', merchant: 'synthetic_amazon' }, items: [
        { payload: { merchantLineId: 'LINE-REFUND-001', itemName: 'Synthetic item', quantity: 1, currency: 'USD', totalMinor: purchaseAmountMinor } },
      ] }],
      now: NOW,
    });
    const [order] = await purchases.listOrders(owner, review.reviewRef);
    purchases.confirmOrder(owner, { orderRef: order.orderRef, expectedVersion: order.version, clientActionId: `refund-order-${randomUUID()}`, now: NOW });
    const [item] = await purchases.listItems(owner, order.orderRef);
    await purchases.decideItem(owner, { itemRef: item.itemRef, expectedVersion: item.version, clientActionId: `refund-decision-${randomUUID()}`, state: 'return', now: NOW });
    const [intent] = purchases.returnIntents(owner, item.itemRef);
    const returnCase = await purchases.createReturnCase(owner, {
      intentRef: intent.intentRef,
      expectedItemVersion: item.version + 1,
      clientActionId: `refund-case-${randomUUID()}`,
      merchantReturnId: 'SYN-RMA-REFUND-001',
      methods: [{ methodId: 'owner-mail', name: 'Owner-reported mail', kind: 'mail', feeMinor: null, feeCurrency: 'USD', packageRequired: true, labelRequired: true }],
      now: NOW,
    });

    const accountRef = accountLifecycle === null ? null : randomUUID();
    if (accountRef) {
      wallet.createWalletRecord(owner, {
        recordRef: accountRef, recordType: 'card_account', schemaVersion: 1, status: 'active',
        data: { id: accountRef, issuerId: 'synthetic-issuer', productId: 'Synthetic original product', lifecycle: accountLifecycle },
        clientActionId: randomUUID(), now: NOW,
      });
    }
    const contractRef = randomUUID();
    const contract = validateBonusContractData(contractRef, {
      title: 'Synthetic welcome offer', offerType: 'welcome', rewardKind: 'cash', rewardValue: '300.00',
      currency: 'USD', minimumSpend: `${Math.floor(contractMinimumSpendMinor / 100)}.${String(contractMinimumSpendMinor % 100).padStart(2, '0')}`, startsOn: '2026-01-01', endsOn: '2026-12-31', accountRef,
      sourceLabel: 'Synthetic terms', sourceEvidenceRef: refundEvidence.artifactId, sourceAsOf: '2026-01-01', ownerConfirmedTerms: true,
    }, NOW);
    wallet.createWalletRecord(owner, { recordRef: contractRef, recordType: 'bonus_contract', schemaVersion: 1, status: 'active', data: contract, clientActionId: randomUUID(), now: NOW });
    const purchaseActivityRef = randomUUID();
    const purchaseActivity = validateBonusActivityData(purchaseActivityRef, {
      contractRef, kind: 'purchase', amount: `${Math.floor(purchaseAmountMinor / 100)}.${String(purchaseAmountMinor % 100).padStart(2, '0')}`, currency: 'USD', date: '2026-11-01', posting: 'posted',
      eligibility: 'confirmed_eligible', sourceLabel: 'Owner-confirmed issuer terms', sourceEvidenceRef: refundEvidence.artifactId,
      ownerConfirmedEligibility: true, originalActivityRef: null,
    });
    wallet.createWalletRecord(owner, { recordRef: purchaseActivityRef, recordType: 'bonus_posting', schemaVersion: 1, status: 'active', data: purchaseActivity, clientActionId: randomUUID(), now: NOW });

    const expectation = await purchases.createRefundExpectation(owner, {
      caseRef: returnCase.caseRef,
      clientActionId: `refund-expectation-${randomUUID()}`,
      tenderKind: 'cash_card',
      currency: 'USD',
      expectedGrossMinor: refundExpectedMinor,
      confirmedDeductionMinor: 0,
      merchantReturnId: 'SYN-RMA-REFUND-001',
      originalPurchaseActivityRef: linked ? purchaseActivityRef : null,
      sourceEvidenceRef: refundEvidence.artifactId,
      now: NOW,
    });
    const firstObservation = await purchases.reportRefundObservation(owner, {
      expectationRef: expectation.expectationRef,
      clientActionId: `refund-observation-${randomUUID()}`,
      kind: 'financial_posted', amountMinor: firstRefundMinor, currency: 'USD', occurredOn: '2026-11-15',
      sourceId: refundSourceIdentity?.sourceId ?? null,
      sourceAccountId: refundSourceIdentity?.sourceAccountId ?? null,
      sourceTransactionId: refundSourceIdentity?.sourceTransactionId ?? null,
      merchantReturnId: 'SYN-RMA-REFUND-001', sourceEvidenceRef: refundEvidence.artifactId, now: NOW,
    });
    const firstAllocation = await purchases.allocateRefund(owner, {
      expectationRef: expectation.expectationRef, observationRef: firstObservation.observationRef,
      expectedVersion: firstObservation.version, clientActionId: `refund-allocation-${randomUUID()}`,
      amountMinor: firstRefundMinor, currency: 'USD', matchBasis: 'owner_confirmed', confirmedByOwner: true,
      evidenceArtifactRef: refundEvidence.artifactId, now: NOW,
    });
    let rewardProgramRef = null;
    let rewardBalanceRef = null;
    let rewardEarningRef = null;
    if (enableRewardEarning) {
      rewardProgramRef = randomUUID();
      const rewardProgram = validateRewardProgramData(rewardProgramRef, owner.userId, {
        programName: 'Synthetic exact points', category: 'bank', unit: 'points', scale: 0, currency: null,
        membershipId: null, sourceState: 'confirmed', sourceEvidenceRef: refundEvidence.artifactId,
        sourceLabel: 'Synthetic owner-confirmed reward rate statement', sourceAsOf: '2026-11-26', ownerConfirmedSource: true,
      }, { now: NOW, evidenceAvailable: true });
      wallet.createWalletRecord(owner, { recordRef: rewardProgramRef, recordType: 'reward_account', schemaVersion: 1,
        status: 'active', data: rewardProgram, clientActionId: randomUUID(), now: NOW });
      rewardBalanceRef = randomUUID();
      const balance = validateRewardBalanceData(rewardBalanceRef, rewardProgram, {
        programRef: rewardProgramRef, available: '500', pending: null, asOf: '2026-11-26', expiresOn: null,
        status: 'confirmed', sourceEvidenceRef: refundEvidence.artifactId, sourceLabel: 'Synthetic balance snapshot',
        sourceAsOf: '2026-11-26', ownerConfirmedBalance: true,
      }, { now: NOW, evidenceAvailable: true });
      wallet.createWalletRecord(owner, { recordRef: rewardBalanceRef, recordType: 'reward_balance', schemaVersion: 1,
        status: 'active', data: balance, clientActionId: randomUUID(), now: NOW });
      rewardEarningRef = randomUUID();
      const earning = validateRewardEarningData(rewardEarningRef, rewardProgram,
        { recordRef: purchaseActivityRef, amountMinor: purchaseAmountMinor, currency: 'USD' }, {
          eventKind: 'purchase_earning', programRef: rewardProgramRef, originalPurchaseActivityRef: purchaseActivityRef,
          unitsEarned: String(purchaseAmountMinor * 2 / 100), rateNumeratorSubunits: '2', rateDenominatorMinor: 100,
          roundingMode: 'floor', sourceEvidenceRef: refundEvidence.artifactId,
          sourceLabel: 'Synthetic owner-confirmed reward rate statement', sourceAsOf: '2026-11-26', ownerConfirmedTerms: true,
        }, { now: NOW, evidenceAvailable: true });
      wallet.createWalletRecord(owner, { recordRef: rewardEarningRef, recordType: 'reward_event', schemaVersion: 1,
        status: 'active', data: earning, clientActionId: randomUUID(), now: NOW });
    }
    return { ...f, owner, resolver, cryptor, purchases, wallet, orderArtifact, refundEvidence, expectation, firstObservation, firstAllocation,
      purchaseActivityRef, contractRef, accountRef, rewardProgramRef, rewardBalanceRef, rewardEarningRef, orderRef: order.orderRef, itemRef: item.itemRef };
  } catch (error) {
    destroyKeyResolver(resolver);
    f.close();
    throw error;
  }
}

function closeFixture(f) {
  destroyKeyResolver(f.resolver);
  f.close();
}

async function runEffects(f) {
  return processPendingPurchaseWalletEffects(f.db, { purchaseRepository: f.purchases, walletRepository: f.wallet }, { now: NOW });
}

async function runEffectWorker(f) {
  const controller = new AbortController();
  const clock = () => {
    const receipts = f.db.prepare('SELECT COUNT(*) AS count FROM consumer_receipts WHERE consumer_id = ?').get(PURCHASE_WALLET_EFFECTS_CONSUMER_ID).count;
    if (receipts > 0) controller.abort();
    return NOW;
  };
  return runWorker({
    db: f.db,
    workerId: `refund-effect-worker-${randomUUID()}`,
    purchaseWalletEffects: { purchaseRepository: f.purchases, walletRepository: f.wallet },
    signal: controller.signal,
    pollIntervalMs: 100,
    clock,
  });
}

test('CX005, CX011, CX012, CX026, CX027 — owner-confirmed allocations become encrypted, replay-safe bonus postings and persistent closure blockers', async () => {
  const f = await buildFixture();
  try {
    const first = await runEffectWorker(f);
    assert.deepEqual(first, { stopped: true, failedJobs: 0 });
    assert.ok(f.db.prepare('SELECT COUNT(*) AS count FROM consumer_receipts WHERE consumer_id = ?').get(PURCHASE_WALLET_EFFECTS_CONSUMER_ID).count >= 1);
    const firstRefundRecords = f.wallet.listWalletRecords(f.owner, { recordType: 'bonus_posting', limit: 20 })
      .filter((record) => record.data.kind === 'refund');
    assert.equal(firstRefundRecords.length, 1);
    assert.equal(firstRefundRecords[0].data.amountMinor, -1500);
    assert.equal(firstRefundRecords[0].data.eligibility, 'unknown');
    assert.equal(firstRefundRecords[0].data.posting, 'posted');
    assert.equal(firstRefundRecords[0].data.originalPurchaseIdentity, f.purchaseActivityRef);
    assert.equal(f.wallet.listWalletRecords(f.owner, { recordType: 'refund_link', limit: 20 }).length, 1);
    const link = f.wallet.listWalletRecords(f.owner, { recordType: 'refund_link', limit: 20 })[0];
    assert.equal(link.data.returnPrincipalRecoveredMinor, 1500);
    assert.equal(link.data.incrementalGainMinor, 0);
    assert.equal(link.data.effectStatus, 'eligibility_unknown');
    assert.equal(link.data.closureObligationStatus, 'open');
    assert.equal(link.data.sourceCoverage, 'owner_reported_only');
    assert.equal(link.data.externalActionSubmitted, false);

    const contract = f.wallet.readWalletRecord(f.owner, f.contractRef).data;
    const activities = f.wallet.listWalletRecords(f.owner, { recordType: 'bonus_posting', limit: 20 })
      .filter((record) => record.status === 'active').map((record) => record.data);
    let progress = bonusProgress(contract, activities);
    assert.equal(progress.confirmedSpend.minor, 15_500, 'unknown issuer refund treatment never changes confirmed eligible spend');
    assert.equal(progress.unresolvedActivityMinor, 1500, 'owner-reported refund remains visible as unresolved bonus impact');

    const recordsAfterFirst = f.db.prepare(`SELECT COUNT(*) AS count FROM wallet_records WHERE household_id = ? AND owner_id = ? AND record_type IN ('bonus_posting', 'refund_link')`).get(f.owner.householdId, f.owner.userId).count;
    const replayEventId = f.db.prepare(`SELECT event_id FROM event_outbox WHERE event_type = 'purchases.refund.allocation_confirmed' AND subject_ref = ? ORDER BY recorded_at DESC LIMIT 1`).get(f.firstObservation.observationRef).event_id;
    f.db.prepare('DELETE FROM consumer_receipts WHERE consumer_id = ? AND event_id = ?').run(PURCHASE_WALLET_EFFECTS_CONSUMER_ID, replayEventId);
    await runEffects(f);
    const recordsAfterReplay = f.db.prepare(`SELECT COUNT(*) AS count FROM wallet_records WHERE household_id = ? AND owner_id = ? AND record_type IN ('bonus_posting', 'refund_link')`).get(f.owner.householdId, f.owner.userId).count;
    assert.equal(recordsAfterReplay, recordsAfterFirst, 'replaying an event after the effect commit does not add a duplicate wallet record');
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM consumer_receipts WHERE consumer_id = ? AND event_id = ?').get(PURCHASE_WALLET_EFFECTS_CONSUMER_ID, replayEventId).count, 1);

    const secondObservation = await f.purchases.reportRefundObservation(f.owner, {
      expectationRef: f.expectation.expectationRef, clientActionId: `refund-observation-${randomUUID()}`,
      kind: 'financial_posted', amountMinor: 2000, currency: 'USD', occurredOn: '2026-11-20',
      merchantReturnId: 'SYN-RMA-REFUND-001', sourceEvidenceRef: f.refundEvidence.artifactId, now: NOW,
    });
    await f.purchases.allocateRefund(f.owner, {
      expectationRef: f.expectation.expectationRef, observationRef: secondObservation.observationRef,
      expectedVersion: secondObservation.version, clientActionId: `refund-allocation-${randomUUID()}`,
      amountMinor: 2000, currency: 'USD', matchBasis: 'owner_confirmed', confirmedByOwner: true,
      evidenceArtifactRef: f.refundEvidence.artifactId, now: NOW,
    });
    await runEffects(f);
    const allRefunds = f.wallet.listWalletRecords(f.owner, { recordType: 'bonus_posting', limit: 20 }).filter((record) => record.data.kind === 'refund');
    assert.equal(allRefunds.length, 2, 'the later owner-confirmed posting adds one distinct partial refund effect');
    assert.equal(allRefunds.reduce((sum, row) => sum + Math.abs(row.data.amountMinor), 0), 3500);
    const updatedLink = f.wallet.listWalletRecords(f.owner, { recordType: 'refund_link', limit: 20 })[0];
    assert.equal(updatedLink.data.reconciliationState, 'reconciled');
    assert.equal(updatedLink.data.returnPrincipalRecoveredMinor, 3500);
    assert.equal(updatedLink.data.incrementalGainMinor, 0);
    progress = bonusProgress(contract, f.wallet.listWalletRecords(f.owner, { recordType: 'bonus_posting', limit: 20 }).map((record) => record.data));
    assert.equal(progress.confirmedSpend.minor, 15_500);
    assert.equal(progress.unresolvedActivityMinor, 3500);

    const ownerReadiness = assessRefundClosureReadinessFromRecords(f.wallet.listWalletRecords(f.owner, { recordType: 'refund_link', limit: 20 }));
    assert.equal(ownerReadiness.safeToProceedToOwnerReview, false);
    assert.ok(ownerReadiness.blockers.includes('unresolved_refunds'));
    assert.equal(ownerReadiness.automaticClosure, false);
    assert.equal(ownerReadiness.refundForfeitureAssumed, false);
    assert.throws(() => f.wallet.readWalletRecord(f.principal('user_member_001'), allRefunds[0].recordRef), NotFoundError,
      'private wallet effects are isolated from household members');
  } finally { closeFixture(f); }
});

test('T-CX013: a late exact refund remains linked to a closed, changed card without reopening account lifecycle', async () => {
  const f = await buildFixture({ accountLifecycle: 'closed' });
  try {
    const account = f.wallet.readWalletRecord(f.owner, f.accountRef);
    f.wallet.updateWalletRecord(f.owner, f.accountRef, {
      expectedVersion: account.version,
      clientActionId: `closed-account-product-change-${randomUUID()}`,
      data: { ...account.data, productId: 'Synthetic changed product', lifecycle: 'closed' },
      now: NOW,
    });
    const contract = f.wallet.readWalletRecord(f.owner, f.contractRef);
    f.wallet.updateWalletRecord(f.owner, f.contractRef, {
      expectedVersion: contract.version,
      clientActionId: `archive-closed-account-contract-${randomUUID()}`,
      data: contract.data,
      status: 'archived',
      now: NOW,
    });

    const result = await runEffects(f);
    assert.equal(result.deadLettered, 0, 'archived historical offer terms do not discard a current evidence-backed refund allocation');
    const [refundLink] = f.wallet.listWalletRecords(f.owner, { recordType: 'refund_link', limit: 20 });
    assert.equal(refundLink.data.returnPrincipalRecoveredMinor, 1_500, 'exact posted refund principal remains reconciled on the closed account');
    assert.equal(refundLink.data.incrementalGainMinor, 0, 'refund principal is not counted as gain');
    assert.equal(refundLink.data.unresolvedMinor, 2_000, 'the unposted portion remains explicit');
    assert.equal(refundLink.data.issuerRefundTreatment, 'unknown', 'closing or changing a card does not infer issuer bonus treatment');
    assert.equal(refundLink.data.closureObligationStatus, 'open', 'late refund follow-up remains attached to the closed account');
    const refundActivity = f.wallet.listWalletRecords(f.owner, { recordType: 'bonus_posting', limit: 20 })
      .find((record) => record.data.kind === 'refund');
    assert.equal(refundActivity.data.originalPurchaseIdentity, f.purchaseActivityRef);
    assert.equal(refundActivity.data.eligibility, 'unknown');

    const currentAccount = f.wallet.readWalletRecord(f.owner, f.accountRef);
    assert.equal(currentAccount.status, 'active', 'record retention status is independent from account lifecycle');
    assert.equal(currentAccount.data.lifecycle, 'closed', 'refund reconciliation never reopens the account');
    assert.equal(currentAccount.data.productId, 'Synthetic changed product', 'refund reconciliation preserves a later product change');
    const readiness = assessRefundClosureReadinessFromRecords([
      refundLink,
      ...f.wallet.listWalletRecords(f.owner, { recordType: 'bonus_posting', limit: 20 }),
      f.wallet.readWalletRecord(f.owner, f.contractRef),
      currentAccount,
    ]);
    assert.ok(readiness.blockers.includes('unresolved_refunds'));
    assert.ok(readiness.blockers.includes('refund_to_closed_or_changed_card_requires_follow_up'));
    assert.equal(readiness.refundForfeitureAssumed, false);
    assert.equal(readiness.automaticClosure, false);
  } finally { closeFixture(f); }
});

test('CX-LEDGER / CX026 / CX027 — one bank refund nets only after owner review, remains a closure blocker, and reopens after reversal', async () => {
  const f = await buildFixture({
    purchaseAmountMinor: 615_000,
    contractMinimumSpendMinor: 600_000,
    refundExpectedMinor: 35_000,
    firstRefundMinor: 35_000,
    refundSourceIdentity: { sourceId: 'synthetic-bank', sourceAccountId: 'synthetic-account', sourceTransactionId: 'CX-LEDGER-REFUND-350' },
  });
  try {
    const issuerTreatmentEvidence = addCleanArtifact(f.db, f.owner, {
      hash: 'd'.repeat(64), mimeType: 'application/pdf', parserId: 'synthetic.issuer_treatment',
    });
    const emailNotice = await f.purchases.reportRefundObservation(f.owner, {
      expectationRef: f.expectation.expectationRef,
      clientActionId: 'ledger-email-refund-notice-01',
      kind: 'merchant_issued', amountMinor: null, currency: 'USD',
      merchantReturnId: 'SYN-RMA-REFUND-001', sourceEvidenceRef: f.refundEvidence.artifactId, now: NOW,
    });
    assert.equal(emailNotice.duplicate, false);
    let purchaseWorkspace = await f.purchases.refundWorkspace(f.owner);
    assert.equal(purchaseWorkspace.observations.filter((row) => row.kind === 'merchant_issued').length, 1, 'merchant email notice is retained as a non-financial source event');
    assert.equal(purchaseWorkspace.observations.filter((row) => row.kind === 'financial_posted').length, 1, 'the bank statement contributes exactly one financial posting');
    assert.equal(f.purchases.returnIntents(f.owner, f.itemRef).length, 1, "the owner's return intent is a forecast record, not a second purchase/refund posting");
    const beforeWorkerContract = f.wallet.readWalletRecord(f.owner, f.contractRef).data;
    const beforeWorkerActivities = f.wallet.listWalletRecords(f.owner, { recordType: 'bonus_posting', limit: 20 })
      .filter((record) => record.status === 'active').map((record) => record.data);
    assert.equal(bonusProgress(beforeWorkerContract, beforeWorkerActivities).confirmedSpend.minor, 615_000,
      'an open return intent does not reduce posted eligible spend before a financial refund is reconciled');
    assert.deepEqual({
      expected: purchaseWorkspace.reconciliation.expectations[0].expectedNetMinor,
      posted: purchaseWorkspace.reconciliation.expectations[0].postedNetMinor,
      unresolved: purchaseWorkspace.reconciliation.expectations[0].unresolvedMinor,
      principal: purchaseWorkspace.reconciliation.cashPrincipalPostedMinor,
      gain: purchaseWorkspace.reconciliation.incrementalGainMinor,
    }, { expected: 35_000, posted: 35_000, unresolved: 0, principal: 35_000, gain: 0 }, 'independent exact-minor-unit oracle for one $350 refund');

    await runEffects(f);
    const firstProjection = f.wallet.listWalletRecords(f.owner, { recordType: 'bonus_posting', limit: 20 })
      .find((record) => record.data.kind === 'refund' && record.status === 'active');
    assert.ok(firstProjection);
    assert.equal(firstProjection.data.amountMinor, -35_000);
    assert.equal(firstProjection.data.eligibility, 'unknown', 'cross-module processing never infers issuer refund treatment');
    let contract = f.wallet.readWalletRecord(f.owner, f.contractRef).data;
    let activities = f.wallet.listWalletRecords(f.owner, { recordType: 'bonus_posting', limit: 20 })
      .filter((record) => record.status === 'active').map((record) => record.data);
    let progress = bonusProgress(contract, activities);
    assert.deepEqual({ confirmed: progress.confirmedSpend.minor, unresolved: progress.unresolvedActivityMinor },
      { confirmed: 615_000, unresolved: 35_000 }, 'the return intent and unknown refund do not silently reduce posted eligible spend');

    const reviewedTreatment = validateBonusActivityData(firstProjection.recordRef, {
      contractRef: firstProjection.data.contractRef, kind: 'refund', amount: '-350.00', currency: 'USD',
      date: firstProjection.data.date, posting: firstProjection.data.posting, eligibility: 'confirmed_eligible',
      sourceLabel: 'Synthetic issuer statement treatment reviewed by owner',
      sourceEvidenceRef: issuerTreatmentEvidence.artifactId, ownerConfirmedEligibility: true,
      originalActivityRef: firstProjection.data.originalPurchaseIdentity,
    });
    f.wallet.updateWalletRecord(f.owner, firstProjection.recordRef, {
      expectedVersion: firstProjection.version,
      clientActionId: `ledger-treatment-${randomUUID()}`,
      data: reviewedTreatment,
      status: 'active',
      now: NOW,
    });
    contract = f.wallet.readWalletRecord(f.owner, f.contractRef).data;
    activities = f.wallet.listWalletRecords(f.owner, { recordType: 'bonus_posting', limit: 20 })
      .filter((record) => record.status === 'active').map((record) => record.data);
    progress = bonusProgress(contract, activities);
    assert.deepEqual({ confirmed: progress.confirmedSpend.minor, unresolved: progress.unresolvedActivityMinor, shortfall: progress.remainingConfirmed.minor },
      { confirmed: 580_000, unresolved: 0, shortfall: 20_000 }, '6150 eligible spend less one owner-confirmed 350 qualifying refund leaves 5800 confirmed and 200 short');

    const orderVisibility = updateVisibility(f.db, f.owner, f.orderRef, {
      scope: 'household_summary', summary: { label: 'Return review', state: 'pending' }, confirmed: true, now: NOW,
    });
    assert.equal(orderVisibility.shareScope, 'household_summary');
    const member = f.principal('user_member_001');
    const sharedOrder = getScopedEntity(f.db, member, f.orderRef, { access: 'summary' });
    assert.equal(sharedOrder.access, 'summary');
    assert.deepEqual(sharedOrder.summary, { label: 'Return review', state: 'pending' });
    assert.throws(() => f.wallet.readWalletRecord(member, firstProjection.recordRef), NotFoundError,
      'sharing an order summary does not reveal linked private wallet refund details');

    const [refundLink] = f.wallet.listWalletRecords(f.owner, { recordType: 'refund_link', limit: 20 });
    assert.equal(refundLink.data.returnPrincipalRecoveredMinor, 35_000, 'refund principal is represented as recovery, not reward gain');
    assert.equal(refundLink.data.incrementalGainMinor, 0);
    assert.equal(refundLink.data.closureObligationStatus, 'open');
    assert.equal(assessRefundClosureReadinessFromRecords([refundLink]).safeToProceedToOwnerReview, false, 'closure remains pending while issuer treatment is unresolved');

    const eventId = f.db.prepare(`SELECT event_id FROM event_outbox
      WHERE event_type = 'purchases.refund.allocation_confirmed' AND json_extract(payload_json, '$.allocation_ref') = ?`)
      .get(f.firstAllocation.allocationRef).event_id;
    const recordsBeforeReplay = f.db.prepare(`SELECT COUNT(*) AS count FROM wallet_records WHERE household_id = ? AND owner_id = ? AND record_type IN ('bonus_posting', 'refund_link')`)
      .get(f.owner.householdId, f.owner.userId).count;
    f.db.prepare('DELETE FROM consumer_receipts WHERE consumer_id = ? AND event_id = ?')
      .run(PURCHASE_WALLET_EFFECTS_CONSUMER_ID, eventId);
    await runEffects(f);
    const replayed = f.wallet.readWalletRecord(f.owner, firstProjection.recordRef);
    assert.equal(replayed.data.eligibility, 'confirmed_eligible', 'replay preserves a still-valid owner-reviewed issuer treatment');
    assert.equal(f.db.prepare(`SELECT COUNT(*) AS count FROM wallet_records WHERE household_id = ? AND owner_id = ? AND record_type IN ('bonus_posting', 'refund_link')`)
      .get(f.owner.householdId, f.owner.userId).count, recordsBeforeReplay, 'same source event replay does not double count the refund');

    markArtifactOwnerDeleted(f.db, f.owner, issuerTreatmentEvidence.artifactId);
    await f.purchases.reportRefundObservation(f.owner, {
      expectationRef: f.expectation.expectationRef, clientActionId: 'ledger-refund-follow-up-01',
      kind: 'pending_financial', amountMinor: null, currency: 'USD',
      merchantReturnId: 'SYN-RMA-REFUND-001', sourceEvidenceRef: f.refundEvidence.artifactId, now: NOW,
    });
    await runEffects(f);
    assert.equal(f.wallet.readWalletRecord(f.owner, firstProjection.recordRef).data.eligibility, 'unknown',
      'worker reconciliation clears an owner treatment whose cited evidence is no longer retained');

    const reversalInput = {
      expectationRef: f.expectation.expectationRef, clientActionId: 'ledger-refund-reversal-01',
      kind: 'reversed', amountMinor: 35_000, currency: 'USD', occurredOn: '2026-11-22',
      merchantReturnId: 'SYN-RMA-REFUND-001', reversalOfObservationRef: f.firstObservation.observationRef,
      sourceId: 'synthetic-bank', sourceAccountId: 'synthetic-account', sourceTransactionId: 'CX-LEDGER-REVERSAL-350',
      sourceEvidenceRef: f.refundEvidence.artifactId, now: NOW,
    };
    const reversal = await f.purchases.reportRefundObservation(f.owner, reversalInput);
    assert.equal(reversal.duplicate, false);
    const openActions = listActionInbox(f.db, f.owner).actions;
    const reversalActions = openActions.filter((action) => action.eventType === 'refund_reversal');
    assert.deepEqual(reversalActions.map((action) => ({ title: action.title, eventType: action.eventType,
      deadlineStatus: action.deadline.status, workflowHref: action.workflowHref })).sort((a, b) => a.title.localeCompare(b.title)), [
      { title: 'Reconcile reversed refund', eventType: 'refund_reversal', deadlineStatus: 'unknown', workflowHref: '/refunds' },
      { title: 'Review item after refund reversal', eventType: 'refund_reversal', deadlineStatus: 'unknown', workflowHref: `/orders?itemRef=${f.itemRef}` },
    ].sort((a, b) => a.title.localeCompare(b.title)), 'one event creates the payment follow-up and item review together, without an invented date');
    assert.equal(reversalActions.find((action) => action.title === 'Review item after refund reversal').purchaseItemRef, f.itemRef);
    const replay = await f.purchases.reportRefundObservation(f.owner, reversalInput);
    assert.equal(replay.duplicate, true);
    assert.equal(f.db.prepare("SELECT COUNT(*) AS count FROM actions WHERE kind IN ('purchases.refund_reversal_payment', 'purchases.refund_reversal_return')").get().count, 2,
      'replaying the source observation does not duplicate household actions');
    const memberActions = listActionInbox(f.db, f.principal('user_member_001')).actions;
    assert.equal(memberActions.some((action) => action.eventType === 'refund_reversal'), false,
      'a private purchase summary does not expose either refund or item follow-up action');
    await runEffects(f);
    const reversedProjection = f.wallet.readWalletRecord(f.owner, firstProjection.recordRef);
    assert.equal(reversedProjection.data.posting, 'reversed');
    const reversedWorkspace = await f.purchases.refundWorkspace(f.owner);
    assert.deepEqual({
      state: reversedWorkspace.reconciliation.expectations[0].state,
      posted: reversedWorkspace.reconciliation.expectations[0].postedNetMinor,
      unresolved: reversedWorkspace.reconciliation.expectations[0].unresolvedMinor,
    }, { state: 'reversed', posted: 0, unresolved: 35_000 }, 'full reversal reopens the $350 unresolved refund expectation');
    contract = f.wallet.readWalletRecord(f.owner, f.contractRef).data;
    activities = f.wallet.listWalletRecords(f.owner, { recordType: 'bonus_posting', limit: 20 })
      .filter((record) => record.status === 'active').map((record) => record.data);
    progress = bonusProgress(contract, activities);
    assert.deepEqual({ confirmed: progress.confirmedSpend.minor, shortfall: progress.remainingConfirmed.minor },
      { confirmed: 615_000, shortfall: 0 }, 'reversal removes the refund deduction and restores the original confirmed spend');
    const [reopenedLink] = f.wallet.listWalletRecords(f.owner, { recordType: 'refund_link', limit: 20 });
    assert.equal(reopenedLink.data.effectStatus, 'refund_reversed');
    assert.equal(reopenedLink.data.closureObligationStatus, 'open');
    assert.equal(reopenedLink.data.returnPrincipalRecoveredMinor, 0);
    await f.purchases.reportRefundObservation(f.owner, {
      ...reversalInput, clientActionId: 'ledger-refund-reversal-duplicate-source-02',
    });
    assert.equal(f.db.prepare("SELECT COUNT(*) AS count FROM actions WHERE kind IN ('purchases.refund_reversal_payment', 'purchases.refund_reversal_return')").get().count, 2,
      'a second observation of the same source transaction does not create duplicate follow-up tasks');
  } finally { closeFixture(f); }
});

test('PR-A1: a clean mailbox message can be a merchant notice but never proof of a posted refund', async () => {
  const f = await buildFixture();
  try {
    const mailboxEvidence = addCleanArtifact(f.db, f.owner, {
      hash: 'e'.repeat(64), mimeType: 'message/rfc822', parserId: 'synthetic.amazon_refund_notice',
    });
    const before = await f.purchases.refundWorkspace(f.owner);
    const notice = await f.purchases.reportRefundObservation(f.owner, {
      expectationRef: f.expectation.expectationRef,
      clientActionId: 'synthetic-mailbox-refund-notice-01',
      kind: 'merchant_issued', amountMinor: 1500, currency: 'USD', occurredOn: '2026-11-28',
      merchantReturnId: 'SYN-RMA-REFUND-001', sourceEvidenceRef: mailboxEvidence.artifactId, now: NOW,
    });
    const replay = await f.purchases.reportRefundObservation(f.owner, {
      expectationRef: f.expectation.expectationRef,
      clientActionId: 'synthetic-mailbox-refund-notice-01',
      kind: 'merchant_issued', amountMinor: 1500, currency: 'USD', occurredOn: '2026-11-28',
      merchantReturnId: 'SYN-RMA-REFUND-001', sourceEvidenceRef: mailboxEvidence.artifactId, now: NOW,
    });
    assert.equal(notice.duplicate, false);
    assert.equal(replay.duplicate, true, 'replaying the captured notice uses the original idempotent event');
    const after = await f.purchases.refundWorkspace(f.owner);
    assert.equal(after.observations.filter((row) => row.kind === 'merchant_issued').length,
      before.observations.filter((row) => row.kind === 'merchant_issued').length + 1);
    assert.equal(after.reconciliation.expectations[0].postedNetMinor, before.reconciliation.expectations[0].postedNetMinor,
      'mailbox notices do not increase bank-posted refund totals');
    assert.equal(f.db.prepare('SELECT source_evidence_ref FROM purchase_refund_observations WHERE observation_ref = ?')
      .get(notice.observationRef).source_evidence_ref, mailboxEvidence.artifactId,
    'the accepted .eml evidence remains linked to the private owner-scoped notice');
    await assert.rejects(f.purchases.reportRefundObservation(f.owner, {
      expectationRef: f.expectation.expectationRef,
      clientActionId: 'synthetic-mailbox-refund-as-bank-01',
      kind: 'financial_posted', amountMinor: 1500, currency: 'USD', occurredOn: '2026-11-28',
      merchantReturnId: 'SYN-RMA-REFUND-001', sourceEvidenceRef: mailboxEvidence.artifactId, now: NOW,
    }), /evidence|artifact|unsupported|clean/i, '.eml cannot prove money reached an account');
  } finally { closeFixture(f); }
});

test('CX005 / CX026 — an allocation correction supersedes its prior wallet effect and bonus progress follows only the current amount', async () => {
  const f = await buildFixture();
  try {
    await runEffects(f);
    const originalActivity = f.wallet.listWalletRecords(f.owner, { recordType: 'bonus_posting', limit: 20 })
      .find((record) => record.data.kind === 'refund' && record.status === 'active');
    assert.ok(originalActivity);
    assert.equal(originalActivity.data.amountMinor, -1500);

    const observationVersion = f.db.prepare('SELECT version FROM entity_registry WHERE entity_ref = ?')
      .get(f.firstObservation.observationRef).version;
    const correction = await f.purchases.allocateRefund(f.owner, {
      expectationRef: f.expectation.expectationRef,
      observationRef: f.firstObservation.observationRef,
      expectedVersion: observationVersion,
      clientActionId: `refund-allocation-correction-${randomUUID()}`,
      amountMinor: 900,
      currency: 'USD',
      matchBasis: 'owner_confirmed',
      confirmedByOwner: true,
      evidenceArtifactRef: f.refundEvidence.artifactId,
      supersedesRef: f.firstAllocation.allocationRef,
      correctionReason: 'Synthetic test correction after the owner reviewed the cited receipt',
      now: NOW,
    });
    const initialAllocationEventId = f.db.prepare(`SELECT event_id FROM event_outbox
      WHERE event_type = 'purchases.refund.allocation_confirmed' AND json_extract(payload_json, '$.allocation_ref') = ?`)
      .get(f.firstAllocation.allocationRef).event_id;
    f.db.prepare('DELETE FROM consumer_receipts WHERE consumer_id = ? AND event_id = ?')
      .run(PURCHASE_WALLET_EFFECTS_CONSUMER_ID, initialAllocationEventId);
    await runEffects(f);
    assert.equal(f.db.prepare('SELECT result_code FROM consumer_receipts WHERE consumer_id = ? AND event_id = ?')
      .get(PURCHASE_WALLET_EFFECTS_CONSUMER_ID, initialAllocationEventId).result_code, 'allocation_superseded_reconciled',
    'a delayed event for a superseded allocation reconciles the current allocation before receiving its durable receipt');

    const oldProjection = f.wallet.readWalletRecord(f.owner, originalActivity.recordRef);
    assert.equal(oldProjection.status, 'superseded', 'the append-only wallet revision removes superseded spend from active bonus progress');
    assert.equal(oldProjection.data.amountMinor, -1500, 'the historical value remains available for audit');
    const refunds = f.wallet.listWalletRecords(f.owner, { recordType: 'bonus_posting', limit: 20 })
      .filter((record) => record.data.kind === 'refund');
    assert.equal(refunds.length, 2, 'both source versions remain auditable');
    const activeRefund = refunds.find((record) => record.status === 'active');
    assert.equal(activeRefund.data.amountMinor, -900, 'independent expected oracle: 900 minor units current refund');
    assert.equal(refunds.find((record) => record.status === 'superseded').data.amountMinor, -1500);

    const contract = f.wallet.readWalletRecord(f.owner, f.contractRef).data;
    const activeActivities = f.wallet.listWalletRecords(f.owner, { recordType: 'bonus_posting', limit: 20 })
      .filter((record) => record.status === 'active').map((record) => record.data);
    const progress = bonusProgress(contract, activeActivities);
    assert.equal(progress.confirmedSpend.minor, 15_500, 'unknown issuer treatment leaves confirmed eligible spend unchanged');
    assert.equal(progress.unresolvedActivityMinor, 900, 'independent expected oracle: current unresolved refund is 900 minor units');

    const [link] = f.wallet.listWalletRecords(f.owner, { recordType: 'refund_link', limit: 20 });
    assert.deepEqual(link.data.allocationRefs, [correction.allocationRef]);
    assert.deepEqual(link.data.supersededAllocationRefs, [f.firstAllocation.allocationRef]);
    assert.deepEqual(link.data.supersededBonusActivityRefs, [originalActivity.recordRef]);
    assert.deepEqual(link.data.bonusActivityRefs, [activeRefund.recordRef]);
    assert.equal(link.data.issuerRefundTreatment, 'unknown');
    assert.equal(link.data.externalActionSubmitted, false);

    const correctionEventId = f.db.prepare(`SELECT event_id FROM event_outbox
      WHERE event_type = 'purchases.refund.allocation_confirmed' AND json_extract(payload_json, '$.allocation_ref') = ?`)
      .get(correction.allocationRef).event_id;
    f.db.prepare('DELETE FROM consumer_receipts WHERE consumer_id = ? AND event_id = ?')
      .run(PURCHASE_WALLET_EFFECTS_CONSUMER_ID, correctionEventId);
    await runEffects(f);
    const replayedLink = f.wallet.readWalletRecord(f.owner, link.recordRef);
    assert.equal(replayedLink.version, link.version, 'replaying after receipt loss does not rewrite a reconciled projection');
    assert.equal(replayedLink.data.supersededBonusActivityRefs[0], originalActivity.recordRef);
    assert.equal(f.wallet.readWalletRecord(f.owner, originalActivity.recordRef).status, 'superseded');
  } finally { closeFixture(f); }
});

test('CX005, CX012, CX027 — unlinked purchase or non-clean evidence leaves closure open without creating bonus activity', async () => {
  const f = await buildFixture({ linked: false });
  try {
    const scan = f.db.prepare(`SELECT a.content_sha256, e.household_id, e.owner_id FROM source_artifacts a
      JOIN entity_registry e ON e.entity_ref = a.entity_ref WHERE a.artifact_id = ?`).get(f.refundEvidence.artifactId);
    f.db.prepare(`INSERT INTO artifact_scan_evidence
      (scan_id, artifact_id, household_id, owner_id, content_sha256, engine_id, engine_version, signature_version, verdict, detail_code, scanned_at)
      VALUES (?, ?, ?, ?, ?, 'synthetic-av', '1.0', 'test-2', 'quarantined', 'fixture_quarantined', ?)`)
      .run(randomUUID(), f.refundEvidence.artifactId, scan.household_id, scan.owner_id, scan.content_sha256, NOW);
    f.db.prepare(`UPDATE source_artifacts SET malware_scan_status = 'quarantined' WHERE artifact_id = ?`).run(f.refundEvidence.artifactId);
    await runEffects(f);
    assert.equal(f.wallet.listWalletRecords(f.owner, { recordType: 'bonus_posting', limit: 20 }).filter((record) => record.data.kind === 'refund').length, 0);
    const [link] = f.wallet.listWalletRecords(f.owner, { recordType: 'refund_link', limit: 20 });
    assert.equal(link.data.effectStatus, 'unknown_evidence');
    assert.equal(link.data.closureObligationStatus, 'open');
    assert.equal(assessRefundClosureReadinessFromRecords([link]).blockers.includes('unresolved_refunds'), true);
  } finally { closeFixture(f); }

  const unmatched = await buildFixture({ linked: false });
  try {
    await runEffects(unmatched);
    assert.equal(unmatched.wallet.listWalletRecords(unmatched.owner, { recordType: 'bonus_posting', limit: 20 }).filter((record) => record.data.kind === 'refund').length, 0);
    const [link] = unmatched.wallet.listWalletRecords(unmatched.owner, { recordType: 'refund_link', limit: 20 });
    assert.equal(link.data.effectStatus, 'unmatched_purchase');
    assert.equal(link.data.closureObligationStatus, 'open');
  } finally { closeFixture(unmatched); }
});

test('CX005, CX012 — a fully reversed posted refund removes its unresolved bonus posting without closing the refund obligation', async () => {
  const f = await buildFixture();
  try {
    await runEffects(f);
    const refund = f.wallet.listWalletRecords(f.owner, { recordType: 'bonus_posting', limit: 20 }).find((record) => record.data.kind === 'refund');
    assert.ok(refund);
    await f.purchases.reportRefundObservation(f.owner, {
      expectationRef: f.expectation.expectationRef, clientActionId: `refund-reversal-${randomUUID()}`,
      kind: 'reversed', amountMinor: 1500, currency: 'USD', occurredOn: '2026-11-22',
      merchantReturnId: 'SYN-RMA-REFUND-001', reversalOfObservationRef: f.firstObservation.observationRef,
      sourceEvidenceRef: f.refundEvidence.artifactId, now: NOW,
    });
    await runEffects(f);
    const revised = f.wallet.readWalletRecord(f.owner, refund.recordRef);
    assert.equal(revised.data.posting, 'reversed');
    const contract = f.wallet.readWalletRecord(f.owner, f.contractRef).data;
    const activities = f.wallet.listWalletRecords(f.owner, { recordType: 'bonus_posting', limit: 20 }).filter((record) => record.status === 'active').map((record) => record.data);
    const progress = bonusProgress(contract, activities);
    assert.equal(progress.confirmedSpend.minor, 15_500);
    assert.equal(progress.unresolvedActivityMinor, 0);
    const [link] = f.wallet.listWalletRecords(f.owner, { recordType: 'refund_link', limit: 20 });
    assert.equal(link.data.effectStatus, 'refund_reversed');
    assert.equal(link.data.closureObligationStatus, 'open', 'a reversed cash recovery remains a closure follow-up');
    assert.equal(assessRefundClosureReadinessFromRecords([link]).safeToProceedToOwnerReview, false);
  } finally { closeFixture(f); }
});

test('CX009 — exact reward terms reduce earning after a posted refund and archive the adjustment after a full reversal', async () => {
  const f = await buildFixture({ enableRewardEarning: true });
  try {
    const workerResult = await runEffectWorker(f);
    assert.deepEqual(workerResult, { stopped: true, failedJobs: 0 });
    const rewardEvents = f.wallet.listWalletRecords(f.owner, { recordType: 'reward_event', limit: 50 });
    const earning = rewardEvents.find((record) => record.recordRef === f.rewardEarningRef);
    const adjustment = rewardEvents.find((record) => record.data.eventKind === 'purchase_refund_adjustment');
    assert.equal(earning.data.unitsEarned, '310');
    assert.ok(adjustment);
    assert.equal(adjustment.status, 'active');
    assert.equal(adjustment.data.status, 'confirmed');
    assert.equal(adjustment.data.postedRefundMinor, 1500);
    assert.equal(adjustment.data.netSpendMinor, 14000);
    assert.equal(adjustment.data.originalUnitsEarned, '310');
    assert.equal(adjustment.data.adjustmentUnits, '30', 'independent oracle: 14000 net minor units × 2 points / 100 = 280 points, a 30 point reduction');
    assert.equal(adjustment.data.balanceSnapshotChanged, false);
    assert.equal(adjustment.data.externalActionSubmitted, false);
    const balance = f.wallet.readWalletRecord(f.owner, f.rewardBalanceRef);
    assert.equal(balance.data.available, '500', 'refund recomputation does not mutate reward inventory snapshots');

    await f.purchases.reportRefundObservation(f.owner, {
      expectationRef: f.expectation.expectationRef, clientActionId: `reward-refund-reversal-${randomUUID()}`,
      kind: 'reversed', amountMinor: 1500, currency: 'USD', occurredOn: '2026-11-22',
      merchantReturnId: 'SYN-RMA-REFUND-001', reversalOfObservationRef: f.firstObservation.observationRef,
      sourceEvidenceRef: f.refundEvidence.artifactId, now: NOW,
    });
    const reversal = await runEffects(f);
    assert.equal(reversal.deadLettered, 0);
    const archived = f.wallet.readWalletRecord(f.owner, adjustment.recordRef);
    assert.equal(archived.status, 'archived', 'a fully reversed posted refund archives the derived adjustment without erasing the original earning');
    assert.equal(archived.data.adjustmentUnits, '30', 'the last exact projection remains in the encrypted revision for audit');
    assert.equal(f.wallet.readWalletRecord(f.owner, f.rewardEarningRef).status, 'active');
    assert.equal(f.wallet.readWalletRecord(f.owner, f.rewardBalanceRef).data.available, '500');
  } finally { closeFixture(f); }
});

test('CX009 — reward refund adjustment becomes unknown when cited source evidence is no longer clean', async () => {
  const f = await buildFixture({ enableRewardEarning: true });
  try {
    const scan = f.db.prepare(`SELECT a.content_sha256, e.household_id, e.owner_id FROM source_artifacts a
      JOIN entity_registry e ON e.entity_ref = a.entity_ref WHERE a.artifact_id = ?`).get(f.refundEvidence.artifactId);
    f.db.prepare(`INSERT INTO artifact_scan_evidence
      (scan_id, artifact_id, household_id, owner_id, content_sha256, engine_id, engine_version, signature_version, verdict, detail_code, scanned_at)
      VALUES (?, ?, ?, ?, ?, 'synthetic-av', '1.0', 'test-quarantined', 'quarantined', 'fixture_quarantined', ?)`)
      .run(randomUUID(), f.refundEvidence.artifactId, scan.household_id, scan.owner_id, scan.content_sha256, NOW);
    f.db.prepare("UPDATE source_artifacts SET malware_scan_status = 'quarantined' WHERE artifact_id = ?")
      .run(f.refundEvidence.artifactId);
    const result = await runEffects(f);
    assert.equal(result.deadLettered, 0);
    const adjustment = f.wallet.listWalletRecords(f.owner, { recordType: 'reward_event', limit: 50 })
      .find((record) => record.data.eventKind === 'purchase_refund_adjustment');
    assert.ok(adjustment);
    assert.equal(adjustment.data.status, 'unknown');
    assert.equal(adjustment.data.adjustmentUnits, null);
    assert.match(adjustment.data.reason, /current clean private evidence|clean evidence/i);
    assert.equal(f.wallet.readWalletRecord(f.owner, f.rewardBalanceRef).data.available, '500');
  } finally { closeFixture(f); }
});

test('CX009 — exact owner-confirmed purchase reversal entries recompute rewards on zero net spend', async () => {
  const f = await buildFixture({ enableRewardEarning: true, firstRefundMinor: 1_000 });
  try {
    const workerResult = await runEffectWorker(f);
    assert.deepEqual(workerResult, { stopped: true, failedJobs: 0 });
    const before = f.wallet.listWalletRecords(f.owner, { recordType: 'reward_event', limit: 50 })
      .find((record) => record.data.eventKind === 'purchase_refund_adjustment');
    assert.equal(before.data.adjustmentUnits, '20');

    const reversalRef = randomUUID();
    const reversal = validateBonusActivityData(reversalRef, {
      contractRef: f.contractRef, kind: 'reversal', amount: '-145.00', currency: 'USD', date: '2026-11-22', posting: 'posted',
      eligibility: 'confirmed_eligible', sourceLabel: 'Synthetic owner-confirmed voided transaction statement',
      sourceEvidenceRef: f.refundEvidence.artifactId, ownerConfirmedEligibility: true, originalActivityRef: f.purchaseActivityRef,
    });
    f.wallet.createWalletRecord(f.owner, { recordRef: reversalRef, recordType: 'bonus_posting', schemaVersion: 1,
      status: 'active', data: reversal, clientActionId: randomUUID(), now: NOW });
    const workerEffects = await runEffects(f);
    assert.equal(workerEffects.deadLettered, 0);
    const after = f.wallet.readWalletRecord(f.owner, before.recordRef);
    assert.equal(after.data.status, 'confirmed');
    assert.equal(after.data.postedRefundMinor, 15_500, 'independent oracle: $10 posted refund + $145 posted purchase reversal');
    assert.equal(after.data.netSpendMinor, 0);
    assert.equal(after.data.adjustmentUnits, '310');
    assert.equal(f.wallet.readWalletRecord(f.owner, f.rewardBalanceRef).data.available, '500');
  } finally { closeFixture(f); }
});

test('CX005 — replay-resistant worker refuses to project owner-private purchase data after owner role is downgraded', async () => {
  const f = await buildFixture();
  try {
    const eventId = f.db.prepare(`SELECT event_id FROM event_outbox WHERE event_type = 'purchases.refund.allocation_confirmed' AND subject_ref = ? ORDER BY recorded_at DESC LIMIT 1`).get(f.firstObservation.observationRef).event_id;
    f.db.prepare(`UPDATE household_memberships SET role = 'member' WHERE household_id = ? AND user_id = ?`).run(f.owner.householdId, f.owner.userId);
    await runEffects(f);
    assert.equal(f.db.prepare('SELECT result_code FROM consumer_receipts WHERE consumer_id = ? AND event_id = ?').get(PURCHASE_WALLET_EFFECTS_CONSUMER_ID, eventId).result_code, 'dead_lettered');
    assert.equal(f.db.prepare(`SELECT COUNT(*) AS count FROM wallet_records WHERE owner_id = ? AND record_type = 'refund_link'`).get(f.owner.userId).count, 0);
  } finally { closeFixture(f); }
});
