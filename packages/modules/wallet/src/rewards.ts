import type { Provenance } from "./provenance.ts";

export interface RewardBalance {
  programId: string;
  memberId: string;
  unit: "points" | "miles" | "cashback" | "certificate";
  available: string | null;
  pending: string | null;
  scale: number;
  asOf: string | null;
  status: "confirmed" | "estimated" | "stale" | "unknown" | "disputed";
  provenance: Provenance | null;
}

export function partitionRewardBalances(balances: RewardBalance[]): Record<RewardBalance["unit"], RewardBalance[]> {
  const result: Record<RewardBalance["unit"], RewardBalance[]> = { points: [], miles: [], cashback: [], certificate: [] };
  for (const balance of balances) result[balance.unit].push(balance);
  for (const values of Object.values(result)) values.sort((a, b) => a.memberId.localeCompare(b.memberId) || a.programId.localeCompare(b.programId));
  return result;
}

export type RedemptionValue =
  | { status: "known"; netCents: bigint; points: bigint; pointScale: number; centsPerPoint: string; provenance: Provenance }
  | { status: "unknown"; reason: string };

export function realizedCentsPerPoint(input: {
  cashAvoidedCents: bigint;
  incrementalFeesCents: bigint;
  pointsRedeemed: bigint;
  provenance: Provenance | null;
  evidenceStatus: "confirmed" | "estimated" | "stale" | "unknown";
  decimals?: number;
  pointsScale?: number;
}): RedemptionValue {
  if (input.evidenceStatus !== "confirmed" || !input.provenance) return { status: "unknown", reason: "Redemption price evidence is not confirmed" };
  if (input.pointsRedeemed <= 0n || input.cashAvoidedCents < 0n || input.incrementalFeesCents < 0n) return { status: "unknown", reason: "Redemption values are invalid" };
  const netCents = input.cashAvoidedCents - input.incrementalFeesCents;
  if (netCents <= 0n) return { status: "unknown", reason: "Net cash avoided is not positive after incremental fees" };
  const decimals = input.decimals ?? 6;
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 12) throw new Error("Unsupported display precision");
  const pointsScale = input.pointsScale ?? 0;
  if (!Number.isInteger(pointsScale) || pointsScale < 0 || pointsScale > 12) throw new Error("Unsupported points precision");
  const factor = 10n ** BigInt(decimals + pointsScale);
  const rounded = (netCents * factor * 2n + input.pointsRedeemed) / (2n * input.pointsRedeemed);
  const whole = rounded / factor;
  const fractional = (rounded % factor).toString().padStart(decimals, "0");
  return { status: "known", netCents, points: input.pointsRedeemed, pointScale: pointsScale, centsPerPoint: decimals ? `${whole}.${fractional}` : `${whole}`, provenance: input.provenance };
}

export interface TransferRecord {
  id: string;
  fromProgramId: string;
  toProgramId: string;
  amount: string;
  scale: number;
  feeMinor: number | null;
  status: "prepared" | "owner_confirmed" | "posted" | "reversed";
  sourceIdentity: string;
}

/** A posted transfer is inventory movement, not an additional reward earned. */
export function validateTransfer(input: TransferRecord): { valid: boolean; reason: string | null } {
  if (!input.id || !input.sourceIdentity || input.fromProgramId === input.toProgramId) return { valid: false, reason: "Transfer identity and distinct programs are required" };
  if (!Number.isInteger(input.scale) || input.scale < 0 || input.scale > 12 || !decimalFitsScale(input.amount, input.scale)) return { valid: false, reason: "Transfer amount must be exact non-negative decimal units" };
  if (input.feeMinor !== null && (!Number.isSafeInteger(input.feeMinor) || input.feeMinor < 0)) return { valid: false, reason: "Transfer fee must be non-negative minor units" };
  return { valid: true, reason: null };
}

function decimalFitsScale(value: string, scale: number): boolean {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value);
  return Boolean(match && (match[2] ?? "").length <= scale);
}

