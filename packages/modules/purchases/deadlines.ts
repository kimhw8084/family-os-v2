import type { DateOnly, DeadlineAuthority, DeadlineFact, DeadlineKind, ResolvedDeadline, ReturnEligibilityFact } from "./types.ts";

const AUTHORITY_PRIORITY: Record<DeadlineAuthority, number> = {
  merchant_authorization: 500,
  verified_exception: 400,
  item_policy: 300,
  seller_product_policy: 200,
  owner_assertion: 150,
  generic_guidance: 100,
};

export function isDateOnly(value: string): value is DateOnly {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function dateOrdinal(value: DateOnly): number {
  if (!isDateOnly(value)) throw new RangeError(`Invalid date-only value: ${value}`);
  const [year, month, day] = value.split("-").map(Number);
  return Math.trunc(Date.UTC(year, month - 1, day) / 86_400_000);
}

export function addCalendarDays(value: DateOnly, days: number): DateOnly {
  if (!Number.isSafeInteger(days)) throw new RangeError("Calendar day offset must be an integer");
  const next = new Date((dateOrdinal(value) + days) * 86_400_000);
  return next.toISOString().slice(0, 10) as DateOnly;
}

export function resolveDeadline(itemId: string, kind: DeadlineKind, facts: DeadlineFact[], purchaseDate: DateOnly | null): ResolvedDeadline {
  const matching = facts.filter((fact) => {
    if (fact.itemId !== itemId || fact.kind !== kind || !fact.scopeMatchesItem) return false;
    if (fact.evidence.effectiveFrom && purchaseDate && purchaseDate < fact.evidence.effectiveFrom) return false;
    if (fact.evidence.effectiveTo && purchaseDate && purchaseDate > fact.evidence.effectiveTo) return false;
    return fact.date == null || isDateOnly(fact.date);
  });
  if (!matching.length) return { itemId, kind, state: "unknown", date: null, dateBasis: null, timezone: null, evidenceIds: [], factIds: [], reason: "No applicable item-scoped deadline evidence" };
  const highest = Math.max(...matching.map((fact) => AUTHORITY_PRIORITY[fact.authority]));
  const winners = matching.filter((fact) => AUTHORITY_PRIORITY[fact.authority] === highest);
  const factsWithDates = winners.filter((fact) => fact.date != null);
  const dates = [...new Set(factsWithDates.map((fact) => fact.date!))];
  const evidenceIds = [...new Set(winners.map((fact) => fact.evidence.evidenceId))];
  const factIds = winners.map((fact) => fact.id).sort();
  if (dates.length > 1) return { itemId, kind, state: "disputed", date: null, dateBasis: null, timezone: null, evidenceIds, factIds, reason: "Top-priority applicable sources disagree" };
  const selected = factsWithDates[0];
  if (!selected) return { itemId, kind, state: "unknown", date: null, dateBasis: winners[0].dateBasis, timezone: winners[0].timezone, evidenceIds, factIds, reason: winners.map((fact) => fact.unknownReason).filter(Boolean).join("; ") || "Highest-priority source provides no exact date" };
  const status = selected.authority === "generic_guidance" || selected.authority === "owner_assertion"
    ? "estimated"
    : selected.evidence.status === "stale" ? "stale"
      : selected.evidence.status === "disputed" ? "disputed"
        : selected.evidence.status === "verified" ? "confirmed" : "estimated";
  return { itemId, kind, state: status, date: selected.date, dateBasis: selected.dateBasis, timezone: selected.timezone, evidenceIds, factIds, reason: status === "estimated" ? "Source is not item-specific verified evidence" : null };
}

export interface ExplicitWindowPolicy {
  itemId: string;
  startDate: DateOnly;
  startBasis: "purchase" | "delivery" | "authorization" | "merchant_commitment" | "other";
  exactOffsetDays: number;
  timezone: string | null;
  evidenceId: string;
  evidenceStatus: "verified" | "owner_asserted" | "unverified" | "stale" | "disputed";
  scopeMatchesItem: boolean;
}

/** Converts a documented exact offset only; it never supplies a generic return window. */
export function deadlineFromExplicitPolicy(policy: ExplicitWindowPolicy, kind: DeadlineKind): ResolvedDeadline {
  if (!policy.scopeMatchesItem) return { itemId: policy.itemId, kind, state: "unknown", date: null, dateBasis: policy.startBasis, timezone: policy.timezone, evidenceIds: [policy.evidenceId], factIds: [], reason: "Policy does not match this item" };
  if (!Number.isSafeInteger(policy.exactOffsetDays)) throw new RangeError("Policy must provide an exact documented calendar-day offset");
  const date = addCalendarDays(policy.startDate, policy.exactOffsetDays);
  const state = policy.evidenceStatus === "verified" ? "confirmed" : policy.evidenceStatus === "stale" ? "stale" : policy.evidenceStatus === "disputed" ? "disputed" : "estimated";
  return { itemId: policy.itemId, kind, state, date, dateBasis: policy.startBasis, timezone: policy.timezone, evidenceIds: [policy.evidenceId], factIds: [], reason: state === "confirmed" ? null : "Policy evidence is not current verified item evidence" };
}

export function internalActionDate(deadline: ResolvedDeadline, bufferDays: number): DateOnly | null {
  if (!Number.isSafeInteger(bufferDays) || bufferDays < 0) throw new RangeError("Internal buffer must be a nonnegative integer");
  return deadline.date == null ? null : addCalendarDays(deadline.date, -bufferDays);
}

export function resolveReturnEligibility(itemId: string, facts: ReturnEligibilityFact[]): { state: "eligible" | "ineligible" | "unknown" | "estimated" | "stale" | "disputed"; evidenceIds: string[]; reason: string | null } {
  const applicable = facts.filter((fact) => fact.itemId === itemId && fact.exactItemScope);
  if (!applicable.length) return { state: "unknown", evidenceIds: [], reason: "No item-specific return eligibility evidence" };
  const best = applicable.filter((fact) => fact.evidence.status === "verified");
  if (!best.length) {
    const estimated = applicable.find((fact) => fact.state === "estimated") || applicable[0];
    return { state: "estimated", evidenceIds: applicable.map((fact) => fact.evidence.evidenceId), reason: estimated?.reason || "Eligibility evidence is not verified" };
  }
  const states = [...new Set(best.map((fact) => fact.state))];
  if (states.length > 1) return { state: "disputed", evidenceIds: best.map((fact) => fact.evidence.evidenceId), reason: "Verified item-specific eligibility sources disagree" };
  const state = best[0].state;
  return { state, evidenceIds: best.map((fact) => fact.evidence.evidenceId), reason: state === "eligible" || state === "ineligible" ? null : best[0].reason };
}
