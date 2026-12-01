import type { RefundAllocation, RefundExpectation, RefundObservation, TenderKind } from "./types.ts";

export interface RefundExpectationResult {
  expectationId: string;
  tenderKind: TenderKind;
  currency: string;
  expectedGrossMinor: number | null;
  confirmedDeductionMinor: number | null;
  expectedNetMinor: number | null;
  postedNetMinor: number;
  unresolvedMinor: number | null;
  overPostedMinor: number;
  feeMinor: number | null;
  state: "unknown_expected" | "not_received" | "issued_not_posted" | "pending" | "partial" | "reconciled" | "overposted" | "reversed" | "disputed";
  evidenceIds: string[];
  returnPrincipalRecoveredMinor: number;
  incrementalGainMinor: 0;
}

export interface RefundReconciliation {
  expectations: RefundExpectationResult[];
  cashPrincipalPostedMinor: number;
  nonCashPrincipalPostedMinor: number;
  unknownTenderPrincipalPostedMinor: number;
  unresolvedKnownMinor: number;
  unresolvedUnknownCount: number;
  unknownObservationAmountCount: number;
  confirmedFeesMinor: number;
  incrementalGainMinor: 0;
  duplicateSourceTransactions: string[];
  exceptions: string[];
}

function assertPositiveMinor(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError(`${label} must be a positive minor-unit integer`);
}

function netExpected(expectation: RefundExpectation): number | null {
  if (expectation.expectedGrossMinor != null && (!Number.isSafeInteger(expectation.expectedGrossMinor) || expectation.expectedGrossMinor < 0)) throw new RangeError("Expected gross refund must be a nonnegative minor-unit integer or unknown");
  if (expectation.confirmedDeductionMinor != null && (!Number.isSafeInteger(expectation.confirmedDeductionMinor) || expectation.confirmedDeductionMinor < 0)) throw new RangeError("Confirmed refund deduction must be a nonnegative minor-unit integer or unknown");
  if (expectation.expectedGrossMinor == null || expectation.confirmedDeductionMinor == null) return null;
  if (expectation.confirmedDeductionMinor > expectation.expectedGrossMinor) throw new RangeError("Confirmed deductions cannot exceed gross refund expectation");
  return expectation.expectedGrossMinor - expectation.confirmedDeductionMinor;
}

export function validateRefundEvents(observations: RefundObservation[], allocations: RefundAllocation[]): { duplicateSourceTransactions: string[]; exceptions: string[] } {
  const sourceKeys = observations.map((item) => item.sourceId && item.sourceAccountId && item.sourceTransactionId
    ? `${item.sourceId}\u0000${item.sourceAccountId}\u0000${item.sourceTransactionId}` : null);
  const duplicateSourceTransactions = [...new Set(sourceKeys.filter((key, index): key is string => key !== null && sourceKeys.indexOf(key) !== index))];
  const byObservation = new Map(observations.map((item) => [item.id, item]));
  const exceptions: string[] = [];
  for (const observation of observations) {
    if (observation.amountMinor === null) {
      if (observation.kind === "financial_posted" || observation.kind === "reversed") exceptions.push(`refund_amount_unknown:${observation.id}`);
    } else assertPositiveMinor(observation.amountMinor, "Refund observation amount");
    if (observation.kind === "reversed") {
      const original = observation.reversalOfObservationId ? byObservation.get(observation.reversalOfObservationId) : null;
      if (!original || original.kind !== "financial_posted") exceptions.push(`reversal_without_posted_original:${observation.id}`);
      else if (original.currency !== observation.currency) exceptions.push(`reversal_currency_mismatch:${observation.id}`);
    } else if (observation.reversalOfObservationId) exceptions.push(`non_reversal_has_reversal_link:${observation.id}`);
  }
  const allocatedByObservation = new Map<string, number>();
  for (const allocation of allocations) {
    assertPositiveMinor(allocation.amountMinor, "Refund allocation amount");
    const observation = byObservation.get(allocation.observationId);
    if (!observation) { exceptions.push(`allocation_observation_missing:${allocation.id}`); continue; }
    if (observation.kind !== "financial_posted") exceptions.push(`allocation_not_posted_observation:${allocation.id}`);
    if (observation.currency !== allocation.currency) exceptions.push(`allocation_currency_mismatch:${allocation.id}`);
    if (!allocation.evidenceId || !allocation.confirmedByOwner) exceptions.push(`allocation_not_owner_confirmed_with_evidence:${allocation.id}`);
    allocatedByObservation.set(observation.id, (allocatedByObservation.get(observation.id) || 0) + allocation.amountMinor);
  }
  for (const [observationId, allocated] of allocatedByObservation) {
    const observation = byObservation.get(observationId)!;
    if (observation.amountMinor === null || allocated > observation.amountMinor) exceptions.push(`observation_overallocated:${observationId}`);
  }
  return { duplicateSourceTransactions, exceptions };
}

function reversedAllocationTotals(observations: RefundObservation[], allocations: RefundAllocation[], exceptions: string[]): Map<string, number> {
  const byObservation = new Map(observations.map((item) => [item.id, item]));
  const reversedByOriginal = new Map<string, number>();
  for (const reversal of observations.filter((item) => item.kind === "reversed")) {
    if (!reversal.reversalOfObservationId || reversal.amountMinor === null) continue;
    reversedByOriginal.set(reversal.reversalOfObservationId, (reversedByOriginal.get(reversal.reversalOfObservationId) || 0) + reversal.amountMinor);
  }
  const reversedByExpectation = new Map<string, number>();
  for (const [originalId, reversalAmount] of reversedByOriginal) {
    const original = byObservation.get(originalId);
    if (!original || original.kind !== "financial_posted") continue;
    if (original.amountMinor === null || reversalAmount !== original.amountMinor) {
      exceptions.push(`reversal_not_full_original_amount:${originalId}`);
      continue;
    }
    const originalAllocations = allocations.filter((item) => item.observationId === originalId).sort((a, b) => a.expectationId.localeCompare(b.expectationId) || a.id.localeCompare(b.id));
    for (const allocation of originalAllocations) {
      reversedByExpectation.set(allocation.expectationId, (reversedByExpectation.get(allocation.expectationId) || 0) + allocation.amountMinor);
    }
  }
  return reversedByExpectation;
}

export function reconcileRefunds(
  expectations: RefundExpectation[],
  observations: RefundObservation[],
  allocations: RefundAllocation[],
): RefundReconciliation {
  if (new Set(expectations.map((item) => item.id)).size !== expectations.length) throw new Error("Refund expectation IDs must be unique");
  if (new Set(observations.map((item) => item.id)).size !== observations.length) throw new Error("Refund observation IDs must be unique");
  if (new Set(allocations.map((item) => item.id)).size !== allocations.length) throw new Error("Refund allocation IDs must be unique");
  for (const expectation of expectations) {
    if (!/^[A-Z]{3}$/.test(expectation.currency)) throw new Error(`Refund expectation currency must be ISO-shaped: ${expectation.id}`);
    netExpected(expectation);
  }
  const expectationById = new Map(expectations.map((item) => [item.id, item]));
  const validation = validateRefundEvents(observations, allocations);
  const exceptions = [...validation.exceptions];
  const observationById = new Map(observations.map((item) => [item.id, item]));
  const sourceKey = (item: RefundObservation) => item.sourceId && item.sourceAccountId && item.sourceTransactionId
    ? `${item.sourceId}\u0000${item.sourceAccountId}\u0000${item.sourceTransactionId}` : null;
  const sourceCounts = new Map<string, number>();
  for (const observation of observations) {
    const key = sourceKey(observation);
    if (key) sourceCounts.set(key, (sourceCounts.get(key) || 0) + 1);
  }
  const invalidObservationIds = new Set(observations.filter((item) => {
    const key = sourceKey(item);
    return (key !== null && sourceCounts.get(key)! > 1) ||
      (item.amountMinor === null && (item.kind === "financial_posted" || item.kind === "reversed"));
  }).map((item) => item.id));
  const invalidAllocationIds = new Set<string>();
  const disputedExpectationIds = new Set<string>();
  const allocationsByPair = new Map<string, RefundAllocation[]>();
  const allocationTotals = new Map<string, number>();
  for (const allocation of allocations) {
    const observation = observationById.get(allocation.observationId);
    const expectation = expectationById.get(allocation.expectationId);
    const pair = `${allocation.observationId}\u0000${allocation.expectationId}`;
    allocationsByPair.set(pair, [...(allocationsByPair.get(pair) || []), allocation]);
    if (!expectation || !observation || observation.kind !== "financial_posted" || observation.amountMinor === null || observation.currency !== allocation.currency || expectation.currency !== allocation.currency || !allocation.evidenceId || !allocation.confirmedByOwner) {
      invalidAllocationIds.add(allocation.id);
      disputedExpectationIds.add(allocation.expectationId);
      exceptions.push(`invalid_refund_allocation:${allocation.id}`);
      continue;
    }
    allocationTotals.set(observation.id, (allocationTotals.get(observation.id) || 0) + allocation.amountMinor);
  }
  for (const pairAllocations of allocationsByPair.values()) {
    if (pairAllocations.length < 2) continue;
    for (const allocation of pairAllocations) {
      invalidAllocationIds.add(allocation.id);
      disputedExpectationIds.add(allocation.expectationId);
    }
    exceptions.push(`duplicate_observation_expectation_allocation:${pairAllocations[0]!.observationId}:${pairAllocations[0]!.expectationId}`);
  }
  for (const [observationId, amount] of allocationTotals) {
    const observation = observationById.get(observationId)!;
    if (observation.amountMinor === null || amount > observation.amountMinor || !Number.isSafeInteger(amount)) {
      invalidObservationIds.add(observationId);
      allocations.filter((item) => item.observationId === observationId).forEach((item) => { invalidAllocationIds.add(item.id); disputedExpectationIds.add(item.expectationId); });
      exceptions.push(`observation_overallocated:${observationId}`);
    }
  }
  const reversalTotals = new Map<string, number>();
  for (const item of observations.filter((row) => row.kind === "reversed")) {
    const original = item.reversalOfObservationId ? observationById.get(item.reversalOfObservationId) : null;
    if (!original || original.kind !== "financial_posted" || original.currency !== item.currency || item.amountMinor === null) {
      invalidObservationIds.add(item.id);
      exceptions.push(`invalid_refund_reversal:${item.id}`);
      continue;
    }
    reversalTotals.set(original.id, (reversalTotals.get(original.id) || 0) + item.amountMinor);
  }
  for (const [originalId, amount] of reversalTotals) if (observationById.get(originalId)!.amountMinor === null || amount !== observationById.get(originalId)!.amountMinor) {
    invalidObservationIds.add(originalId);
    observations.filter((item) => item.kind === "reversed" && item.reversalOfObservationId === originalId).forEach((item) => invalidObservationIds.add(item.id));
    allocations.filter((item) => item.observationId === originalId).forEach((item) => { invalidAllocationIds.add(item.id); disputedExpectationIds.add(item.expectationId); });
    exceptions.push(`reversal_not_full_original_amount:${originalId}`);
  }
  const safeAllocations = allocations.filter((item) => !invalidAllocationIds.has(item.id) && !invalidObservationIds.has(item.observationId));
  const reversed = reversedAllocationTotals(observations.filter((item) => !invalidObservationIds.has(item.id)), safeAllocations, exceptions);
  const postedByExpectation = new Map<string, number>();
  const evidenceByExpectation = new Map<string, string[]>();
  let cashPrincipalPostedMinor = 0;
  let nonCashPrincipalPostedMinor = 0;
  let unknownTenderPrincipalPostedMinor = 0;

  for (const allocation of allocations) {
    const expectation = expectationById.get(allocation.expectationId);
    const observation = observationById.get(allocation.observationId);
    if (!expectation || !observation) { exceptions.push(`allocation_reference_missing:${allocation.id}`); continue; }
    if (invalidAllocationIds.has(allocation.id) || invalidObservationIds.has(observation.id)) { disputedExpectationIds.add(expectation.id); continue; }
    if (expectation.currency !== allocation.currency || expectation.currency !== observation.currency) {
      disputedExpectationIds.add(expectation.id);
      exceptions.push(`expectation_currency_mismatch:${allocation.id}`);
      continue;
    }
    if (observation.kind !== "financial_posted") continue;
    postedByExpectation.set(expectation.id, (postedByExpectation.get(expectation.id) || 0) + allocation.amountMinor);
    evidenceByExpectation.set(expectation.id, [...(evidenceByExpectation.get(expectation.id) || []), allocation.evidenceId, ...(observation.evidenceId ? [observation.evidenceId] : [])]);
  }

  const results = expectations.map((expectation): RefundExpectationResult => {
    const expectedNetMinor = netExpected(expectation);
    const grossPosted = postedByExpectation.get(expectation.id) || 0;
    const reversedMinor = reversed.get(expectation.id) || 0;
    const postedNetMinor = grossPosted - reversedMinor;
    if (postedNetMinor < 0) exceptions.push(`net_posted_negative:${expectation.id}`);
    const safePosted = Math.max(0, postedNetMinor);
    const unresolvedMinor = expectedNetMinor == null || disputedExpectationIds.has(expectation.id) ? null : Math.max(0, expectedNetMinor - safePosted);
    const overPostedMinor = expectedNetMinor == null || disputedExpectationIds.has(expectation.id) ? 0 : Math.max(0, safePosted - expectedNetMinor);
    const issued = expectation.merchantReturnId != null && observations.some((item) => item.kind === "merchant_issued" && item.merchantReturnId === expectation.merchantReturnId);
    const pending = expectation.merchantReturnId != null && observations.some((item) => item.kind === "pending_financial" && item.merchantReturnId === expectation.merchantReturnId);
    const disputedObservation = expectation.merchantReturnId != null && observations.some((item) => item.kind === "disputed" && item.merchantReturnId === expectation.merchantReturnId);
    const state = disputedExpectationIds.has(expectation.id) ? "disputed"
      : disputedObservation ? "disputed"
      : expectedNetMinor == null ? "unknown_expected"
      : overPostedMinor > 0 ? "overposted"
        : unresolvedMinor === 0 ? "reconciled"
          : safePosted > 0 ? "partial"
            : reversedMinor > 0 ? "reversed"
              : pending ? "pending"
                : issued ? "issued_not_posted" : "not_received";
    return {
      expectationId: expectation.id,
      tenderKind: expectation.tenderKind,
      currency: expectation.currency,
      expectedGrossMinor: expectation.expectedGrossMinor,
      confirmedDeductionMinor: expectation.confirmedDeductionMinor,
      expectedNetMinor,
      postedNetMinor: safePosted,
      unresolvedMinor,
      overPostedMinor,
      feeMinor: expectation.confirmedDeductionMinor,
      state,
      evidenceIds: [...new Set([...(expectation.evidenceIds || []), ...(evidenceByExpectation.get(expectation.id) || [])])],
      returnPrincipalRecoveredMinor: expectation.tenderKind === "cash_card" || expectation.tenderKind === "cash" ? safePosted : 0,
      incrementalGainMinor: 0,
    };
  });

  for (const result of results) {
    if (result.tenderKind === "cash_card" || result.tenderKind === "cash") cashPrincipalPostedMinor += result.postedNetMinor;
    else if (result.tenderKind === "unknown") unknownTenderPrincipalPostedMinor += result.postedNetMinor;
    else nonCashPrincipalPostedMinor += result.postedNetMinor;
  }
  return {
    expectations: results,
    cashPrincipalPostedMinor,
    nonCashPrincipalPostedMinor,
    unknownTenderPrincipalPostedMinor,
    unresolvedKnownMinor: results.reduce((sum, item) => sum + (item.unresolvedMinor || 0), 0),
    unresolvedUnknownCount: results.filter((item) => item.unresolvedMinor == null).length,
    unknownObservationAmountCount: observations.filter((item) => item.amountMinor === null).length,
    confirmedFeesMinor: results.reduce((sum, item) => sum + (item.feeMinor || 0), 0),
    incrementalGainMinor: 0,
    duplicateSourceTransactions: validation.duplicateSourceTransactions,
    exceptions: [...new Set(exceptions)],
  };
}

export interface MatchCandidate {
  expectationId: string;
  observationId: string;
  confidence: "exact_reference" | "strong_reference" | "ambiguous_candidate";
  reasons: string[];
  autoConfirm: false;
}

export function proposeRefundMatches(
  expectations: RefundExpectation[],
  observations: RefundObservation[],
  expectedReferences: Map<string, { merchantOrderId: string | null; merchantReturnId: string | null; sourceTransactionId: string | null }>,
): MatchCandidate[] {
  const matches: MatchCandidate[] = [];
  for (const expectation of expectations) {
    const refs = expectedReferences.get(expectation.id);
    if (!refs) continue;
    const candidates = observations.filter((observation) =>
      observation.kind !== "reversed" && observation.currency === expectation.currency &&
      (!observation.tenderId || !expectation.tenderId || observation.tenderId === expectation.tenderId));
    for (const observation of candidates) {
      const reasons: string[] = [];
      if (refs.sourceTransactionId && observation.sourceTransactionId === refs.sourceTransactionId) reasons.push("source_transaction_reference");
      if (refs.merchantReturnId && observation.merchantReturnId === refs.merchantReturnId) reasons.push("merchant_return_id");
      if (refs.merchantOrderId && observation.merchantOrderId === refs.merchantOrderId) reasons.push("merchant_order_id");
      if (!reasons.length) continue;
      const confidence = reasons.includes("source_transaction_reference") ? "exact_reference"
        : reasons.includes("merchant_return_id") ? "strong_reference" : "ambiguous_candidate";
      matches.push({ expectationId: expectation.id, observationId: observation.id, confidence, reasons, autoConfirm: false });
    }
  }
  return matches.sort((a, b) => a.expectationId.localeCompare(b.expectationId) || a.confidence.localeCompare(b.confidence) || a.observationId.localeCompare(b.observationId));
}

export function confirmRefundAllocation(
  allocation: RefundAllocation,
  expectation: RefundExpectation,
  observation: RefundObservation,
): RefundAllocation {
  assertPositiveMinor(allocation.amountMinor, "Refund allocation amount");
  if (observation.kind !== "financial_posted") throw new Error("Only a posted financial observation can be allocated to received funds");
  if (expectation.currency !== observation.currency || allocation.currency !== expectation.currency) throw new Error("Refund allocation currency mismatch");
  if (observation.tenderId && expectation.tenderId && observation.tenderId !== expectation.tenderId) throw new Error("Refund destination does not match the expected tender");
  if (!allocation.evidenceId || !allocation.confirmedByOwner) throw new Error("Ambiguous refund matching requires owner confirmation and evidence");
  return allocation;
}

export function isCashTender(kind: TenderKind): boolean {
  return kind === "cash_card" || kind === "cash";
}
