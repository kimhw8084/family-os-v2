"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import styles from "./purchase-returns.module.css";

type Evidence = { artifactId: string; mimeType: string; scanStatus: string; retentionState: string };
type ReturnDateCandidate = { kind: "authorization" | "completion_deadline"; date: string; source: string; accountLabel: string | null; evidenceArtifactRef: string; capturedAt: string; status: "unverified"; sourceCoverage: "unknown"; matchScope: "exact_order_reference_item_unmatched" | "exact_order_reference_unique_item_asin" };
type Method = { methodId: string; name: string; terms: string | null; kind: string; network: string | null; feeMinor: number | null; feeCurrency: string; packageRequired: boolean | null; labelRequired: boolean | null; provenance: { status: string; sourceKind: string } };
type ReturnPackage = { packageRef: string; version: number; state: string; details: { trackingNumber: string | null; trackingHistory: Array<{ trackingNumber: string; active: boolean }>; labelArtifactRef: string | null; labelValidUntil?: string | null; receiptArtifactRefs: string[]; carrierAcceptance: { status: string; reason: string } } };
type ReturnCase = { caseRef: string; version: number; state: string; details: { merchantReturnId: string | null; returnDates?: { authorizedOn: { date: string; evidenceArtifactRef: string; evidenceStatus: string; sourceFactStatus: string; datePrecision: string; timezone: string | null } | null; completionDeadline: { date: string; evidenceArtifactRef: string; evidenceStatus: string; sourceFactStatus: string; datePrecision: string; timezone: string | null } | null }; methods: Method[]; selectedMethodId: string | null; selection: { confirmedByOwner: boolean } | null }; packages: ReturnPackage[] };
type Intent = { intentRef: string; itemRef: string; itemVersion: number; desiredOutcome: string; itemObservation: Record<string, unknown>; returnDateCandidates: ReturnDateCandidate[]; returnCase: ReturnCase | null };
type Workspace = { intents: Intent[]; evidenceArtifacts: Evidence[]; sourceCoverage: string; externalActionsSubmitted: boolean };
type ReturnFactDisplay = { value: string; note: string; status: string };
type MethodDraft = { name: string; terms: string; kind: string; network: string; feeMinor: string; feeCurrency: string; packageRequired: string; labelRequired: string };
type ReturnDraft = { merchantReturnId: string; methods: MethodDraft[]; trackingNumber: string; evidenceRef: string; labelValidUntil: string; returnAuthorizedOn: string; returnAuthorizedEvidenceRef: string; returnCompletionDeadline: string; returnCompletionEvidenceRef: string; returnDatesReviewed: boolean };

function blankMethod(): MethodDraft { return { name: "", terms: "", kind: "drop_off", network: "", feeMinor: "", feeCurrency: "USD", packageRequired: "unknown", labelRequired: "unknown" }; }

function fact(record: Record<string, unknown>, key: string) {
  const entry = record[key];
  if (!entry || typeof entry !== "object" || !("status" in entry)) return "Unknown";
  const field = entry as { value?: unknown; status: string; reason?: string };
  if (field.value === null || field.value === undefined || field.value === "") {
    const reason = ({
      item_specific_delivered_date_not_found: "no delivery date for this item",
      item_specific_return_by_date_not_found: "no item return deadline found",
      merchant_item_eligibility_not_established_by_email: "email does not confirm item eligibility",
    } as Record<string, string>)[field.reason ?? ""];
    return `Unknown${reason ? ` · ${reason}` : ""}`;
  }
  return String(field.value);
}

function itemFact(record: Record<string, unknown>, key: string) {
  const entry = record[key];
  if (!entry || typeof entry !== "object" || !("status" in entry)) {
    return { value: "Unknown", note: "No source confirmation", status: "unknown" };
  }
  const field = entry as { value?: unknown; status: string; reason?: string };
  if (field.value === null || field.value === undefined || field.value === "") {
    const note = ({
      item_specific_delivered_date_not_found: "No date confirmed for this item",
      item_specific_return_by_date_not_found: "No item deadline found",
      merchant_item_eligibility_not_established_by_email: "Email does not confirm eligibility",
    } as Record<string, string>)[field.reason ?? ""] ?? "No source confirmation";
    return { value: "Unknown", note, status: "unknown" };
  }
  const note = field.status === "confirmed" || field.status === "verified" ? "Confirmed"
    : field.status === "owner_asserted" ? "Owner reported"
      : "Unverified source detail";
  return { value: String(field.value), note, status: field.status };
}

function triState(value: string): boolean | null { return value === "yes" ? true : value === "no" ? false : null; }

const safeEvents: Record<string, string[]> = {
  unprepared: ["packed", "exception"], packed: ["loaded", "exception"], loaded: ["handed_over_asserted", "exception"],
  handed_over_asserted: ["receipt_attached", "exception", "lost", "damaged", "returned_to_sender"],
  receipt_attached: ["exception", "lost", "damaged", "returned_to_sender"], exception: ["packed", "loaded", "handed_over_asserted", "receipt_attached", "lost", "damaged", "returned_to_sender"],
  lost: ["exception"], damaged: ["exception"], returned_to_sender: ["exception", "packed", "loaded"],
};

export function PurchaseReturns() {
  const [workspace, setWorkspace] = useState<Workspace>({ intents: [], evidenceArtifacts: [], sourceCoverage: "unknown", externalActionsSubmitted: false });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [drafts, setDrafts] = useState<Record<string, ReturnDraft>>({});
  const [expandedDetails, setExpandedDetails] = useState<Record<string, boolean>>({});
  const [evidenceFor, setEvidenceFor] = useState("");
  const recoveryTargetHandled = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/v1/purchases/returns", { credentials: "same-origin", cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error("Could not load private return records.");
      setWorkspace(data);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not load private return records."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (recoveryTargetHandled.current) return;
    const target = document.getElementById(window.location.hash.slice(1));
    if (!target?.classList.contains("return-package-evidence")) return;
    recoveryTargetHandled.current = true;
    target.focus({ preventScroll: true });
    window.requestAnimationFrame(() => target.scrollIntoView({ block: "start" }));
  }, [workspace]);

  function draft(intentRef: string, candidates: ReturnDateCandidate[]) {
    const existing = drafts[intentRef];
    if (existing) return existing;

    // A unique exact order + item-ASIN match can prefill the date and its clean
    // evidence reference. Identical dates from multiple authorized mailboxes
    // corroborate one fact; conflicting dates remain unselected. This only
    // prepares the owner draft: saving still requires evidence review.
    const exactItemCandidates = candidates.filter((candidate) =>
      candidate.matchScope === "exact_order_reference_unique_item_asin" &&
      candidate.status === "unverified" && candidate.sourceCoverage === "unknown" &&
      /^\d{4}-\d{2}-\d{2}$/.test(candidate.date) && candidate.evidenceArtifactRef);
    const uniqueDateCandidate = (kind: ReturnDateCandidate["kind"]) => {
      const matching = exactItemCandidates.filter((candidate) => candidate.kind === kind);
      const dates = new Set(matching.map((candidate) => candidate.date));
      if (dates.size !== 1) return null;
      return matching.sort((left, right) => right.capturedAt.localeCompare(left.capturedAt) ||
        left.evidenceArtifactRef.localeCompare(right.evidenceArtifactRef))[0];
    };
    const authorization = uniqueDateCandidate("authorization");
    const deadline = uniqueDateCandidate("completion_deadline");
    return {
      merchantReturnId: "", methods: [blankMethod()], trackingNumber: "", evidenceRef: "", labelValidUntil: "",
      returnAuthorizedOn: authorization?.date ?? "",
      returnAuthorizedEvidenceRef: authorization?.evidenceArtifactRef ?? "",
      returnCompletionDeadline: deadline?.date ?? "",
      returnCompletionEvidenceRef: deadline?.evidenceArtifactRef ?? "",
      returnDatesReviewed: false,
    };
  }

  async function mutate(url: string, body: Record<string, unknown>, key: string, success: string) {
    setBusy(key); setMessage("");
    try {
      const response = await fetch(url, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error === "version_conflict" ? "A newer update exists. Refresh and review the current version." : "This owner-reported step could not be saved.");
      setMessage(data.result?.duplicate === true
        ? data.result?.outcome === "conflict"
          ? "A return case already exists with different dates or evidence. Your requested dates or evidence were not applied; review the saved values below."
          : data.result?.outcome === "unchanged"
            ? "This return case already exists with those dates. No changes were applied; review the saved details below."
            : "A return case already exists. No changes were applied; review the saved details below."
        : success);
      await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "This owner-reported step could not be saved."); }
    finally { setBusy(""); }
  }

  async function uploadEvidence(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) { setMessage("Choose a label, QR, or receipt file first."); return; }
    form.set("idempotencyKey", crypto.randomUUID()); setBusy("evidence"); setMessage("");
    try {
      const response = await fetch("/api/v1/imports", { method: "POST", credentials: "same-origin", body: form });
      const data = await response.json();
      if (!response.ok) throw new Error("The evidence file could not be encrypted and scanned.");
      setEvidenceFor(data.artifactId ?? "");
      setMessage(data.status === "clean" ? "Encrypted evidence passed the local scan. Its code or contents remain hidden." : "Encrypted evidence is blocked until a clean local scan is available.");
      formElement.reset();
      await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Evidence upload failed."); }
    finally { setBusy(""); }
  }

  const cleanEvidence = workspace.evidenceArtifacts.filter((item) => item.scanStatus === "clean" && item.retentionState === "active");

  return <div className="grid inbox-layout">
    <section className={styles.workspace}>
      <header className={styles.intro}>
        <h2>Open return decisions</h2>
        <p>Mailbox evidence can suggest dates. Retailer authorization and return actions stay with you.</p>
      </header>
      <p className={styles.safety}><span aria-hidden="true" /><span><strong>Unknown by default.</strong> A message can suggest a date, but it cannot confirm item eligibility or a return method.</span></p>
      {message && <p className="form-message" role="status" aria-live="polite">{message}</p>}
      {loading ? <p role="status">Loading owner return records…</p> : workspace.intents.length === 0 ? <div className="empty-box"><h3 className="empty-title">No current return decisions</h3><p className="empty-copy">Mark an imported item return or exchange in Orders. That creates an internal intent only.</p><a className="button" href="/orders">Review orders</a></div> :
        <div className="import-list">{workspace.intents.map((intent) => {
          const current = draft(intent.intentRef, intent.returnDateCandidates); const returnCase = intent.returnCase;
          const name = fact(intent.itemObservation, "itemName");
          const delivered = itemFact(intent.itemObservation, "deliveryDate");
          const returnDeadline = itemFact(intent.itemObservation, "returnDeadline");
          const eligibility = itemFact(intent.itemObservation, "returnEligibility");
          const summaryFacts: Array<[string, ReturnFactDisplay]> = [["Delivered", delivered], ["Return by", returnDeadline], ["Eligibility", eligibility]];
          const detailsExpanded = expandedDetails[intent.intentRef] === true;
          const ownerDecision = intent.itemObservation.ownerDecision as { reason?: unknown; reasonStatus?: unknown } | undefined;
          const setDateCandidate = (candidate: ReturnDateCandidate) => setDrafts((state) => {
            const previous = state[intent.intentRef] ?? current;
            return { ...state, [intent.intentRef]: candidate.kind === "authorization"
              ? { ...previous, returnAuthorizedOn: candidate.date, returnAuthorizedEvidenceRef: candidate.evidenceArtifactRef, returnDatesReviewed: false }
              : { ...previous, returnCompletionDeadline: candidate.date, returnCompletionEvidenceRef: candidate.evidenceArtifactRef, returnDatesReviewed: false } };
          });
          return <article className="import-card" key={intent.intentRef}>
            <div className="import-card-header"><div><strong>{name}</strong><div className="muted-small">{intent.desiredOutcome} requested</div></div><span className="state-chip">{returnCase?.state ?? "intent only"}</span></div>
            <dl className={styles.itemFacts} aria-label="Return facts">
              {summaryFacts.map(([label, display]) => <div className={styles.itemFact} key={label}>
                <dt>{label}</dt><dd data-status={display.status}>{display.value}</dd><small>{display.note}</small>
              </div>)}
            </dl>
            {typeof ownerDecision?.reason === "string" && ownerDecision.reason.trim().length > 0 && <p className={styles.decisionNote}><span>Decision note</span>{ownerDecision.reason}</p>}
            {!returnCase && <>
              {intent.returnDateCandidates.length > 0 && <section className={styles.dateSuggestions} aria-label="Possible dates from authorized email">
                <div className={styles.dateSuggestionHeading}><strong>Dates from email</strong></div>
                <div className={styles.dateSuggestionList}>{intent.returnDateCandidates.map((candidate, index) => <button key={`${candidate.kind}-${candidate.evidenceArtifactRef}-${index}`} className={styles.dateSuggestion} type="button" aria-label={`Use ${candidate.kind === "authorization" ? "authorization date" : "completion deadline"} · ${candidate.date} · ${candidate.source === "gmail" ? "Gmail" : "Outlook"}${candidate.accountLabel ? ` · ${candidate.accountLabel}` : ""} · ${candidate.matchScope === "exact_order_reference_unique_item_asin" ? "exact item ASIN match, source unverified" : "item match unconfirmed, source unverified"}`} onClick={() => {
                  setDateCandidate(candidate);
                  setExpandedDetails((state) => ({ ...state, [intent.intentRef]: true }));
                }}>
                  <span>{candidate.kind === "authorization" ? "Authorization" : "Return deadline"}</span>
                  <time dateTime={candidate.date}>{candidate.date}</time>
                  <small>{candidate.source === "gmail" ? "Gmail" : "Outlook"} · {candidate.matchScope === "exact_order_reference_unique_item_asin" ? "Exact order + item ASIN match · source unverified" : "Order matched; item match unconfirmed · source unverified"}</small>
                </button>)}</div>
              </section>}
              <button className={styles.detailToggle} type="button" aria-expanded={detailsExpanded} aria-controls={`return-details-${intent.intentRef}`} onClick={() => setExpandedDetails((state) => ({ ...state, [intent.intentRef]: !detailsExpanded }))}>
                <span>{detailsExpanded ? "Close retailer details" : "Add retailer details"}</span><span aria-hidden="true">{detailsExpanded ? "−" : "+"}</span>
              </button>
            </>}
            {!returnCase ? <form id={`return-details-${intent.intentRef}`} className="workspace-form" onSubmit={(event) => {
              event.preventDefault();
              if (current.methods.length === 0 || current.methods.some((method) => !method.name.trim())) { setMessage("Enter each method the merchant actually presented to you."); return; }
              if (current.returnAuthorizedOn && !current.returnAuthorizedEvidenceRef) { setMessage("Attach clean evidence for the authorization date before saving it."); return; }
              if (current.returnCompletionDeadline && !current.returnCompletionEvidenceRef) { setMessage("Attach clean evidence for the completion deadline before saving it."); return; }
              if ((current.returnAuthorizedOn || current.returnCompletionDeadline) && !current.returnDatesReviewed) { setMessage("Review and confirm the extracted dates before saving them."); return; }
              if (current.returnAuthorizedOn && current.returnCompletionDeadline && current.returnCompletionDeadline < current.returnAuthorizedOn) { setMessage("The completion deadline cannot precede the authorization date."); return; }
              const fees = current.methods.map((method) => method.feeMinor.trim() ? Number(method.feeMinor) : null);
              if (fees.some((fee) => fee !== null && (!Number.isSafeInteger(fee) || fee < 0))) { setMessage("Fee must be a nonnegative integer number of minor currency units."); return; }
              const methods = current.methods.map((method, index) => ({ methodId: crypto.randomUUID(), name: method.name.trim(), terms: method.terms.trim() || null, kind: method.kind, network: method.network.trim() || null, feeMinor: fees[index], feeCurrency: method.feeCurrency, packageRequired: triState(method.packageRequired), labelRequired: triState(method.labelRequired) }));
              void mutate("/api/v1/purchases/returns", { intentRef: intent.intentRef, expectedItemVersion: intent.itemVersion, clientActionId: crypto.randomUUID(), methods, merchantReturnId: current.merchantReturnId.trim() || null, sourceEvidenceRef: current.evidenceRef || null,
                returnAuthorizedOn: current.returnAuthorizedOn || null, returnAuthorizedEvidenceRef: current.returnAuthorizedEvidenceRef || null,
                returnCompletionDeadline: current.returnCompletionDeadline || null, returnCompletionEvidenceRef: current.returnCompletionEvidenceRef || null,
                returnDatesReviewed: current.returnDatesReviewed }, intent.intentRef, "Return details and reviewed dates saved as owner assertions. No merchant action was submitted.");
            }} hidden={!detailsExpanded}>
              <strong>Retailer authorization</strong>
              <p className="muted-small">Save only the options and dates the retailer actually showed you.</p>
              <label>Merchant return ID, if shown<input maxLength={120} value={current.merchantReturnId} onChange={(event) => setDrafts((state) => ({ ...state, [intent.intentRef]: { ...current, merchantReturnId: event.target.value } }))} placeholder="Leave unknown if not provided" /></label>
              <fieldset className="method-option return-date-fields"><legend>Authorization and completion dates</legend>
                <label>Return authorization date<input type="date" value={current.returnAuthorizedOn} onChange={(event) => setDrafts((state) => ({ ...state, [intent.intentRef]: { ...current, returnAuthorizedOn: event.target.value, returnDatesReviewed: false } }))} /></label>
                <label>Evidence for authorization date<select value={current.returnAuthorizedEvidenceRef} onChange={(event) => setDrafts((state) => ({ ...state, [intent.intentRef]: { ...current, returnAuthorizedEvidenceRef: event.target.value, returnDatesReviewed: false } }))}><option value="">No evidence selected</option>{cleanEvidence.map((item) => <option key={item.artifactId} value={item.artifactId}>{item.mimeType} · {item.artifactId.slice(0, 8)}</option>)}</select></label>
                <label>Return completion deadline<input type="date" value={current.returnCompletionDeadline} onChange={(event) => setDrafts((state) => ({ ...state, [intent.intentRef]: { ...current, returnCompletionDeadline: event.target.value, returnDatesReviewed: false } }))} /></label>
                <label>Evidence for completion deadline<select value={current.returnCompletionEvidenceRef} onChange={(event) => setDrafts((state) => ({ ...state, [intent.intentRef]: { ...current, returnCompletionEvidenceRef: event.target.value, returnDatesReviewed: false } }))}><option value="">No evidence selected</option>{cleanEvidence.map((item) => <option key={item.artifactId} value={item.artifactId}>{item.mimeType} · {item.artifactId.slice(0, 8)}</option>)}</select></label>
                <p className="muted-small">Dates are stored separately as date-only values. Missing time zone or time remains unknown. Email candidates do not create canonical deadlines.</p>
                {(current.returnAuthorizedOn || current.returnCompletionDeadline) && <label className="bonus-confirmation"><input type="checkbox" checked={current.returnDatesReviewed} onChange={(event) => setDrafts((state) => ({ ...state, [intent.intentRef]: { ...current, returnDatesReviewed: event.target.checked } }))} /> I reviewed each date against its evidence and confirmed it applies to this item</label>}
              </fieldset>
              {current.methods.map((method, index) => <fieldset className="method-option" key={index}><legend>Method {index + 1} as shown by merchant</legend>
                <label>Method name<input required maxLength={120} value={method.name} onChange={(event) => setDrafts((state) => ({ ...state, [intent.intentRef]: { ...current, methods: current.methods.map((entry, at) => at === index ? { ...entry, name: event.target.value } : entry) } }))} placeholder="Use the exact option you saw" /></label>
                <label>Method type<select value={method.kind} onChange={(event) => setDrafts((state) => ({ ...state, [intent.intentRef]: { ...current, methods: current.methods.map((entry, at) => at === index ? { ...entry, kind: event.target.value } : entry) } }))}><option value="drop_off">Drop off</option><option value="pickup">Pickup</option><option value="store_counter">Store counter</option><option value="mail">Mail</option><option value="other">Other</option></select></label>
                <label>Network or carrier, if shown<input maxLength={80} value={method.network} onChange={(event) => setDrafts((state) => ({ ...state, [intent.intentRef]: { ...current, methods: current.methods.map((entry, at) => at === index ? { ...entry, network: event.target.value } : entry) } }))} placeholder="Leave blank if unknown" /></label>
                <label>Fee in minor units (leave blank if unknown)<input inputMode="numeric" value={method.feeMinor} onChange={(event) => setDrafts((state) => ({ ...state, [intent.intentRef]: { ...current, methods: current.methods.map((entry, at) => at === index ? { ...entry, feeMinor: event.target.value } : entry) } }))} placeholder="e.g. 499 cents" /></label>
                <label>Fee currency<input maxLength={3} value={method.feeCurrency} onChange={(event) => setDrafts((state) => ({ ...state, [intent.intentRef]: { ...current, methods: current.methods.map((entry, at) => at === index ? { ...entry, feeCurrency: event.target.value.toUpperCase() } : entry) } }))} /></label>
                <label>Terms and constraints, if shown<textarea maxLength={500} value={method.terms} onChange={(event) => setDrafts((state) => ({ ...state, [intent.intentRef]: { ...current, methods: current.methods.map((entry, at) => at === index ? { ...entry, terms: event.target.value } : entry) } }))} /></label>
                <label>Package required<select value={method.packageRequired} onChange={(event) => setDrafts((state) => ({ ...state, [intent.intentRef]: { ...current, methods: current.methods.map((entry, at) => at === index ? { ...entry, packageRequired: event.target.value } : entry) } }))}><option value="unknown">Unknown</option><option value="yes">Yes</option><option value="no">No</option></select></label>
                <label>Imported label or QR required<select value={method.labelRequired} onChange={(event) => setDrafts((state) => ({ ...state, [intent.intentRef]: { ...current, methods: current.methods.map((entry, at) => at === index ? { ...entry, labelRequired: event.target.value } : entry) } }))}><option value="unknown">Unknown</option><option value="yes">Yes</option><option value="no">No</option></select></label>
                {current.methods.length > 1 && <button className="button" type="button" onClick={() => setDrafts((state) => ({ ...state, [intent.intentRef]: { ...current, methods: current.methods.filter((_, at) => at !== index) } }))}>Remove method</button>}
              </fieldset>)}
              {current.methods.length < 12 && <button className="button" type="button" onClick={() => setDrafts((state) => ({ ...state, [intent.intentRef]: { ...current, methods: [...current.methods, blankMethod()] } }))}>Add merchant-presented method</button>}
              {cleanEvidence.length > 0 && <label>Evidence for these options (optional)<select value={current.evidenceRef} onChange={(event) => setDrafts((state) => ({ ...state, [intent.intentRef]: { ...current, evidenceRef: event.target.value } }))}><option value="">No artifact attached</option>{cleanEvidence.map((item) => <option key={item.artifactId} value={item.artifactId}>{item.mimeType} · {item.artifactId.slice(0, 8)}</option>)}</select></label>}
              <button className="button button-primary" type="submit" disabled={busy === intent.intentRef}>{busy === intent.intentRef ? "Saving…" : "Save owner-reported options"}</button>
            </form> : <div className="order-list">
              <p><strong>Merchant return reference:</strong> {returnCase.details.merchantReturnId ?? "Unknown"} · evidence: owner asserted</p>
              {returnCase.details.returnDates && <p className="muted-small"><strong>Authorization date:</strong> {returnCase.details.returnDates.authorizedOn?.date ?? "unknown"} · {returnCase.details.returnDates.authorizedOn?.evidenceStatus ?? "unknown"} · evidence {returnCase.details.returnDates.authorizedOn?.evidenceArtifactRef.slice(0, 8) ?? "unknown"} · <strong>Completion deadline:</strong> {returnCase.details.returnDates.completionDeadline?.date ?? "unknown"} · {returnCase.details.returnDates.completionDeadline?.evidenceStatus ?? "unknown"} · evidence {returnCase.details.returnDates.completionDeadline?.evidenceArtifactRef.slice(0, 8) ?? "unknown"}</p>}
              <div className="order-items">{returnCase.details.methods.map((method) => <article className="order-item" key={method.methodId}>
                <div className="order-item-copy"><strong>{method.name}</strong><span>{method.kind.replaceAll("_", " ")} · {method.feeMinor === null ? "fee unknown" : `${method.feeCurrency} ${method.feeMinor} minor units`}</span><span>Package: {method.packageRequired === null ? "unknown" : method.packageRequired ? "required" : "not reported"} · label/QR: {method.labelRequired === null ? "unknown" : method.labelRequired ? "required" : "not reported"}</span><span>Terms: {method.terms ?? "unknown"}</span><span>Provenance: {method.provenance.status} · {method.provenance.sourceKind.replaceAll("_", " ")}</span></div>
                {!returnCase.details.selectedMethodId && <button className="button" type="button" disabled={busy === intent.intentRef} onClick={() => void mutate(`/api/v1/purchases/returns/${encodeURIComponent(returnCase.caseRef)}/method`, { expectedVersion: returnCase.version, clientActionId: crypto.randomUUID(), methodId: method.methodId }, intent.intentRef, "Method selection recorded as an owner assertion. Eligibility remains unverified.")}>I selected this method</button>}
              </article>)}</div>
              {returnCase.details.selectedMethodId && <>
                <p className="callout"><span aria-hidden="true">i</span><span>Selected method is owner asserted. Trip readiness and location eligibility are still false/unknown. Package progress will remain human reported unless a separately qualified carrier source is connected.</span></p>
                {returnCase.packages.length === 0 && returnCase.details.methods.find((method) => method.methodId === returnCase.details.selectedMethodId)?.packageRequired !== false && <form className="workspace-form" onSubmit={(event) => {
                  event.preventDefault();
                  const selected = returnCase.details.methods.find((method) => method.methodId === returnCase.details.selectedMethodId);
                  if (!selected) return;
                  if (selected.labelRequired === true && !current.evidenceRef) { setMessage("This owner-reported method requires an imported clean label/QR artifact. Upload it below first."); return; }
                  if (current.labelValidUntil.trim() && !current.evidenceRef) { setMessage("A label expiry can be recorded only when its imported label or QR is attached."); return; }
                  void mutate(`/api/v1/purchases/returns/${encodeURIComponent(returnCase.caseRef)}/packages`, { expectedVersion: returnCase.version, clientActionId: crypto.randomUUID(), methodId: selected.methodId, labelArtifactRef: current.evidenceRef || null, labelValidUntil: current.labelValidUntil.trim() || null, trackingNumber: current.trackingNumber || null }, intent.intentRef, "Package checklist created. The imported label/QR stays encrypted and is not rendered here.");
                }}>
                  <strong>Prepare one package</strong>
                  <label>Tracking reference (optional)<input maxLength={120} value={current.trackingNumber} onChange={(event) => setDrafts((state) => ({ ...state, [intent.intentRef]: { ...current, trackingNumber: event.target.value } }))} /></label>
                  {cleanEvidence.length > 0 && <label>Imported clean label/QR artifact<select value={current.evidenceRef} onChange={(event) => setDrafts((state) => ({ ...state, [intent.intentRef]: { ...current, evidenceRef: event.target.value } }))}><option value="">No artifact attached</option>{cleanEvidence.map((item) => <option key={item.artifactId} value={item.artifactId}>{item.mimeType} · {item.artifactId.slice(0, 8)}</option>)}</select></label>}
                  <label>Exact label expiry, if shown (include time zone)<input maxLength={35} value={current.labelValidUntil} onChange={(event) => setDrafts((state) => ({ ...state, [intent.intentRef]: { ...current, labelValidUntil: event.target.value } }))} placeholder="2026-12-10T23:59:00-06:00" /><span className="muted-small">Leave blank when the merchant gives no exact date and time. Family OS does not assume end of day.</span></label>
                  <button className="button button-primary" type="submit" disabled={busy === intent.intentRef}>Create package checklist</button>
                </form>}
                {returnCase.packages.length === 0 && returnCase.details.methods.find((method) => method.methodId === returnCase.details.selectedMethodId)?.packageRequired === false && <p className="muted-small">The selected method was reported as not requiring a package. A package checklist is not created.</p>}
                {returnCase.packages.map((pkg) => <article className="order-card return-package-evidence" id={`return-package-${pkg.packageRef}`} key={pkg.packageRef} tabIndex={-1}>
                  <div className="import-card-header"><div><strong>Package checklist</strong><div className="muted-small">{pkg.state.replaceAll("_", " ")} · {pkg.details.trackingNumber ? `tracking ${pkg.details.trackingNumber}` : "tracking unknown"}</div></div><span className="state-chip">owner asserted</span></div>
                  <p className="muted-small">Original label/QR: {pkg.details.labelArtifactRef ? "attached privately" : "not attached"} · expiry: {pkg.details.labelValidUntil ?? "unknown"}</p>
                  <p className="muted-small">Carrier acceptance: unknown · {pkg.details.carrierAcceptance.reason}. Evidence files are stored encrypted and never shown as a generated code.</p>
                  {safeEvents[pkg.state]?.length > 0 && <div className="button-row">{safeEvents[pkg.state].map((nextState) => <button key={nextState} className="button" type="button" disabled={busy === intent.intentRef || (nextState === "receipt_attached" && !current.evidenceRef)} onClick={() => void mutate(`/api/v1/purchases/return-packages/${encodeURIComponent(pkg.packageRef)}/events`, { expectedVersion: pkg.version, clientActionId: crypto.randomUUID(), nextState, ...(nextState === "receipt_attached" ? { evidenceArtifactRef: current.evidenceRef } : {}) }, intent.intentRef, `${nextState.replaceAll("_", " ")} saved as an owner assertion. Carrier acceptance remains unknown.`)}>{nextState === "receipt_attached" ? "Attach receipt artifact" : `Record ${nextState.replaceAll("_", " ")}`}</button>)}</div>}
                  {pkg.details.trackingNumber && <form className="workspace-form" onSubmit={(event) => { event.preventDefault(); if (!current.trackingNumber.trim()) return; void mutate(`/api/v1/purchases/return-packages/${encodeURIComponent(pkg.packageRef)}/events`, { expectedVersion: pkg.version, clientActionId: crypto.randomUUID(), nextState: "tracking_corrected", trackingNumber: current.trackingNumber, evidenceArtifactRef: current.evidenceRef || null }, intent.intentRef, "Tracking correction appended. The former reference remains in encrypted history."); }}><label>Corrected tracking reference<input maxLength={120} value={current.trackingNumber} onChange={(event) => setDrafts((state) => ({ ...state, [intent.intentRef]: { ...current, trackingNumber: event.target.value } }))} /></label><button className="button" type="submit" disabled={busy === intent.intentRef}>Record tracking correction</button></form>}
                </article>)}
              </>}
            </div>}
          </article>;
        })}</div>}
      <div className="status-line"><span className="status-mark" aria-hidden="true" /><span>Source coverage: <strong>unknown</strong>. External merchant and carrier actions submitted: <strong>no</strong>.</span></div>
    </section>
    <section className="card section-card">
      <h2>Import private evidence</h2><p>Upload an original merchant label/QR or handoff receipt. The file is encrypted at rest, owner private, and hidden from display. A clean local malware scan is required before attaching it.</p>
      <form className="workspace-form" onSubmit={(event) => void uploadEvidence(event)}><label>Original PDF or image<input name="file" type="file" accept="application/pdf,image/jpeg,image/png" required /></label><button className="button button-primary" type="submit" disabled={busy === "evidence"}>{busy === "evidence" ? "Encrypting and scanning…" : "Import private evidence"}</button></form>
      {evidenceFor && <p className="muted-small" role="status">New evidence reference: {evidenceFor}. Select it in the relevant item form after it passes scanning.</p>}
      <p className="muted-small">This screen never creates a QR code or label. An original may be opened only in private Return Mode while the owner-reported method, active package, clean scan, and private encrypted artifact checks pass. Unknown merchant expiry stays visible as unknown.</p>
    </section>
  </div>;
}
