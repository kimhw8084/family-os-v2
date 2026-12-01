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

function evidenceLine(sourceLabel?: string | null, provenance?: EvidenceProvenance | null) {
  const source = provenance?.evidenceRef;
  return <div className="muted-small">Source: {sourceLabel ?? "unknown"} · as of {provenance?.asOf ?? "unknown"}{source ? <> · <a href={source} target="_blank" rel="noreferrer">Open cited source</a></> : " · citation unknown"}</div>;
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

export function WalletRenewals() {
  const [cards, setCards] = useState<PrivateRecord[]>([]);
  const [reviews, setReviews] = useState<Array<PrivateRecord & { data: ReviewData }>>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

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
    <section className="card section-card">
      <h2>Review an account renewal</h2>
      <p>Enter only an exact fee, date, realized household value, and manually reviewed account obligations. Dates and terms stay unknown without an owner-confirmed source. The arithmetic does not decide whether to retain, downgrade, or close.</p>
      {loading ? <p role="status">Loading private card accounts…</p> : loadError ? <div className="empty-box wallet-prerequisite" role="alert"><h3 className="empty-title">Card accounts could not be loaded</h3><p className="empty-copy">Your renewal form is paused until its private account choices are available.</p><button className="button" type="button" onClick={() => void refresh()}>Try again</button></div> : cards.length === 0 ? <div className="empty-box wallet-prerequisite"><h3 className="empty-title">Add a card account first</h3><p className="empty-copy">Renewal reviews need a private card account to attach fees, dates, and evidence.</p><a className="button button-primary" href="/wallet">Open cards</a></div> : <form className="wallet-form" onSubmit={createReview}>
        <label>Card account<select name="accountRef" required defaultValue=""><option value="" disabled>Choose a private account</option>{cards.map((card) => <option key={card.recordRef} value={card.recordRef}>{cardName(card)}</option>)}</select></label>
        <label>Review as of<input name="reviewAsOf" type="date" required /></label>
        <label>Currency code for both amounts<input name="currency" defaultValue="USD" maxLength={3} pattern="[A-Z]{3}" required /></label>
        <fieldset className="method-option"><legend>Annual fee</legend>
          <label>Fee status<select name="feeStatus"><option value="unknown">Unknown</option><option value="confirmed">Owner-confirmed source</option><option value="estimated">Estimate</option><option value="stale">Stale source</option></select></label>
          <label>Exact fee<input name="annualFee" inputMode="decimal" placeholder="95.00" /></label>
          <label>Source label<input name="feeSourceLabel" autoComplete="off" /></label>
          <label>Source URL<input name="feeSourceEvidenceRef" type="url" autoComplete="off" /></label>
          <label>Source as of<input name="feeAsOf" type="date" /></label>
          <label className="bonus-confirmation"><input name="feeOwnerConfirmed" type="checkbox" /> I reviewed this fee source and entered the exact account fee</label>
        </fieldset>
        <fieldset className="method-option"><legend>Renewal date</legend>
          <label>Date status<select name="dateStatus"><option value="unknown">Unknown</option><option value="confirmed">Owner-confirmed source</option><option value="estimated">Estimate</option><option value="stale">Stale source</option></select></label>
          <label>Exact renewal date<input name="renewalDate" type="date" /></label>
          <label>Source label<input name="dateSourceLabel" autoComplete="off" /></label>
          <label>Source URL<input name="dateSourceEvidenceRef" type="url" autoComplete="off" /></label>
          <label>Source as of<input name="dateAsOf" type="date" /></label>
          <label className="bonus-confirmation"><input name="dateOwnerConfirmed" type="checkbox" /> I reviewed this source for this account</label>
        </fieldset>
        <fieldset className="method-option"><legend>Realized annual household value</legend>
          <label>Value status<select name="valueStatus"><option value="unknown">Unknown</option><option value="confirmed">Owner-confirmed source</option><option value="estimated">Estimate</option><option value="stale">Stale source</option></select></label>
          <label>Actual value realized<input name="realizedValue" inputMode="decimal" placeholder="0.00" /></label>
          <label>Source label<input name="valueSourceLabel" autoComplete="off" /></label>
          <label>Source URL<input name="valueSourceEvidenceRef" type="url" autoComplete="off" /></label>
          <label>Source as of<input name="valueAsOf" type="date" /></label>
          <label>Value period begins<input name="valuePeriodStart" type="date" /></label>
          <label>Value period ends<input name="valuePeriodEnd" type="date" /></label>
          <label className="bonus-confirmation"><input name="valueOwnerConfirmed" type="checkbox" /> I reviewed this source and entered actual value already realized</label>
          <label className="bonus-confirmation"><input name="valueOwnerConfirmedAnnualPeriod" type="checkbox" /> I confirm these dates cover one full account-year</label>
        </fieldset>
        <fieldset className="method-option"><legend>Account obligations (manual review)</legend>
          <label>Review state<select name="obligationStatus"><option value="not_reviewed">Not reviewed</option><option value="reviewed_clear">Reviewed · no known open obligation</option><option value="reviewed_open">Reviewed · an obligation remains</option></select></label>
          <label>Short summary<textarea name="obligationSummary" maxLength={500} placeholder="Do not enter account numbers or credentials." /></label>
          <label>Source label<input name="obligationSourceLabel" autoComplete="off" /></label>
          <label>Source URL<input name="obligationSourceEvidenceRef" type="url" autoComplete="off" /></label>
          <label>Source as of<input name="obligationAsOf" type="date" /></label>
          <label className="bonus-confirmation"><input name="obligationOwnerConfirmed" type="checkbox" /> I manually reviewed the account obligations and this source</label>
        </fieldset>
        <button className="button button-primary" type="submit" disabled={saving || cards.length === 0}>{saving ? "Saving review privately…" : "Save renewal review"}</button>
      </form>}
      {message && <p className="form-message" role="status" aria-live="polite">{message}</p>}
      <div className="status-line"><span className="status-mark" aria-hidden="true" /><span>Source coverage: <strong>owner-entered only</strong>. No issuer data feed or account access is connected, and no financial or merchant action is submitted.</span></div>
    </section>

    <section className="card section-card">
      <div className="section-heading"><div><h2>Saved renewal reviews</h2><p>Actual value minus annual fee uses exact minor-unit arithmetic in a matching currency.</p></div><button className="button" type="button" onClick={() => void refresh()}>Refresh</button></div>
      {loading ? <p role="status">Loading private renewal reviews…</p> : reviews.length === 0 ? <p className="empty-copy">No renewal reviews saved.</p> : <div className="order-list">{reviews.map((review) => {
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
      })}</div>}
    </section>
  </div>;
}
