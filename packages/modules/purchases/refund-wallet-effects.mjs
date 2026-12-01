import { createHash, randomUUID } from 'node:crypto';
import { NotFoundError, resolvePrincipal, UnauthorizedError } from '../../platform/authz/index.mjs';
import { closureSafety, projectRefundToBonusPosting } from './cross-module.ts';
import { validateBonusActivityData } from '../wallet/src/bonus-workflow.ts';
import { projectRewardRefundAdjustment } from '../wallet/src/reward-workflow.ts';

export const PURCHASE_WALLET_EFFECTS_CONSUMER_ID = 'wallet-purchase-refund-effects-v1';
const SUPPORTED_EVENTS = new Set([
  'purchases.refund.allocation_confirmed',
  'purchases.refund.observation_reported',
  'wallet.record_created',
  'wallet.record_updated',
]);

function deterministicUuid(identity) {
  const bytes = createHash('sha256').update(identity).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function actionId(identity) {
  return `xmod_${createHash('sha256').update(identity).digest('hex')}`;
}

function formatMinor(minor) {
  if (!Number.isSafeInteger(minor)) throw new TypeError('Refund effects require exact integer minor units');
  const value = BigInt(minor);
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const text = `${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`;
  return negative ? `-${text}` : text;
}

function byRef(rows, ref) {
  return rows.find((row) => row.id === ref || row.recordRef === ref) ?? null;
}

function isCleanPrivateEvidence(db, principal, artifactRef) {
  if (typeof artifactRef !== 'string') return false;
  return Boolean(db.prepare(`SELECT 1
    FROM source_artifacts a
    JOIN entity_registry e ON e.entity_ref = a.entity_ref
    JOIN encrypted_artifact_blobs b ON b.artifact_id = a.artifact_id
    WHERE a.artifact_id = ? AND e.household_id = ? AND e.owner_id = ?
      AND e.share_scope = 'private' AND e.deleted_at IS NULL
      AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
      AND b.storage_state = 'present'
      AND EXISTS (
        SELECT 1 FROM artifact_scan_evidence s
        WHERE s.artifact_id = a.artifact_id AND s.household_id = e.household_id
          AND s.owner_id = e.owner_id AND s.content_sha256 = a.content_sha256
          AND s.verdict = 'clean'
      )
    LIMIT 1`).get(artifactRef, principal.householdId, principal.userId));
}

function allWalletRecords(walletRepository, principal, recordType) {
  const records = [];
  let cursor = null;
  do {
    const page = walletRepository.listWalletRecordsPage(principal, { recordType, limit: 200, cursor });
    records.push(...page.records);
    cursor = page.nextCursor;
  } while (cursor);
  return records;
}

function findWalletRecord(walletRepository, principal, recordRef) {
  try { return walletRepository.readWalletRecord(principal, recordRef); }
  catch (error) { if (error instanceof NotFoundError) return null; throw error; }
}

function validRewardUnits(value, scale) {
  if (typeof value !== 'string' || value.length > 40 || !Number.isInteger(scale) || scale < 0 || scale > 12) return false;
  const match = /^(0|[1-9]\d*)(?:\.(\d+))?$/.exec(value);
  return Boolean(match && (match[2] ?? '').length <= scale && BigInt(match[1]) * (10n ** BigInt(scale)) +
    BigInt(((match[2] ?? '') + '0'.repeat(scale)).slice(0, scale) || '0') > 0n);
}

function recordIsSame(current, wanted) {
  return current && current.recordType === wanted.recordType && current.status === wanted.status &&
    JSON.stringify(current.data) === JSON.stringify(wanted.data);
}

function persistWalletRecord(walletRepository, principal, wanted, eventId, now) {
  const current = findWalletRecord(walletRepository, principal, wanted.recordRef);
  if (recordIsSame(current, wanted)) return { created: false, changed: false, recordRef: wanted.recordRef };
  if (!current) {
    const result = walletRepository.createWalletRecord(principal, {
      recordRef: wanted.recordRef,
      recordType: wanted.recordType,
      schemaVersion: 1,
      status: wanted.status,
      data: wanted.data,
      clientActionId: actionId(`create:${wanted.recordRef}`),
      now,
    });
    return { created: !result.replayed, changed: true, recordRef: wanted.recordRef };
  }
  const result = walletRepository.updateWalletRecord(principal, wanted.recordRef, {
    expectedVersion: current.version,
    clientActionId: actionId(`update:${wanted.recordRef}:${eventId}`),
    data: wanted.data,
    status: wanted.status,
    now,
  });
  return { created: false, changed: !result.replayed, recordRef: wanted.recordRef };
}

function makeActivityData({ recordRef, contractRef, amountMinor, currency, date, posting, evidenceRef, originalPurchaseRef }) {
  return validateBonusActivityData(recordRef, {
    contractRef,
    kind: 'refund',
    amount: formatMinor(-amountMinor),
    currency,
    date,
    posting,
    eligibility: 'unknown',
    sourceLabel: 'Owner-reported refund allocation',
    sourceEvidenceRef: evidenceRef,
    ownerConfirmedEligibility: false,
    originalActivityRef: originalPurchaseRef,
  });
}

function hasUsableOwnerTreatmentEvidence(db, principal, reference) {
  if (typeof reference !== 'string' || reference.length > 400) return false;
  const artifact = /^artifact:([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.exec(reference);
  if (artifact) return isCleanPrivateEvidence(db, principal, artifact[1]);
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(reference)) {
    return isCleanPrivateEvidence(db, principal, reference);
  }
  try {
    const url = new URL(reference);
    return url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password && !url.search && !url.hash;
  } catch { return false; }
}

function preserveOwnerConfirmedTreatment(db, principal, current, projected) {
  if (!current || current.recordType !== 'bonus_posting' || current.status !== 'active' || current.data?.kind !== 'refund' ||
      current.data.eligibility === 'unknown' || current.data.ownerConfirmedEligibility !== true ||
      current.data.contractRef !== projected.contractRef || current.data.amountMinor !== projected.amountMinor ||
      current.data.currency !== projected.currency || current.data.date !== projected.date ||
      current.data.originalPurchaseIdentity !== projected.originalPurchaseIdentity ||
      !hasUsableOwnerTreatmentEvidence(db, principal, current.data.sourceEvidenceRef)) return projected;
  return validateBonusActivityData(projected.recordRef, {
    contractRef: projected.contractRef,
    kind: projected.kind,
    amount: formatMinor(projected.amountMinor),
    currency: projected.currency,
    date: projected.date,
    posting: projected.posting,
    eligibility: current.data.eligibility,
    sourceLabel: current.data.sourceLabel,
    sourceEvidenceRef: current.data.sourceEvidenceRef,
    ownerConfirmedEligibility: true,
    originalActivityRef: projected.originalPurchaseIdentity,
  });
}

function refundObservationIsFullyReversed(expectation, allocation, observations) {
  const observation = byRef(observations, allocation.observationId);
  if (!observation || observation.kind !== 'financial_posted' || !Number.isSafeInteger(observation.amountMinor)) return false;
  const reversals = observations.filter((row) => row.kind === 'reversed' && row.reversalOfObservationId === observation.id);
  const reversedMinor = reversals.reduce((sum, row) => sum + (Number.isSafeInteger(row.amountMinor) ? row.amountMinor : 0), 0);
  return reversedMinor === observation.amountMinor && observation.currency === expectation.currency;
}

async function applyExpectationEffects(db, principal, workspace, expectationRef, eventId, now, repositories) {
  const { walletRepository } = repositories;
  const expectation = byRef(workspace.expectations, expectationRef);
  if (!expectation) throw new NotFoundError();
  const reconciliation = workspace.reconciliation.expectations.find((row) => row.expectationId === expectationRef) ?? null;
  const allocations = workspace.allocations.filter((row) => row.expectationId === expectationRef);
  const allocationHistory = (workspace.allocationHistory ?? allocations).filter((row) => row.expectationId === expectationRef);
  const currentAllocationRefs = new Set(allocations.map((row) => row.id));
  const projectedActivityRefs = new Set(allocationHistory.map((row) => deterministicUuid(`family-os:purchase-refund-bonus:${row.id}`)));
  const existingBonusRecords = allWalletRecords(walletRepository, principal, 'bonus_posting');
  const activityRefs = [];
  const recordStatuses = [];
  const acceptedRefundMinorByPurchase = new Map();

  for (const allocation of allocations) {
    const observation = byRef(workspace.observations, allocation.observationId);
    const activityRef = deterministicUuid(`family-os:purchase-refund-bonus:${allocation.id}`);
    if (!observation || observation.kind !== 'financial_posted' || !Number.isSafeInteger(observation.amountMinor) ||
        observation.currency !== allocation.currency || allocation.amountMinor > observation.amountMinor ||
        allocation.confirmedByOwner !== true) {
      recordStatuses.push('unverified_allocation');
      continue;
    }
    if (!isCleanPrivateEvidence(db, principal, allocation.evidenceId)) {
      recordStatuses.push('unknown_evidence');
      continue;
    }
    const originalRef = expectation.originalPurchaseActivityRef;
    if (!originalRef) {
      recordStatuses.push('unmatched_purchase');
      continue;
    }
    const originalRecord = findWalletRecord(walletRepository, principal, originalRef);
    const original = originalRecord?.recordType === 'bonus_posting' && originalRecord.status === 'active'
      ? originalRecord.data : null;
    if (!original || original.recordRef !== originalRef || original.kind !== 'purchase' || original.posting !== 'posted' ||
        original.eligibility !== 'confirmed_eligible' || original.ownerConfirmedEligibility !== true ||
        original.currency !== expectation.currency || !Number.isSafeInteger(original.amountMinor) || original.amountMinor <= 0 ||
        original.sourceIdentity !== originalRef) {
      recordStatuses.push('unmatched_purchase');
      continue;
    }
    const contract = findWalletRecord(walletRepository, principal, original.contractRef);
    if (!contract || contract.recordType !== 'bonus_contract' || !['active', 'archived'].includes(contract.status)) {
      recordStatuses.push('unmatched_contract');
      continue;
    }

    const existingActivities = existingBonusRecords
      .filter((row) => row.status === 'active' && !projectedActivityRefs.has(row.recordRef))
      .map((row) => row.data)
      .filter((row) => row.contractRef === original.contractRef && row.originalPurchaseIdentity === originalRef &&
        (row.kind === 'refund' || row.kind === 'reversal') && row.posting !== 'reversed');
    const alreadyRefundedMinor = existingActivities.reduce((sum, row) => sum + Math.abs(row.amountMinor), 0) +
      (acceptedRefundMinorByPurchase.get(originalRef) ?? 0);
    if (!Number.isSafeInteger(alreadyRefundedMinor) || alreadyRefundedMinor + allocation.amountMinor > original.amountMinor) {
      recordStatuses.push('refund_exceeds_original_purchase');
      continue;
    }

    const projected = projectRefundToBonusPosting({
      refundOwnerId: principal.userId,
      walletOwnerId: principal.userId,
      expectation: { ...expectation, id: expectation.id },
      observation,
      allocation,
      originalPurchase: {
        recordRef: originalRef,
        ownerId: principal.userId,
        bonusContractRef: original.contractRef,
        sourceIdentity: original.sourceIdentity,
        amountMinor: original.amountMinor,
        currency: original.currency,
        date: original.date,
        posting: original.posting,
        eligibility: original.eligibility,
      },
      evidence: { artifactRef: allocation.evidenceId, ownerId: principal.userId, clean: true },
      issuerRefundTreatment: 'unknown',
    });
    const activityDate = observation.occurredOn ?? observation.occurredAt?.slice(0, 10) ?? null;
    const posting = refundObservationIsFullyReversed(expectation, allocation, workspace.observations) ? 'reversed' : 'posted';
    let data = makeActivityData({
      recordRef: activityRef,
      contractRef: projected.bonusContractRef,
      amountMinor: allocation.amountMinor,
      currency: allocation.currency,
      date: activityDate,
      posting,
      evidenceRef: allocation.evidenceId,
      originalPurchaseRef: originalRef,
    });
    const currentProjection = existingBonusRecords.find((record) => record.recordRef === activityRef) ?? null;
    data = preserveOwnerConfirmedTreatment(db, principal, currentProjection, data);
    persistWalletRecord(walletRepository, principal, {
      recordRef: activityRef, recordType: 'bonus_posting', status: 'active', data,
    }, eventId, now);
    activityRefs.push(activityRef);
    acceptedRefundMinorByPurchase.set(originalRef, (acceptedRefundMinorByPurchase.get(originalRef) ?? 0) + allocation.amountMinor);
    recordStatuses.push(posting === 'reversed' ? 'refund_reversed' : 'eligibility_unknown');
  }

  // Allocation corrections append a new purchase fact. Retire the old wallet projection
  // through its own encrypted revision so only the current allocation contributes to bonus
  // progress while the superseded amount remains available in wallet revision history.
  const supersededAllocationRefs = allocationHistory.filter((item) => !currentAllocationRefs.has(item.id)).map((item) => item.id).sort();
  for (const allocation of allocationHistory) {
    const activityRef = deterministicUuid(`family-os:purchase-refund-bonus:${allocation.id}`);
    if (activityRefs.includes(activityRef)) continue;
    const current = findWalletRecord(walletRepository, principal, activityRef);
    if (!current || current.recordType !== 'bonus_posting' || current.status !== 'active') continue;
    const wasSuperseded = !currentAllocationRefs.has(allocation.id);
    walletRepository.updateWalletRecord(principal, activityRef, {
      expectedVersion: current.version,
      clientActionId: actionId(`retire:${activityRef}:${wasSuperseded ? 'superseded' : 'archived'}:${eventId}`),
      data: current.data,
      status: wasSuperseded ? 'superseded' : 'archived',
      now,
    });
  }
  const supersededBonusActivityRefs = supersededAllocationRefs.map((allocationRef) =>
    deterministicUuid(`family-os:purchase-refund-bonus:${allocationRef}`))
    .filter((activityRef) => {
      const record = findWalletRecord(walletRepository, principal, activityRef);
      return record?.recordType === 'bonus_posting' && record.status === 'superseded';
    }).sort();

  const effectStatus = !allocations.length ? 'awaiting_owner_allocation'
    : recordStatuses.includes('unknown_evidence') ? 'unknown_evidence'
      : recordStatuses.includes('unverified_allocation') ? 'unverified_allocation'
        : recordStatuses.includes('unmatched_purchase') ? 'unmatched_purchase'
          : recordStatuses.includes('unmatched_contract') ? 'unmatched_contract'
            : recordStatuses.includes('refund_exceeds_original_purchase') ? 'refund_exceeds_original_purchase'
              : recordStatuses.includes('refund_reversed') ? 'refund_reversed'
                : 'eligibility_unknown';
  const resolvedByReconciliation = reconciliation?.state === 'reconciled';
  const closureResolved = resolvedByReconciliation && ['eligibility_confirmed', 'eligibility_excluded'].includes(effectStatus);
  const wanted = {
    recordRef: deterministicUuid(`family-os:purchase-refund-link:${expectationRef}`),
    recordType: 'refund_link',
    status: 'active',
    data: {
      recordRef: deterministicUuid(`family-os:purchase-refund-link:${expectationRef}`),
      expectationRef,
      originalPurchaseActivityRef: expectation.originalPurchaseActivityRef ?? null,
      allocationRefs: allocations.map((item) => item.id).sort(),
      bonusActivityRefs: [...new Set(activityRefs)].sort(),
      supersededAllocationRefs,
      supersededBonusActivityRefs,
      currency: expectation.currency,
      returnPrincipalRecoveredMinor: reconciliation?.postedNetMinor ?? 0,
      incrementalGainMinor: 0,
      reconciliationState: reconciliation?.state ?? 'unknown_expected',
      unresolvedMinor: reconciliation?.unresolvedMinor ?? null,
      effectStatus,
      issuerRefundTreatment: allocations.length ? 'unknown' : 'not_observed',
      closureObligationStatus: closureResolved ? 'resolved' : 'open',
      evidenceStatus: activityRefs.length === allocations.length && allocations.length ? 'owner_asserted_clean' : 'unknown',
      sourceCoverage: 'owner_reported_only',
      externalActionSubmitted: false,
    },
  };
  const persisted = persistWalletRecord(walletRepository, principal, wanted, eventId, now);
  return {
    expectationRef,
    allocationCount: allocations.length,
    bonusActivityRefs: activityRefs,
    supersededAllocationRefs,
    supersededBonusActivityRefs,
    effectStatus,
    closureObligationStatus: wanted.data.closureObligationStatus,
    principalRecoveredMinor: wanted.data.returnPrincipalRecoveredMinor,
    incrementalGainMinor: 0,
    persisted,
  };
}

function cleanRefundWorkspaceForReward(db, principal, workspace, purchaseRef) {
  const expectations = workspace.expectations.filter((item) => item.originalPurchaseActivityRef === purchaseRef);
  const reconciliationByRef = new Map(workspace.reconciliation.expectations.map((item) => [item.expectationId, item]));
  let postedRefundMinor = 0;
  let hasRefundActivity = false;
  const evidenceRefs = new Set();
  let reason = null;

  // The repository exposes bounded household windows. Reaching a cap means a
  // missing row could change this projection, so keep it explicitly unknown.
  if (workspace.expectations.length >= 500 || workspace.observations.length >= 1000 || workspace.allocations.length >= 2000) {
    reason = 'Refund source coverage reached a repository cap; the purchase net refund may be incomplete';
  }
  const relevantRefs = new Set(expectations.map((item) => item.id));
  for (const item of workspace.observations.filter((row) => row.expectationRef && expectations.some((expectation) => expectation.id === row.expectationRef))) relevantRefs.add(item.id);
  for (const item of workspace.allocations.filter((row) => row.expectationId && expectations.some((expectation) => expectation.id === row.expectationId))) relevantRefs.add(item.id);
  if (workspace.reconciliation.exceptions.some((exception) => [...relevantRefs].some((reference) => exception.includes(reference)))) {
    reason ??= 'Refund reconciliation has one or more unresolved exceptions';
  }
  const relevantSourceKeys = new Set(workspace.observations
    .filter((item) => item.expectationRef && expectations.some((expectation) => expectation.id === item.expectationRef) &&
      item.sourceId && item.sourceAccountId && item.sourceTransactionId)
    .map((item) => `${item.sourceId}\u0000${item.sourceAccountId}\u0000${item.sourceTransactionId}`));
  if ((workspace.reconciliation.duplicateSourceTransactions ?? []).some((key) => relevantSourceKeys.has(key))) {
    reason ??= 'A linked refund transaction source identity is duplicated';
  }

  for (const expectation of expectations) {
    const reconciliation = reconciliationByRef.get(expectation.id);
    const observations = workspace.observations.filter((item) => item.expectationRef === expectation.id);
    const allocations = workspace.allocations.filter((item) => item.expectationId === expectation.id);
    if (!reconciliation || expectation.currency !== 'USD' || reconciliation.currency !== 'USD' ||
        !Number.isSafeInteger(reconciliation.postedNetMinor) || reconciliation.postedNetMinor < 0 ||
        ['disputed', 'overposted'].includes(reconciliation.state)) {
      reason ??= 'A linked refund expectation is missing exact, same-currency, undisputed reconciliation';
      continue;
    }
    if (observations.some((item) => ['financial_posted', 'reversed'].includes(item.kind)) || allocations.length) hasRefundActivity = true;

    for (const observation of observations) {
      if (!['financial_posted', 'reversed'].includes(observation.kind)) continue;
      if (!Number.isSafeInteger(observation.amountMinor) || observation.amountMinor < 0 || observation.currency !== 'USD' ||
          !isCleanPrivateEvidence(db, principal, observation.evidenceId)) {
        reason ??= 'A posted refund or reversal lacks exact current clean private evidence';
        continue;
      }
      evidenceRefs.add(observation.evidenceId);
      if (observation.kind === 'financial_posted') {
        const linked = allocations.filter((item) => item.observationId === observation.id);
        const allocatedMinor = linked.reduce((sum, item) => sum + (Number.isSafeInteger(item.amountMinor) ? item.amountMinor : 0), 0);
        if (!linked.length || linked.some((item) => item.confirmedByOwner !== true || item.currency !== 'USD' ||
            !Number.isSafeInteger(item.amountMinor) || item.amountMinor <= 0 ||
            !isCleanPrivateEvidence(db, principal, item.evidenceId)) || allocatedMinor !== observation.amountMinor) {
          reason ??= 'A posted refund is missing a complete owner-confirmed allocation to this purchase';
        }
      } else if (!observation.reversalOfObservationId ||
          !observations.some((item) => item.id === observation.reversalOfObservationId && item.kind === 'financial_posted')) {
        reason ??= 'A refund reversal does not identify its exact posted observation';
      }
    }

    for (const allocation of allocations) {
      if (allocation.expectationId !== expectation.id || allocation.currency !== 'USD' || allocation.confirmedByOwner !== true ||
          !Number.isSafeInteger(allocation.amountMinor) || allocation.amountMinor <= 0 ||
          !observations.some((item) => item.id === allocation.observationId && item.kind === 'financial_posted') ||
          !isCleanPrivateEvidence(db, principal, allocation.evidenceId)) {
        reason ??= 'A linked refund allocation is incomplete, disputed, or lacks current clean evidence';
      }
      if (typeof allocation.evidenceId === 'string') evidenceRefs.add(allocation.evidenceId);
    }
    if (reconciliation.postedNetMinor > reconciliation.expectedNetMinor && reconciliation.expectedNetMinor !== null) {
      reason ??= 'Linked posted refund exceeds the owner-recorded expected refund';
    }
    if (reason) continue;
    postedRefundMinor += reconciliation.postedNetMinor;
    if (!Number.isSafeInteger(postedRefundMinor)) reason = 'Linked net refund total exceeds exact integer range';
  }

  return { status: reason ? 'unknown' : 'confirmed', postedRefundMinor: reason ? null : postedRefundMinor,
    hasRefundActivity, evidenceRefs: [...evidenceRefs].sort(), reason };
}

function confirmedPurchaseReversalForReward(db, principal, walletRepository, purchaseRef, purchaseRecord, purchase) {
  if (!purchaseRecord || purchaseRecord.recordType !== 'bonus_posting' || purchaseRecord.status !== 'active' || !purchase) {
    return { status: 'unknown', amountMinor: null, hasActivity: true, evidenceRefs: [], reason: 'The exact linked purchase is no longer active' };
  }
  if (purchase.posting === 'reversed') {
    const clean = purchase.ownerConfirmedEligibility === true && typeof purchase.sourceEvidenceRef === 'string' &&
      isCleanPrivateEvidence(db, principal, purchase.sourceEvidenceRef);
    return clean
      ? { status: 'confirmed', amountMinor: purchase.amountMinor, hasActivity: true, evidenceRefs: [purchase.sourceEvidenceRef], reason: null }
      : { status: 'unknown', amountMinor: null, hasActivity: true, evidenceRefs: [], reason: 'The purchase reversal lacks current clean owner-confirmed evidence' };
  }
  const linkedReversals = allWalletRecords(walletRepository, principal, 'bonus_posting')
    .filter((record) => record.status === 'active' && record.data?.kind === 'reversal' &&
      record.data?.originalPurchaseIdentity === purchaseRef);
  if (!linkedReversals.length) {
    return purchase.posting === 'posted'
      ? { status: 'confirmed', amountMinor: 0, hasActivity: false, evidenceRefs: [], reason: null }
      : { status: 'unknown', amountMinor: null, hasActivity: false, evidenceRefs: [], reason: 'The linked purchase posting is not confirmed posted' };
  }
  let amountMinor = 0;
  const evidenceRefs = [];
  for (const record of linkedReversals) {
    const reversal = record.data;
    if (reversal.posting !== 'posted' || reversal.eligibility === 'unknown' || reversal.ownerConfirmedEligibility !== true ||
        reversal.currency !== 'USD' || !Number.isSafeInteger(reversal.amountMinor) || reversal.amountMinor >= 0 ||
        typeof reversal.sourceEvidenceRef !== 'string' || !isCleanPrivateEvidence(db, principal, reversal.sourceEvidenceRef)) {
      return { status: 'unknown', amountMinor: null, hasActivity: true, evidenceRefs: [...evidenceRefs].sort(),
        reason: 'A linked purchase reversal lacks exact posted owner-confirmed terms or current clean evidence' };
    }
    amountMinor += -reversal.amountMinor;
    evidenceRefs.push(reversal.sourceEvidenceRef);
    if (!Number.isSafeInteger(amountMinor) || amountMinor > purchase.amountMinor) {
      return { status: 'unknown', amountMinor: null, hasActivity: true, evidenceRefs: [...new Set(evidenceRefs)].sort(),
        reason: 'Linked purchase reversal exceeds the original purchase amount' };
    }
  }
  return { status: 'confirmed', amountMinor, hasActivity: true, evidenceRefs: [...new Set(evidenceRefs)].sort(), reason: null };
}

function archivedAdjustment(walletRepository, principal, earningRef, eventId, now) {
  const adjustmentRef = deterministicUuid(`family-os:purchase-reward-refund-adjustment:${earningRef}`);
  const current = findWalletRecord(walletRepository, principal, adjustmentRef);
  if (!current || current.recordType !== 'reward_event' || current.status !== 'active') return null;
  walletRepository.updateWalletRecord(principal, adjustmentRef, {
    expectedVersion: current.version,
    clientActionId: actionId(`archive-reward-adjustment:${adjustmentRef}:${eventId}`),
    data: current.data,
    status: 'archived',
    now,
  });
  return adjustmentRef;
}

async function recomputeRewardRefundEffects(db, principal, purchaseRef, eventId, now, repositories, { relatedRefundEvent = false } = {}) {
  const { walletRepository, purchaseRepository } = repositories;
  const purchaseRecord = findWalletRecord(walletRepository, principal, purchaseRef);
  const purchase = purchaseRecord?.recordType === 'bonus_posting' && purchaseRecord.status === 'active' ? purchaseRecord.data : null;
  const earnings = allWalletRecords(walletRepository, principal, 'reward_event').filter((record) => record.status === 'active' &&
    record.data?.eventKind === 'purchase_earning' && record.data?.originalPurchaseActivityRef === purchaseRef);
  const workspace = await purchaseRepository.refundWorkspace(principal);
  const refundState = cleanRefundWorkspaceForReward(db, principal, workspace, purchaseRef);
  const reversalState = confirmedPurchaseReversalForReward(db, principal, walletRepository, purchaseRef, purchaseRecord, purchase);
  const combinedState = {
    status: refundState.status === 'confirmed' && reversalState.status === 'confirmed' ? 'confirmed' : 'unknown',
    postedRefundMinor: refundState.postedRefundMinor !== null && reversalState.amountMinor !== null
      ? refundState.postedRefundMinor + reversalState.amountMinor : null,
    hasRefundActivity: refundState.hasRefundActivity || reversalState.hasActivity,
    evidenceRefs: [...new Set([...refundState.evidenceRefs, ...reversalState.evidenceRefs])].sort(),
    reason: refundState.reason ?? reversalState.reason,
  };
  if (combinedState.postedRefundMinor !== null &&
      (!Number.isSafeInteger(combinedState.postedRefundMinor) || combinedState.postedRefundMinor > (purchase?.amountMinor ?? -1))) {
    combinedState.status = 'unknown';
    combinedState.postedRefundMinor = null;
    combinedState.reason = 'Combined linked refunds and purchase reversals exceed the original purchase amount';
  }
  const adjustmentRefs = [];
  const archivedRefs = [];

  for (const earningRecord of earnings) {
    const earning = earningRecord.data;
    const adjustmentRef = deterministicUuid(`family-os:purchase-reward-refund-adjustment:${earningRecord.recordRef}`);
    const existing = findWalletRecord(walletRepository, principal, adjustmentRef);
    if (combinedState.status === 'confirmed' && combinedState.postedRefundMinor === 0) {
      const archived = archivedAdjustment(walletRepository, principal, earningRecord.recordRef, eventId, now);
      if (archived) archivedRefs.push(archived);
      continue;
    }
    if (!combinedState.hasRefundActivity && combinedState.status === 'confirmed') {
      const archived = archivedAdjustment(walletRepository, principal, earningRecord.recordRef, eventId, now);
      if (archived) archivedRefs.push(archived);
      continue;
    }
    if (!combinedState.hasRefundActivity && !relatedRefundEvent && !existing) continue;

    const programRecord = findWalletRecord(walletRepository, principal, earning.programId);
    const program = programRecord?.recordType === 'reward_account' && programRecord.status === 'active' ? programRecord.data : null;
    const exactEarningShape = earning.id === earningRecord.recordRef && earning.memberId === principal.userId &&
      earning.eventKind === 'purchase_earning' && earning.termsStatus === 'confirmed' && earning.ownerConfirmedTerms === true &&
      earning.originalPurchaseActivityRef === purchaseRef && Number.isSafeInteger(earning.purchaseAmountMinor) &&
      validRewardUnits(earning.unitsEarned, earning.scale) && typeof earning.rateNumeratorSubunits === 'string' &&
      /^[1-9]\d{0,29}$/.test(earning.rateNumeratorSubunits) && Number.isSafeInteger(earning.rateDenominatorMinor) &&
      earning.rateDenominatorMinor > 0 && ['floor', 'half_up'].includes(earning.roundingMode) &&
      Number.isInteger(earning.scale) && earning.scale >= 0 && earning.scale <= 12 &&
      typeof earning.sourceEvidenceRef === 'string' && typeof earning.sourceLabel === 'string' && typeof earning.sourceAsOf === 'string' &&
      purchase && earning.purchaseAmountMinor === purchase.amountMinor && earning.currency === purchase.currency &&
      purchase.kind === 'purchase' && ['posted', 'reversed'].includes(purchase.posting) && purchase.eligibility === 'confirmed_eligible' &&
      purchase.ownerConfirmedEligibility === true && program && program.id === earning.programId &&
      program.memberId === principal.userId && program.status === 'confirmed' && program.programName === earning.programName &&
      program.unit === earning.unit && program.scale === earning.scale;
    const evidenceAvailable = exactEarningShape && isCleanPrivateEvidence(db, principal, earning.sourceEvidenceRef);
    const normalizedEarning = exactEarningShape ? {
      ...earning,
      provenance: earning.provenance ?? null,
    } : earning;
    const calculated = exactEarningShape ? projectRewardRefundAdjustment(normalizedEarning, {
      postedRefundMinor: combinedState.postedRefundMinor,
      currency: combinedState.status === 'confirmed' ? 'USD' : null,
      evidenceAvailable,
    }) : { status: 'unknown', adjustmentUnits: null, unit: earning.unit, reason: 'The linked purchase, reward program, or earning record is no longer exact and active' };
    const adjustmentData = {
      id: adjustmentRef,
      eventKind: 'purchase_refund_adjustment',
      earningRecordRef: earningRecord.recordRef,
      memberId: principal.userId,
      programId: typeof earning.programId === 'string' ? earning.programId : '',
      programName: typeof earning.programName === 'string' ? earning.programName : 'Reward program unavailable',
      unit: ['points', 'miles', 'cashback'].includes(earning.unit) ? earning.unit : 'points',
      scale: Number.isSafeInteger(earning.scale) ? earning.scale : 0,
      originalPurchaseActivityRef: purchaseRef,
      purchaseAmountMinor: Number.isSafeInteger(earning.purchaseAmountMinor) ? earning.purchaseAmountMinor : null,
      postedRefundMinor: combinedState.postedRefundMinor,
      netSpendMinor: combinedState.postedRefundMinor !== null && Number.isSafeInteger(earning.purchaseAmountMinor)
        ? earning.purchaseAmountMinor - combinedState.postedRefundMinor : null,
      currency: combinedState.status === 'confirmed' ? 'USD' : null,
      originalUnitsEarned: typeof earning.unitsEarned === 'string' ? earning.unitsEarned : null,
      adjustmentUnits: calculated.status === 'confirmed' ? calculated.adjustmentUnits : null,
      status: calculated.status,
      reason: calculated.status === 'confirmed' ? null : (combinedState.reason ?? calculated.reason),
      termsSourceEvidenceRef: typeof earning.sourceEvidenceRef === 'string' ? earning.sourceEvidenceRef : null,
      termsSourceAsOf: typeof earning.sourceAsOf === 'string' ? earning.sourceAsOf : null,
      refundSourceEvidenceRefs: combinedState.evidenceRefs,
      sourceCoverage: 'owner_reported_only',
      calculationVersion: 'reward-net-spend-v1',
      balanceSnapshotChanged: false,
      externalActionSubmitted: false,
    };
    persistWalletRecord(walletRepository, principal, {
      recordRef: adjustmentRef, recordType: 'reward_event', status: 'active', data: adjustmentData,
    }, eventId, now);
    adjustmentRefs.push(adjustmentRef);
  }
  const activeEarningRefs = new Set(earnings.map((record) => record.recordRef));
  const archivedEarningRefs = allWalletRecords(walletRepository, principal, 'reward_event')
    .filter((record) => record.status === 'active' && record.data?.eventKind === 'purchase_refund_adjustment' &&
      record.data?.originalPurchaseActivityRef === purchaseRef && typeof record.data?.earningRecordRef === 'string' &&
      !activeEarningRefs.has(record.data.earningRecordRef))
    .map((record) => record.data.earningRecordRef);
  for (const earningRef of archivedEarningRefs) {
    const archived = archivedAdjustment(walletRepository, principal, earningRef, eventId, now);
    if (archived) archivedRefs.push(archived);
  }
  return { purchaseRef, adjustmentRefs, archivedRefs, refundStatus: combinedState.status, postedRefundMinor: combinedState.postedRefundMinor,
    reason: combinedState.reason };
}

function eventFromRow(row) {
  return {
    eventId: row.event_id,
    type: row.event_type,
    schemaVersion: row.schema_version,
    householdId: row.household_id,
    subjectRef: row.subject_ref,
    ownerId: row.owner_id,
    occurredAt: row.occurred_at,
    recordedAt: row.recorded_at,
    sourceRef: row.source_ref,
    correlationId: row.correlation_id,
    causationId: row.causation_id,
    payload: JSON.parse(row.payload_json),
  };
}

function writeReceipt(db, eventId, resultCode, now) {
  const tx = db.transaction(() => {
    db.prepare(`INSERT INTO consumer_receipts (consumer_id, event_id, received_at, result_code)
      VALUES (?, ?, ?, ?) ON CONFLICT(consumer_id, event_id) DO NOTHING`)
      .run(PURCHASE_WALLET_EFFECTS_CONSUMER_ID, eventId, now, resultCode);
  });
  tx.immediate();
}

function deadLetter(db, event, reasonCode, now) {
  const tx = db.transaction(() => {
    db.prepare(`INSERT INTO event_dead_letters
      (dead_letter_id, consumer_id, event_id, reason_code, schema_version, created_at)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(consumer_id, event_id) DO NOTHING`)
      .run(randomUUID(), PURCHASE_WALLET_EFFECTS_CONSUMER_ID, event.eventId, reasonCode, event.schemaVersion, now);
    db.prepare(`INSERT INTO consumer_receipts (consumer_id, event_id, received_at, result_code)
      VALUES (?, ?, ?, 'dead_lettered') ON CONFLICT(consumer_id, event_id) DO NOTHING`)
      .run(PURCHASE_WALLET_EFFECTS_CONSUMER_ID, event.eventId, now);
  });
  tx.immediate();
}

async function processEvent(db, row, now, repositories) {
  if (db.prepare('SELECT 1 FROM consumer_receipts WHERE consumer_id = ? AND event_id = ?')
    .get(PURCHASE_WALLET_EFFECTS_CONSUMER_ID, row.event_id)) return { duplicate: true };
  const event = eventFromRow(row);
  try {
    if (!SUPPORTED_EVENTS.has(event.type) || event.schemaVersion !== 1) throw Object.assign(new TypeError('unsupported event'), { code: 'unsupported_event' });
    const principal = resolvePrincipal(db, { userId: event.ownerId, householdId: event.householdId });
    if (principal.role !== 'owner') throw Object.assign(new UnauthorizedError(), { code: 'owner_scope_unavailable' });
    if (event.type === 'wallet.record_created' || event.type === 'wallet.record_updated') {
      const recordRef = event.payload.record_ref;
      const recordKind = event.payload.record_kind;
      if (typeof recordRef !== 'string' || recordRef !== event.subjectRef ||
          !['reward_event', 'bonus_posting'].includes(recordKind)) {
        throw Object.assign(new TypeError('wallet reward event reference mismatch'), { code: 'refund_effect_reference_mismatch' });
      }
      const record = findWalletRecord(repositories.walletRepository, principal, recordRef);
      if (!record || record.recordType !== recordKind) throw Object.assign(new NotFoundError(), { code: 'owner_scope_unavailable' });
      if (record.data?.eventKind === 'purchase_earning') {
        const purchaseRef = record.data.originalPurchaseActivityRef;
        if (typeof purchaseRef !== 'string') throw Object.assign(new TypeError('missing earning purchase reference'), { code: 'invalid_event_reference' });
        const effects = await recomputeRewardRefundEffects(db, principal, purchaseRef, event.eventId,
          event.recordedAt || now, repositories);
        writeReceipt(db, event.eventId, 'reward_refund_adjustment_recomputed', now);
        return { applied: true, rewardEffects: effects };
      }
      if (record.recordType === 'bonus_posting' && record.data?.kind === 'reversal') {
        const purchaseRef = record.data.originalPurchaseIdentity;
        if (typeof purchaseRef !== 'string') throw Object.assign(new TypeError('missing reversal purchase reference'), { code: 'invalid_event_reference' });
        const effects = await recomputeRewardRefundEffects(db, principal, purchaseRef, event.eventId,
          event.recordedAt || now, repositories, { relatedRefundEvent: true });
        writeReceipt(db, event.eventId, 'reward_refund_adjustment_recomputed', now);
        return { applied: true, rewardEffects: effects };
      }
      if (record.recordType === 'bonus_posting' && record.data?.kind === 'purchase' && record.data?.posting === 'reversed') {
        const effects = await recomputeRewardRefundEffects(db, principal, recordRef, event.eventId,
          event.recordedAt || now, repositories, { relatedRefundEvent: true });
        writeReceipt(db, event.eventId, 'reward_refund_adjustment_recomputed', now);
        return { applied: true, rewardEffects: effects };
      }
      writeReceipt(db, event.eventId, 'reward_event_not_purchase_earning', now);
      return { applied: true, ignored: true };
    }
    const expectationRef = event.type === 'purchases.refund.allocation_confirmed'
      ? event.payload.expectation_ref : event.payload.expectation_ref;
    if (typeof expectationRef !== 'string' || !expectationRef) throw Object.assign(new TypeError('missing expectation reference'), { code: 'invalid_event_reference' });
    if (event.type === 'purchases.refund.allocation_confirmed') {
      if (typeof event.payload.allocation_ref !== 'string' || event.subjectRef === '') throw Object.assign(new TypeError('missing allocation reference'), { code: 'invalid_event_reference' });
    }
    const workspace = await repositories.purchaseRepository.refundEffectWorkspace(principal, expectationRef);
    if (event.type === 'purchases.refund.allocation_confirmed') {
      const allocation = byRef(workspace.allocationHistory ?? workspace.allocations, event.payload.allocation_ref);
      if (!allocation) throw Object.assign(new TypeError('allocation event reference mismatch'), { code: 'refund_effect_reference_mismatch' });
      if (allocation.expectationId !== expectationRef || allocation.observationId !== event.subjectRef || allocation.evidenceId !== event.sourceRef) {
        throw Object.assign(new TypeError('allocation event scope mismatch'), { code: 'refund_effect_reference_mismatch' });
      }
    }
    const result = await applyExpectationEffects(db, principal, workspace, expectationRef, event.eventId, event.recordedAt || now, repositories);
    const expectation = byRef(workspace.expectations, expectationRef);
    const rewardEffects = typeof expectation?.originalPurchaseActivityRef === 'string'
      ? await recomputeRewardRefundEffects(db, principal, expectation.originalPurchaseActivityRef, event.eventId,
        event.recordedAt || now, repositories, { relatedRefundEvent: true })
      : null;
    const eventAllocation = event.type === 'purchases.refund.allocation_confirmed'
      ? byRef(workspace.allocationHistory ?? workspace.allocations, event.payload.allocation_ref) : null;
    const resultCode = eventAllocation?.superseded ? 'allocation_superseded_reconciled' : result.effectStatus;
    writeReceipt(db, event.eventId, resultCode, now);
    return { applied: true, superseded: eventAllocation?.superseded === true, ...result, rewardEffects };
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof UnauthorizedError) {
      deadLetter(db, event, 'owner_scope_unavailable', now);
      return { deadLettered: true };
    }
    if (error instanceof TypeError || error instanceof RangeError) {
      const code = /^[a-z0-9_]{1,64}$/.test(error.code ?? '') ? error.code : 'refund_effect_invalid';
      deadLetter(db, event, code, now);
      return { deadLettered: true };
    }
    throw error;
  }
}

/** Apply owner-private purchase refund events to encrypted wallet records with replay-safe IDs. */
export async function processPendingPurchaseWalletEffects(db, repositories, { now = new Date().toISOString(), limit = 100 } = {}) {
  if (!db?.prepare || !repositories?.purchaseRepository?.refundEffectWorkspace || !repositories?.walletRepository?.createWalletRecord ||
      !repositories.walletRepository.updateWalletRecord || !repositories.walletRepository.readWalletRecord) {
    throw new TypeError('Purchase and wallet repositories are required');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new RangeError('Purchase wallet effect batch limit is invalid');
  const rows = db.prepare(`SELECT o.* FROM event_outbox o
    LEFT JOIN consumer_receipts c ON c.consumer_id = ? AND c.event_id = o.event_id
    WHERE (o.event_type IN ('purchases.refund.allocation_confirmed', 'purchases.refund.observation_reported')
      OR (o.event_type IN ('wallet.record_created', 'wallet.record_updated') AND json_extract(o.payload_json, '$.record_kind') IN ('reward_event', 'bonus_posting')))
      AND c.event_id IS NULL
    ORDER BY o.recorded_at, o.event_id LIMIT ?`).all(PURCHASE_WALLET_EFFECTS_CONSUMER_ID, limit);
  const results = [];
  for (const row of rows) results.push(await processEvent(db, row, now, repositories));
  return {
    processed: results.filter((result) => result.applied || result.deadLettered).length,
    duplicates: results.filter((result) => result.duplicate).length,
    deadLettered: results.filter((result) => result.deadLettered).length,
    effects: results.filter((result) => result.applied),
    remaining: db.prepare(`SELECT COUNT(*) AS count FROM event_outbox o
      LEFT JOIN consumer_receipts c ON c.consumer_id = ? AND c.event_id = o.event_id
      WHERE (o.event_type IN ('purchases.refund.allocation_confirmed', 'purchases.refund.observation_reported')
        OR (o.event_type IN ('wallet.record_created', 'wallet.record_updated') AND json_extract(o.payload_json, '$.record_kind') IN ('reward_event', 'bonus_posting')))
        AND c.event_id IS NULL`).get(PURCHASE_WALLET_EFFECTS_CONSUMER_ID).count,
  };
}

/** Derive closure blockers from persisted owner-private refund-link projections. */
export function assessRefundClosureReadinessFromRecords(records) {
  if (!Array.isArray(records)) throw new TypeError('Refund link records are required');
  const unresolved = records.filter((record) => record?.recordType === 'refund_link' && record.status === 'active' &&
    record.data?.closureObligationStatus !== 'resolved');
  const recordsByRef = new Map(records
    .filter((record) => typeof record?.recordRef === 'string')
    .map((record) => [record.recordRef, record]));
  const purchaseAccountByActivity = new Map(records
    .filter((record) => record?.recordType === 'bonus_posting' && record.data?.kind === 'purchase' && typeof record.data?.contractRef === 'string')
    .map((record) => {
      const contract = recordsByRef.get(record.data.contractRef);
      return [record.recordRef, contract?.recordType === 'bonus_contract' && typeof contract.data?.accountRef === 'string' ? contract.data.accountRef : null];
    }));
  const closedCardHasRefund = unresolved.some((record) => {
    const purchaseRef = record.data?.originalPurchaseActivityRef;
    const accountRef = typeof purchaseRef === 'string' ? purchaseAccountByActivity.get(purchaseRef) : null;
    const account = typeof accountRef === 'string' ? recordsByRef.get(accountRef) : null;
    return account?.recordType === 'card_account' && account.data?.lifecycle === 'closed';
  });
  return closureSafety({
    activeAuthorizations: 0,
    openPackages: 0,
    unresolvedRefunds: unresolved.length,
    openDisputes: 0,
    closedCardHasRefund,
  });
}
