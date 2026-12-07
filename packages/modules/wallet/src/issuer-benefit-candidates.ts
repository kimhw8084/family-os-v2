import { createHash } from "node:crypto";
import { benefitPeriod, compareDates, isDateOnly } from "./dates.ts";
import type { WalletBenefitRecord, WalletBenefitUseRecord } from "./benefit-workflow.ts";

const ACCOUNT_REF = /^[a-f0-9]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const OBSERVATION_REF = /^familyos:\/\/issuer-observation\/([0-9a-f-]{36})$/i;

export type IssuerBenefitObservation = {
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

export type IssuerCreditPattern = {
  issuerAccountRef: string;
  descriptor: string;
  sourceEvidenceRef: string;
  sourceAsOf: string;
  latestAmountMinor: number;
  currency: "USD";
  observedCount: number;
  distinctMonthCount: number;
  firstDate: string;
  lastDate: string;
  sourceLabel: string;
  basis: "same_exact_credit_description_across_months";
};

export type IssuerBenefitCreditCandidate = {
  benefitRef: string;
  benefitLabel: string;
  accountRef: string;
  observationRef: string;
  sourceEvidenceRef: string;
  amountMinor: number;
  currency: "USD";
  date: string;
  posting: "pending" | "posted";
  descriptor: string;
  sourceLabel: string;
  observedAt: string;
  eligibility: "unknown";
  basis: "confirmed_benefit_exact_credit_descriptor_and_linked_card";
};

export type IssuerPurchasePattern = {
  issuerAccountRef: string;
  descriptor: string;
  sourceEvidenceRef: string;
  sourceAsOf: string;
  latestAmountMinor: number;
  currency: "USD";
  observedCount: number;
  distinctMonthCount: number;
  firstDate: string;
  lastDate: string;
  sourceLabel: string;
  basis: "same_exact_purchase_description_across_months";
};

export type IssuerBenefitPurchaseCandidate = {
  benefitRef: string;
  benefitLabel: string;
  accountRef: string;
  observationRef: string;
  sourceEvidenceRef: string;
  amountMinor: number;
  currency: "USD";
  date: string;
  posting: "pending" | "posted";
  descriptor: string;
  sourceLabel: string;
  observedAt: string;
  eligibility: "unknown";
  basis: "confirmed_benefit_exact_purchase_descriptor_and_linked_card";
};

type WalletCard = { recordRef: string; status: string; data: Record<string, unknown> };

function cleanDescriptor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = value.normalize("NFKC").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return clean && clean.length <= 160 ? clean : null;
}

function descriptorKey(value: unknown): string | null {
  const clean = cleanDescriptor(value);
  return clean ? clean.toLocaleUpperCase("en-US") : null;
}

function observationDescriptor(observation: IssuerBenefitObservation): string | null {
  return cleanDescriptor(observation.name) ?? cleanDescriptor(observation.merchantName);
}

function validObservation(observation: IssuerBenefitObservation): boolean {
  return UUID.test(observation.observationRef) && ACCOUNT_REF.test(observation.issuerAccountRef ?? "") &&
    observation.accountType === "credit" && observation.sourceAuthorized === true && observation.state === "active" &&
    Number.isSafeInteger(observation.amountMinor) && observation.minorUnitExponent === 2 &&
    observation.currency === "USD" && typeof observation.transactionDate === "string" && isDateOnly(observation.transactionDate) && typeof observation.pending === "boolean" &&
    typeof observation.observedAt === "string" && Number.isFinite(Date.parse(observation.observedAt)) && Boolean(observationDescriptor(observation));
}

/**
 * Find repeated posted statement credits by exact, observed description and account.
 * This names a possible recurring pattern only; it does not infer cadence or benefit use.
 */
export function recurringIssuerCreditPatterns(observations: IssuerBenefitObservation[]): IssuerCreditPattern[] {
  const groups = new Map<string, IssuerBenefitObservation[]>();
  const seen = new Set<string>();
  for (const observation of observations) {
    if (!validObservation(observation) || observation.amountMinor! >= 0 || observation.pending !== false || seen.has(observation.observationRef)) continue;
    seen.add(observation.observationRef);
    const descriptor = observationDescriptor(observation)!;
    const key = `${observation.issuerAccountRef}\u0000${descriptorKey(descriptor)}`;
    const group = groups.get(key) ?? [];
    group.push(observation);
    groups.set(key, group);
  }
  const patterns: IssuerCreditPattern[] = [];
  for (const group of groups.values()) {
    const months = new Set(group.map((item) => item.transactionDate!.slice(0, 7)));
    if (group.length < 2 || months.size < 2) continue;
    const ordered = [...group].sort((left, right) => left.transactionDate!.localeCompare(right.transactionDate!) || left.observationRef.localeCompare(right.observationRef));
    const latest = ordered.at(-1)!;
    const descriptor = observationDescriptor(latest)!;
    patterns.push({
      issuerAccountRef: latest.issuerAccountRef!,
      descriptor,
      sourceEvidenceRef: `familyos://issuer-observation/${latest.observationRef}`,
      sourceAsOf: latest.transactionDate!,
      latestAmountMinor: Math.abs(latest.amountMinor!),
      currency: "USD",
      observedCount: group.length,
      distinctMonthCount: months.size,
      firstDate: ordered[0].transactionDate!,
      lastDate: latest.transactionDate!,
      sourceLabel: (latest.sourceLabel || "Authorized issuer source").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120),
      basis: "same_exact_credit_description_across_months",
    });
  }
  return patterns.sort((left, right) => right.lastDate.localeCompare(left.lastDate) || left.descriptor.localeCompare(right.descriptor));
}

/**
 * Surface repeated exact purchase descriptors as owner-reviewable patterns. Repetition is not
 * evidence that purchases qualify for a benefit; the owner must link a pattern to exact terms.
 */
export function recurringIssuerPurchasePatterns(observations: IssuerBenefitObservation[]): IssuerPurchasePattern[] {
  const groups = new Map<string, IssuerBenefitObservation[]>();
  const seen = new Set<string>();
  for (const observation of observations) {
    if (!validObservation(observation) || observation.amountMinor! <= 0 || observation.pending !== false || seen.has(observation.observationRef)) continue;
    seen.add(observation.observationRef);
    const descriptor = observationDescriptor(observation)!;
    const key = `${observation.issuerAccountRef}\u0000${descriptorKey(descriptor)}`;
    const group = groups.get(key) ?? [];
    group.push(observation);
    groups.set(key, group);
  }
  const patterns: IssuerPurchasePattern[] = [];
  for (const group of groups.values()) {
    const months = new Set(group.map((item) => item.transactionDate!.slice(0, 7)));
    if (group.length < 2 || months.size < 2) continue;
    const ordered = [...group].sort((left, right) => left.transactionDate!.localeCompare(right.transactionDate!) || left.observationRef.localeCompare(right.observationRef));
    const latest = ordered.at(-1)!;
    patterns.push({
      issuerAccountRef: latest.issuerAccountRef!,
      descriptor: observationDescriptor(latest)!,
      sourceEvidenceRef: `familyos://issuer-observation/${latest.observationRef}`,
      sourceAsOf: latest.transactionDate!,
      latestAmountMinor: latest.amountMinor!,
      currency: "USD",
      observedCount: group.length,
      distinctMonthCount: months.size,
      firstDate: ordered[0].transactionDate!,
      lastDate: latest.transactionDate!,
      sourceLabel: (latest.sourceLabel || "Authorized issuer source").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120),
      basis: "same_exact_purchase_description_across_months",
    });
  }
  return patterns.sort((left, right) => right.lastDate.localeCompare(left.lastDate) || left.descriptor.localeCompare(right.descriptor));
}

function isRuleEligibleForMatch(rule: WalletBenefitRecord, date: string): boolean {
  if (rule.status !== "confirmed" || !rule.ownerConfirmedTerms || !rule.provenance || rule.capMinor === null ||
      rule.scope !== "account" || !rule.cadence || !rule.timezone || !rule.issuerCreditMatch?.ownerConfirmed ||
      rule.issuerCreditMatch.version !== 1 || rule.issuerCreditMatch.observedCount < 2 || rule.issuerCreditMatch.distinctMonthCount < 2) return false;
  if (rule.effectiveFrom && compareDates(date, rule.effectiveFrom) < 0) return false;
  if (rule.effectiveTo && compareDates(date, rule.effectiveTo) > 0) return false;
  if (rule.enrollmentRequired && (rule.enrollment.status !== "confirmed" || rule.enrollment.value !== true)) return false;
  return benefitPeriod({ asOf: date, cadence: rule.cadence, timezone: rule.timezone, anchor: rule.anniversaryAnchor }).status === "known";
}

export function issuerBenefitCreditCandidates(input: {
  rule: WalletBenefitRecord;
  card: WalletCard | null;
  observations: IssuerBenefitObservation[];
  seenEvidenceRefs?: Set<string>;
}): IssuerBenefitCreditCandidate[] {
  const { rule, card, observations, seenEvidenceRefs = new Set<string>() } = input;
  const match = rule.issuerCreditMatch;
  const accountRef = typeof card?.data.issuerAccountRef === "string" ? card.data.issuerAccountRef : null;
  if (!card || card.status !== "active" || card.recordRef !== rule.accountId || !ACCOUNT_REF.test(accountRef ?? "") ||
      !match || !match.ownerConfirmed || !match.sourceEvidenceRef || !isDateOnly(match.sourceAsOf)) return [];
  const alias = descriptorKey(match.descriptor);
  if (!alias) return [];
  const seenRefs = new Set<string>();
  const result: IssuerBenefitCreditCandidate[] = [];
  for (const observation of observations) {
    if (!validObservation(observation) || observation.amountMinor! >= 0 || observation.issuerAccountRef !== accountRef || seenRefs.has(observation.observationRef) ||
        observation.issuerAccountRef !== matchAccountRef(card) || !isRuleEligibleForMatch(rule, observation.transactionDate!) ||
        descriptorKey(observationDescriptor(observation)) !== alias) continue;
    const sourceEvidenceRef = `familyos://issuer-observation/${observation.observationRef}`;
    if (seenEvidenceRefs.has(sourceEvidenceRef)) continue;
    seenRefs.add(observation.observationRef);
    result.push({
      benefitRef: rule.id,
      benefitLabel: rule.label,
      accountRef: rule.accountId,
      observationRef: observation.observationRef,
      sourceEvidenceRef,
      amountMinor: Math.abs(observation.amountMinor!),
      currency: "USD",
      date: observation.transactionDate!,
      posting: observation.pending ? "pending" : "posted",
      descriptor: observationDescriptor(observation)!,
      sourceLabel: `Issuer observation · ${(observation.sourceLabel || "authorized source").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()}`.slice(0, 120),
      observedAt: observation.observedAt,
      eligibility: "unknown",
      basis: "confirmed_benefit_exact_credit_descriptor_and_linked_card",
    });
  }
  return result.sort((left, right) => right.date.localeCompare(left.date) || left.observationRef.localeCompare(right.observationRef));
}

function purchaseRuleCurrent(rule: WalletBenefitRecord, date: string): boolean {
  if (rule.status !== "confirmed" || !rule.ownerConfirmedTerms || !rule.provenance || rule.scope !== "account" ||
      !rule.issuerPurchaseMatch?.ownerConfirmed || rule.issuerPurchaseMatch.version !== 1) return false;
  if (rule.effectiveFrom && compareDates(date, rule.effectiveFrom) < 0) return false;
  if (rule.effectiveTo && compareDates(date, rule.effectiveTo) > 0) return false;
  if (rule.enrollmentRequirement === "required" && (rule.enrollment.status !== "confirmed" || rule.enrollment.value !== true)) return false;
  return true;
}

export function issuerBenefitPurchaseCandidates(input: {
  rule: WalletBenefitRecord;
  card: WalletCard | null;
  observations: IssuerBenefitObservation[];
  seenEvidenceRefs?: Set<string>;
}): IssuerBenefitPurchaseCandidate[] {
  const { rule, card, observations, seenEvidenceRefs = new Set<string>() } = input;
  const match = rule.issuerPurchaseMatch;
  const accountRef = typeof card?.data.issuerAccountRef === "string" ? card.data.issuerAccountRef : null;
  if (!card || card.status !== "active" || card.recordRef !== rule.accountId || !ACCOUNT_REF.test(accountRef ?? "") ||
      !match || !match.ownerConfirmed || !match.sourceEvidenceRef || !isDateOnly(match.sourceAsOf)) return [];
  const alias = descriptorKey(match.descriptor);
  if (!alias) return [];
  const seenRefs = new Set<string>();
  const result: IssuerBenefitPurchaseCandidate[] = [];
  for (const observation of observations) {
    if (!validObservation(observation) || observation.amountMinor! <= 0 || observation.issuerAccountRef !== accountRef ||
        seenRefs.has(observation.observationRef) || !purchaseRuleCurrent(rule, observation.transactionDate!) ||
        descriptorKey(observationDescriptor(observation)) !== alias) continue;
    const sourceEvidenceRef = `familyos://issuer-observation/${observation.observationRef}`;
    if (seenEvidenceRefs.has(sourceEvidenceRef)) continue;
    seenRefs.add(observation.observationRef);
    result.push({
      benefitRef: rule.id,
      benefitLabel: rule.label,
      accountRef: rule.accountId,
      observationRef: observation.observationRef,
      sourceEvidenceRef,
      amountMinor: observation.amountMinor!,
      currency: "USD",
      date: observation.transactionDate!,
      posting: observation.pending ? "pending" : "posted",
      descriptor: observationDescriptor(observation)!,
      sourceLabel: `Issuer observation · ${(observation.sourceLabel || "authorized source").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()}`.slice(0, 120),
      observedAt: observation.observedAt,
      eligibility: "unknown",
      basis: "confirmed_benefit_exact_purchase_descriptor_and_linked_card",
    });
  }
  return result.sort((left, right) => right.date.localeCompare(left.date) || left.observationRef.localeCompare(right.observationRef));
}

function matchAccountRef(card: WalletCard): string | null {
  return typeof card.data.issuerAccountRef === "string" && ACCOUNT_REF.test(card.data.issuerAccountRef) ? card.data.issuerAccountRef : null;
}

export function issuerBenefitCreditObservationId(reference: unknown): string | null {
  return typeof reference === "string" ? OBSERVATION_REF.exec(reference)?.[1]?.toLowerCase() ?? null : null;
}

export function issuerBenefitUseRecordRef(benefitRef: string, observationRef: string): string {
  const digest = createHash("sha256").update(`familyos:benefit-issuer-credit:v1:${benefitRef}:${observationRef}`).digest().subarray(0, 16);
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = digest.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function issuerBenefitPurchaseUseRecordRef(benefitRef: string, observationRef: string): string {
  const digest = createHash("sha256").update(`familyos:benefit-issuer-purchase:v1:${benefitRef}:${observationRef}`).digest().subarray(0, 16);
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = digest.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function issuerBenefitCreditMatches(input: {
  rule: WalletBenefitRecord;
  card: WalletCard | null;
  observation: IssuerBenefitObservation;
  use: Pick<WalletBenefitUseRecord, "amountMinor" | "currency" | "date" | "posting" | "evidence" | "sourceEvidenceRef"> & { ownerConfirmedUse: boolean };
}): boolean {
  const candidate = issuerBenefitCreditCandidates({ rule: input.rule, card: input.card, observations: [input.observation] })[0];
  return Boolean(candidate && input.use.amountMinor === candidate.amountMinor && input.use.currency === candidate.currency &&
    input.use.date === candidate.date && input.use.posting === candidate.posting && input.use.evidence === "confirmed" &&
    input.use.ownerConfirmedUse === true && input.use.sourceEvidenceRef === candidate.sourceEvidenceRef);
}

export function issuerBenefitPurchaseMatches(input: {
  rule: WalletBenefitRecord;
  card: WalletCard | null;
  observation: IssuerBenefitObservation;
  use: Pick<WalletBenefitUseRecord, "amountMinor" | "currency" | "date" | "posting" | "evidence" | "sourceEvidenceRef"> & { ownerConfirmedUse: boolean };
}): boolean {
  const candidate = issuerBenefitPurchaseCandidates({ rule: input.rule, card: input.card, observations: [input.observation] })[0];
  return Boolean(candidate && input.use.amountMinor > 0 && input.use.amountMinor <= candidate.amountMinor &&
    input.use.currency === candidate.currency && input.use.date === candidate.date && input.use.posting === candidate.posting &&
    input.use.evidence === "confirmed" && input.use.ownerConfirmedUse === true && input.use.sourceEvidenceRef === candidate.sourceEvidenceRef);
}

export function issuerCreditPatternMatches(
  input: IssuerCreditPattern,
  stored: NonNullable<WalletBenefitRecord["issuerCreditMatch"]>,
): boolean {
  return input.sourceEvidenceRef === stored.sourceEvidenceRef && input.sourceAsOf === stored.sourceAsOf &&
    descriptorKey(input.descriptor) === descriptorKey(stored.descriptor) && input.observedCount === stored.observedCount &&
    input.distinctMonthCount === stored.distinctMonthCount && issuerBenefitCreditObservationId(stored.sourceEvidenceRef) !== null;
}

export function issuerPurchasePatternMatches(
  input: IssuerPurchasePattern,
  stored: NonNullable<WalletBenefitRecord["issuerPurchaseMatch"]>,
): boolean {
  return input.sourceEvidenceRef === stored.sourceEvidenceRef && input.sourceAsOf === stored.sourceAsOf &&
    descriptorKey(input.descriptor) === descriptorKey(stored.descriptor) && input.observedCount === stored.observedCount &&
    input.distinctMonthCount === stored.distinctMonthCount && issuerBenefitCreditObservationId(stored.sourceEvidenceRef) !== null;
}
