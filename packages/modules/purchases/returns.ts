import type { EvidenceRef, ReturnArtifactRef, ReturnAuthorization, ReturnMethod, ReturnPackage, UnitDecision } from "./types.ts";
import { VersionConflictError } from "./decisions.ts";

export interface ReturnIntentInput {
  id: string;
  ownerId: string;
  unitIds: string[];
  decisions: UnitDecision[];
  expectedVersions: Record<string, number>;
  reason: string | null;
  desiredOutcome: "refund" | "exchange";
  createdAt: string;
  confirmAmbiguous: boolean;
}

export interface ReturnIntent {
  id: string;
  ownerId: string;
  unitIds: string[];
  reason: string | null;
  desiredOutcome: "refund" | "exchange";
  createdAt: string;
  state: "intent";
  externalActionSubmitted: false;
  version: 1;
}

export function createReturnIntent(input: ReturnIntentInput, activeReturnUnitIds: ReadonlySet<string>): { intent: ReturnIntent; decisions: UnitDecision[] } {
  if (!input.unitIds.length || new Set(input.unitIds).size !== input.unitIds.length) throw new Error("A return intent requires distinct item units");
  if (input.unitIds.some((id) => activeReturnUnitIds.has(id))) throw new Error("An item unit already has an active return allocation");
  if (input.desiredOutcome === "exchange" && input.reason == null) throw new Error("An exchange intent needs an owner-selected reason");
  const decisionsById = new Map(input.decisions.map((decision) => [decision.unitId, decision]));
  if (input.unitIds.some((id) => !decisionsById.has(id))) throw new Error("A return intent references an unknown item unit");
  const updated = input.unitIds.map((unitId) => {
    const current = decisionsById.get(unitId)!;
    const expectedVersion = input.expectedVersions[unitId];
    if (expectedVersion == null || expectedVersion !== current.version) throw new VersionConflictError(current.version);
    if (current.ownerId !== input.ownerId) throw new Error("Only the item owner may create a private return intent");
    return current.state === "return" || current.state === "exchange" ? current : {
      ...current,
      state: input.desiredOutcome === "exchange" ? "exchange" as const : "return" as const,
      version: current.version + 1,
      ownerId: input.ownerId,
      decidedAt: input.createdAt,
      reason: input.reason,
      sourceEvidenceId: null,
    };
  });
  const intent: ReturnIntent = {
    id: input.id,
    ownerId: input.ownerId,
    unitIds: [...input.unitIds],
    reason: input.reason,
    desiredOutcome: input.desiredOutcome,
    createdAt: input.createdAt,
    state: "intent",
    externalActionSubmitted: false,
    version: 1,
  };
  return { intent, decisions: updated };
}

export function recordOwnerSubmittedReturnRequest(
  authorization: ReturnAuthorization,
  expectedVersion: number,
  ownerId: string,
  submittedAt: string,
): ReturnAuthorization {
  if (authorization.version !== expectedVersion) throw new VersionConflictError(authorization.version);
  if (authorization.state !== "intent") throw new Error("Only an intent can be marked as submitted by its owner");
  if (!ownerId || !submittedAt) throw new Error("Owner and action time are required");
  return { ...authorization, state: "requested_by_owner", version: authorization.version + 1, externalActionSubmitted: false };
}

export interface AuthorizationEvidence {
  merchantReturnId: string;
  authorizedAt: string;
  evidence: EvidenceRef;
  methods: ReturnMethod[];
}

export function recordMerchantAuthorization(
  current: ReturnAuthorization,
  expectedVersion: number,
  authorization: AuthorizationEvidence,
): ReturnAuthorization {
  if (current.version !== expectedVersion) throw new VersionConflictError(current.version);
  if (!(["requested_by_owner", "awaiting_seller", "intent"] as string[]).includes(current.state)) throw new Error("Authorization cannot be attached in the current state");
  if (!authorization.merchantReturnId.trim() || !authorization.authorizedAt) throw new Error("Merchant authorization ID and time are required");
  if (authorization.evidence.status !== "verified") throw new Error("Merchant authorization needs verified imported evidence");
  if (!authorization.methods.length) throw new Error("Merchant authorization must include at least one presented return method");
  if (authorization.methods.some((method) => method.authorizationId !== current.id || method.evidence.status !== "verified")) {
    throw new Error("Every return method must be evidenced under this merchant authorization");
  }
  return {
    ...current,
    merchantReturnId: authorization.merchantReturnId,
    state: "authorized",
    version: current.version + 1,
    authorizedAt: authorization.authorizedAt,
    methods: authorization.methods.map((method) => ({ ...method })),
    evidenceIds: [...new Set([...current.evidenceIds, authorization.evidence.evidenceId, ...authorization.methods.map((method) => method.evidence.evidenceId)])],
    artifacts: current.artifacts || [],
    externalActionSubmitted: false,
  };
}

export function updateAuthorizationState(
  current: ReturnAuthorization,
  expectedVersion: number,
  state: "awaiting_seller" | "denied" | "canceled" | "expired" | "superseded",
  evidence: EvidenceRef,
): ReturnAuthorization {
  if (current.version !== expectedVersion) throw new VersionConflictError(current.version);
  if (["canceled", "expired", "superseded"].includes(current.state)) throw new Error("A terminal return authorization cannot change state");
  if (evidence.status !== "verified") throw new Error("Merchant state changes require verified source evidence");
  return { ...current, state, version: current.version + 1, evidenceIds: [...new Set([...current.evidenceIds, evidence.evidenceId])] };
}

export interface CreatePackageInput {
  id: string;
  authorization: ReturnAuthorization;
  itemUnitIds: string[];
  methodId: string;
  version?: number;
}

export function createReturnPackage(input: CreatePackageInput, activePackages: ReturnPackage[]): ReturnPackage {
  if (input.authorization.state !== "authorized") throw new Error("A package requires an active merchant authorization");
  const method = input.authorization.methods.find((item) => item.methodId === input.methodId);
  if (!method || method.evidence.status !== "verified") throw new Error("Package method is not evidenced by the authorization");
  if (!method.selectedByOwner || !method.selectedEvidenceId) throw new Error("The owner must select and confirm the merchant-presented method before a trip can be ready");
  if (!input.itemUnitIds.length || new Set(input.itemUnitIds).size !== input.itemUnitIds.length) throw new Error("A package must contain distinct item units");
  if (input.itemUnitIds.some((unitId) => !input.authorization.itemUnitIds.includes(unitId))) throw new Error("Package item unit is outside the authorization allocation");
  const activeUnits = new Set(activePackages.filter((pkg) => pkg.active).flatMap((pkg) => pkg.itemUnitIds));
  if (input.itemUnitIds.some((unitId) => activeUnits.has(unitId))) throw new Error("An item unit cannot be allocated to two active return packages");
  return {
    id: input.id,
    authorizationId: input.authorization.id,
    itemUnitIds: [...input.itemUnitIds],
    methodId: input.methodId,
    locationId: null,
    progress: "unprepared",
    version: input.version ?? 1,
    trackingNumber: null,
    trackingNumberHistory: [],
    trackingHistory: [],
    receiptEvidenceIds: [],
    active: true,
  };
}

const NEXT_PROGRESS: Record<string, string[]> = {
  unprepared: ["prepared", "exception", "missed_pickup"],
  prepared: ["loaded", "exception", "missed_pickup"],
  loaded: ["dropped_asserted", "exception", "missed_pickup"],
  dropped_asserted: ["accepted_evidenced", "in_transit", "exception", "lost", "damaged", "returned_to_sender"],
  accepted_evidenced: ["in_transit", "carrier_delivered", "merchant_received", "exception", "lost", "damaged", "returned_to_sender"],
  in_transit: ["carrier_delivered", "merchant_received", "exception", "lost", "damaged", "returned_to_sender"],
  carrier_delivered: ["merchant_received", "exception", "lost", "damaged", "returned_to_sender"],
  merchant_received: ["exception"],
  exception: ["prepared", "loaded", "dropped_asserted", "accepted_evidenced", "in_transit", "carrier_delivered", "merchant_received", "lost", "damaged", "returned_to_sender", "missed_pickup"],
  lost: ["exception", "in_transit", "carrier_delivered", "merchant_received"],
  damaged: ["exception", "in_transit", "carrier_delivered", "merchant_received"],
  returned_to_sender: ["exception", "prepared", "loaded"],
  missed_pickup: ["prepared", "loaded", "exception"],
};

const SOURCE_VERIFIED_PROGRESS = new Set(["accepted_evidenced", "in_transit", "carrier_delivered", "merchant_received"]);

export function recordPackageProgress(
  current: ReturnPackage,
  next: ReturnPackage["progress"],
  occurredAt: string,
  evidence: EvidenceRef,
): ReturnPackage {
  if (!current.active) throw new Error("An inactive package cannot advance");
  if (current.trackingHistory.some((item) => item.evidenceId === evidence.evidenceId && item.status === next)) return current;
  if (!(NEXT_PROGRESS[current.progress] || []).includes(next)) throw new Error(`Invalid return package transition: ${current.progress} -> ${next}`);
  if (SOURCE_VERIFIED_PROGRESS.has(next) && evidence.status !== "verified") throw new Error(`${next} requires carrier or merchant evidence; owner assertion is not verification`);
  if (next === "accepted_evidenced" && !["carrier", "merchant"].includes(evidence.sourceKind || "")) throw new Error("Acceptance evidence must come from the carrier or merchant");
  if (["in_transit", "carrier_delivered"].includes(next) && evidence.sourceKind !== "carrier") throw new Error(`${next} requires a carrier source`);
  if (next === "merchant_received" && evidence.sourceKind !== "merchant") throw new Error("Merchant receipt requires merchant source evidence");
  if (["prepared", "loaded", "dropped_asserted", "missed_pickup"].includes(next) && !["verified", "owner_asserted"].includes(evidence.status)) {
    throw new Error(`${next} requires an owner assertion or stronger evidence`);
  }
  return {
    ...current,
    progress: next,
    version: current.version + 1,
    trackingHistory: [...current.trackingHistory, { status: next, occurredAt, evidenceId: evidence.evidenceId, sourceId: evidence.sourceId }],
  };
}

export function addPackageReceipt(current: ReturnPackage, evidence: EvidenceRef, receiptTrackingNumber: string | null): ReturnPackage {
  if (current.receiptEvidenceIds.includes(evidence.evidenceId)) return current;
  if (receiptTrackingNumber && current.trackingNumber && receiptTrackingNumber !== current.trackingNumber) {
    throw new Error("Receipt tracking number does not match this return package");
  }
  if (evidence.status !== "verified" && evidence.status !== "owner_asserted") throw new Error("Receipt evidence must be verified or explicitly owner asserted");
  return { ...current, receiptEvidenceIds: [...current.receiptEvidenceIds, evidence.evidenceId], version: current.version + 1 };
}

export function replaceTrackingNumber(current: ReturnPackage, nextTrackingNumber: string, expectedVersion: number, evidence: EvidenceRef): ReturnPackage {
  if (current.version !== expectedVersion) throw new VersionConflictError(current.version);
  if (!nextTrackingNumber.trim()) throw new Error("Tracking number is required");
  if (evidence.status !== "verified" && evidence.status !== "owner_asserted") throw new Error("Tracking correction needs evidence or an explicit owner assertion");
  const history = current.trackingNumberHistory.map((item) => item.active ? { ...item, active: false } : item);
  return { ...current, trackingNumber: nextTrackingNumber, trackingNumberHistory: [...history, { trackingNumber: nextTrackingNumber, active: true, evidenceId: evidence.evidenceId, recordedAt: evidence.capturedAt }], version: current.version + 1 };
}

export function recordReturnArtifact(
  current: ReturnAuthorization,
  expectedVersion: number,
  artifact: ReturnArtifactRef,
  evidence: EvidenceRef,
  packageRecord: ReturnPackage,
): ReturnAuthorization {
  if (current.version !== expectedVersion) throw new VersionConflictError(current.version);
  if (current.state !== "authorized" || artifact.authorizationId !== current.id) throw new Error("Artifact must belong to a current merchant authorization");
  if (!artifact.imported || artifact.synthetic) throw new Error("Only an actual owner-imported artifact can be attached");
  if (!current.itemUnitIds.length || !artifact.packageId || packageRecord.id !== artifact.packageId || !packageRecord.active || packageRecord.authorizationId !== current.id) throw new Error("Artifact must be linked to an active authorized item package");
  if (evidence.status !== "verified" || evidence.evidenceId !== artifact.evidenceId) throw new Error("Artifact needs verified provenance evidence");
  if (!artifact.validUntil || !Number.isFinite(Date.parse(artifact.validUntil))) throw new Error("Artifact expiry must be known before scan-mode use");
  if (current.artifacts.some((item) => item.artifactId === artifact.artifactId)) return current;
  return { ...current, artifacts: [...current.artifacts, artifact], evidenceIds: [...new Set([...current.evidenceIds, evidence.evidenceId])], version: current.version + 1 };
}

export function artifactAccessState(artifact: ReturnArtifactRef, authorization: ReturnAuthorization, packageRecord: ReturnPackage, now: string): { allowed: boolean; reason: string | null; artifactId: string | null } {
  if (artifact.synthetic || !artifact.imported) return { allowed: false, reason: "Only an actual owner-imported merchant artifact can be displayed", artifactId: null };
  if (artifact.revokedAt) return { allowed: false, reason: "Artifact was revoked", artifactId: null };
  if (authorization.state !== "authorized" || authorization.id !== artifact.authorizationId) return { allowed: false, reason: "Return authorization is not current", artifactId: null };
  if (!packageRecord.active || packageRecord.id !== artifact.packageId || packageRecord.authorizationId !== authorization.id) return { allowed: false, reason: "Artifact package is not active under this authorization", artifactId: null };
  const attached = authorization.artifacts.find((item) => item.artifactId === artifact.artifactId);
  if (!attached) return { allowed: false, reason: "Artifact is not attached to the current authorization", artifactId: null };
  if (attached.authorizationId !== artifact.authorizationId || attached.packageId !== artifact.packageId || attached.kind !== artifact.kind || attached.evidenceId !== artifact.evidenceId || attached.validUntil !== artifact.validUntil || attached.revokedAt !== artifact.revokedAt || attached.synthetic !== artifact.synthetic || attached.imported !== artifact.imported) return { allowed: false, reason: "Artifact reference differs from the saved authorization evidence", artifactId: null };
  if (!authorization.itemUnitIds.length || !authorization.evidenceIds.includes(artifact.evidenceId)) return { allowed: false, reason: "Artifact is not linked to current authorization evidence", artifactId: null };
  if (!artifact.validUntil || !isRfc3339Instant(artifact.validUntil) || !isRfc3339Instant(now)) return { allowed: false, reason: "Artifact expiry or current time is unknown", artifactId: null };
  if (Date.parse(artifact.validUntil) <= Date.parse(now)) return { allowed: false, reason: "Artifact has expired", artifactId: null };
  if (["merchant_qr", "merchant_label_pdf", "carrier_label_pdf"].includes(artifact.kind) === false) return { allowed: false, reason: "Unsupported artifact type", artifactId: null };
  return { allowed: true, reason: null, artifactId: artifact.artifactId };
}

function isRfc3339Instant(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
}

export interface CompletionObligations {
  packages: ReturnPackage[];
  refundsResolved: boolean;
  replacementResolved: boolean;
  ownerAcceptedDiscrepancyReason: string | null;
}

export function returnCompletion(obligations: CompletionObligations): { complete: boolean; blockers: string[] } {
  const blockers: string[] = [];
  const active = obligations.packages.filter((pkg) => pkg.active);
  if (active.some((pkg) => pkg.progress !== "merchant_received") && !obligations.ownerAcceptedDiscrepancyReason?.trim()) blockers.push("physical_return_unresolved");
  if (!obligations.refundsResolved && !obligations.ownerAcceptedDiscrepancyReason?.trim()) blockers.push("refund_unresolved");
  if (!obligations.replacementResolved) blockers.push("replacement_unresolved");
  return { complete: blockers.length === 0, blockers };
}

export function assertArtifactOwnerVisibility(artifact: ReturnArtifactRef, requestingOwnerId: string, artifactOwnerId: string, explicitGrant: boolean): void {
  if (requestingOwnerId !== artifactOwnerId && !explicitGrant) throw new Error("Return artifact access denied");
}
