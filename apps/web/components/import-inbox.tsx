"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

type ImportRow = {
  importBatchId: string;
  status: string;
  inputMime: string | null;
  inputSizeBytes: number | null;
  createdAt: string;
  artifactId: string | null;
  scanStatus: string | null;
  contentSha256: string | null;
  retentionState: string | null;
  storageState: string | null;
};

type Mapping = Record<string, string | null> & { dateFormat: "ISO_DATE" | "US_MDY" };
type LinePreview = { orderId: string; itemName: string; amountMinor: number | null; currency: string | null; deliveryDate: string | null; returnDeadline: string | null; unitOrdinal?: number | null; sourceQuantity?: number | null; deliveryStatus?: string; deadlineStatus?: string };
type Preview = { headers: string[]; rowCount: number; mappingRequired?: boolean; saved?: boolean; counts?: { rows?: number; archiveEntries?: number; recognizedFiles?: number; ignoredFiles?: number; orders: number; units: number; unknownFacts: number; staleFacts: number; coverage: string }; preview?: LinePreview[] };

const fields = [
  ["orderId", "Order ID", true], ["itemName", "Item name", true], ["amount", "Line amount", false],
  ["currency", "Currency code", false], ["quantity", "Quantity", false], ["orderDate", "Order date", false],
  ["deliveryDate", "Delivered date", false], ["returnDeadline", "Exact return deadline", false],
] as const;

function formatMinor(amount: number | null, currency: string | null) {
  if (amount === null || !currency) return "Unknown amount";
  const zero = new Set(["BIF", "CLP", "DJF", "GNF", "ISK", "JPY", "KMF", "KRW", "PYG", "RWF", "UGX", "UYI", "VND", "VUV", "XAF", "XOF", "XPF"]);
  const three = new Set(["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"]);
  const exponent = zero.has(currency) ? 0 : three.has(currency) ? 3 : 2;
  const value = BigInt(amount);
  const scale = 10n ** BigInt(exponent);
  const absolute = value < 0n ? -value : value;
  const whole = (absolute / scale).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = exponent ? `.${(absolute % scale).toString().padStart(exponent, "0")}` : "";
  return `${currency} ${value < 0n ? "-" : ""}${whole}${fraction}`;
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) ? date.toLocaleString() : value;
}

function plural(count: number, noun: string) {
  return `${count} ${count === 1 ? noun : `${noun}s`}`;
}

export function ImportInbox() {
  const [imports, setImports] = useState<ImportRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [retentionFeedback, setRetentionFeedback] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [headersByBatch, setHeadersByBatch] = useState<Record<string, string[]>>({});
  const [mappingByBatch, setMappingByBatch] = useState<Record<string, Mapping>>({});
  const [previewByBatch, setPreviewByBatch] = useState<Record<string, Preview>>({});

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/v1/imports", { cache: "no-store", credentials: "same-origin" });
      const body = await response.json();
      if (!response.ok) throw new Error("Could not load the import inbox.");
      setImports(body.imports ?? []);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not load the import inbox."); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setMessage("");
    const form = new FormData(formElement);
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) { setMessage("Choose an Amazon export ZIP or order CSV first."); return; }
    form.set("idempotencyKey", crypto.randomUUID());
    setBusyId("upload");
    try {
      const response = await fetch("/api/v1/imports", { method: "POST", credentials: "same-origin", body: form });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error === "unsupported_content" ? "This file type is not supported yet." : "The file could not be imported.");
      setMessage(body.status === "clean" ? "File encrypted, scanned with local ClamAV, and ready to preview. Source coverage remains unknown." :
        body.status === "failed" ? "File is encrypted and blocked. Local ClamAV is unavailable or its signatures need attention." :
          body.status === "quarantined" ? "The local scanner flagged this file. It cannot be parsed or opened." : "File is encrypted. A clean local scan is required before it can be parsed.");
      formElement.reset();
      await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "The file could not be imported."); }
    finally { setBusyId(null); }
  }

  function setMapping(batchId: string, field: string, value: string) {
    setMappingByBatch((current) => ({ ...current, [batchId]: { ...current[batchId], [field]: value || null } as Mapping }));
  }

  async function inspect(batchId: string) {
    setBusyId(batchId);
    setMessage("");
    try {
      const response = await fetch(`/api/v1/imports/${encodeURIComponent(batchId)}/preview`, {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ mapping: {} }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error("The clean CSV could not be inspected.");
      setHeadersByBatch((current) => ({ ...current, [batchId]: body.headers }));
      setMappingByBatch((current) => ({ ...current, [batchId]: current[batchId] ?? { orderId: null, itemName: null, amount: null, currency: null, quantity: null, orderDate: null, deliveryDate: null, returnDeadline: null, dateFormat: "ISO_DATE" } }));
      setPreviewByBatch((current) => ({ ...current, [batchId]: { headers: body.headers, rowCount: body.rowCount, mappingRequired: true } }));
    } catch (error) { setMessage(error instanceof Error ? error.message : "The clean CSV could not be inspected."); }
    finally { setBusyId(null); }
  }

  async function preview(batchId: string, commit: boolean) {
    setBusyId(batchId);
    setMessage("");
    const mapping = mappingByBatch[batchId];
    try {
      const response = await fetch(`/api/v1/imports/${encodeURIComponent(batchId)}/preview`, {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ mapping, commit }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error === "order_id_and_item_name_mapping_required" ? "Map the order ID and item name columns first." : "The CSV could not be mapped. Check the selected columns and date format.");
      if (commit) {
        setMessage(`Created an owner review with ${body.counts.units} item unit${body.counts.units === 1 ? "" : "s"}. No merchant action was taken.`);
        setPreviewByBatch((current) => ({ ...current, [batchId]: { ...current[batchId], ...body, saved: true } }));
        await refresh();
      } else setPreviewByBatch((current) => ({ ...current, [batchId]: body }));
    } catch (error) { setMessage(error instanceof Error ? error.message : "The CSV could not be mapped."); }
    finally { setBusyId(null); }
  }

  async function previewAmazonArchive(batchId: string, commit: boolean) {
    setBusyId(batchId);
    setMessage("");
    try {
      const response = await fetch(`/api/v1/imports/${encodeURIComponent(batchId)}/preview`, {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ commit }),
      });
      const body = await response.json();
      if (!response.ok) {
        const codes: Record<string, string> = {
          amazon_export_orders_unrecognized: "The archive was readable, but no supported Amazon order rows were found. Nothing was added.",
          amazon_export_order_file_not_found: "No supported order history JSON or CSV file was found in this archive.",
          artifact_not_scanned_clean: "A clean local malware scan is required before the archive can be read.",
        };
        throw new Error(codes[body.error] ?? "The Amazon archive could not be read safely.");
      }
      setPreviewByBatch((current) => ({ ...current, [batchId]: { ...body, saved: commit } }));
      if (commit) {
        setMessage(`Created an owner review with ${plural(body.counts.units, "item observation")} from ${plural(body.counts.orders, "order")}. Eligibility, deadlines and coverage remain unverified or unknown; no merchant action was taken.`);
        await refresh();
      } else {
        setMessage(`Found ${plural(body.counts.orders, "order")} and ${plural(body.counts.units, "item observation")} across ${plural(body.counts.recognizedFiles, "supported file")}. Review before saving.`);
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : "The Amazon archive could not be read safely."); }
    finally { setBusyId(null); }
  }

  async function retryScan(batchId: string) {
    setBusyId(batchId);
    setMessage("");
    try {
      const response = await fetch(`/api/v1/imports/${encodeURIComponent(batchId)}/scan`, { method: "POST", credentials: "same-origin" });
      const body = await response.json();
      if (!response.ok) throw new Error("Local scan could not run. Check the owner runbook and scanner installation.");
      setMessage(body.status === "clean" ? "Local scan passed. Import coverage is still unknown." : body.status === "quarantined" ? "The file was quarantined by the local scanner." : "The file remains blocked because a complete clean scan was unavailable.");
      await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Local scan could not run."); }
    finally { setBusyId(null); }
  }

  async function changeSourceRetention(item: ImportRow, action: "retain" | "activate" | "delete") {
    if (!item.artifactId) return;
    setBusyId(item.importBatchId);
    setMessage("");
    try {
      const response = await fetch(`/api/v1/artifacts/${encodeURIComponent(item.artifactId)}/retention`, {
        method: "PATCH", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error === "deleted_source_cannot_be_restored"
        ? "Deleted source bytes cannot be restored from this screen."
        : "Source retention could not be changed.");
      setConfirmDeleteId(null);
      setMessage("");
      setRetentionFeedback((current) => ({ ...current, [item.artifactId!]: action === "delete"
        ? body.storageState === "deleted" ? "Removed from this installation; older backups still contain encrypted copies." : "Reads are blocked; the worker will retry source removal."
        : action === "retain" ? "Source marked retained; its snapshot and fingerprint are unchanged."
          : "Source returned to active retention; its snapshot and fingerprint are unchanged." }));
      await refresh();
    } catch (error) {
      setRetentionFeedback((current) => ({ ...current, [item.artifactId!]: error instanceof Error ? error.message : "Source retention could not be changed." }));
    } finally { setBusyId(null); }
  }

  return <div className="grid inbox-layout">
    <section className="source-intake-priority" aria-labelledby="automatic-intake-title">
      <div className="eyebrow">AUTOMATIC INTAKE</div>
      <div className="source-intake-copy">
        <h2 id="automatic-intake-title">Automate order and return email</h2>
        <p>Connect a Gmail or Outlook account. A private worker checks supported order, delivery, return, refund, and carrier-receipt messages. Email is incomplete, so source coverage, exact deadlines, and eligibility stay unknown until evidence confirms them.</p>
      </div>
      <a className="button button-primary" href="/integrations">Connect an inbox</a>
    </section>

    <details className="archive-backfill" id="archive-backfill">
      <summary>One-time archive backfill</summary>
      <p>Use an Amazon export ZIP or CSV for history outside the authorized mailbox search. Family OS never asks for retailer passwords, and a file cannot prove the archive is complete.</p>
      <form className="workspace-form" onSubmit={upload}>
        <label htmlFor="order-file">Amazon export ZIP or order CSV</label>
        <input id="order-file" name="file" type="file" accept=".zip,application/zip,.csv,text/csv" required />
        <button className="button button-primary" type="submit" disabled={busyId === "upload"}>{busyId === "upload" ? "Encrypting and scanning…" : "Upload private order file"}</button>
      </form>
      <div className="callout"><span aria-hidden="true">i</span><span><strong>Private by default.</strong> The file stays encrypted at rest. Parsing is blocked until the local malware scan passes. History does not establish delivery, return eligibility, exact deadlines, or drop-off authorization.</span></div>
      {message && <p className="form-message" role="status" aria-live="polite">{message}</p>}
    </details>

    <section className="archive-history" aria-labelledby="archive-history-title">
      <div className="section-heading"><h2 id="archive-history-title">Archive history</h2><button className="button" type="button" onClick={() => void refresh()}>Refresh</button></div>
      {loading ? <p role="status">Loading imports…</p> : imports.length === 0 ? <div className="import-history-empty" data-testid="empty-import-history"><p>No archive files yet.</p></div> :
        <div className="import-list">{imports.map((item) => {
          const previewState = previewByBatch[item.importBatchId];
          const headers = headersByBatch[item.importBatchId] ?? [];
          const mapping = mappingByBatch[item.importBatchId];
          const sourceHash = item.contentSha256 ?? "";
          const retentionLabel = item.retentionState === "owner_deleted"
            ? item.storageState === "deleted" ? "Removed" : "Removal pending"
            : item.retentionState === "retained" ? "Retained" : "Active";
          return <article className="import-card" key={item.importBatchId}>
            <div className="import-card-header"><div><strong>{item.inputMime === "application/zip" ? "Amazon order archive" : item.inputMime === "text/csv" ? "Order CSV" : "Source file"}</strong><div className="muted-small">Imported {formatDate(item.createdAt)} · {item.inputSizeBytes ?? 0} bytes</div></div>
              <span className={`state-chip state-${item.scanStatus ?? "unknown"}`}>{item.scanStatus ?? "unknown"}</span></div>
            <div className="import-provenance muted-small">
              {sourceHash ? <details className="import-hash"><summary><span>SHA-256</span><code>{sourceHash.slice(0, 8)}…{sourceHash.slice(-6)}</code><span className="import-hash-hint"><span className="hint-closed">Show full hash</span><span className="hint-open">Hide full hash</span></span></summary><code className="import-hash-full">{sourceHash}</code></details> : <span>SHA-256 unavailable</span>}
            </div>
            {item.artifactId && <details className="source-retention">
              <summary>Source file and retention <span>{retentionLabel}</span></summary>
              <div className="source-retention-body">
                {retentionFeedback[item.artifactId] && <p className="form-message source-retention-feedback" role="status" aria-live="polite">{retentionFeedback[item.artifactId]}</p>}
                {item.retentionState === "owner_deleted" ? item.storageState === "deleted"
                  ? !retentionFeedback[item.artifactId] && <p>The encrypted source file is removed from this installation. Its checksum and provenance remain immutable; older backups may still contain a copy.</p>
                  : !retentionFeedback[item.artifactId] && <p>Source access is blocked. The private worker will retry file removal when storage is available.</p> : <>
                  <div className="source-retention-actions">
                    {item.retentionState === "retained"
                      ? <button className="button" type="button" disabled={busyId === item.importBatchId} onClick={() => void changeSourceRetention(item, "activate")}>Return to active</button>
                      : <button className="button" type="button" disabled={busyId === item.importBatchId} onClick={() => void changeSourceRetention(item, "retain")}>Retain source</button>}
                    {confirmDeleteId === item.artifactId ? <div className="source-delete-confirm" role="group" aria-label="Confirm source removal">
                      <span>Remove from app storage? Earlier backups keep an encrypted copy. Delete them separately or reapply removal after restore.</span>
                      <button className="button button-danger" type="button" disabled={busyId === item.importBatchId} onClick={() => void changeSourceRetention(item, "delete")}>Confirm removal</button>
                      <button className="button button-quiet" type="button" onClick={() => setConfirmDeleteId(null)}>Cancel</button>
                    </div> : <button className="button button-quiet" type="button" disabled={busyId === item.importBatchId} onClick={() => setConfirmDeleteId(item.artifactId)}>Remove source file</button>}
                  </div>
                  <p className="muted-small">Retention history is append-only. Removal locks the file immediately, then the worker clears it from active storage; earlier offline backups keep their encrypted copy.</p>
                </>}
              </div>
            </details>}
            {item.retentionState !== "owner_deleted" && item.scanStatus === "failed" && <button className="button" type="button" disabled={busyId === item.importBatchId} onClick={() => void retryScan(item.importBatchId)}>{busyId === item.importBatchId ? "Scanning…" : "Retry local scan"}</button>}
            {item.retentionState !== "owner_deleted" && item.scanStatus === "pending" && <button className="button" type="button" disabled={busyId === item.importBatchId} onClick={() => void retryScan(item.importBatchId)}>{busyId === item.importBatchId ? "Scanning…" : "Scan with local ClamAV"}</button>}
            {item.retentionState !== "owner_deleted" && item.scanStatus === "clean" && item.inputMime === "application/zip" && <button className="button" type="button" disabled={busyId === item.importBatchId} onClick={() => void previewAmazonArchive(item.importBatchId, false)}>{busyId === item.importBatchId ? "Reading order archive…" : "Preview Amazon orders"}</button>}
            {item.retentionState !== "owner_deleted" && item.scanStatus === "clean" && item.inputMime === "text/csv" && !headers.length && <button className="button" type="button" disabled={busyId === item.importBatchId} onClick={() => void inspect(item.importBatchId)}>{busyId === item.importBatchId ? "Inspecting…" : "Map CSV columns"}</button>}
            {headers.length > 0 && mapping && <div className="mapping-panel">
              <div className="mapping-grid">{fields.map(([field, label, required]) => <label key={field}>{label}{required ? " *" : ""}<select value={mapping[field] ?? ""} onChange={(event) => setMapping(item.importBatchId, field, event.target.value)}><option value="">Unknown / not mapped</option>{headers.map((header) => <option key={header} value={header}>{header}</option>)}</select></label>)}</div>
              <label className="date-format">Date format<select value={mapping.dateFormat} onChange={(event) => setMapping(item.importBatchId, "dateFormat", event.target.value)}><option value="ISO_DATE">YYYY-MM-DD</option><option value="US_MDY">MM/DD/YYYY</option></select></label>
              <div className="button-row"><button className="button" type="button" disabled={busyId === item.importBatchId} onClick={() => void preview(item.importBatchId, false)}>{busyId === item.importBatchId ? "Reading…" : "Preview mapped items"}</button>
                {previewState?.counts && !previewState.saved && <button className="button button-primary" type="button" disabled={busyId === item.importBatchId} onClick={() => void preview(item.importBatchId, true)}>Create owner review</button>}</div>
            </div>}
            {previewState?.counts && <div className="preview-summary">
              <strong>{plural(previewState.counts.orders, "order")} · {plural(previewState.counts.units, "item observation")}</strong>
              <span>{previewState.counts.unknownFacts} unknown facts · source coverage unknown</span>
              {previewState.counts.recognizedFiles !== undefined && <span>{previewState.counts.recognizedFiles} supported files read · {previewState.counts.ignoredFiles ?? 0} unrelated files ignored</span>}
              <div className="table-scroll import-preview-desktop"><table><thead><tr><th>Order</th><th>Item</th><th>Amount</th><th>Delivered</th><th>Return deadline</th></tr></thead><tbody>{previewState.preview?.slice(0, 20).map((line, index) => <tr key={`${line.orderId}-${index}`}><td>{line.orderId}</td><td>{line.itemName}</td><td>{formatMinor(line.amountMinor, line.currency)}</td><td>{line.deliveryDate ?? "Unknown"}</td><td>{line.returnDeadline ?? "Unknown"}</td></tr>)}</tbody></table></div>
              <div className="import-preview-mobile">{previewState.preview?.slice(0, 20).map((line, index) => <article className="import-preview-mobile-row" key={`${line.orderId}-${index}`}>
                <div className="import-preview-identity"><strong>{line.itemName}</strong>{line.unitOrdinal && line.sourceQuantity && <span className="import-preview-unit">Unit {line.unitOrdinal} of {line.sourceQuantity}</span>}</div>
                <div className="import-preview-order"><span>Order</span><code>{line.orderId}</code></div>
                <dl><div><dt>Amount</dt><dd>{formatMinor(line.amountMinor, line.currency)}</dd></div><div><dt>Delivered</dt><dd>{line.deliveryDate ?? "Unknown"}</dd></div><div className="import-preview-wide"><dt>Return deadline</dt><dd>{line.returnDeadline ?? "Unknown"}</dd></div></dl>
              </article>)}</div>
              {previewState.saved && <span className="preview-saved">Owner review saved</span>}
              {item.inputMime === "application/zip" && !previewState.saved && <button className="button button-primary" type="button" disabled={busyId === item.importBatchId} onClick={() => void previewAmazonArchive(item.importBatchId, true)}>{busyId === item.importBatchId ? "Saving owner review…" : "Create owner review"}</button>}
            </div>}
          </article>;
        })}</div>}
    </section>
  </div>;
}
