import { compareDates, isDateOnly, type DateOnly } from "./dates.ts";
import type { Money } from "./money.ts";
import { addMinorUnits, money } from "./money.ts";
import type { Provenance } from "./provenance.ts";

export interface BonusContract {
  id: string;
  currency: string;
  thresholdMinor: number | null;
  startsOn: DateOnly | null;
  endsOn: DateOnly | null;
  status: "confirmed" | "estimated" | "stale" | "unknown";
  provenance: Provenance | null;
}

export interface QualifyingActivity {
  sourceIdentity: string;
  date: DateOnly | null;
  amountMinor: number;
  currency: string;
  kind: "purchase" | "refund" | "fee" | "cash_advance" | "reversal";
  posting: "posted" | "pending" | "reversed";
  eligibility: "confirmed_eligible" | "confirmed_ineligible" | "unknown";
  originalPurchaseIdentity?: string | null;
}

export interface PlannedReturn {
  id: string;
  amount: Money;
  state: "planned" | "cancelled" | "posted";
}

export interface BonusProgress {
  status: "unknown" | "active" | "threshold_reached";
  confirmedSpend: Money | null;
  pendingSpend: Money | null;
  unresolvedActivityMinor: number | null;
  projectedSpendAfterPlannedReturns: Money | null;
  threshold: Money | null;
  remainingConfirmed: Money | null;
  projectedShortfall: Money | null;
  explanation: string;
}

function blankProgress(status: "unknown", explanation: string): BonusProgress {
  return {
    status,
    confirmedSpend: null,
    pendingSpend: null,
    unresolvedActivityMinor: null,
    projectedSpendAfterPlannedReturns: null,
    threshold: null,
    remainingConfirmed: null,
    projectedShortfall: null,
    explanation,
  };
}

export function computeBonusProgress(input: {
  contract: BonusContract;
  activity: QualifyingActivity[];
  plannedReturns?: PlannedReturn[];
}): BonusProgress {
  const { contract } = input;
  if (contract.status !== "confirmed" || contract.provenance == null || contract.thresholdMinor == null) {
    return blankProgress("unknown", "Bonus terms or minimum spend are not confirmed");
  }
  if (!Number.isSafeInteger(contract.thresholdMinor) || contract.thresholdMinor < 0 || !contract.startsOn || !contract.endsOn || !isDateOnly(contract.startsOn) || !isDateOnly(contract.endsOn) || compareDates(contract.startsOn, contract.endsOn) > 0) {
    return blankProgress("unknown", "Bonus contract is invalid");
  }
  const bySource = new Map<string, QualifyingActivity>();
  for (const entry of input.activity) {
    if (!entry.sourceIdentity) throw new Error("Source transaction identity is required");
    const previous = bySource.get(entry.sourceIdentity);
    if (previous && (
      previous.date !== entry.date || previous.amountMinor !== entry.amountMinor || previous.currency !== entry.currency ||
      previous.kind !== entry.kind || previous.posting !== entry.posting || previous.eligibility !== entry.eligibility ||
      (previous.originalPurchaseIdentity ?? null) !== (entry.originalPurchaseIdentity ?? null)
    )) throw new Error(`Conflicting duplicate source activity: ${entry.sourceIdentity}`);
    bySource.set(entry.sourceIdentity, entry);
  }
  let confirmed = 0;
  let pending = 0;
  let unresolved = 0;
  for (const entry of bySource.values()) {
    if (entry.currency !== contract.currency) throw new Error("Bonus activity currency does not match offer currency");
    if (!Number.isSafeInteger(entry.amountMinor)) throw new Error("Bonus activity must use integer minor units");
    if ((entry.kind === "purchase" && entry.amountMinor < 0) || (entry.kind === "refund" && entry.amountMinor > 0)) {
      throw new Error("Purchases must be non-negative and refunds must reduce qualifying spend");
    }
    if (!entry.date || !isDateOnly(entry.date)) {
      if (entry.kind !== "fee" && entry.kind !== "cash_advance" && entry.posting !== "reversed" && entry.eligibility !== "confirmed_ineligible") unresolved = addMinorUnits(unresolved, Math.abs(entry.amountMinor));
      continue;
    }
    const withinWindow = compareDates(entry.date, contract.startsOn) >= 0 && compareDates(entry.date, contract.endsOn) <= 0;
    const originalPurchase = (entry.kind === "refund" || entry.kind === "reversal") && entry.originalPurchaseIdentity
      ? bySource.get(entry.originalPurchaseIdentity) : null;
    const linkedRefundToWindowPurchase = entry.kind === "refund" && originalPurchase?.kind === "purchase" &&
      originalPurchase.currency === contract.currency && originalPurchase.date !== null && isDateOnly(originalPurchase.date) &&
      originalPurchase.date >= contract.startsOn && originalPurchase.date <= contract.endsOn &&
      compareDates(entry.date, originalPurchase.date) >= 0;
    const reducesInWindowPurchase = linkedRefundToWindowPurchase && compareDates(entry.date, contract.endsOn) > 0 &&
      originalPurchase?.posting === "posted" && originalPurchase.eligibility === "confirmed_eligible" &&
      originalPurchase.date !== null && isDateOnly(originalPurchase.date) &&
      compareDates(originalPurchase.date, contract.startsOn) >= 0 && compareDates(originalPurchase.date, contract.endsOn) <= 0 &&
      compareDates(entry.date, originalPurchase.date) >= 0;
    if (!withinWindow && !linkedRefundToWindowPurchase) continue;
    if (entry.kind === "fee" || entry.kind === "cash_advance" || entry.posting === "reversed" || entry.eligibility === "confirmed_ineligible") continue;
    if (entry.eligibility === "unknown") {
      unresolved = addMinorUnits(unresolved, Math.abs(entry.amountMinor));
      continue;
    }
    // A post-window refund is relevant because it points to a qualifying
    // purchase, but it changes confirmed spend only after both sides have
    // owner-confirmed eligible treatment.
    if (!withinWindow && !reducesInWindowPurchase) continue;
    if (entry.posting === "pending") pending = addMinorUnits(pending, entry.amountMinor);
    else confirmed = addMinorUnits(confirmed, entry.amountMinor);
  }
  const confirmedSpend = Math.max(0, confirmed);
  const pendingSpend = Math.max(0, pending);
  const planned = (input.plannedReturns ?? []).filter((item) => item.state === "planned");
  const plannedIds = new Set<string>();
  let projected = confirmedSpend;
  for (const item of planned) {
    if (item.amount.currency !== contract.currency) throw new Error("Planned return currency does not match offer currency");
    if (!item.id || plannedIds.has(item.id)) throw new Error("Planned return IDs must be non-empty and unique");
    if (!Number.isSafeInteger(item.amount.minor) || item.amount.minor <= 0) throw new Error("Planned return amount must be positive minor units");
    plannedIds.add(item.id);
    projected -= item.amount.minor;
  }
  projected = Math.max(0, projected);
  const remaining = Math.max(0, contract.thresholdMinor - confirmedSpend);
  const projectedShortfall = Math.max(0, contract.thresholdMinor - projected);
  return {
    status: confirmedSpend >= contract.thresholdMinor ? "threshold_reached" : "active",
    confirmedSpend: money(confirmedSpend, contract.currency),
    pendingSpend: money(pendingSpend, contract.currency),
    unresolvedActivityMinor: unresolved,
    projectedSpendAfterPlannedReturns: money(projected, contract.currency),
    threshold: money(contract.thresholdMinor, contract.currency),
    remainingConfirmed: money(remaining, contract.currency),
    projectedShortfall: money(projectedShortfall, contract.currency),
    explanation: planned.length ? "Planned returns affect the projection only; confirmed posted spend is unchanged" : "Confirmed spend includes only posted eligible activity",
  };
}

