import { isDateOnly } from "./dates.ts";
import { addMinorUnits } from "./money.ts";

export type LedgerKind =
  | "cash_bonus"
  | "actual_statement_credit"
  | "realized_redemption"
  | "realized_saving"
  | "claim_recovery"
  | "annual_fee"
  | "interest"
  | "late_fee"
  | "incremental_cost"
  | "purchase_principal"
  | "refund_principal"
  | "noncash_credit"
  | "unredeemed_reward_estimate"
  | "avoided_loss_estimate"
  | "cashback_inventory"
  | "transfer_inventory";

export interface LedgerEntry {
  id: string;
  economicKey: string;
  sourceIdentity: string;
  accountId: string | null;
  memberId: string;
  kind: LedgerKind;
  amountMinor: number;
  currency: string;
  status: "posted" | "pending" | "estimated";
  reversalOf: string | null;
  date: string | null;
}

export interface LedgerSummary {
  realizedNetGainMinor: number;
  cashFlowMinor: number;
  refundPrincipalMinor: number;
  noncashCreditMinor: number;
  unredeemedEstimateMinor: number;
  avoidedLossEstimateMinor: number;
  currency: string;
}

const REALIZED_GAIN = new Set<LedgerKind>(["cash_bonus", "actual_statement_credit", "realized_redemption", "realized_saving", "claim_recovery"]);
const REALIZED_COST = new Set<LedgerKind>(["annual_fee", "interest", "late_fee", "incremental_cost"]);

export function validateLedger(entries: LedgerEntry[]): void {
  const ids = new Set<string>();
  const economicKeys = new Set<string>();
  for (const entry of entries) {
    if (!entry.id || !entry.economicKey || !entry.sourceIdentity) throw new Error("Ledger identity, economic key, and source identity are required");
    if (ids.has(entry.id)) throw new Error(`Duplicate ledger entry ID: ${entry.id}`);
    ids.add(entry.id);
    if (entry.status === "posted") {
      if (economicKeys.has(entry.economicKey)) throw new Error(`Duplicate posted economic component: ${entry.economicKey}`);
      economicKeys.add(entry.economicKey);
    }
    if (!entry.memberId || !Number.isSafeInteger(entry.amountMinor) || !/^[A-Z]{3}$/.test(entry.currency) || (entry.date !== null && !isDateOnly(entry.date))) throw new Error("Ledger member, amount, currency, or date is invalid");
    if (entry.reversalOf && !entry.reversalOf.trim()) throw new Error("Reversal reference cannot be empty");
    if (entry.reversalOf && entry.status !== "posted") throw new Error("A reversal must be posted before it affects the ledger");
  }
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  for (const entry of entries) {
    if (!entry.reversalOf) continue;
    const original = byId.get(entry.reversalOf);
    if (!original || original.id === entry.id || original.reversalOf || original.status !== "posted") throw new Error("Reversal must reference an original posted ledger entry");
    if (entry.kind !== original.kind || entry.currency !== original.currency || entry.amountMinor === 0 || Math.sign(entry.amountMinor) === Math.sign(original.amountMinor)) {
      throw new Error("Reversal must have the same kind/currency and an opposite signed amount");
    }
    const alreadyReversed = entries.filter((candidate) => candidate.reversalOf === original.id && candidate.status === "posted").reduce((sum, candidate) => addMinorUnits(sum, Math.abs(candidate.amountMinor)), 0);
    if (alreadyReversed > Math.abs(original.amountMinor)) throw new Error("Cumulative reversal exceeds original ledger amount");
  }
}

/** Ordinary returned purchase principal and unredeemed estimates never count as profit. */
export function summarizeLedger(entries: LedgerEntry[], currency: string): LedgerSummary {
  validateLedger(entries);
  const selected = entries.filter((entry) => entry.currency === currency);
  const realizedNetGainMinor = selected
    .filter((entry) => entry.status === "posted" && (REALIZED_GAIN.has(entry.kind) || REALIZED_COST.has(entry.kind)))
    .reduce((sum, entry) => addMinorUnits(sum, entry.amountMinor), 0);
  const cashFlowMinor = selected
    .filter((entry) => entry.status === "posted" && !["noncash_credit", "unredeemed_reward_estimate", "avoided_loss_estimate", "cashback_inventory", "transfer_inventory"].includes(entry.kind))
    .reduce((sum, entry) => addMinorUnits(sum, entry.amountMinor), 0);
  return {
    realizedNetGainMinor,
    cashFlowMinor,
    refundPrincipalMinor: selected.filter((entry) => entry.status === "posted" && entry.kind === "refund_principal").reduce((sum, entry) => addMinorUnits(sum, entry.amountMinor), 0),
    noncashCreditMinor: selected.filter((entry) => entry.status === "posted" && entry.kind === "noncash_credit").reduce((sum, entry) => addMinorUnits(sum, entry.amountMinor), 0),
    unredeemedEstimateMinor: selected.filter((entry) => entry.kind === "unredeemed_reward_estimate" || entry.kind === "cashback_inventory").reduce((sum, entry) => addMinorUnits(sum, entry.amountMinor), 0),
    avoidedLossEstimateMinor: selected.filter((entry) => entry.kind === "avoided_loss_estimate").reduce((sum, entry) => addMinorUnits(sum, entry.amountMinor), 0),
    currency,
  };
}

