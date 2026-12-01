"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";

type LedgerData = {
  id: string;
  kind: string;
  amountMinor: number;
  currency: string;
  status: "posted" | "pending" | "estimated";
  reversalOf: string | null;
  date: string | null;
  memberId: string;
  accountId: string | null;
  sourceLabel: string | null;
  sourceEvidenceRef: string | null;
  evidenceState: string;
  ownerConfirmed: boolean;
};
type WalletRecord = { recordRef: string; recordType: string; status: string; version: number; data: Record<string, unknown> };
type Entry = WalletRecord & { data: LedgerData };
type Summary = {
  realizedNetGainMinor: number; cashFlowMinor: number; refundPrincipalMinor: number;
  noncashCreditMinor: number; unredeemedEstimateMinor: number; avoidedLossEstimateMinor: number; currency: string;
};
type Member = { userId: string; name: string; role: string };
type CurrencySummary = { currency: string; summary: Summary; members: Array<{ memberId: string; summary: Summary }> };
type Workspace = {
  entries: Entry[]; nextCursor: string | null; summaries: CurrencySummary[]; members: Member[];
  viewerUserId: string; sourceCoverage: string; liveSource: string;
};
type PendingAction = { fingerprint: string; clientActionId: string };

const KIND_LABELS: Record<string, string> = {
  purchase_principal: "Purchase/payment principal",
  refund_principal: "Refunded principal",
  cash_bonus: "Cash bonus",
  actual_statement_credit: "Posted statement credit",
  realized_redemption: "Realized reward redemption",
  realized_saving: "Realized saving",
  claim_recovery: "Claim recovery",
  annual_fee: "Annual fee",
  interest: "Interest",
  late_fee: "Late fee",
  incremental_cost: "Other incremental cost",
  noncash_credit: "Noncash credit",
  unredeemed_reward_estimate: "Unredeemed reward estimate",
  avoided_loss_estimate: "Avoided loss estimate",
  cashback_inventory: "Cashback inventory",
  transfer_inventory: "Transfer inventory",
};

function formatMinor(minor: number, currency: string) {
  if (!Number.isSafeInteger(minor)) return "Unknown";
  const value = BigInt(minor);
  const abs = value < 0n ? -value : value;
  return (value < 0n ? "−" : "") + currency + " " + (abs / 100n).toString() + "." + (abs % 100n).toString().padStart(2, "0");
}

function memberName(members: Member[], memberId: string) {
  return members.find((member) => member.userId === memberId)?.name ?? "Member unavailable";
}

async function loadAll<T>(url: string, field: string): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({ limit: "200" });
    if (cursor) query.set("cursor", cursor);
    const response = await fetch(url + (url.includes("?") ? "&" : "?") + query.toString(), {
      credentials: "same-origin", cache: "no-store",
    });
    const body = await response.json();
    if (!response.ok) throw new Error("Could not load the complete private wallet list.");
    if (Array.isArray(body[field])) items.push(...body[field] as T[]);
    cursor = typeof body.nextCursor === "string" ? body.nextCursor : null;
  } while (cursor);
  return items;
}

export function WalletLedger() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [cards, setCards] = useState<WalletRecord[]>([]);
  const [memberId, setMemberId] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const pending = useRef<PendingAction | null>(null);
  const memberOptions = workspace?.members ?? [];

  async function refresh() {
    setLoading(true);
    setLoadError("");
    setMessage("");
    try {
      const [ledgerResponse, cardRecords] = await Promise.all([
        fetch("/api/v1/wallet/ledger?limit=100", { credentials: "same-origin", cache: "no-store" }),
        loadAll<WalletRecord>("/api/v1/wallet/records?recordType=card_account", "records"),
      ]);
      const body = await ledgerResponse.json();
      if (!ledgerResponse.ok) throw new Error("Could not load private wallet activity.");
      setWorkspace(body);
      setEntries(body.entries ?? []);
      setCursor(body.nextCursor ?? null);
      setCards(cardRecords);
      setMemberId(body.viewerUserId ?? "");
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Could not load private wallet activity.");
    } finally { setLoading(false); }
  }

  useEffect(() => { void refresh(); }, []);

  async function loadMore() {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    setMessage("");
    try {
      const query = new URLSearchParams({ limit: "100", cursor });
      const response = await fetch("/api/v1/wallet/ledger?" + query.toString(), { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error("Could not load the next private ledger page.");
      setEntries((current) => [...current, ...(body.entries ?? [])]);
      setCursor(body.nextCursor ?? null);
      setWorkspace((current) => current ? { ...current, summaries: body.summaries, members: body.members } : body);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not load the next ledger page."); }
    finally { setLoadingMore(false); }
  }

  async function createEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const data = {
      accountRef: String(values.get("accountRef") ?? "") || null,
      memberId: String(values.get("memberId") ?? ""),
      kind: String(values.get("kind") ?? ""),
      amount: String(values.get("amount") ?? "").trim(),
      currency: "USD",
      posting: String(values.get("posting") ?? "pending"),
      date: String(values.get("date") ?? "") || null,
      reversalOf: String(values.get("reversalOf") ?? "") || null,
      sourceEvidenceRef: String(values.get("sourceEvidenceRef") ?? "").trim() || null,
      sourceLabel: String(values.get("sourceLabel") ?? "").trim() || null,
      sourceAsOf: String(values.get("sourceAsOf") ?? "") || null,
      evidenceState: values.get("ownerConfirmed") === "on" ? "confirmed" : String(values.get("evidenceState") ?? "unknown"),
      ownerConfirmed: values.get("ownerConfirmed") === "on",
    };
    const sourceReference = String(values.get("sourceReference") ?? "").trim();
    const fingerprint = JSON.stringify({ sourceReference, data });
    if (!pending.current || pending.current.fingerprint !== fingerprint) {
      pending.current = { fingerprint, clientActionId: crypto.randomUUID() };
    }
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/v1/wallet/ledger", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ clientActionId: pending.current.clientActionId, sourceReference, data }),
      });
      const body = await response.json();
      if (!response.ok) {
        const copy: Record<string, string> = {
          source_evidence_unavailable: "Only your private clean-scanned attachment can support this ledger event.",
          posted_requires_owner_evidence: "A posted ledger amount needs your confirmation and a private clean-scanned attachment.",
          confirmation_evidence_required: "Owner confirmation requires a dated event and a private clean-scanned attachment.",
          ledger_record_conflict: "That private source reference already has a ledger entry. Use a new event reference for a separate transaction.",
          not_found: "Choose an active household member and one of your own private card accounts.",
          reversal_original_invalid: "A reversal must name an exact posted ledger entry of the same type.",
          reversal_amount_exceeds_remaining: "The reversal exceeds the amount not yet reversed.",
        };
        throw new Error(copy[body.error] ?? "The ledger event could not be saved. Check its amount, reference, date and evidence.");
      }
      form.reset();
      pending.current = null;
      await refresh();
      setMessage("Ledger entry saved privately. Realized gains, returned principal and estimates remain separate.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "The ledger event could not be saved."); }
    finally { setSaving(false); }
  }

  const postedToReverse = entries.filter((entry) => entry.status === "active" && entry.data.status === "posted" && !entry.data.reversalOf);
  const orderedEntries = [...entries].sort((left, right) => (right.data.date ?? "").localeCompare(left.data.date ?? "") || right.recordRef.localeCompare(left.recordRef));

  const manualEntry = (
    <section className="wallet-manual-tools span-12" aria-labelledby="wallet-manual-title">
      <div className="section-heading"><div><h2 id="wallet-manual-title">Owner-assisted fallback</h2><p>Use an authorized statement when a matching wallet event has not arrived from a supported source.</p></div></div>
      <details className="wallet-manual-entry">
        <summary>Record a statement-based wallet event</summary>
        <div className="wallet-manual-entry-body">
          <p>Owner-entered and separate from bank or issuer sync. Cite a source transaction and confirm only what its clean-scanned evidence supports. Nothing is paid, redeemed, or transferred.</p>
          <form className="wallet-form" onSubmit={createEntry}>
            <label>Activity type<select name="kind" defaultValue="purchase_principal" required>
              {Object.entries(KIND_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
            <label>Positive amount in USD<input name="amount" inputMode="decimal" placeholder="100.00" autoComplete="off" required /></label>
            <div className="muted-small">The ledger applies the sign by type: purchase and fee costs are negative; refund principal is positive but never profit; estimates remain separate.</div>
            <label>Household member<select name="memberId" required value={memberId} onChange={(event) => setMemberId(event.target.value)}>
              <option value="" disabled>Select a member</option>{memberOptions.map((member) => <option key={member.userId} value={member.userId}>{member.name}</option>)}
            </select></label>
            <label>Card account (optional)<select name="accountRef" defaultValue=""><option value="">No card linked</option>{cards.map((card) => {
              const issuer = typeof card.data.issuerId === "string" ? card.data.issuerId : "Issuer unknown";
              const product = typeof card.data.productId === "string" ? card.data.productId : "Card unknown";
              return <option key={card.recordRef} value={card.recordRef}>{issuer} · {product}</option>;
            })}</select></label>
            <label>Event date (leave blank if unknown)<input name="date" type="date" /></label>
            <label>Reverses a posted ledger event (optional)<select name="reversalOf" defaultValue=""><option value="">No reversal link</option>{postedToReverse.map((entry) => <option key={entry.recordRef} value={entry.recordRef}>{KIND_LABELS[entry.data.kind] ?? entry.data.kind} · {formatMinor(entry.data.amountMinor, entry.data.currency)} · {entry.recordRef.slice(0, 8)}</option>)}</select></label>
            <label>Private source transaction reference<input name="sourceReference" maxLength={120} autoComplete="off" required /><span className="muted-small">This reference is hashed before persistence. Do not enter a password, one-time code, full account number or card number.</span></label>
            <label>Private evidence reference<input name="sourceEvidenceRef" placeholder="Private attachment ID" autoComplete="off" /></label>
            <label>Source label (optional)<input name="sourceLabel" maxLength={120} autoComplete="off" /></label>
            <label>Evidence as of (optional)<input name="sourceAsOf" type="date" /></label>
            <label>Unconfirmed state<select name="evidenceState" defaultValue="unknown"><option value="unknown">Unknown</option><option value="estimated">Estimated</option><option value="stale">Stale</option><option value="disputed">Disputed</option></select></label>
            <label>Posting state<select name="posting" defaultValue="pending"><option value="pending">Pending</option><option value="posted">Posted</option><option value="estimated">Estimated</option></select></label>
            <label className="checkbox-row"><input name="ownerConfirmed" type="checkbox" />I checked this exact event and date against my private attachment.</label>
            <button className="button button-primary" type="submit" disabled={saving || loading}>{saving ? "Saving encrypted entry…" : "Save wallet activity"}</button>
          </form>
        </div>
      </details>
    </section>
  );

  return <div className="grid inbox-layout wallet-ledger">
    <section className="card section-card">
      <div className="section-heading"><div><h2>Economic summary</h2><p>Only posted, owner-confirmed records affect realized net and cash-flow totals.</p></div><button className="button" type="button" onClick={() => void refresh()} disabled={loading}>Refresh</button></div>
      {loadError && workspace && <p className="wallet-load-error" role="alert">Refresh failed. Showing the last loaded totals and history, which may be stale. {loadError}</p>}
      {loading ? <p role="status">Loading private ledger…</p> : loadError && !workspace ? <div className="empty-box wallet-load-empty" role="alert"><h3 className="empty-title">Wallet records unavailable</h3><p className="empty-copy">{loadError}</p><button className="button" type="button" onClick={() => void refresh()} disabled={loading}>{loading ? "Retrying…" : "Retry wallet records"}</button></div> : (workspace?.summaries.length ?? 0) === 0 ? <div className="empty-box"><h3 className="empty-title">No wallet ledger events</h3><p className="empty-copy">No household totals are assumed. Bank and issuer feeds are not connected.</p><Link className="button" href="/integrations">Review source coverage</Link></div> : <div className="wallet-card-list">{workspace!.summaries.map(({ currency, summary, members }) => <article className="wallet-card-row" key={currency}>
        <div className="wallet-card-title"><strong>{currency} ledger</strong><span>Owner-visible private entries · source coverage incomplete</span></div>
        <dl>
          <div><dt>Realized net gain after fees</dt><dd>{formatMinor(summary.realizedNetGainMinor, currency)}</dd></div>
          <div><dt>Cash flow including purchase principal</dt><dd>{formatMinor(summary.cashFlowMinor, currency)}</dd></div>
          <div><dt>Refunded purchase principal</dt><dd>{formatMinor(summary.refundPrincipalMinor, currency)} · not profit</dd></div>
          <div><dt>Avoided-loss estimates</dt><dd>{formatMinor(summary.avoidedLossEstimateMinor, currency)} · not realized cash</dd></div>
          <div><dt>Unredeemed reward/cashback estimates</dt><dd>{formatMinor(summary.unredeemedEstimateMinor, currency)} · inventory only</dd></div>
          <div><dt>Noncash credits</dt><dd>{formatMinor(summary.noncashCreditMinor, currency)} · separate from cash</dd></div>
        </dl>
        <h3>Member breakdown</h3>
        {members.length === 0 ? <p>No member-linked events.</p> : <ul className="compact-list">{members.map((member) => <li key={member.memberId}>{memberName(memberOptions, member.memberId)}: realized {formatMinor(member.summary.realizedNetGainMinor, currency)} · refund principal {formatMinor(member.summary.refundPrincipalMinor, currency)} · avoided-loss estimates {formatMinor(member.summary.avoidedLossEstimateMinor, currency)}</li>)}</ul>}
      </article>)}</div>}
      <div className="status-line"><span className="status-mark" aria-hidden="true" /><span>Source coverage: <strong>{workspace?.sourceCoverage === "owner_entered_only" ? "owner-entered only" : "unknown"}</strong> · bank and issuer sources: {workspace?.liveSource === "not_connected" ? "not connected" : "not verified"}. <Link className="wallet-source-link" href="/integrations">Review source coverage</Link></span></div>
    </section>

    <section className="card section-card">
      <div className="section-heading"><div><h2>Private event history</h2><p>One immutable source reference per event. Corrections require a separately linked posted reversal.</p></div></div>
      {loading ? <p>Loading events…</p> : loadError && !workspace ? <p role="alert">Ledger events are unavailable until wallet records can be reloaded.</p> : orderedEntries.length === 0 ? <div className="empty-box"><p className="empty-copy">No private ledger events yet.</p></div> : <div className="wallet-card-list">{orderedEntries.map((entry) => <article className="wallet-card-row" key={entry.recordRef}>
        <div className="wallet-card-title"><strong>{KIND_LABELS[entry.data.kind] ?? entry.data.kind}</strong><span>{entry.data.date ?? "Date unknown · no date inferred"}</span></div>
        <dl><div><dt>Amount</dt><dd>{formatMinor(entry.data.amountMinor, entry.data.currency)}</dd></div><div><dt>Posting</dt><dd>{entry.data.status}</dd></div><div><dt>Member</dt><dd>{memberName(memberOptions, entry.data.memberId)}</dd></div><div><dt>Evidence</dt><dd>{entry.data.ownerConfirmed ? "Owner confirmed · private attachment" : entry.data.evidenceState + " · unverified"}</dd></div></dl>
        <div className="muted-small">{entry.data.sourceLabel ?? "No source label"} · private encrypted event {entry.recordRef}</div>
        {entry.data.reversalOf && <div className="muted-small">Compensates {entry.data.reversalOf}; original entry remains in history.</div>}
      </article>)}</div>}
      {cursor && <button className="button" type="button" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? "Loading…" : "Load more events"}</button>}
    </section>
    {manualEntry}
    {message && <p className="form-message" role="status" aria-live="polite">{message}</p>}
  </div>;
}

