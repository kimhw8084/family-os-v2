"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

export type IssuerRefundFollowup = {
  eventRef: string;
  eventDate: string | null;
  eventKind: "contact_attempted" | "issuer_response_received" | "followup_scheduled" | "unavailable";
  channel: "phone" | "secure_message" | "web_portal" | "mail" | "branch" | "other" | "unavailable";
  caseReference: string | null;
  summary: string;
  sourceEvidenceRef: string | null;
  sourceEvidenceUnavailable?: boolean;
  ownerReported: true;
  createdAt: string;
};

const EVENT_LABELS = {
  contact_attempted: "Contact attempt",
  issuer_response_received: "Issuer response recorded",
  followup_scheduled: "Future plan",
  unavailable: "Encrypted entry unavailable",
} as const;
const CHANNEL_LABELS = {
  phone: "Phone",
  secure_message: "Secure message",
  web_portal: "Web portal",
  mail: "Mail",
  branch: "Branch visit",
  other: "Other",
  unavailable: "Channel unavailable",
} as const;

function localToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function formatDate(value: string) {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.valueOf()) ? "Date unavailable" : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(date);
}

export function IssuerRefundFollowup({ refundRef, followups, total, hasOlder, onSaved }: {
  refundRef: string;
  followups: IssuerRefundFollowup[];
  total: number;
  hasOlder: boolean;
  onSaved: () => Promise<void>;
}) {
  const [eventDate, setEventDate] = useState(localToday);
  const [eventKind, setEventKind] = useState<Exclude<IssuerRefundFollowup["eventKind"], "unavailable">>("contact_attempted");
  const [channel, setChannel] = useState<Exclude<IssuerRefundFollowup["channel"], "unavailable">>("phone");
  const [caseReference, setCaseReference] = useState("");
  const [summary, setSummary] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [entryFormOpen, setEntryFormOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [historyMessage, setHistoryMessage] = useState("");
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loadedEvents, setLoadedEvents] = useState(followups);
  const [loadedTotal, setLoadedTotal] = useState(total);
  const [canLoadOlder, setCanLoadOlder] = useState(hasOlder);
  const [historyCursor, setHistoryCursor] = useState<string | null>(followups.at(-1)?.eventRef ?? null);
  const pendingAction = useRef<{ fingerprint: string; eventRef: string; clientActionId: string } | null>(null);

  useEffect(() => {
    setLoadedEvents(followups);
    setLoadedTotal(total);
    setCanLoadOlder(hasOlder);
    setHistoryCursor(followups.at(-1)?.eventRef ?? null);
    setHistoryError("");
    setHistoryMessage("");
  }, [followups, total, hasOlder]);

  async function loadOlder() {
    const cursor = historyCursor ?? loadedEvents.at(-1)?.eventRef;
    if (!cursor || loadingOlder || !canLoadOlder) return;
    setLoadingOlder(true);
    setHistoryError("");
    setHistoryMessage("");
    try {
      const response = await fetch(`/api/v1/wallet/closure/refunds/${encodeURIComponent(refundRef)}/followups?before=${encodeURIComponent(cursor)}`, {
        credentials: "same-origin", cache: "no-store", referrerPolicy: "no-referrer",
      });
      const body = await response.json();
      if (!response.ok || !Array.isArray(body.events)) throw new Error("Earlier private updates could not be loaded. Try again.");
      const unique = new Map(loadedEvents.map((item) => [item.eventRef, item]));
      for (const item of body.events as IssuerRefundFollowup[]) unique.set(item.eventRef, item);
      setLoadedEvents([...unique.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.eventRef.localeCompare(a.eventRef)));
      const total = typeof body.total === "number" ? body.total : loadedTotal;
      setLoadedTotal(total);
      setCanLoadOlder(body.hasOlder === true);
      setHistoryCursor(typeof body.nextBefore === "string" ? body.nextBefore : null);
      setHistoryMessage(`${body.events.length} earlier ${body.events.length === 1 ? "update" : "updates"} loaded. ${Math.max(0, total - loadedEvents.length - body.events.length)} remain.`);
    } catch (reason) {
      setHistoryError(reason instanceof Error ? reason.message : "Earlier private updates could not be loaded. Try again.");
    } finally { setLoadingOlder(false); }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const values = { eventDate, eventKind, channel, caseReference: caseReference.trim() || null, summary: summary.trim(), sourceEvidenceRef: null };
    if (!pendingAction.current || pendingAction.current.fingerprint !== JSON.stringify(values)) {
      pendingAction.current = { fingerprint: JSON.stringify(values), eventRef: crypto.randomUUID(), clientActionId: crypto.randomUUID() };
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/wallet/closure/refunds/${encodeURIComponent(refundRef)}/followups`, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...values, eventRef: pendingAction.current.eventRef, clientActionId: pendingAction.current.clientActionId }),
      });
      const body = await response.json();
      if (!response.ok) {
        const copy = body.error === "source_evidence_unavailable" ? "The attached private artifact is no longer available." :
          body.error === "refund_already_reconciled" ? "This refund is now reconciled. Refresh to review its current state." :
            body.error === "idempotency_conflict" ? "This saved request changed while retrying. Start a new follow-up entry." :
              "The follow-up could not be saved. Check the date and note and try again.";
        throw new Error(copy);
      }
      pendingAction.current = null;
      setEventDate(localToday());
      setEventKind("contact_attempted");
      setChannel("phone");
      setCaseReference("");
      setSummary("");
      setEntryFormOpen(false);
      setMessage(body.replayed ? "This follow-up was already saved." : "Follow-up saved privately.");
      await onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The follow-up could not be saved.");
    } finally { setBusy(false); }
  }

  return <details className="issuer-refund-followup" open={expanded} onToggle={(event) => {
    const open = event.currentTarget.open;
    setExpanded(open);
    if (open && loadedEvents.length === 0) setEntryFormOpen(true);
  }}>
    <summary>{loadedTotal ? `Issuer follow-up · ${loadedEvents.length} of ${loadedTotal} ${loadedTotal === 1 ? "entry" : "entries"}` : "Track issuer follow-up"}</summary>
    <div className="issuer-refund-followup-body">
      {loadedEvents.length > 0 && <ol id={`issuer-refund-history-${refundRef}`} className="issuer-refund-followup-list" aria-label="Owner-reported issuer follow-up history">
        {loadedEvents.map((item) => <li key={item.eventRef} data-event-ref={item.eventRef}>
          <div className="issuer-refund-followup-heading"><strong>{EVENT_LABELS[item.eventKind]}</strong><time dateTime={item.eventDate ?? undefined}>{item.eventDate ? formatDate(item.eventDate) : "Date unavailable"}</time></div>
          <p>{CHANNEL_LABELS[item.channel]} · Owner-reported, not issuer-verified</p>
          {item.caseReference && <p>Case reference · {item.caseReference}</p>}
          <p>{item.summary}</p>
          {item.sourceEvidenceUnavailable && <p className="issuer-followup-warning">The previously linked artifact is unavailable or no longer clean.</p>}
          {item.sourceEvidenceRef && <p className="issuer-followup-muted">Private evidence is attached; its contents have not been used to change the refund.</p>}
        </li>)}
      </ol>}
      {canLoadOlder && <div className="issuer-refund-history-pagination"><button className="button" type="button" onClick={() => void loadOlder()} disabled={loadingOlder} aria-busy={loadingOlder} aria-controls={`issuer-refund-history-${refundRef}`}>
        {loadingOlder ? "Loading earlier updates…" : `Load earlier updates · ${Math.max(1, loadedTotal - loadedEvents.length)} remaining`}
      </button>{historyError && <p role="alert" className="issuer-followup-error">{historyError}</p>}<p role="status" className="sr-only">{historyMessage}</p></div>}
      {loadedEvents.length > 0 && !entryFormOpen && <button className="button issuer-refund-followup-add" type="button" onClick={() => {
        setMessage("");
        setError("");
        setEntryFormOpen(true);
      }}>Add update</button>}
      {entryFormOpen && <form className="issuer-refund-followup-form" onSubmit={save}>
        <div className="issuer-refund-followup-fields">
          <label>Update<select value={eventKind} onChange={(event) => setEventKind(event.target.value as Exclude<IssuerRefundFollowup["eventKind"], "unavailable">)}>
            <option value="contact_attempted">Contact attempt</option>
            <option value="issuer_response_received">Issuer response</option>
            <option value="followup_scheduled">Record a future plan</option>
          </select></label>
          {eventKind === "followup_scheduled" && <p className="issuer-followup-schedule-note">A planned date is a note only; Family OS will not remind you.</p>}
          <label>Channel<select value={channel} onChange={(event) => setChannel(event.target.value as Exclude<IssuerRefundFollowup["channel"], "unavailable">)}>
            {Object.entries(CHANNEL_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <label>Date<input type="date" value={eventDate} onChange={(event) => setEventDate(event.target.value)} required /></label>
          <label>Issuer case reference <span className="issuer-followup-optional">Optional</span><input value={caseReference} onChange={(event) => setCaseReference(event.target.value)} maxLength={80} autoComplete="off" /></label>
          <label className="issuer-refund-followup-note">Short note<textarea value={summary} onChange={(event) => setSummary(event.target.value)} maxLength={300} required placeholder="What did the issuer say or what should you check next?" /></label>
        </div>
        <div className="issuer-refund-followup-footer"><span>Do not include account, card, login, or security details.</span><button className="button button-primary" type="submit" disabled={busy || !eventDate || !summary.trim()}>{busy ? "Saving…" : "Save follow-up"}</button></div>
      </form>}
      {error && <p className="issuer-followup-error" role="alert">{error}</p>}
      {message && <p className="issuer-followup-message" role="status">{message}</p>}
      <p className="issuer-followup-boundary">Owner-reported history · no issuer contact, refund resolution, or card changes.</p>
    </div>
  </details>;
}
