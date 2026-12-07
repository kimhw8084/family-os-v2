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
