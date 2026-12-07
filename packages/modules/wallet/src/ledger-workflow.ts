import { isDateOnly } from "./dates.ts";
import { parseMajorAmount } from "./money.ts";
import { validateLedger, type LedgerEntry, type LedgerKind } from "./ledger.ts";

export type LedgerEvidenceState = "confirmed" | "estimated" | "stale" | "unknown" | "disputed";

export interface WalletLedgerRecord extends LedgerEntry {
  merchantName?: string | null;
  sourceEvidenceRef: string | null;
  sourceLabel: string | null;
  sourceAsOf: string | null;
  evidenceState: LedgerEvidenceState;
  ownerConfirmed: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const KINDS = new Set<LedgerKind>([
  "cash_bonus", "actual_statement_credit", "realized_redemption", "realized_saving", "claim_recovery",
  "annual_fee", "interest", "late_fee", "incremental_cost", "purchase_principal", "refund_principal",
  "noncash_credit", "unredeemed_reward_estimate", "avoided_loss_estimate", "cashback_inventory", "transfer_inventory",
]);
const NEGATIVE_KINDS = new Set<LedgerKind>(["annual_fee", "interest", "late_fee", "incremental_cost", "purchase_principal"]);
const EVIDENCE_STATES = new Set<LedgerEvidenceState>(["confirmed", "estimated", "stale", "unknown", "disputed"]);
const POSTING_STATES = new Set(["posted", "pending", "estimated"]);
const UTC_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function normalizedText(value: unknown, field: string, maximum: number): string {
  if (typeof value !== "string") throw new TypeError(field + "_invalid");
  const result = value.normalize("NFKC").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!result || result.length > maximum || /(?:password|passcode|credential|secret|access token|refresh token|security code|cvv|cvc)/i.test(result)) {
    throw new TypeError(field + "_invalid");
  }
  return result;
}

function optionalDate(value: unknown, field: string): string | null {
  if (value === null || value === "") return null;
  if (typeof value !== "string" || !isDateOnly(value)) throw new TypeError(field + "_invalid");
  return value;
}

function optionalEvidenceRef(value: unknown): string | null {
  if (value === null || value === "") return null;
  if (typeof value !== "string" || !UUID.test(value)) throw new TypeError("source_evidence_invalid");
  return value;
}

export function validateWalletLedgerRecord(
  recordRef: string,
  input: unknown,
  context: {
    now: string;
    evidenceAvailable: boolean;
    existingEntries: WalletLedgerRecord[];
    sourceIdentity: string;
    economicKey: string;
  },
): WalletLedgerRecord {
  if (!UUID.test(recordRef) || !UTC_INSTANT.test(context.now) || !Number.isFinite(Date.parse(context.now)) || !isRecord(input)) {
    throw new TypeError("ledger_input_invalid");
  }
  const allowed = new Set([
    "accountRef", "memberId", "kind", "amount", "currency", "posting", "date", "reversalOf",
    "merchantName", "sourceEvidenceRef", "sourceLabel", "sourceAsOf", "evidenceState", "ownerConfirmed",
  ]);
  if (Object.keys(input).some((key) => !allowed.has(key))) throw new TypeError("ledger_input_invalid");
  const accountRef = input.accountRef === null || input.accountRef === "" ? null : input.accountRef;
  if (accountRef !== null && (typeof accountRef !== "string" || !UUID.test(accountRef))) throw new TypeError("account_reference_invalid");
  if (typeof input.memberId !== "string" || !UUID.test(input.memberId)) throw new TypeError("member_reference_invalid");
  if (typeof input.kind !== "string" || !KINDS.has(input.kind as LedgerKind)) throw new TypeError("ledger_kind_invalid");
  const kind = input.kind as LedgerKind;
  if (input.currency !== "USD") throw new TypeError("unsupported_currency");
  if (typeof input.amount !== "string" || !/^(?:0|[1-9]\d{0,10})(?:\.\d{1,2})?$/.test(input.amount.trim())) throw new TypeError("amount_invalid");
  const amountMagnitude = parseMajorAmount(input.amount.trim(), "USD", 2).minor;
  if (amountMagnitude <= 0) throw new TypeError("amount_invalid");
  if (typeof input.posting !== "string" || !POSTING_STATES.has(input.posting)) throw new TypeError("posting_invalid");
  const requestedPosting = input.posting as WalletLedgerRecord["status"];
  const date = optionalDate(input.date, "date");
  const reversalOf = input.reversalOf === null || input.reversalOf === "" ? null : input.reversalOf;
  if (reversalOf !== null && (typeof reversalOf !== "string" || !UUID.test(reversalOf))) throw new TypeError("reversal_reference_invalid");
  const sourceEvidenceRef = optionalEvidenceRef(input.sourceEvidenceRef);
  const merchantName = input.merchantName === undefined || input.merchantName === null || input.merchantName === ""
    ? null : normalizedText(input.merchantName, "merchant_name", 160);
  const sourceLabel = input.sourceLabel === null || input.sourceLabel === "" ? null : normalizedText(input.sourceLabel, "source_label", 120);
  const sourceAsOf = optionalDate(input.sourceAsOf, "source_as_of");
  const evidenceState = input.evidenceState;
  if (typeof evidenceState !== "string" || !EVIDENCE_STATES.has(evidenceState as LedgerEvidenceState)) throw new TypeError("evidence_state_invalid");
  if (typeof input.ownerConfirmed !== "boolean") throw new TypeError("owner_confirmation_invalid");
  const ownerConfirmed = input.ownerConfirmed;
  if (sourceEvidenceRef && !context.evidenceAvailable) throw new TypeError("source_evidence_unavailable");
  if (ownerConfirmed && (!sourceEvidenceRef || !context.evidenceAvailable || !sourceAsOf || !date)) throw new TypeError("confirmation_evidence_required");
  if (ownerConfirmed && ["stale", "disputed"].includes(evidenceState as string)) throw new TypeError("evidence_state_requires_review");
  if (requestedPosting === "posted" && !ownerConfirmed) throw new TypeError("posted_requires_owner_evidence");
  if (requestedPosting === "posted" && (evidenceState !== "confirmed" || !date)) throw new TypeError("posted_requires_confirmed_date");
  if (reversalOf && requestedPosting !== "posted") throw new TypeError("reversal_must_be_posted");

  let signedAmount = NEGATIVE_KINDS.has(kind) ? -amountMagnitude : amountMagnitude;
  if (reversalOf) {
    const original = context.existingEntries.find((entry) => entry.id === reversalOf && entry.status === "posted");
    if (!original || original.reversalOf || original.kind !== kind || original.currency !== "USD" ||
        original.memberId !== input.memberId || original.accountId !== accountRef) throw new TypeError("reversal_original_invalid");
    if (amountMagnitude > Math.abs(original.amountMinor)) throw new TypeError("reversal_amount_exceeds_original");
    const alreadyReversed = context.existingEntries
      .filter((entry) => entry.reversalOf === reversalOf && entry.status === "posted")
      .reduce((sum, entry) => sum + Math.abs(entry.amountMinor), 0);
    if (amountMagnitude > Math.abs(original.amountMinor) - alreadyReversed) throw new TypeError("reversal_amount_exceeds_remaining");
    signedAmount = -Math.sign(original.amountMinor) * amountMagnitude;
  }

  const posting = requestedPosting === "posted"
    ? "posted"
    : requestedPosting === "estimated" || evidenceState === "estimated"
      ? "estimated"
      : "pending";
  const entry: WalletLedgerRecord = {
    id: recordRef,
    economicKey: context.economicKey,
    sourceIdentity: context.sourceIdentity,
    accountId: accountRef,
    memberId: input.memberId,
    kind,
    amountMinor: signedAmount,
    currency: "USD",
    status: posting,
    reversalOf: reversalOf as string | null,
    date,
    ...(merchantName === null ? {} : { merchantName }),
    sourceEvidenceRef,
    sourceLabel,
    sourceAsOf,
    evidenceState: ownerConfirmed ? "confirmed" : evidenceState as LedgerEvidenceState,
    ownerConfirmed,
  };
  validateLedger([...context.existingEntries, entry]);
  return entry;
}

