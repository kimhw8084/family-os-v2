"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import styles from "./household-overview.module.css";

type Resource<T> = { state: "loading" } | { state: "ready"; value: T } | { state: "error" };
type Deadline = { dateKind?: string; localDate?: string | null; instantUtc?: string | null; status?: string };
type Action = {
  actionId: string;
  title: string;
  state: string;
  deadline?: Deadline;
  workflowHref?: string;
  workflowLabel?: string;
  purchaseItemRef?: string;
};
type WalletRecord = { recordRef: string; status: string; data: Record<string, unknown> };
type Connector = { status?: string; lastSuccessfulReadAt?: string | null; last_successful_read_at?: string | null };
type SourcePayload = { connectors: Connector[] };
type CardPage = { records: WalletRecord[]; nextCursor: string | null };

async function readObject(path: string): Promise<Record<string, unknown>> {
  const response = await fetch(path, { credentials: "same-origin", cache: "no-store" });
  if (!response.ok) throw new Error("private_source_unavailable");
  const value: unknown = await response.json();
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_private_response");
  return value as Record<string, unknown>;
}

function requiredArray<T>(body: Record<string, unknown>, key: string): T[] {
  const value = body[key];
  if (!Array.isArray(value)) throw new Error("invalid_private_response");
  return value as T[];
}

async function readActions(): Promise<Action[]> {
  return requiredArray<Action>(await readObject("/api/v1/actions?limit=500"), "actions");
}

async function readCards(): Promise<CardPage> {
  const body = await readObject("/api/v1/wallet/records?recordType=card_account&limit=200");
  return { records: requiredArray<WalletRecord>(body, "records"), nextCursor: typeof body.nextCursor === "string" ? body.nextCursor : null };
}

async function readSource(path: string): Promise<SourcePayload> {
  const body = await readObject(path);
  return { connectors: requiredArray<Connector>(body, "connectors") };
}

function factValue(data: Record<string, unknown>, name: string): unknown {
  const value = data[name];
  if (value && typeof value === "object" && "value" in value) return (value as { value: unknown }).value;
  return value;
}

function cardName(record: WalletRecord) {
  const value = factValue(record.data, "product");
  return typeof value === "string" && value.trim() ? value.trim() : typeof record.data.productId === "string" && record.data.productId.trim() ? record.data.productId.trim() : "Card product not named";
}

function issuerName(record: WalletRecord) {
  const value = factValue(record.data, "issuer");
  return typeof value === "string" && value.trim() ? value.trim() : typeof record.data.issuerId === "string" && record.data.issuerId.trim() ? record.data.issuerId.trim() : "Issuer not named";
}

function friendlyDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(`${date}T00:00:00Z`))) return null;
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
}

function actionTiming(deadline?: Deadline) {
  if (deadline?.dateKind === "local_date" && typeof deadline.localDate === "string") {
    const date = friendlyDate(deadline.localDate);
    if (date) return deadline.status === "confirmed" ? `Source-confirmed date · ${date}` : `Unverified date · ${date}`;
  }
  if (deadline?.dateKind === "instant" && typeof deadline.instantUtc === "string") {
    const instant = new Date(deadline.instantUtc);
    if (Number.isFinite(instant.valueOf())) {
      const date = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(instant);
      return deadline.status === "confirmed" ? `Source-confirmed date · ${date}` : `Unverified date · ${date}`;
    }
  }
  return "Timing unknown · no date inferred";
}

function sourceState(source: Resource<SourcePayload>) {
  if (source.state === "loading") return "Checking";
  if (source.state === "error") return "Status unavailable";
  if (source.value.connectors.length === 0) return "Not connected";
  const connected = source.value.connectors.filter((connector) => ["connected", "active"].includes(connector.status ?? "")).length;
  if (connected === source.value.connectors.length) return `Connected · ${connected} ${connected === 1 ? "account" : "accounts"}`;
  if (connected > 0) return `Partially connected · ${connected} of ${source.value.connectors.length}`;
  if (source.value.connectors.some((connector) => ["reauthorization_required", "attention", "revoked"].includes(connector.status ?? ""))) return "Needs attention";
  return "Not connected";
}

function latestRead(source: Resource<SourcePayload>) {
  if (source.state !== "ready") return null;
  const values = source.value.connectors
    .map((connector) => connector.lastSuccessfulReadAt ?? connector.last_successful_read_at)
    .filter((value): value is string => typeof value === "string" && Number.isFinite(Date.parse(value)))
    .sort((left, right) => Date.parse(right) - Date.parse(left));
  return values[0] ?? null;
}

function sourceMetric(sources: Resource<SourcePayload>[]) {
  if (sources.some((source) => source.state === "loading")) return { value: "—", note: "Checking source connections" };
  if (sources.some((source) => source.state === "error")) return { value: "—", note: "One or more source states are unavailable" };
  const accounts = sources.reduce((count, source) => source.state === "ready"
    ? count + source.value.connectors.filter((connector) => ["connected", "active"].includes(connector.status ?? "")).length
    : count, 0);
  return { value: String(accounts), note: "Coverage unknown" };
}

function ActionLine({ action }: { action: Action }) {
  const candidate = action.workflowHref;
  const internalHref = candidate?.startsWith("/") && !candidate.startsWith("//") && !candidate.includes("\\") ? candidate : null;
  const href = internalHref ?? (action.purchaseItemRef ? `/orders?itemRef=${encodeURIComponent(action.purchaseItemRef)}` : "/actions");
  return <li className={styles.actionRow}>
    <div className={styles.actionText}>
      <strong>{action.title}</strong>
      <span>{actionTiming(action.deadline)} · {action.state.replaceAll("_", " ")}</span>
    </div>
    <Link className={styles.reviewLink} href={href}>{action.workflowLabel ?? "Review"}</Link>
  </li>;
}

function CardLine({ record }: { record: WalletRecord }) {
  const lastFour = typeof record.data.lastFour === "string" && /^\d{4}$/.test(record.data.lastFour) ? ` ···· ${record.data.lastFour}` : "";
  const lifecycle = typeof record.data.lifecycle === "string" ? record.data.lifecycle.replaceAll("_", " ") : "status unknown";
  return <li className={styles.cardRow}>
    <span className={styles.cardText}><strong>{cardName(record)}</strong><small>{issuerName(record)}{lastFour} · {lifecycle}</small></span>
  </li>;
}

export function HouseholdOverview() {
  const [actions, setActions] = useState<Resource<Action[]>>({ state: "loading" });
  const [cards, setCards] = useState<Resource<CardPage>>({ state: "loading" });
  const [gmail, setGmail] = useState<Resource<SourcePayload>>({ state: "loading" });
  const [outlook, setOutlook] = useState<Resource<SourcePayload>>({ state: "loading" });
  const [issuer, setIssuer] = useState<Resource<SourcePayload>>({ state: "loading" });
  const [loading, setLoading] = useState(true);
  const sourceResources = useMemo(() => [gmail, outlook, issuer], [gmail, outlook, issuer]);

  const refresh = useCallback(async () => {
    setLoading(true);
    await Promise.all([
      readActions().then((value) => setActions({ state: "ready", value }), () => setActions({ state: "error" })),
      readCards().then((value) => setCards({ state: "ready", value }), () => setCards({ state: "error" })),
      readSource("/api/v1/connectors/google-gmail").then((value) => setGmail({ state: "ready", value }), () => setGmail({ state: "error" })),
      readSource("/api/v1/connectors/microsoft-graph").then((value) => setOutlook({ state: "ready", value }), () => setOutlook({ state: "error" })),
      readSource("/api/v1/connectors/plaid").then((value) => setIssuer({ state: "ready", value }), () => setIssuer({ state: "error" })),
    ]);
    setLoading(false);
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const actionValue = actions.state === "ready" ? actions.value : [];
  const cardValue = cards.state === "ready" ? cards.value : null;
  const connectedSources = sourceMetric(sourceResources);
  const sourceConnectedCount = sourceResources.reduce((count, source) => source.state === "ready"
    ? count + source.value.connectors.filter((connector) => ["connected", "active"].includes(connector.status ?? "")).length
    : count, 0);
  const visibleCards = cardValue?.records.slice(0, 4) ?? [];
  const visibleActions = actionValue.slice(0, 5);
  const unknownTimingCount = actionValue.filter((action) => !action.deadline || action.deadline.dateKind === "unknown" || (!action.deadline.localDate && !action.deadline.instantUtc)).length;
  const hasWorkspaceActivity = (actions.state === "ready" && actionValue.length > 0) ||
    (cards.state === "ready" && cardValue!.records.length > 0) || sourceConnectedCount > 0;
  const hasUnavailableSummary = actions.state === "error" || cards.state === "error" || sourceResources.some((source) => source.state === "error");
  const showMetrics = hasWorkspaceActivity || hasUnavailableSummary;
  const allSourcesKnown = sourceResources.every((source) => source.state === "ready");
  const noConnectedSources = allSourcesKnown && sourceConnectedCount === 0;

  return <div className={styles.overview} aria-busy={loading}>
    {showMetrics && <dl className={styles.metrics} aria-label="Your household workspace">
      <div><dt>Open actions</dt><dd>{actions.state === "ready" ? actionValue.length === 500 ? "500+" : actionValue.length : "—"}<small>{actions.state === "ready" ? `${unknownTimingCount} with unknown timing` : actions.state === "error" ? "Unavailable · retry to refresh" : "Loading private tasks"}</small></dd></div>
      <div><dt>Visible card accounts</dt><dd>{cards.state === "ready" ? `${cardValue!.records.length}${cardValue!.nextCursor ? "+" : ""}` : "—"}<small>{cards.state === "ready" ? "Scoped to your account" : cards.state === "error" ? "Unavailable · retry to refresh" : "Loading private wallet"}</small></dd></div>
      <div><dt>Connected feeds</dt><dd>{connectedSources.value}<small>{connectedSources.note}</small></dd></div>
    </dl>}

    <div className={styles.workspaces}>
      <section className={styles.section} aria-labelledby="overview-actions-title">
        <div className={styles.sectionHeading}><h2 id="overview-actions-title">Next actions</h2><Link href="/actions">All actions <span aria-hidden="true">→</span></Link></div>
        {actions.state === "loading" ? <p className={styles.stateText} role="status">Loading private tasks…</p> : actions.state === "error" ? <div className={styles.errorState} role="alert"><p>Action data could not be loaded. No task state has been assumed.</p><button className="button" type="button" onClick={() => void refresh()} disabled={loading}>Try again</button></div> : visibleActions.length === 0 ? <div className={styles.emptyState}>{noConnectedSources ? <p>No open actions. Connect a supported source to surface work automatically. Source coverage stays unknown until reconciliation.</p> : <p>No open actions. New work appears here when authorized sources or confirmed records create an obligation.</p>}<div><Link className="button button-primary" href="/integrations">Connect sources</Link><Link className="button" href="/inbox">Import a file</Link></div></div> : <ol className={styles.actionList}>{visibleActions.map((action) => <ActionLine action={action} key={action.actionId} />)}</ol>}
      </section>

      <section className={styles.section} aria-labelledby="overview-cards-title">
        <div className={styles.sectionHeading}><h2 id="overview-cards-title">Card inventory</h2><Link href="/wallet">Wallet <span aria-hidden="true">→</span></Link></div>
        {cards.state === "loading" ? <p className={styles.stateText} role="status">Loading visible accounts…</p> : cards.state === "error" ? <div className={styles.errorState} role="alert"><p>Wallet records could not be loaded. No account totals are assumed.</p><button className="button" type="button" onClick={() => void refresh()} disabled={loading}>Try again</button></div> : visibleCards.length === 0 ? <div className={styles.emptyState}><p>No card accounts are visible yet. Connect an issuer feed or add an owner-reviewed summary in Wallet.</p><div><Link href="/integrations">Connect issuer</Link><Link href="/wallet">Review wallet</Link></div></div> : <ul className={styles.cardList}>{visibleCards.map((record) => <CardLine key={record.recordRef} record={record} />)}</ul>}
        {cardValue?.nextCursor && <p className={styles.moreNote}>More accounts are available in Wallet.</p>}
      </section>
    </div>

    <section className={styles.sources} aria-labelledby="overview-sources-title">
      <div className={styles.sectionHeading}><h2 id="overview-sources-title">Source health</h2><Link href="/integrations">Manage sources <span aria-hidden="true">→</span></Link></div>
      <ul className={styles.sourceList}>
        <li><span>Gmail</span><strong>{sourceState(gmail)}</strong><small>{latestRead(gmail) ? `Last successful read · ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(latestRead(gmail)!))}` : "Coverage unknown"}</small></li>
        <li><span>Outlook</span><strong>{sourceState(outlook)}</strong><small>{latestRead(outlook) ? `Last successful read · ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(latestRead(outlook)!))}` : "Coverage unknown"}</small></li>
        <li><span>Card issuer</span><strong>{sourceState(issuer)}</strong><small>{latestRead(issuer) ? `Last successful read · ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(latestRead(issuer)!))}` : "Coverage unknown"}</small></li>
      </ul>
      <p className={styles.coverageNote}>A connected account does not prove complete history. Coverage stays unknown until each source is reconciled.</p>
    </section>
    <div className={styles.refreshRow}><p className={styles.privateNote}>Household details follow your access · no financial, application, or merchant action is submitted.</p><button className="button" type="button" onClick={() => void refresh()} disabled={loading}>{loading ? "Refreshing…" : "Refresh overview"}</button></div>
  </div>;
}
