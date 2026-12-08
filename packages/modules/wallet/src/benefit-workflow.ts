import { benefitPeriod, isDateOnly, type Cadence, type DateOnly } from "./dates.ts";
import { currentBenefitBalance, type BenefitBalance, type BenefitRule, type BenefitUse } from "./benefits.ts";
import type { Provenance, Sourced } from "./provenance.ts";

export type EvidenceState = "confirmed" | "estimated" | "stale" | "unknown" | "disputed";
export type EnrollmentRequirement = "unknown" | "required" | "not_required";

export interface WalletBenefitRecord extends BenefitRule {
  id: string;
  label: string;
  enrollment: Sourced<boolean>;
  enrollmentRequirement: EnrollmentRequirement;
  sourceEvidenceRef: string | null;
  sourceLabel: string | null;
  ownerConfirmedTerms: boolean;
  ownerConfirmedEnrollment: boolean;
  issuerCreditMatch: {
    version: 1;
    descriptor: string;
    sourceEvidenceRef: string;
    sourceAsOf: DateOnly;
    observedCount: number;
    distinctMonthCount: number;
    ownerConfirmed: boolean;
  } | null;
  issuerPurchaseMatch: {
    version: 1;
    descriptor: string;
    sourceEvidenceRef: string;
    sourceAsOf: DateOnly;
    observedCount: number;
    distinctMonthCount: number;
    ownerConfirmed: boolean;
  } | null;
}

export interface WalletBenefitUseRecord extends BenefitUse {
  id: string;
  subjectEligibilityState: EvidenceState | "not_applicable";
  ownerConfirmedSubjectEligibility: boolean;
  sourceEvidenceRef: string | null;
  sourceLabel: string | null;
  provenance: Provenance | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CURRENCY = "USD";
const CADENCES = new Set<Cadence>(["monthly", "quarterly", "semiannual", "calendar_annual", "anniversary"]);
const EVIDENCE_STATES = new Set<EvidenceState>(["estimated", "stale", "unknown", "disputed"]);
const UTC_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function requiredText(value: unknown, maximum: number, field: string): string {
  if (typeof value !== "string") throw new TypeError(`${field}_invalid`);
  const result = value.normalize("NFKC").replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim();
  if (!result || result.length > maximum) throw new TypeError(`${field}_invalid`);
  return result;
}

function optionalDate(value: unknown, field: string): DateOnly | null {
  if (value === null || value === "") return null;
  if (typeof value !== "string" || !isDateOnly(value)) throw new TypeError(`${field}_invalid`);
  return value;
}

function optionalTimezone(value: unknown): string | null {
  if (value === null || value === "") return null;
  if (typeof value !== "string" || value.length > 64) throw new TypeError("timezone_invalid");
  try { new Intl.DateTimeFormat("en-US", { timeZone: value }).format(new Date(0)); }
  catch { throw new TypeError("timezone_invalid"); }
  return value;
}

function optionalSourceReference(value: unknown): string | null {
  if (value === null || value === "") return null;
  if (typeof value !== "string") throw new TypeError("source_evidence_invalid");
  const issuerSnapshot = /^familyos:\/\/issuer-benefit-snapshot\/([0-9a-f-]{36})$/i.exec(value);
  if (issuerSnapshot && UUID.test(issuerSnapshot[1])) return `familyos://issuer-benefit-snapshot/${issuerSnapshot[1].toLowerCase()}`;
  if (!UUID.test(value)) throw new TypeError("source_evidence_invalid");
  return value;
}

function optionalIssuerCreditMatch(value: unknown, {
  ownerConfirmedTerms, issuerEvidenceAvailable,
}: { ownerConfirmedTerms: boolean; issuerEvidenceAvailable: boolean }): WalletBenefitRecord["issuerCreditMatch"] {
  if (value === undefined || value === null) return null;
  if (!record(value) || Object.keys(value).some((key) => ![
    "version", "descriptor", "sourceEvidenceRef", "sourceAsOf", "observedCount", "distinctMonthCount", "ownerConfirmed",
  ].includes(key))) throw new TypeError("issuer_credit_match_invalid");
  const descriptor = requiredText(value.descriptor, 160, "issuer_credit_descriptor");
  const sourceEvidenceRef = value.sourceEvidenceRef;
  const observationRef = typeof sourceEvidenceRef === "string" ? /^familyos:\/\/issuer-observation\/([0-9a-f-]{36})$/i.exec(sourceEvidenceRef)?.[1] : null;
  if (value.version !== 1 || !observationRef || !UUID.test(observationRef)) throw new TypeError("issuer_credit_match_invalid");
  const sourceAsOf = optionalDate(value.sourceAsOf, "issuer_credit_source_as_of");
  if (!sourceAsOf) throw new TypeError("issuer_credit_source_as_of_required");
  if (!Number.isInteger(value.observedCount) || (value.observedCount as number) < 2 || (value.observedCount as number) > 100 ||
      !Number.isInteger(value.distinctMonthCount) || (value.distinctMonthCount as number) < 2 ||
      (value.distinctMonthCount as number) > (value.observedCount as number)) throw new TypeError("issuer_credit_pattern_invalid");
  if (value.ownerConfirmed !== true || !ownerConfirmedTerms || !issuerEvidenceAvailable) throw new TypeError("issuer_credit_match_confirmation_required");
  return {
    version: 1,
    descriptor,
    sourceEvidenceRef: sourceEvidenceRef as string,
    sourceAsOf,
    observedCount: value.observedCount as number,
    distinctMonthCount: value.distinctMonthCount as number,
    ownerConfirmed: true,
  };
}

function optionalIssuerPurchaseMatch(value: unknown, {
  ownerConfirmedTerms, issuerPurchaseEvidenceAvailable,
}: { ownerConfirmedTerms: boolean; issuerPurchaseEvidenceAvailable: boolean }): WalletBenefitRecord["issuerPurchaseMatch"] {
  if (value === undefined || value === null) return null;
  if (!record(value) || Object.keys(value).some((key) => ![
    "version", "descriptor", "sourceEvidenceRef", "sourceAsOf", "observedCount", "distinctMonthCount", "ownerConfirmed",
  ].includes(key))) throw new TypeError("issuer_purchase_match_invalid");
  const descriptor = requiredText(value.descriptor, 160, "issuer_purchase_descriptor");
  const sourceEvidenceRef = value.sourceEvidenceRef;
  const observationRef = typeof sourceEvidenceRef === "string" ? /^familyos:\/\/issuer-observation\/([0-9a-f-]{36})$/i.exec(sourceEvidenceRef)?.[1] : null;
  if (value.version !== 1 || !observationRef || !UUID.test(observationRef)) throw new TypeError("issuer_purchase_match_invalid");
  const sourceAsOf = optionalDate(value.sourceAsOf, "issuer_purchase_source_as_of");
  if (!sourceAsOf) throw new TypeError("issuer_purchase_source_as_of_required");
  if (!Number.isInteger(value.observedCount) || (value.observedCount as number) < 2 || (value.observedCount as number) > 100 ||
      !Number.isInteger(value.distinctMonthCount) || (value.distinctMonthCount as number) < 2 ||
      (value.distinctMonthCount as number) > (value.observedCount as number)) throw new TypeError("issuer_purchase_pattern_invalid");
  if (value.ownerConfirmed !== true || !ownerConfirmedTerms || !issuerPurchaseEvidenceAvailable) throw new TypeError("issuer_purchase_match_confirmation_required");
  return {
    version: 1,
    descriptor,
    sourceEvidenceRef: sourceEvidenceRef as string,
    sourceAsOf,
    observedCount: value.observedCount as number,
    distinctMonthCount: value.distinctMonthCount as number,
    ownerConfirmed: true,
  };
}

function optionalSourceLabel(value: unknown): string | null {
  if (value === null || value === "") return null;
  if (typeof value !== "string") throw new TypeError("source_label_invalid");
  const result = value.normalize("NFKC").replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim();
  if (result.length > 120) throw new TypeError("source_label_invalid");
  return result || null;
}

function usdMinor(value: unknown, field: string, allowNull: boolean): number | null {
  if (allowNull && (value === null || value === "")) return null;
  if (typeof value !== "string" || !/^(?:0|[1-9]\d{0,10})(?:\.\d{1,2})?$/.test(value.trim())) throw new TypeError(`${field}_invalid`);
  const [whole, fraction = ""] = value.trim().split(".");
  const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError(`${field}_invalid`);
  return Number(minor);
}

function makeProvenance(sourceEvidenceRef: string, sourceAsOf: DateOnly, now: string, effectiveFrom: DateOnly | null, effectiveTo: DateOnly | null): Provenance {
  const issuerObservation = /^familyos:\/\/issuer-observation\/[0-9a-f-]{36}$/i.test(sourceEvidenceRef);
  const issuerBenefitSnapshot = /^familyos:\/\/issuer-benefit-snapshot\/[0-9a-f-]{36}$/i.test(sourceEvidenceRef);
  return {
    sourceId: issuerObservation ? "plaid-issuer-transactions" : issuerBenefitSnapshot ? "public-issuer-benefit-source" : "owner-reviewed-private-evidence",
    evidenceRef: sourceEvidenceRef,
    capturedAt: now,
    asOf: sourceAsOf,
    effectiveFrom,
    effectiveTo,
    verifiedAt: now,
    policyVersion: issuerObservation ? "wallet-benefit-issuer-review-v1" : issuerBenefitSnapshot ? "wallet-benefit-official-source-review-v1" : "wallet-benefit-owner-review-v1",
  };
}

export function validateBenefitDefinition(
  recordRef: string,
  input: unknown,
  { now, evidenceAvailable, issuerEvidenceAvailable = false, issuerPurchaseEvidenceAvailable = false }: { now: string; evidenceAvailable: boolean; issuerEvidenceAvailable?: boolean; issuerPurchaseEvidenceAvailable?: boolean },
): WalletBenefitRecord {
  if (!UUID.test(recordRef) || !UTC_INSTANT.test(now) || !Number.isFinite(Date.parse(now)) || !record(input)) throw new TypeError("benefit_input_invalid");
  const allowed = new Set([
    "label", "accountRef", "currency", "cap", "cadence", "timezone", "anniversaryAnchor", "effectiveFrom", "effectiveTo",
    "scope", "enrollmentRequirement", "enrollmentState", "termsState", "sourceEvidenceRef", "sourceLabel", "sourceAsOf",
    "ownerConfirmedTerms", "ownerConfirmedEnrollment", "issuerCreditMatch", "issuerPurchaseMatch",
  ]);
  if (Object.keys(input).some((key) => !allowed.has(key))) throw new TypeError("benefit_input_invalid");

  const label = requiredText(input.label, 120, "label");
  if (typeof input.accountRef !== "string" || !UUID.test(input.accountRef)) throw new TypeError("account_reference_invalid");
  if (input.currency !== CURRENCY) throw new TypeError("unsupported_currency");
  const capMinor = usdMinor(input.cap, "cap", true);
  const cadence = input.cadence === null || input.cadence === "" ? null : input.cadence;
  if (cadence !== null && (typeof cadence !== "string" || !CADENCES.has(cadence as Cadence))) throw new TypeError("cadence_invalid");
  const timezone = optionalTimezone(input.timezone);
  const anniversaryAnchor = optionalDate(input.anniversaryAnchor, "anniversary_anchor");
  const effectiveFrom = optionalDate(input.effectiveFrom, "effective_from");
  const effectiveTo = optionalDate(input.effectiveTo, "effective_to");
  if (effectiveFrom && effectiveTo && effectiveFrom > effectiveTo) throw new TypeError("effective_dates_invalid");
  if (input.scope !== "account" && input.scope !== "eligible_party") throw new TypeError("scope_invalid");
  const enrollmentRequirement = input.enrollmentRequirement;
  if (!["unknown", "required", "not_required"].includes(String(enrollmentRequirement))) throw new TypeError("enrollment_requirement_invalid");
  const termsState = input.termsState;
  if (typeof termsState !== "string" || !EVIDENCE_STATES.has(termsState as EvidenceState)) throw new TypeError("terms_state_invalid");
  const sourceEvidenceRef = optionalSourceReference(input.sourceEvidenceRef);
  const sourceLabel = optionalSourceLabel(input.sourceLabel);
  const sourceAsOf = optionalDate(input.sourceAsOf, "source_as_of");
  if (input.ownerConfirmedTerms === true && (termsState === "stale" || termsState === "disputed")) throw new TypeError("terms_state_requires_review");
  const ownerConfirmedTerms = input.ownerConfirmedTerms === true && Boolean(sourceEvidenceRef) && evidenceAvailable && Boolean(sourceAsOf);
  if (input.ownerConfirmedTerms === true && (!sourceEvidenceRef || !evidenceAvailable)) throw new TypeError("source_evidence_unavailable");
  if (input.ownerConfirmedTerms === true && !sourceAsOf) throw new TypeError("source_as_of_required");
  if (input.ownerConfirmedTerms !== undefined && typeof input.ownerConfirmedTerms !== "boolean") throw new TypeError("owner_confirmation_invalid");
  const issuerCreditMatch = optionalIssuerCreditMatch(input.issuerCreditMatch, { ownerConfirmedTerms, issuerEvidenceAvailable });
  const issuerPurchaseMatch = optionalIssuerPurchaseMatch(input.issuerPurchaseMatch, { ownerConfirmedTerms, issuerPurchaseEvidenceAvailable });

  const status: EvidenceState = ownerConfirmedTerms ? "confirmed" : termsState as EvidenceState;
  const provenance = ownerConfirmedTerms && sourceEvidenceRef
    ? makeProvenance(sourceEvidenceRef, sourceAsOf!, now, effectiveFrom, effectiveTo)
    : null;
  const enrollmentRequired = enrollmentRequirement !== "not_required";
  let enrollment: Sourced<boolean> = { status: "unknown", value: null, provenance: null, reason: "Enrollment terms or account enrollment have not been confirmed." };
  let ownerConfirmedEnrollment = false;
  if (ownerConfirmedTerms && enrollmentRequirement === "not_required") {
    enrollment = { status: "confirmed", value: false, provenance: provenance! };
    ownerConfirmedEnrollment = true;
  } else if (ownerConfirmedTerms && enrollmentRequirement === "required" && input.ownerConfirmedEnrollment === true) {
    if (input.enrollmentState !== "enrolled" && input.enrollmentState !== "not_enrolled") throw new TypeError("enrollment_state_invalid");
    enrollment = { status: "confirmed", value: input.enrollmentState === "enrolled", provenance: provenance! };
    ownerConfirmedEnrollment = true;
  } else if (input.ownerConfirmedEnrollment !== undefined && typeof input.ownerConfirmedEnrollment !== "boolean") {
    throw new TypeError("owner_confirmation_invalid");
  }
  if (input.ownerConfirmedEnrollment === true && enrollmentRequirement === "unknown") throw new TypeError("enrollment_requirement_confirmation_required");
  if (!ownerConfirmedTerms && input.ownerConfirmedEnrollment === true) throw new TypeError("terms_confirmation_required");

  return {
    id: recordRef,
    label,
    accountId: input.accountRef,
    currency: CURRENCY,
    capMinor,
    cadence: cadence as Cadence | null,
    timezone,
    anniversaryAnchor,
    effectiveFrom,
    effectiveTo,
    scope: input.scope,
    enrollmentRequired,
    enrollmentRequirement: enrollmentRequirement as EnrollmentRequirement,
    enrollment,
    status,
    provenance,
    sourceEvidenceRef,
    sourceLabel,
    ownerConfirmedTerms,
    ownerConfirmedEnrollment,
    issuerCreditMatch,
    issuerPurchaseMatch,
  };
}

function optionalBenefitUseReference(value: unknown): string | null {
  if (value === null || value === "") return null;
  if (typeof value !== "string") throw new TypeError("source_evidence_invalid");
  const issuerObservation = /^familyos:\/\/issuer-observation\/([0-9a-f-]{36})$/i.exec(value);
  if (issuerObservation && UUID.test(issuerObservation[1])) return `familyos://issuer-observation/${issuerObservation[1].toLowerCase()}`;
  if (!UUID.test(value)) throw new TypeError("source_evidence_invalid");
  return value;
}

export function validateBenefitUse(
  recordRef: string,
  input: unknown,
  rule: WalletBenefitRecord,
  { now, evidenceAvailable, existingUses = [] }: { now: string; evidenceAvailable: boolean; existingUses?: WalletBenefitUseRecord[] },
): WalletBenefitUseRecord {
  if (!UUID.test(recordRef) || !UTC_INSTANT.test(now) || !Number.isFinite(Date.parse(now)) || !record(input)) throw new TypeError("benefit_use_input_invalid");
  const allowed = new Set(["benefitRef", "amount", "date", "subjectMemberId", "subjectEligibilityState", "posting", "evidenceState", "sourceEvidenceRef", "sourceLabel", "ownerConfirmedUse", "ownerConfirmedSubjectEligibility", "sourceAsOf", "reversalOf"]);
  if (Object.keys(input).some((key) => !allowed.has(key))) throw new TypeError("benefit_use_input_invalid");
  if (input.benefitRef !== rule.id) throw new TypeError("benefit_reference_invalid");
  const amountMinor = usdMinor(input.amount, "amount", false)!;
  if (amountMinor <= 0) throw new TypeError("amount_invalid");
  const reversalOf = input.reversalOf === null || input.reversalOf === "" || input.reversalOf === undefined ? null : input.reversalOf;
  if (reversalOf !== null && (typeof reversalOf !== "string" || !UUID.test(reversalOf))) throw new TypeError("reversal_reference_invalid");
  const date = optionalDate(input.date, "date");
  let subjectMemberId: string | null = null;
  let subjectEligibilityState: EvidenceState | "not_applicable" = "not_applicable";
  let ownerConfirmedSubjectEligibility = false;
  if (rule.scope === "eligible_party") {
    if (typeof input.subjectMemberId !== "string" || !UUID.test(input.subjectMemberId)) throw new TypeError("subject_member_invalid");
    subjectMemberId = input.subjectMemberId;
    const requestedEligibilityState = input.subjectEligibilityState ?? "unknown";
    if (typeof requestedEligibilityState !== "string" || !EVIDENCE_STATES.has(requestedEligibilityState as EvidenceState)) throw new TypeError("subject_eligibility_state_invalid");
    if (input.ownerConfirmedSubjectEligibility !== undefined && typeof input.ownerConfirmedSubjectEligibility !== "boolean") throw new TypeError("owner_confirmation_invalid");
    if (input.ownerConfirmedSubjectEligibility === true && (requestedEligibilityState === "stale" || requestedEligibilityState === "disputed")) throw new TypeError("subject_eligibility_state_requires_review");
    if (input.ownerConfirmedSubjectEligibility === true && (!input.ownerConfirmedUse || !input.sourceEvidenceRef || !evidenceAvailable)) throw new TypeError("subject_eligibility_evidence_required");
    if (input.ownerConfirmedUse === true && input.ownerConfirmedSubjectEligibility !== true) throw new TypeError("subject_eligibility_confirmation_required");
    ownerConfirmedSubjectEligibility = input.ownerConfirmedSubjectEligibility === true;
    subjectEligibilityState = ownerConfirmedSubjectEligibility ? "confirmed" : requestedEligibilityState as EvidenceState;
  } else if (input.subjectMemberId !== null && input.subjectMemberId !== "") {
    throw new TypeError("subject_member_invalid");
  } else if (input.subjectEligibilityState !== undefined && input.subjectEligibilityState !== "not_applicable") {
    throw new TypeError("subject_eligibility_not_applicable");
  } else if (input.ownerConfirmedSubjectEligibility === true) {
    throw new TypeError("subject_eligibility_not_applicable");
  }
  if (input.posting !== "pending" && input.posting !== "posted") throw new TypeError("posting_invalid");
  const evidenceState = input.evidenceState;
  if (typeof evidenceState !== "string" || !EVIDENCE_STATES.has(evidenceState as EvidenceState)) throw new TypeError("evidence_state_invalid");
  const sourceEvidenceRef = optionalBenefitUseReference(input.sourceEvidenceRef);
  const sourceLabel = optionalSourceLabel(input.sourceLabel);
  const sourceAsOf = optionalDate(input.sourceAsOf, "source_as_of");
  if (input.ownerConfirmedUse === true && (evidenceState === "stale" || evidenceState === "disputed")) throw new TypeError("evidence_state_requires_review");
  const ownerConfirmedUse = input.ownerConfirmedUse === true && Boolean(sourceEvidenceRef) && evidenceAvailable && Boolean(sourceAsOf);
  if (input.ownerConfirmedUse === true && (!sourceEvidenceRef || !evidenceAvailable)) throw new TypeError("source_evidence_unavailable");
  if (input.ownerConfirmedUse === true && !sourceAsOf) throw new TypeError("source_as_of_required");
  if (input.ownerConfirmedUse === true && !date) throw new TypeError("use_date_required");
  if (input.ownerConfirmedUse !== undefined && typeof input.ownerConfirmedUse !== "boolean") throw new TypeError("owner_confirmation_invalid");
  const provenance = ownerConfirmedUse && sourceEvidenceRef
    ? makeProvenance(sourceEvidenceRef, sourceAsOf!, now, null, null)
    : null;
  const current = date && rule.status === "confirmed" && rule.cadence && rule.timezone
    ? benefitPeriod({ asOf: date, cadence: rule.cadence, timezone: rule.timezone, anchor: rule.anniversaryAnchor })
    : { status: "unknown" as const, reason: "Verified benefit timing is unavailable" };
  const periodKey = current.status === "known" ? current.period.key : null;
  const evidence: EvidenceState = ownerConfirmedUse ? "confirmed" : evidenceState as EvidenceState;
  if (reversalOf) {
    if (input.posting !== "posted") throw new TypeError("reversal_must_be_posted");
    if (!ownerConfirmedUse || evidence !== "confirmed" || !date || !periodKey) throw new TypeError("reversal_requires_owner_evidence");
    const original = existingUses.find((use) => use.id === reversalOf && use.eventIdentity === reversalOf);
    if (!original || original.reversalOf || original.posting !== "posted" || original.evidence !== "confirmed" ||
        original.benefitId !== rule.id || original.accountId !== rule.accountId || original.currency !== rule.currency ||
        original.periodKey !== periodKey || original.subjectMemberId !== subjectMemberId || original.amountMinor <= 0) {
      throw new TypeError("reversal_original_invalid");
    }
    const alreadyReversed = existingUses.filter((use) => use.reversalOf === reversalOf && use.posting === "posted")
      .reduce((sum, use) => sum + BigInt(Math.abs(use.amountMinor)), 0n);
    if (BigInt(amountMinor) > BigInt(original.amountMinor) - alreadyReversed) throw new TypeError("reversal_amount_exceeds_remaining");
  }
  return {
    id: recordRef,
    eventIdentity: recordRef,
    accountId: rule.accountId,
    benefitId: rule.id,
    periodKey,
    date,
    amountMinor: reversalOf ? -amountMinor : amountMinor,
    currency: rule.currency,
    subjectMemberId,
    subjectEligibilityState,
    ownerConfirmedSubjectEligibility,
    posting: evidence === "confirmed" ? input.posting : "pending",
    evidence,
    sourceEvidenceRef,
    sourceLabel,
    provenance,
    reversalOf: reversalOf as string | null,
  };
}

function dateAtTimezone(now: string, timezone: string | null): DateOnly {
  if (!timezone) return now.slice(0, 10);
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(now));
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value;
  const year = part("year"); const month = part("month"); const day = part("day");
  if (!year || !month || !day) return now.slice(0, 10);
  return `${year}-${month}-${day}`;
}

export function calculateBenefitBalance(rule: WalletBenefitRecord, uses: WalletBenefitUseRecord[], now: string, memberId: string | null = null): BenefitBalance {
  const asOf = dateAtTimezone(now, rule.timezone);
  return currentBenefitBalance({ rule, uses, enrollment: rule.enrollment, asOf, memberId });
}
