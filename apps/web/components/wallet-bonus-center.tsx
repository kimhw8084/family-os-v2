"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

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
type Progress = {
  status: "unknown" | "active" | "threshold_reached";
  confirmedSpend: Money;
  pendingSpend: Money;
  unresolvedActivityMinor: number | null;
  threshold: Money;
  remainingConfirmed: Money;
  explanation: string;
};
type Offer = { contract: WalletBonusContract; progress: Progress; activities: WalletBonusActivity[]; returnForecast: ReturnForecast | null };
type Card = { recordRef: string; data: Record<string, unknown> };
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
  return `${typeof issuer === "string" ? issuer : "Issuer unknown"} · ${typeof product === "string" ? product : "Card unknown"}`;
}

function rewardLabel(reward: WalletBonusContract["reward"]) {
  if (reward.kind === "cash" && reward.currency) return formatUsdMinor(Number(reward.value));
  const unit = reward.kind === "points" ? "points" : reward.kind === "miles" ? "miles" : "";
  return unit ? `${reward.value} ${unit}` : reward.value;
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
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const stableAction = useStableAction();

  const refresh = useCallback(async () => {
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
      setOffers(bonusBody.offers ?? []);
      setLiveSource(typeof bonusBody.liveSource === "string" ? bonusBody.liveSource : "unknown");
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
      setMessage(recordType === "bonus_contract" ? "Offer terms saved privately. The entered source citation is an owner assertion; coverage remains unknown." : "Activity saved privately. Confirmed, pending, and unresolved amounts are kept separate.");
      await refresh();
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

  async function updateRefundTreatment(activity: WalletBonusActivity, event: FormEvent<HTMLFormElement>) {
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
          result.error === "owner_confirmation_required" ? "Confirm the issuer-specific source before setting a known treatment." :
            result.error === "source_reference_invalid" ? "Use a private clean artifact reference or an HTTPS source URL without a query string." :
              "Refund treatment could not be saved. Check the eligibility, label, and evidence fields.");
      setMessage("Refund treatment saved as an owner assertion. Worker replay keeps it only while the refund amount, purchase, date, and cited evidence remain valid.");
      await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Refund treatment could not be saved."); }
    finally { setSaving(false); }
  }

  const manualEntry = (
    <section className="bonus-manual-tools span-12" aria-labelledby="bonus-manual-title">
      <div className="section-heading"><div><h2 id="bonus-manual-title">Owner-assisted fallback</h2><p>Use only when an authorized source does not supply the record.</p></div></div>
      <details className="bonus-manual-entry">
        <summary>Record owner-reviewed offer terms</summary>
        <div className="bonus-manual-entry-body">
          <p>Only enter an offer you have already reviewed. The app does not fetch issuer offers or determine eligibility. Do not spend more than normal household plans to earn a reward.</p>
          <form className="wallet-form" onSubmit={createOffer}>
            <label>Offer name<input name="title" maxLength={120} autoComplete="off" required /></label>
            <label>Offer type<select name="offerType"><option value="welcome">Welcome</option><option value="retention">Retention</option><option value="referral">Referral</option><option value="upgrade">Upgrade</option><option value="other">Other</option></select></label>
            <label>Reward type<select name="rewardKind"><option value="cash">Cash</option><option value="points">Points</option><option value="miles">Miles</option><option value="certificate">Certificate</option><option value="status">Status</option></select></label>
            <label>Reward amount or description<input name="rewardValue" maxLength={40} autoComplete="off" placeholder="300.00 or 50000" required /></label>
            <label>Minimum spend in USD<input name="minimumSpend" inputMode="decimal" maxLength={20} autoComplete="off" placeholder="Leave blank if the source does not state it" /></label>
            <label>Card account (optional)<select name="accountRef"><option value="">Unlinked · unknown account</option>{cards.map((card) => <option key={card.recordRef} value={card.recordRef}>{cardLabel(card)}</option>)}</select></label>
            <label>Offer starts on (exact date)<input name="startsOn" type="date" /></label>
            <label>Offer ends on (exact date)<input name="endsOn" type="date" /></label>
            <label>Source label<input name="sourceLabel" maxLength={120} autoComplete="off" placeholder="Issuer offer notice" /></label>
            <label>Source URL or clean private artifact reference<input name="sourceEvidenceRef" maxLength={400} autoComplete="off" placeholder="https://issuer.example/... or artifact:<UUID>" /></label>
            <label>Source checked on<input name="sourceAsOf" type="date" /></label>
            <label className="bonus-confirmation"><input name="ownerConfirmedTerms" type="checkbox" /> I checked these terms against the cited source</label>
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
      <div className="section-heading"><div><h2>Offer progress</h2><p>Private to you · not shared with the household</p></div><button className="button" type="button" onClick={() => void refresh()} disabled={refreshing}>{refreshing ? "Refreshing…" : "Refresh"}</button></div>
      {loadError && offers.length > 0 && <p className="bonus-load-error" role="alert">Refresh failed. Showing the last loaded records, which may be stale. {loadError}</p>}
      {loading ? <p role="status">Loading private offers…</p> : loadError && offers.length === 0 ? <div className="empty-box bonus-load-empty" role="alert"><h3 className="empty-title">Bonus records unavailable</h3><p className="empty-copy">{loadError}</p><button className="button" type="button" onClick={() => void refresh()} disabled={refreshing}>{refreshing ? "Retrying…" : "Retry bonus records"}</button></div> : offers.length === 0 ? <div className="empty-box"><h3 className="empty-title">No offers imported</h3><p className="empty-copy">{liveSource === "not_connected" ? "No issuer offer feed is connected. Gmail can import Amazon order and return messages; it does not import issuer bonus terms or prove transaction eligibility." : "No bonus offers are available in the current source snapshot."}</p><Link className="button" href="/integrations">Review available sources</Link></div> :
        <div className="order-list">{offers.map(({ contract, progress, activities, returnForecast }) => {
          const confirmed = progress.confirmedSpend?.minor ?? null;
          const threshold = progress.threshold?.minor ?? null;
          const percentage = confirmed !== null && threshold !== null && threshold > 0 ? Number(BigInt(confirmed) * 100n / BigInt(threshold)) : null;
          return <article className="order-card bonus-offer" key={contract.recordRef}>
            <div className="order-card-heading"><div><h3>{contract.title}</h3><p className="muted-small">{contract.offerType.replaceAll("_", " ")} · {rewardLabel(contract.reward)} · {contract.thresholdMinor === null ? "minimum spend unknown" : formatUsdMinor(contract.thresholdMinor)}</p></div>
              <span className={`state-chip ${contract.ownerConfirmedTerms ? "state-clean" : ""}`}>{contract.ownerConfirmedTerms ? "owner-confirmed terms" : "estimated terms"}</span></div>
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
            <div className="muted-small">{activities.length} activity record{activities.length === 1 ? "" : "s"}. Refunds reduce confirmed eligible spend only when the owner records them with evidence.</div>
            {activities.filter((activity) => activity.kind === "refund").map((activity) => <details className="refund-treatment" key={activity.recordRef}>
              <summary>Review refund treatment · {formatUsdMinor(activity.amountMinor)} · {activity.eligibility.replaceAll("_", " ")}</summary>
              <p className="muted-small">A known issuer treatment changes confirmed spend only after the owner cites and reviews evidence. This is an owner assertion; Family OS does not independently decide issuer eligibility.</p>
              <form className="wallet-form" onSubmit={(event) => void updateRefundTreatment(activity, event)}>
                <label>Issuer treatment<select name="eligibility" defaultValue={activity.eligibility}>
                  <option value="unknown">Unknown</option><option value="confirmed_eligible">Confirmed eligible by owner</option><option value="confirmed_ineligible">Confirmed ineligible by owner</option>
                </select></label>
                <label>Issuer source label<input name="sourceLabel" defaultValue={activity.sourceLabel ?? ""} maxLength={120} autoComplete="off" /></label>
                <label>Source URL or clean private artifact reference<input name="sourceEvidenceRef" defaultValue={activity.sourceEvidenceRef ?? ""} maxLength={400} autoComplete="off" placeholder="Required for confirmed treatment" /></label>
                <label className="bonus-confirmation"><input name="ownerConfirmedEligibility" type="checkbox" defaultChecked={activity.ownerConfirmedEligibility} /> I reviewed this issuer source for this refund</label>
                <button className="button" type="submit" disabled={saving}>{saving ? "Saving review…" : "Save refund review"}</button>
              </form>
            </details>)}
          </article>;
        })}</div>}
      <div className="status-line"><span className="status-mark" aria-hidden="true" /><span>Source coverage: <strong>unknown</strong>. Owner-entered terms and activity do not prove issuer eligibility, complete transaction history, or bonus approval.</span></div>
    </section>
    {manualEntry}
    {message && <p className="form-message span-12" role="status" aria-live="polite">{message}</p>}
  </div>;
}
