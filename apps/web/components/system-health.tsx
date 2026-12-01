"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

type SourceHealth = {
  provider: string;
  status: string;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  enabledAccounts: number | null;
  coverage: "unknown";
};
type SystemHealth = {
  generatedAt: string;
  worker: {
    state: string;
    reportedState: string;
    lastHeartbeatAt: string | null;
    lastSuccessfulAt: string | null;
    queuedJobs: number | null;
    leasedJobs: number | null;
    jobsNeedingAttention: number | null;
    hasOperationalIssue: boolean;
  };
  sources: SourceHealth[];
  storage: {
    storedEvidenceCount: number | null;
    storedEvidenceBytes: string | null;
    filesystem: { availableBytes: string; totalBytes: string } | null;
  };
};

function formatDate(value: string | null, empty: string) {
  if (!value) return empty;
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "Unknown" : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function formatCompactDate(value: string | null, empty: string) {
  if (!value) return empty;
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "Unknown" : new Intl.DateTimeFormat(undefined, { dateStyle: "short", timeStyle: "short" }).format(date);
}

function formatBytes(value: string | null) {
  if (value === null) return "Unknown";
  try {
    const bytes = BigInt(value);
    const units = ["B", "KB", "MB", "GB", "TB", "PB"];
    let size = bytes;
    let unit = 0;
    while (size >= 1024n && unit < units.length - 1) { size = bytes / (1024n ** BigInt(++unit)); }
    if (unit === 0) return `${size} ${units[unit]}`;
    const tenths = (bytes * 10n) / (1024n ** BigInt(unit));
    return `${tenths / 10n}.${tenths % 10n} ${units[unit]}`;
  } catch { return "Unknown"; }
}

function sourceName(provider: string) {
  if (provider === "google-gmail") return "Google Gmail";
  if (provider === "amazon-order-export" || provider === "amazon-email-export") return "Amazon archive";
  return provider.split(/[._-]+/).filter(Boolean).map((part) => `${part.slice(0, 1).toUpperCase()}${part.slice(1)}`).join(" ") || "Source";
}

function stateLabel(value: string) {
  const labels: Record<string, string> = {
    healthy: "Running", degraded: "Needs attention", stale: "Heartbeat stale", stopped: "Stopped",
    starting: "Starting", unobserved: "No heartbeat yet", unknown: "Status unknown", clock_skew: "Clock needs review",
    connected: "Connected", reauthorization_required: "Reconnect required", revocation_pending: "Revocation pending",
    revoked: "Revoked", unconfigured: "Not configured", consented: "Authorized", syncing: "Syncing", blocked: "Blocked", pending: "Pending",
  };
  return labels[value] ?? value.replaceAll("_", " ");
}

function stateClass(value: string) {
  if (value === "healthy" || value === "connected") return "is-healthy";
  if (value === "degraded" || value === "stale" || value === "clock_skew" || value === "blocked") return "is-attention";
  return "is-quiet";
}

export function SystemHealth() {
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [access, setAccess] = useState<"checking" | "owner" | "restricted">("checking");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const sessionResponse = await fetch("/api/v1/session", { credentials: "same-origin", cache: "no-store" });
      const session = await sessionResponse.json();
      if (!sessionResponse.ok) throw new Error("Household access could not be checked.");
      if (session.selectedHousehold?.role !== "owner") {
        setAccess("restricted");
        setHealth(null);
        return;
      }
      setAccess("owner");
      const response = await fetch("/api/v1/admin/system-health", { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error("Automation health could not be loaded.");
      setHealth(body as SystemHealth);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Automation health could not be loaded.");
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  if (access === "restricted") return <p className="system-health-access-note" role="note">Worker and household-wide source health are visible to the household owner.</p>;

  const worker = health?.worker;
  return <section className="system-health" aria-labelledby="system-health-title" aria-busy={loading} data-testid="system-health">
    <header className="system-health-header">
      <div>
        <div className="eyebrow">Automation health</div>
        <h2 id="system-health-title">Household automation</h2>
        <p>Worker, sources and private storage.</p>
      </div>
      <button className="button system-health-refresh" type="button" onClick={() => void refresh()} disabled={loading}>
        {loading && health ? "Refreshing…" : "Refresh status"}
      </button>
    </header>

    {error && <div className="system-health-error" role="alert"><span>{error}</span><button className="system-health-retry" type="button" onClick={() => void refresh()} disabled={loading}>{loading ? "Retrying…" : "Try again"}</button></div>}
    {!health && loading && <p className="system-health-loading" role="status">Checking the private worker and source register…</p>}

    {health && <>
      <div className="system-health-worker" data-testid="system-worker-status">
        <div className="system-health-worker-main">
          <span className={`system-health-mark ${stateClass(worker!.state)}`} aria-hidden="true" />
          <div><span className="system-health-label">Background worker</span><strong>{stateLabel(worker!.state)}</strong></div>
          {worker!.hasOperationalIssue && <span className="system-health-issue">A background task needs review</span>}
        </div>
        <dl className="system-health-worker-facts">
          <div><dt>Last heartbeat</dt><dd>{formatCompactDate(worker!.lastHeartbeatAt, "Never observed")}</dd></div>
          <div><dt>Last successful job</dt><dd>{formatCompactDate(worker!.lastSuccessfulAt, "No successful job yet")}</dd></div>
          <div><dt>Queue</dt><dd>{worker!.queuedJobs ?? "—"} queued · {worker!.leasedJobs ?? "—"} active</dd></div>
          <div><dt>Needs attention</dt><dd>{worker!.jobsNeedingAttention ?? "—"}</dd></div>
        </dl>
      </div>

      <div className="system-health-details">
        <section className="system-health-sources" aria-labelledby="system-health-sources-title">
          <div className="system-health-subhead">
            <div><h3 id="system-health-sources-title">Authorized sources</h3><span>Successful reads are not complete coverage.</span></div>
            <Link href="/integrations#gmail-connector">Manage sources</Link>
          </div>
          {health.sources.length === 0 ? <p className="system-health-no-sources">No source is connected. <Link href="/integrations#gmail-connector">Set up automatic Gmail intake</Link>.</p> :
            <div className="system-health-source-list" role="list">
              {health.sources.map((source, index) => <div className="system-health-source" key={`${source.provider}-${index}`} role="listitem">
                <div className="system-health-source-name"><strong>{sourceName(source.provider)}</strong><span>{source.enabledAccounts === null ? "Account count unknown" : `${source.enabledAccounts} enabled ${source.enabledAccounts === 1 ? "account" : "accounts"}`}</span></div>
                <div className="system-health-source-state"><span className={`system-health-state ${stateClass(source.status)}`}>{stateLabel(source.status)}</span><span className="system-health-coverage">Coverage unknown</span></div>
                <dl className="system-health-source-freshness">
                  <div><dt>Last attempt</dt><dd>{formatDate(source.lastAttemptAt, "Not recorded")}</dd></div>
                  <div><dt>Last success</dt><dd>{formatDate(source.lastSuccessAt, "None observed")}</dd></div>
                </dl>
              </div>)}
            </div>}
        </section>

        <section className="system-health-storage" aria-labelledby="system-health-storage-title">
          <div className="system-health-subhead"><div><h3 id="system-health-storage-title">Private storage</h3><span>Only owner-held encrypted evidence is counted.</span></div></div>
          <dl>
            <div><dt>Evidence stored</dt><dd>{health.storage.storedEvidenceCount ?? "Unknown"} files · {formatBytes(health.storage.storedEvidenceBytes)}</dd></div>
            <div><dt>Host space available</dt><dd>{formatBytes(health.storage.filesystem?.availableBytes ?? null)} of {formatBytes(health.storage.filesystem?.totalBytes ?? null)}</dd></div>
          </dl>
        </section>
      </div>
      <p className="system-health-updated" aria-live="polite">Updated {formatDate(health.generatedAt, "time unknown")}</p>
    </>}
  </section>;
}
