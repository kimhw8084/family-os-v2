import type { Provenance } from "./provenance.ts";

export type ClosureObligationKind = "bonus" | "reward_balance" | "benefit" | "refund" | "dispute" | "payment" | "reservation" | "claim" | "recurring_charge" | "authorized_user";

export interface ClosureObligation {
  id: string;
  kind: ClosureObligationKind;
  status: "open" | "resolved" | "unknown";
  evidenceStatus: "confirmed" | "estimated" | "stale" | "unknown";
  summary: string;
  dueOn: string | null;
}

export interface ClosureReadiness {
  status: "blocked" | "ready_for_owner_review";
  blockers: ClosureObligation[];
  externalActionRequired: true;
  provenance: Provenance | null;
}

/** This produces a checklist only; it never changes account lifecycle or contacts an issuer. */
export function assessClosureReadiness(input: {
  obligations: ClosureObligation[];
  accountSpecificTerms: "confirmed" | "unknown" | "stale";
  provenance: Provenance | null;
}): ClosureReadiness {
  const unresolved = input.obligations.filter((item) => item.status !== "resolved" || item.evidenceStatus !== "confirmed");
  const blockers = [...unresolved];
  if (input.accountSpecificTerms !== "confirmed" || !input.provenance) {
    blockers.push({
      id: "account-terms",
      kind: "benefit",
      status: "unknown",
      evidenceStatus: input.accountSpecificTerms === "stale" ? "stale" : "unknown",
      summary: "Account-specific closure and fee terms are not confirmed",
      dueOn: null,
    });
  }
  return {
    status: blockers.length ? "blocked" : "ready_for_owner_review",
    blockers,
    externalActionRequired: true,
    provenance: input.provenance,
  };
}

export function confirmedClosedAccount(current: "active" | "closure_review", evidence: { externalConfirmationId: string; observedAt: string; provenance: Provenance } | null): "closed" | "closure_review" {
  if (current !== "closure_review") throw new Error("Account must be in closure review before recording closure confirmation");
  if (!evidence?.externalConfirmationId || !evidence.observedAt || !evidence.provenance) return "closure_review";
  return "closed";
}

