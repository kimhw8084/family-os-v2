"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { parseCatalogBenefitTermSuggestion } from "../../../packages/modules/wallet/catalog-benefit-suggestions.mjs";
import { issuerBenefitScheduleScope } from "../../../packages/modules/wallet/issuer-benefit-intelligence.mjs";

type WalletRecord = { recordRef: string; recordType: string; status: string; version: number; data: Record<string, unknown> };
type Member = { userId: string; name: string; role: string };
type IssuerTermField = { state: string; value: unknown; candidates: unknown[]; evidence: Array<{ sourceUrl?: string; quote?: string | null }>; reason: string };
type CardRewardRate = { basis: string; unit: string; rewardUnits?: string; spendMinor?: string; spendCurrency?: string; percentBps?: string; multiplier?: string; cadence?: string | null; capSpendMinor?: string; capSpendCadence?: string | null; appliesAboveSpendMinor?: string; appliesAboveSpendCadence?: string | null; aboveCapRewardUnits?: string; aboveCapPercentBps?: string; aboveCapMultiplier?: string; aboveCapSpendMinor?: string; effectiveFrom?: string | null; effectiveTo?: string | null; scope?: string };
type CardRewardPromotion = { basis: string; bonusRateBps: string; unit: string; capUnits?: string | null; capUnit?: string | null; effectiveFrom?: string | null; effectiveFromPeriod?: { precision: string | null; period: string | null; qualifier: string | null } | null; effectiveTo?: string | null; eligibility?: string[]; refundTreatment?: string | null; fulfillment?: string | null; scope?: string };
type CardRewardConflict = { state: string; sourceClausePattern: string; candidates: Array<{ sourceId: string; sourceUrl: string | null; sourceClause: string; rate: CardRewardRate }> };
type CardRewardReconciliation = { state: string; candidateRateCount: number; undatedCandidateCount: number; explicitlyEffectiveDatedCandidateCount: number; corroboratedGroupCount: number; conflictCount: number; sourceVariantCount: number; excludedNonCurrentSourceCount: number; conflicts: CardRewardConflict[]; sourceVariants: CardRewardConflict[]; method: string };
type CardIssuerRewardSource = {
  sourceId: string; snapshotRef: string; url: string; capturedAt: string; lastCheckedAt: string | null; fetchFreshness: string;
  sourceAsOf: string | null; sourceEffectiveFrom: string | null; editionFreshness: string;
  program: { state: string; sourceAsOf: string | null; sourceEffectiveFrom: string | null; currentness: string;
    coverage: { matchedRateCount: number; note: string };
    terms: Record<string, IssuerTermField> };
};
type CardIssuerRewards = { cardRef: string; productId: string; productName: string; sources: CardIssuerRewardSource[]; reconciliation: CardRewardReconciliation };
type Money = { minor: number; currency: string } | null;
type BenefitBalance = {
  status: string; reason: string | null; cap: Money; confirmedUsed: Money; pendingUsed: Money;
  unresolvedUsage: Money; confirmedRemaining: Money; expectedRemainingAfterPending: Money;
};
type CatalogBenefitHint = {
  version: "opencard-db@0.4.2"; productId: string; benefitId: string; title: string; description: string;
  category: string | null; attribution: "issuer" | "co-brand" | "network" | "community"; officialUrl: string | null; officialUrlWithheld: boolean;
  sourceUrls: string[]; sourceCount: number; sourceOmissionCount: number; lastVerified: string | null; sourceScopeNote: string | null; applicability: "unknown";
  issuerTerms?: {
    state: "source_candidates_unconfirmed" | "no_source_match";
    capturedAt: string;
    lastCheckedAt?: string | null;
    sources: Array<{
      url: string; snapshotRef: string; capturedAt: string; sourceAsOf: string | null; sourceAsOfPrecision?: "day" | "month" | "quarter" | null;
      sourceEffectiveFrom?: string | null; mediaType?: string | null;
      sourceAsOfEvidence?: Array<{ sourceUrl: string; capturedAt: string; quote: string | null; snapshotRef?: string }>;
      sourceEffectiveFromEvidence?: Array<{ sourceUrl: string; capturedAt: string; quote: string | null; snapshotRef?: string }>;
      discoveredFromUrl?: string | null; matchedBenefit?: boolean; freshness?: "fresh" | "stale"; editionFreshness?: "fresh" | "stale" | "unknown";
    }>;
    terms: Record<string, { state: "observed_unconfirmed" | "disputed" | "unknown" | "stale"; value: unknown; candidates: unknown[]; evidence: Array<{ sourceUrl: string; capturedAt: string; quote: string | null; quoteOmitted?: string | null; snapshotRef?: string | null }>; reason: string }>;
    coverage: { status: "partial"; matchedSourceCount: number; checkedSourceCount: number; totalKnownBenefitSources: number; note: string };
  } | null;
};
type Benefit = {
  version: number;
  rule: {
    id: string; label: string; accountId: string; currency: string; capMinor: number | null; cadence: string | null;
    timezone: string | null; anniversaryAnchor: string | null; effectiveFrom: string | null; effectiveTo: string | null;
    scope: string; enrollmentRequirement: string; status: string; sourceEvidenceRef: string | null; sourceLabel: string | null;
    issuerCreditMatch: { version: 1; descriptor: string; sourceEvidenceRef: string; sourceAsOf: string; observedCount: number; distinctMonthCount: number; ownerConfirmed: boolean } | null;
    issuerPurchaseMatch: { version: 1; descriptor: string; sourceEvidenceRef: string; sourceAsOf: string; observedCount: number; distinctMonthCount: number; ownerConfirmed: boolean } | null;
    catalogHint?: CatalogBenefitHint | null;
    enrollment: { status: string; value: boolean | null };
    ownerConfirmedTerms: boolean;
    provenance?: { asOf: string } | null;
  };
  balance: BenefitBalance;
  usageCount: number;
};
type PendingAction = { fingerprint: string; recordRef: string; clientActionId: string };
type IssuerCreditPattern = {
  issuerAccountRef: string; descriptor: string; sourceEvidenceRef: string; sourceAsOf: string; latestAmountMinor: number;
  currency: "USD"; observedCount: number; distinctMonthCount: number; firstDate: string; lastDate: string; sourceLabel: string;
  basis: "same_exact_credit_description_across_months";
};
type IssuerBenefitCandidate = {
  recordRef: string; benefitRef: string; benefitLabel: string; accountRef: string; observationRef: string; sourceEvidenceRef: string;
  amountMinor: number; currency: "USD"; date: string; posting: "pending" | "posted"; descriptor: string;
  sourceLabel: string; observedAt: string; eligibility: "unknown";
  basis: "confirmed_benefit_exact_credit_descriptor_and_linked_card";
};
type IssuerPurchasePattern = {
  issuerAccountRef: string; descriptor: string; sourceEvidenceRef: string; sourceAsOf: string; latestAmountMinor: number;
  currency: "USD"; observedCount: number; distinctMonthCount: number; firstDate: string; lastDate: string; sourceLabel: string;
  basis: "same_exact_purchase_description_across_months";
};
type IssuerBenefitPurchaseCandidate = {
  recordRef: string; benefitRef: string; benefitLabel: string; accountRef: string; observationRef: string; sourceEvidenceRef: string;
  amountMinor: number; currency: "USD"; date: string; posting: "pending" | "posted"; descriptor: string;
  sourceLabel: string; observedAt: string; eligibility: "unknown";
  basis: "confirmed_benefit_exact_purchase_descriptor_and_linked_card";
};
type IssuerCoverage = { state: "not_connected" | "no_authorized_observations" | "stored_history_scanned" | "stored_history_truncated" | "unavailable"; checkedCount: number; authorizedCount: number; moreAvailable: boolean };
type CatalogOutline = { accountRef: string; productId: string; benefitId: string; account: string; title: string; description: string; category: string | null; attribution: string; lastVerified: string | null; productUrl: string | null; officialUrlWithheld: boolean; sourceCount: number; sourceOmissionCount: number };

function safeProductUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

function catalogProductUrl(data: Record<string, unknown>): string | null {
  const official = safeProductUrl(data.catalogOfficialUrl);
  if (official) return official;
  if (!Array.isArray(data.catalogSources)) return null;
  return data.catalogSources.map(safeProductUrl).find((value): value is string => value !== null) ?? null;
}

function usd(minor: number | null | undefined) {
  if (!Number.isSafeInteger(minor)) return "Unknown";
  const value = BigInt(minor!);
  const absolute = value < 0n ? -value : value;
  return `${value < 0n ? "−" : ""}USD ${(absolute / 100n).toLocaleString("en-US")}.${(absolute % 100n).toString().padStart(2, "0")}`;
}

function rewardCadenceLabel(value: string | null | undefined) {
  if (!value) return null;
  return ({ calendar_annual: "calendar year", annual_unspecified: "year", billing_cycle: "billing cycle",
    monthly: "month", quarterly: "quarter" } as Record<string, string>)[value] ?? value.replaceAll("_", " ");
}

function rewardPercentLabel(value: string | undefined) {
  if (!value || !/^\d{1,6}$/.test(value)) return null;
  const percent = Number(value) / 100;
  return Number.isFinite(percent) ? `${percent.toLocaleString("en-US", { maximumFractionDigits: 2 })}%` : null;
}

function cardRewardRateCandidateLabel(rate: CardRewardRate) {
  const headline = rate.basis === "units_per_spend" && rate.rewardUnits && rate.spendMinor
    ? `${rate.rewardUnits} ${rate.unit} / ${usd(Number(rate.spendMinor))} spend`
    : rate.basis === "percent_of_purchase" && rate.percentBps
      ? `${rewardPercentLabel(rate.percentBps) ?? "Rate unavailable"} ${rate.unit}`
      : rate.basis === "issuer_multiplier" && rate.multiplier
        ? `${rate.multiplier}× ${rate.unit}` : null;
  const capCadence = rewardCadenceLabel(rate.capSpendCadence ?? rate.cadence);
  const cap = rate.capSpendMinor ? `up to ${usd(Number(rate.capSpendMinor))}${capCadence ? ` per ${capCadence}` : " spend"}` : null;
  const aboveCadence = rewardCadenceLabel(rate.appliesAboveSpendCadence);
  const distinctCadence = aboveCadence && aboveCadence !== capCadence ? ` per ${aboveCadence}` : "";
  const postCap = rate.appliesAboveSpendMinor && rate.aboveCapMultiplier
    ? `then ${rate.aboveCapMultiplier}× ${rate.unit} above ${usd(Number(rate.appliesAboveSpendMinor))}${distinctCadence}`
    : rate.appliesAboveSpendMinor && rate.aboveCapPercentBps
      ? `then ${rewardPercentLabel(rate.aboveCapPercentBps)} ${rate.unit} above ${usd(Number(rate.appliesAboveSpendMinor))}${distinctCadence}`
      : rate.appliesAboveSpendMinor && rate.aboveCapRewardUnits && rate.aboveCapSpendMinor
        ? `${rate.aboveCapRewardUnits} ${rate.unit} / ${usd(Number(rate.aboveCapSpendMinor))} above ${usd(Number(rate.appliesAboveSpendMinor))}${distinctCadence}` : null;
  return [headline, cap, postCap].filter(Boolean).join(" · ") || "Rate unavailable";
}

function usdInput(minor: number) {
  const value = BigInt(minor);
  return `${(value / 100n).toString()}.${(value % 100n).toString().padStart(2, "0")}`;
}

function usdBigInt(minor: bigint) {
  const absolute = minor < 0n ? -minor : minor;
  return `${minor < 0n ? "−" : ""}USD ${(absolute / 100n).toLocaleString("en-US")}.${(absolute % 100n).toString().padStart(2, "0")}`;
}

function factValue(data: Record<string, unknown>, key: string): unknown {
  const value = data[key];
  return value && typeof value === "object" && "value" in value ? (value as { value?: unknown }).value : value;
}

function isDateOnly(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const timestamp = Date.parse(value + "T00:00:00.000Z");
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

function sourceDateLabel(value: string) {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${value}T00:00:00.000Z`));
}

function accountLabel(card: WalletRecord) {
  const product = factValue(card.data, "product") ?? card.data.productId;
  const issuer = factValue(card.data, "issuer") ?? card.data.issuerId;
  return `${typeof issuer === "string" ? issuer : "Issuer unknown"} · ${typeof product === "string" ? product : "Card unknown"}`;
}

function sourceState(status: string) {
  if (status === "confirmed") return "Owner confirmed from private evidence";
  if (status === "estimated") return "Estimated · unverified";
  if (status === "stale") return "Stale · refresh evidence";
  if (status === "disputed") return "Disputed · needs review";
  return "Unknown · no verified terms";
}

async function collectPages<T>(url: string, field: string): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({ limit: "200" });
    if (cursor) query.set("cursor", cursor);
    const response = await fetch(`${url}${url.includes("?") ? "&" : "?"}${query}`, { credentials: "same-origin", cache: "no-store" });
    const body = await response.json();
    if (!response.ok) throw new Error("Could not load the complete private wallet list.");
    if (Array.isArray(body[field])) items.push(...body[field] as T[]);
    cursor = typeof body.nextCursor === "string" ? body.nextCursor : null;
  } while (cursor);
  return items;
}

function useStableAction() {
  const pending = useRef<PendingAction | null>(null);
  const get = (data: Record<string, unknown>) => {
    const fingerprint = JSON.stringify(data);
    if (!pending.current || pending.current.fingerprint !== fingerprint) {
      pending.current = { fingerprint, recordRef: crypto.randomUUID(), clientActionId: crypto.randomUUID() };
    }
    return { recordRef: pending.current.recordRef, clientActionId: pending.current.clientActionId, data };
  };
  return { get, clear: () => { pending.current = null; } };
}

export function WalletBenefits() {
  const [benefits, setBenefits] = useState<Benefit[]>([]);
  const [uses, setUses] = useState<WalletRecord[]>([]);
  const [cards, setCards] = useState<WalletRecord[]>([]);
  const [cardIssuerRewards, setCardIssuerRewards] = useState<CardIssuerRewards[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [issuerCreditPatterns, setIssuerCreditPatterns] = useState<IssuerCreditPattern[]>([]);
  const [issuerPurchasePatterns, setIssuerPurchasePatterns] = useState<IssuerPurchasePattern[]>([]);
  const [issuerUseCandidates, setIssuerUseCandidates] = useState<IssuerBenefitCandidate[]>([]);
  const [issuerUseExceptions, setIssuerUseExceptions] = useState<Array<{ observationRef: string; descriptor: string; date: string; amountMinor: number; benefitLabels: string[]; reason: string }>>([]);
  const [issuerPurchaseCandidates, setIssuerPurchaseCandidates] = useState<IssuerBenefitPurchaseCandidate[]>([]);
  const [issuerPurchaseExceptions, setIssuerPurchaseExceptions] = useState<Array<{ observationRef: string; descriptor: string; date: string; amountMinor: number; benefitLabels: string[]; reason: string }>>([]);
  const [issuerCoverage, setIssuerCoverage] = useState<IssuerCoverage>({ state: "not_connected", checkedCount: 0, authorizedCount: 0, moreAvailable: false });
  const [benefitCursor, setBenefitCursor] = useState<string | null>(null);
  const [usesCursor, setUsesCursor] = useState<string | null>(null);
  const [selectedMemberId, setSelectedMemberId] = useState("");
  const [selectedBenefitId, setSelectedBenefitId] = useState("");
  const [selectedBenefitAccountRef, setSelectedBenefitAccountRef] = useState("");
  const [benefitName, setBenefitName] = useState("");
  const [benefitCap, setBenefitCap] = useState("");
  const [benefitCadence, setBenefitCadence] = useState("");
  const [catalogReview, setCatalogReview] = useState<CatalogOutline | null>(null);
  const [editingCatalogDraft, setEditingCatalogDraft] = useState<Benefit | null>(null);
  const [issuerEvidenceRef, setIssuerEvidenceRef] = useState("");
  const [issuerEvidenceLabel, setIssuerEvidenceLabel] = useState("");
  const [issuerEvidenceAsOf, setIssuerEvidenceAsOf] = useState("");
  const [issuerEffectiveFrom, setIssuerEffectiveFrom] = useState("");
  const [issuerEffectiveTo, setIssuerEffectiveTo] = useState("");
  const [issuerEnrollmentRequirement, setIssuerEnrollmentRequirement] = useState("");
  const [issuerEvidenceQuote, setIssuerEvidenceQuote] = useState("");
  const [catalogPreparingAccountRef, setCatalogPreparingAccountRef] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const benefitTermsDisclosure = useRef<HTMLDetailsElement | null>(null);
  const benefitNameInput = useRef<HTMLInputElement | null>(null);
  const pendingIssuerUseActions = useRef(new Map<string, PendingAction>());
  const routedBenefitRef = useRef<string | null>(null);
  const routedBenefitPageCursors = useRef(new Set<string>());
  const stableBenefit = useStableAction();
  const stableUse = useStableAction();
  const benefitById = useMemo(() => new Map(benefits.map((item) => [item.rule.id, item.rule.label])), [benefits]);
  const issuerUseGroups = useMemo(() => {
    const grouped = new Map<string, IssuerBenefitCandidate[]>();
    for (const candidate of issuerUseCandidates) {
      const key = `${candidate.benefitRef}\u0000${candidate.descriptor.toLocaleUpperCase("en-US")}`;
      const group = grouped.get(key) ?? [];
      group.push(candidate);
      grouped.set(key, group);
    }
    return [...grouped.entries()].map(([key, candidates]) => {
      const ordered = [...candidates].sort((left, right) => left.date.localeCompare(right.date) || left.observationRef.localeCompare(right.observationRef));
      return {
        key,
        benefitLabel: ordered[0].benefitLabel,
        descriptor: ordered[0].descriptor,
        candidates: ordered,
        totalMinor: ordered.reduce((sum, candidate) => sum + BigInt(candidate.amountMinor), 0n),
      };
    }).sort((left, right) => left.benefitLabel.localeCompare(right.benefitLabel) || left.descriptor.localeCompare(right.descriptor));
  }, [issuerUseCandidates]);

  async function refresh() {
    setLoading(true);
    setMessage("");
    setLoadError("");
    try {
      const benefitQuery = new URLSearchParams({ limit: "100" });
      if (selectedMemberId) benefitQuery.set("memberId", selectedMemberId);
      const [benefitResponse, usesResponse, cardRecords] = await Promise.all([
        fetch(`/api/v1/wallet/benefits?${benefitQuery}`, { credentials: "same-origin", cache: "no-store" }),
        fetch("/api/v1/wallet/benefits/usage?limit=100", { credentials: "same-origin", cache: "no-store" }),
        collectPages<WalletRecord>("/api/v1/wallet/records?recordType=card_account", "records"),
      ]);
      const benefitBody = await benefitResponse.json();
      const usesBody = await usesResponse.json();
      if (!benefitResponse.ok || !usesResponse.ok) throw new Error("Could not load private benefit records.");
      setBenefits(benefitBody.benefits ?? []);
      setMembers(benefitBody.members ?? []);
      setIssuerCreditPatterns(benefitBody.recurringCredits ?? []);
      setIssuerPurchasePatterns(benefitBody.recurringPurchases ?? []);
      setIssuerUseCandidates(benefitBody.issuerUseCandidates ?? []);
      setIssuerUseExceptions(benefitBody.issuerUseExceptions ?? []);
      setIssuerPurchaseCandidates(benefitBody.issuerPurchaseCandidates ?? []);
      setIssuerPurchaseExceptions(benefitBody.issuerPurchaseExceptions ?? []);
      setCardIssuerRewards(benefitBody.cardIssuerRewards ?? []);
      setIssuerCoverage(benefitBody.issuerCoverage ?? { state: "not_connected", checkedCount: 0, authorizedCount: 0, moreAvailable: false });
      setBenefitCursor(benefitBody.nextCursor ?? null);
      setUses(usesBody.uses ?? []);
      setUsesCursor(usesBody.nextCursor ?? null);
      setCards(cardRecords);
    } catch (error) { setLoadError(error instanceof Error ? error.message : "Could not load private benefit records."); }
    finally { setLoading(false); }
  }

  useEffect(() => { void refresh(); }, [selectedMemberId]);

  async function loadMore(field: "benefits" | "uses") {
    const cursor = field === "benefits" ? benefitCursor : usesCursor;
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    setMessage("");
    try {
      const url = new URL(field === "benefits" ? "/api/v1/wallet/benefits" : "/api/v1/wallet/benefits/usage", window.location.origin);
      url.searchParams.set("limit", "100");
      url.searchParams.set("cursor", cursor);
      if (field === "benefits" && selectedMemberId) url.searchParams.set("memberId", selectedMemberId);
      const response = await fetch(url, { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error("Could not load the next private page.");
      if (field === "benefits") {
        setBenefits((current) => [...current, ...(body.benefits ?? [])]);
        setCardIssuerRewards(body.cardIssuerRewards ?? cardIssuerRewards);
        setIssuerUseCandidates(body.issuerUseCandidates ?? []);
        setIssuerUseExceptions(body.issuerUseExceptions ?? []);
        setIssuerPurchaseCandidates(body.issuerPurchaseCandidates ?? []);
        setIssuerPurchaseExceptions(body.issuerPurchaseExceptions ?? []);
        setBenefitCursor(body.nextCursor ?? null);
      } else {
        setUses((current) => [...current, ...(body.uses ?? [])]);
        setUsesCursor(body.nextCursor ?? null);
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not load the next private page."); }
    finally { setLoadingMore(false); }
  }

  async function createBenefit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const patternRef = String(values.get("issuerCreditPatternRef") ?? "");
    const selectedPattern = issuerCreditPatterns.find((item) => item.sourceEvidenceRef === patternRef) ?? null;
    const confirmPattern = values.get("ownerConfirmedIssuerCreditMatch") === "on";
    const purchasePatternRef = String(values.get("issuerPurchasePatternRef") ?? "");
    const selectedPurchasePattern = issuerPurchasePatterns.find((item) => item.sourceEvidenceRef === purchasePatternRef) ?? null;
    const confirmPurchasePattern = values.get("ownerConfirmedIssuerPurchaseMatch") === "on";
    if ((patternRef && !confirmPattern) || (!patternRef && confirmPattern)) {
      setMessage("Select a repeated issuer credit and confirm its link to this exact benefit, or leave both fields clear.");
      return;
    }
    const cardForPattern = cards.find((card) => card.recordRef === String(values.get("accountRef") ?? ""));
    const cardAccountRef = cardForPattern && typeof cardForPattern.data.issuerAccountRef === "string" ? cardForPattern.data.issuerAccountRef : null;
    if (selectedPattern && selectedPattern.issuerAccountRef !== cardAccountRef) {
      setMessage("Choose the card account that produced this repeated credit pattern.");
      return;
    }
    if ((purchasePatternRef && !confirmPurchasePattern) || (!purchasePatternRef && confirmPurchasePattern)) {
      setMessage("Select a repeated purchase descriptor and confirm its link to this exact benefit, or leave both fields clear.");
      return;
    }
    if (selectedPurchasePattern && selectedPurchasePattern.issuerAccountRef !== cardAccountRef) {
      setMessage("Choose the card account that produced this repeated purchase descriptor.");
      return;
    }
    const data = {
      label: String(values.get("label") ?? "").trim(),
      accountRef: String(values.get("accountRef") ?? ""),
      currency: "USD",
      cap: String(values.get("cap") ?? "").trim(),
      cadence: String(values.get("cadence") ?? "") || null,
      timezone: String(values.get("timezone") ?? "").trim() || null,
      anniversaryAnchor: String(values.get("anniversaryAnchor") ?? "") || null,
      effectiveFrom: String(values.get("effectiveFrom") ?? "") || null,
      effectiveTo: String(values.get("effectiveTo") ?? "") || null,
      scope: String(values.get("scope") ?? "account"),
      enrollmentRequirement: String(values.get("enrollmentRequirement") ?? "unknown"),
      enrollmentState: String(values.get("enrollmentState") ?? "unknown"),
      termsState: String(values.get("termsState") ?? "unknown"),
      sourceEvidenceRef: String(values.get("sourceEvidenceRef") ?? "").trim() || null,
      sourceLabel: String(values.get("sourceLabel") ?? "").trim() || null,
      sourceAsOf: String(values.get("sourceAsOf") ?? "") || null,
      ownerConfirmedTerms: values.get("ownerConfirmedTerms") === "on",
      ownerConfirmedEnrollment: values.get("ownerConfirmedEnrollment") === "on",
      issuerCreditMatch: selectedPattern && confirmPattern ? {
        version: 1,
        descriptor: selectedPattern.descriptor,
        sourceEvidenceRef: selectedPattern.sourceEvidenceRef,
        sourceAsOf: selectedPattern.sourceAsOf,
        observedCount: selectedPattern.observedCount,
        distinctMonthCount: selectedPattern.distinctMonthCount,
        ownerConfirmed: true,
      } : null,
      issuerPurchaseMatch: selectedPurchasePattern && confirmPurchasePattern ? {
        version: 1,
        descriptor: selectedPurchasePattern.descriptor,
        sourceEvidenceRef: selectedPurchasePattern.sourceEvidenceRef,
        sourceAsOf: selectedPurchasePattern.sourceAsOf,
        observedCount: selectedPurchasePattern.observedCount,
        distinctMonthCount: selectedPurchasePattern.distinctMonthCount,
        ownerConfirmed: true,
      } : null,
    };
    const usedIssuerSnapshot = typeof data.sourceEvidenceRef === "string" && data.sourceEvidenceRef.startsWith("familyos://issuer-benefit-snapshot/");
    const action = editingCatalogDraft
      ? { expectedVersion: editingCatalogDraft.version, clientActionId: crypto.randomUUID(), data }
      : stableBenefit.get(data);
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch(editingCatalogDraft ? `/api/v1/wallet/benefits/${editingCatalogDraft.rule.id}` : "/api/v1/wallet/benefits", {
        method: editingCatalogDraft ? "PATCH" : "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(action),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error === "source_evidence_unavailable" ? "This official source is stale, mismatched to the benefit, or no longer supports these exact values. Refresh and review the current evidence." :
        body.error === "not_found" ? "This private draft is unavailable. Refresh the benefit list before continuing." :
          body.error === "version_conflict" ? "This benefit draft changed in another session. Refresh and review its current version." :
            body.error === "benefit_account_immutable" ? "A benefit draft stays attached to the card that produced its public hint." : "The benefit record could not be saved. Check its amount, dates, cadence, and source.");
      form.reset();
      setSelectedBenefitAccountRef("");
      setBenefitName("");
      setBenefitCap("");
      setBenefitCadence("");
      setCatalogReview(null);
      setEditingCatalogDraft(null);
      setIssuerEvidenceRef("");
      setIssuerEvidenceLabel("");
      setIssuerEvidenceAsOf("");
      setIssuerEffectiveFrom("");
      setIssuerEffectiveTo("");
      setIssuerEnrollmentRequirement("");
      setIssuerEvidenceQuote("");
      stableBenefit.clear();
      await refresh();
      setMessage(editingCatalogDraft
        ? usedIssuerSnapshot ? "Official-source candidate reviewed for this card. The saved terms remain owner-confirmed; applicability was not inferred."
          : "Catalog hint updated from your private review. It can affect a balance or transaction match only after exact terms and evidence are confirmed."
        : "Benefit terms saved privately. A balance appears only after exact terms, timezone, enrollment, and evidence are confirmed.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "The benefit record could not be saved."); }
    finally { setSaving(false); }
  }

  async function createUse(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const benefitRef = String(values.get("benefitRef") ?? "");
    const selected = benefits.find((item) => item.rule.id === benefitRef)?.rule;
    const data = {
      benefitRef,
      amount: String(values.get("amount") ?? "").trim(),
      date: String(values.get("date") ?? "") || null,
      subjectMemberId: selected?.scope === "eligible_party" ? String(values.get("subjectMemberId") ?? "") || null : null,
      subjectEligibilityState: selected?.scope === "eligible_party" ? String(values.get("subjectEligibilityState") ?? "unknown") : "not_applicable",
      posting: String(values.get("posting") ?? "pending"),
      evidenceState: String(values.get("evidenceState") ?? "unknown"),
      sourceEvidenceRef: String(values.get("sourceEvidenceRef") ?? "").trim() || null,
      sourceLabel: String(values.get("sourceLabel") ?? "").trim() || null,
      ownerConfirmedUse: values.get("ownerConfirmedUse") === "on",
      ownerConfirmedSubjectEligibility: selected?.scope === "eligible_party" && values.get("ownerConfirmedUse") === "on",
      sourceAsOf: String(values.get("sourceAsOf") ?? "") || null,
      reversalOf: String(values.get("reversalOf") ?? "") || null,
    };
    const action = stableUse.get(data);
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/v1/wallet/benefits/usage", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(action),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error === "source_evidence_unavailable" ? "Only your private clean-scanned attachment can confirm this use." :
        body.error === "reversal_requires_owner_evidence" ? "An issuer credit reversal needs a posted date and your confirmation against a private clean-scanned statement." :
          body.error === "reversal_amount_exceeds_remaining" ? "This reversal exceeds the remaining amount of the original posted credit." :
            body.error === "reversal_original_invalid" ? "Choose an exact posted credit for the same benefit, member and allowance period." :
              body.error === "not_found" ? "Choose one of your private benefit records and an active household member." : "The usage event could not be saved. Check its amount, date, and evidence.");
      form.reset();
      setSelectedBenefitId("");
      stableUse.clear();
      await refresh();
      setMessage("Benefit use or issuer credit reversal saved privately. Unverified activity remains pending and is not subtracted from confirmed value.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "The usage event could not be saved."); }
    finally { setSaving(false); }
  }

  function issuerUseAction(candidate: IssuerBenefitCandidate) {
    const data = {
      benefitRef: candidate.benefitRef,
      amount: usdInput(candidate.amountMinor),
      date: candidate.date,
      subjectMemberId: null,
      subjectEligibilityState: "not_applicable",
      posting: candidate.posting,
      evidenceState: "unknown",
      sourceEvidenceRef: candidate.sourceEvidenceRef,
      sourceLabel: candidate.sourceLabel,
      ownerConfirmedUse: true,
      ownerConfirmedSubjectEligibility: false,
      sourceAsOf: candidate.date,
      reversalOf: null,
    };
    const fingerprint = JSON.stringify(data);
    const pending = pendingIssuerUseActions.current.get(candidate.observationRef);
    const action = pending?.fingerprint === fingerprint
      ? pending
      : { fingerprint, recordRef: candidate.recordRef, clientActionId: crypto.randomUUID() };
    pendingIssuerUseActions.current.set(candidate.observationRef, action);
    return { recordRef: candidate.recordRef, clientActionId: action.clientActionId, data };
  }

  async function persistIssuerUse(candidate: IssuerBenefitCandidate) {
    const action = issuerUseAction(candidate);
    const response = await fetch("/api/v1/wallet/benefits/usage", {
      method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(action),
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error === "issuer_observation_unavailable" ? "The issuer source is no longer available; no use was counted." :
      body.error === "issuer_credit_already_reconciled" ? "This credit is already linked to another benefit." :
        body.error === "issuer_credit_confirmation_required" ? "The exact match needs review. Refresh the issuer credit list before confirming." :
          body.error === "issuer_credit_observation_does_not_match" ? "The current issuer observation no longer matches this benefit; refresh the review." :
            "The issuer credit could not be confirmed. Refresh the source and review it again.");
    pendingIssuerUseActions.current.delete(candidate.observationRef);
  }

  async function confirmIssuerUse(candidate: IssuerBenefitCandidate) {
    setSaving(true);
    setMessage("");
    try {
      await persistIssuerUse(candidate);
      await refresh();
      setMessage("Issuer credit linked to the benefit. Pending credits remain pending; eligibility stays unknown.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "The issuer credit could not be confirmed."); }
    finally { setSaving(false); }
  }

  async function confirmIssuerUseGroup(candidates: IssuerBenefitCandidate[]) {
    if (candidates.length < 2 || saving) return;
    setSaving(true);
    setMessage("");
    let recorded = 0;
    let unresolved = 0;
    try {
      for (const candidate of candidates) {
        try {
          await persistIssuerUse(candidate);
          recorded += 1;
        } catch {
          unresolved += 1;
        }
      }
      await refresh();
      setMessage(unresolved === 0
        ? `Recorded ${recorded} matched issuer credits. Eligibility remains unknown.`
        : recorded === 0
          ? `No credits were recorded. ${unresolved} matches need a fresh source review.`
          : `Recorded ${recorded} of ${candidates.length} matches. ${unresolved} could not be recorded and need a fresh source review.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The issuer credit group could not be refreshed.");
    } finally { setSaving(false); }
  }

  async function confirmIssuerPurchaseUse(candidate: IssuerBenefitPurchaseCandidate, amount: string) {
    const trimmedAmount = amount.trim();
    if (!trimmedAmount || !/^(?:0|[1-9]\d{0,10})(?:\.\d{1,2})?$/.test(trimmedAmount)) {
      setMessage("Enter the exact benefit amount shown by the issuer or your reviewed receipt.");
      return;
    }
    const [whole, fraction = ""] = trimmedAmount.split(".");
    const amountMinor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
    if (amountMinor <= 0n || amountMinor > BigInt(candidate.amountMinor)) {
      setMessage("The benefit amount must be positive and no greater than this purchase. Check the issuer record.");
      return;
    }
    const data = {
      benefitRef: candidate.benefitRef,
      amount: trimmedAmount,
      date: candidate.date,
      subjectMemberId: null,
      subjectEligibilityState: "not_applicable",
      posting: candidate.posting,
      evidenceState: "unknown",
      sourceEvidenceRef: candidate.sourceEvidenceRef,
      sourceLabel: candidate.sourceLabel,
      ownerConfirmedUse: true,
      ownerConfirmedSubjectEligibility: false,
      sourceAsOf: candidate.date,
      reversalOf: null,
    };
    const action = stableUse.get(data);
    action.recordRef = candidate.recordRef;
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/v1/wallet/benefits/usage", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(action),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error === "issuer_transaction_replay_conflict"
        ? "This purchase already has a different saved use. Refresh and review the existing amount."
        : body.error === "issuer_purchase_observation_does_not_match" || body.error === "issuer_purchase_use_does_not_match"
        ? "The current purchase no longer matches this benefit rule. Refresh the issuer source and review it again."
        : body.error === "issuer_purchase_match_ambiguous" ? "This purchase matches more than one benefit, so no use was saved."
          : body.error === "issuer_transaction_already_reconciled" ? "This purchase is already linked to another benefit."
            : "The owner-confirmed amount could not be saved. Check it against the issuer record and retry.");
      stableUse.clear();
      await refresh();
      setMessage("Owner-confirmed benefit amount saved from this issuer purchase. The merchant match does not establish eligibility.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "The owner-confirmed amount could not be saved."); }
    finally { setSaving(false); }
  }

  const eligiblePartySelected = benefits.find((item) => item.rule.id === selectedBenefitId)?.rule.scope === "eligible_party";
  const reversibleUses = uses.flatMap((use) => {
    const data = use.data;
    if (use.status !== "active" || data.benefitId !== selectedBenefitId || data.posting !== "posted" || data.evidence !== "confirmed" || data.reversalOf) return [];
    const amount = Number.isSafeInteger(data.amountMinor) ? data.amountMinor as number : 0;
    const reversed = uses.filter((candidate) => candidate.status === "active" && candidate.data.reversalOf === use.recordRef && candidate.data.posting === "posted")
      .reduce((sum, candidate) => sum + (Number.isSafeInteger(candidate.data.amountMinor) ? Math.abs(candidate.data.amountMinor as number) : 0), 0);
    const remainingMinor = amount - reversed;
    return remainingMinor > 0 ? [{ ...use, remainingMinor }] : [];
  });
  const selectedPatternCard = cards.find((card) => card.recordRef === selectedBenefitAccountRef);
  const selectedPatternAccountRef = typeof selectedPatternCard?.data.issuerAccountRef === "string" ? selectedPatternCard.data.issuerAccountRef : null;
  const patternsForSelectedCard = selectedPatternAccountRef
    ? issuerCreditPatterns.filter((pattern) => pattern.issuerAccountRef === selectedPatternAccountRef)
    : [];
  const purchasePatternsForSelectedCard = selectedPatternAccountRef
    ? issuerPurchasePatterns.filter((pattern) => pattern.issuerAccountRef === selectedPatternAccountRef)
    : [];
  const catalogDraftByKey = new Map(benefits.flatMap((item) => item.rule.catalogHint
    ? [[`${item.rule.accountId}\u0000${item.rule.catalogHint.productId}\u0000${item.rule.catalogHint.benefitId}`, item] as const]
    : []));
  const catalogTermSuggestion = useMemo(() => parseCatalogBenefitTermSuggestion(catalogReview?.description ?? ""), [catalogReview]);
  const catalogOutlines: CatalogOutline[] = cards.filter((card) => card.status === "active").flatMap((card) => {
    if (!Array.isArray(card.data.catalogBenefitOutlines)) return [];
    const productId = typeof card.data.catalogProductId === "string" ? card.data.catalogProductId : "";
    if (!productId) return [];
    return card.data.catalogBenefitOutlines.flatMap((raw) => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
      const outline = raw as Record<string, unknown>;
      if (typeof outline.id !== "string" || !outline.id || typeof outline.title !== "string" || !outline.title.trim() || typeof outline.description !== "string" || !outline.description.trim()) return [];
      const attribution = outline.source === "issuer" ? "Issuer source" : outline.source === "co-brand" ? "Co-brand source" : outline.source === "network" ? "Network source" : "Community source";
      return [{
        accountRef: card.recordRef,
        productId,
        benefitId: outline.id,
        account: accountLabel(card),
        title: outline.title,
        description: outline.description,
        category: typeof outline.category === "string" ? outline.category : null,
        attribution,
        lastVerified: typeof card.data.catalogLastVerified === "string" ? card.data.catalogLastVerified : null,
        productUrl: catalogProductUrl(card.data),
        officialUrlWithheld: card.data.catalogOfficialUrlWithheld === true,
        sourceCount: Number.isSafeInteger(card.data.catalogSourceCount) && Number(card.data.catalogSourceCount) > 0 ? Number(card.data.catalogSourceCount) : 0,
        sourceOmissionCount: Number.isSafeInteger(card.data.catalogSourceOmissionCount) && Number(card.data.catalogSourceOmissionCount) > 0 ? Number(card.data.catalogSourceOmissionCount) : 0,
      }];
    });
  });
  const catalogOutlineGroups = [...catalogOutlines.reduce((groups, outline) => {
    const group = groups.get(outline.accountRef) ?? { accountRef: outline.accountRef, account: outline.account, outlines: [] as CatalogOutline[], sourceCount: 0, sourceOmissionCount: 0, officialUrlWithheld: false };
    group.outlines.push(outline);
    group.sourceCount = Math.max(group.sourceCount, outline.sourceCount);
    group.sourceOmissionCount = Math.max(group.sourceOmissionCount, outline.sourceOmissionCount);
    group.officialUrlWithheld ||= outline.officialUrlWithheld;
    groups.set(outline.accountRef, group);
    return groups;
  }, new Map<string, { accountRef: string; account: string; outlines: CatalogOutline[]; sourceCount: number; sourceOmissionCount: number; officialUrlWithheld: boolean }>()).values()];
  const issuerPurchaseGroups = [...issuerPurchaseCandidates.reduce((groups, candidate) => {
    const key = `${candidate.benefitRef}\u0000${candidate.descriptor}`;
    const group = groups.get(key) ?? { benefitRef: candidate.benefitRef, benefitLabel: candidate.benefitLabel, descriptor: candidate.descriptor, candidates: [] as IssuerBenefitPurchaseCandidate[] };
    group.candidates.push(candidate);
    groups.set(key, group);
    return groups;
  }, new Map<string, { benefitRef: string; benefitLabel: string; descriptor: string; candidates: IssuerBenefitPurchaseCandidate[] }>()).values()];

  function focusBenefitReviewInput() {
    const input = benefitNameInput.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    benefitTermsDisclosure.current?.scrollIntoView({ block: "start" });
    if (!window.matchMedia("(max-width: 767px)").matches) return;
    const navigation = document.querySelector<HTMLElement>(".mobile-nav");
    if (!navigation) return;
    const overlap = input.getBoundingClientRect().bottom - navigation.getBoundingClientRect().top + 8;
    if (overlap > 0) window.scrollBy(0, Math.ceil(overlap));
  }

  function startCatalogTermsReview(outline: CatalogOutline) {
    setEditingCatalogDraft(null);
    setIssuerEvidenceRef("");
    setIssuerEvidenceLabel("");
    setIssuerEvidenceAsOf("");
    setIssuerEffectiveFrom("");
    setIssuerEffectiveTo("");
    setIssuerEnrollmentRequirement("");
    setIssuerEvidenceQuote("");
    setSelectedBenefitAccountRef(outline.accountRef);
    setBenefitName(outline.title);
    const suggestion = parseCatalogBenefitTermSuggestion(outline.description);
    setBenefitCap(suggestion?.cap ?? "");
    setBenefitCadence(suggestion?.cadence ?? "");
    setCatalogReview(outline);
    if (benefitTermsDisclosure.current) benefitTermsDisclosure.current.open = true;
    requestAnimationFrame(focusBenefitReviewInput);
  }

  function startCatalogDraftReview(draft: Benefit, preferIssuerSnapshot = false) {
    const hint = draft.rule.catalogHint;
    if (!hint) return;
    setEditingCatalogDraft(draft);
    setSelectedBenefitAccountRef(draft.rule.accountId);
    setBenefitName(hint.title);
    const scheduleField = hint.issuerTerms?.terms.amountSchedule;
    const lastCheckedAt = hint.issuerTerms?.lastCheckedAt ?? hint.issuerTerms?.capturedAt ?? null;
    const freshnessKnown = hint.issuerTerms?.sources.some((source) => source.freshness === "fresh" || source.freshness === "stale") ?? false;
    const sourceFresh = freshnessKnown
      ? hint.issuerTerms?.sources.some((source) => source.matchedBenefit !== false && source.freshness === "fresh" && source.editionFreshness !== "stale") ?? false
      : Boolean(lastCheckedAt && Number.isFinite(Date.parse(lastCheckedAt)) && Date.now() - Date.parse(lastCheckedAt) <= 45 * 86_400_000 &&
        !hint.issuerTerms?.sources.some((source) => source.editionFreshness === "stale"));
    const today = new Date().toISOString().slice(0, 10);
    const effectiveFrom = hint.issuerTerms?.terms.effectiveFrom;
    const effectiveTo = hint.issuerTerms?.terms.effectiveTo;
    const effectiveDatesUncertain = [effectiveFrom, effectiveTo].some((field) => field?.state === "disputed" || field?.state === "stale");
    const effectiveToIsCurrent = effectiveTo?.state === "unknown" || effectiveTo?.state === undefined ||
      (effectiveTo.state === "observed_unconfirmed" && isDateOnly(effectiveTo.value) && effectiveTo.value >= today);
    const explicitlyEffectiveNow = !effectiveDatesUncertain && effectiveFrom?.state === "observed_unconfirmed" &&
      isDateOnly(effectiveFrom.value) && effectiveFrom.value <= today && effectiveToIsCurrent;
    const schedules = sourceFresh && scheduleField?.state === "observed_unconfirmed" && Array.isArray(scheduleField.value)
      ? scheduleField.value.filter((item): item is { amountMinor: string; cadence?: string | null; kind?: string; alternative?: boolean; scope?: string } => Boolean(item && typeof item === "object" && typeof (item as { amountMinor?: unknown }).amountMinor === "string" && /^\d{1,12}$/.test((item as { amountMinor: string }).amountMinor)))
      : [];
    const supportedResetCadences = ["monthly", "quarterly", "semiannual", "calendar_annual", "anniversary"];
    const singleSchedule = explicitlyEffectiveNow && schedules.length === 1 && schedules[0].alternative !== true &&
      issuerBenefitScheduleScope(schedules[0].scope) === "account" &&
      ["statement_credit", "closed_loop_cash", "fee_reimbursement"].includes(String((schedules[0] as { kind?: unknown }).kind)) &&
      supportedResetCadences.includes(String(schedules[0].cadence)) ? schedules[0] : null;
    const exactMinor = singleSchedule ? Number(singleSchedule.amountMinor) : null;
    const exactScheduleCadence = singleSchedule && ["monthly", "quarterly", "semiannual", "calendar_annual", "anniversary"].includes(String(singleSchedule.cadence))
      ? String(singleSchedule.cadence) : null;
    const scheduleCandidate = singleSchedule ? scheduleField?.candidates.find((item) => {
      const candidate = item && typeof item === "object" ? item as Record<string, unknown> : null;
      return Boolean(candidate && candidate.amountMinor === singleSchedule.amountMinor && candidate.kind === singleSchedule.kind &&
        candidate.cadence === singleSchedule.cadence && candidate.alternative !== true && issuerBenefitScheduleScope(candidate.scope) === "account" &&
        typeof candidate.snapshotRef === "string");
    }) as Record<string, unknown> | undefined : undefined;
    const candidateSnapshotRef = typeof scheduleCandidate?.snapshotRef === "string" ? scheduleCandidate.snapshotRef : null;
    const issuerSource = candidateSnapshotRef
      ? hint.issuerTerms?.sources.find((source) => source.snapshotRef === candidateSnapshotRef && source.matchedBenefit === true && source.freshness === "fresh" && source.editionFreshness !== "stale")
      : undefined;
    const sourceEffectiveFrom = isDateOnly(scheduleCandidate?.effectiveFrom) ? scheduleCandidate.effectiveFrom : "";
    const sourceEffectiveTo = isDateOnly(scheduleCandidate?.effectiveTo) ? scheduleCandidate.effectiveTo : "";
    const hasCurrentScheduleDates = Boolean((sourceEffectiveFrom || sourceEffectiveTo) &&
      (!sourceEffectiveFrom || sourceEffectiveFrom <= today) && (!sourceEffectiveTo || sourceEffectiveTo >= today));
    const scheduleQuote = scheduleField?.evidence.find((item) => item.snapshotRef === candidateSnapshotRef && item.quote)?.quote ?? null;
    const issuerEvidenceReady = Boolean(preferIssuerSnapshot && singleSchedule && scheduleCandidate && candidateSnapshotRef && issuerSource &&
      issuerSource.capturedAt && Number.isFinite(Date.parse(issuerSource.capturedAt)) && hasCurrentScheduleDates);
    const sourceEnrollment = hint.issuerTerms?.terms.enrollmentRequirement;
    const sourceHasEnrollment = sourceEnrollment?.state === "observed_unconfirmed" &&
      sourceEnrollment.evidence.some((item) => item.snapshotRef === candidateSnapshotRef) &&
      ["required", "not_required"].includes(String(sourceEnrollment.value));
    setIssuerEvidenceRef(issuerEvidenceReady ? `familyos://issuer-benefit-snapshot/${candidateSnapshotRef}` : "");
    setIssuerEvidenceLabel(issuerEvidenceReady && issuerSource ? `Official issuer source · ${new URL(issuerSource.url).hostname}` : "");
    setIssuerEvidenceAsOf(issuerEvidenceReady && issuerSource ? issuerSource.capturedAt.slice(0, 10) : "");
    setIssuerEffectiveFrom(issuerEvidenceReady ? sourceEffectiveFrom : "");
    setIssuerEffectiveTo(issuerEvidenceReady ? sourceEffectiveTo : "");
    setIssuerEnrollmentRequirement(issuerEvidenceReady ? sourceHasEnrollment ? String(sourceEnrollment!.value) : "unknown" : "");
    setIssuerEvidenceQuote(issuerEvidenceReady && scheduleQuote ? scheduleQuote : "");
    setBenefitCap(issuerEvidenceReady && exactMinor !== null && Number.isSafeInteger(exactMinor)
      ? usdInput(exactMinor) : draft.rule.capMinor == null ? exactMinor !== null && Number.isSafeInteger(exactMinor) ? usdInput(exactMinor) : "" : usdInput(draft.rule.capMinor));
    setBenefitCadence(issuerEvidenceReady ? exactScheduleCadence ?? "" : draft.rule.cadence ?? exactScheduleCadence ?? "");
    setCatalogReview({
      accountRef: draft.rule.accountId,
      productId: hint.productId,
      benefitId: hint.benefitId,
      account: accountLabel(cards.find((card) => card.recordRef === draft.rule.accountId) ?? { recordRef: draft.rule.accountId, recordType: "card_account", status: "active", version: 1, data: {} }),
      title: hint.title,
      description: hint.description,
      category: hint.category,
      attribution: hint.attribution === "issuer" ? "Issuer source" : hint.attribution === "co-brand" ? "Co-brand source" : hint.attribution === "network" ? "Network source" : "Community source",
      lastVerified: hint.lastVerified,
      productUrl: safeProductUrl(hint.officialUrl) ?? safeProductUrl(hint.sourceUrls[0]),
      officialUrlWithheld: hint.officialUrlWithheld,
      sourceCount: hint.sourceCount,
      sourceOmissionCount: hint.sourceOmissionCount,
    });
    if (benefitTermsDisclosure.current) benefitTermsDisclosure.current.open = true;
    requestAnimationFrame(focusBenefitReviewInput);
  }

  useEffect(() => {
    const target = new URLSearchParams(window.location.search).get("benefitRef");
    if (!target || !/^[0-9a-f-]{36}$/i.test(target) || loading || loadingMore || routedBenefitRef.current === target) return;
    const draft = benefits.find((item) => item.rule.id === target);
    if (draft) {
      routedBenefitRef.current = target;
      startCatalogDraftReview(draft, true);
    } else if (benefitCursor) {
      if (!routedBenefitPageCursors.current.has(benefitCursor)) {
        routedBenefitPageCursors.current.add(benefitCursor);
        void loadMore("benefits");
      } else {
        routedBenefitRef.current = target;
        setMessage("That benefit review could not be reached in the current private wallet list.");
      }
    } else {
      routedBenefitRef.current = target;
      setMessage("That benefit review is no longer available in this private wallet.");
    }
  }, [benefits, benefitCursor, loading, loadingMore]);

  async function prepareCatalogBenefitDrafts(accountRef: string) {
    if (saving || catalogPreparingAccountRef) return;
    setCatalogPreparingAccountRef(accountRef);
    setMessage("");
    try {
      const response = await fetch("/api/v1/wallet/benefits/catalog-drafts", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ accountRef }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error === "current_catalog_product_required"
        ? "This saved card has no current pinned product outline to prepare."
        : "Public benefit hints could not be prepared. Refresh the private wallet and try again.");
      await refresh();
      setMessage(`${body.createdCount} private review draft${body.createdCount === 1 ? "" : "s"} prepared; ${body.alreadyPreparedCount} already existed. Allowances, enrollment, applicability, and source coverage remain unknown until exact terms are reviewed.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Public benefit hints could not be prepared.");
    } finally { setCatalogPreparingAccountRef(""); }
  }

  return <div className="grid inbox-layout wallet-benefits-workspace">
    <div className="status-line"><span className="status-mark" aria-hidden="true" /><span>Source coverage: <strong>unknown</strong> · issuer benefit feed: not connected · issuer catalog coverage: unknown. <Link className="wallet-source-link" href="/integrations">Review sources</Link></span></div>
    {cardIssuerRewards.length > 0 && <section className="wallet-product-reward-intelligence" aria-labelledby="wallet-product-rewards-heading">
      <header><div><h2 id="wallet-product-rewards-heading">Card reward rules</h2><p>Official issuer clauses are acquired and tracked automatically. Undated terms remain candidates and never feed confirmed earning calculations.</p></div><Link href="/wallet/rewards">Rewards ledger</Link></header>
      <div className="wallet-product-reward-list">{cardIssuerRewards.map((cardRewards) => {
        const reconciliation = cardRewards.reconciliation;
        return <article key={cardRewards.cardRef}>
        <div className="wallet-product-reward-title"><strong>{cardRewards.productName}</strong><span>{cardRewards.sources.length} official source{cardRewards.sources.length === 1 ? "" : "s"} · account applicability unknown
          {reconciliation.conflictCount > 0 ? ` · ${reconciliation.conflictCount} source disagreement${reconciliation.conflictCount === 1 ? "" : "s"}`
            : reconciliation.sourceVariantCount > 0 ? ` · ${reconciliation.sourceVariantCount} unresolved rate variant${reconciliation.sourceVariantCount === 1 ? "" : "s"}`
            : reconciliation.corroboratedGroupCount > 0 ? ` · ${reconciliation.corroboratedGroupCount} exact clause${reconciliation.corroboratedGroupCount === 1 ? "" : "s"} agree` : ""}
        </span></div>
        {reconciliation.conflictCount > 0 && <details className="wallet-product-reward-conflicts">
          <summary>Review {reconciliation.conflictCount} source disagreement{reconciliation.conflictCount === 1 ? "" : "s"}</summary>
          <p>Matching exact clause structures have different values. No current or personalized earning rate is selected.</p>
          <ul>{reconciliation.conflicts.map((conflict, index) => <li key={`${conflict.state}-${index}`}>
            <strong>{conflict.state.replaceAll("_", " ")}</strong>
            {conflict.candidates.map((candidate, candidateIndex) => {
              const candidateHref = candidate.sourceUrl ? safeProductUrl(candidate.sourceUrl) : null;
              const rate = candidate.rate;
              const value = cardRewardRateCandidateLabel(rate);
              return <div key={`${candidate.sourceId}-${candidateIndex}`}>
                <span>{candidateHref ? <a href={candidateHref} target="_blank" rel="noopener noreferrer">{new URL(candidateHref).hostname}</a> : "Issuer source"} · {value}
                  {rate.effectiveFrom || rate.effectiveTo ? ` · effective ${rate.effectiveFrom ?? "start unknown"} through ${rate.effectiveTo ?? "no end stated"}` : " · effective dates unknown"}
                </span>
                <blockquote>{candidate.sourceClause}</blockquote>
              </div>;
            })}
          </li>)}</ul>
        </details>}
        {reconciliation.sourceVariantCount > 0 && <details className="wallet-product-reward-conflicts">
          <summary>Review {reconciliation.sourceVariantCount} unresolved rate variant{reconciliation.sourceVariantCount === 1 ? "" : "s"}</summary>
          <p>This source contains different rates with the same clause structure. They may be separate tiers; the conditions were not extracted, so no rate is selected.</p>
          <ul>{reconciliation.sourceVariants.map((variant, index) => <li key={`${variant.state}-${index}`}>
            <strong>{variant.state.replaceAll("_", " ")}</strong>
            {variant.candidates.map((candidate, candidateIndex) => {
              const candidateHref = candidate.sourceUrl ? safeProductUrl(candidate.sourceUrl) : null;
              const rate = candidate.rate;
              const value = cardRewardRateCandidateLabel(rate);
              return <div key={`${candidate.sourceId}-${candidateIndex}`}>
                <span>{candidateHref ? <a href={candidateHref} target="_blank" rel="noopener noreferrer">{new URL(candidateHref).hostname}</a> : "Issuer source"} · {value}
                  {rate.effectiveFrom || rate.effectiveTo ? ` · effective ${rate.effectiveFrom ?? "start unknown"} through ${rate.effectiveTo ?? "no end stated"}` : " · effective dates unknown"}
                </span>
                <blockquote>{candidate.sourceClause}</blockquote>
              </div>;
            })}
          </li>)}</ul>
        </details>}
        {cardRewards.sources.map((source) => {
          const rateField = source.program.terms.rewardRate;
          const rates = (rateField?.candidates ?? []).filter((item): item is CardRewardRate => Boolean(item && typeof item === "object" && typeof (item as { basis?: unknown }).basis === "string" && typeof (item as { unit?: unknown }).unit === "string"));
          const promotionField = source.program.terms.rewardPromotions;
          const promotions = (promotionField?.candidates ?? []).filter((item): item is CardRewardPromotion => Boolean(item && typeof item === "object" &&
            typeof (item as { basis?: unknown }).basis === "string" && typeof (item as { bonusRateBps?: unknown }).bonusRateBps === "string" &&
            typeof (item as { unit?: unknown }).unit === "string"));
          const sourceHref = safeProductUrl(source.url);
          const clauses = ["eligibility", "exclusions", "refundTreatment", "expiration", "stacking"]
            .flatMap((field) => (source.program.terms[field]?.candidates ?? []).filter((item): item is string => typeof item === "string")
              .slice(0, 3).map((text) => ({ field, text })));
          return <div className="wallet-product-reward-source" key={source.snapshotRef}>
            <div className="wallet-product-reward-source-meta"><span>{sourceHref ? <a href={sourceHref} target="_blank" rel="noopener noreferrer">{new URL(sourceHref).hostname}</a> : "Issuer source"}</span><span>checked {source.lastCheckedAt?.slice(0, 10) ?? source.capturedAt.slice(0, 10)} · fetch {source.fetchFreshness} · edition {source.sourceAsOf ?? "not stated"}</span></div>
            {rates.length > 0 ? <ul aria-label={`${cardRewards.productName} source reward rates`}>{rates.map((rate, index) => {
              const capCadence = rewardCadenceLabel(rate.capSpendCadence ?? rate.cadence);
              const rateCadence = rewardCadenceLabel(rate.cadence);
              const cap = rate.capSpendMinor
                ? `up to ${usd(Number(rate.capSpendMinor))} spend${capCadence ? ` per ${capCadence}` : ""}`
                : rateCadence ? `per ${rateCadence}` : null;
              const aboveCapCadence = rewardCadenceLabel(rate.appliesAboveSpendCadence);
              const distinctAboveCadence = aboveCapCadence && aboveCapCadence !== capCadence ? ` per ${aboveCapCadence}` : "";
              const postCapPercent = rewardPercentLabel(rate.aboveCapPercentBps);
              const postCap = postCapPercent && rate.appliesAboveSpendMinor
                ? `then ${postCapPercent} ${rate.unit} above ${usd(Number(rate.appliesAboveSpendMinor))}${distinctAboveCadence}`
                : rate.appliesAboveSpendMinor && rate.aboveCapMultiplier
                  ? `then ${rate.aboveCapMultiplier}× ${rate.unit} above ${usd(Number(rate.appliesAboveSpendMinor))}${distinctAboveCadence}`
                : rate.appliesAboveSpendMinor && rate.aboveCapRewardUnits && rate.aboveCapSpendMinor
                  ? `${rate.aboveCapRewardUnits} ${rate.unit} / ${usd(Number(rate.aboveCapSpendMinor))} above ${usd(Number(rate.appliesAboveSpendMinor))}${distinctAboveCadence}` : null;
              const cadenceAndTiers = [cap, postCap].filter(Boolean).join(" · ") || rateCadence || "Cadence and cap not stated";
              const thresholdTotalUnresolved = rate.basis === "threshold_total_unresolved" && rate.rewardUnits && rate.capSpendMinor;
              return <li key={`${rate.scope ?? rate.unit}-${index}`}>
                <strong>{thresholdTotalUnresolved
                  ? `${rate.rewardUnits} ${rate.unit} total stated · first ${usd(Number(rate.capSpendMinor))} spend`
                  : rate.basis === "units_per_spend" && rate.rewardUnits && rate.spendMinor
                  ? `${rate.rewardUnits} ${rate.unit} / ${usd(Number(rate.spendMinor))} spend`
                  : rate.basis === "percent_of_purchase" && rate.percentBps
                    ? `${rewardPercentLabel(rate.percentBps) ?? "Rate unavailable"} ${rate.unit}`
                    : rate.basis === "issuer_multiplier" && rate.multiplier
                      ? `${rate.multiplier}× ${rate.unit}` : "Issuer reward rate"}</strong>
                <span>{thresholdTotalUnresolved ? `Accrual unit not stated · excluded from spend calculations · ${cadenceAndTiers}`
                  : rate.basis === "issuer_multiplier"
                    ? `Source-stated multiplier · household spend calculation unavailable${cap || postCap ? ` · ${cadenceAndTiers}` : ""}`
                    : cadenceAndTiers}</span>
                {rate.scope && <details><summary>Source clause</summary><p>{rate.scope}</p></details>}
              </li>;
            })}</ul> : <p className="wallet-product-reward-empty">No structured earning rate was extracted from this source.</p>}
            {promotions.map((promotion, index) => {
              const bonusPercent = Number(promotion.bonusRateBps) / 100;
              const statementPeriod = promotion.effectiveFromPeriod?.period;
              const statementLabel = typeof statementPeriod === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(statementPeriod)
                ? new Date(`${statementPeriod}-01T00:00:00.000Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })
                : null;
              const cap = promotion.capUnits && /^\d{1,12}$/.test(promotion.capUnits)
                ? `${Number(promotion.capUnits).toLocaleString("en-US")} ${promotion.capUnit ?? promotion.unit}` : null;
              const eligibility = (promotion.eligibility ?? []).filter((clause) => typeof clause === "string").slice(0, 3);
              return <div className="wallet-product-reward-promotion" key={`${source.snapshotRef}-promotion-${index}`}>
                <div className="wallet-product-reward-promotion-heading"><strong>Limited-time earning boost</strong><span>Source candidate · card eligibility unknown</span></div>
                <p className="wallet-product-reward-promotion-summary">Additional {Number.isFinite(bonusPercent) ? `${bonusPercent.toLocaleString("en-US", { maximumFractionDigits: 2 })}%` : "source-stated"} of base {promotion.unit}
                  {cap ? ` · up to ${cap}` : " · cap unknown"}
                  {statementLabel ? ` · starts with transactions reflected on the ${statementLabel} statement; exact date unknown` : " · start date unknown"}
                  {promotion.effectiveTo ? ` · through ${promotion.effectiveTo}` : " · end date unknown"}</p>
                {eligibility.length > 0 && <p className="wallet-product-reward-promotion-eligibility">Eligibility clauses: {eligibility.join(" ")}</p>}
                <details><summary>Offer terms and source clause</summary>
                  {promotion.scope && <p>{promotion.scope}</p>}
                  {promotion.refundTreatment && <p>Refund treatment: {promotion.refundTreatment}</p>}
                  {promotion.fulfillment && <p>Fulfillment: {promotion.fulfillment}</p>}
                </details>
                <p className="wallet-product-reward-promotion-caveat">Not applied to household estimates. Exact account applicability and statement-cycle timing remain unverified.</p>
              </div>;
            })}
            <p className="wallet-product-reward-caveat">{source.program.sourceAsOf || source.program.sourceEffectiveFrom
              ? `Source date: ${source.program.sourceAsOf ?? source.program.sourceEffectiveFrom}${source.editionFreshness === "stale" ? " · stale edition" : ""}. Effective dates and household applicability remain unverified; these rates do not feed current estimates.`
              : "The issuer page states no edition or effective date. These rates are excluded from current household estimates."}</p>
            {clauses.length > 0 && <details className="wallet-product-reward-conditions"><summary>Eligibility, refunds and other conditions · {clauses.length}</summary><ul>{clauses.map((clause, index) => <li key={`${clause.field}-${index}`}><span>{clause.field === "refundTreatment" ? "Refund treatment" : clause.field}</span><p>{clause.text}</p></li>)}</ul></details>}
          </div>;
        })}
      </article>;
      })}</div>
    </section>}
    <section className="card section-card">
      {loading ? <p role="status">Loading private benefit records…</p> : loadError ? <div className="empty-box wallet-benefit-empty" role="alert"><h2 className="empty-title">Benefits unavailable</h2><p className="empty-copy">Private card and benefit records could not be checked.</p><button className="button" type="button" onClick={() => void refresh()}>Try again</button></div> : cards.length === 0 ? <div className="empty-box wallet-benefit-empty"><h2 className="empty-title">Add a card first</h2><p className="empty-copy">Benefit terms attach to a private card account.</p><Link className="button button-primary" href="/wallet">Open cards</Link></div> : <>
        {benefits.length === 0 && <p className="empty-copy">No saved benefit terms yet.</p>}
        <details className="wallet-manual-entry" ref={benefitTermsDisclosure}>
        <summary>{editingCatalogDraft ? "Review exact terms for this catalog hint" : catalogReview ? "Review exact terms for catalog outline" : "Add exact card benefit terms"}</summary>
        <div className="wallet-manual-entry-body">
          {!catalogReview && <p>{issuerEvidenceRef ? "Review the fresh official passage and confirm that these terms apply to this exact card account. Personalized applicability is never inferred." : editingCatalogDraft ? "Review this private draft against exact issuer evidence. The public outline cannot confirm your account terms." : "Save only exact issuer terms supported by your private evidence. Unknown cadence, timezone, or enrollment keeps the balance unknown."}</p>}
          <form key={`${editingCatalogDraft?.rule.id ?? "new-benefit"}:${issuerEvidenceRef}`} className="wallet-form" onSubmit={createBenefit}>
        {catalogReview && <div className="wallet-catalog-review-context" role="note" aria-label="Public card catalog hint">
          <span>{catalogReview.attribution} · public product snapshot{catalogReview.lastVerified ? ` · checked ${catalogReview.lastVerified}` : " · verification date unknown"}</span>
          <strong>{catalogReview.title}</strong>
          <details className="wallet-catalog-original-description"><summary>Original public description</summary><p>{catalogReview.description}</p></details>
          {catalogTermSuggestion && <div className="wallet-catalog-term-suggestion">
            <span>{editingCatalogDraft ? "Public hint" : "Prefilled from public snapshot"} · {usd(catalogTermSuggestion.capMinor)} {catalogTermSuggestion.cadence.replaceAll("_", " ")}</span>
            <span>Check exact issuer terms before saving. This public hint does not confirm your card’s benefit or eligibility.</span>
          </div>}
          {issuerEvidenceRef && <div className="wallet-catalog-term-suggestion" role="note" aria-label="Official issuer evidence selected">
            <span>{issuerEvidenceLabel} · captured {issuerEvidenceAsOf} · effective {issuerEffectiveFrom || "start unknown"} through {issuerEffectiveTo || "no end stated"}</span>
            {issuerEvidenceQuote && <blockquote>{issuerEvidenceQuote}</blockquote>}
            <span>Source wording is public evidence. Confirm that this version applies to the saved card before saving owner-confirmed terms.</span>
          </div>}
          {(catalogReview.officialUrlWithheld || catalogReview.sourceOmissionCount > 0) && <span>{catalogReview.officialUrlWithheld && "Official product URL withheld by the financial-identifier filter. "}{catalogReview.sourceOmissionCount > 0 && `${catalogReview.sourceOmissionCount}/${catalogReview.sourceCount} citations withheld; source coverage partial.`}</span>}
          {catalogReview.productUrl && <a href={catalogReview.productUrl} target="_blank" rel="noopener noreferrer">Review product page</a>}
          <span>{editingCatalogDraft ? "Private draft remains unknown until you confirm exact terms and evidence." : catalogTermSuggestion ? "Not saved yet. A balance remains unknown until private terms and evidence are confirmed." : "Prefilled name only. Exact account terms, eligibility, enrollment, and private evidence are still required."}</span>
        </div>}
        <label>Benefit name<input ref={benefitNameInput} name="label" value={benefitName} onChange={(event) => setBenefitName(event.target.value)} maxLength={120} autoComplete="off" required /></label>
        <label>Card account<select name="accountRef" required value={selectedBenefitAccountRef} onChange={(event) => setSelectedBenefitAccountRef(event.target.value)}><option value="" disabled>Select a private card</option>{cards.map((card) => <option key={card.recordRef} value={card.recordRef}>{accountLabel(card)}</option>)}</select></label>
        <label>Exact allowance in USD (optional)<input name="cap" inputMode="decimal" placeholder="Exact issuer amount" autoComplete="off" value={benefitCap} onChange={(event) => setBenefitCap(event.target.value)} /></label>
        <label>Reset cadence<select name="cadence" value={benefitCadence} onChange={(event) => setBenefitCadence(event.target.value)}><option value="">Unknown</option><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option><option value="semiannual">Semiannual</option><option value="calendar_annual">Calendar annual</option><option value="anniversary">Account anniversary</option></select></label>
        <label>Issuer or account timezone<input name="timezone" placeholder="America/Chicago" autoComplete="off" defaultValue={editingCatalogDraft?.rule.timezone ?? ""} /></label>
        <label>Anniversary anchor (optional)<input name="anniversaryAnchor" type="date" defaultValue={editingCatalogDraft?.rule.anniversaryAnchor ?? ""} /></label>
        <label>Effective from (optional)<input name="effectiveFrom" type="date" defaultValue={issuerEvidenceRef ? issuerEffectiveFrom : editingCatalogDraft?.rule.effectiveFrom ?? ""} /></label>
        <label>Effective through (optional)<input name="effectiveTo" type="date" defaultValue={issuerEvidenceRef ? issuerEffectiveTo : editingCatalogDraft?.rule.effectiveTo ?? ""} /></label>
        <label>Benefit scope<select name="scope" defaultValue={editingCatalogDraft?.rule.scope ?? "account"}><option value="account">Whole account</option><option value="eligible_party">One eligible member</option></select></label>
        <label>Enrollment requirement<select name="enrollmentRequirement" defaultValue={issuerEvidenceRef ? issuerEnrollmentRequirement || "unknown" : editingCatalogDraft?.rule.enrollmentRequirement ?? "unknown"}><option value="unknown">Unknown</option><option value="required">Enrollment required</option><option value="not_required">No enrollment required</option></select></label>
        <label>Current enrollment (if required)<select name="enrollmentState" defaultValue={editingCatalogDraft?.rule.enrollment.status === "confirmed" ? editingCatalogDraft.rule.enrollment.value === true ? "enrolled" : "not_enrolled" : "unknown"}><option value="unknown">Unknown</option><option value="enrolled">Enrolled</option><option value="not_enrolled">Not enrolled</option></select></label>
        <label>Terms source state<select name="termsState" defaultValue={editingCatalogDraft?.rule.status === "confirmed" ? "unknown" : editingCatalogDraft?.rule.status ?? "unknown"}><option value="unknown">Unknown</option><option value="estimated">Estimated</option><option value="stale">Stale</option><option value="disputed">Disputed</option></select></label>
        {issuerEvidenceRef ? <>
          <input type="hidden" name="sourceEvidenceRef" value={issuerEvidenceRef} />
          <input type="hidden" name="sourceLabel" value={issuerEvidenceLabel} />
          <input type="hidden" name="sourceAsOf" value={issuerEvidenceAsOf} />
        </> : <>
          <label>Private evidence reference<input name="sourceEvidenceRef" placeholder="Private attachment ID" autoComplete="off" defaultValue={editingCatalogDraft?.rule.sourceEvidenceRef ?? ""} /></label>
          <label>Source label (optional)<input name="sourceLabel" maxLength={120} autoComplete="off" defaultValue={editingCatalogDraft?.rule.sourceLabel ?? ""} /></label>
          <label>Evidence as of (optional)<input name="sourceAsOf" type="date" defaultValue={editingCatalogDraft?.rule.provenance?.asOf ?? ""} /></label>
        </>}
        <label className="checkbox-row"><input name="ownerConfirmedTerms" type="checkbox" />{issuerEvidenceRef ? "I verified these official terms apply to this exact card account." : "I checked these exact terms against my private attachment."}</label>
        <label className="checkbox-row"><input name="ownerConfirmedEnrollment" type="checkbox" />I checked the enrollment requirement and account state against the same source.</label>
        {selectedBenefitAccountRef && <>
          <label>Repeated issuer credit (optional)<select name="issuerCreditPatternRef" defaultValue=""><option value="">No automatic credit match</option>{patternsForSelectedCard.map((pattern) => <option key={pattern.sourceEvidenceRef} value={pattern.sourceEvidenceRef}>{pattern.descriptor} · {pattern.observedCount} credits / {pattern.distinctMonthCount} months</option>)}</select>
            <span className="muted-small">Repeated exact descriptions are suggestions only. No cadence or benefit is inferred.</span></label>
          {patternsForSelectedCard.length > 0 && <label className="checkbox-row"><input name="ownerConfirmedIssuerCreditMatch" type="checkbox" />I verified this repeated statement credit belongs to this benefit.</label>}
          {patternsForSelectedCard.length === 0 && <p className="muted-small">No repeated posted credit was observed for this card in the latest 100 transactions. Source coverage remains unknown.</p>}
          <label>Repeated purchase descriptor (optional)<select name="issuerPurchasePatternRef" defaultValue=""><option value="">No automatic purchase match</option>{purchasePatternsForSelectedCard.map((pattern) => <option key={pattern.sourceEvidenceRef} value={pattern.sourceEvidenceRef}>{pattern.descriptor} · {pattern.observedCount} purchases / {pattern.distinctMonthCount} months</option>)}</select>
            <span className="muted-small">Exact issuer descriptions can surface possible uses. They do not establish eligibility or the benefit amount.</span></label>
          {purchasePatternsForSelectedCard.length > 0 && <label className="checkbox-row"><input name="ownerConfirmedIssuerPurchaseMatch" type="checkbox" />I verified this exact merchant descriptor is covered by this benefit’s private terms.</label>}
          {purchasePatternsForSelectedCard.length === 0 && <p className="muted-small">No repeated posted purchase descriptor was observed for this card in the latest saved history. Source coverage remains unknown.</p>}
        </>}
        <div className="wallet-benefit-form-actions">
          {editingCatalogDraft && <button className="button" type="button" disabled={saving} onClick={() => { setEditingCatalogDraft(null); setCatalogReview(null); setBenefitName(""); setBenefitCap(""); setBenefitCadence(""); setSelectedBenefitAccountRef(""); setIssuerEvidenceRef(""); setIssuerEvidenceLabel(""); setIssuerEvidenceAsOf(""); setIssuerEffectiveFrom(""); setIssuerEffectiveTo(""); setIssuerEnrollmentRequirement(""); setIssuerEvidenceQuote(""); if (benefitTermsDisclosure.current) benefitTermsDisclosure.current.open = false; }}>Cancel review</button>}
          <button className="button button-primary" type="submit" disabled={saving}>{saving ? "Saving encrypted terms…" : editingCatalogDraft ? "Save reviewed terms" : "Save private benefit"}</button>
        </div>
          </form>
        </div>
      </details>
      {catalogOutlines.length > 0 && <details className="wallet-catalog-outlines">
        <summary><span>Product benefit descriptions</span><span className="wallet-catalog-outline-count">{catalogOutlines.length} public hints</span></summary>
        <p>Attached to your saved card products from the pinned public snapshot. They can help find terms; they do not establish your account’s version, eligibility, allowance, or enrollment.</p>
        {catalogOutlineGroups.map((group) => <section className="wallet-catalog-product-group" key={group.accountRef} aria-label={`Catalog hints for ${group.account}`}>
          <header className="wallet-catalog-product-heading"><div><strong>{group.account}</strong><span>{group.outlines.length} public benefit descriptions · terms still unverified</span></div>
            <button className="button button-quiet" type="button" disabled={saving || Boolean(catalogPreparingAccountRef)} onClick={() => void prepareCatalogBenefitDrafts(group.accountRef)}>
              {catalogPreparingAccountRef === group.accountRef ? "Preparing…" : "Prepare missing reviews"}
            </button>
          </header>
          {(group.officialUrlWithheld || group.sourceOmissionCount > 0) && <p role="note">{group.officialUrlWithheld && "The official product URL is withheld by the wallet’s sensitive-identifier filter. "}{group.sourceOmissionCount > 0 && `${group.sourceOmissionCount} of ${group.sourceCount} cited source URLs are withheld by the wallet’s sensitive-identifier filter; cited-source coverage is partial.`}</p>}
          <ul>{group.outlines.map((outline) => {
            const draft = catalogDraftByKey.get(`${outline.accountRef}\u0000${outline.productId}\u0000${outline.benefitId}`);
            return <li key={`${outline.accountRef}-${outline.productId}-${outline.benefitId}`}>
              <div className="wallet-catalog-outline-copy">
                <strong>{outline.title}</strong>
                <span>{outline.category ? `${outline.category} · ` : ""}{outline.attribution}{outline.lastVerified ? ` · checked ${outline.lastVerified}` : " · date unknown"}</span>
                <p>{outline.description}</p>
                {outline.productUrl && <a href={outline.productUrl} target="_blank" rel="noopener noreferrer">Review product page</a>}
              </div>
              {draft
                ? <button className="button" type="button" aria-label={`Review exact terms: ${outline.title} for ${outline.account}`} onClick={() => startCatalogDraftReview(draft)}>Review exact terms</button>
                : <button className="button" type="button" aria-label={`Add name to terms form: ${outline.title} for ${outline.account}`} onClick={() => startCatalogTermsReview(outline)}>Add name to terms form</button>}
            </li>;
          })}</ul>
        </section>)}
      </details>}
      </>}
    </section>

    {benefits.length > 0 && <section className="card section-card">
      <div className="section-heading"><div><h2>Benefit allowances</h2><p>Balance logic runs on the server using exact integer cents and the recorded timezone.</p></div><button className="button" type="button" onClick={() => void refresh()} disabled={loading}>Refresh</button></div>
      {benefits.some(({ rule }) => rule.scope === "eligible_party") && <label className="member-view-select">Member view<select value={selectedMemberId} onChange={(event) => setSelectedMemberId(event.target.value)}><option value="">Choose member only for party-specific benefits</option>{members.map((member) => <option key={member.userId} value={member.userId}>{member.name}</option>)}</select></label>}
      {loading ? <p role="status">Loading private benefits…</p> : <div className="wallet-card-list">{benefits.map(({ rule, balance, usageCount }) => <article className="wallet-card-row" data-benefit-ref={rule.id} key={rule.id}>
        <div className="wallet-card-title"><strong>{rule.label}</strong><span>{accountLabel(cards.find((card) => card.recordRef === rule.accountId) ?? { recordRef: rule.accountId, recordType: "card_account", status: "active", version: 1, data: {} })}</span></div>
        {rule.catalogHint && <div className="wallet-benefit-catalog-draft"><div><strong>Public hint · applicability unknown</strong><span>{rule.catalogHint.attribution.replaceAll("-", " ")} source · {rule.catalogHint.lastVerified ? `snapshot checked ${rule.catalogHint.lastVerified}` : "snapshot date unknown"} · {rule.catalogHint.version}</span></div><p>{rule.catalogHint.description}</p>
          {rule.catalogHint.issuerTerms && <div className="wallet-benefit-issuer-terms" aria-label="Official issuer terms candidates">
            {rule.catalogHint.issuerTerms.state === "source_candidates_unconfirmed"
              ? <>{(() => {
                const terms = rule.catalogHint!.issuerTerms!.terms;
                const sources = rule.catalogHint!.issuerTerms!.sources;
                const fieldHasOnlyStaleEditionEvidence = (field: { evidence?: Array<{ sourceUrl: string }> } | undefined) => {
                  const evidence = field?.evidence ?? [];
                  return evidence.length > 0 && evidence.every((item) =>
                    sources.some((source) => source.url === item.sourceUrl && source.editionFreshness === "stale"));
                };
                const termState = (field: { state: string; evidence?: Array<{ sourceUrl: string }> } | undefined) =>
                  field?.state === "observed_unconfirmed" && fieldHasOnlyStaleEditionEvidence(field) ? "stale" : field?.state;
                const staleSourceCount = sources.filter((source) => source.freshness === "stale").length;
                const staleEditionCount = sources.filter((source) => source.editionFreshness === "stale").length;
                const unknownEditionCount = sources.filter((source) => source.editionFreshness !== "fresh" && source.editionFreshness !== "stale").length;
                const editionDateDisclosure = unknownEditionCount === 0 ? ""
                  : ` ${unknownEditionCount} issuer edition date${unknownEditionCount === 1 ? " is" : "s are"} not stated.`;
                const freshnessSummary = sources.length === 0 ? "Source freshness unknown."
                  : staleEditionCount === sources.length ? "The issuer edition is stale; a recent fetch does not refresh it."
                    : staleEditionCount > 0 ? `${staleEditionCount} issuer edition${staleEditionCount === 1 ? " is" : "s are"} stale; those terms stay historical candidates.${editionDateDisclosure}`
                      : staleSourceCount === sources.length ? `All source fetches are stale.${editionDateDisclosure}`
                        : staleSourceCount > 0 ? `${staleSourceCount} source${staleSourceCount === 1 ? " fetch is" : " fetches are"} stale; remaining evidence checked within 45 days.${editionDateDisclosure}`
                          : unknownEditionCount === sources.length ? `Source fetches checked within 45 days.${editionDateDisclosure}`
                            : unknownEditionCount > 0 ? `Source fetches and known issuer editions checked within 45 days.${editionDateDisclosure}`
                              : "Source fetches and issuer editions checked within 45 days.";
                const schedule = terms.amountSchedule;
                const scheduleState = termState(schedule);
                const sourceBySnapshot = new Map(sources.map((source) => [source.snapshotRef, source]));
                const today = new Date().toISOString().slice(0, 10);
                const scheduleValues = scheduleState === "observed_unconfirmed" ? schedule.value
                  : scheduleState === "unknown" || scheduleState === "disputed" ? schedule.candidates : [];
                const schedules = Array.isArray(scheduleValues)
                  ? scheduleValues.filter((item): item is { amountMinor: string; currency?: string; kind: string; cadence?: string | null; scope?: string; alternative?: boolean; effectiveFrom?: string | null; effectiveTo?: string | null; snapshotRef?: string; sourceUrl?: string } => {
                    if (!item || typeof item !== "object" || typeof (item as { amountMinor?: unknown }).amountMinor !== "string" || typeof (item as { kind?: unknown }).kind !== "string") return false;
                    if (scheduleState !== "disputed") return true;
                    const candidate = item as { effectiveFrom?: unknown; effectiveTo?: unknown; snapshotRef?: unknown };
                    const source = typeof candidate.snapshotRef === "string" ? sourceBySnapshot.get(candidate.snapshotRef) : null;
                    return Boolean(source && source.freshness === "fresh" && source.editionFreshness !== "stale" &&
                      (isDateOnly(candidate.effectiveFrom) || isDateOnly(candidate.effectiveTo)) &&
                      (!isDateOnly(candidate.effectiveFrom) || candidate.effectiveFrom <= today) &&
                      (!isDateOnly(candidate.effectiveTo) || candidate.effectiveTo >= today));
                  }).slice(0, 5)
                  : [];
                const scheduleText = schedules.map((item) => {
                  const source = item.snapshotRef ? sourceBySnapshot.get(item.snapshotRef) : undefined;
                  const sourceHost = source ? new URL(source.url).hostname : null;
                  const effective = scheduleState === "disputed"
                    ? ` · effective ${item.effectiveFrom ?? "start unknown"} through ${item.effectiveTo ?? "no end stated"}${sourceHost ? ` · ${sourceHost}` : ""}` : "";
                  return `${usd(Number(item.amountMinor))} ${item.kind.replaceAll("_", " ")}${item.cadence ? ` · ${item.cadence.replaceAll("_", " ").replace(/^calendar month (\d+)$/, "month $1")}` : ""}${item.scope ? ` · ${item.scope}` : ""}${effective}`;
                }).join(schedules.length > 1 && schedules.every((item) => item.alternative) ? " or " : "; ");
                const conflictSchedules = scheduleState === "disputed" ? schedules : [];
                const rewardRateField = terms.rewardRate;
                const rewardRateState = termState(rewardRateField);
                const rewardRateValues = rewardRateState === "observed_unconfirmed" ? rewardRateField?.value
                  : rewardRateState === "unknown" ? rewardRateField?.candidates : [];
                const rewardRates = Array.isArray(rewardRateValues)
                  ? rewardRateValues.slice(0, 5).filter((item): item is { basis: string; unit: string; rewardUnits?: string; spendMinor?: string; spendCurrency?: string; percentBps?: string; multiplier?: string; cadence?: string | null; capUnits?: string; capCadence?: string } => Boolean(item && typeof item === "object" && typeof (item as { basis?: unknown }).basis === "string" && typeof (item as { unit?: unknown }).unit === "string"))
                  : [];
                const rewardUnitField = terms.rewardUnits;
                const rewardUnitState = termState(rewardUnitField);
                const rewardUnitValues = rewardUnitState === "observed_unconfirmed" ? rewardUnitField?.value : rewardUnitField?.candidates;
                const rewardUnitAwards = Array.isArray(rewardUnitValues)
                  ? rewardUnitValues.slice(0, 5).filter((item): item is { basis: string; rewardUnits: string; unit: string; cadence?: string | null; scope: string } => Boolean(item && typeof item === "object" && (item as { basis?: unknown }).basis === "fixed_award" && typeof (item as { rewardUnits?: unknown }).rewardUnits === "string" && typeof (item as { unit?: unknown }).unit === "string" && typeof (item as { scope?: unknown }).scope === "string"))
                  : [];
                const rewardUnitLabel = rewardUnitState === "stale" ? "Historical reward award · stale: "
                  : rewardUnitState === "disputed" ? "Conflicting reward award candidates: "
                    : rewardUnitState === "observed_unconfirmed" ? "Source-stated reward award candidate: "
                      : "Reward award candidate · effective date unknown: ";
                const rewardUnitText = rewardUnitAwards.map((item) => `${Number(item.rewardUnits).toLocaleString("en-US")} ${item.unit}${item.cadence ? ` · ${item.cadence.replaceAll("_", " ")}` : ""} · ${item.scope}`).join("; ");
                const discountRateField = terms.discountRate;
                const discountRateState = termState(discountRateField);
                const discountRateValues = discountRateState === "observed_unconfirmed" ? discountRateField?.value : discountRateField?.candidates;
                const discountRates = Array.isArray(discountRateValues)
                  ? discountRateValues.slice(0, 5).filter((item): item is { basis: string; percentBps: string; scope: string } => Boolean(item && typeof item === "object" && typeof (item as { percentBps?: unknown }).percentBps === "string" && typeof (item as { scope?: unknown }).scope === "string"))
                  : [];
                const benefitUnitField = terms.benefitUnits;
                const benefitUnitState = termState(benefitUnitField);
                const benefitUnitValues = benefitUnitState === "observed_unconfirmed" ? benefitUnitField?.value : benefitUnitField?.candidates;
                const benefitUnits = Array.isArray(benefitUnitValues)
                  ? benefitUnitValues.slice(0, 5).filter((item): item is { quantity: string; unit: string; scope: string } => Boolean(item && typeof item === "object" && typeof (item as { quantity?: unknown }).quantity === "string" && typeof (item as { unit?: unknown }).unit === "string" && typeof (item as { scope?: unknown }).scope === "string"))
                  : [];
                const rewardRateText = rewardRates.map((item) => item.basis === "units_per_spend" && item.rewardUnits && item.spendMinor
                  ? `${item.rewardUnits} ${item.unit} per ${usd(Number(item.spendMinor))} spend${item.cadence ? ` · ${item.cadence.replaceAll("_", " ")}` : ""}${item.capUnits ? ` · cap ${item.capUnits} per ${String(item.capCadence ?? "period").replaceAll("_", " ")}` : ""}`
                  : item.basis === "percent_of_purchase" && item.percentBps
                    ? `${(Number(item.percentBps) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}% in ${item.unit}${item.cadence ? ` · ${item.cadence.replaceAll("_", " ")}` : ""}`
                    : "Source-stated reward rate")
                  .join("; ");
                const scheduleLabel = scheduleState === "observed_unconfirmed" ? "Source-stated amount schedule: "
                  : scheduleState === "disputed" ? "Conflicting current source schedules: "
                  : scheduleState === "stale" ? "Historical amount schedule · stale: "
                    : "Amount schedule candidate · effective date unknown: ";
                const rewardRateLabel = rewardRateState === "observed_unconfirmed" ? "Source-stated reward rate: "
                  : rewardRateState === "stale" ? "Historical reward rate · stale: "
                    : "Reward rate candidate · effective date unknown: ";
                const coverageLimits = termState(terms.coverageLimits) === "observed_unconfirmed" && Array.isArray(terms.coverageLimits.value)
                  ? terms.coverageLimits.value.filter((item): item is { amountMinor: string; scope: string } => Boolean(item && typeof item === "object" && typeof (item as { amountMinor?: unknown }).amountMinor === "string" && typeof (item as { scope?: unknown }).scope === "string"))
                  : [];
                const deductibleField = terms.deductibles;
                const deductibleState = termState(deductibleField);
                const deductibleValues = deductibleState === "observed_unconfirmed" && Array.isArray(deductibleField?.value)
                  ? deductibleField.value.filter((item): item is { amountMinor: string; scope: string } => Boolean(item && typeof item === "object" && typeof (item as { amountMinor?: unknown }).amountMinor === "string" && typeof (item as { scope?: unknown }).scope === "string"))
                  : deductibleState === "disputed" || deductibleState === "stale"
                    ? (deductibleField?.candidates ?? []).filter((item): item is { amountMinor: string; scope: string } => Boolean(item && typeof item === "object" && typeof (item as { amountMinor?: unknown }).amountMinor === "string" && typeof (item as { scope?: unknown }).scope === "string"))
                    : [];
                const amountKind = termState(terms.amountKind) === "observed_unconfirmed" ? String(terms.amountKind.value).replaceAll("_", " ") : null;
                const effectiveDate = (field: typeof terms.effectiveFrom) => {
                  const state = termState(field);
                  return state === "observed_unconfirmed" && typeof field?.value === "string" ? field.value
                    : state === "disputed" ? "disputed" : state === "stale" ? "stale" : "unknown";
                };
                const reversalField = terms.reversalConditions;
                const reversalState = termState(reversalField);
                const reversalValues = reversalState === "observed_unconfirmed" && Array.isArray(reversalField?.value)
                  ? reversalField.value.filter((item): item is string => typeof item === "string").slice(0, 2)
                  : reversalState === "stale" || reversalState === "disputed"
                    ? (reversalField.candidates ?? []).filter((item): item is string => typeof item === "string").slice(0, 2) : [];
                const enrollmentDeadline = terms.enrollmentDeadline;
                const enrollmentDeadlineState = termState(enrollmentDeadline);
                const enrollmentDeadlineText = enrollmentDeadlineState === "observed_unconfirmed" && typeof enrollmentDeadline?.value === "string"
                  ? sourceDateLabel(enrollmentDeadline.value)
                  : enrollmentDeadlineState === "stale" ? "stale"
                    : enrollmentDeadlineState === "disputed" ? "source passages conflict" : "not stated";
                const enrollmentState = termState(terms.enrollmentRequirement);
                const enrollmentRequired = enrollmentState === "observed_unconfirmed" && terms.enrollmentRequirement?.value === "required";
                return <>
                <strong>Official text candidates · {rule.catalogHint!.issuerTerms!.coverage.matchedSourceCount} captured source{rule.catalogHint!.issuerTerms!.coverage.matchedSourceCount === 1 ? "" : "s"}</strong>
                <span>{freshnessSummary} Effective dates: from {effectiveDate(terms.effectiveFrom)} · through {effectiveDate(terms.effectiveTo)}. Account applicability remains unknown.</span>
                <p>{schedules.length ? scheduleState === "disputed" ? "Conflicting current source schedules are listed below. "
                  : (scheduleState === "observed_unconfirmed" && schedules.length > 1 && schedules.every((item) => item.alternative) ? "Source-stated alternatives: " : scheduleLabel) + scheduleText + ". "
                  : amountKind === "estimated value" ? "An estimated public value appears in the source; it is not treated as a credit cap. "
                    : amountKind === "insurance limit" ? coverageLimits.length
                      ? "Insurance limits: " + coverageLimits.map((item) => `${usd(Number(item.amountMinor))} ${item.scope}`).join("; ") + ". "
                      : "Insurance coverage limits are kept separate from recurring credit amounts. "
                      : scheduleState === "stale" ? "Amount schedule evidence stale; historical candidates are not shown as current. "
                        : schedule?.state === "disputed" ? "Source-stated amount schedules conflict. " : "Exact monetary amount schedule unknown. "}
                  {schedules.length === 1 && schedules[0].cadence ? "Cadence: " + schedules[0].cadence.replaceAll("_", " ") + ". "
                    : schedules.length > 1 || scheduleState === "stale" ? ""
                      : termState(terms.cadence) === "observed_unconfirmed" ? "Cadence candidate: " + String(terms.cadence.value).replaceAll("_", " ") + ". "
                        : termState(terms.cadence) === "stale" ? "Cadence evidence stale. "
                          : termState(terms.cadence) === "disputed" ? "Cadence passages conflict. " : "Cadence unknown. "}
                  {enrollmentState === "observed_unconfirmed"
                    ? "Enrollment candidate: " + String(terms.enrollmentRequirement.value).replaceAll("_", " ") + "."
                    : enrollmentState === "disputed" ? "Enrollment passages conflict."
                      : enrollmentState === "stale" ? "Enrollment evidence stale."
                        : "Enrollment requirement unknown."}
                  {enrollmentRequired ? ` Activation deadline: ${enrollmentDeadlineText}.` : ""}
                  {rewardRates.length > 0 && ` ${rewardRateLabel}${rewardRateText}.`}</p>
                {discountRates.length > 0 && <p className="muted-small"><strong>{discountRateState === "stale" ? "Historical discount candidate · stale: " : discountRateState === "disputed" ? "Conflicting discount candidates: " : "Issuer discount candidate · effective dates and account applicability unknown: "}</strong>{discountRates.map((item) => `${(Number(item.percentBps) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}% · ${item.scope}`).join("; ")}</p>}
                {benefitUnits.length > 0 && <p className="muted-small"><strong>{benefitUnitState === "stale" ? "Historical quantity candidate · stale: " : benefitUnitState === "disputed" ? "Conflicting quantity candidates: " : "Issuer quantity candidate · account eligibility unknown: "}</strong>{benefitUnits.map((item) => `${Number(item.quantity).toLocaleString("en-US")} ${item.unit} · ${item.scope}`).join("; ")}</p>}
                {rewardUnitAwards.length > 0 && <p className="muted-small"><strong>{rewardUnitLabel}</strong>{rewardUnitText}</p>}
                {deductibleValues.length > 0 && <p className="muted-small"><strong>{deductibleState === "stale" ? "Historical policy deductibles · stale: " : deductibleState === "disputed" ? "Conflicting policy deductible candidates: " : "Policy deductible candidates · unconfirmed: "}</strong>{deductibleValues.map((item) => `${usd(Number(item.amountMinor))} · ${item.scope}`).join("; ")}</p>}
                {conflictSchedules.length > 0 && <div className="wallet-benefit-schedule-conflict" aria-label="Current competing source schedules">
                  <ul>{conflictSchedules.map((item, index) => {
                    const source = item.snapshotRef ? sourceBySnapshot.get(item.snapshotRef) : undefined;
                    const cadence = item.cadence?.replaceAll("_", " ").replace(/^calendar month (\d+)$/, "month $1");
                    const scope = item.scope?.replaceAll("_", " ");
                    return <li key={`${item.snapshotRef ?? item.sourceUrl ?? "source"}-${item.amountMinor}-${index}`}>
                      <strong>{usd(Number(item.amountMinor))} {item.kind.replaceAll("_", " ")}</strong>
                      <span>{[cadence, scope].filter(Boolean).join(" · ") || "Cadence or scope unknown"}</span>
                      <span>Effective {item.effectiveFrom ?? "start unknown"} through {item.effectiveTo ?? "no end stated"} · {source ? new URL(source.url).hostname : "source unavailable"}</span>
                    </li>;
                  })}</ul>
                </div>}
                {reversalValues.length > 0 && <p className="muted-small"><strong>{reversalState === "stale" ? "Historical reversal terms · stale: " : reversalState === "disputed" ? "Conflicting reversal terms: " : "Reversal terms · public source candidate: "}</strong>{reversalValues.join(" ")}</p>}
                <details><summary>Source evidence · {rule.catalogHint.issuerTerms.sources.length} captured page{rule.catalogHint.issuerTerms.sources.length === 1 ? "" : "s"}</summary>
                  {rule.catalogHint.issuerTerms.sources.map((source) => {
                    const href = safeProductUrl(source.url);
                    const discoveredFrom = source.discoveredFromUrl ? safeProductUrl(source.discoveredFromUrl) : null;
                    return <div key={source.snapshotRef}>
                    <p>{href ? <a href={href} target="_blank" rel="noopener noreferrer">{new URL(href).hostname}</a> : "Issuer source"}{discoveredFrom ? <> · linked from <a href={discoveredFrom} target="_blank" rel="noopener noreferrer">{new URL(discoveredFrom).hostname}</a></> : null} · {source.mediaType === "application/pdf" ? "PDF guide" : "issuer page"} · checked {source.capturedAt.slice(0, 10)} · fetch {source.freshness === "stale" ? "stale" : source.freshness === "fresh" ? "within refresh window" : "freshness unknown"} · edition {source.editionFreshness ?? "unknown"} · {source.sourceAsOfPrecision === "month" ? "issue month" : source.sourceAsOfPrecision === "quarter" ? "issue quarter" : "issue date"} {source.sourceAsOf ?? "not stated in source metadata"}{source.sourceEffectiveFrom ? <> · programs effective from {source.sourceEffectiveFrom}</> : null}</p>
                      {source.sourceAsOfEvidence?.filter((item) => item.quote).map((item, index) => <blockquote key={source.snapshotRef + "-date-" + index}><span>source edition</span>{item.quote}</blockquote>)}
                    {source.sourceEffectiveFromEvidence?.filter((item) => item.quote).map((item, index) => <blockquote key={source.snapshotRef + "-effective-" + index}><span>program effective date</span>{item.quote}</blockquote>)}
                    </div>;
                  })}
                  {Object.entries(rule.catalogHint.issuerTerms.terms).flatMap(([field, term]) => term.evidence
                    .filter((item) => item.quote || item.quoteOmitted)
                    .slice(0, 2)
                    .map((item, index) => {
                      const latestFetch = sources.some((source) => source.snapshotRef === item.snapshotRef);
                      const captureDate = /^\d{4}-\d{2}-\d{2}T/.test(item.capturedAt) ? item.capturedAt.slice(0, 10) : "date unknown";
                      const staleEdition = sources.some((source) => source.url === item.sourceUrl && source.editionFreshness === "stale");
                      return <blockquote key={field + "-" + (item.snapshotRef ?? item.sourceUrl) + "-" + index}>
                        <span>{field.replaceAll(/([A-Z])/g, " $1").toLocaleLowerCase("en-US")} · {latestFetch ? "latest fetched snapshot" : "earlier captured snapshot"} · captured {captureDate}{staleEdition ? " · stale issuer edition" : ""}</span>
                        {item.quote ?? "Exact passage withheld by the long-number privacy filter."}
                      </blockquote>;
                    }))}
                </details>
                </>;
              })()}</>
              : <><strong>No matching official passage extracted</strong><span>{rule.catalogHint.issuerTerms.coverage.checkedSourceCount} allowlisted official source{rule.catalogHint.issuerTerms.coverage.checkedSourceCount === 1 ? "" : "s"} checked; coverage remains partial.</span></>}
          </div>}
          {!rule.ownerConfirmedTerms && <button className="button button-quiet" type="button" disabled={saving} onClick={() => startCatalogDraftReview(benefits.find((candidate) => candidate.rule.id === rule.id)!)}>Review exact terms</button>}
        </div>}
        <dl><div><dt>Terms</dt><dd>{sourceState(rule.status)}</dd></div><div><dt>Allowance</dt><dd>{rule.capMinor === null ? "Unknown · no exact cap supplied" : usd(rule.capMinor)}</dd></div><div><dt>Reset</dt><dd>{rule.cadence ? `${rule.cadence.replaceAll("_", " ")} · ${rule.timezone ?? "timezone unknown"}` : "Unknown · no cadence inferred"}</dd></div><div><dt>Confirmed remaining</dt><dd>{balance.confirmedRemaining ? usd(balance.confirmedRemaining.minor) : `Unknown · ${balance.reason ?? "terms need review"}`}</dd></div><div><dt>Pending / unresolved use</dt><dd>{balance.pendingUsed ? usd(balance.pendingUsed.minor) : "Unknown"} / {balance.unresolvedUsage ? usd(balance.unresolvedUsage.minor) : "Unknown"}</dd></div></dl>
        <div className="muted-small">{usageCount} private use record{usageCount === 1 ? "" : "s"} · scope {rule.scope.replaceAll("_", " ")} · {rule.sourceLabel ?? "No source label"}</div>
        {rule.issuerCreditMatch?.ownerConfirmed && <div className="muted-small">Exact credit match: {rule.issuerCreditMatch.descriptor} · linked from {rule.issuerCreditMatch.observedCount} observations across {rule.issuerCreditMatch.distinctMonthCount} months. No cadence inferred.</div>}
      </article>)}</div>}
      {benefitCursor && <button className="button" type="button" onClick={() => void loadMore("benefits")} disabled={loadingMore}>Load more benefits</button>}
    </section>}

    {benefits.length > 0 && <section className="card section-card wallet-issuer-review" aria-labelledby="issuer-benefit-review-title">
      <div className="section-heading"><div><h2 id="issuer-benefit-review-title">Issuer credit matches</h2><p>{issuerCoverage.state === "stored_history_scanned"
        ? `Scanned ${issuerCoverage.checkedCount.toLocaleString()} saved observations; ${issuerCoverage.authorizedCount.toLocaleString()} remain authorized. Provider history coverage is unknown.`
        : issuerCoverage.state === "stored_history_truncated"
          ? `Scanned ${issuerCoverage.checkedCount.toLocaleString()} saved observations; ${issuerCoverage.authorizedCount.toLocaleString()} remain authorized. Older saved history was not checked; provider coverage is unknown.`
          : issuerCoverage.state === "unavailable" ? "Issuer observations are temporarily unavailable. No matches were created."
            : issuerCoverage.state === "no_authorized_observations" ? "No currently authorized issuer observations were found. Source coverage is unknown."
              : "No issuer source is connected. Source coverage is unknown."}</p></div><button className="button" type="button" onClick={() => void refresh()} disabled={loading}>Refresh</button></div>
      {issuerUseCandidates.length === 0 && issuerUseExceptions.length === 0 && <p className="empty-copy">No confirmed benefit credit matches need review.</p>}
      {issuerUseGroups.length > 0 && <div className="wallet-credit-match-groups">{issuerUseGroups.map((group) => <section className="wallet-credit-match-group" key={group.key}>
        <header><div><strong>{group.benefitLabel}</strong><span>{group.descriptor} · {group.candidates.length} matched credit{group.candidates.length === 1 ? "" : "s"} · {usdBigInt(group.totalMinor)}</span></div>
          {group.candidates.length > 1 && <button className="button button-primary wallet-credit-match-action" type="button" disabled={saving} onClick={() => void confirmIssuerUseGroup(group.candidates)}>{saving ? "Recording…" : `Confirm all ${group.candidates.length} credits`}</button>}
        </header>
        {group.candidates.length > 1 && <p className="wallet-credit-match-copy">Each row matches the owner-confirmed card and benefit descriptor. Confirming records every listed credit as benefit use; eligibility stays unknown.</p>}
        <div className="wallet-card-list">{group.candidates.map((candidate) => <article className="wallet-credit-match-row" key={candidate.observationRef}>
          <div className="wallet-credit-match-heading"><strong>{candidate.descriptor}</strong><span>{usd(candidate.amountMinor)} · {candidate.date}</span></div>
          <p className="wallet-credit-match-copy">{candidate.benefitLabel} · {candidate.posting} · exact description and linked card match. Confirm only if it belongs to this benefit; eligibility remains unknown.</p>
          <button className="button button-primary wallet-credit-match-action" type="button" disabled={saving} onClick={() => void confirmIssuerUse(candidate)}>{saving ? "Saving…" : `Confirm ${usd(candidate.amountMinor)} credit`}</button>
          <details className="wallet-credit-match-source"><summary>Source · {candidate.sourceLabel.replace(/^Issuer observation\s*[·•]\s*/i, "")}</summary><p>Private issuer observation {candidate.observationRef}. The source reports a credit; benefit eligibility is not determined.</p></details>
        </article>)}</div>
      </section>)}</div>}
      {issuerUseExceptions.length > 0 && <details className="wallet-manual-entry"><summary>{issuerUseExceptions.length} ambiguous credit{issuerUseExceptions.length === 1 ? "" : "s"} held for review</summary><div className="wallet-manual-entry-body"><ul>{issuerUseExceptions.map((exception) => <li key={exception.observationRef}>{exception.descriptor} · {usd(exception.amountMinor)} · {exception.date}. {exception.reason} Benefits: {exception.benefitLabels.join(", ")}.</li>)}</ul></div></details>}
      {issuerCreditPatterns.length > 0 && <p className="muted-small">Detected {issuerCreditPatterns.length} repeated posted credit description{issuerCreditPatterns.length === 1 ? "" : "s"}. Repetition does not establish a benefit or reset period.</p>}
    </section>}

    {benefits.length > 0 && <section className="card section-card wallet-issuer-review" aria-labelledby="issuer-purchase-review-title">
      <div className="section-heading"><div><h2 id="issuer-purchase-review-title">Possible benefit purchases</h2><p>{issuerCoverage.state === "stored_history_scanned"
        ? `Matched against ${issuerCoverage.authorizedCount.toLocaleString()} authorized saved observations. Provider history coverage is unknown.`
        : issuerCoverage.state === "stored_history_truncated"
          ? `Matched against ${issuerCoverage.authorizedCount.toLocaleString()} authorized saved observations; older saved history was not checked.`
          : issuerCoverage.state === "unavailable" ? "Issuer observations are temporarily unavailable. No purchase matches were created."
            : issuerCoverage.state === "no_authorized_observations" ? "No currently authorized issuer observations were found. Source coverage is unknown."
              : "No issuer source is connected. Source coverage is unknown."}</p></div><button className="button" type="button" onClick={() => void refresh()} disabled={loading}>Refresh</button></div>
      <p className="muted-small">Merchant matches are clues only. Confirm eligibility and the actual amount before an allowance changes.</p>
      {issuerPurchaseCandidates.length === 0 && issuerPurchaseExceptions.length === 0 && <p className="empty-copy">No exact purchase matches need review.</p>}
      {issuerPurchaseGroups.length > 0 && <div className="wallet-purchase-match-groups">{issuerPurchaseGroups.map((group) => <section className="wallet-purchase-match-group" key={`${group.benefitRef}-${group.descriptor}`}>
        <header><strong>{group.benefitLabel}</strong><span>{group.descriptor} · {group.candidates.length} purchase{group.candidates.length === 1 ? "" : "s"}</span></header>
        {group.candidates.map((candidate) => <article className="wallet-purchase-match-row" key={candidate.observationRef}>
          <div className="wallet-purchase-match-summary"><strong>{usd(candidate.amountMinor)}</strong><span>{candidate.date} · {candidate.posting}</span></div>
          <form className="wallet-purchase-match-action" onSubmit={(event) => { event.preventDefault(); void confirmIssuerPurchaseUse(candidate, String(new FormData(event.currentTarget).get("benefitAmount") ?? "")); }}>
            <label>Amount applied (USD)<input name="benefitAmount" inputMode="decimal" autoComplete="off" placeholder="Confirm exact amount" required /></label>
            <button className="button button-primary wallet-credit-match-action" type="submit" disabled={saving}>{saving ? "Saving…" : "Record use"}</button>
          </form>
          <details className="wallet-credit-match-source"><summary>Source · {candidate.sourceLabel.replace(/^Issuer observation\s*[·•]\s*/i, "")}</summary><p>Issuer purchase {candidate.observationRef}. Eligibility and the allowance amount are not supplied by this transaction.</p></details>
        </article>)}
      </section>)}</div>}
      {issuerPurchaseExceptions.length > 0 && <details className="wallet-manual-entry"><summary>{issuerPurchaseExceptions.length} ambiguous purchase{issuerPurchaseExceptions.length === 1 ? "" : "s"} held for review</summary><div className="wallet-manual-entry-body"><ul>{issuerPurchaseExceptions.map((exception) => <li key={exception.observationRef}>{exception.descriptor} · {usd(exception.amountMinor)} · {exception.date}. {exception.reason} Benefits: {exception.benefitLabels.join(", ")}.</li>)}</ul></div></details>}
      {issuerPurchasePatterns.length > 0 && <p className="muted-small">Detected {issuerPurchasePatterns.length} repeated posted purchase description{issuerPurchasePatterns.length === 1 ? "" : "s"}. Repetition does not establish a benefit or reset period.</p>}
    </section>}

    {benefits.length > 0 && <section className="card section-card">
      <h2>Record benefit use</h2>
      <p>Unmatched use stays pending; statement evidence is required to confirm an issuer credit reversal.</p>
      <details className="wallet-manual-entry">
        <summary>Record or reverse a benefit use</summary>
        <div className="wallet-manual-entry-body">
          <form className="wallet-form" onSubmit={createUse}>
        <label>Benefit<select name="benefitRef" required value={selectedBenefitId} onChange={(event) => setSelectedBenefitId(event.target.value)}><option value="" disabled>Select a benefit</option>{benefits.map(({ rule }) => <option key={rule.id} value={rule.id}>{rule.label}</option>)}</select></label>
        <label>Positive amount in USD<input name="amount" inputMode="decimal" placeholder="12.34" autoComplete="off" required /><span className="muted-small">Reversals are stored as negative uses and restore the matching allowance.</span></label>
        <label>Use date (optional)<input name="date" type="date" /></label>
        <label>Posting state<select name="posting" defaultValue="pending"><option value="pending">Pending</option><option value="posted">Posted</option></select></label>
        <label>Evidence state<select name="evidenceState" defaultValue="unknown"><option value="unknown">Unknown</option><option value="estimated">Estimated</option><option value="stale">Stale</option><option value="disputed">Disputed</option></select></label>
        <label>Reverses a posted issuer credit (optional)<select name="reversalOf" defaultValue=""><option value="">No reversal link</option>{reversibleUses.map((use) => <option key={use.recordRef} value={use.recordRef}>{benefitById.get(selectedBenefitId) ?? "Benefit"} · remaining {usd(use.remainingMinor)} · {String(use.data.date ?? "date unknown")}</option>)}</select></label>
        {eligiblePartySelected && <>
          <label>Selected member (eligibility unverified)<select name="subjectMemberId" required defaultValue=""><option value="" disabled>Select member</option>{members.map((member) => <option key={member.userId} value={member.userId}>{member.name}</option>)}</select></label>
          <label>Member eligibility evidence<select name="subjectEligibilityState" defaultValue="unknown"><option value="unknown">Unknown</option><option value="estimated">Estimated</option><option value="stale">Stale</option><option value="disputed">Disputed</option></select></label>
        </>}
        <label>Private evidence reference<input name="sourceEvidenceRef" placeholder="Private attachment ID" autoComplete="off" /></label>
        <label>Source label (optional)<input name="sourceLabel" maxLength={120} autoComplete="off" /></label>
        <label>Evidence as of (optional)<input name="sourceAsOf" type="date" /></label>
        <label className="checkbox-row"><input name="ownerConfirmedUse" type="checkbox" />{eligiblePartySelected ? "I confirmed this exact use and the selected member's eligibility against my private attachment." : "I confirmed this exact use against my private attachment."}</label>
        <button className="button button-primary" type="submit" disabled={saving}>{saving ? "Saving encrypted use…" : "Save benefit use"}</button>
          </form>
          <p>A merchant purchase refund alone does not establish issuer credit treatment or change this allowance.</p>
        </div>
      </details>
    </section>}

    {uses.length > 0 && <section className="card section-card">
      <h2>Benefit use history</h2>
      <div className="wallet-card-list">{uses.map((use) => {
        const data = use.data;
        const benefitRef = typeof data.benefitId === "string" ? data.benefitId : "";
        const amountMinor = Number.isSafeInteger(data.amountMinor) ? data.amountMinor as number : null;
        return <article className="wallet-card-row" key={use.recordRef}><div className="wallet-card-title"><strong>{benefitById.get(benefitRef) ?? "Benefit record"}</strong><span>{typeof data.date === "string" ? data.date : "Date unknown · no date inferred"}</span></div><dl><div><dt>Amount</dt><dd>{usd(amountMinor)}</dd></div><div><dt>Posting</dt><dd>{String(data.posting ?? "unknown")}</dd></div><div><dt>Evidence</dt><dd>{sourceState(String(data.evidence ?? "unknown"))}</dd></div>{data.subjectEligibilityState !== "not_applicable" && <div><dt>Member eligibility</dt><dd>{sourceState(String(data.subjectEligibilityState ?? "unknown"))}</dd></div>}</dl><div className="muted-small">Event {use.recordRef} · owner-private encrypted record</div>{typeof data.reversalOf === "string" && <div className="muted-small">Reverses issuer credit event {data.reversalOf}; original event remains in history.</div>}</article>;
      })}</div>
      {usesCursor && <button className="button" type="button" onClick={() => void loadMore("uses")} disabled={loadingMore}>Load more usage history</button>}
    </section>}
    {message && <p className="form-message" role="status" aria-live="polite">{message}</p>}
  </div>;
}
