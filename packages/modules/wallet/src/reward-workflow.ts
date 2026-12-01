import { isDateOnly } from "./dates.ts";
import { realizedCentsPerPoint, validateTransfer, type RedemptionValue, type RewardBalance, type TransferRecord } from "./rewards.ts";
import type { EvidenceStatus, Provenance } from "./provenance.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CATEGORIES = new Set(["bank", "airline", "hotel", "merchant", "other"]);
const UNITS = new Set(["points", "miles", "cashback", "certificate"]);
const STATES = new Set<EvidenceStatus>(["confirmed", "estimated", "stale", "unknown", "disputed"]);
const REWARD_PROGRAM_VERSION = "wallet-reward-owner-record-v1";

export type RewardCategory = "bank" | "airline" | "hotel" | "merchant" | "other";
export type RewardUnit = RewardBalance["unit"];

export interface WalletRewardProgram {
  id: string;
  memberId: string;
  programName: string;
  category: RewardCategory;
  unit: RewardUnit;
  scale: number;
  currency: "USD" | null;
  membershipId: string | null;
  status: EvidenceStatus;
  sourceEvidenceRef: string | null;
  sourceLabel: string | null;
  sourceAsOf: string | null;
  provenance: Provenance | null;
}

export interface WalletRewardBalance extends RewardBalance {
  id: string;
  currency: string | null;
  expiresOn: string | null;
  sourceEvidenceRef: string | null;
  sourceLabel: string | null;
}

export interface WalletRewardRedemption {
  id: string;
  memberId: string;
  programId: string;
  programName: string;
  unit: "points" | "miles";
  unitsRedeemed: string | null;
  scale: number;
  cashAvoidedCents: string | null;
  incrementalFeesCents: string | null;
  netCents: string | null;
  redemptionDate: string;
  status: EvidenceStatus;
  provenance: Provenance | null;
  sourceEvidenceRef: string | null;
  sourceLabel: string | null;
  sourceAsOf: string | null;
  ownerConfirmedRedemption: boolean;
  valuation: { status: "known"; centsPerPoint: string } | { status: "unknown"; reason: string };
}

export interface WalletRewardEarningEvent {
  id: string;
  eventKind: "purchase_earning";
  memberId: string;
  programId: string;
  programName: string;
  unit: "points" | "miles" | "cashback";
  scale: number;
  originalPurchaseActivityRef: string;
  purchaseAmountMinor: number;
  currency: "USD";
  unitsEarned: string;
  rateNumeratorSubunits: string;
  rateDenominatorMinor: number;
  roundingMode: "floor" | "half_up";
  termsStatus: "confirmed";
  ownerConfirmedTerms: true;
  sourceEvidenceRef: string;
  sourceLabel: string;
  sourceAsOf: string;
  provenance: Provenance;
}

export interface WalletRewardTransfer extends TransferRecord {
  fromProgramRef: string;
  toProgramRef: string;
  memberId: string;
  feeState: "owner_reported" | "unknown";
  planNote: string | null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype);
}

function exactKeys(value: Record<string, unknown>, allowed: string[], label: string): void {
  if (Object.keys(value).some((key) => !allowed.includes(key))) throw new TypeError(`Unexpected ${label} field`);
}

function requiredText(value: unknown, name: string, maxLength: number): string {
  if (typeof value !== "string" || value.trim().length === 0 || value.trim().length > maxLength) throw new TypeError(`${name}_invalid`);
  return value.trim();
}

function optionalText(value: unknown, name: string, maxLength: number): string | null {
  if (value === null || value === "") return null;
  if (typeof value !== "string" || value.trim().length === 0 || value.trim().length > maxLength) throw new TypeError(`${name}_invalid`);
  return value.trim();
}

function optionalDate(value: unknown, name: string): string | null {
  if (value === null || value === "") return null;
  if (typeof value !== "string" || !isDateOnly(value)) throw new TypeError(`${name}_invalid`);
  return value;
}

function optionalEvidenceRef(value: unknown): string | null {
  if (value === null || value === "") return null;
  if (typeof value !== "string" || !UUID.test(value)) throw new TypeError("source_evidence_invalid");
  return value;
}

function requiredBoolean(value: unknown, name: string): boolean {
  if (typeof value !== "boolean") throw new TypeError(`${name}_invalid`);
  return value;
}

function evidenceStatus(value: unknown): EvidenceStatus {
  if (typeof value !== "string" || !STATES.has(value as EvidenceStatus)) throw new TypeError("evidence_state_invalid");
  return value as EvidenceStatus;
}

function makeProvenance(evidenceRef: string, asOf: string, now: string): Provenance {
  return {
    sourceId: "owner-private-reward-evidence",
    evidenceRef,
    capturedAt: now,
    asOf,
    verifiedAt: now,
    policyVersion: REWARD_PROGRAM_VERSION,
  };
}

/** Convert a decimal reward quantity into integer subunits without floating point. */
export function rewardUnitsToInteger(value: string, scale: number): bigint {
  if (!Number.isInteger(scale) || scale < 0 || scale > 12) throw new TypeError("reward_scale_invalid");
  if (typeof value !== "string" || value.length > 40) throw new TypeError("reward_amount_invalid");
  const match = /^(0|[1-9]\d*)(?:\.(\d+))?$/.exec(value.trim());
  if (!match || (match[2] ?? "").length > scale) throw new TypeError("reward_amount_invalid");
  const factor = 10n ** BigInt(scale);
  const fraction = BigInt(((match[2] ?? "") + "0".repeat(scale)).slice(0, scale) || "0");
  return BigInt(match[1]) * factor + fraction;
}

export function rewardUnitsFromInteger(value: bigint, scale: number): string {
  if (value < 0n || !Number.isInteger(scale) || scale < 0 || scale > 12) throw new TypeError("reward_amount_invalid");
  const factor = 10n ** BigInt(scale);
  const whole = value / factor;
  const fractional = value % factor;
  if (!scale || fractional === 0n) return whole.toString();
  return `${whole}.${fractional.toString().padStart(scale, "0").replace(/0+$/, "")}`;
}

function usdCents(value: unknown, name: string, optional = false): bigint | null {
  if (optional && (value === null || value === "")) return null;
  if (typeof value !== "string" || value.length > 24) throw new TypeError(`${name}_invalid`);
  try { return rewardUnitsToInteger(value, 2); }
  catch { throw new TypeError(`${name}_invalid`); }
}

function ownerAssertion(input: Record<string, unknown>, {
  state,
  evidenceRef,
  sourceAsOf,
  evidenceAvailable,
  assertionField,
  now,
}: {
  state: EvidenceStatus;
  evidenceRef: string | null;
  sourceAsOf: string | null;
  evidenceAvailable: boolean;
  assertionField: string;
  now: string;
}): Provenance | null {
  const asserted = requiredBoolean(input[assertionField], assertionField);
  if (state === "confirmed" && !asserted) throw new TypeError("owner_confirmation_required");
  if (asserted && state !== "confirmed") throw new TypeError("confirmed_state_required");
  if (!asserted) return null;
  if (!evidenceRef || !evidenceAvailable) throw new TypeError("source_evidence_unavailable");
  if (!sourceAsOf) throw new TypeError("source_as_of_required");
  return makeProvenance(evidenceRef, sourceAsOf, now);
}

export function validateRewardProgramData(
  recordRef: string,
  memberId: string,
  value: unknown,
  { now, evidenceAvailable }: { now: string; evidenceAvailable: boolean },
): WalletRewardProgram {
  if (!UUID.test(recordRef) || typeof memberId !== "string" || memberId.trim().length === 0 || memberId.length > 200 ||
      !Number.isFinite(Date.parse(now))) throw new TypeError("reward_program_identity_invalid");
  if (!isObject(value)) throw new TypeError("reward_program_invalid");
  exactKeys(value, ["programName", "category", "unit", "scale", "currency", "membershipId", "sourceState", "sourceEvidenceRef", "sourceLabel", "sourceAsOf", "ownerConfirmedSource"], "reward_program");
  const programName = requiredText(value.programName, "program_name", 120);
  if (typeof value.category !== "string" || !CATEGORIES.has(value.category)) throw new TypeError("reward_category_invalid");
  if (typeof value.unit !== "string" || !UNITS.has(value.unit)) throw new TypeError("reward_unit_invalid");
  const unit = value.unit as RewardUnit;
  if (!Number.isInteger(value.scale) || Number(value.scale) < 0 || Number(value.scale) > 12) throw new TypeError("reward_scale_invalid");
  const scale = Number(value.scale);
  const currency = unit === "cashback" ? value.currency : null;
  if (unit === "cashback" && currency !== "USD") throw new TypeError("reward_currency_unsupported");
  if (unit === "cashback" && scale !== 2) throw new TypeError("cashback_scale_must_be_two");
  if (unit === "certificate" && scale !== 0) throw new TypeError("certificate_scale_must_be_zero");
  if (unit !== "cashback" && value.currency !== null) throw new TypeError("reward_currency_not_applicable");
  const membershipId = optionalText(value.membershipId, "membership_id", 80);
  if (membershipId && !/^[A-Za-z0-9][A-Za-z0-9 -]{0,79}$/.test(membershipId)) throw new TypeError("membership_id_invalid");
  const status = evidenceStatus(value.sourceState);
  const sourceEvidenceRef = optionalEvidenceRef(value.sourceEvidenceRef);
  if (sourceEvidenceRef && !evidenceAvailable) throw new TypeError("source_evidence_unavailable");
  const sourceLabel = optionalText(value.sourceLabel, "source_label", 120);
  const sourceAsOf = optionalDate(value.sourceAsOf, "source_as_of");
  const provenance = ownerAssertion(value, { state: status, evidenceRef: sourceEvidenceRef, sourceAsOf, evidenceAvailable, assertionField: "ownerConfirmedSource", now });
  return {
    id: recordRef, memberId, programName, category: value.category as RewardCategory, unit, scale,
    currency: currency as "USD" | null, membershipId, status, sourceEvidenceRef, sourceLabel, sourceAsOf, provenance,
  };
}

export function validateRewardBalanceData(
  recordRef: string,
  program: WalletRewardProgram,
  value: unknown,
  { now, evidenceAvailable }: { now: string; evidenceAvailable: boolean },
): WalletRewardBalance {
  if (!UUID.test(recordRef) || !Number.isFinite(Date.parse(now)) || !isObject(value)) throw new TypeError("reward_balance_invalid");
  exactKeys(value, ["programRef", "available", "pending", "asOf", "expiresOn", "status", "sourceEvidenceRef", "sourceLabel", "sourceAsOf", "ownerConfirmedBalance"], "reward_balance");
  if (value.programRef !== program.id) throw new TypeError("reward_program_reference_invalid");
  const status = evidenceStatus(value.status);
  const available = value.available === "" ? null : value.available;
  const pending = value.pending === "" ? null : value.pending;
  if (available !== null && (typeof available !== "string" || rewardUnitsToInteger(available, program.scale) < 0n)) throw new TypeError("available_balance_invalid");
  if (pending !== null && (typeof pending !== "string" || rewardUnitsToInteger(pending, program.scale) < 0n)) throw new TypeError("pending_balance_invalid");
  if ((status === "unknown" || status === "disputed") && (available !== null || pending !== null)) throw new TypeError("uncertain_balance_must_not_be_numeric");
  if (status === "confirmed" && available === null) throw new TypeError("confirmed_available_balance_required");
  const asOf = optionalDate(value.asOf, "balance_as_of");
  if ((available !== null || pending !== null) && !asOf) throw new TypeError("balance_as_of_required");
  const expiresOn = optionalDate(value.expiresOn, "balance_expiration");
  if (expiresOn && program.unit !== "certificate") throw new TypeError("certificate_expiry_only");
  const sourceEvidenceRef = optionalEvidenceRef(value.sourceEvidenceRef);
  if (sourceEvidenceRef && !evidenceAvailable) throw new TypeError("source_evidence_unavailable");
  const sourceLabel = optionalText(value.sourceLabel, "source_label", 120);
  const sourceAsOf = optionalDate(value.sourceAsOf, "source_as_of");
  const provenance = ownerAssertion(value, { state: status, evidenceRef: sourceEvidenceRef, sourceAsOf, evidenceAvailable, assertionField: "ownerConfirmedBalance", now });
  return {
    id: recordRef,
    programId: program.id,
    memberId: program.memberId,
    unit: program.unit,
    available: typeof available === "string" ? available.trim() : null,
    pending: typeof pending === "string" ? pending.trim() : null,
    scale: program.scale,
    asOf,
    status,
    provenance,
    currency: program.currency,
    expiresOn,
    sourceEvidenceRef,
    sourceLabel,
  };
}

export function validateRewardRedemptionData(
  recordRef: string,
  program: WalletRewardProgram,
  value: unknown,
  { now, evidenceAvailable }: { now: string; evidenceAvailable: boolean },
): WalletRewardRedemption {
  if (!UUID.test(recordRef) || !Number.isFinite(Date.parse(now)) || !isObject(value)) throw new TypeError("reward_redemption_invalid");
  exactKeys(value, ["programRef", "unitsRedeemed", "cashAvoided", "incrementalFees", "redemptionDate", "status", "sourceEvidenceRef", "sourceLabel", "sourceAsOf", "ownerConfirmedRedemption"], "reward_redemption");
  if (value.programRef !== program.id) throw new TypeError("reward_program_reference_invalid");
  if (program.unit !== "points" && program.unit !== "miles") throw new TypeError("redemption_requires_points_or_miles");
  const status = evidenceStatus(value.status);
  const unitsRedeemed = value.unitsRedeemed === "" ? null : value.unitsRedeemed;
  const cashAvoidedCents = usdCents(value.cashAvoided, "cash_avoided", true);
  const incrementalFeesCents = usdCents(value.incrementalFees, "incremental_fees", true);
  if (unitsRedeemed !== null && (typeof unitsRedeemed !== "string" || rewardUnitsToInteger(unitsRedeemed, program.scale) <= 0n)) throw new TypeError("redemption_units_invalid");
  if (status === "confirmed" && (!unitsRedeemed || cashAvoidedCents === null || incrementalFeesCents === null)) throw new TypeError("confirmed_redemption_values_required");
  if (status === "unknown" && (unitsRedeemed !== null || cashAvoidedCents !== null || incrementalFeesCents !== null)) throw new TypeError("unknown_redemption_must_not_be_numeric");
  if (status === "disputed" && (unitsRedeemed !== null || cashAvoidedCents !== null || incrementalFeesCents !== null)) throw new TypeError("disputed_redemption_must_not_be_numeric");
  const redemptionDate = optionalDate(value.redemptionDate, "redemption_date");
  if (!redemptionDate) throw new TypeError("redemption_date_required");
  const sourceEvidenceRef = optionalEvidenceRef(value.sourceEvidenceRef);
  if (sourceEvidenceRef && !evidenceAvailable) throw new TypeError("source_evidence_unavailable");
  const sourceLabel = optionalText(value.sourceLabel, "source_label", 120);
  const sourceAsOf = optionalDate(value.sourceAsOf, "source_as_of");
  const provenance = ownerAssertion(value, { state: status, evidenceRef: sourceEvidenceRef, sourceAsOf, evidenceAvailable, assertionField: "ownerConfirmedRedemption", now });
  const netCents = cashAvoidedCents !== null && incrementalFeesCents !== null ? cashAvoidedCents - incrementalFeesCents : null;
  let valuation: RedemptionValue = { status: "unknown", reason: "Redemption evidence is not confirmed" };
  if (status !== "disputed" && cashAvoidedCents !== null && incrementalFeesCents !== null && unitsRedeemed !== null) {
    valuation = realizedCentsPerPoint({
      cashAvoidedCents, incrementalFeesCents, pointsRedeemed: rewardUnitsToInteger(unitsRedeemed, program.scale),
      pointsScale: program.scale, provenance, evidenceStatus: status,
    });
  }
  return {
    id: recordRef, memberId: program.memberId, programId: program.id, programName: program.programName,
    unit: program.unit, unitsRedeemed: typeof unitsRedeemed === "string" ? unitsRedeemed.trim() : null,
    scale: program.scale, cashAvoidedCents: cashAvoidedCents?.toString() ?? null,
    incrementalFeesCents: incrementalFeesCents?.toString() ?? null, netCents: netCents?.toString() ?? null,
    redemptionDate, status, provenance, sourceEvidenceRef, sourceLabel, sourceAsOf,
    ownerConfirmedRedemption: value.ownerConfirmedRedemption === true,
    valuation: valuation.status === "known"
      ? { status: "known", centsPerPoint: valuation.centsPerPoint }
      : { status: "unknown", reason: valuation.reason },
  };
}

export function validateRewardEarningData(
  recordRef: string,
  program: WalletRewardProgram,
  purchase: { recordRef: string; amountMinor: number; currency: string },
  value: unknown,
  { now, evidenceAvailable }: { now: string; evidenceAvailable: boolean },
): WalletRewardEarningEvent {
  if (!UUID.test(recordRef) || !Number.isFinite(Date.parse(now)) || !isObject(value)) throw new TypeError("reward_earning_invalid");
  exactKeys(value, [
    "eventKind", "programRef", "originalPurchaseActivityRef", "unitsEarned", "rateNumeratorSubunits",
    "rateDenominatorMinor", "roundingMode", "sourceEvidenceRef", "sourceLabel", "sourceAsOf", "ownerConfirmedTerms",
  ], "reward_earning");
  if (value.eventKind !== "purchase_earning") throw new TypeError("reward_event_kind_invalid");
  if (value.programRef !== program.id || !UUID.test(purchase.recordRef) || value.originalPurchaseActivityRef !== purchase.recordRef) {
    throw new TypeError("reward_earning_reference_invalid");
  }
  if (program.status !== "confirmed" || !program.provenance || !["points", "miles", "cashback"].includes(program.unit)) {
    throw new TypeError("reward_program_terms_unavailable");
  }
  if (!Number.isSafeInteger(purchase.amountMinor) || purchase.amountMinor <= 0 || purchase.currency !== "USD") {
    throw new TypeError("reward_purchase_amount_invalid");
  }
  const unitsEarned = requiredText(value.unitsEarned, "reward_units_earned", 40);
  const earnedSubunits = rewardUnitsToInteger(unitsEarned, program.scale);
  if (earnedSubunits <= 0n) throw new TypeError("reward_units_earned_invalid");
  const rateNumeratorSubunits = requiredText(value.rateNumeratorSubunits, "reward_rate_numerator", 40);
  if (!/^[1-9]\d{0,29}$/.test(rateNumeratorSubunits)) throw new TypeError("reward_rate_numerator_invalid");
  const rateDenominatorMinor = value.rateDenominatorMinor;
  if (typeof rateDenominatorMinor !== "number" || !Number.isSafeInteger(rateDenominatorMinor) || rateDenominatorMinor <= 0) throw new TypeError("reward_rate_denominator_invalid");
  const roundingMode = value.roundingMode;
  if (roundingMode !== "floor" && roundingMode !== "half_up") throw new TypeError("reward_rounding_mode_invalid");
  const computedEarnedSubunits = rewardSubunitsForSpend({
    spendMinor: purchase.amountMinor,
    rateNumeratorSubunits,
    rateDenominatorMinor,
    roundingMode,
  });
  if (computedEarnedSubunits !== earnedSubunits) throw new TypeError("reward_earning_terms_mismatch");
  const sourceEvidenceRef = optionalEvidenceRef(value.sourceEvidenceRef);
  const sourceLabel = requiredText(value.sourceLabel, "source_label", 120);
  const sourceAsOf = optionalDate(value.sourceAsOf, "source_as_of");
  if (!sourceEvidenceRef || !evidenceAvailable) throw new TypeError("source_evidence_unavailable");
  if (!sourceAsOf) throw new TypeError("source_as_of_required");
  if (value.ownerConfirmedTerms !== true) throw new TypeError("owner_confirmation_required");
  return {
    id: recordRef,
    eventKind: "purchase_earning",
    memberId: program.memberId,
    programId: program.id,
    programName: program.programName,
    unit: program.unit as "points" | "miles" | "cashback",
    scale: program.scale,
    originalPurchaseActivityRef: purchase.recordRef,
    purchaseAmountMinor: purchase.amountMinor,
    currency: "USD",
    unitsEarned: rewardUnitsFromInteger(earnedSubunits, program.scale),
    rateNumeratorSubunits,
    rateDenominatorMinor,
    roundingMode,
    termsStatus: "confirmed",
    ownerConfirmedTerms: true,
    sourceEvidenceRef,
    sourceLabel,
    sourceAsOf,
    provenance: makeProvenance(sourceEvidenceRef, sourceAsOf, now),
  };
}

export function projectRewardRefundAdjustment(
  earning: WalletRewardEarningEvent,
  { postedRefundMinor, currency, evidenceAvailable }: { postedRefundMinor: number | null; currency: string | null; evidenceAvailable: boolean },
): { status: "confirmed"; adjustmentUnits: string; unit: WalletRewardEarningEvent["unit"]; reason: null }
 | { status: "unknown"; adjustmentUnits: null; unit: WalletRewardEarningEvent["unit"]; reason: string } {
  if (!evidenceAvailable || earning.termsStatus !== "confirmed" || earning.ownerConfirmedTerms !== true || !earning.provenance) {
    return { status: "unknown", adjustmentUnits: null, unit: earning.unit, reason: "Owner-confirmed reward terms or current clean evidence are unavailable" };
  }
  if (postedRefundMinor === null || currency !== earning.currency || !Number.isSafeInteger(postedRefundMinor) || postedRefundMinor < 0 ||
      postedRefundMinor > earning.purchaseAmountMinor) {
    return { status: "unknown", adjustmentUnits: null, unit: earning.unit, reason: "Posted refund amount, currency, or original purchase amount is unresolved" };
  }
  // Recompute the reward on the net spend. Calculating a reward on the refund
  // itself and subtracting it can disagree at rounding boundaries.
  const netSpendMinor = earning.purchaseAmountMinor - postedRefundMinor;
  const netEarnedSubunits = rewardSubunitsForSpend({
    spendMinor: netSpendMinor,
    rateNumeratorSubunits: earning.rateNumeratorSubunits,
    rateDenominatorMinor: earning.rateDenominatorMinor,
    roundingMode: earning.roundingMode,
  });
  const earnedSubunits = rewardUnitsToInteger(earning.unitsEarned, earning.scale);
  if (netEarnedSubunits > earnedSubunits) {
    return { status: "unknown", adjustmentUnits: null, unit: earning.unit, reason: "Calculated refund adjustment exceeds the exact original earning" };
  }
  const adjustedSubunits = earnedSubunits - netEarnedSubunits;
  return { status: "confirmed", adjustmentUnits: rewardUnitsFromInteger(adjustedSubunits, earning.scale), unit: earning.unit, reason: null };
}

function rewardSubunitsForSpend({
  spendMinor,
  rateNumeratorSubunits,
  rateDenominatorMinor,
  roundingMode,
}: { spendMinor: number; rateNumeratorSubunits: string; rateDenominatorMinor: number; roundingMode: "floor" | "half_up" }): bigint {
  if (!Number.isSafeInteger(spendMinor) || spendMinor < 0 || !/^\d+$/.test(rateNumeratorSubunits) ||
      !Number.isSafeInteger(rateDenominatorMinor) || rateDenominatorMinor <= 0) throw new TypeError("reward_calculation_input_invalid");
  const numerator = BigInt(spendMinor) * BigInt(rateNumeratorSubunits);
  const denominator = BigInt(rateDenominatorMinor);
  return roundingMode === "half_up" ? (numerator + denominator / 2n) / denominator : numerator / denominator;
}

export function validateRewardTransferData(
  recordRef: string,
  fromProgram: WalletRewardProgram,
  toProgram: WalletRewardProgram,
  value: unknown,
): WalletRewardTransfer {
  if (!UUID.test(recordRef) || !isObject(value)) throw new TypeError("reward_transfer_invalid");
  exactKeys(value, ["fromProgramRef", "toProgramRef", "amount", "fee", "planNote"], "reward_transfer");
  if (fromProgram.id === toProgram.id || fromProgram.memberId !== toProgram.memberId) throw new TypeError("transfer_programs_invalid");
  if (value.fromProgramRef !== fromProgram.id || value.toProgramRef !== toProgram.id) throw new TypeError("transfer_program_reference_invalid");
  const amount = requiredText(value.amount, "transfer_amount", 40);
  rewardUnitsToInteger(amount, fromProgram.scale);
  if (rewardUnitsToInteger(amount, fromProgram.scale) <= 0n) throw new TypeError("transfer_amount_invalid");
  const feeMinor = usdCents(value.fee, "transfer_fee", true);
  const planNote = optionalText(value.planNote, "transfer_plan_note", 300);
  const transfer: WalletRewardTransfer = {
    id: recordRef,
    fromProgramId: fromProgram.id,
    toProgramId: toProgram.id,
    fromProgramRef: fromProgram.id,
    toProgramRef: toProgram.id,
    amount,
    scale: fromProgram.scale,
    feeMinor: feeMinor === null ? null : Number(feeMinor),
    status: "prepared",
    sourceIdentity: recordRef,
    memberId: fromProgram.memberId,
    feeState: feeMinor === null ? "unknown" : "owner_reported",
    planNote,
  };
  const validity = validateTransfer(transfer);
  if (!validity.valid) throw new TypeError("reward_transfer_invalid");
  if (transfer.feeMinor !== null && !Number.isSafeInteger(transfer.feeMinor)) throw new TypeError("transfer_fee_invalid");
  return transfer;
}

