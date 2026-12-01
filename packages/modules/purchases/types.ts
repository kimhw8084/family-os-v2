export type CurrencyCode = string & { readonly __currencyCode: unique symbol };
export type DateOnly = string & { readonly __dateOnly: unique symbol };

export type EvidenceStatus = "verified" | "owner_asserted" | "unverified" | "stale" | "disputed";

export interface EvidenceRef {
  evidenceId: string;
  sourceId: string;
  sourceKind?: "merchant" | "carrier" | "bank" | "issuer" | "mailbox" | "owner" | "manual" | "other";
  capturedAt: string;
  status: EvidenceStatus;
  effectiveFrom?: DateOnly | null;
  effectiveTo?: DateOnly | null;
}

export interface Money {
  minor: number;
  currency: CurrencyCode;
}

export type UnitDecisionState = "undecided" | "keep" | "return" | "exchange";

export interface UnitDecision {
  unitId: string;
  itemId: string;
  ownerId: string;
  state: UnitDecisionState;
  version: number;
  decidedAt: string | null;
  reason: string | null;
  sourceEvidenceId: string | null;
}

export type DeadlineKind = "request_by" | "ship_by" | "drop_off_by" | "receive_by" | "pickup_at" | "refund_follow_up";
export type DeadlineAuthority = "merchant_authorization" | "verified_exception" | "item_policy" | "seller_product_policy" | "owner_assertion" | "generic_guidance";
export type DeadlineState = "confirmed" | "estimated" | "unknown" | "stale" | "disputed";

export interface DeadlineFact {
  id: string;
  itemId: string;
  kind: DeadlineKind;
  date: DateOnly | null;
  authority: DeadlineAuthority;
  scopeMatchesItem: boolean;
  evidence: EvidenceRef;
  dateBasis: "purchase" | "delivery" | "authorization" | "merchant_commitment" | "other" | null;
  timezone: string | null;
  unknownReason?: string | null;
}

export interface ResolvedDeadline {
  itemId: string;
  kind: DeadlineKind;
  state: DeadlineState;
  date: DateOnly | null;
  dateBasis: DeadlineFact["dateBasis"];
  timezone: string | null;
  evidenceIds: string[];
  factIds: string[];
  reason: string | null;
}

export type ReturnEligibilityState = "eligible" | "ineligible" | "unknown" | "estimated" | "stale" | "disputed";

export interface ReturnEligibilityFact {
  itemId: string;
  state: ReturnEligibilityState;
  reason: string | null;
  exactItemScope: boolean;
  evidence: EvidenceRef;
}

export interface ReturnMethod {
  methodId: string;
  authorizationId: string;
  name: string;
  network: string | null;
  kind: "drop_off" | "pickup" | "store_counter" | "mail" | "other";
  feeMinor: number | null;
  feeCurrency: CurrencyCode;
  packageRequired: boolean | null;
  labelRequired: boolean | null;
  packagingInstructions: string[];
  availableFrom: DateOnly | null;
  availableTo: DateOnly | null;
  evidence: EvidenceRef;
  selectedByOwner: boolean;
  selectedEvidenceId: string | null;
}

export type AuthorizationState = "intent" | "requested_by_owner" | "awaiting_seller" | "authorized" | "denied" | "canceled" | "expired" | "superseded";

export interface ReturnAuthorization {
  id: string;
  merchantReturnId: string | null;
  state: AuthorizationState;
  version: number;
  itemUnitIds: string[];
  methods: ReturnMethod[];
  authorizedAt: string | null;
  requestBy: ResolvedDeadline | null;
  shipBy: ResolvedDeadline | null;
  receiveBy: ResolvedDeadline | null;
  evidenceIds: string[];
  artifacts: ReturnArtifactRef[];
  externalActionSubmitted: false;
}

export type PackageProgress = "unprepared" | "prepared" | "loaded" | "dropped_asserted" | "accepted_evidenced" | "in_transit" | "carrier_delivered" | "merchant_received" | "exception" | "lost" | "damaged" | "returned_to_sender" | "missed_pickup";

export interface ReturnPackage {
  id: string;
  authorizationId: string;
  itemUnitIds: string[];
  methodId: string;
  locationId: string | null;
  progress: PackageProgress;
  version: number;
  trackingNumber: string | null;
  trackingNumberHistory: Array<{ trackingNumber: string; active: boolean; evidenceId: string; recordedAt: string }>;
  trackingHistory: Array<{ status: PackageProgress; occurredAt: string; evidenceId: string; sourceId: string }>;
  receiptEvidenceIds: string[];
  active: boolean;
}

export interface ReturnArtifactRef {
  artifactId: string;
  authorizationId: string;
  packageId: string;
  kind: "merchant_qr" | "merchant_label_pdf" | "carrier_label_pdf";
  imported: boolean;
  synthetic: boolean;
  validUntil: string | null;
  revokedAt: string | null;
  evidenceId: string;
}

export type TenderKind = "cash_card" | "cash" | "store_credit" | "gift_balance" | "promotional_balance" | "other_non_cash" | "unknown";

export interface RefundExpectation {
  id: string;
  returnAllocationId: string;
  itemUnitIds: string[];
  originalPurchaseActivityRef?: string | null;
  tenderId: string | null;
  merchantReturnId?: string | null;
  tenderKind: TenderKind;
  expectedGrossMinor: number | null;
  confirmedDeductionMinor: number | null;
  currency: CurrencyCode;
  processingDeadline: ResolvedDeadline | null;
  evidenceIds: string[];
}

export type RefundObservationKind = "merchant_issued" | "pending_financial" | "financial_posted" | "reversed" | "disputed";

export interface RefundObservation {
  id: string;
  sourceId: string | null;
  sourceAccountId: string | null;
  sourceTransactionId: string | null;
  merchantOrderId: string | null;
  merchantReturnId: string | null;
  tenderId: string | null;
  kind: RefundObservationKind;
  amountMinor: number | null;
  currency: CurrencyCode;
  occurredAt: string | null;
  occurredOn?: DateOnly | null;
  occurredTimezone?: string | null;
  reversalOfObservationId: string | null;
  evidenceId: string | null;
}

export interface RefundAllocation {
  id: string;
  observationId: string;
  expectationId: string;
  amountMinor: number;
  currency: CurrencyCode;
  evidenceId: string;
  confirmedByOwner: boolean;
  matchBasis: "exact_source_reference" | "merchant_return_id" | "owner_confirmed";
}

export interface PurchaseEvent {
  eventId: string;
  type: string;
  householdId: string;
  subjectRef: string;
  occurredAt: string;
  recordedAt: string;
  sourceRef: string | null;
  correlationId: string | null;
  causationId: string | null;
  payload: Record<string, unknown>;
}
