import { computeBonusProgress, type BonusContract, type BonusProgress, type QualifyingActivity } from "./bonus.ts";
import { isDateOnly } from "./dates.ts";
import { parseMajorAmount } from "./money.ts";
import type { Provenance } from "./provenance.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const OFFER_TYPES = new Set(["welcome", "retention", "referral", "upgrade", "other"]);
const REWARD_TYPES = new Set(["cash", "points", "miles", "certificate", "status"]);
const ACTIVITY_KINDS = new Set(["purchase", "refund", "fee", "cash_advance", "reversal"]);
const POSTINGS = new Set(["posted", "pending", "reversed"]);
const ELIGIBILITY = new Set(["confirmed_eligible", "confirmed_ineligible", "unknown"]);
const CONTRACT_KEYS = [
  "title", "offerType", "rewardKind", "rewardValue", "currency", "minimumSpend", "startsOn", "endsOn",
  "accountRef", "sourceLabel", "sourceEvidenceRef", "sourceAsOf", "ownerConfirmedTerms",
];
const ACTIVITY_KEYS = [
  "contractRef", "kind", "amount", "currency", "date", "posting", "eligibility", "sourceLabel",
  "sourceEvidenceRef", "ownerConfirmedEligibility", "originalActivityRef",
];

export type WalletBonusContract = BonusContract & {
  recordRef: string;
  title: string;
  offerType: string;
  reward: { kind: string; value: string; currency: string | null };
  accountRef: string | null;
  sourceLabel: string | null;
  sourceEvidenceRef: string | null;
  sourceAsOf: string | null;
  ownerConfirmedTerms: boolean;
  catalogHint?: {
    kind: "community_signup_bonus_reference" | "issuer_acquisition_offer_review";
    source?: "OpenCard DB" | "official issuer page";
    catalogVersion?: string;
    productId: string;
    catalogAsOf: string | null;
    windowMonths: number | null;
    windowDays?: number | null;
    description: string;
    officialProductUrl: string | null;
    ownerOfferVerified: false;
    issuerOnly?: true;
    issuerOffers?: Record<string, unknown>;
  };
};

export type WalletBonusActivity = QualifyingActivity & {
  recordRef: string;
  contractRef: string;
  sourceLabel: string | null;
  sourceEvidenceRef: string | null;
  ownerConfirmedEligibility: boolean;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype);
}

function assertExactKeys(value: Record<string, unknown>, keys: string[], label: string): void {
  if (Object.keys(value).some((key) => !keys.includes(key))) throw new TypeError(`Unexpected ${label} field`);
}

function optionalDate(value: unknown, label: string): string | null {
  if (value === null || value === "") return null;
  if (typeof value !== "string" || !isDateOnly(value)) throw new TypeError(`Invalid ${label}`);
  return value;
}

function optionalText(value: unknown, label: string, maxLength: number): string | null {
  if (value === null || value === "") return null;
  if (typeof value !== "string" || value.trim().length === 0 || value.trim().length > maxLength) throw new TypeError(`Invalid ${label}`);
  return value.trim();
}

function requiredText(value: unknown, label: string, maxLength: number): string {
  const result = optionalText(value, label, maxLength);
  if (!result) throw new TypeError(`Invalid ${label}`);
  return result;
}

function requiredBoolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") throw new TypeError(`Invalid ${label}`);
  return value;
}

function requiredCurrency(value: unknown): string {
  if (value !== "USD") throw new TypeError("This tracker currently accepts USD terms only");
  return value;
}

function provenance(evidenceRef: string | null, asOf: string | null, confirmedAt: string | null, capturedAt: string): Provenance | null {
  if (!evidenceRef || !asOf) return null;
  return {
    sourceId: "owner-cited-source",
    evidenceRef,
    capturedAt,
    asOf,
    verifiedAt: confirmedAt,
    policyVersion: "owner-citation-v1",
  };
}

export function validateBonusContractData(recordRef: string, value: unknown, now: string): WalletBonusContract {
  if (!UUID.test(recordRef) || !Number.isFinite(Date.parse(now))) throw new TypeError("Invalid bonus contract identity or timestamp");
  if (!isPlainObject(value)) throw new TypeError("Invalid bonus contract");
  assertExactKeys(value, CONTRACT_KEYS, "bonus contract");

  const title = requiredText(value.title, "offer title", 120);
  if (typeof value.offerType !== "string" || !OFFER_TYPES.has(value.offerType)) throw new TypeError("Invalid offer type");
  if (typeof value.rewardKind !== "string" || !REWARD_TYPES.has(value.rewardKind)) throw new TypeError("Invalid reward type");
  const currency = requiredCurrency(value.currency);
  const minimumSpendText = optionalText(value.minimumSpend, "minimum spend", 20);
  const minimumSpend = minimumSpendText ? parseMajorAmount(minimumSpendText, currency, 2) : null;
  if (minimumSpend && minimumSpend.minor <= 0) throw new TypeError("Minimum spend must be greater than zero");
  const startsOn = optionalDate(value.startsOn, "start date");
  const endsOn = optionalDate(value.endsOn, "end date");
  if (startsOn && endsOn && startsOn > endsOn) throw new TypeError("Offer end date precedes its start date");
  const accountRef = value.accountRef === null || value.accountRef === "" ? null : value.accountRef;
  if (accountRef !== null && (typeof accountRef !== "string" || !UUID.test(accountRef))) throw new TypeError("Invalid card reference");
  const sourceLabel = optionalText(value.sourceLabel, "source label", 120);
  const sourceEvidenceRef = optionalText(value.sourceEvidenceRef, "source evidence reference", 400);
  const sourceAsOf = optionalDate(value.sourceAsOf, "source date");
  const ownerConfirmedTerms = requiredBoolean(value.ownerConfirmedTerms, "terms confirmation");
  if (ownerConfirmedTerms && (!sourceLabel || !sourceEvidenceRef || !sourceAsOf)) {
    throw new TypeError("Owner-confirmed terms require a source label, evidence reference, and source date");
  }

  const rewardValue = requiredText(value.rewardValue, "reward value", 40);
  let reward: WalletBonusContract["reward"];
  if (value.rewardKind === "cash") {
    const parsed = parseMajorAmount(rewardValue, currency, 2);
    if (parsed.minor <= 0) throw new TypeError("Cash reward must be greater than zero");
    reward = { kind: "cash", value: parsed.minor.toString(), currency };
  } else if (value.rewardKind === "points" || value.rewardKind === "miles") {
    if (!/^[1-9]\d{0,11}$/.test(rewardValue)) throw new TypeError("Reward units must be a positive whole number");
    reward = { kind: value.rewardKind, value: rewardValue, currency: null };
  } else reward = { kind: value.rewardKind, value: rewardValue, currency: null };

  const capturedAt = now;
  const termsProvenance = provenance(sourceEvidenceRef, sourceAsOf, ownerConfirmedTerms ? capturedAt : null, capturedAt);
  return {
    recordRef,
    id: recordRef,
    title,
    offerType: value.offerType,
    reward,
    accountRef: accountRef as string | null,
    currency,
    thresholdMinor: minimumSpend?.minor ?? null,
    startsOn: startsOn as BonusContract["startsOn"],
    endsOn: endsOn as BonusContract["endsOn"],
    status: ownerConfirmedTerms ? "confirmed" : "estimated",
    provenance: termsProvenance,
    sourceLabel,
    sourceEvidenceRef,
    sourceAsOf,
    ownerConfirmedTerms,
  };
}

export function validateBonusActivityData(recordRef: string, value: unknown): WalletBonusActivity {
  if (!UUID.test(recordRef) || !isPlainObject(value)) throw new TypeError("Invalid bonus activity");
  assertExactKeys(value, ACTIVITY_KEYS, "bonus activity");
  if (typeof value.contractRef !== "string" || !UUID.test(value.contractRef)) throw new TypeError("Invalid offer reference");
  if (typeof value.kind !== "string" || !ACTIVITY_KINDS.has(value.kind)) throw new TypeError("Invalid activity type");
  if (typeof value.posting !== "string" || !POSTINGS.has(value.posting)) throw new TypeError("Invalid posting state");
  if (typeof value.eligibility !== "string" || !ELIGIBILITY.has(value.eligibility)) throw new TypeError("Invalid eligibility state");
  const currency = requiredCurrency(value.currency);
  const amount = parseMajorAmount(requiredText(value.amount, "activity amount", 20), currency, 2);
  if (value.kind === "purchase" && amount.minor <= 0) throw new TypeError("Purchases must be positive amounts");
  if (value.kind === "refund" && amount.minor >= 0) throw new TypeError("Refunds must use a negative amount");
  if (value.kind === "reversal" && amount.minor >= 0) throw new TypeError("Reversals must use a negative amount");
  if ((value.kind === "fee" || value.kind === "cash_advance") && amount.minor < 0) throw new TypeError("Fees and cash advances cannot be negative");
  const date = optionalDate(value.date, "transaction date");
  const sourceLabel = optionalText(value.sourceLabel, "activity source label", 120);
  const sourceEvidenceRef = optionalText(value.sourceEvidenceRef, "activity evidence reference", 400);
  const ownerConfirmedEligibility = requiredBoolean(value.ownerConfirmedEligibility, "eligibility confirmation");
  if (value.eligibility !== "unknown" && (!ownerConfirmedEligibility || !sourceLabel || !sourceEvidenceRef)) {
    throw new TypeError("Confirmed eligibility requires an owner assertion with a source label and evidence reference");
  }
  if (value.eligibility === "unknown" && ownerConfirmedEligibility) throw new TypeError("Unknown eligibility cannot be owner-confirmed");
  const originalActivityRef = value.originalActivityRef === null || value.originalActivityRef === "" ? null : value.originalActivityRef;
  if (originalActivityRef !== null && (typeof originalActivityRef !== "string" || !UUID.test(originalActivityRef))) throw new TypeError("Invalid original activity reference");
  if ((value.kind === "refund" || value.kind === "reversal") && !originalActivityRef) throw new TypeError("Refunds and reversals require an original purchase reference");
  if (value.kind !== "refund" && value.kind !== "reversal" && originalActivityRef !== null) throw new TypeError("Only refunds and reversals may reference an original purchase");

  return {
    recordRef,
    sourceIdentity: recordRef,
    contractRef: value.contractRef,
    date: date as QualifyingActivity["date"],
    amountMinor: amount.minor,
    currency,
    kind: value.kind as QualifyingActivity["kind"],
    posting: value.posting as QualifyingActivity["posting"],
    eligibility: value.eligibility as QualifyingActivity["eligibility"],
    originalPurchaseIdentity: originalActivityRef as string | null,
    sourceLabel,
    sourceEvidenceRef,
    ownerConfirmedEligibility,
  };
}

export function bonusProgress(contract: WalletBonusContract, activities: WalletBonusActivity[]): BonusProgress {
  return computeBonusProgress({
    contract,
    activity: activities.filter((activity) => activity.contractRef === contract.recordRef).map((activity) => ({
      sourceIdentity: activity.sourceIdentity,
      date: activity.date,
      amountMinor: activity.amountMinor,
      currency: activity.currency,
      kind: activity.kind,
      posting: activity.posting,
      eligibility: activity.eligibility,
      originalPurchaseIdentity: activity.originalPurchaseIdentity,
    })),
  });
}
