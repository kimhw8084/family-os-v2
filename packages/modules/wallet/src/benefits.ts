import { benefitPeriod, compareDates, isDateOnly, type Cadence, type DateOnly, type Period } from "./dates.ts";
import type { Money } from "./money.ts";
import { addMinorUnits, money } from "./money.ts";
import type { Provenance, Sourced } from "./provenance.ts";

export interface BenefitRule {
  id: string;
  accountId: string;
  currency: string;
  capMinor: number | null;
  cadence: Cadence | null;
  timezone: string | null;
  anniversaryAnchor: DateOnly | null;
  effectiveFrom: DateOnly | null;
  effectiveTo: DateOnly | null;
  scope: "account" | "eligible_party";
  enrollmentRequired: boolean;
  status: "confirmed" | "estimated" | "stale" | "unknown" | "disputed";
  provenance: Provenance | Provenance[] | null;
}

export interface BenefitUse {
  eventIdentity: string;
  accountId: string;
  benefitId: string;
  periodKey: string | null;
  date: DateOnly | null;
  amountMinor: number;
  currency: string;
  subjectMemberId: string | null;
  posting: "posted" | "pending";
  reversalOf?: string | null;
  evidence: "confirmed" | "estimated" | "stale" | "unknown" | "disputed";
}

export interface BenefitBalance {
  status: "available" | "partial" | "consumed" | "expired" | "inactive" | "unknown";
  period: Period | null;
  cap: Money | null;
  confirmedUsed: Money | null;
  pendingUsed: Money | null;
  unresolvedUsage: Money | null;
  confirmedRemaining: Money | null;
  expectedRemainingAfterPending: Money | null;
  overage: Money | null;
  reason: string | null;
}

export function currentBenefitBalance(input: {
  rule: BenefitRule;
  asOf: DateOnly;
  memberId?: string | null;
  enrollment: Sourced<boolean>;
  uses: BenefitUse[];
}): BenefitBalance {
  const { rule, asOf } = input;
  const empty = (reason: string, status: BenefitBalance["status"] = "unknown"): BenefitBalance => ({
    status,
    period: null,
    cap: null,
    confirmedUsed: null,
    pendingUsed: null,
    unresolvedUsage: null,
    confirmedRemaining: null,
    expectedRemainingAfterPending: null,
    overage: null,
    reason,
  });
  if (rule.status !== "confirmed" || !rule.provenance || rule.capMinor == null) return empty("Benefit allowance or source terms are not confirmed");
  if (!Number.isSafeInteger(rule.capMinor) || rule.capMinor < 0) return empty("Benefit allowance is invalid");
  if (rule.scope === "eligible_party" && !input.memberId) return empty("Member identity is required for this party-specific benefit");
  if ((rule.effectiveFrom && !isDateOnly(rule.effectiveFrom)) || (rule.effectiveTo && !isDateOnly(rule.effectiveTo))) return empty("Benefit effective dates are invalid");
  if ((rule.effectiveFrom && compareDates(asOf, rule.effectiveFrom) < 0) || (rule.effectiveTo && compareDates(asOf, rule.effectiveTo) > 0)) return empty("Benefit terms are not effective on this date", "inactive");
  if (rule.enrollmentRequired && input.enrollment.status !== "confirmed") return empty("Enrollment state is not confirmed");
  if (rule.enrollmentRequired && input.enrollment.value === false) return empty("Benefit is not enrolled", "inactive");
  const current = benefitPeriod({ asOf, cadence: rule.cadence, timezone: rule.timezone, anchor: rule.anniversaryAnchor });
  if (current.status !== "known") return empty(current.reason);
  const period = current.period;
  const matching = input.uses.filter((use) => use.accountId === rule.accountId && use.benefitId === rule.id &&
    (rule.scope === "account" || use.subjectMemberId === input.memberId));
  const byIdentity = new Map<string, BenefitUse>();
  for (const use of matching) {
    if (!use.eventIdentity) throw new Error("Benefit event identity is required");
    if (use.currency !== rule.currency) throw new Error("Benefit use currency does not match its allowance");
    if (!Number.isSafeInteger(use.amountMinor)) throw new Error("Benefit use must use integer minor units");
    if (use.reversalOf && (use.amountMinor >= 0 || use.posting !== "posted")) throw new Error("A confirmed use reversal must be a posted negative amount linked to its original event");
    if (!use.reversalOf && use.amountMinor <= 0) throw new Error("Benefit consumption must be positive; negative use requires a linked reversal");
    const previous = byIdentity.get(use.eventIdentity);
    if (previous) {
      const same = previous.amountMinor === use.amountMinor && previous.posting === use.posting && previous.evidence === use.evidence && previous.date === use.date && (previous.reversalOf ?? null) === (use.reversalOf ?? null);
      if (!same) throw new Error(`Conflicting duplicate benefit event: ${use.eventIdentity}`);
      continue;
    }
    byIdentity.set(use.eventIdentity, use);
  }
  for (const use of byIdentity.values()) {
    if (!use.reversalOf) continue;
    const original = byIdentity.get(use.reversalOf);
    if (!original || original.reversalOf || original.posting !== "posted" || original.evidence !== "confirmed" || original.amountMinor <= 0 || original.currency !== use.currency) {
      throw new Error("Benefit reversal must reference a matching posted consumption in the same period");
    }
    if (original.date && use.date && isDateOnly(original.date) && isDateOnly(use.date)) {
      const originalPeriod = benefitPeriod({ asOf: original.date, cadence: rule.cadence, timezone: rule.timezone, anchor: rule.anniversaryAnchor });
      const reversalPeriod = benefitPeriod({ asOf: use.date, cadence: rule.cadence, timezone: rule.timezone, anchor: rule.anniversaryAnchor });
      if (originalPeriod.status !== "known" || reversalPeriod.status !== "known" || originalPeriod.period.key !== reversalPeriod.period.key) {
        throw new Error("Benefit reversal must be in the same allowance period as its original use");
      }
    }
    const reversedTotal = [...byIdentity.values()].filter((candidate) => candidate.reversalOf === original.eventIdentity).reduce((sum, candidate) => addMinorUnits(sum, Math.abs(candidate.amountMinor)), 0);
    if (reversedTotal > original.amountMinor) throw new Error("Benefit reversals exceed original consumption");
  }
  let confirmed = 0;
  let pending = 0;
  let unresolved = 0;
  for (const use of byIdentity.values()) {
    if (!use.date || !isDateOnly(use.date)) {
      unresolved = addMinorUnits(unresolved, Math.abs(use.amountMinor));
      continue;
    }
    const usePeriod = benefitPeriod({ asOf: use.date, cadence: rule.cadence, timezone: rule.timezone, anchor: rule.anniversaryAnchor });
    if (usePeriod.status !== "known") {
      unresolved = addMinorUnits(unresolved, Math.abs(use.amountMinor));
      continue;
    }
    if (use.periodKey && use.periodKey !== usePeriod.period.key) {
      unresolved = addMinorUnits(unresolved, Math.abs(use.amountMinor));
      continue;
    }
    if (usePeriod.period.key !== period.key) continue;
    if (use.evidence !== "confirmed") {
      unresolved += Math.abs(use.amountMinor);
      continue;
    }
    if (use.posting === "pending") pending = addMinorUnits(pending, use.amountMinor);
    else confirmed = addMinorUnits(confirmed, use.amountMinor);
  }
  const confirmedNet = Math.max(0, confirmed);
  const remaining = Math.max(0, rule.capMinor - confirmedNet);
  const projectedRemaining = Math.max(0, remaining - pending);
  const status: BenefitBalance["status"] = remaining === 0 ? "consumed" : confirmedNet > 0 ? "partial" : "available";
  return {
    status,
    period,
    cap: money(rule.capMinor, rule.currency),
    confirmedUsed: money(confirmedNet, rule.currency),
    pendingUsed: money(pending, rule.currency),
    unresolvedUsage: money(unresolved, rule.currency),
    confirmedRemaining: money(remaining, rule.currency),
    expectedRemainingAfterPending: money(projectedRemaining, rule.currency),
    overage: money(Math.max(0, confirmedNet - rule.capMinor), rule.currency),
    reason: unresolved ? "Some usage evidence is unresolved and is not counted as confirmed" : null,
  };
}

