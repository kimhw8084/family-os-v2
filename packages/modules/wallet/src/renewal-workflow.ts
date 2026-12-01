import { compareDates, isDateOnly, type DateOnly } from "./dates.ts";
import { subtractMoney, type Money } from "./money.ts";
import type { EvidenceStatus, Provenance } from "./provenance.ts";
import { safeWalletSourceReference } from "./eligibility-workflow.ts";

export interface RenewalAmountInput {
  status: "confirmed" | "estimated" | "stale" | "unknown";
  minor: number | null;
  currency: string | null;
  sourceLabel: string | null;
  sourceEvidenceRef: string | null;
  asOf: DateOnly | null;
  ownerConfirmed: boolean;
  periodStart?: DateOnly | null;
  periodEnd?: DateOnly | null;
  ownerConfirmedAnnualPeriod?: boolean;
}

export interface RenewalAmount {
  status: EvidenceStatus;
  value: Money | null;
  sourceLabel: string | null;
  periodStart: DateOnly | null;
  periodEnd: DateOnly | null;
  ownerConfirmedAnnualPeriod: boolean;
  provenance: Provenance | null;
  ownerAsserted: boolean;
}

export interface RenewalDate {
  status: EvidenceStatus;
  value: DateOnly | null;
  sourceLabel: string | null;
  provenance: Provenance | null;
  ownerAsserted: boolean;
}

export interface RenewalObligations {
  status: "reviewed_clear" | "reviewed_open" | "not_reviewed";
  summary: string | null;
  sourceLabel: string | null;
  provenance: Provenance | null;
  ownerAsserted: boolean;
}

export interface StoredRenewalReview {
  id: string;
  accountRef: string;
  createdAt: string;
  asOf: DateOnly | null;
  annualFee: RenewalAmount;
  renewalDate: RenewalDate;
  realizedValue: RenewalAmount;
  obligations: RenewalObligations;
  annualNetValue: { status: EvidenceStatus; value: Money | null; reason: string };
  reviewState: "ready_for_owner_review" | "incomplete";
  ownerReviewRequired: true;
  automatedAction: "none";
  sourceCoverage: "owner_entered_only";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_CURRENCY = /^[A-Z]{3}$/;
const SAFE_LABEL = /^[^\u0000-\u001f<>]{1,160}$/;
const SAFE_SUMMARY = /^[^\u0000-\u001f<>]{1,500}$/;

function optionalLabel(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || value.length > 160 || !SAFE_LABEL.test(value)) throw new TypeError("Invalid source label");
  return value.trim();
}

function dateOrNull(value: unknown, field: string): DateOnly | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !isDateOnly(value)) throw new TypeError(`Invalid ${field}`);
  return value;
}

const PRIVATE_ISSUER_OBSERVATION = /^familyos:\/\/issuer-observation\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;

export function matchesPrivateIssuerFeeReview(input: Record<string, unknown>, observation: Record<string, unknown> | null | undefined): boolean {
  const reference = typeof input.sourceEvidenceRef === "string" ? PRIVATE_ISSUER_OBSERVATION.exec(input.sourceEvidenceRef) : null;
  if (!reference || !observation || typeof observation.reviewSignal !== "object" || observation.reviewSignal === null) return false;
  const signal = observation.reviewSignal as Record<string, unknown>;
  return reference[1].toLowerCase() === observation.observationRef && signal.kind === "possible_annual_fee" &&
    observation.state === "active" && observation.pending === false && observation.currency === "USD" && observation.minorUnitExponent === 2 &&
    Number.isSafeInteger(observation.amountMinor) && Number(observation.amountMinor) > 0 && observation.amountMinor === input.minor &&
    input.currency === observation.currency && typeof observation.observedAt === "string" && input.asOf === observation.observedAt.slice(0, 10) &&
    input.sourceLabel === `Plaid observation · ${String(observation.sourceLabel ?? "")}` &&
    (input.ownerConfirmed !== true || input.status === "confirmed");
}

function safeRenewalSourceReference(value: unknown, field: string): value is string {
  if (safeWalletSourceReference(value)) return true;
  return field === "annual fee" && typeof value === "string" && PRIVATE_ISSUER_OBSERVATION.test(value);
}

function sourceProvenance(input: { sourceLabel: string | null; sourceEvidenceRef: string | null; asOf: DateOnly | null; ownerConfirmed: boolean }, sourceId: string, now: string): Provenance | null {
  if (!input.sourceLabel || !input.sourceEvidenceRef || !input.asOf) return null;
  return {
    sourceId,
    evidenceRef: input.sourceEvidenceRef,
    capturedAt: now,
    asOf: input.asOf,
    verifiedAt: input.ownerConfirmed ? now : null,
    policyVersion: "owner-entered-renewal-review-v1",
  };
}

function normalizeAmount(value: unknown, field: string, sourceId: string, now: string, reviewAsOf: DateOnly | null): RenewalAmount {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`Invalid ${field}`);
  const input = value as Record<string, unknown>;
  if (![
    "confirmed", "estimated", "stale", "unknown",
  ].includes(String(input.status)) || typeof input.ownerConfirmed !== "boolean") throw new TypeError(`Invalid ${field} status`);
  const status = input.status as RenewalAmountInput["status"];
  const minor = input.minor === null || input.minor === undefined || input.minor === "" ? null : input.minor;
  if (minor !== null && (typeof minor !== "number" || !Number.isSafeInteger(minor) || minor < 0)) throw new TypeError(`Invalid ${field} amount`);
  const currency = input.currency === null || input.currency === undefined || input.currency === "" ? null : input.currency;
  if (currency !== null && (typeof currency !== "string" || !ISO_CURRENCY.test(currency))) throw new TypeError(`Invalid ${field} currency`);
  const sourceLabel = optionalLabel(input.sourceLabel);
  const sourceEvidenceRef = input.sourceEvidenceRef === null || input.sourceEvidenceRef === undefined || input.sourceEvidenceRef === ""
    ? null
    : safeRenewalSourceReference(input.sourceEvidenceRef, field) ? input.sourceEvidenceRef : (() => { throw new TypeError(`Invalid ${field} source reference`); })();
  const asOf = dateOrNull(input.asOf, `${field} source date`);
  const periodStart = dateOrNull(input.periodStart, `${field} period start`);
  const periodEnd = dateOrNull(input.periodEnd, `${field} period end`);
  if ((periodStart === null) !== (periodEnd === null) || (periodStart && periodEnd && compareDates(periodStart, periodEnd) > 0)) {
    throw new TypeError(`Invalid ${field} measurement period`);
  }
  if (field === "realized value" && typeof input.ownerConfirmedAnnualPeriod !== "boolean") throw new TypeError("Annual realized-value period must be explicitly reviewed");
  const ownerConfirmedAnnualPeriod = field === "realized value" && input.ownerConfirmedAnnualPeriod === true;
  const hasAnnualPeriod = field !== "realized value" || Boolean(periodStart && periodEnd && ownerConfirmedAnnualPeriod);
  const provenance = sourceProvenance({ sourceLabel, sourceEvidenceRef, asOf, ownerConfirmed: input.ownerConfirmed },
    sourceEvidenceRef && PRIVATE_ISSUER_OBSERVATION.test(sourceEvidenceRef) ? "plaid-issuer-observation" : sourceId, now);
  if (provenance && reviewAsOf && compareDates(provenance.asOf, reviewAsOf) > 0) {
    return { status: "unknown", value: null, sourceLabel, periodStart, periodEnd, ownerConfirmedAnnualPeriod, provenance, ownerAsserted: false };
  }
  if (status === "unknown" || minor === null || currency === null) {
    return { status: "unknown", value: null, sourceLabel, periodStart, periodEnd, ownerConfirmedAnnualPeriod, provenance, ownerAsserted: false };
  }
  if (status === "stale") return { status: "stale", value: { minor, currency }, sourceLabel, periodStart, periodEnd, ownerConfirmedAnnualPeriod, provenance, ownerAsserted: input.ownerConfirmed };
  if (status === "confirmed" && input.ownerConfirmed && provenance && hasAnnualPeriod) {
    return { status: "confirmed", value: { minor, currency }, sourceLabel, periodStart, periodEnd, ownerConfirmedAnnualPeriod, provenance, ownerAsserted: true };
  }
  if (status === "estimated" || status === "confirmed") {
    return { status: "estimated", value: { minor, currency }, sourceLabel, periodStart, periodEnd, ownerConfirmedAnnualPeriod, provenance, ownerAsserted: input.ownerConfirmed };
  }
  return { status: "unknown", value: null, sourceLabel, periodStart, periodEnd, ownerConfirmedAnnualPeriod, provenance, ownerAsserted: false };
}

function normalizeRenewalDate(value: unknown, now: string, reviewAsOf: DateOnly | null): RenewalDate {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Invalid renewal date");
  const input = value as Record<string, unknown>;
  if (!["confirmed", "estimated", "stale", "unknown"].includes(String(input.status)) || typeof input.ownerConfirmed !== "boolean") throw new TypeError("Invalid renewal date status");
  const date = dateOrNull(input.value, "renewal date");
  const sourceLabel = optionalLabel(input.sourceLabel);
  const sourceEvidenceRef = input.sourceEvidenceRef === null || input.sourceEvidenceRef === undefined || input.sourceEvidenceRef === ""
    ? null
    : safeWalletSourceReference(input.sourceEvidenceRef) ? input.sourceEvidenceRef : (() => { throw new TypeError("Invalid renewal date source reference"); })();
  const asOf = dateOrNull(input.asOf, "renewal date source date");
  const provenance = sourceProvenance({ sourceLabel, sourceEvidenceRef, asOf, ownerConfirmed: input.ownerConfirmed }, "owner-renewal-date", now);
  if (provenance && reviewAsOf && compareDates(provenance.asOf, reviewAsOf) > 0) {
    return { status: "unknown", value: null, sourceLabel, provenance, ownerAsserted: false };
  }
  if (!date || input.status === "unknown") return { status: "unknown", value: null, sourceLabel, provenance, ownerAsserted: false };
  if (input.status === "stale") return { status: "stale", value: date, sourceLabel, provenance, ownerAsserted: input.ownerConfirmed };
  if (input.status === "confirmed" && input.ownerConfirmed && provenance) return { status: "confirmed", value: date, sourceLabel, provenance, ownerAsserted: true };
  return { status: "estimated", value: date, sourceLabel, provenance, ownerAsserted: input.ownerConfirmed };
}

function normalizeObligations(value: unknown, now: string, reviewAsOf: DateOnly | null): RenewalObligations {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Invalid renewal obligations review");
  const input = value as Record<string, unknown>;
  if (!["reviewed_clear", "reviewed_open", "not_reviewed"].includes(String(input.status)) || typeof input.ownerConfirmed !== "boolean") throw new TypeError("Invalid obligations review status");
  const summary = input.summary === null || input.summary === undefined || input.summary === "" ? null :
    typeof input.summary === "string" && input.summary.length <= 500 && SAFE_SUMMARY.test(input.summary) ? input.summary.trim() : (() => { throw new TypeError("Invalid obligations summary"); })();
  const sourceLabel = optionalLabel(input.sourceLabel);
  const sourceEvidenceRef = input.sourceEvidenceRef === null || input.sourceEvidenceRef === undefined || input.sourceEvidenceRef === ""
    ? null
    : safeWalletSourceReference(input.sourceEvidenceRef) ? input.sourceEvidenceRef : (() => { throw new TypeError("Invalid obligations source reference"); })();
  const asOf = dateOrNull(input.asOf, "obligations review date");
  const provenance = sourceProvenance({ sourceLabel, sourceEvidenceRef, asOf, ownerConfirmed: input.ownerConfirmed }, "owner-renewal-obligations", now);
  if (provenance && reviewAsOf && compareDates(provenance.asOf, reviewAsOf) > 0) {
    return { status: "not_reviewed", summary, sourceLabel, provenance, ownerAsserted: false };
  }
  if (input.status !== "not_reviewed" && input.ownerConfirmed && summary && provenance) {
    return { status: input.status as RenewalObligations["status"], summary, sourceLabel, provenance, ownerAsserted: true };
  }
  return { status: "not_reviewed", summary, sourceLabel, provenance, ownerAsserted: false };
}

function netValue(fee: RenewalAmount, value: RenewalAmount): StoredRenewalReview["annualNetValue"] {
  if (!fee.value || !value.value || fee.status === "unknown" || value.status === "unknown") {
    return { status: "unknown", value: null, reason: "A sourced annual fee and realized value are both required" };
  }
  if (fee.value.currency !== value.value.currency) {
    return { status: "unknown", value: null, reason: "Currency must match before the annual net can be calculated" };
  }
  const result = subtractMoney(value.value, fee.value);
  const statuses: EvidenceStatus[] = [fee.status, value.status];
  const status: EvidenceStatus = statuses.includes("disputed") ? "disputed" : statuses.includes("stale") ? "stale" :
    statuses.includes("estimated") ? "estimated" : "confirmed";
  return { status, value: result, reason: status === "confirmed" ? "Exact minor-unit calculation from owner-confirmed values" : "Scenario only; at least one value is estimated or stale" };
}

export function buildRenewalReview(input: {
  recordRef: string;
  accountRef: string;
  now: string;
  asOf: unknown;
  annualFee: unknown;
  renewalDate: unknown;
  realizedValue: unknown;
  obligations: unknown;
}): StoredRenewalReview {
  if (!UUID.test(input.recordRef) || !UUID.test(input.accountRef) || !Number.isFinite(Date.parse(input.now))) throw new TypeError("Invalid renewal review identity");
  const asOf = dateOrNull(input.asOf, "review date");
  const annualFee = normalizeAmount(input.annualFee, "annual fee", "owner-annual-fee", input.now, asOf);
  const renewalDate = normalizeRenewalDate(input.renewalDate, input.now, asOf);
  const realizedValue = normalizeAmount(input.realizedValue, "realized value", "owner-realized-value", input.now, asOf);
  const obligations = normalizeObligations(input.obligations, input.now, asOf);
  const annualNetValue = netValue(annualFee, realizedValue);
  const reviewState = asOf !== null && annualFee.status === "confirmed" && renewalDate.status === "confirmed" && realizedValue.status === "confirmed" && obligations.ownerAsserted
    ? "ready_for_owner_review" : "incomplete";
  return {
    id: input.recordRef,
    accountRef: input.accountRef,
    createdAt: input.now,
    asOf,
    annualFee,
    renewalDate,
    realizedValue,
    obligations,
    annualNetValue,
    reviewState,
    ownerReviewRequired: true,
    automatedAction: "none",
    sourceCoverage: "owner_entered_only",
  };
}
