"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { walletBonusCatalogPrefill, type BonusCatalogPrefill } from "../lib/wallet-bonus-catalog-hints";

type IssuerOfferSource = {
  url: string;
  snapshotRef: string;
  capturedAt: string;
  sourceAsOf: string | null;
  freshness: "fresh" | "stale" | "unknown";
  editionFreshness: string;
  evidenceQuote: string | null;
  evidenceQuoteOmitted: string | null;
};
type IssuerAcquisitionOfferCandidate = {
  rewardKind: "cash" | "points" | "miles" | "certificate";
  rewardUnitLabel: string;
  rewardMinor: number | null;
  rewardUnits: number | null;
  minimumSpendMinor: number | null;
  windowMonths: number | null;
  startsOn: string | null;
  endsOn: string | null;
  effectiveDateState: "observed_unconfirmed" | "unknown";
  corroboratingSourceCount: number;
  applicability: { state: "unknown"; reason: string };
  currentness: string;
  sources: IssuerOfferSource[];
};
type IssuerOffersProjection = {
  version: 1;
  state: "source_candidates_unconfirmed" | "no_public_offer_candidate";
  reconciliationState: "single_public_candidate_unconfirmed" | "multiple_public_candidates_unreconciled" | "no_public_candidate";
  applicability: "unknown";
  checkedSourceCount: number;
  partialCoverage: true;
  candidates: IssuerAcquisitionOfferCandidate[];
  sources: Array<Record<string, unknown>>;
  reason: string;
};
type WalletBonusCatalogHint = {
  kind: "community_signup_bonus_reference" | "issuer_acquisition_offer_review";
  source?: "OpenCard DB" | "official issuer page";
  catalogVersion?: string;
  productId: string;
  catalogAsOf: string | null;
  windowMonths: number | null;
  description: string;
  officialProductUrl: string | null;
  ownerOfferVerified: false;
  issuerOnly?: true;
  issuerOffers?: IssuerOffersProjection;
};

type WalletBonusContract = {
  recordRef: string;
  title: string;
  offerType: string;
  reward: { kind: string; value: string; currency: string | null };
  accountRef: string | null;
  currency: string;
  thresholdMinor: number | null;
  startsOn: string | null;
  endsOn: string | null;
  status: string;
  provenance: { evidenceRef?: string; asOf?: string } | null;
  sourceLabel: string | null;
  sourceEvidenceRef: string | null;
  sourceAsOf: string | null;
  ownerConfirmedTerms: boolean;
  catalogHint?: WalletBonusCatalogHint;
};

type WalletBonusActivity = {
  recordRef: string;
  version: number;
  contractRef: string;
  kind: string;
  date: string | null;
  amountMinor: number;
  currency: string;
  posting: string;
  eligibility: string;
  originalPurchaseIdentity: string | null;
  sourceLabel: string | null;
  sourceEvidenceRef: string | null;
  ownerConfirmedEligibility: boolean;
};

type Money = { minor: number; currency: string } | null;
type ReturnForecast = {
  state: "conditional" | "unknown";
  confirmedSpendMinor: number | null;
  thresholdMinor: number | null;
  expectedUnpostedRefundMinor: number | null;
  spendIfRemainingRefundQualifiesMinor: number | null;
  shortfallIfRemainingRefundQualifiesMinor: number | null;
  issuerEligibility: "unknown";
  openReturnCount: number;
  linkedPurchaseCount: number;
  externalActionSuggested: false;
  returnBlocked: false;
};
type IssuerBonusCandidate = {
  observationRef: string;
  amountMinor: number;
  currency: "USD";
  date: string;
  posting: "pending" | "posted";
  sourceLabel: string;
  merchant: string;
  observedAt: string;
  eligibility: "unknown";
  basis: "exact_linked_card_and_confirmed_offer_window";
};
type IssuerEligibilityDecision = {
  eligibility: "confirmed_eligible" | "confirmed_ineligible";
  candidateFingerprint: string;
};
type IssuerCoverage = { state: string; checkedCount: number; authorizedCount?: number; moreAvailable: boolean };
type Progress = {
  status: "unknown" | "active" | "threshold_reached";
  confirmedSpend: Money;
  pendingSpend: Money;
  unresolvedActivityMinor: number | null;
  threshold: Money;
  remainingConfirmed: Money;
  explanation: string;
};
type Offer = { contract: WalletBonusContract; progress: Progress; activities: WalletBonusActivity[]; returnForecast: ReturnForecast | null; issuerActivityCandidates: IssuerBonusCandidate[] };
type Card = { recordRef: string; status?: string; data: Record<string, unknown> };
type PendingAction = { fingerprint: string; recordRef: string; clientActionId: string };

function formatUsdMinor(minor: number | null | undefined) {
  if (!Number.isSafeInteger(minor)) return "Unknown";
  const value = BigInt(minor!);
  const abs = value < 0n ? -value : value;
  return `USD ${value < 0n ? "-" : ""}${(abs / 100n).toString()}.${(abs % 100n).toString().padStart(2, "0")}`;
}

function factValue(data: Record<string, unknown>, key: string) {
  const value = data[key];
  return value && typeof value === "object" && "value" in value ? (value as { value?: unknown }).value : value;
}

function cardLabel(card: Card) {
  const product = factValue(card.data, "product") ?? card.data.productId;
  const issuer = factValue(card.data, "issuer") ?? card.data.issuerId;
  if (typeof product === "string" && typeof issuer === "string") {
    const normalizedProduct = product.normalize("NFKC").toLocaleLowerCase("en-US").trim();
    const normalizedIssuer = issuer.normalize("NFKC").toLocaleLowerCase("en-US").trim();
    if (normalizedIssuer && (normalizedProduct.startsWith(`${normalizedIssuer} `) || normalizedProduct.endsWith(` from ${normalizedIssuer}`))) return product;
  }
  return `${typeof issuer === "string" ? issuer : "Issuer unknown"} · ${typeof product === "string" ? product : "Card unknown"}`;
}

function rewardLabel(reward: WalletBonusContract["reward"]) {
  if (reward.kind === "cash" && reward.currency) return formatUsdMinor(Number(reward.value));
  const unit = reward.kind === "points" ? "points" : reward.kind === "miles" ? "miles" : "";
  return unit ? `${reward.value} ${unit}` : reward.value;
}

function issuerOfferPrefill(
  contract: WalletBonusContract,
  candidate: IssuerAcquisitionOfferCandidate,
  card: Card | undefined,
): BonusCatalogPrefill | null {
  const source = candidate.sources.find((item) => {
    try { return new URL(item.url).protocol === "https:" && Boolean(item.snapshotRef); }
    catch { return false; }
  });
  if (!source || !card) return null;
  const rewardValue = candidate.rewardKind === "cash"
    ? Number.isSafeInteger(candidate.rewardMinor) && candidate.rewardMinor !== null
      ? `${Math.floor(candidate.rewardMinor / 100)}.${String(candidate.rewardMinor % 100).padStart(2, "0")}` : null
    : Number.isSafeInteger(candidate.rewardUnits) && candidate.rewardUnits !== null
      ? candidate.rewardKind === "certificate" ? `${candidate.rewardUnits} ${candidate.rewardUnitLabel}` : String(candidate.rewardUnits) : null;
  if (!rewardValue) return null;
  const minimumSpend = Number.isSafeInteger(candidate.minimumSpendMinor) && candidate.minimumSpendMinor !== null
    ? `${Math.floor(candidate.minimumSpendMinor / 100)}.${String(candidate.minimumSpendMinor % 100).padStart(2, "0")}` : "";
  const sourceAsOf = typeof source.sourceAsOf === "string" && /^\d{4}-\d{2}-\d{2}$/.test(source.sourceAsOf)
    ? source.sourceAsOf : null;
  return {
    key: `${contract.recordRef}:issuer:${candidate.sources.map((item) => item.snapshotRef).sort().join(":")}:${rewardValue}`,
    cardRef: card.recordRef,
    productName: cardLabel(card),
    title: `${candidate.rewardKind === "certificate" ? `${candidate.rewardUnits} ${candidate.rewardUnitLabel}` : `${rewardValue} ${candidate.rewardUnitLabel}`} welcome offer`,
    rewardKind: candidate.rewardKind,
    rewardUnitLabel: candidate.rewardUnitLabel,
    rewardValue,
    minimumSpend,
    windowMonths: candidate.windowMonths,
    startsOn: candidate.startsOn,
    endsOn: candidate.endsOn,
    description: source.evidenceQuote ?? "Issuer source terms were captured without an attributable short passage.",
    catalogAsOf: null,
    sourceLabel: "Official issuer offer candidate · account applicability unknown",
    sourceAsOf,
    sourceEvidenceRef: source.url,
    officialUrl: source.url,
  };
}

function issuerOfferCurrentnessLabel(value: string) {
  if (value === "inside_explicit_source_dates") return "within dated source terms";
  if (value === "outside_explicit_source_dates") return "outside dated source terms";
  if (value === "unknown_due_to_source_freshness") return "source freshness insufficient";
  return "offer dates not stated";
}

function issuerCandidateFingerprint(candidate: IssuerBonusCandidate) {
  return JSON.stringify([candidate.observationRef, candidate.amountMinor, candidate.currency, candidate.date, candidate.posting,
    candidate.sourceLabel, candidate.merchant, candidate.observedAt, candidate.eligibility, candidate.basis]);
}

function useStableAction() {
  const pending = useRef<PendingAction | null>(null);
  const getAction = (recordType: string, data: Record<string, unknown>) => {
    const fingerprint = JSON.stringify({ recordType, data });
    if (!pending.current || pending.current.fingerprint !== fingerprint) {
      pending.current = { fingerprint, recordRef: crypto.randomUUID(), clientActionId: crypto.randomUUID() };
    }
    return { recordRef: pending.current.recordRef, clientActionId: pending.current.clientActionId, recordType, data };
  };
  return { getAction, clear: () => { pending.current = null; } };
}

export function WalletBonusCenter() {
  const [offers, setOffers] = useState<Offer[]>([]);
  const [cards, setCards] = useState<Card[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [liveSource, setLiveSource] = useState("unknown");
  const [issuerCoverage, setIssuerCoverage] = useState<IssuerCoverage>({ state: "unknown", checkedCount: 0, moreAvailable: false });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [issuerCandidateDecisions, setIssuerCandidateDecisions] = useState<Map<string, IssuerEligibilityDecision>>(() => new Map());
  const stableAction = useStableAction();
  const [catalogBonusPrefill, setCatalogBonusPrefill] = useState<BonusCatalogPrefill | null>(null);
  const bonusOfferDisclosure = useRef<HTMLDetailsElement | null>(null);
  const bonusOfferTitle = useRef<HTMLInputElement | null>(null);

  const refresh = useCallback(async (preserveIssuerDecisions = false) => {
    setRefreshing(true);
    setLoadError("");
    try {
      const [bonusResponse, cardResponse] = await Promise.all([
        fetch("/api/v1/wallet/bonus-progress", { credentials: "same-origin", cache: "no-store" }),
        fetch("/api/v1/wallet/records?recordType=card_account", { credentials: "same-origin", cache: "no-store" }),
      ]);
      const bonusBody = await bonusResponse.json();
      const cardBody = await cardResponse.json();
      if (!bonusResponse.ok || !cardResponse.ok) throw new Error("Could not load private bonus records.");
      const nextOffers = bonusBody.offers ?? [];
      setOffers(nextOffers);
      if (preserveIssuerDecisions) {
        const currentCandidateFingerprints = new Map<string, string>();
        for (const offer of nextOffers as Offer[]) {
          for (const candidate of offer.issuerActivityCandidates ?? []) currentCandidateFingerprints.set(`${offer.contract.recordRef}:${candidate.observationRef}`, issuerCandidateFingerprint(candidate));
        }
        setIssuerCandidateDecisions((current) => new Map([...current].filter(([key, decision]) => currentCandidateFingerprints.get(key) === decision.candidateFingerprint)));
      } else {
        setIssuerCandidateDecisions(new Map());
      }
      setLiveSource(typeof bonusBody.liveSource === "string" ? bonusBody.liveSource : "unknown");
      setIssuerCoverage(bonusBody.issuerCoverage && typeof bonusBody.issuerCoverage === "object"
        ? bonusBody.issuerCoverage as IssuerCoverage : { state: "unknown", checkedCount: 0, moreAvailable: false });
      setCards(cardBody.records ?? []);
    } catch (error) { setLoadError(error instanceof Error ? error.message : "Could not load private bonus records."); }
    finally { setLoading(false); setRefreshing(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function save(recordType: "bonus_contract" | "bonus_posting", data: Record<string, unknown>, form: HTMLFormElement) {
    const action = stableAction.getAction(recordType, data);
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/v1/wallet/bonus-progress", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(action),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error === "source_evidence_unavailable" ? "The cited private file is missing, not cleanly scanned, or not accessible to this owner." :
        result.error === "refund_link_invalid" ? "Choose a purchase in this offer; total linked refunds cannot exceed its amount." :
          result.error === "source_reference_invalid" ? "Use a private clean artifact reference or an HTTPS source URL without a query string." :
            "The bonus record could not be saved. Check the terms, date, source, and amount fields.");
      form.reset();
      stableAction.clear();
      if (recordType === "bonus_contract") {
        setCatalogBonusPrefill(null);
        if (bonusOfferDisclosure.current) bonusOfferDisclosure.current.open = false;
      }
      setMessage(recordType === "bonus_contract" ? "Offer terms saved privately. The entered source citation is an owner assertion; coverage remains unknown." : "Activity saved privately. Confirmed, pending, and unresolved amounts are kept separate.");
      await refresh(true);
    } catch (error) { setMessage(error instanceof Error ? error.message : "The bonus record could not be saved."); }
    finally { setSaving(false); }
  }

  async function createOffer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const data = {
      title: String(values.get("title") ?? "").trim(),
      offerType: String(values.get("offerType") ?? "welcome"),
      rewardKind: String(values.get("rewardKind") ?? "cash"),
      rewardValue: String(values.get("rewardValue") ?? "").trim(),
      currency: "USD",
      minimumSpend: String(values.get("minimumSpend") ?? "").trim(),
      startsOn: String(values.get("startsOn") ?? "") || null,
      endsOn: String(values.get("endsOn") ?? "") || null,
      accountRef: String(values.get("accountRef") ?? "") || null,
      sourceLabel: String(values.get("sourceLabel") ?? "").trim() || null,
      sourceEvidenceRef: String(values.get("sourceEvidenceRef") ?? "").trim() || null,
      sourceAsOf: String(values.get("sourceAsOf") ?? "") || null,
      ownerConfirmedTerms: values.get("ownerConfirmedTerms") === "on",
    };
    await save("bonus_contract", data, form);
  }

  async function createActivity(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const eligibility = String(values.get("eligibility") ?? "unknown");
    const data = {
      contractRef: String(values.get("contractRef") ?? ""),
      kind: String(values.get("kind") ?? "purchase"),
      amount: String(values.get("amount") ?? "").trim(),
      currency: "USD",
      date: String(values.get("date") ?? "") || null,
      posting: String(values.get("posting") ?? "pending"),
      eligibility,
      sourceLabel: String(values.get("sourceLabel") ?? "").trim() || null,
      sourceEvidenceRef: String(values.get("sourceEvidenceRef") ?? "").trim() || null,
      ownerConfirmedEligibility: values.get("ownerConfirmedEligibility") === "on",
      originalActivityRef: String(values.get("originalActivityRef") ?? "") || null,
    };
    await save("bonus_posting", data, form);
  }

  async function saveIssuerDecisions(contract: WalletBonusContract, candidates: IssuerBonusCandidate[]) {
    const selected = candidates.flatMap((candidate) => {
      const key = `${contract.recordRef}:${candidate.observationRef}`;
      const decision = issuerCandidateDecisions.get(key);
      return decision ? [{ candidate, key, eligibility: decision.eligibility }] : [];
    });
    if (saving || selected.length === 0) return;
    setSaving(true);
    setMessage("");
    let completed = 0;
    try {
      let failure = "";
      for (const { candidate, key, eligibility } of selected) {
        const seed = `familyos:bonus-issuer-observation:v1:${contract.recordRef}:${candidate.observationRef}`;
        const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(seed)));
        const bytes = digest.slice(0, 16);
        bytes[6] = (bytes[6] & 0x0f) | 0x50;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        const hex = [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
        const recordRef = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
        const amount = `${Math.floor(candidate.amountMinor / 100)}.${String(candidate.amountMinor % 100).padStart(2, "0")}`;
        const response = await fetch("/api/v1/wallet/bonus-progress", {
          method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
          body: JSON.stringify({
            recordRef, clientActionId: recordRef, recordType: "bonus_posting",
            data: {
              contractRef: contract.recordRef, kind: "purchase", amount, currency: candidate.currency, date: candidate.date,
              posting: candidate.posting, eligibility, sourceLabel: candidate.sourceLabel,
              sourceEvidenceRef: `familyos://issuer-observation/${candidate.observationRef}`,
              ownerConfirmedEligibility: true, originalActivityRef: null,
            },
          }),
        });
        const result = await response.json();
        if (!response.ok) {
          failure = result.error === "issuer_observation_unavailable"
            ? "An issuer observation is unavailable or its consent was revoked. Refresh the source; its decision was cleared."
            : result.error === "issuer_observation_does_not_match_offer"
              ? "An observation no longer matches this card or offer period. Refresh before deciding again."
              : "A decision could not be saved. Your remaining choices are still selected; retry to finish.";
          if (result.error === "issuer_observation_unavailable" || result.error === "issuer_observation_does_not_match_offer") {
            setIssuerCandidateDecisions((current) => { const next = new Map(current); next.delete(key); return next; });
          }
          break;
        }
        completed += 1;
        setIssuerCandidateDecisions((current) => { const next = new Map(current); next.delete(key); return next; });
      }
      if (completed > 0) {
        setMessage(failure
          ? `Saved ${completed} decision${completed === 1 ? "" : "s"}. ${selected.length - completed} remain selected. ${failure}`
          : `Saved ${completed} decision${completed === 1 ? "" : "s"}. Pending charges remain pending; source coverage is still unknown.`);
      } else if (failure) setMessage(failure);
      await refresh(true);
    } catch { setMessage(completed > 0
      ? `Saved ${completed} decision${completed === 1 ? "" : "s"}. Remaining choices are still selected; check your connection and retry.`
      : "No decisions were saved. Check your connection and retry; your choices are still selected."); }
    finally { setSaving(false); }
  }

  async function updateActivityTreatment(activity: WalletBonusActivity, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const eligibility = String(values.get("eligibility") ?? "unknown");
    const action = {
      recordRef: activity.recordRef,
      expectedVersion: activity.version,
      clientActionId: crypto.randomUUID(),
      eligibility,
      sourceLabel: String(values.get("sourceLabel") ?? "").trim() || null,
      sourceEvidenceRef: String(values.get("sourceEvidenceRef") ?? "").trim() || null,
      ownerConfirmedEligibility: eligibility !== "unknown" && values.get("ownerConfirmedEligibility") === "on",
    };
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/v1/wallet/bonus-progress", {
        method: "PUT", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(action),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error === "source_evidence_unavailable" ? "The cited private file is missing, not cleanly scanned, or not accessible to this owner." :
        result.error === "version_conflict" ? "This refund changed in another session. Refresh before reviewing it." :
          result.error === "issuer_refund_observation_unavailable" ? "The linked refund observation is no longer authorized. Reconnect and refresh before reviewing it." :
            result.error === "issuer_refund_observation_does_not_match_purchase" ? "The linked refund or original purchase changed. Refresh before reviewing this match." :
          result.error === "issuer_observation_unavailable" ? "The issuer source is no longer authorized. Reconnect and refresh before confirming eligibility." :
            result.error === "issuer_observation_does_not_match_offer" ? "The issuer observation changed or no longer matches this card and offer. Refresh before deciding." :
          result.error === "owner_confirmation_required" ? "Confirm the issuer-specific source before setting a known treatment." :
            result.error === "source_reference_invalid" ? "Use a private clean artifact reference or an HTTPS source URL without a query string." :
                "Activity treatment could not be saved. Check the eligibility, label, and evidence fields.");
      setMessage(activity.kind === "purchase"
        ? "Eligibility decision saved. The transaction remains linked to its current issuer observation; only owner-confirmed activity affects the offer total."
        : "Refund treatment saved as an owner assertion. Worker replay keeps it only while the refund amount, purchase, date, and cited evidence remain valid.");
      await refresh(true);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Activity treatment could not be saved."); }
    finally { setSaving(false); }
  }

  function prefillCatalogOffer(hint: BonusCatalogPrefill) {
    setCatalogBonusPrefill(hint);
    setMessage(hint.sourceLabel.startsWith("Official issuer offer candidate")
      ? "Official source terms loaded for review. Account applicability remains unknown."
      : "Draft ready for review.");
    if (bonusOfferDisclosure.current) bonusOfferDisclosure.current.open = true;
    window.requestAnimationFrame(() => bonusOfferTitle.current?.focus());
  }

  const catalogBonusHints = cards.flatMap((card) => {
    const hint = walletBonusCatalogPrefill(card);
    const alreadyPrepared = offers.some((offer) => offer.contract.accountRef === card.recordRef &&
      offer.contract.catalogHint?.kind === "community_signup_bonus_reference");
    const ownerOfferExists = offers.some((offer) => offer.contract.accountRef === card.recordRef &&
      offer.contract.offerType === "welcome" && offer.contract.ownerConfirmedTerms);
    return hint && !alreadyPrepared && !ownerOfferExists ? [hint] : [];
  });
  const unsupportedCatalogBonusHintCount = cards.filter((card) =>
    Boolean(card.data.catalogSignupBonusHint) && !walletBonusCatalogPrefill(card)).length;
  const hasCatalogReferences = catalogBonusHints.length > 0 || offers.some((offer) =>
    offer.contract.catalogHint?.kind === "community_signup_bonus_reference");

  const manualEntry = (
    <section className="bonus-manual-tools span-12" aria-labelledby="bonus-manual-title">
      <div className="section-heading"><div><h2 id="bonus-manual-title">Offer setup</h2><p>{hasCatalogReferences ? "Confirm a public reference against the offer in your issuer account." : "Record the offer terms you verified with your issuer."}</p></div></div>
      {catalogBonusHints.length > 0 && <details className="bonus-catalog-hints">
        <summary><span>Welcome offer hints from held cards</span><span>{catalogBonusHints.length} ready to prefill</span></summary>
        <div className="bonus-catalog-hints-body">
          <p>Public snapshot fields are clues only. Verify the accepted terms and exact dates with your issuer.</p>
          <ul>{catalogBonusHints.map((hint) => <li key={hint.key}>
            <div className="bonus-catalog-hint-copy">
              <strong>{hint.productName}</strong>
              <span>Public offer hint · {hint.rewardValue} {hint.rewardUnitLabel}{hint.windowMonths ? ` · ${hint.windowMonths}-month window in snapshot` : ""} · {hint.catalogAsOf ? `snapshot ${hint.catalogAsOf}` : "snapshot date unknown"}</span>
              <p>{hint.description}</p>
              {hint.officialUrl ? <a href={hint.officialUrl} target="_blank" rel="noopener noreferrer">Open issuer product page</a>
                : <span className="muted-small">No issuer product link in the catalog</span>}
            </div>
            <button className="button" type="button" onClick={() => prefillCatalogOffer(hint)}>Prefill review</button>
          </li>)}</ul>
          {unsupportedCatalogBonusHintCount > 0 && <p className="bonus-catalog-hints-limit">{unsupportedCatalogBonusHintCount} other saved-card hint{unsupportedCatalogBonusHintCount === 1 ? " does" : "s do"} lack a complete supported reward or USD spend value, so no estimate was prepared.</p>}
        </div>
      </details>}
      {catalogBonusHints.length === 0 && unsupportedCatalogBonusHintCount > 0 && <p className="bonus-catalog-hints-limit">A public signup-bonus hint is saved on {unsupportedCatalogBonusHintCount} card{unsupportedCatalogBonusHintCount === 1 ? "" : "s"}, but it lacks a complete supported reward or USD spend value. Review the source before entering terms.</p>}
      <details ref={bonusOfferDisclosure} className="bonus-manual-entry">
        <summary>Record owner-reviewed offer terms</summary>
        <div className="bonus-manual-entry-body">
          <p>Confirm the offer and exact dates in your issuer account before saving.</p>
          <form key={catalogBonusPrefill?.key ?? "manual-offer"} className="wallet-form" onSubmit={createOffer}>
            <label>Offer name<input ref={bonusOfferTitle} name="title" maxLength={120} autoComplete="off" defaultValue={catalogBonusPrefill?.title ?? ""} required /></label>
            <label>Offer type<select name="offerType" defaultValue="welcome"><option value="welcome">Welcome</option><option value="retention">Retention</option><option value="referral">Referral</option><option value="upgrade">Upgrade</option><option value="other">Other</option></select></label>
            <label>Reward type<select name="rewardKind" defaultValue={catalogBonusPrefill?.rewardKind ?? "cash"}><option value="cash">Cash</option><option value="points">Points</option><option value="miles">Miles</option><option value="certificate">Certificate</option><option value="status">Status</option></select></label>
            <label>Reward amount or description<input name="rewardValue" maxLength={40} autoComplete="off" placeholder="300.00 or 50000" defaultValue={catalogBonusPrefill?.rewardValue ?? ""} required /></label>
            <label>Minimum spend in USD<input name="minimumSpend" inputMode="decimal" maxLength={20} autoComplete="off" placeholder="Leave blank if the source does not state it" defaultValue={catalogBonusPrefill?.minimumSpend ?? ""} /></label>
            <label>Card account (optional)<select name="accountRef" defaultValue={catalogBonusPrefill?.cardRef ?? ""}><option value="">Unlinked · unknown account</option>{cards.map((card) => <option key={card.recordRef} value={card.recordRef}>{cardLabel(card)}</option>)}</select></label>
            <label>Offer starts on (exact date)<input name="startsOn" type="date" defaultValue={catalogBonusPrefill?.startsOn ?? ""} /></label>
            <label>Offer ends on (exact date)<input name="endsOn" type="date" defaultValue={catalogBonusPrefill?.endsOn ?? ""} /></label>
            <label>Source label<input name="sourceLabel" maxLength={120} autoComplete="off" placeholder="Issuer offer notice" defaultValue={catalogBonusPrefill?.sourceLabel ?? ""} /></label>
            <label>Source URL or clean private artifact reference<input name="sourceEvidenceRef" maxLength={400} autoComplete="off" placeholder="https://issuer.example/... or artifact:<UUID>" defaultValue={catalogBonusPrefill?.sourceEvidenceRef ?? ""} /></label>
            <label>Source checked on<input name="sourceAsOf" type="date" defaultValue={catalogBonusPrefill?.sourceAsOf ?? ""} /></label>
            <label className="bonus-confirmation"><input name="ownerConfirmedTerms" type="checkbox" /> I verified my account accepted this offer and checked its terms against the cited source</label>
            <button className="button button-primary" type="submit" disabled={saving}>{saving ? "Saving encrypted offer…" : "Save private offer"}</button>
          </form>
          <div className="callout"><span aria-hidden="true">i</span><span><strong>Owner assertion.</strong> Checking the box records your review and citation. Family OS does not independently validate the issuer source. Source coverage stays unknown; eligibility is never inferred.</span></div>
        </div>
      </details>
      <details className="bonus-manual-entry">
        <summary>Record statement activity</summary>
        <div className="bonus-manual-entry-body">
          <p>Use statement or source evidence when you know transaction eligibility. An unknown date or eligibility never increases confirmed spend.</p>
          <form className="wallet-form" onSubmit={createActivity}>
            <label>Offer<select name="contractRef" required><option value="">Choose an offer</option>{offers.map(({ contract }) => <option key={contract.recordRef} value={contract.recordRef}>{contract.title}</option>)}</select></label>
            <label>Activity type<select name="kind"><option value="purchase">Purchase</option><option value="refund">Refund</option><option value="fee">Fee</option><option value="cash_advance">Cash advance</option><option value="reversal">Reversal</option></select></label>
            <label>Transaction amount in USD<input name="amount" inputMode="decimal" maxLength={20} autoComplete="off" placeholder="Use a negative amount for refunds" required /></label>
            <label>Transaction date (optional)<input name="date" type="date" /></label>
            <label>Posting state<select name="posting"><option value="pending">Pending</option><option value="posted">Posted</option><option value="reversed">Reversed</option></select></label>
            <label>Eligibility<select name="eligibility"><option value="unknown">Unknown</option><option value="confirmed_eligible">Owner-confirmed eligible</option><option value="confirmed_ineligible">Owner-confirmed ineligible</option></select></label>
            <label>Activity source label<input name="sourceLabel" maxLength={120} autoComplete="off" placeholder="Statement or issuer notice" /></label>
            <label>Source URL or clean private artifact reference<input name="sourceEvidenceRef" maxLength={400} autoComplete="off" placeholder="Required for confirmed eligibility" /></label>
            <label className="bonus-confirmation"><input name="ownerConfirmedEligibility" type="checkbox" /> I checked eligibility against the cited source</label>
            <label>Original purchase for refund/reversal<select name="originalActivityRef"><option value="">Not a refund or reversal</option>{offers.flatMap((offer) => offer.activities.filter((activity) => activity.kind === "purchase").map((activity) => <option key={activity.recordRef} value={activity.recordRef}>{offer.contract.title} · {activity.date ?? "Unknown date"} · {formatUsdMinor(activity.amountMinor)}</option>))}</select></label>
            <button className="button button-primary" type="submit" disabled={saving || offers.length === 0}>{saving ? "Saving encrypted activity…" : "Save private activity"}</button>
          </form>
        </div>
      </details>
    </section>
  );

  return <div className="grid inbox-layout wallet-bonus-center">
    <section className="card section-card span-12">
      <div className="section-heading"><div><h2>Offer progress</h2><p>Private to you · not shared with the household</p></div><button className="button" type="button" onClick={() => {
        if (issuerCandidateDecisions.size > 0) setMessage("Unsaved issuer choices cleared. Review the refreshed observations before deciding again.");
        void refresh();
      }} disabled={refreshing}>{refreshing ? "Refreshing…" : "Refresh"}</button></div>
      {loadError && offers.length > 0 && <p className="bonus-load-error" role="alert">Refresh failed. Showing the last loaded records, which may be stale. {loadError}</p>}
      {loading ? <p role="status">Loading private offers…</p> : loadError && offers.length === 0 ? <div className="empty-box bonus-load-empty" role="alert"><h3 className="empty-title">Bonus records unavailable</h3><p className="empty-copy">{loadError}</p><button className="button" type="button" onClick={() => void refresh()} disabled={refreshing}>{refreshing ? "Retrying…" : "Retry bonus records"}</button></div> : offers.length === 0 ? <div className="empty-box"><h3 className="empty-title">No offers imported</h3><p className="empty-copy">{liveSource === "not_connected" ? "No issuer offer feed is connected. Gmail can import Amazon order and return messages; it does not import issuer bonus terms or prove transaction eligibility." : liveSource === "unknown" ? "Issuer connection status could not be checked. Source coverage remains unknown; review the saved integrations before relying on this empty view." : liveSource === "no_authorized_observations" ? "An issuer connection is active, but no authorized transactions have been captured yet. Source coverage remains unknown." : "No bonus offers are available in the current source snapshot."}</p><Link className="button" href="/integrations">Review available sources</Link></div> :
        <div className="order-list">{offers.filter(({ contract }) => !(
          (contract.catalogHint?.kind === "community_signup_bonus_reference" || contract.catalogHint?.kind === "issuer_acquisition_offer_review") &&
          offers.some((other) => other.contract.accountRef === contract.accountRef && other.contract.offerType === "welcome" && other.contract.ownerConfirmedTerms)))
          .map(({ contract, progress, activities, returnForecast, issuerActivityCandidates = [] }) => {
          const confirmed = progress.confirmedSpend?.minor ?? null;
          const threshold = progress.threshold?.minor ?? null;
          const percentage = confirmed !== null && threshold !== null && threshold > 0 ? Number(BigInt(confirmed) * 100n / BigInt(threshold)) : null;
          const selectedIssuerDecisionCount = issuerActivityCandidates.filter((candidate) => issuerCandidateDecisions.has(`${contract.recordRef}:${candidate.observationRef}`)).length;
          const unconfirmedCommunityReference = contract.catalogHint?.kind === "community_signup_bonus_reference" && !contract.ownerConfirmedTerms;
          const offerHeading = unconfirmedCommunityReference ? "Welcome offer reference" : contract.title;
          const offerSummary = contract.catalogHint?.issuerOnly
            ? "Official issuer terms candidate · account acceptance unknown"
            : unconfirmedCommunityReference
              ? "Community catalog · amount and eligibility unverified"
              : `${contract.offerType.replaceAll("_", " ")} · ${rewardLabel(contract.reward)} · ${contract.thresholdMinor === null ? "minimum spend unknown" : formatUsdMinor(contract.thresholdMinor)}`;
          const termStateLabel = contract.ownerConfirmedTerms ? "owner-confirmed terms"
            : contract.catalogHint?.issuerOnly ? "issuer candidate"
              : unconfirmedCommunityReference ? "unverified reference" : "estimated terms";
          return <article className="order-card bonus-offer" key={contract.recordRef}>
            <div className="order-card-heading"><div><h3>{offerHeading}</h3><p className="muted-small">{offerSummary}</p></div>
              <span className={`state-chip ${contract.ownerConfirmedTerms ? "state-clean" : ""}`}>{termStateLabel}</span></div>
            {contract.accountRef && cards.some((card) => card.recordRef === contract.accountRef) && <p className="muted-small">Linked account · {cardLabel(cards.find((card) => card.recordRef === contract.accountRef)!)}</p>}
            {contract.catalogHint && <div className="bonus-catalog-reference" role="note">
              {contract.catalogHint.kind === "community_signup_bonus_reference"
                ? <p>Community catalog reference · not account-specific. Amount and eligibility are unverified. {contract.catalogHint.catalogAsOf ? `Snapshot as of ${contract.catalogHint.catalogAsOf}.` : "Snapshot date unknown."} {contract.catalogHint.windowMonths ? `Its ${contract.catalogHint.windowMonths}-month duration is a hint, not your account deadline.` : "No account deadline is known."}</p>
                : <p>Official issuer text was captured for this card product. The account-specific offer and deadline remain unknown until you compare it with your issuer account.</p>}
              {contract.catalogHint.kind === "community_signup_bonus_reference" && <>
                {contract.catalogHint.officialProductUrl
                  ? <a href={contract.catalogHint.officialProductUrl} target="_blank" rel="noopener noreferrer">Open general issuer product page</a>
                  : <span className="muted-small">No issuer product link in the catalog</span>}
                {(() => {
                  const card = cards.find((candidate) => candidate.recordRef === contract.accountRef);
                  const prefill = card ? walletBonusCatalogPrefill(card) : null;
                  return prefill ? <button className="button" type="button" onClick={() => prefillCatalogOffer(prefill)}>Compare account offer</button> : null;
                })()}
              </>}
              {contract.catalogHint.issuerOffers && <div className="bonus-issuer-offers" aria-label="Official issuer welcome offer candidates">
                <strong>{contract.catalogHint.issuerOffers.reconciliationState === "multiple_public_candidates_unreconciled"
                  ? "Conflicting public offer candidates · no variant selected"
                  : "Official page candidates · applicability unknown"}</strong>
                {contract.catalogHint.issuerOffers.reconciliationState === "multiple_public_candidates_unreconciled" &&
                  <p>Official pages disagree on the offer terms. Compare each source and the dates shown in your issuer account before using any values.</p>}
                {contract.catalogHint.issuerOffers.candidates.length === 0
                  ? <p>{contract.catalogHint.issuerOffers.checkedSourceCount} captured source{contract.catalogHint.issuerOffers.checkedSourceCount === 1 ? "" : "s"} checked; no supported welcome offer was extracted. {contract.catalogHint.issuerOffers.reason}</p>
                  : <ul>{contract.catalogHint.issuerOffers.candidates.map((candidate, index) => {
                    const card = cards.find((item) => item.recordRef === contract.accountRef);
                    const prefill = issuerOfferPrefill(contract, candidate, card);
                    const terms = [
                      candidate.rewardKind === "cash" && candidate.rewardMinor !== null ? formatUsdMinor(candidate.rewardMinor)
                        : candidate.rewardUnits !== null ? `${candidate.rewardUnits.toLocaleString()} ${candidate.rewardUnitLabel}` : "Reward unknown",
                      candidate.minimumSpendMinor !== null ? `${formatUsdMinor(candidate.minimumSpendMinor)} minimum spend` : "minimum spend unknown",
                      candidate.windowMonths !== null ? `${candidate.windowMonths} months stated` : "duration unknown",
                      candidate.startsOn || candidate.endsOn ? `${candidate.startsOn ?? "start unknown"} → ${candidate.endsOn ?? "end unknown"}` : "exact offer dates unknown",
                    ];
                    return <li key={`${index}:${candidate.sources.map((source) => source.snapshotRef).join(":")}`}>
                      <div><span>{terms.join(" · ")}</span><small>{candidate.corroboratingSourceCount} source{candidate.corroboratingSourceCount === 1 ? "" : "s"} · {issuerOfferCurrentnessLabel(candidate.currentness)} · account acceptance unknown</small>
                        {candidate.sources.map((source) => <span className="bonus-issuer-source" key={source.snapshotRef}>
                          <a href={source.url} target="_blank" rel="noopener noreferrer">Open captured issuer source</a>
                          <small>{source.freshness} capture · {source.sourceAsOf ? `edition ${source.sourceAsOf}` : "edition date unknown"}{source.evidenceQuote ? ` · “${source.evidenceQuote}”` : ""}</small>
                        </span>)}
                      </div>
                      {prefill && <button className="button" type="button" onClick={() => prefillCatalogOffer(prefill)}>Review terms</button>}
                    </li>;
                  })}</ul>}
                <p>These public terms never establish the offer on this account. Review the issuer account and exact dates before confirming; no bonus spend is attributed automatically.</p>
              </div>}
            </div>}
            <div className="bonus-progress-grid"><div><span>Confirmed eligible spend</span><strong>{progress.confirmedSpend ? formatUsdMinor(progress.confirmedSpend.minor) : "Unknown"}</strong></div>
              <div><span>Pending eligible spend</span><strong>{progress.pendingSpend ? formatUsdMinor(progress.pendingSpend.minor) : "Unknown"}</strong></div>
              <div><span>Unresolved activity</span><strong>{progress.unresolvedActivityMinor === null ? "Unknown" : formatUsdMinor(progress.unresolvedActivityMinor)}</strong></div>
              <div><span>Remaining confirmed</span><strong>{progress.remainingConfirmed ? formatUsdMinor(progress.remainingConfirmed.minor) : "Unknown"}</strong></div></div>
            {percentage !== null && <div className="bonus-bar"><progress aria-label={`${contract.title} confirmed minimum spend progress`} value={Math.min(percentage, 100)} max={100} /><span>{Math.min(percentage, 100)}% of confirmed threshold</span></div>}
            <p className="muted-small">{progress.status === "unknown" ? "Progress remains unknown until source dates, terms, minimum spend, and owner-reviewed transaction evidence are present." : progress.explanation}. No planned spend is recommended.</p>
            {returnForecast && <div className="callout bonus-return-forecast" role="status">
              <span aria-hidden="true">i</span>
              <span><strong>{returnForecast.state === "conditional" && (returnForecast.shortfallIfRemainingRefundQualifiesMinor ?? 0) > 0 ? "Conditional bonus shortfall alert" : "Conditional return impact"}.</strong>{" "}
                {returnForecast.state === "unknown" || returnForecast.expectedUnpostedRefundMinor === null
                  ? "A linked return is open, but its remaining expected amount or eligibility is unknown. It is excluded from confirmed spend."
                  : `${returnForecast.openReturnCount} open return expectation${returnForecast.openReturnCount === 1 ? "" : "s"} cover ${formatUsdMinor(returnForecast.expectedUnpostedRefundMinor)} not yet posted. If it posts and the issuer treats it as eligible, spend could be ${formatUsdMinor(returnForecast.spendIfRemainingRefundQualifiesMinor)}${returnForecast.shortfallIfRemainingRefundQualifiesMinor === null ? "" : ` with ${formatUsdMinor(returnForecast.shortfallIfRemainingRefundQualifiesMinor)} remaining to the confirmed threshold`}. This is a conditional scenario; issuer eligibility is unknown.`}{" "}
                The return remains available. No additional spending is suggested, and nothing changes in confirmed totals until a refund posts and its treatment is reviewed.
              </span>
            </div>}
            <div className="muted-small">Source terms period: {contract.startsOn ?? "unknown"} through {contract.endsOn ?? "unknown"} · account-relative completion deadline unknown.</div>
            <div className="muted-small">Terms source: {contract.sourceLabel ?? "not provided"} · {contract.sourceEvidenceRef ?? "no evidence reference"} · as of {contract.sourceAsOf ?? "unknown"} · source coverage unknown</div>
            <div className="muted-small">{contract.ownerConfirmedTerms
              ? `${activities.length} activity record${activities.length === 1 ? "" : "s"}. Exact issuer refunds can link automatically; owner review is still required before treatment changes confirmed spend.`
              : `${activities.length} activity records. Automatic transaction matching waits for owner-confirmed offer terms and exact dates.`}</div>
            {activities.filter((activity) => activity.kind === "purchase" && activity.eligibility === "unknown" &&
              activity.sourceEvidenceRef?.startsWith("familyos://issuer-observation/")).map((activity) => <details className="refund-treatment" key={`issuer-purchase-${activity.recordRef}`}>
              <summary>Review issuer match · {formatUsdMinor(activity.amountMinor)} · {activity.date ?? "date unknown"}</summary>
              <p className="muted-small">This purchase was added automatically from the linked issuer account and confirmed offer dates. Only its eligibility needs your decision; the issuer source remains attached.</p>
              <form className="wallet-form" onSubmit={(event) => void updateActivityTreatment(activity, event)}>
                <label>Offer eligibility<select name="eligibility" defaultValue="" required>
                  <option value="" disabled>Choose after review</option><option value="confirmed_eligible">Eligible</option><option value="confirmed_ineligible">Exclude</option>
                </select></label>
                <div className="bonus-issuer-source"><span>Issuer source</span><strong>{activity.sourceLabel ?? "Linked issuer observation"}</strong></div>
                <input name="sourceLabel" type="hidden" value={activity.sourceLabel ?? ""} readOnly />
                <input name="sourceEvidenceRef" type="hidden" value={activity.sourceEvidenceRef ?? ""} readOnly />
                <label className="bonus-confirmation"><input name="ownerConfirmedEligibility" type="checkbox" required /> I reviewed this transaction for this offer</label>
                <button className="button button-primary" type="submit" disabled={saving}>{saving ? "Saving review…" : "Save eligibility"}</button>
              </form>
            </details>)}
            {issuerActivityCandidates.length > 0 && <details className="bonus-issuer-review">
              <summary>Review {issuerActivityCandidates.length} issuer charge{issuerActivityCandidates.length === 1 ? "" : "s"} in this offer window</summary>
              <p className="muted-small">Only the linked account and confirmed offer dates matched. Eligibility remains unknown until you decide each charge. Candidates use a bounded scan of locally saved issuer observations; provider and statement history coverage remain unknown.</p>
              <ol className="bonus-issuer-review-list">{issuerActivityCandidates.map((candidate) => {
                const key = `${contract.recordRef}:${candidate.observationRef}`;
                return <li key={candidate.observationRef}>
                  <div><strong>{candidate.merchant}</strong><span>{candidate.date} · {formatUsdMinor(candidate.amountMinor)} · {candidate.posting} · observed {candidate.observedAt.slice(0, 10)} · {candidate.sourceLabel}</span></div>
                  <fieldset className="bonus-issuer-decision" disabled={saving}>
                    <legend className="sr-only">{candidate.merchant} offer eligibility</legend>
                    <label><input type="radio" name={`issuer-${contract.recordRef}-${candidate.observationRef}`} value="confirmed_eligible" checked={issuerCandidateDecisions.get(key)?.eligibility === "confirmed_eligible"} onChange={() => { setMessage(""); setIssuerCandidateDecisions((current) => new Map(current).set(key, { eligibility: "confirmed_eligible", candidateFingerprint: issuerCandidateFingerprint(candidate) })); }} /><span>Eligible</span></label>
                    <label><input type="radio" name={`issuer-${contract.recordRef}-${candidate.observationRef}`} value="confirmed_ineligible" checked={issuerCandidateDecisions.get(key)?.eligibility === "confirmed_ineligible"} onChange={() => { setMessage(""); setIssuerCandidateDecisions((current) => new Map(current).set(key, { eligibility: "confirmed_ineligible", candidateFingerprint: issuerCandidateFingerprint(candidate) })); }} /><span>Exclude</span></label>
                  </fieldset>
                </li>;
              })}</ol>
              {selectedIssuerDecisionCount > 0 && <div className="bonus-issuer-review-footer">
                <span>{selectedIssuerDecisionCount} decision{selectedIssuerDecisionCount === 1 ? "" : "s"} ready</span>
                <button className="button button-primary" type="button" onClick={() => void saveIssuerDecisions(contract, issuerActivityCandidates)} disabled={saving}>
                  {saving ? "Saving decisions…" : `Save ${selectedIssuerDecisionCount} decision${selectedIssuerDecisionCount === 1 ? "" : "s"}`}
                </button>
              </div>}
            </details>}
            {activities.filter((activity) => activity.kind === "refund").map((activity) => {
              const linkedIssuerRefund = activity.sourceEvidenceRef?.startsWith("familyos://issuer-observation/") ?? false;
              return <details className="refund-treatment" key={activity.recordRef}>
              <summary>Review refund treatment · {formatUsdMinor(activity.amountMinor)} · {activity.eligibility.replaceAll("_", " ")}</summary>
              <p className="muted-small">A known treatment changes confirmed spend only after owner review. This is your issuer-specific assertion; Family OS does not decide eligibility.</p>
              <form className="wallet-form" onSubmit={(event) => void updateActivityTreatment(activity, event)}>
                <label>Issuer treatment<select name="eligibility" defaultValue={activity.eligibility}>
                  <option value="unknown">Unknown</option><option value="confirmed_eligible">Confirmed eligible by owner</option><option value="confirmed_ineligible">Confirmed ineligible by owner</option>
                </select></label>
                {linkedIssuerRefund ? <>
                  <div className="bonus-issuer-source bonus-issuer-source-linked"><span>Linked issuer source</span><strong>{activity.sourceLabel ?? "Authorized issuer observation"}</strong><small>Matched automatically; source details stay attached.</small></div>
                  <input name="sourceLabel" type="hidden" value={activity.sourceLabel ?? ""} readOnly />
                  <input name="sourceEvidenceRef" type="hidden" value={activity.sourceEvidenceRef ?? ""} readOnly />
                </> : <>
                  <label>Issuer source label<input name="sourceLabel" defaultValue={activity.sourceLabel ?? ""} maxLength={120} autoComplete="off" /></label>
                  <label>Source URL or clean private artifact reference<input name="sourceEvidenceRef" defaultValue={activity.sourceEvidenceRef ?? ""} maxLength={400} autoComplete="off" placeholder="Required for confirmed treatment" /></label>
                </>}
                <label className="bonus-confirmation"><input name="ownerConfirmedEligibility" type="checkbox" defaultChecked={activity.ownerConfirmedEligibility} /> I reviewed this issuer source for this refund</label>
                <button className="button" type="submit" disabled={saving}>{saving ? "Saving review…" : "Save refund review"}</button>
              </form>
            </details>;
            })}
          </article>;
        })}</div>}
      <div className="status-line"><span className="status-mark" aria-hidden="true" /><span>Source coverage: <strong>unknown</strong>. Owner-entered terms and activity do not prove issuer eligibility, complete transaction history, or bonus approval.</span></div>
      {issuerCoverage.checkedCount > 0 && <p className="muted-small">Issuer review scanned {issuerCoverage.checkedCount.toLocaleString()} saved transaction observation{issuerCoverage.checkedCount === 1 ? "" : "s"}{typeof issuerCoverage.authorizedCount === "number" ? `; ${issuerCoverage.authorizedCount.toLocaleString()} remain authorized` : ""}{issuerCoverage.moreAvailable ? "; older saved history remains unchecked" : "; all locally saved pages were scanned"}. Provider and statement history coverage remains unknown.</p>}
    </section>
    {manualEntry}
    {message && <p className="form-message span-12" role="status" aria-live="polite">{message}</p>}
  </div>;
}
