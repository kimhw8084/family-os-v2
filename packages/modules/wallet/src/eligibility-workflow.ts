import { compareDates, isDateOnly, type DateOnly } from "./dates.ts";
import { evaluateVelocityEligibility, type ApplicationCoverage, type ApplicationRecord, type EligibilityResult, type IssuerVelocityRule } from "./eligibility.ts";
import type { Provenance } from "./provenance.ts";

export type ApplicantRole = ApplicationRecord["applicantRole"];
export type ApplicationStatus = ApplicationRecord["status"];

export interface StoredApplication extends ApplicationRecord {
  sourceLabel: string | null;
  sourceEvidenceRef: string | null;
  sourceAsOf: DateOnly | null;
  entryBasis: "owner_entered";
}

export interface VelocityRuleInput {
  issuerId: string;
  windowMonths: number;
  maximumApplications: number;
  countsStatuses: ApplicationStatus[];
  includeWindowStart: boolean;
  includedApplicantRoles: ApplicantRole[];
  sourceLabel: string | null;
  sourceEvidenceRef: string | null;
  sourceAsOf: DateOnly | null;
  effectiveFrom: DateOnly | null;
  effectiveTo: DateOnly | null;
  ownerConfirmedRule: boolean;
}

export interface ApplicationCoverageInput {
  startsOn: DateOnly | null;
  endsOn: DateOnly | null;
  sourceLabel: string | null;
  ownerConfirmedComplete: boolean;
}

export interface StoredEligibilityAssessment {
  id: string;
  memberId: string;
  issuerId: string;
  asOf: DateOnly | null;
  createdAt: string;
  rule: IssuerVelocityRule;
  ruleSourceLabel: string | null;
  coverage: ApplicationCoverage;
  coverageSourceLabel: string | null;
  applicationRefs: string[];
  result: EligibilityResult;
  scope: "issuer_velocity_rule_only";
  ownerReviewRequired: true;
  externalApproval: "not_determined";
}

const SLUG = /^[a-z0-9][a-z0-9._-]{0,79}$/i;
const LABEL = /^[^\u0000-\u001f<>]{1,160}$/;
const ROLES = new Set<ApplicantRole>(["primary", "joint_owner", "authorized_user", "employee"]);
const STATUSES = new Set<ApplicationStatus>(["approved", "pending", "denied", "withdrawn"]);
const HEX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function safeWalletSourceReference(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 500) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && Boolean(url.hostname) && !url.username && !url.password && !url.search && !url.hash;
  } catch { return false; }
}

function optionalText(value: unknown, max = 160): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || value.length > max || !LABEL.test(value)) throw new TypeError("Invalid source label");
  const trimmed = value.trim();
  if (!trimmed) throw new TypeError("Invalid source label");
  return trimmed;
}

function requiredSlug(value: unknown, label: string): string {
  if (typeof value !== "string" || !SLUG.test(value)) throw new TypeError(`Invalid ${label}`);
  return value;
}

function dateOrNull(value: unknown, label: string): DateOnly | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !isDateOnly(value)) throw new TypeError(`Invalid ${label}`);
  return value;
}

function enumValue<T extends string>(value: unknown, allowed: Set<T>, label: string): T {
  if (typeof value !== "string" || !allowed.has(value as T)) throw new TypeError(`Invalid ${label}`);
  return value as T;
}

export function validateOwnerApplication(recordRef: string, ownerId: string, input: Record<string, unknown>, now: string): StoredApplication {
  if (!HEX_UUID.test(recordRef) || !HEX_UUID.test(ownerId)) throw new TypeError("Invalid application identity");
  if (!Number.isFinite(Date.parse(now))) throw new TypeError("Invalid capture time");
  const issuerId = requiredSlug(input.issuerId, "issuer");
  const productFamilyId = requiredSlug(input.productFamilyId, "product family");
  const applicantRole = enumValue(input.applicantRole, ROLES, "applicant role");
  const status = enumValue(input.status, STATUSES, "application status");
  const appliedOn = dateOrNull(input.appliedOn, "application date");
  const sourceLabel = optionalText(input.sourceLabel);
  const sourceEvidenceRef = input.sourceEvidenceRef === null || input.sourceEvidenceRef === "" || input.sourceEvidenceRef === undefined
    ? null
    : safeWalletSourceReference(input.sourceEvidenceRef) ? input.sourceEvidenceRef : (() => { throw new TypeError("Invalid source reference"); })();
  const sourceAsOf = dateOrNull(input.sourceAsOf, "source date");
  return {
    id: recordRef,
    memberId: ownerId,
    issuerId,
    productFamilyId,
    applicantRole,
    status,
    appliedOn,
    sourceLabel,
    sourceEvidenceRef,
    sourceAsOf,
    entryBasis: "owner_entered",
  };
}

function provenance(input: VelocityRuleInput, capturedAt: string): Provenance | null {
  if (!input.sourceLabel || !input.sourceEvidenceRef || !input.sourceAsOf) return null;
  return {
    sourceId: `owner-source:${input.issuerId}`,
    evidenceRef: input.sourceEvidenceRef,
    capturedAt,
    asOf: input.sourceAsOf,
    effectiveFrom: input.effectiveFrom,
    effectiveTo: input.effectiveTo,
    verifiedAt: input.ownerConfirmedRule ? capturedAt : null,
    policyVersion: "owner-entered-velocity-rule-v1",
  };
}

function cleanUniqueArray<T extends string>(value: unknown, allowed: Set<T>, label: string): T[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > allowed.size) throw new TypeError(`Invalid ${label}`);
  const items = value.map((item) => enumValue(item, allowed, label));
  if (new Set(items).size !== items.length) throw new TypeError(`Duplicate ${label}`);
  return items;
}

export function buildVelocityAssessment(input: {
  recordRef: string;
  ownerId: string;
  now: string;
  asOf: unknown;
  ruleInput: Record<string, unknown>;
  coverageInput: Record<string, unknown>;
  applications: unknown[];
}): StoredEligibilityAssessment {
  if (!HEX_UUID.test(input.recordRef) || !HEX_UUID.test(input.ownerId) || !Number.isFinite(Date.parse(input.now))) throw new TypeError("Invalid assessment identity");
  const asOf = dateOrNull(input.asOf, "evaluation date");
  const rawRule = input.ruleInput;
  const issuerId = requiredSlug(rawRule.issuerId, "issuer");
  if (!Number.isInteger(rawRule.windowMonths) || Number(rawRule.windowMonths) < 1 || Number(rawRule.windowMonths) > 120) throw new TypeError("Invalid rule window");
  if (!Number.isInteger(rawRule.maximumApplications) || Number(rawRule.maximumApplications) < 0 || Number(rawRule.maximumApplications) > 100) throw new TypeError("Invalid rule limit");
  if (typeof rawRule.includeWindowStart !== "boolean" || typeof rawRule.ownerConfirmedRule !== "boolean") throw new TypeError("Invalid rule confirmation");
  const sourceLabel = optionalText(rawRule.sourceLabel);
  const sourceEvidenceRef = rawRule.sourceEvidenceRef === null || rawRule.sourceEvidenceRef === "" || rawRule.sourceEvidenceRef === undefined
    ? null
    : safeWalletSourceReference(rawRule.sourceEvidenceRef) ? rawRule.sourceEvidenceRef : (() => { throw new TypeError("Invalid rule source reference"); })();
  const sourceAsOf = dateOrNull(rawRule.sourceAsOf, "rule source date");
  const effectiveFrom = dateOrNull(rawRule.effectiveFrom, "rule start date");
  const effectiveTo = dateOrNull(rawRule.effectiveTo, "rule end date");
  if (effectiveFrom && effectiveTo && compareDates(effectiveFrom, effectiveTo) > 0) throw new TypeError("Reversed rule effective dates");
  const ruleData: VelocityRuleInput = {
    issuerId,
    windowMonths: Number(rawRule.windowMonths),
    maximumApplications: Number(rawRule.maximumApplications),
    countsStatuses: cleanUniqueArray(rawRule.countsStatuses, STATUSES, "counted status"),
    includeWindowStart: rawRule.includeWindowStart,
    includedApplicantRoles: cleanUniqueArray(rawRule.includedApplicantRoles, ROLES, "applicant role"),
    sourceLabel,
    sourceEvidenceRef,
    sourceAsOf,
    effectiveFrom,
    effectiveTo,
    ownerConfirmedRule: rawRule.ownerConfirmedRule,
  };
  const ruleProvenance = provenance(ruleData, input.now);
  const effective = asOf !== null && (!effectiveFrom || compareDates(asOf, effectiveFrom) >= 0) &&
    (!effectiveTo || compareDates(asOf, effectiveTo) <= 0);
  const sourceCurrent = sourceAsOf !== null && asOf !== null && compareDates(sourceAsOf, asOf) <= 0;
  const ruleStatus = !ruleProvenance ? "unknown" : !ruleData.ownerConfirmedRule ? "estimated" :
    asOf === null || !sourceAsOf || !sourceCurrent ? "unknown" : !effective ? "stale" : "confirmed";
  const rule: IssuerVelocityRule = {
    id: input.recordRef,
    issuerId,
    windowMonths: ruleData.windowMonths,
    maximumApplications: ruleData.maximumApplications,
    countsStatuses: ruleData.countsStatuses,
    includeWindowStart: ruleData.includeWindowStart,
    includedApplicantRoles: ruleData.includedApplicantRoles,
    status: ruleStatus,
    provenance: ruleProvenance,
  };

  const coverageData = input.coverageInput;
  const startsOn = dateOrNull(coverageData.startsOn, "history coverage start");
  const endsOn = dateOrNull(coverageData.endsOn, "history coverage end");
  if (typeof coverageData.ownerConfirmedComplete !== "boolean") throw new TypeError("Invalid history confirmation");
  const coverageSourceLabel = optionalText(coverageData.sourceLabel);
  const complete = coverageData.ownerConfirmedComplete && startsOn !== null && endsOn !== null && Boolean(coverageSourceLabel);
  const coverage: ApplicationCoverage = {
    status: complete ? "complete" : startsOn && endsOn ? "partial" : "unknown",
    startsOn,
    endsOn,
    sourceId: complete ? "owner-entered-history" : null,
  };

  const parsedApps: ApplicationRecord[] = [];
  let malformedApplication = false;
  for (const candidate of input.applications) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) { malformedApplication = true; continue; }
    const row = candidate as Record<string, unknown>;
    if (typeof row.id !== "string" || (row.recordRef !== undefined && row.recordRef !== row.id) || row.memberId !== input.ownerId || typeof row.issuerId !== "string" ||
        typeof row.productFamilyId !== "string" || !ROLES.has(row.applicantRole as ApplicantRole) ||
        !STATUSES.has(row.status as ApplicationStatus) || (row.appliedOn !== null && row.appliedOn !== undefined && (typeof row.appliedOn !== "string" || !isDateOnly(row.appliedOn)))) {
      malformedApplication = true;
      continue;
    }
    parsedApps.push(row as unknown as ApplicationRecord);
  }
  const result: EligibilityResult = malformedApplication
    ? { status: "unknown", countedApplications: null, remainingSlots: null, reason: "At least one private application record could not be validated", windowStart: null, windowEnd: asOf, provenance: rule.provenance }
    : evaluateVelocityEligibility({ memberId: input.ownerId, issuerId, asOf, rule, applications: parsedApps, coverage });
  return {
    id: input.recordRef,
    memberId: input.ownerId,
    issuerId,
    asOf,
    createdAt: input.now,
    rule,
    ruleSourceLabel: sourceLabel,
    coverage,
    coverageSourceLabel,
    applicationRefs: parsedApps.filter((application) => application.memberId === input.ownerId && application.issuerId === issuerId).map((application) => application.id).sort(),
    result,
    scope: "issuer_velocity_rule_only",
    ownerReviewRequired: true,
    externalApproval: "not_determined",
  };
}
