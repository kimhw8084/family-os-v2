"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

type WalletRecord = { recordRef: string; recordType: string; status: string; version: number; data: Record<string, unknown> };

function factValue(data: Record<string, unknown>, field: string): unknown {
  const raw = data[field];
  if (raw && typeof raw === "object" && "value" in raw) return (raw as { value: unknown }).value;
  return raw;
}

function dateLabel(value: unknown) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "Unknown · no renewal date inferred";
}

function feeLabel(data: Record<string, unknown>) {
  const feeFact = data.annualFee && typeof data.annualFee === "object" ? data.annualFee as { value?: { minor?: number; currency?: string } | null; status?: string } : null;
  if (!feeFact || !feeFact.value || !Number.isSafeInteger(feeFact.value.minor) || typeof feeFact.value.currency !== "string") return "Unknown annual fee";
  const minor = BigInt(feeFact.value.minor!);
  return `${feeFact.value.currency} ${(minor / 100n).toString()}.${(minor % 100n).toString().padStart(2, "0")} · ${feeFact.status?.replaceAll("_", " ") ?? "unverified"}`;
}

function parseUsdMinor(value: string): number | null {
  if (value === "") return null;
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const minor = BigInt(match[1]) * 100n + BigInt((match[2] ?? "").padEnd(2, "0") || "0");
  return minor <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(minor) : null;
}

export function WalletCards() {
  const [records, setRecords] = useState<WalletRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setMessage("");
    try {
      const response = await fetch("/api/v1/wallet/records?recordType=card_account&limit=100", { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error("Could not load private wallet records.");
      setRecords(body.records ?? []);
      setNextCursor(body.nextCursor ?? null);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not load private wallet records."); }
    finally { setLoading(false); }
  }, []);

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setMessage("");
    try {
      const query = new URLSearchParams({ recordType: "card_account", limit: "100", cursor: nextCursor });
      const response = await fetch(`/api/v1/wallet/records?${query}`, { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error("Could not load the next private wallet page.");
      setRecords((current) => [...current, ...(body.records ?? [])]);
      setNextCursor(body.nextCursor ?? null);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not load the next private wallet page."); }
    finally { setLoadingMore(false); }
  }

  useEffect(() => { void refresh(); }, [refresh]);

  async function createCard(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const issuer = String(form.get("issuer") ?? "").trim();
    const product = String(form.get("product") ?? "").trim();
    const lastFour = String(form.get("lastFour") ?? "").trim();
    const openedOn = String(form.get("openedOn") ?? "");
    const renewalDate = String(form.get("renewalDate") ?? "");
    const feeInput = String(form.get("annualFee") ?? "").trim();
    const feeMinor = parseUsdMinor(feeInput);
    if (!issuer || !product || (lastFour && !/^\d{4}$/.test(lastFour)) || (feeInput && feeMinor === null)) {
      setMessage("Enter an issuer and product, use at most four masked digits, and enter an exact USD amount.");
      return;
    }
    const recordRef = crypto.randomUUID();
    const capturedAt = new Date().toISOString();
    const provenance = { sourceId: "owner-manual-entry", evidenceRef: recordRef, capturedAt, asOf: capturedAt.slice(0, 10), policyVersion: "owner-entry-v1" };
    const sourced = (value: unknown, reason: string) => value === null || value === "" ?
      { status: "unknown", value: null, provenance, reason } :
      { status: "owner_asserted", value, provenance, reason: "Entered by the owner; not independently verified against issuer records." };
    const data = {
      id: recordRef,
      sourceNamespace: "owner-manual",
      issuerId: issuer,
      productId: product,
      productVersionId: null,
      lifecycle: "active",
      openedOn: openedOn || null,
      closedOn: null,
      lastFour: lastFour || null,
      issuer: sourced(issuer, "Issuer was not entered"),
      product: sourced(product, "Product was not entered"),
      annualFee: feeMinor === null ? sourced(null, "Annual fee not entered") : sourced({ minor: feeMinor, currency: "USD" }, "Annual fee not entered"),
      renewalDate: sourced(renewalDate || null, "Owner has not supplied an exact account renewal date"),
      eligibility: { status: "unknown", value: null, provenance, reason: "Issuer rules and complete member application history are not connected." },
      bonus: { status: "unknown", value: null, provenance, reason: "No sourced offer terms or eligible posted activity are linked." },
    };
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/v1/wallet/records", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ recordRef, clientActionId: crypto.randomUUID(), recordType: "card_account", data }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error === "version_conflict" ? "This card was already submitted. Refresh the wallet." : "The private wallet record could not be saved.");
      formElement.reset();
      await refresh();
      setMessage("Card saved privately as an owner assertion. Issuer eligibility and bonus progress remain unknown until supported by source evidence.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "The private wallet record could not be saved."); }
    finally { setSaving(false); }
  }

  return <div className="grid inbox-layout">
    <section className="card section-card">
      <h2>Add a card account</h2>
      <p>Store only an owner-private summary. Never enter a full card number, login, PIN, security code, or password. Owner-entered terms stay labeled until evidence supports them.</p>
      <form className="wallet-form" onSubmit={createCard}>
        <label>Issuer<input name="issuer" autoComplete="off" maxLength={120} required /></label>
        <label>Product<input name="product" autoComplete="off" maxLength={120} required /></label>
        <label>Last four digits (optional)<input name="lastFour" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} autoComplete="off" /></label>
        <label>Opened on (optional)<input name="openedOn" type="date" /></label>
        <label>Annual fee in USD (optional)<input name="annualFee" inputMode="decimal" placeholder="95.00" autoComplete="off" /></label>
        <label>Exact renewal date (optional)<input name="renewalDate" type="date" /></label>
        <button className="button button-primary" type="submit" disabled={saving}>{saving ? "Saving encrypted record…" : "Save private card"}</button>
      </form>
      {message && <p className="form-message" role="status" aria-live="polite">{message}</p>}
    </section>
    <section className="card section-card">
      <div className="section-heading"><div><h2>My card accounts</h2><p>Private to the member who created each record.</p></div><button className="button" type="button" onClick={() => void refresh()}>Refresh</button></div>
      {loading ? <p role="status">Loading wallet…</p> : records.length === 0 ? <div className="empty-box"><h3 className="empty-title">No card accounts</h3><p className="empty-copy">Add the first card with the owner form. No eligibility or rewards are inferred.</p></div> :
        <div className="wallet-card-list">{records.map((record) => <article className="wallet-card-row" key={record.recordRef}>
          <div className="wallet-card-title"><strong>{String(factValue(record.data, "product") ?? record.data.productId ?? "Card product not entered")}</strong><span>{String(factValue(record.data, "issuer") ?? record.data.issuerId ?? "Issuer not entered")}{typeof record.data.lastFour === "string" ? ` · ···· ${record.data.lastFour}` : ""}</span></div>
          <dl><div><dt>Status</dt><dd>{String(record.data.lifecycle ?? "unknown").replaceAll("_", " ")}</dd></div><div><dt>Annual fee</dt><dd>{feeLabel(record.data)}</dd></div><div><dt>Renewal</dt><dd>{dateLabel(factValue(record.data, "renewalDate"))}</dd></div><div><dt>Eligibility</dt><dd>Unknown · source rules and application coverage unavailable</dd></div></dl>
          <div className="muted-small">Record {record.recordRef} · version {record.version} · {record.status === "active" ? "Active private record" : record.status}</div>
        </article>)}</div>}
      {nextCursor && <button className="button" type="button" onClick={() => void loadMore()} disabled={loadingMore} aria-label="Load more card accounts">{loadingMore ? "Loading…" : `Load 100 more · ${records.length} shown`}</button>}
      <div className="status-line"><span className="status-mark" aria-hidden="true" /><span>Source coverage: <strong>unknown</strong>. Owner-entered card records do not prove issuer account completeness, eligibility, or sourced reward terms.</span></div>
    </section>
  </div>;
}
