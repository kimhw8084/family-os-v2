import { createHash } from "node:crypto";
import { isDateOnly } from "./dates.ts";
import type { WalletBonusContract } from "./bonus-workflow.ts";

const OPAQUE_ACCOUNT_REF = /^[a-f0-9]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISSUER_OBSERVATION = /^familyos:\/\/issuer-observation\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;

export type IssuerTransactionObservation = {
  observationRef: string;
  issuerAccountRef: string | null;
  accountType: string | null;
  amountMinor: number | null;
  minorUnitExponent: number | null;
  currency: string | null;
  transactionDate: string | null;
  pending: boolean | null;
  state: string;
  sourceAuthorized: boolean;
  sourceLabel: string | null;
  merchantName?: string | null;
  name?: string | null;
  observedAt: string;
};

export type IssuerBonusCandidate = {
  observationRef: string;
  sourceEvidenceRef: string;
  amountMinor: number;
  currency: "USD";
  date: string;
  posting: "pending" | "posted";
  sourceLabel: string;
  merchant: string;
  observedAt: string;
  eligibility: "unknown";
  basis: "exact_linked_card_and_confirmed_offer_window";
};

export type IssuerBonusRefundCandidate = Omit<IssuerBonusCandidate, "posting" | "basis"> & {
  posting: "posted";
  originalActivityRef: string;
  basis: "explicit_refund_marker_exact_unique_purchase";
};

export function issuerBonusActivityRecordRef(contractRef: string, observationRef: string): string {
  if (!UUID.test(contractRef) || !UUID.test(observationRef)) throw new TypeError("Invalid bonus issuer activity identity");
  const digest = createHash("sha256").update(`familyos:bonus-issuer-observation:v1:${contractRef}:${observationRef}`).digest().subarray(0, 16);
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = digest.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function merchantIdentity(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = value.normalize("NFKC").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return clean ? clean.toLocaleUpperCase("en-US") : null;
}

function explicitRefundMarker(value: unknown): boolean {
  return typeof value === "string" && /\b(?:refund(?:ed)?|return(?:ed)?|credit\s+back)\b/i.test(value);
}

/**
 * Match only account identity and the exact owner-confirmed offer period.
 * This is a review candidate, never a claim that issuer bonus eligibility is known.
 */
export function issuerBonusActivityCandidates(input: {
  contract: WalletBonusContract;
  card: { recordRef: string; status: string; data: Record<string, unknown> } | null;
  observations: IssuerTransactionObservation[];
  seenEvidenceRefs?: Set<string>;
}): IssuerBonusCandidate[] {
  const { contract, card, observations, seenEvidenceRefs = new Set<string>() } = input;
  const accountRef = card?.data.issuerAccountRef;
  if (!card || card.status !== "active" || card.recordRef !== contract.accountRef ||
      typeof accountRef !== "string" || !OPAQUE_ACCOUNT_REF.test(accountRef) ||
      contract.status !== "confirmed" || !contract.ownerConfirmedTerms || !contract.provenance ||
      !contract.startsOn || !contract.endsOn || !isDateOnly(contract.startsOn) || !isDateOnly(contract.endsOn) ||
      contract.startsOn > contract.endsOn || contract.currency !== "USD") return [];

  const seenObservationRefs = new Set<string>();
  const result: IssuerBonusCandidate[] = [];
  for (const observation of observations) {
    if (!UUID.test(observation.observationRef) || seenObservationRefs.has(observation.observationRef) ||
        observation.sourceAuthorized !== true || observation.state !== "active" || observation.accountType !== "credit" ||
        observation.issuerAccountRef !== accountRef || !Number.isSafeInteger(observation.amountMinor) ||
        (observation.amountMinor ?? 0) <= 0 || observation.currency !== "USD" || observation.minorUnitExponent !== 2 ||
        typeof observation.pending !== "boolean" || !observation.transactionDate || !isDateOnly(observation.transactionDate) ||
        observation.transactionDate < contract.startsOn || observation.transactionDate > contract.endsOn ||
        typeof observation.observedAt !== "string" || !Number.isFinite(Date.parse(observation.observedAt))) continue;

    const sourceEvidenceRef = `familyos://issuer-observation/${observation.observationRef}`;
    if (seenEvidenceRefs.has(sourceEvidenceRef)) continue;
    seenObservationRefs.add(observation.observationRef);
    const merchant = (observation.merchantName || observation.name || "Issuer transaction").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 160) || "Issuer transaction";
    const source = (observation.sourceLabel || "Authorized issuer source").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Authorized issuer source";
    result.push({
      observationRef: observation.observationRef,
      sourceEvidenceRef,
      amountMinor: observation.amountMinor!,
      currency: "USD",
      date: observation.transactionDate,
      posting: observation.pending ? "pending" : "posted",
      sourceLabel: `Plaid observation · ${source}`.slice(0, 120),
      merchant,
      observedAt: observation.observedAt,
      eligibility: "unknown",
      basis: "exact_linked_card_and_confirmed_offer_window",
    });
  }
  return result.sort((a, b) => b.date.localeCompare(a.date) || a.observationRef.localeCompare(b.observationRef));
}

/**
 * Link only an explicitly labeled posted refund to one exact full-amount purchase
 * from the same authorized card, offer, and normalized merchant. Partial refunds,
 * repeated identical purchases, generic credits, and out-of-window events stay
 * outside the bonus ledger for owner-assisted review.
 */
export function issuerBonusRefundCandidates(input: {
  contract: WalletBonusContract;
  card: { recordRef: string; status: string; data: Record<string, unknown> } | null;
  observations: IssuerTransactionObservation[];
  purchases: IssuerBonusCandidate[];
  seenEvidenceRefs?: Set<string>;
  alreadyRefundedActivityRefs?: Set<string>;
}): IssuerBonusRefundCandidate[] {
  const { contract, card, observations, purchases, seenEvidenceRefs = new Set<string>(), alreadyRefundedActivityRefs = new Set<string>() } = input;
  const accountRef = card?.data.issuerAccountRef;
  if (!card || card.status !== "active" || card.recordRef !== contract.accountRef ||
      typeof accountRef !== "string" || !OPAQUE_ACCOUNT_REF.test(accountRef) ||
      contract.status !== "confirmed" || !contract.ownerConfirmedTerms || !contract.provenance ||
      !contract.startsOn || !contract.endsOn || !isDateOnly(contract.startsOn) || !isDateOnly(contract.endsOn) ||
      contract.startsOn > contract.endsOn || contract.currency !== "USD") return [];

  const seenObservationRefs = new Set<string>();
  const result: IssuerBonusRefundCandidate[] = [];
  for (const observation of observations) {
    if (!UUID.test(observation.observationRef) || seenObservationRefs.has(observation.observationRef) ||
        observation.sourceAuthorized !== true || observation.state !== "active" || observation.accountType !== "credit" ||
        observation.issuerAccountRef !== accountRef || !Number.isSafeInteger(observation.amountMinor) ||
        (observation.amountMinor ?? 0) >= 0 || observation.currency !== "USD" || observation.minorUnitExponent !== 2 ||
        observation.pending !== false || !observation.transactionDate || !isDateOnly(observation.transactionDate) ||
        typeof observation.observedAt !== "string" || !Number.isFinite(Date.parse(observation.observedAt)) ||
        !explicitRefundMarker(observation.name)) continue;

    const amountMinor = Math.abs(observation.amountMinor!);
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) continue;
    const refundMerchant = merchantIdentity(observation.merchantName || observation.name);
    if (!refundMerchant) continue;
    const matches = purchases.filter((purchase) => purchase.posting === "posted" &&
      purchase.currency === "USD" && purchase.amountMinor === amountMinor && purchase.date <= observation.transactionDate! &&
      purchase.observationRef !== observation.observationRef && merchantIdentity(purchase.merchant) === refundMerchant);
    if (matches.length !== 1) continue;

    const sourceEvidenceRef = `familyos://issuer-observation/${observation.observationRef}`;
    if (seenEvidenceRefs.has(sourceEvidenceRef)) continue;
    const originalActivityRef = issuerBonusActivityRecordRef(contract.recordRef, matches[0].observationRef);
    if (alreadyRefundedActivityRefs.has(originalActivityRef)) continue;
    seenObservationRefs.add(observation.observationRef);
    const merchant = (observation.merchantName || matches[0].merchant).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
    const source = (observation.sourceLabel || "Authorized issuer source").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
    result.push({
      observationRef: observation.observationRef,
      sourceEvidenceRef,
      amountMinor: -amountMinor,
      currency: "USD",
      date: observation.transactionDate,
      posting: "posted",
      sourceLabel: `Plaid observation · ${source}`.slice(0, 120),
      merchant,
      observedAt: observation.observedAt,
      eligibility: "unknown",
      originalActivityRef,
      basis: "explicit_refund_marker_exact_unique_purchase",
    });
  }
  // Two full refund observations competing for one purchase are a conflict.
  // Never choose one by arrival order or silently subtract the purchase twice.
  const refundCounts = new Map<string, number>();
  for (const item of result) refundCounts.set(item.originalActivityRef, (refundCounts.get(item.originalActivityRef) ?? 0) + 1);
  return result.filter((item) => refundCounts.get(item.originalActivityRef) === 1)
    .sort((a, b) => b.date.localeCompare(a.date) || a.observationRef.localeCompare(b.observationRef));
}

export function issuerBonusObservationId(reference: unknown): string | null {
  return typeof reference === "string" ? ISSUER_OBSERVATION.exec(reference)?.[1] ?? null : null;
}

export function issuerBonusActivityMatches(input: {
  contract: WalletBonusContract;
  card: { recordRef: string; status: string; data: Record<string, unknown> } | null;
  observation: IssuerTransactionObservation;
  activity: {
    kind: string; amountMinor: number; currency: string; date: string | null; posting: string; eligibility: string;
    ownerConfirmedEligibility: boolean; sourceEvidenceRef: string | null; sourceLabel: string | null;
  };
}): boolean {
  const candidate = issuerBonusActivityCandidates({
    contract: input.contract, card: input.card, observations: [input.observation],
  })[0];
  return Boolean(candidate && input.activity.kind === "purchase" &&
    input.activity.amountMinor === candidate.amountMinor && input.activity.currency === candidate.currency &&
    input.activity.date === candidate.date && input.activity.posting === candidate.posting &&
    input.activity.sourceEvidenceRef === candidate.sourceEvidenceRef && input.activity.sourceLabel === candidate.sourceLabel &&
    input.activity.eligibility !== "unknown" && input.activity.ownerConfirmedEligibility === true);
}

export function issuerBonusRefundMatches(input: {
  contract: WalletBonusContract;
  card: { recordRef: string; status: string; data: Record<string, unknown> } | null;
  observations: IssuerTransactionObservation[];
  purchases: IssuerBonusCandidate[];
  alreadyRefundedActivityRefs?: Set<string>;
  recordRef: string;
  refund: {
    kind: string; amountMinor: number; currency: string; date: string | null; posting: string;
    ownerConfirmedEligibility: boolean; originalPurchaseIdentity: string | null;
    sourceEvidenceRef: string | null; sourceLabel: string | null;
  };
}): boolean {
  const candidate = issuerBonusRefundCandidates({
    contract: input.contract, card: input.card, observations: input.observations, purchases: input.purchases,
    alreadyRefundedActivityRefs: input.alreadyRefundedActivityRefs,
  }).find((item) => item.observationRef === issuerBonusObservationId(input.refund.sourceEvidenceRef));
  return Boolean(candidate && input.refund.kind === "refund" && input.refund.amountMinor === candidate.amountMinor &&
    input.refund.currency === candidate.currency && input.refund.date === candidate.date &&
    input.refund.posting === candidate.posting && input.refund.sourceEvidenceRef === candidate.sourceEvidenceRef &&
    input.refund.originalPurchaseIdentity === candidate.originalActivityRef &&
    input.recordRef === issuerBonusActivityRecordRef(input.contract.recordRef, candidate.observationRef));
}
