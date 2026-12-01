import { assessClosureReadiness, type ClosureObligation, type ClosureReadiness } from "./closure.ts";
import { compareDates, isDateOnly } from "./dates.ts";
import type { Provenance } from "./provenance.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SAFE_LABEL = /^[^\u0000-\u001f<>]{1,500}$/;
const ARTIFACT_REF = /^artifact:([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{12})$/i;
const OBLIGATION_KINDS = new Set(["bonus", "reward_balance", "benefit", "refund", "dispute", "payment", "reservation", "claim", "recurring_charge", "authorized_user"]);
const STATUSES = new Set(["open", "resolved", "unknown"]);
const EVIDENCE_STATUSES = new Set(["confirmed", "estimated", "stale", "unknown"]);

export const CLOSURE_OWNER_CONFIRMATION = "I reviewed these owner-entered terms and obligations. Family OS will not contact the issuer or close this account; I will complete any issuer request myself.";

export type ClosureSourceStatus = "confirmed" | "unknown" | "stale";
export type ClosureSourceInput = {
  status: ClosureSourceStatus;
  sourceLabel: string | null;
  sourceEvidenceRef: string | null;
  asOf: string | null;
  ownerConfirmed: boolean;
};

export type OwnerClosureObligationInput = ClosureObligation & {
  sourceLabel: string | null;
  sourceEvidenceRef: string | null;
  asOf: string | null;
  ownerConfirmed: boolean;
};

export type ClosureReview = {
  recordRef: string;
  accountRef: string;
  asOf: string;
  accountTerms: ClosureSourceInput;
  obligations: OwnerClosureObligationInput[];
  ownerConfirmation: { statement: typeof CLOSURE_OWNER_CONFIRMATION; confirmed: true } | null;
  provenance: Provenance | null;
  ownerReviewRequired: true;
  externalAction: "none";
  sourceCoverage: "owner_entered_only";
};

function textOrNull(value: unknown, maximum: number, label: string): string | null {
  if (value === null || value === "") return null;
  if (typeof value !== "string" || value.trim().length === 0 || value.trim().length > maximum || !SAFE_LABEL.test(value.trim())) throw new TypeError(`Invalid ${label}`);
  return value.trim();
}

function dateOrNull(value: unknown, label: string): string | null {
  if (value === null || value === "") return null;
  if (typeof value !== "string" || !isDateOnly(value)) throw new TypeError(`Invalid ${label}`);
  return value;
}

function safeEvidence(value: string | null): boolean {
  if (!value) return false;
  if (ARTIFACT_REF.test(value)) return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && Boolean(url.hostname) && !url.username && !url.password && !url.search && !url.hash;
  } catch { return false; }
}

function parseSource(value: unknown, asOf: string, now: string): { source: ClosureSourceInput; provenance: Provenance | null } {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Invalid account terms");
  const raw = value as Record<string, unknown>;
  if (Object.keys(raw).some((key) => !["status", "sourceLabel", "sourceEvidenceRef", "asOf", "ownerConfirmed"].includes(key)) ||
      !["confirmed", "unknown", "stale"].includes(String(raw.status)) || typeof raw.ownerConfirmed !== "boolean") throw new TypeError("Invalid account terms");
  const sourceLabel = textOrNull(raw.sourceLabel, 160, "terms source label");
  const sourceEvidenceRef = textOrNull(raw.sourceEvidenceRef, 500, "terms source reference");
  const sourceAsOf = dateOrNull(raw.asOf, "terms source date");
  if (sourceAsOf && compareDates(sourceAsOf, asOf) > 0) throw new TypeError("Terms source date is after the review date");
  const confirmed = raw.status === "confirmed" && raw.ownerConfirmed === true && Boolean(sourceLabel && sourceEvidenceRef && sourceAsOf && safeEvidence(sourceEvidenceRef));
  if (raw.status === "confirmed" && !confirmed) throw new TypeError("Confirmed account terms require an owner confirmation and dated source");
  const source: ClosureSourceInput = {
    status: raw.status as ClosureSourceStatus,
    sourceLabel,
    sourceEvidenceRef,
    asOf: sourceAsOf,
    ownerConfirmed: raw.ownerConfirmed,
  };
  const provenance = confirmed ? {
    sourceId: "owner-entered-account-terms",
    evidenceRef: sourceEvidenceRef!,
    capturedAt: now,
    asOf: sourceAsOf!,
    verifiedAt: now,
    policyVersion: "owner-entered-closure-terms-v1",
  } : null;
  return { source, provenance };
}

function parseObligation(value: unknown, reviewAsOf: string): OwnerClosureObligationInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Invalid closure obligation");
  const raw = value as Record<string, unknown>;
  const keys = ["id", "kind", "status", "evidenceStatus", "summary", "dueOn", "sourceLabel", "sourceEvidenceRef", "asOf", "ownerConfirmed"];
  if (Object.keys(raw).some((key) => !keys.includes(key)) || typeof raw.id !== "string" || !UUID.test(raw.id) ||
      typeof raw.kind !== "string" || !OBLIGATION_KINDS.has(raw.kind) || typeof raw.status !== "string" || !STATUSES.has(raw.status) ||
      typeof raw.evidenceStatus !== "string" || !EVIDENCE_STATUSES.has(raw.evidenceStatus) || typeof raw.ownerConfirmed !== "boolean") {
    throw new TypeError("Invalid closure obligation");
  }
  const summary = textOrNull(raw.summary, 500, "obligation summary");
  const dueOn = dateOrNull(raw.dueOn, "obligation due date");
  const sourceLabel = textOrNull(raw.sourceLabel, 160, "obligation source label");
  const sourceEvidenceRef = textOrNull(raw.sourceEvidenceRef, 500, "obligation source reference");
  const sourceAsOf = dateOrNull(raw.asOf, "obligation source date");
  if (!summary) throw new TypeError("Obligation summary is required");
  if (sourceAsOf && compareDates(sourceAsOf, reviewAsOf) > 0) throw new TypeError("Obligation source date is after the review date");
  const proven = raw.status === "resolved" && raw.evidenceStatus === "confirmed" && raw.ownerConfirmed === true &&
    Boolean(sourceLabel && sourceEvidenceRef && sourceAsOf && safeEvidence(sourceEvidenceRef));
  if (raw.status === "resolved" && !proven) throw new TypeError("Resolved obligations require owner-confirmed dated evidence");
  return {
    id: raw.id,
    kind: raw.kind as ClosureObligation["kind"],
    status: raw.status as ClosureObligation["status"],
    evidenceStatus: raw.evidenceStatus as ClosureObligation["evidenceStatus"],
    summary,
    dueOn,
    sourceLabel,
    sourceEvidenceRef,
    asOf: sourceAsOf,
    ownerConfirmed: raw.ownerConfirmed,
  };
}

export function buildClosureReview(input: {
  recordRef: string;
  accountRef: string;
  now: string;
  asOf: unknown;
  accountTerms: unknown;
  obligations: unknown;
  ownerConfirmation: unknown;
}): ClosureReview {
  if (!UUID.test(input.recordRef) || !UUID.test(input.accountRef) || !Number.isFinite(Date.parse(input.now))) throw new TypeError("Invalid closure review identity");
  if (typeof input.asOf !== "string" || !isDateOnly(input.asOf)) throw new TypeError("Invalid closure review date");
  if (compareDates(input.asOf, input.now.slice(0, 10)) > 0) throw new TypeError("Closure review date is after today");
  if (!Array.isArray(input.obligations) || input.obligations.length > 50) throw new TypeError("Invalid closure obligations");
  const source = parseSource(input.accountTerms, input.asOf, input.now);
  const obligations = input.obligations.map((item) => parseObligation(item, input.asOf as string));
  if (new Set(obligations.map((item) => item.id)).size !== obligations.length) throw new TypeError("Duplicate closure obligation ID");
  const ownerConfirmation = input.ownerConfirmation === CLOSURE_OWNER_CONFIRMATION
    ? { statement: CLOSURE_OWNER_CONFIRMATION as typeof CLOSURE_OWNER_CONFIRMATION, confirmed: true as const }
    : input.ownerConfirmation === null || input.ownerConfirmation === "" ? null
      : (() => { throw new TypeError("Owner confirmation text did not match"); })();
  return {
    recordRef: input.recordRef,
    accountRef: input.accountRef,
    asOf: input.asOf,
    accountTerms: source.source,
    obligations,
    ownerConfirmation,
    provenance: source.provenance,
    ownerReviewRequired: true,
    externalAction: "none",
    sourceCoverage: "owner_entered_only",
  };
}

export function closureReadiness(review: ClosureReview, systemObligations: ClosureObligation[]): ClosureReadiness {
  const readiness = assessClosureReadiness({
    obligations: [...review.obligations, ...systemObligations],
    accountSpecificTerms: review.accountTerms.status,
    provenance: review.provenance,
  });
  if (review.ownerConfirmation?.confirmed) return readiness;
  const ownerConfirmation = {
    id: "owner-confirmation",
    kind: "benefit" as const,
    status: "unknown" as const,
    evidenceStatus: "unknown" as const,
    summary: "Owner review confirmation is required before this checklist is ready for next steps",
    dueOn: null,
  };
  return { ...readiness, status: "blocked", blockers: [...readiness.blockers, ownerConfirmation] };
}
