"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import styles from "./source-coverage.module.css";

type CoverageSource = { sourceAccountId: string; amazonAccountLabel: string };
type CoverageArchive = { artifactId: string; capturedAt: string; importBatchId: string };
type CoverageReport = {
  coverageRef: string; sourceAccountId: string; inventoryArtifactId: string; startDate: string; endDate: string;
  expectedCount: number; importedCount: number; missingCount: number; unexpectedCount: number;
  unresolvedOrderCount: number; inventoryState: "matched" | "gaps" | "unverified"; sourceCoverage: "unknown"; createdAt: string;
};
type CoverageDetail = CoverageReport & { details: {
  missingOrderIds: string[] | null; unexpectedOrderIds: string[] | null; unresolvedOrderIds: string[];
  unresolvedImportedCount: number; unresolvedExpectedCount: number;
}; };
type SourceState = "connected" | "waiting_for_first_read" | "stale" | "error" | "reauthorization_required" | "pending" | "revoked" | "consent_revoked" | "disabled" | "oauth_unconfigured" | "not_connected";
type MailboxSource = {
  sourceAccountId: string; label: string; status: SourceState; lastAttemptAt: string | null; lastSuccessfulReadAt: string | null;
  purchaseReviews: "on" | "off"; automaticEventObservations: "on" | "off"; coverage: "unknown";
  importInventory: { messageCount: number; failedCount: number; latestImportedAt: string | null };
};
type MailboxProvider = {
  provider: "google-gmail" | "microsoft-graph-outlook"; label: "Gmail" | "Outlook"; configured: boolean;
  status: "connected" | "attention" | "not_connected" | "oauth_unconfigured"; scope: string; setupHref: string;
  sources: MailboxSource[]; coverage: "unknown";
};
type Workspace = { providers: MailboxProvider[]; providerAccess: "account_holder_only"; sources: CoverageSource[]; archives: CoverageArchive[]; reports: CoverageReport[]; sourceCoverage: "unknown" };

function localDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "Date unavailable" : new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}

function periodDate(value: string) {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.valueOf()) ? "Date unavailable" : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(date);
}

function stateLabel(state: CoverageReport["inventoryState"]) {
  if (state === "matched") return "Inventory matches";
  if (state === "gaps") return "Differences found";
  return "Needs review";
}

function sourceStateLabel(state: SourceState) {
  const labels: Record<SourceState, string> = {
    connected: "Connected", waiting_for_first_read: "Waiting for first read", stale: "Stale · 24h+",
    error: "Read error", reauthorization_required: "Reconnect required", pending: "Authorization pending",
    revoked: "Revoked", consent_revoked: "Consent revoked", disabled: "Disabled",
    oauth_unconfigured: "OAuth not configured", not_connected: "Not connected",
  };
  return labels[state];
}

function sourceTimestamp(value: string | null, empty: string) {
  if (!value) return empty;
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "Date unavailable" : new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium", timeStyle: "short",
  }).format(date);
}

export function SourceCoverage() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [sourceAccountId, setSourceAccountId] = useState("");
  const [inventoryArtifactId, setInventoryArtifactId] = useState("");
  const [sameAccount, setSameAccount] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [detailByRef, setDetailByRef] = useState<Record<string, CoverageDetail>>({});
  const [openDetailRefs, setOpenDetailRefs] = useState<Record<string, boolean>>({});
  const actionIdRef = useRef<string | null>(null);
  const [detailBusyRef, setDetailBusyRef] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/v1/purchases/coverage", { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error === "not_found" ? "Source reconciliation is available to the source owner." : "Source coverage could not be loaded.");
      const next = body as Workspace;
      setWorkspace(next);
      setSourceAccountId((current) => next.sources.some((source) => source.sourceAccountId === current) ? current : next.sources[0]?.sourceAccountId ?? "");
      setInventoryArtifactId((current) => next.archives.some((archive) => archive.artifactId === current) ? current : next.archives[0]?.artifactId ?? "");
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Source coverage could not be loaded.");
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  function revealComparison(coverageRef: string) {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      document.getElementById(`source-coverage-report-${coverageRef}`)?.scrollIntoView({ behavior: "auto", block: "start" });
    }));
  }

  async function reconcile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!sourceAccountId || !inventoryArtifactId || !sameAccount || busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    actionIdRef.current ??= crypto.randomUUID();
    try {
      const response = await fetch("/api/v1/purchases/coverage", {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sourceAccountId, inventoryArtifactId, sameAmazonAccountConfirmed: true, clientActionId: actionIdRef.current }),
      });
      const body = await response.json();
      if (!response.ok) {
        const copy = body.error === "archive_order_dates_unavailable" ? "This archive has no usable order dates, so a period cannot be compared." :
          body.error === "archive_order_inventory_unusable" ? "The archive order references could not be safely reconciled." :
          "The archive could not be compared. Check the source connection and try again.";
        throw new Error(copy);
      }
      setMessage("Comparison saved and added below.");
      actionIdRef.current = null;
      await refresh();
      setDetailByRef((current) => ({ ...current, [body.coverageRef]: body as CoverageDetail }));
      setOpenDetailRefs((current) => ({ ...current, [body.coverageRef]: true }));
      revealComparison(body.coverageRef);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The archive could not be compared.");
    } finally { setBusy(false); }
  }

  async function loadDetail(report: CoverageReport) {
    if (detailByRef[report.coverageRef] || detailBusyRef) return;
    setDetailBusyRef(report.coverageRef);
    setError("");
    try {
      const response = await fetch(`/api/v1/purchases/coverage/${encodeURIComponent(report.coverageRef)}`, { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error("Order differences could not be loaded.");
      setDetailByRef((current) => ({ ...current, [report.coverageRef]: body as CoverageDetail }));
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Order differences could not be loaded."); }
    finally { setDetailBusyRef(""); }
  }

  return <section className={`source-coverage${workspace?.reports.length ? " source-coverage-has-reports" : ""}`} aria-labelledby="source-coverage-title">
    <div className={styles.mailboxRegister} aria-labelledby="mailbox-coverage-title">
      <header className={styles.mailboxHeader}>
        <div><div className="eyebrow">Automatic intake</div><h3 id="mailbox-coverage-title">Mailbox sources</h3></div>
        <span className={styles.coverageUnknown}>Coverage unknown</span>
      </header>
      <p className={styles.mailboxIntro}>Read freshness and indexed message counts describe these mailboxes only. They do not prove every order was received.</p>
      {loading && !workspace ? <p className={styles.mailboxLoading} role="status">Loading private source status…</p> : workspace?.providers?.length ? <div className={styles.providerList}>
        {workspace.providers.map((provider) => <article className={styles.provider} key={provider.provider}>
          <div className={styles.providerHeading}>
            <strong>{provider.label}</strong><span className={styles.providerScope}>{provider.scope}</span>
            <span className={styles.providerState}>{provider.status === "connected" ? "Connected" : provider.status === "attention" ? "Needs attention" : provider.status === "not_connected" ? "Not connected" : "OAuth not configured"}</span>
          </div>
          {provider.sources.length ? <div className={styles.sourceList}>
            {provider.sources.map((source) => <div className={styles.sourceRow} key={source.sourceAccountId}>
              <div className={styles.sourceIdentity}><strong>{source.label}</strong><span className={`${styles.sourceState} ${styles[`state_${source.status}`]}`}>{sourceStateLabel(source.status)}</span></div>
              <div className={styles.sourceFacts}>
                <span><b>Last read</b> {sourceTimestamp(source.lastSuccessfulReadAt, "Never")}</span>
                <span><b>Messages</b> {source.importInventory.messageCount.toLocaleString()} indexed · {source.importInventory.failedCount.toLocaleString()} failed</span>
                <span><b>Automatic order reviews</b> {source.purchaseReviews === "on" ? "On" : "Off"}</span>
                <span><b>Lifecycle event evidence</b> {source.automaticEventObservations === "on" ? "On" : "Off"}</span>
              </div>
              {source.status === "stale" || source.status === "error" || source.status === "reauthorization_required" ? <p className={styles.sourceAction}>Check the worker and reconnect this mailbox if the provider asks for authorization.</p> : null}
              {source.status === "revoked" || source.status === "consent_revoked" || source.status === "disabled" ? <p className={styles.sourceAction}>Reconnect only if this account holder wants this mailbox checked again.</p> : null}
              {source.status === "pending" && <p className={styles.sourceAction}>Finish the account-holder sign-in, or cancel the pending request in Integrations.</p>}
              {source.status === "oauth_unconfigured" && <p className={styles.sourceAction}>This installation needs its provider OAuth settings before mailbox polling can run.</p>}
              {source.status === "waiting_for_first_read" && <p className={styles.sourceAction}>The private worker has not completed a successful read yet.</p>}
            </div>)}
          </div> : <div className={styles.noSource}>
            <p>{provider.configured ? `No ${provider.label} mailbox is connected to this account.` : `${provider.label} OAuth is not configured on this installation.`}</p>
            <a href={provider.setupHref}>{provider.configured ? `Connect ${provider.label}` : `Review ${provider.label} setup`}</a>
          </div>}
          <p className={styles.coverageNote}>{provider.label} coverage remains unknown. {provider.label === "Outlook" ? "Only Inbox messages are checked; archived or deleted mail may be missed." : "Only the approved Gmail search is checked; unsearched mail may be missed."}</p>
        </article>)}
      </div> : workspace?.providerAccess === "account_holder_only" && !workspace.providers?.length ? <p className={styles.privateNotice}>Mailbox connection details are private to each account holder. Sign in as the person who authorized the mailbox to view its status.</p> : null}

      <div className={styles.unsupported}>
        <h4>Not connected as automatic sources</h4>
        <ul>
          <li><strong>Amazon US order history.</strong> No complete US buyer feed is qualified here. Connect mailboxes that receive order messages; a private archive is only a one-time backfill.</li>
          <li><strong>Card issuer activity and benefits.</strong> Optional Plaid sync imports read-only transactions only. It requires host setup and owner verification of an eligible free Trial; never upgrade. Held-card inventory, benefit terms and complete source coverage remain unknown. <Link className={styles.issuerSyncLink} href="/wallet/transactions">Review issuer sync</Link></li>
          <li><strong>Merchant returns, carrier acceptance and posted refunds.</strong> There is no authoritative live feed. Use exact source evidence for owner review; eligibility and deadlines are never inferred.</li>
        </ul>
      </div>
    </div>
    <header className="source-coverage-header">
      <div>
        <div className="eyebrow">Order coverage</div>
        <h2 id="source-coverage-title">Cross-check an Amazon archive</h2>
        <p>Compare a one-time Amazon archive with selected Gmail orders. A match never proves complete retailer history.</p>
      </div>
    </header>

    {workspace?.sources.length && workspace.archives.length ? <form className="source-coverage-form" onSubmit={reconcile}>
      <label>
        Amazon account
        <select value={sourceAccountId} onChange={(event) => { setSourceAccountId(event.target.value); setSameAccount(false); actionIdRef.current = null; }} disabled={loading || busy || !workspace?.sources.length}>
          {workspace?.sources.length ? workspace.sources.map((source) => <option key={source.sourceAccountId} value={source.sourceAccountId}>{source.amazonAccountLabel}</option>) : <option value="">No mapped Gmail account</option>}
        </select>
      </label>
      <label>
        Imported archive
        <select value={inventoryArtifactId} onChange={(event) => { setInventoryArtifactId(event.target.value); setSameAccount(false); actionIdRef.current = null; }} disabled={loading || busy || !workspace?.archives.length}>
          {workspace?.archives.length ? workspace.archives.map((archive) => <option key={archive.artifactId} value={archive.artifactId}>Imported · {localDate(archive.capturedAt)}</option>) : <option value="">No clean archive available</option>}
        </select>
      </label>
      <label className="source-coverage-confirm">
        <input type="checkbox" checked={sameAccount} onChange={(event) => setSameAccount(event.target.checked)} disabled={busy || !sourceAccountId || !inventoryArtifactId} />
        <span>This archive belongs to the selected Amazon account</span>
      </label>
      <button className="button button-primary source-coverage-submit" type="submit" disabled={loading || busy || !sourceAccountId || !inventoryArtifactId || !sameAccount}>
        {busy ? <><span className="coverage-spinner" aria-hidden="true" /> Comparing…</> : "Compare orders"}
      </button>
    </form> : null}

    {!loading && (!workspace?.sources.length || !workspace.archives.length) && <div className="source-coverage-empty">
      <span className="source-coverage-empty-mark" aria-hidden="true">↗</span>
      <div><strong>{!workspace?.sources.length ? "Start the automatic order feed" : "Add a one-time backfill"}</strong>
        <p>{!workspace?.sources.length ? "Connect Gmail and map its Amazon account to compare this one-time archive. Outlook intake is shown above but is not included in this Gmail comparison yet." : "Import the Amazon order archive once to compare its observed history with mapped Gmail orders."}</p>
        <nav className="source-coverage-empty-actions" aria-label="Source setup">
          {!workspace?.sources.length && <a href="/integrations#gmail-connector">Review Gmail setup</a>}
          {!workspace?.archives.length && <a href="/inbox">Import Amazon archive</a>}
        </nav>
      </div>
    </div>}

    {message && <p className="source-coverage-feedback" role="status">{message}</p>}
    {error && <p className="source-coverage-error" role="alert">{error}</p>}
    {loading && <p className="source-coverage-loading" role="status">Loading private sources…</p>}

    {workspace?.reports.length ? <div className="source-coverage-reports" aria-label="Recent archive comparisons">
      <div className="source-coverage-report-heading"><span>Recent comparisons</span><span>Observed inventory</span></div>
      {workspace.reports.map((report) => <article className="source-coverage-report" id={`source-coverage-report-${report.coverageRef}`} key={report.coverageRef}>
        <div className="source-coverage-report-main">
          <div className={`coverage-state coverage-state-${report.inventoryState}`}><span aria-hidden="true" />{stateLabel(report.inventoryState)}</div>
          <div className="source-coverage-report-period">{periodDate(report.startDate)} – {periodDate(report.endDate)}</div>
          <div className="source-coverage-report-counts" aria-label={`${report.missingCount} missing, ${report.unexpectedCount} unexpected, ${report.unresolvedOrderCount} unresolved`}>
            <span><strong>{report.missingCount}</strong> missing</span><span><strong>{report.unexpectedCount}</strong> unexpected</span><span><strong>{report.unresolvedOrderCount}</strong> unresolved</span>
          </div>
        </div>
        <div className="source-coverage-report-actions">
          <time dateTime={report.createdAt}>{localDate(report.createdAt)}</time>
          <button type="button" className="coverage-detail-button" onClick={() => {
            const opening = !openDetailRefs[report.coverageRef];
            setOpenDetailRefs((current) => ({ ...current, [report.coverageRef]: opening }));
            if (opening) void loadDetail(report);
          }} aria-expanded={Boolean(openDetailRefs[report.coverageRef])}>
            {detailBusyRef === report.coverageRef ? "Loading…" : openDetailRefs[report.coverageRef] ? "Hide differences" : "View differences"}
          </button>
        </div>
        {openDetailRefs[report.coverageRef] && detailByRef[report.coverageRef] && <div className="source-coverage-differences">
          {(["missingOrderIds", "unexpectedOrderIds", "unresolvedOrderIds"] as const).map((key) => {
            const ids = detailByRef[report.coverageRef].details[key] ?? [];
            const label = key === "missingOrderIds" ? "In archive, not observed in Gmail" : key === "unexpectedOrderIds" ? "Observed in Gmail, not in archive" : "Date or identity unresolved";
            return <section key={key} aria-label={label}>
              <h3><span>{label}</span><span>{ids.length.toLocaleString()}</span></h3>
              {ids.length ? <pre tabIndex={0}>{ids.join("\n")}</pre> : <p>None in this set.</p>}
            </section>;
          })}
        </div>}
      </article>)}
    </div> : !loading && <div className="source-coverage-first-run">No archive comparisons yet.</div>}
  </section>;
}
