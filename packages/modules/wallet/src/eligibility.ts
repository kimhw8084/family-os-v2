import { compareDates, isDateOnly, subtractCalendarMonths, type DateOnly } from "./dates.ts";
import type { Provenance } from "./provenance.ts";

export interface IssuerVelocityRule {
  id: string;
  issuerId: string;
  windowMonths: number;
  maximumApplications: number;
  countsStatuses: Array<"approved" | "pending" | "denied" | "withdrawn">;
  includeWindowStart: boolean;
  includedApplicantRoles: Array<"primary" | "joint_owner" | "authorized_user" | "employee">;
  status: "confirmed" | "estimated" | "stale" | "unknown";
  provenance: Provenance | null;
}

export interface ApplicationRecord {
  id: string;
  memberId: string;
  issuerId: string;
  productFamilyId: string;
  applicantRole: "primary" | "joint_owner" | "authorized_user" | "employee";
  status: "approved" | "pending" | "denied" | "withdrawn";
  appliedOn: DateOnly | null;
}

export interface ApplicationCoverage {
  status: "complete" | "partial" | "unknown";
  startsOn: DateOnly | null;
  endsOn: DateOnly | null;
  sourceId: string | null;
}

export type EligibilityResult =
  | { status: "eligible" | "ineligible"; countedApplications: number; remainingSlots: number; windowStart: DateOnly; windowEnd: DateOnly; provenance: Provenance }
  | { status: "unknown"; countedApplications: number | null; remainingSlots: number | null; reason: string; windowStart: DateOnly | null; windowEnd: DateOnly | null; provenance: Provenance | null };

export function evaluateVelocityEligibility(input: {
  memberId: string;
  issuerId: string;
  asOf: DateOnly | null;
  rule: IssuerVelocityRule;
  applications: ApplicationRecord[];
  coverage: ApplicationCoverage;
}): EligibilityResult {
  const { rule, asOf } = input;
  if (!asOf || !isDateOnly(asOf)) {
    return { status: "unknown", countedApplications: null, remainingSlots: null, reason: "Evaluation date is missing or invalid", windowStart: null, windowEnd: asOf, provenance: rule.provenance };
  }
  if (rule.status !== "confirmed" || !rule.provenance) {
    return { status: "unknown", countedApplications: null, remainingSlots: null, reason: "Issuer restriction rule is not confirmed", windowStart: null, windowEnd: asOf, provenance: rule.provenance };
  }
  if (rule.issuerId !== input.issuerId || rule.windowMonths <= 0 || !Number.isInteger(rule.windowMonths) || rule.maximumApplications < 0 || !Number.isInteger(rule.maximumApplications)) {
    return { status: "unknown", countedApplications: null, remainingSlots: null, reason: "Issuer rule does not match the requested evaluation", windowStart: null, windowEnd: asOf, provenance: rule.provenance };
  }
  if (!Array.isArray(rule.countsStatuses) || rule.countsStatuses.length === 0 || !Array.isArray(rule.includedApplicantRoles) || rule.includedApplicantRoles.length === 0 || typeof rule.includeWindowStart !== "boolean") {
    return { status: "unknown", countedApplications: null, remainingSlots: null, reason: "Rule does not specify counted decision states and applicant roles", windowStart: null, windowEnd: asOf, provenance: rule.provenance };
  }
  const windowStart = subtractCalendarMonths(asOf, rule.windowMonths);
  if (input.coverage.status !== "complete" || !input.coverage.startsOn || !input.coverage.endsOn ||
      !isDateOnly(input.coverage.startsOn) || !isDateOnly(input.coverage.endsOn) ||
      compareDates(input.coverage.startsOn, windowStart) > 0 || compareDates(input.coverage.endsOn, asOf) < 0) {
    return { status: "unknown", countedApplications: null, remainingSlots: null, reason: "Application history does not cover the full issuer-rule window", windowStart, windowEnd: asOf, provenance: rule.provenance };
  }
  const counted = new Set<string>();
  for (const application of input.applications) {
    if (application.memberId !== input.memberId || application.issuerId !== input.issuerId || !rule.includedApplicantRoles.includes(application.applicantRole)) continue;
    if (!rule.countsStatuses.includes(application.status)) continue;
    if (!application.appliedOn || !isDateOnly(application.appliedOn)) {
      return { status: "unknown", countedApplications: null, remainingSlots: null, reason: "A potentially counted application has no valid date", windowStart, windowEnd: asOf, provenance: rule.provenance };
    }
    const startOrder = compareDates(application.appliedOn, windowStart);
    if (startOrder < 0 || (!rule.includeWindowStart && startOrder === 0) || compareDates(application.appliedOn, asOf) > 0) continue;
    counted.add(application.id);
  }
  const countedApplications = counted.size;
  const remainingSlots = Math.max(0, rule.maximumApplications - countedApplications);
  return {
    status: countedApplications < rule.maximumApplications ? "eligible" : "ineligible",
    countedApplications,
    remainingSlots,
    windowStart,
    windowEnd: asOf,
    provenance: rule.provenance,
  };
}

