import type { PurchaseEvent, RefundAllocation, RefundExpectation, RefundObservation } from "./types.ts";
import { confirmRefundAllocation, reconcileRefunds } from "./refunds.ts";

export interface QualifyingSpendInput {
  verifiedEligiblePostedSpendMinor: number;
  thresholdMinor: number;
  currency: string;
  purchaseRefundExpectationIds: string[];
  returnIntentExpectedMinor: number | null;
  expectations: RefundExpectation[];
  observations: RefundObservation[];
  allocations: Parameters<typeof reconcileRefunds>[2];
  issuerRefundTreatments?: Readonly<Record<string, "confirmed_eligible" | "confirmed_ineligible" | "unknown">>;
}

export function projectBonusImpact(input: QualifyingSpendInput): {
  confirmedEligibleSpendMinor: number;
  confirmedRefundAdjustmentMinor: number;
  confirmedAdjustedSpendMinor: number;
  confirmedShortfallMinor: number;
  projectedRefundExposureMinor: number | null;
  projectedSpendIfReturnQualifiesMinor: number | null;
  projectedShortfallIfReturnQualifiesMinor: number | null;
  unresolvedRefundTreatmentMinor: number | null;
  status: "confirmed" | "projected_return_exposure" | "unknown_refund_allocation";
  externalActionSuggested: false;
} {
  if (!Number.isSafeInteger(input.verifiedEligiblePostedSpendMinor) || input.verifiedEligiblePostedSpendMinor < 0 || !Number.isSafeInteger(input.thresholdMinor) || input.thresholdMinor < 0) throw new RangeError("Bonus projection values must be nonnegative minor-unit integers");
  const reconciliation = reconcileRefunds(input.expectations, input.observations, input.allocations);
  const selected = new Set(input.purchaseRefundExpectationIds);
  const refunds = reconciliation.expectations.filter((item) => selected.has(item.expectationId));
  const represented = new Set(refunds.map((item) => item.expectationId));
  const missingSelected = [...selected].some((id) => !represented.has(id));
  if (refunds.some((item) => item.currency !== input.currency)) throw new Error("Bonus spend projection requires issuer-verified currency conversion for nonmatching currencies");
  let refundAmount = 0;
  let unresolvedRefundTreatmentMinor = 0;
  for (const item of refunds) {
    const treatment = input.issuerRefundTreatments?.[item.expectationId] ?? "unknown";
    const treatmentConfirmed = treatment === "confirmed_eligible" || treatment === "confirmed_ineligible";
    const refundDisputed = item.state === "disputed" || item.state === "unknown_expected" || item.tenderKind === "unknown";
    if (item.postedNetMinor > 0 && !refundDisputed && treatment === "confirmed_eligible") refundAmount += item.postedNetMinor;
    if (item.postedNetMinor > 0 && (refundDisputed || !treatmentConfirmed)) unresolvedRefundTreatmentMinor += item.postedNetMinor;
  }
  const unknownRefund = missingSelected || refunds.some((item) => item.state === "unknown_expected" || item.state === "disputed" || item.tenderKind === "unknown") ||
    refunds.some((item) => item.postedNetMinor > 0 && !["confirmed_eligible", "confirmed_ineligible"].includes(input.issuerRefundTreatments?.[item.expectationId] ?? "unknown"));
  const adjusted = Math.max(0, input.verifiedEligiblePostedSpendMinor - refundAmount);
  const projected = input.returnIntentExpectedMinor;
  if (projected != null && (!Number.isSafeInteger(projected) || projected < 0)) throw new RangeError("Projected return exposure must be a nonnegative minor-unit integer or unknown");
  const projectedSpend = projected == null ? null : Math.max(0, adjusted - projected);
  return {
    confirmedEligibleSpendMinor: input.verifiedEligiblePostedSpendMinor,
    confirmedRefundAdjustmentMinor: refundAmount,
    confirmedAdjustedSpendMinor: adjusted,
    confirmedShortfallMinor: Math.max(0, input.thresholdMinor - adjusted),
    projectedRefundExposureMinor: projected,
    projectedSpendIfReturnQualifiesMinor: projectedSpend,
    projectedShortfallIfReturnQualifiesMinor: projectedSpend == null ? null : Math.max(0, input.thresholdMinor - projectedSpend),
    unresolvedRefundTreatmentMinor,
    status: unknownRefund ? "unknown_refund_allocation" : projected != null ? "projected_return_exposure" : "confirmed",
    externalActionSuggested: false,
  };
}

export interface BonusReturnForecastInput {
  confirmedSpendMinor: number | null;
  thresholdMinor: number | null;
  expectedNetRefundMinor: number | null;
  postedNetRefundMinor: number | null;
  originalPurchaseMinor: number;
  purchaseCurrency: string;
  refundCurrency: string;
}

/** A conditional scenario only; it never changes posted or confirmed spend. */
export function forecastBonusReturnImpact(input: BonusReturnForecastInput): {
  state: "conditional" | "unknown" | "no_remaining_expectation";
  confirmedSpendMinor: number | null;
  thresholdMinor: number | null;
  expectedUnpostedRefundMinor: number | null;
  spendIfRemainingRefundQualifiesMinor: number | null;
  shortfallIfRemainingRefundQualifiesMinor: number | null;
  issuerEligibility: "unknown";
  sourceState: "owner_reported_return_expectation";
  externalActionSuggested: false;
  returnBlocked: false;
} {
  const validNullableMinor = (value: number | null) => value === null || (Number.isSafeInteger(value) && value >= 0);
  if (!validNullableMinor(input.confirmedSpendMinor) || !validNullableMinor(input.thresholdMinor) ||
      !validNullableMinor(input.expectedNetRefundMinor) || !validNullableMinor(input.postedNetRefundMinor) ||
      !Number.isSafeInteger(input.originalPurchaseMinor) || input.originalPurchaseMinor <= 0 ||
      !input.purchaseCurrency || !input.refundCurrency) throw new RangeError("Return forecast requires exact nonnegative minor-unit values and explicit currencies");
  const unknown = input.expectedNetRefundMinor === null || input.postedNetRefundMinor === null ||
    input.confirmedSpendMinor === null || input.thresholdMinor === null || input.purchaseCurrency !== input.refundCurrency ||
    (input.expectedNetRefundMinor !== null && input.expectedNetRefundMinor > input.originalPurchaseMinor) ||
    (input.expectedNetRefundMinor !== null && input.postedNetRefundMinor !== null && input.postedNetRefundMinor > input.expectedNetRefundMinor);
  if (unknown) return {
    state: "unknown", confirmedSpendMinor: input.confirmedSpendMinor, thresholdMinor: input.thresholdMinor,
    expectedUnpostedRefundMinor: null, spendIfRemainingRefundQualifiesMinor: null, shortfallIfRemainingRefundQualifiesMinor: null,
    issuerEligibility: "unknown", sourceState: "owner_reported_return_expectation", externalActionSuggested: false, returnBlocked: false,
  };
  const expectedUnpostedRefundMinor = Math.max(0, input.expectedNetRefundMinor! - input.postedNetRefundMinor!);
  if (expectedUnpostedRefundMinor === 0) return {
    state: "no_remaining_expectation", confirmedSpendMinor: input.confirmedSpendMinor, thresholdMinor: input.thresholdMinor,
    expectedUnpostedRefundMinor: 0, spendIfRemainingRefundQualifiesMinor: null, shortfallIfRemainingRefundQualifiesMinor: null,
    issuerEligibility: "unknown", sourceState: "owner_reported_return_expectation", externalActionSuggested: false, returnBlocked: false,
  };
  const spendIfRemainingRefundQualifiesMinor = Math.max(0, input.confirmedSpendMinor! - expectedUnpostedRefundMinor);
  return {
    state: "conditional", confirmedSpendMinor: input.confirmedSpendMinor, thresholdMinor: input.thresholdMinor,
    expectedUnpostedRefundMinor, spendIfRemainingRefundQualifiesMinor,
    shortfallIfRemainingRefundQualifiesMinor: Math.max(0, input.thresholdMinor! - spendIfRemainingRefundQualifiesMinor),
    issuerEligibility: "unknown", sourceState: "owner_reported_return_expectation", externalActionSuggested: false, returnBlocked: false,
  };
}

export interface RefundBonusPurchase {
  recordRef: string;
  ownerId: string;
  bonusContractRef: string;
  sourceIdentity: string;
  amountMinor: number;
  currency: string;
  date: string | null;
  posting: "posted" | "pending" | "reversed";
  eligibility: "confirmed_eligible" | "confirmed_ineligible" | "unknown";
}

/**
 * Build a wallet bonus_posting activity only after the caller has re-read the
 * purchase, refund allocation, and clean evidence through owner-scoped services.
 * The returned owner-asserted activity remains contingent on explicit issuer
 * refund-treatment evidence and always points at the exact bonus purchase.
 */
export function projectRefundToBonusPosting(input: {
  refundOwnerId: string;
  walletOwnerId: string;
  expectation: RefundExpectation;
  observation: RefundObservation;
  allocation: RefundAllocation;
  originalPurchase: RefundBonusPurchase;
  evidence: { artifactRef: string; ownerId: string; clean: boolean };
  issuerRefundTreatment: "confirmed_eligible" | "confirmed_ineligible" | "unknown";
}): {
  bonusContractRef: string;
  activity: {
    sourceIdentity: string;
    date: string | null;
    amountMinor: number;
    currency: string;
    kind: "refund";
    posting: "posted";
    eligibility: "confirmed_eligible" | "confirmed_ineligible" | "unknown";
    originalPurchaseIdentity: string;
    originalPurchaseActivityRef: string;
    refundEvidenceRef: string;
    allocationRef: string;
  };
} {
  const { expectation, observation, allocation, originalPurchase, evidence } = input;
  if (!input.refundOwnerId || input.refundOwnerId !== input.walletOwnerId || input.refundOwnerId !== originalPurchase.ownerId || input.refundOwnerId !== evidence.ownerId) {
    throw new Error("Refund, evidence, and wallet purchase must share one owner scope");
  }
  if (!evidence.clean || !evidence.artifactRef || evidence.artifactRef !== allocation.evidenceId) throw new Error("A clean owner-scoped refund allocation artifact is required");
  if (!expectation.originalPurchaseActivityRef || expectation.originalPurchaseActivityRef !== originalPurchase.recordRef) throw new Error("Refund must link to the exact original bonus purchase activity");
  if (!originalPurchase.bonusContractRef || !originalPurchase.sourceIdentity || originalPurchase.posting !== "posted" || originalPurchase.eligibility !== "confirmed_eligible") {
    throw new Error("Original bonus purchase must be posted and issuer-confirmed eligible");
  }
  if (!Number.isSafeInteger(originalPurchase.amountMinor) || originalPurchase.amountMinor <= 0 || originalPurchase.currency !== expectation.currency) throw new Error("Original bonus purchase amount or currency is invalid");
  if (input.issuerRefundTreatment !== "confirmed_eligible" && input.issuerRefundTreatment !== "confirmed_ineligible" && input.issuerRefundTreatment !== "unknown") throw new Error("Issuer refund treatment must remain explicit");
  confirmRefundAllocation(allocation, expectation, observation);
  if (observation.amountMinor === null || allocation.amountMinor > observation.amountMinor) throw new Error("Refund allocation must fit within a known posted observation");
  const date = observation.occurredOn ?? observation.occurredAt?.slice(0, 10) ?? null;
  return {
    bonusContractRef: originalPurchase.bonusContractRef,
    activity: {
      sourceIdentity: `purchase-refund:${expectation.id}:${observation.id}:${allocation.id}`,
      date,
      amountMinor: -allocation.amountMinor,
      currency: allocation.currency,
      kind: "refund",
      posting: "posted",
      eligibility: input.issuerRefundTreatment,
      originalPurchaseIdentity: originalPurchase.sourceIdentity,
      originalPurchaseActivityRef: originalPurchase.recordRef,
      refundEvidenceRef: evidence.artifactRef,
      allocationRef: allocation.id,
    },
  };
}

export function closureSafety(input: {
  activeAuthorizations: number;
  openPackages: number;
  unresolvedRefunds: number;
  openDisputes: number;
  closedCardHasRefund: boolean;
}): { safeToProceedToOwnerReview: boolean; blockers: string[]; automaticClosure: false; refundForfeitureAssumed: false } {
  const blockers: string[] = [];
  if (input.activeAuthorizations > 0) blockers.push("active_return_authorizations");
  if (input.openPackages > 0) blockers.push("physical_return_obligations");
  if (input.unresolvedRefunds > 0) blockers.push("unresolved_refunds");
  if (input.openDisputes > 0) blockers.push("open_disputes");
  if (input.closedCardHasRefund) blockers.push("refund_to_closed_or_changed_card_requires_follow_up");
  return { safeToProceedToOwnerReview: blockers.length === 0, blockers, automaticClosure: false, refundForfeitureAssumed: false };
}

export function deduplicatePurchaseEvents(events: PurchaseEvent[], knownEventIds: ReadonlySet<string>): { fresh: PurchaseEvent[]; duplicates: string[]; invalid: string[] } {
  const seen = new Set(knownEventIds);
  const fresh: PurchaseEvent[] = [];
  const duplicates: string[] = [];
  const invalid: string[] = [];
  for (const event of events) {
    if (!event.eventId || !event.householdId || !event.subjectRef || !event.type) { invalid.push(event.eventId || "missing_event_id"); continue; }
    if (seen.has(event.eventId)) { duplicates.push(event.eventId); continue; }
    seen.add(event.eventId);
    fresh.push(event);
  }
  return { fresh, duplicates, invalid };
}

export function purchaseRefundProjectionEvent(event: PurchaseEvent): { type: "wallet.purchase_refund_observed"; eventId: string; householdId: string; subjectRef: string; payload: Record<string, unknown> } {
  if (event.type === "purchases.refund.allocation_confirmed") {
    const allocationRef = event.payload.allocation_ref;
    const expectationRef = event.payload.expectation_ref;
    if (typeof allocationRef !== "string" || typeof expectationRef !== "string") throw new Error("Owner-confirmed refund allocation event is missing its private references");
    return {
      type: "wallet.purchase_refund_observed",
      eventId: event.eventId,
      householdId: event.householdId,
      subjectRef: event.subjectRef,
      payload: {
        phase: "owner_allocation_confirmed",
        allocationRef,
        expectationRef,
        sourceRef: event.sourceRef,
        occurredAt: event.occurredAt,
        causationId: event.causationId,
        evidenceStatus: "owner_asserted",
      },
    };
  }
  if (event.type !== "refund.posted" && event.type !== "refund.reversed") throw new Error("Only owner-confirmed allocation, posted, or reversed refund events may affect wallet purchase projections");
  return { type: "wallet.purchase_refund_observed", eventId: event.eventId, householdId: event.householdId, subjectRef: event.subjectRef, payload: { sourceRef: event.sourceRef, occurredAt: event.occurredAt, causationId: event.causationId } };
}

