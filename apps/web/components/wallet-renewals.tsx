"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

type PrivateRecord = { recordRef: string; status: string; data: Record<string, unknown> };
type ReviewData = Record<string, unknown> & {
  accountRef?: string;
  annualFee?: { status?: string; value?: { minor?: number; currency?: string } | null; sourceLabel?: string | null; provenance?: EvidenceProvenance | null };
  renewalDate?: { status?: string; value?: string | null; sourceLabel?: string | null; provenance?: EvidenceProvenance | null };
  realizedValue?: { status?: string; value?: { minor?: number; currency?: string } | null; sourceLabel?: string | null; periodStart?: string | null; periodEnd?: string | null; ownerConfirmedAnnualPeriod?: boolean; provenance?: EvidenceProvenance | null };
  obligations?: { status?: string; summary?: string | null; sourceLabel?: string | null; provenance?: EvidenceProvenance | null };
  annualNetValue?: { status?: string; value?: { minor?: number; currency?: string } | null; reason?: string };
  reviewState?: string;
  ownerReviewRequired?: boolean;
  automatedAction?: string;
};
type EvidenceProvenance = { evidenceRef?: string; asOf?: string };
type IssuerFeeCandidate = {
  observationRef: string;
  name: string | null;
  merchantName: string | null;
  accountName: string | null;
  accountMask: string | null;
  amountMinor: number | null;
  currency: string | null;
  minorUnitExponent: number | null;
  transactionDate: string | null;
  observedAt: string;
  pending: boolean | null;
  state: string;
  sourceLabel: string;
  reviewSignal?: { kind: "possible_annual_fee"; status: "unverified"; reviewRequired: true; canonicalLedgerEffect: false } | null;
};
type FeeDraft = IssuerFeeCandidate;

function evidenceLine(sourceLabel?: string | null, provenance?: EvidenceProvenance | null) {
  const source = provenance?.evidenceRef;
  const privateObservation = source ? /^familyos:\/\/issuer-observation\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.exec(source) : null;
  return <div className="muted-small">Source: {sourceLabel ?? "unknown"} · as of {provenance?.asOf ?? "unknown"}{privateObservation
    ? <> · <a href={`/wallet/transactions?observation=${encodeURIComponent(privateObservation[1])}#issuer-observations-title`}>Open private issuer observation</a></>
    : source ? <> · <a href={source} target="_blank" rel="noreferrer">Open cited source</a></> : " · citation unknown"}</div>;
}

function majorToMinor(value: string): number | null {
  if (!value.trim()) return null;
  const match = /^(0|[1-9]\d{0,9})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const amount = BigInt(match[1]) * 100n + BigInt((match[2] ?? "").padEnd(2, "0") || "0");
  return amount <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(amount) : null;
}

function moneyLabel(value?: { minor?: number; currency?: string } | null) {
  if (!value || !Number.isSafeInteger(value.minor) || typeof value.currency !== "string") return "Unknown";
  const amount = BigInt(value.minor!);
  const absolute = amount < 0n ? -amount : amount;
  return `${value.currency} ${amount < 0n ? "-" : ""}${(absolute / 100n).toString()}.${(absolute % 100n).toString().padStart(2, "0")}`;
}

function cardName(card: PrivateRecord) {
  const product = card.data.productId ?? "Card product unknown";
  const issuer = card.data.issuerId ?? "Issuer unknown";
  return `${issuer} · ${product}`;
}

function formatCandidateAmount(candidate: IssuerFeeCandidate) {
  if (!Number.isSafeInteger(candidate.amountMinor) || candidate.minorUnitExponent !== 2 || candidate.amountMinor! <= 0) return null;
  const value = BigInt(candidate.amountMinor!);
  return `${value / 100n}.${(value % 100n).toString().padStart(2, "0")}`;
}

export function WalletRenewals() {
  const [cards, setCards] = useState<PrivateRecord[]>([]);
  const [reviews, setReviews] = useState<Array<PrivateRecord & { data: ReviewData }>>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [feeCandidate, setFeeCandidate] = useState<IssuerFeeCandidate | null>(null);
  const [feeCandidateLoading, setFeeCandidateLoading] = useState(false);
  const [feeCandidateError, setFeeCandidateError] = useState("");
  const [feeDraft, setFeeDraft] = useState<FeeDraft | null>(null);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/v1/wallet/renewals", { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error("Could not load private renewal records.");
      setCards(body.cards ?? []);
      setReviews(body.reviews ?? []);
      setLoadError("");
    } catch (error) { setLoadError(error instanceof Error ? error.message : "Could not load private renewal records."); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    if (!feeDraft || loading) return;
    window.requestAnimationFrame(() => {
      const section = document.getElementById("annual-fee-review-fields") as HTMLDetailsElement | null;
      if (!section) return;
      section.open = true;
      section.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }, [feeDraft, loading]);

  useEffect(() => {
    const observationRef = new URLSearchParams(window.location.search).get("issuerObservation");
    if (!observationRef) return;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(observationRef)) {
      setFeeCandidateError("This private issuer observation reference is invalid.");
      return;
    }
    let cancelled = false;
    setFeeCandidateLoading(true);
    setFeeCandidateError("");
    void (async () => {
      try {
        const response = await fetch(`/api/v1/wallet/issuer-transactions?observationRef=${encodeURIComponent(observationRef)}`, { credentials: "same-origin", cache: "no-store" });
        const body = await response.json().catch(() => null);
        if (!response.ok || !body || typeof body !== "object") throw new Error("unavailable");
        const candidate = Array.isArray(body.items) ? body.items.find((item: IssuerFeeCandidate) => item.observationRef === observationRef) as IssuerFeeCandidate | undefined : undefined;
        if (!candidate || candidate.reviewSignal?.kind !== "possible_annual_fee") throw new Error("not_found");
        if (!cancelled) setFeeCandidate(candidate);
      } catch (error) {
        if (!cancelled) setFeeCandidateError(error instanceof Error && error.message === "not_found"
          ? "This issuer observation is unavailable, changed, or no longer matches a posted annual-fee candidate. Nothing was added."
          : "The private issuer observation could not be loaded. No fee or account facts were added.");
      } finally { if (!cancelled) setFeeCandidateLoading(false); }
    })();
    return () => { cancelled = true; };
  }, []);

  async function createReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const currency = String(values.get("currency") ?? "USD").trim().toUpperCase();
    const feeAmount = majorToMinor(String(values.get("annualFee") ?? ""));
    const realizedAmount = majorToMinor(String(values.get("realizedValue") ?? ""));
    if (!/^[A-Z]{3}$/.test(currency) || (String(values.get("annualFee") ?? "").trim() && feeAmount === null) || (String(values.get("realizedValue") ?? "").trim() && realizedAmount === null)) {
      setMessage("Enter valid nonnegative amounts with no more than two decimal places and a three-letter currency code.");
      return;
    }
    const evidence = (prefix: string) => ({
      sourceLabel: String(values.get(`${prefix}SourceLabel`) ?? "").trim() || null,
      sourceEvidenceRef: String(values.get(`${prefix}SourceEvidenceRef`) ?? "").trim() || null,
      asOf: String(values.get(`${prefix}AsOf`) ?? "") || null,
      ownerConfirmed: values.get(`${prefix}OwnerConfirmed`) === "on",
    });
    const feeEvidence = evidence("fee");
    const dateEvidence = evidence("date");
    const valueEvidence = evidence("value");
    const obligationEvidence = evidence("obligation");
    const data = {
      recordRef: crypto.randomUUID(),
      clientActionId: crypto.randomUUID(),
      accountRef: String(values.get("accountRef") ?? ""),
      asOf: String(values.get("reviewAsOf") ?? "") || null,
      annualFee: {
        status: String(values.get("feeStatus") ?? "unknown"),
        minor: feeAmount,
        currency: feeAmount === null ? null : currency,
        ...feeEvidence,
      },
      renewalDate: {
        status: String(values.get("dateStatus") ?? "unknown"),
        value: String(values.get("renewalDate") ?? "") || null,
        ...dateEvidence,
      },
      realizedValue: {
        status: String(values.get("valueStatus") ?? "unknown"),
        minor: realizedAmount,
        currency: realizedAmount === null ? null : currency,
        periodStart: String(values.get("valuePeriodStart") ?? "") || null,
        periodEnd: String(values.get("valuePeriodEnd") ?? "") || null,
        ownerConfirmedAnnualPeriod: values.get("valueOwnerConfirmedAnnualPeriod") === "on",
        ...valueEvidence,
      },
      obligations: {
        status: String(values.get("obligationStatus") ?? "not_reviewed"),
        summary: String(values.get("obligationSummary") ?? "").trim() || null,
        ...obligationEvidence,
      },
    };
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/v1/wallet/renewals", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(data),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error === "not_found" ? "Choose one of your own active card accounts." : "The private renewal review could not be saved. Check the amounts, dates, sources, and card.");
      form.reset();
      setMessage("Renewal review saved privately. This is a sourced value comparison for your review; no retain, downgrade, closure, or issuer action is recommended or performed.");
      await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "The private renewal review could not be saved."); }
    finally { setSaving(false); }
  }

  const cardByRef = new Map(cards.map((card) => [card.recordRef, card]));
  return <div className="grid inbox-layout">
    <section className="card section-card" id="annual-fee-review-form">
      <h2>{feeCandidate ? "Verify the detected fee" : "Add renewal details"}</h2>
      <p>{feeCandidate ? "Match the posted charge to your card and confirm its exact amount. The imported value stays an estimate until you review it." : "Enter sourced fees, dates, realized value and obligations. Missing evidence stays unknown."}</p>
      {(feeCandidateLoading || feeCandidateError || feeCandidate) && <aside className="issuer-renewal-candidate" aria-live="polite">
        {feeCandidateLoading ? <p role="status">Loading the private issuer observation…</p> : feeCandidateError ? <p role="alert">{feeCandidateError}</p> : feeCandidate ? <>
          <div><strong>Possible annual fee</strong><span>{feeCandidate.merchantName || feeCandidate.name || "Issuer description unavailable"} · {feeCandidate.transactionDate ?? "transaction date unknown"} · {feeCandidate.accountName || "Issuer account"}{feeCandidate.accountMask ? ` · ••${feeCandidate.accountMask}` : ""}</span></div>
          <p>{feeCandidate.pending === false && feeCandidate.state === "active" ? "Posted issuer observation" : "Posting or source status needs review"} · {feeCandidate.sourceLabel} · source amount is unverified and this account is not mapped to a household card.</p>
          <div className="issuer-renewal-candidate-actions">
            <strong>{formatCandidateAmount(feeCandidate) && feeCandidate.currency === "USD" ? `USD ${formatCandidateAmount(feeCandidate)}` : "Amount cannot be safely prefilled"}</strong>
            <button className="text-button" type="button" disabled={!formatCandidateAmount(feeCandidate) || feeCandidate.currency !== "USD" || feeCandidate.pending !== false || feeCandidate.state !== "active"} onClick={() => {
              setFeeDraft(feeCandidate);
              setMessage("Imported amount is an estimate. Select the matching card, verify the exact posted charge, then confirm it before saving.");
            }}>Use amount for review</button>
            {feeDraft && <button className="text-button" type="button" onClick={() => { setFeeDraft(null); setMessage("Imported fee candidate cleared."); }}>Clear imported amount</button>}
          </div>
        </> : null}
      </aside>}
      {loading ? <p role="status">Loading private card accounts…</p> : loadError ? <div className="empty-box wallet-prerequisite" role="alert"><h3 className="empty-title">Card accounts could not be loaded</h3><p className="empty-copy">Your renewal form is paused until its private account choices are available.</p><button className="button" type="button" onClick={() => void refresh()}>Try again</button></div> : cards.length === 0 ? <div className="empty-box wallet-prerequisite"><h3 className="empty-title">Add a card account first</h3><p className="empty-copy">Renewal reviews need a private card account to attach fees, dates, and evidence.</p><a className="button button-primary" href="/wallet">Open cards</a></div> : <form key={feeDraft?.observationRef ?? "manual"} className="wallet-form wallet-renewal-review-form" onSubmit={createReview}>
        <label>Card account<select name="accountRef" required defaultValue=""><option value="" disabled>Choose a private account</option>{cards.map((card) => <option key={card.recordRef} value={card.recordRef}>{cardName(card)}</option>)}</select></label>
        <label>Review as of<input name="reviewAsOf" type="date" required /></label>
        <details className="wallet-manual-entry method-option renewal-evidence-section" id="annual-fee-review-fields">
          <summary>{feeDraft ? "Annual fee candidate · verify" : "Annual fee"}</summary>
        <div className="wallet-form" role="group" aria-label="Amount and source">
        <label>{feeDraft ? "Currency" : "Currency code for both amounts"}<input name="currency" defaultValue={feeDraft?.currency ?? "USD"} maxLength={3} pattern="[A-Z]{3}" required readOnly={Boolean(feeDraft)} /></label>
          <label>Fee status<select name="feeStatus" defaultValue={feeDraft ? "estimated" : "unknown"}><option value="unknown">Unknown</option><option value="confirmed">Owner-confirmed source</option><option value="estimated">Estimate</option><option value="stale">Stale source</option></select></label>
          <label>{feeDraft ? "Observed amount" : "Exact fee"}<input name="annualFee" inputMode="decimal" placeholder="95.00" defaultValue={feeDraft ? formatCandidateAmount(feeDraft) ?? "" : ""} readOnly={Boolean(feeDraft)} /></label>
          {feeDraft ? <>
            <input type="hidden" name="feeSourceLabel" value={`Plaid observation · ${feeDraft.sourceLabel}`} />
            <input type="hidden" name="feeSourceEvidenceRef" value={`familyos://issuer-observation/${feeDraft.observationRef}`} />
            <input type="hidden" name="feeAsOf" value={feeDraft.observedAt.slice(0, 10)} />
            <div className="issuer-renewal-source-ref"><span>Issuer observation · {feeDraft.observedAt.slice(0, 10)}</span><a href={`/wallet/transactions?observation=${encodeURIComponent(feeDraft.observationRef)}#issuer-observations-title`}>Open private source</a></div>
          </> : <>
            <label>Source label<input name="feeSourceLabel" autoComplete="off" /></label>
            <label>Source URL<input name="feeSourceEvidenceRef" type="url" autoComplete="off" /></label>
            <label>Source as of<input name="feeAsOf" type="date" /></label>
          </>}
          <label className="bonus-confirmation"><input name="feeOwnerConfirmed" type="checkbox" /> {feeDraft ? "I matched this posted issuer observation to the selected card and confirmed its exact annual fee" : "I reviewed this fee source and entered the exact account fee"}</label>
          {feeDraft && <p className="muted-small">The imported transaction is only a candidate. It has no effect on the ledger until you save a separately reviewed record; this flow never chooses the card for you.</p>}
        </div>
        </details>
        <details className="wallet-manual-entry method-option renewal-evidence-section">
        <summary>Renewal date</summary>
        <div className="wallet-form" role="group" aria-label="Renewal date and source">
          <label>Date status<select name="dateStatus"><option value="unknown">Unknown</option><option value="confirmed">Owner-confirmed source</option><option value="estimated">Estimate</option><option value="stale">Stale source</option></select></label>
          <label>Exact renewal date<input name="renewalDate" type="date" /></label>
          <label>Source label<input name="dateSourceLabel" autoComplete="off" /></label>
          <label>Source URL<input name="dateSourceEvidenceRef" type="url" autoComplete="off" /></label>
          <label>Source as of<input name="dateAsOf" type="date" /></label>
          <label className="bonus-confirmation"><input name="dateOwnerConfirmed" type="checkbox" /> I reviewed this source for this account</label>
        </div>
        </details>
        <details className="wallet-manual-entry method-option renewal-evidence-section">
        <summary>Realized annual value</summary>
        <div className="wallet-form" role="group" aria-label="Realized annual value period and evidence">
          <label>Value status<select name="valueStatus"><option value="unknown">Unknown</option><option value="confirmed">Owner-confirmed source</option><option value="estimated">Estimate</option><option value="stale">Stale source</option></select></label>
          <label>Actual value realized<input name="realizedValue" inputMode="decimal" placeholder="0.00" /></label>
          <label>Source label<input name="valueSourceLabel" autoComplete="off" /></label>
          <label>Source URL<input name="valueSourceEvidenceRef" type="url" autoComplete="off" /></label>
          <label>Source as of<input name="valueAsOf" type="date" /></label>
          <label>Value period begins<input name="valuePeriodStart" type="date" /></label>
          <label>Value period ends<input name="valuePeriodEnd" type="date" /></label>
          <label className="bonus-confirmation"><input name="valueOwnerConfirmed" type="checkbox" /> I reviewed this source and entered actual value already realized</label>
          <label className="bonus-confirmation"><input name="valueOwnerConfirmedAnnualPeriod" type="checkbox" /> I confirm these dates cover one full account-year</label>
        </div>
        </details>
        <details className="wallet-manual-entry method-option renewal-evidence-section">
        <summary>Account obligations</summary>
        <div className="wallet-form" role="group" aria-label="Manual owner review of account obligations">
          <label>Review state<select name="obligationStatus"><option value="not_reviewed">Not reviewed</option><option value="reviewed_clear">Reviewed · no known open obligation</option><option value="reviewed_open">Reviewed · an obligation remains</option></select></label>
          <label>Short summary<textarea name="obligationSummary" maxLength={500} placeholder="Do not enter account numbers or credentials." /></label>
          <label>Source label<input name="obligationSourceLabel" autoComplete="off" /></label>
          <label>Source URL<input name="obligationSourceEvidenceRef" type="url" autoComplete="off" /></label>
          <label>Source as of<input name="obligationAsOf" type="date" /></label>
          <label className="bonus-confirmation"><input name="obligationOwnerConfirmed" type="checkbox" /> I manually reviewed the account obligations and this source</label>
        </div>
        </details>
        <button className="button button-primary" type="submit" disabled={saving || cards.length === 0}>{saving ? "Saving review privately…" : "Save renewal review"}</button>
      </form>}
      {message && <p className="form-message" role="status" aria-live="polite">{message}</p>}
      <div className="status-line"><span className="status-mark" aria-hidden="true" /><span>Source coverage: <strong>owner-entered only</strong> · issuer feed not connected · no account action is sent.</span></div>
    </section>

    {reviews.length > 0 && <section className="card section-card">
      <div className="section-heading"><div><h2>Saved renewal reviews</h2><p>Actual value minus annual fee uses exact minor-unit arithmetic in a matching currency.</p></div><button className="button" type="button" onClick={() => void refresh()}>Refresh</button></div>
      <div className="order-list">{reviews.map((review) => {
        const data = review.data;
        return <article className="order-card" key={review.recordRef}>
          <div className="order-card-heading"><h3>{cardByRef.has(String(data.accountRef)) ? cardName(cardByRef.get(String(data.accountRef))!) : "Private card account"}</h3><span className="state-chip">{String(data.reviewState ?? "incomplete").replaceAll("_", " ")}</span></div>
          <div className="bonus-progress-grid">
            <div><span>Exact renewal date</span><strong>{data.renewalDate?.value ?? "Unknown"}</strong><span>{data.renewalDate?.status ?? "unknown"}</span>{evidenceLine(data.renewalDate?.sourceLabel, data.renewalDate?.provenance)}</div>
            <div><span>Annual fee</span><strong>{moneyLabel(data.annualFee?.value)}</strong><span>{data.annualFee?.status ?? "unknown"}</span>{evidenceLine(data.annualFee?.sourceLabel, data.annualFee?.provenance)}</div>
            <div><span>Realized value</span><strong>{moneyLabel(data.realizedValue?.value)}</strong><span>{data.realizedValue?.status ?? "unknown"}</span><span>Period: {data.realizedValue?.periodStart ?? "unknown"} to {data.realizedValue?.periodEnd ?? "unknown"} · {data.realizedValue?.ownerConfirmedAnnualPeriod ? "owner-confirmed account year" : "annual period unconfirmed"}</span>{evidenceLine(data.realizedValue?.sourceLabel, data.realizedValue?.provenance)}</div>
            <div><span>Annual net value</span><strong>{moneyLabel(data.annualNetValue?.value)}</strong><span>{data.annualNetValue?.status ?? "unknown"}</span></div>
          </div>
          <p className="panel-copy">Obligations: {data.obligations?.status?.replaceAll("_", " ") ?? "not reviewed"}. {data.obligations?.summary ?? "No owner-reviewed summary."}</p>
          {evidenceLine(data.obligations?.sourceLabel, data.obligations?.provenance)}
          <p className="muted-small">{data.annualNetValue?.reason ?? "A complete sourced value comparison is unavailable."} · saved privately · owner review required · automated action: none</p>
        </article>;
      })}</div>
    </section>}
  </div>;
}
