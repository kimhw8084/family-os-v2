"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { CLOSURE_OWNER_CONFIRMATION } from "@wallet/src/closure-review.ts";
import { IssuerRefundFollowup, type IssuerRefundFollowup as IssuerRefundFollowupEvent } from "./issuer-refund-followup";

type Card = { recordRef: string; status: string; data: { issuer?: string | null; product?: string | null; lifecycle?: string } };
type Obligation = {
  id: string; kind: string; status: string; evidenceStatus: string; summary: string; dueOn: string | null;
  sourceLabel: string | null; sourceEvidenceRef: string | null; asOf: string | null; ownerConfirmed: boolean;
  refundDetails?: {
    relationship: "linked" | "closed" | "unmatched"; principalMinor: number | null; unresolvedMinor: number | null;
    currency: string | null; issuerTreatment: string; reconciliationState: string;
  };
  issuerFollowups?: IssuerRefundFollowupEvent[];
  issuerFollowupTotal?: number;
  issuerFollowupHasOlder?: boolean;
};
type ReviewEntry = {
  card: Card; savedRecordRef: string | null; version: number | null; review: Record<string, any>;
  readiness: { status: string; blockers: Obligation[] }; systemObligations: Obligation[];
};
type Workspace = {
  cards: Card[]; reviews: ReviewEntry[]; unmatchedRefunds: Obligation[];
  sourceCoverage: string; liveIssuerSource: string; externalAction: string;
};

function cardLabel(card: Card) { return `${card.data.issuer ?? "Issuer unknown"} · ${card.data.product ?? "Card account"}`; }

function emptyObligation(): Obligation {
  return { id: crypto.randomUUID(), kind: "benefit", status: "unknown", evidenceStatus: "unknown", summary: "", dueOn: null, sourceLabel: null, sourceEvidenceRef: null, asOf: null, ownerConfirmed: false };
}

function fieldText(value: unknown) { return typeof value === "string" ? value : ""; }

function moneyFromMinor(minor: number | null, currency: string | null): string {
  if (minor === null || !currency) return "Amount unavailable";
  try {
    const formatter = new Intl.NumberFormat("en-US", { style: "currency", currency });
    const digits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
    const scale = 10n ** BigInt(digits);
    const exact = BigInt(minor);
    const absolute = exact < 0n ? -exact : exact;
    const whole = absolute / scale;
    const fraction = (absolute % scale).toString().padStart(digits, "0");
    const groupedWhole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(whole);
    const parts = formatter.formatToParts(exact < 0n ? -1 : 1);
    return parts.map((part) => {
      if (part.type === "integer") return groupedWhole;
      if (part.type === "fraction") return digits ? fraction : "";
      if (part.type === "decimal") return digits ? part.value : "";
      return part.value;
    }).join("");
  } catch { return "Amount unavailable"; }
}

function refundTreatmentLabel(value: string): string {
  if (value === "confirmed_eligible") return "Issuer treatment: eligible";
  if (value === "confirmed_ineligible") return "Issuer treatment: not eligible";
  return "Issuer treatment not confirmed";
}

function refundTitle(details: NonNullable<Obligation["refundDetails"]>): string {
  if (details.relationship === "closed") return "Late refund · closed account";
  if (details.relationship === "linked") return "Refund · linked account";
  return "Unmatched refund";
}

function blockerLabel(item: Obligation): string {
  if (item.status === "resolved" && item.evidenceStatus === "confirmed") return "Verified";
  if (item.evidenceStatus === "stale") return "Source needs refresh";
  return "Needs review";
}

function kindLabel(kind: string): string {
  return kind.split("_").map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
}

export function WalletClosureReview() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [selected, setSelected] = useState("");
  const [asOf, setAsOf] = useState("");
  const [termsStatus, setTermsStatus] = useState("unknown");
  const [termsSourceLabel, setTermsSourceLabel] = useState("");
  const [termsEvidenceRef, setTermsEvidenceRef] = useState("");
  const [termsAsOf, setTermsAsOf] = useState("");
  const [termsConfirmed, setTermsConfirmed] = useState(false);
  const [obligations, setObligations] = useState<Obligation[]>([]);
  const [ownerConfirmedReview, setOwnerConfirmedReview] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const refreshSequence = useRef(0);

  const refresh = useCallback(async () => {
    const requestSequence = ++refreshSequence.current;
    try {
      const response = await fetch("/api/v1/wallet/closure", { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error === "owner_role_required" ? "Closure review is available to the household owner only." : "Could not load private closure reviews.");
      if (requestSequence !== refreshSequence.current) return;
      const next = body as Workspace;
      setWorkspace(next);
      setLoadError("");
      setSelected((current) => next.cards.some((card) => card.recordRef === current) ? current : next.cards[0]?.recordRef ?? "");
    } catch (error) {
      if (requestSequence === refreshSequence.current) setLoadError(error instanceof Error ? error.message : "Could not load private closure reviews.");
    } finally {
      if (requestSequence === refreshSequence.current) setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const activeReview = useMemo(() => workspace?.reviews.find((entry) => entry.card.recordRef === selected) ?? null, [workspace, selected]);
  const unmatchedIds = useMemo(() => new Set(workspace?.unmatchedRefunds.map((item) => item.id) ?? []), [workspace]);
  const visibleSystemObligations = activeReview?.systemObligations.filter((item) => !unmatchedIds.has(item.id)) ?? [];
  const systemIds = useMemo(() => new Set(visibleSystemObligations.map((item) => item.id)), [visibleSystemObligations]);
  const visibleReadinessBlockers = activeReview?.readiness.blockers.filter((item) => !unmatchedIds.has(item.id) && !systemIds.has(item.id)) ?? [];
  useEffect(() => {
    const review = activeReview?.review;
    if (!review) return;
    setAsOf(fieldText(review.asOf));
    const terms = review.accountTerms && typeof review.accountTerms === "object" ? review.accountTerms : {};
    setTermsStatus(fieldText(terms.status) || "unknown");
    setTermsSourceLabel(fieldText(terms.sourceLabel));
    setTermsEvidenceRef(fieldText(terms.sourceEvidenceRef));
    setTermsAsOf(fieldText(terms.asOf));
    setTermsConfirmed(terms.ownerConfirmed === true);
    setObligations(Array.isArray(review.obligations) ? review.obligations : []);
    setOwnerConfirmedReview(review.ownerConfirmation?.confirmed === true);
  }, [activeReview]);

  function updateObligation(index: number, patch: Partial<Obligation>) {
    setObligations((current) => current.map((item, row) => row === index ? { ...item, ...patch } : item));
  }

  async function saveReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeReview || !selected) return;
    setSaving(true);
    setMessage("");
    const recordRef = activeReview.savedRecordRef ?? crypto.randomUUID();
    const payload = {
      recordRef,
      clientActionId: crypto.randomUUID(),
      ...(activeReview.savedRecordRef && activeReview.version !== null ? { expectedVersion: activeReview.version } : {}),
      accountRef: selected,
      asOf,
      accountTerms: {
        status: termsStatus,
        sourceLabel: termsSourceLabel.trim() || null,
        sourceEvidenceRef: termsEvidenceRef.trim() || null,
        asOf: termsAsOf || null,
        ownerConfirmed: termsConfirmed,
      },
      obligations,
      ownerConfirmation: ownerConfirmedReview ? CLOSURE_OWNER_CONFIRMATION : null,
    };
    try {
      const response = await fetch("/api/v1/wallet/closure", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
      });
      const body = await response.json();
      if (!response.ok) {
        const error = body.error === "source_evidence_unavailable" ? "The cited private artifact is not available as clean owner-private evidence." :
          body.error === "version_conflict" ? "This review changed in another tab. Refresh before saving again." :
            "The closure review could not be saved. Confirm dates, sources, and evidence for resolved obligations.";
        throw new Error(error);
      }
      setMessage(body.readiness?.status === "ready_for_owner_review"
        ? "Saved. Your sourced checklist is ready for your independent issuer review; no account action was taken."
        : "Saved privately. Unknown, stale, open, or unresolved obligations still block readiness.");
      await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "The closure review could not be saved."); }
    finally { setSaving(false); }
  }

  return <div className="grid closure-workspace">
    <section className="card section-card">
      <h2>Review account terms and obligations</h2>
      <p>Use account-specific owner-entered terms and evidence for each obligation. Unknown coverage stays visible. A ready checklist means only that you can review next steps yourself.</p>
      {loading ? <p role="status">Loading private card accounts…</p> : loadError || !workspace ? <div className="empty-box wallet-prerequisite" role="alert"><h3 className="empty-title">Card accounts could not be loaded</h3><p className="empty-copy">Your closure form is paused until its private account choices are available.</p><button className="button" type="button" onClick={() => void refresh()}>Try again</button></div> : workspace.cards.length === 0 ? <div className="empty-box wallet-prerequisite"><h3 className="empty-title">Add a card account first</h3><p className="empty-copy">Closure reviews need an owner-private card account for its terms and open obligations.</p><a className="button button-primary" href="/wallet">Open cards</a></div> : <form className="wallet-form" onSubmit={saveReview}>
        <label>Card account<select value={selected} onChange={(event) => setSelected(event.target.value)} required><option value="" disabled>Choose an owner-private account</option>{workspace?.cards.map((card) => <option key={card.recordRef} value={card.recordRef}>{cardLabel(card)}</option>)}</select></label>
        <label>Review date<input type="date" value={asOf} onChange={(event) => setAsOf(event.target.value)} required /></label>
        <fieldset className="method-option"><legend>Account-specific closure and retention terms</legend>
          <label>Terms state<select value={termsStatus} onChange={(event) => setTermsStatus(event.target.value)}><option value="unknown">Unknown</option><option value="confirmed">Owner-confirmed source</option><option value="stale">Stale source</option></select></label>
          <label>Source label<input value={termsSourceLabel} onChange={(event) => setTermsSourceLabel(event.target.value)} maxLength={160} autoComplete="off" /></label>
          <label>Source URL or clean private artifact reference<input value={termsEvidenceRef} onChange={(event) => setTermsEvidenceRef(event.target.value)} maxLength={500} autoComplete="off" placeholder="https://… or artifact:<private ID>" /></label>
          <label>Source as of<input type="date" value={termsAsOf} onChange={(event) => setTermsAsOf(event.target.value)} /></label>
          <label className="bonus-confirmation"><input type="checkbox" checked={termsConfirmed} onChange={(event) => setTermsConfirmed(event.target.checked)} /> I reviewed these account-specific terms against the cited source</label>
        </fieldset>

        <fieldset className="method-option"><legend>Obligations reviewed by the owner</legend>
          <p className="muted-small">Each resolved item needs its own dated source and confirmation. System refund and bonus blockers cannot be cleared by this manual checklist.</p>
          {obligations.map((item, index) => <div className="closure-obligation-editor" key={item.id}>
            <div className="order-card-heading"><strong>Obligation {index + 1}</strong><button className="button" type="button" onClick={() => setObligations((current) => current.filter((_, row) => row !== index))}>Remove</button></div>
            <label>Type<select value={item.kind} onChange={(event) => updateObligation(index, { kind: event.target.value })}>{["bonus", "reward_balance", "benefit", "refund", "dispute", "payment", "reservation", "claim", "recurring_charge", "authorized_user"].map((kind) => <option key={kind} value={kind}>{kind.replaceAll("_", " ")}</option>)}</select></label>
            <label>State<select value={item.status} onChange={(event) => updateObligation(index, { status: event.target.value, evidenceStatus: event.target.value === "resolved" ? "confirmed" : item.evidenceStatus })}><option value="unknown">Unknown</option><option value="open">Open</option><option value="resolved">Resolved</option></select></label>
            <label>Evidence state<select value={item.evidenceStatus} onChange={(event) => updateObligation(index, { evidenceStatus: event.target.value })}><option value="unknown">Unknown</option><option value="estimated">Estimated</option><option value="stale">Stale</option><option value="confirmed">Confirmed</option></select></label>
            <label>Short summary<textarea value={item.summary} onChange={(event) => updateObligation(index, { summary: event.target.value })} maxLength={500} required placeholder="Describe the reward, payment, dispute, or other account obligation." /></label>
            <label>Due date, if sourced<input type="date" value={item.dueOn ?? ""} onChange={(event) => updateObligation(index, { dueOn: event.target.value || null })} /></label>
            <label>Evidence label<input value={item.sourceLabel ?? ""} onChange={(event) => updateObligation(index, { sourceLabel: event.target.value || null })} maxLength={160} /></label>
            <label>Evidence URL or private artifact reference<input value={item.sourceEvidenceRef ?? ""} onChange={(event) => updateObligation(index, { sourceEvidenceRef: event.target.value || null })} maxLength={500} autoComplete="off" /></label>
            <label>Evidence as of<input type="date" value={item.asOf ?? ""} onChange={(event) => updateObligation(index, { asOf: event.target.value || null })} /></label>
            <label className="bonus-confirmation"><input type="checkbox" checked={item.ownerConfirmed} onChange={(event) => updateObligation(index, { ownerConfirmed: event.target.checked })} /> I checked this obligation and its evidence</label>
          </div>)}
          <button className="button" type="button" onClick={() => setObligations((current) => [...current, emptyObligation()])}>Add an obligation</button>
        </fieldset>

        <label className="bonus-confirmation closure-owner-confirmation"><input type="checkbox" checked={ownerConfirmedReview} onChange={(event) => setOwnerConfirmedReview(event.target.checked)} /> {CLOSURE_OWNER_CONFIRMATION}</label>
        <button className="button button-primary" type="submit" disabled={saving || loading || !activeReview}>{saving ? "Saving private review…" : activeReview?.savedRecordRef ? "Update closure review" : "Save closure review"}</button>
      </form>}
      {message && <p className="form-message" role="status" aria-live="polite">{message}</p>}
      <div className="status-line"><span className="status-mark" aria-hidden="true" /><span>Source coverage: <strong>unknown</strong>. Family OS does not contact the issuer, request closure, change account lifecycle, or assume rewards or refunds are forfeited.</span></div>
    </section>

    <section className="card section-card">
      <div className="section-heading"><div><h2>Current readiness</h2><p>Every unknown, stale, open, or unproven item blocks owner review readiness.</p></div><button className="button" type="button" onClick={() => void refresh()}>Refresh</button></div>
      {loading ? <p role="status">Loading private closure reviews…</p> : !activeReview ? <p className="empty-copy">Select an owner-private card account to review.</p> : <>
        <div className="order-card closure-card-readiness">
          <div className="order-card-heading"><h3>{cardLabel(activeReview.card)}</h3><span className="state-chip">{activeReview.readiness.status === "ready" ? "Owner review ready" : "Needs review"}</span></div>
          <p>Account lifecycle: <span className="state-chip" data-testid="closure-account-lifecycle">{activeReview.card.data.lifecycle ?? "unknown"}</span> · Terms: {activeReview.review.accountTerms?.status ?? "unknown"} · Source coverage: unknown</p>
          {activeReview.review.accountTerms?.sourceLabel ? <p className="muted-small">Terms source: {activeReview.review.accountTerms.sourceLabel} · as of {activeReview.review.accountTerms.asOf ?? "unknown"}</p> : null}
        </div>
        {visibleSystemObligations.length ? <div className="order-list closure-linked-obligations"><h3>Linked account activity</h3>{visibleSystemObligations.map((item) => item.refundDetails ? <article className="closure-obligation-row" key={item.id} data-testid="closure-refund-obligation">
          <div className="closure-obligation-primary"><div className="order-card-heading"><h4>{refundTitle(item.refundDetails)}</h4><span className="state-chip">{item.status === "resolved" ? "Resolved" : "Needs review"}</span></div>
            <p className="closure-obligation-amounts"><span>Recovered <strong>{moneyFromMinor(item.refundDetails.principalMinor, item.refundDetails.currency)}</strong></span><span>Unresolved <strong>{moneyFromMinor(item.refundDetails.unresolvedMinor, item.refundDetails.currency)}</strong></span></p>
          </div>
          <div className="closure-obligation-context"><span>{refundTreatmentLabel(item.refundDetails.issuerTreatment)}</span><span>{item.refundDetails.reconciliationState === "reconciled" ? "Reconciliation complete" : item.refundDetails.reconciliationState === "partial" ? "Reconciliation in progress" : "Reconciliation status unknown"}</span><span>{item.refundDetails.relationship === "closed" ? "Account remains closed" : "No account lifecycle change"}</span></div>
          {item.refundDetails.relationship === "closed" && item.status !== "resolved" && <IssuerRefundFollowup
            refundRef={item.id.slice("refund:".length)}
            followups={item.issuerFollowups ?? []}
            total={item.issuerFollowupTotal ?? 0}
            hasOlder={item.issuerFollowupHasOlder ?? false}
            onSaved={refresh}
          />}
        </article> : <article className="order-card" key={item.id}><div className="order-card-heading"><h4>{item.kind.replaceAll("_", " ")}</h4><span className="state-chip">{item.status} · {item.evidenceStatus}</span></div><p>{item.summary}</p><p className="muted-small">Bonus progress may change after refunds; payout or expiry evidence is not connected.</p></article>)}</div> : <p className="empty-copy">No linked bonus or account-specific refund records are available; unmatched refunds below still block readiness, and source coverage remains unknown.</p>}
        <div className="order-list closure-readiness-list" data-testid="closure-readiness-blocker-list"><h3>Other readiness blockers</h3>{visibleReadinessBlockers.length ? visibleReadinessBlockers.map((item) => <article className="closure-readiness-row" key={item.id}><div><h4>{kindLabel(item.kind)}</h4><p>{item.summary}</p></div><span className="state-chip">{blockerLabel(item)}</span></article>) : unmatchedIds.size ? <p className="empty-copy">Unmatched refund items shown below continue to block account readiness.</p> : <p className="empty-copy">No other known owner-entered blockers. Issuer records remain unverified.</p>}</div>
      </>}
    </section>

    <section className="card section-card closure-unmatched-refunds">
      <h2>Unmatched refund obligations</h2>
      <p>Unmatched refund links stay visible and block each account review until their original purchase and account relationship are established.</p>
      {workspace?.unmatchedRefunds.length ? <div className="order-list">{workspace.unmatchedRefunds.map((item) => <article className="order-card" key={item.id}><div className="order-card-heading"><h3>Unmatched refund</h3><span className="state-chip">{item.status} · {item.evidenceStatus}</span></div><p>{item.summary}</p><p className="muted-small">Private record reference: {item.id}</p></article>)}</div> : <p className="empty-copy">No unmatched refund links are recorded. Source coverage remains unknown.</p>}
      <div className="status-line"><span className="status-mark" aria-hidden="true" /><span>Owner private · source coverage unknown · issuer source not connected · external action none.</span></div>
    </section>
  </div>;
}
