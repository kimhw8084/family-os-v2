"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import Link from "next/link";

type Expectation = {
  id: string;
  returnAllocationId: string;
  tenderKind: string;
  tenderId: string | null;
  currency: string;
  expectedGrossMinor: number | null;
  confirmedDeductionMinor: number | null;
  merchantReturnId: string | null;
  processingDeadline: { state: string; date: string | null; reason: string | null };
};
type Observation = {
  id: string;
  expectationRef: string;
  kind: string;
  amountMinor: number | null;
  currency: string;
  occurredAt: string | null;
  occurredOn: string | null;
  sourceIdentityState: string;
  reversalOfObservationId: string | null;
  recordVersion: number;
};
type RefundWorkspaceData = {
  expectations: Expectation[];
  observations: Observation[];
  allocations: Array<{ id: string; expectationId: string; observationId: string; amountMinor: number; currency: string }>;
  reconciliation: { expectations: Array<{ expectationId: string; state: string; expectedNetMinor: number | null; postedNetMinor: number; unresolvedMinor: number | null; overPostedMinor: number; tenderKind: string; currency: string }>; duplicateSourceTransactions: string[]; exceptions: string[] };
  matches: Array<{ expectationId: string; observationId: string; confidence: string; reasons: string[]; autoConfirm: false }>;
  unknownFacts: Array<{ expectationRef: string; refundTiming: string; reason: string }>;
  sourceCoverage: string;
  evidenceStatus: string;
  externalActionsSubmitted: false;
};
type ReturnWorkspaceData = {
  intents: Array<{ intentRef: string; itemRef: string; itemObservation: { itemName?: unknown }; returnCase: { caseRef: string } | null }>;
  evidenceArtifacts: Array<{ artifactId: string; mimeType: string; scanStatus: string; retentionState: string; capturedAt: string }>;
};

function minorUnits(value: FormDataEntryValue | null): number | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const match = /^(0|[1-9]\d*)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) throw new Error("Enter a nonnegative amount with up to two decimal places.");
  const digits = BigInt(match[1]!) * 100n + BigInt((match[2] ?? "").padEnd(2, "0"));
  if (digits > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Amount is too large.");
  return Number(digits);
}

function newActionId() { return crypto.randomUUID().replaceAll("-", ""); }
function coverageLabel(value: string | undefined) {
  if (value === "owner_reported_only") return "Owner reports only";
  if (value === "owner_entered_only") return "Owner entered only";
  if (!value || value === "unknown") return "Unknown";
  return value.replaceAll("_", " ");
}
function displayItemName(value: unknown, fallback: string): string {
  if (typeof value === "string" && value.trim()) return value;
  if (value && typeof value === "object" && "value" in value) {
    const observed = (value as { value?: unknown }).value;
    if (typeof observed === "string" && observed.trim()) return observed;
  }
  return fallback;
}
function displayMoney(value: number | null, currency: string) {
  if (value === null) return "Unknown";
  const cents = BigInt(value);
  const absolute = cents < 0n ? -cents : cents;
  const amount = `${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
  return `${currency} ${cents < 0n ? "−" : ""}${amount}`;
}

export function RefundsWorkspace() {
  const [data, setData] = useState<RefundWorkspaceData | null>(null);
  const [returns, setReturns] = useState<ReturnWorkspaceData | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const refresh = useCallback(async () => {
    const [refundResponse, returnResponse] = await Promise.all([
      fetch("/api/v1/purchases/refunds", { cache: "no-store" }),
      fetch("/api/v1/purchases/returns", { cache: "no-store" }),
    ]);
    if (!refundResponse.ok || !returnResponse.ok) throw new Error("Private purchase data is unavailable. Sign in again or retry.");
    setData(await refundResponse.json() as RefundWorkspaceData);
    setReturns(await returnResponse.json() as ReturnWorkspaceData);
  }, []);

  useEffect(() => { refresh().catch((error) => setMessage(error.message)); }, [refresh]);

  async function submit(event: FormEvent<HTMLFormElement>, endpoint: string, body: (form: FormData) => Record<string, unknown>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body(new FormData(formElement))),
      });
      if (!response.ok) throw new Error(response.status === 409 ? "This refund changed in another session. Reload and review it." : "The refund update could not be saved. Check the entered values and evidence.");
      await refresh();
      setMessage("Saved as an owner report. Nothing was submitted to a merchant or issuer.");
      formElement.reset();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Refund update failed."); }
    finally { setBusy(false); }
  }

  const cleanEvidence = (returns?.evidenceArtifacts ?? []).filter((item) => item.scanStatus === "clean" && item.retentionState === "active" && ["application/pdf", "image/png", "image/jpeg"].includes(item.mimeType));
  const openCases = (returns?.intents ?? []).filter((intent) => intent.returnCase);
  const postedObservations = (data?.observations ?? []).filter((item) => item.kind === "financial_posted");

  return <div className="content">
    <header className="page-heading">
      <div><div className="eyebrow">Purchases · Private</div><h1>Refunds</h1><p>Match owner-reported refunds to completed returns.</p></div>
    </header>

    {message ? <p className="form-message" role="status" aria-live="polite">{message}</p> : null}
    <div className="callout"><span aria-hidden="true">i</span><div><strong>No merchant or issuer actions are submitted.</strong> A bank posting does not complete a physical return.</div></div>
    <p className="status-line"><span className="status-mark" aria-hidden="true" /><span>Source coverage: <strong>{coverageLabel(data?.sourceCoverage)}</strong>. Refund and return feeds are not connected; imported evidence stays owner-scoped.</span></p>

    <section className="grid page-content-grid" aria-label="Refund reporting tools">
      <article className="card section-card span-6" id="record-expected-refund">
        <h2>Expected refund</h2>
        <p>Set an amount only when supported. No default refund window is assumed.</p>
        {returns === null ? <p className="refund-prerequisite" role="status">Loading current return cases…</p> : openCases.length === 0 ? <div className="refund-prerequisite">
          <p><strong>{returns.intents.length === 0 ? "No return case yet." : "Finish return setup first."}</strong> {returns.intents.length === 0
            ? "Choose an exact order item and confirm its return before recording a refund."
            : "Confirm a merchant-presented return method before recording a refund."}</p>
          <Link className="button" href={returns.intents.length === 0 ? "/orders" : "/returns"}>{returns.intents.length === 0 ? "Review orders" : "Finish return setup"}</Link>
        </div> : <form className="workspace-form" onSubmit={(event) => submit(event, "/api/v1/purchases/refunds/expectations", (form) => ({
          caseRef: String(form.get("caseRef") ?? ""), clientActionId: newActionId(), tenderKind: String(form.get("tenderKind") ?? "unknown"),
          tenderId: String(form.get("tenderId") ?? "").trim() || null, currency: String(form.get("currency") ?? "").trim().toUpperCase(),
          expectedGrossMinor: minorUnits(form.get("expectedGross")), confirmedDeductionMinor: minorUnits(form.get("deduction")),
          merchantReturnId: String(form.get("merchantReturnId") ?? "").trim() || null,
          sourceTransactionId: String(form.get("originalPurchaseRef") ?? "").trim() || null,
          originalPurchaseActivityRef: String(form.get("originalBonusPurchaseRef") ?? "").trim() || null,
          sourceEvidenceRef: String(form.get("sourceEvidenceRef") ?? "").trim() || null,
        }))}>
          <label>Return case<select name="caseRef" required defaultValue=""><option value="" disabled>Select a current return</option>{openCases.map((item) => <option key={item.returnCase!.caseRef} value={item.returnCase!.caseRef}>{displayItemName(item.itemObservation.itemName, item.itemRef)} · {item.returnCase!.caseRef.slice(0, 8)}</option>)}</select></label>
          <label>Tender kind<select name="tenderKind" defaultValue="unknown"><option value="unknown">Unknown</option><option value="cash_card">Cash card</option><option value="cash">Cash</option><option value="store_credit">Store credit</option><option value="gift_balance">Gift balance</option><option value="promotional_balance">Promotional balance</option><option value="other_non_cash">Other noncash</option></select></label>
          <label>Currency (ISO 4217)<input name="currency" required maxLength={3} pattern="[A-Za-z]{3}" autoComplete="off" placeholder="USD" /></label>
          <label>Tender reference, if known<input name="tenderId" maxLength={180} autoComplete="off" /></label>
          <label>Expected gross amount<input name="expectedGross" inputMode="decimal" placeholder="Blank if unknown" /></label>
          <label>Confirmed deduction<input name="deduction" inputMode="decimal" placeholder="Blank if unknown" /></label>
          <label>Merchant return reference<input name="merchantReturnId" maxLength={180} autoComplete="off" /></label>
          <label>Original purchase source reference<input name="originalPurchaseRef" maxLength={180} autoComplete="off" /></label>
          <label>Linked wallet bonus purchase activity reference<input name="originalBonusPurchaseRef" maxLength={180} autoComplete="off" placeholder="Owner supplied; validated only by wallet integration" /></label>
          <label>Private supporting evidence<select name="sourceEvidenceRef" defaultValue=""><option value="">No supporting file</option>{cleanEvidence.map((item) => <option key={item.artifactId} value={item.artifactId}>{item.mimeType} · {item.artifactId.slice(0, 8)}</option>)}</select></label>
          <button className="button button-primary" disabled={busy || openCases.length === 0}>{busy ? "Saving…" : "Save expectation"}</button>
        </form>}
      </article>

      {data !== null && data.expectations.length > 0 && <article className="card section-card span-6" id="report-refund-event">
        <h2>Report refund event</h2>
        <p>Merchant notices, pending credits, posted funds, reversals, and disputes are separate. Source identity and occurrence date may remain unknown.</p>
        {!data ? <p className="refund-prerequisite" role="status">Loading refund expectations…</p> : data.expectations.length === 0 ? <div className="refund-prerequisite">
          <p><strong>Save a refund expectation first.</strong> Refund events need an exact owner-reported return to attach to.</p>
          <a className="button" href="#record-expected-refund">Open refund setup</a>
        </div> : <form className="workspace-form" onSubmit={(event) => submit(event, "/api/v1/purchases/refunds/observations", (form) => ({
          expectationRef: String(form.get("expectationRef") ?? ""), clientActionId: newActionId(), kind: String(form.get("kind") ?? "merchant_issued"),
          amountMinor: minorUnits(form.get("amount")), currency: String(form.get("currency") ?? "").trim().toUpperCase(),
          occurredOn: String(form.get("occurredOn") ?? "").trim() || null,
          occurredTimezone: String(form.get("occurredTimezone") ?? "").trim() || null,
          sourceId: String(form.get("sourceId") ?? "").trim() || null,
          sourceAccountId: String(form.get("sourceAccountId") ?? "").trim() || null,
          sourceTransactionId: String(form.get("sourceTransactionId") ?? "").trim() || null,
          merchantReturnId: String(form.get("merchantReturnId") ?? "").trim() || null,
          tenderId: String(form.get("tenderId") ?? "").trim() || null,
          reversalOfObservationRef: String(form.get("reversalOfObservationRef") ?? "").trim() || null,
          sourceEvidenceRef: String(form.get("sourceEvidenceRef") ?? "").trim() || null,
        }))}>
          <label>Refund expectation<select name="expectationRef" required defaultValue="">{(data?.expectations ?? []).map((item) => <option key={item.id} value={item.id}>{item.currency} · {displayMoney(item.expectedGrossMinor, item.currency)} · {item.id.slice(0, 8)}</option>)}</select></label>
          <label>Event kind<select name="kind" defaultValue="merchant_issued"><option value="merchant_issued">Merchant issued</option><option value="pending_financial">Pending financial</option><option value="financial_posted">Financial posted</option><option value="reversed">Reversed</option><option value="disputed">Disputed</option></select></label>
          <label>Amount<input name="amount" inputMode="decimal" placeholder="Blank if unknown" /></label>
          <label>Currency (ISO 4217)<input name="currency" required maxLength={3} pattern="[A-Za-z]{3}" autoComplete="off" placeholder="USD" /></label>
          <label>Occurrence date<input name="occurredOn" type="date" /></label>
          <label>Timezone for date-only value<input name="occurredTimezone" maxLength={100} autoComplete="off" placeholder="Leave blank when unknown" /></label>
          <label>Source ID, if known<input name="sourceId" maxLength={180} autoComplete="off" /></label>
          <label>Source account reference, if known<input name="sourceAccountId" maxLength={180} autoComplete="off" /></label>
          <label>Source transaction reference, if known<input name="sourceTransactionId" maxLength={180} autoComplete="off" /></label>
          <label>Merchant return reference<input name="merchantReturnId" maxLength={180} autoComplete="off" /></label>
          <label>Tender reference<input name="tenderId" maxLength={180} autoComplete="off" /></label>
          <label>Original observation reference for reversal<input name="reversalOfObservationRef" maxLength={36} autoComplete="off" /></label>
          <label>Private source evidence<select name="sourceEvidenceRef" defaultValue=""><option value="">No evidence attached</option>{cleanEvidence.map((item) => <option key={item.artifactId} value={item.artifactId}>{item.mimeType} · {item.artifactId.slice(0, 8)}</option>)}</select></label>
          <button className="button button-primary" disabled={busy || !data?.expectations.length}>{busy ? "Saving…" : "Save refund event"}</button>
        </form>}
      </article>}

      {data !== null && data.expectations.length > 0 && <article className="card section-card span-12" id="confirm-refund-allocation">
        <h2>Confirm a posted refund allocation</h2>
        <p>Only imported, clean owner evidence can support an allocation. This links a posted observation to one expected refund; no amount is counted twice.</p>
        {!data ? <p className="refund-prerequisite" role="status">Loading refund evidence…</p> : data.expectations.length === 0 ? <div className="refund-prerequisite">
          <p><strong>No refund to allocate yet.</strong> Create an expectation, then add a posted refund event and its clean source evidence.</p>
          <a className="button" href="#record-expected-refund">Open refund setup</a>
        </div> : postedObservations.length === 0 || cleanEvidence.length === 0 ? <div className="refund-prerequisite">
          <p><strong>Allocation needs a posted refund and clean evidence.</strong> An owner notice or pending credit is not received money.</p>
          <div className="refund-prerequisite-actions">
            {postedObservations.length === 0 && <a className="button" href="#report-refund-event">Record posted refund</a>}
            {cleanEvidence.length === 0 && <Link className="button" href="/inbox">Import private evidence</Link>}
          </div>
        </div> : <form className="workspace-form" onSubmit={(event) => submit(event, "/api/v1/purchases/refunds/allocations", (form) => {
          const observationRef = String(form.get("observationRef") ?? "");
          const observation = postedObservations.find((item) => item.id === observationRef);
          return {
            expectationRef: String(form.get("expectationRef") ?? ""), observationRef, expectedVersion: observation?.recordVersion,
            clientActionId: newActionId(), amountMinor: minorUnits(form.get("amount")), currency: String(form.get("currency") ?? "").trim().toUpperCase(),
            matchBasis: String(form.get("matchBasis") ?? "owner_confirmed"), confirmedByOwner: form.get("confirmedByOwner") === "on",
            evidenceArtifactRef: String(form.get("evidenceArtifactRef") ?? ""),
          };
        })}>
          <label>Expectation<select name="expectationRef" required defaultValue="">{(data?.expectations ?? []).map((item) => <option key={item.id} value={item.id}>{displayMoney(item.expectedGrossMinor, item.currency)} expected · {item.id.slice(0, 8)}</option>)}</select></label>
          <label>Posted observation<select name="observationRef" required defaultValue="">{postedObservations.map((item) => <option key={item.id} value={item.id}>{displayMoney(item.amountMinor, item.currency)} · {item.id.slice(0, 8)}</option>)}</select></label>
          <label>Allocation amount<input name="amount" required inputMode="decimal" /></label>
          <label>Currency (ISO 4217)<input name="currency" required maxLength={3} pattern="[A-Za-z]{3}" autoComplete="off" placeholder="USD" /></label>
          <label>Match basis<select name="matchBasis" defaultValue="owner_confirmed"><option value="owner_confirmed">Owner confirmed</option><option value="exact_source_reference">Exact source reference</option><option value="merchant_return_id">Merchant return reference</option></select></label>
          <label>Proof of allocation<select name="evidenceArtifactRef" required defaultValue=""><option value="" disabled>Select imported evidence</option>{cleanEvidence.map((item) => <option key={item.artifactId} value={item.artifactId}>{item.mimeType} · {item.artifactId.slice(0, 8)}</option>)}</select></label>
          <label className="share-consent"><input type="checkbox" name="confirmedByOwner" required /> I reviewed the evidence and confirm this amount belongs to this refund expectation.</label>
          <button className="button button-primary" disabled={busy || !postedObservations.length || !cleanEvidence.length}>{busy ? "Saving…" : "Confirm allocation"}</button>
        </form>}
      </article>}
    </section>

    {data && (data.expectations.length > 0 || data.reconciliation.exceptions.length > 0 || data.reconciliation.duplicateSourceTransactions.length > 0) && <section className="grid page-content-grid" aria-label="Refund reconciliation">
      <article className="card section-card span-12"><div className="section-heading"><h2>Refund reconciliation</h2><span className="state-chip">{coverageLabel(data?.sourceCoverage)}</span></div>
        <div className="table-scroll"><table className="preview-summary"><thead><tr><th>Expectation</th><th>State</th><th>Expected net</th><th>Posted</th><th>Unresolved</th><th>Tender</th><th>Timing</th></tr></thead>
          <tbody>{(data?.reconciliation.expectations ?? []).map((result) => <tr key={result.expectationId}><td>{result.expectationId.slice(0, 8)}</td><td>{result.state}</td><td>{displayMoney(result.expectedNetMinor, result.currency)}</td><td>{displayMoney(result.postedNetMinor, result.currency)}</td><td>{displayMoney(result.unresolvedMinor, result.currency)}</td><td>{result.tenderKind}</td><td>Unknown</td></tr>)}</tbody>
        </table></div>
        {(data?.reconciliation.expectations.length ?? 0) === 0 ? <p className="empty-copy">No refund expectations have been reported.</p> : null}
        <p className="muted-small">Duplicate source identities: {data?.reconciliation.duplicateSourceTransactions.length ?? 0}. Reconciliation exceptions: {data?.reconciliation.exceptions.length ?? 0}. Any listed duplicate or conflict must be reviewed before funds are counted.</p>
      </article>
      {data !== null && data.observations.length > 0 && <article className="card section-card span-6"><h2>Reported refund events</h2><ul className="step-list">{data.observations.map((item) => <li className="step" key={item.id}><span className="step-number">•</span><span><strong>{item.kind}</strong> · {displayMoney(item.amountMinor, item.currency)} · {item.occurredAt ?? item.occurredOn ?? "Date unknown"}<br /><span className="muted-small">Evidence owner-reported; source identity {item.sourceIdentityState}; record {item.id.slice(0, 8)}</span></span></li>)}</ul></article>}
      {data !== null && data.matches.length > 0 && <article className="card section-card span-6"><h2>Possible matches</h2><ul className="step-list">{data.matches.map((match) => <li className="step" key={`${match.expectationId}:${match.observationId}`}><span className="step-number">?</span><span>{match.confidence} · {match.reasons.join(", ")}<br /><strong>Owner confirmation required</strong></span></li>)}</ul></article>}
    </section>}
  </div>;
}
