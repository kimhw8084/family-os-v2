"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

type LedgerData = {
  id: string;
  kind: string;
  amountMinor: number;
  currency: string;
  status: "posted" | "pending" | "estimated";
  date: string | null;
  memberId: string;
  accountId: string | null;
  sourceLabel: string | null;
  sourceEvidenceRef: string | null;
  evidenceState: string;
  ownerConfirmed: boolean;
  reversalOf: string | null;
};
type Entry = { recordRef: string; recordType: string; status: string; version: number; data: LedgerData };
type Member = { userId: string; name: string; role: string };
type Workspace = {
  entries: Entry[];
  nextCursor: string | null;
  members: Member[];
  sourceCoverage: string;
  liveSource: string;
};
type PlaidConnector = {
  connectorId: string;
  sourceLabel: string;
  status: string;
  coverage: string;
  lastAttemptAt: string | null;
  lastSuccessfulReadAt: string | null;
  lastErrorCode: string | null;
  trialSlotNo: number;
};
type PlaidLink = { sessionRef: string; state: string; expiresAt: string; detailCode: string | null; createdAt: string };
type PlaidStatus = {
  configured: boolean;
  disclosureVersion: string;
  itemLimit: number;
  usedOrReservedSlots: number;
  remainingSlots: number;
  coverage: string;
  links: PlaidLink[];
  connectors: PlaidConnector[];
  disclosureText: string[];
};
type PlaidObservation = {
  observationRef: string;
  accountName: string | null;
  accountMask: string | null;
  amountMinor: number | null;
  amountSourceDecimal: string | null;
  minorUnitExponent: number | null;
  currency: string | null;
  name: string | null;
  merchantName: string | null;
  transactionDate: string | null;
  authorizedDate: string | null;
  pending: boolean | null;
  state: string;
  observedAt: string;
  sourceLabel: string;
  coverage: string;
  sourceTrust: string;
  canonicalLedgerEffect: boolean;
  reviewSignal?: { kind: "possible_annual_fee"; matchBasis: string; status: "unverified"; reviewRequired: true; canonicalLedgerEffect: false } | null;
};

const KIND_LABELS: Record<string, string> = {
  purchase_principal: "Purchase",
  refund_principal: "Refund",
  cash_bonus: "Cash bonus",
  actual_statement_credit: "Statement credit",
  realized_redemption: "Reward redemption",
  realized_saving: "Realized saving",
  claim_recovery: "Claim recovery",
  annual_fee: "Annual fee",
  interest: "Interest",
  late_fee: "Late fee",
  incremental_cost: "Other cost",
  noncash_credit: "Noncash credit",
  unredeemed_reward_estimate: "Reward estimate",
  avoided_loss_estimate: "Avoided loss estimate",
  cashback_inventory: "Cashback inventory",
  transfer_inventory: "Transfer inventory",
};

function money(minor: number, currency: string) {
  if (!Number.isSafeInteger(minor)) return "Amount unknown";
  const value = BigInt(minor);
  const absolute = value < 0n ? -value : value;
  return `${value < 0n ? "−" : ""}${currency} ${(absolute / 100n).toString()}.${(absolute % 100n).toString().padStart(2, "0")}`;
}

function memberName(members: Member[], memberId: string) {
  return members.find((member) => member.userId === memberId)?.name ?? "Member unavailable";
}

function dateLabel(value: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "Date unknown";
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value ? value : "Date unknown";
}

function sourceTimeLabel(value: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return "time unavailable";
  return new Date(value).toLocaleString();
}

function issuerAmount(item: PlaidObservation) {
  if (item.amountMinor !== null && Number.isSafeInteger(item.amountMinor) && item.minorUnitExponent !== null &&
      Number.isInteger(item.minorUnitExponent) && item.minorUnitExponent >= 0 && item.minorUnitExponent <= 4) {
    const scale = 10n ** BigInt(item.minorUnitExponent);
    const value = BigInt(item.amountMinor);
    const absolute = value < 0n ? -value : value;
    const whole = (absolute / scale).toString();
    const fraction = item.minorUnitExponent ? `.${(absolute % scale).toString().padStart(item.minorUnitExponent, "0")}` : "";
    return `${value < 0n ? "−" : ""}${item.currency ?? ""} ${whole}${fraction}`.trim();
  }
  return item.amountSourceDecimal
    ? `${item.amountSourceDecimal} ${item.currency ?? "· currency unknown"}`
    : "Amount unavailable";
}

function plaidErrorMessage(code: unknown) {
  const messages: Record<string, string> = {
    plaid_not_configured: "Issuer connection is not configured on this private installation.",
    plaid_trial_item_limit: "All ten Trial connection slots are used. Removing an Item does not restore a slot.",
    plaid_trial_attestation_required: "Confirm both Trial terms before continuing.",
    plaid_link_already_pending: "Finish or cancel the pending connection before starting another.",
    plaid_disconnect_confirmation_required: "Confirm the disconnect in the prompt to continue.",
    authentication_required: "Sign in again to manage this private connection.",
  };
  return typeof code === "string" && messages[code] ? messages[code] : "The issuer source could not complete that request. Try again or review the source status.";
}

export function WalletTransactions() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [member, setMember] = useState("all");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [plaidStatus, setPlaidStatus] = useState<PlaidStatus | null>(null);
  const [plaidObservations, setPlaidObservations] = useState<PlaidObservation[]>([]);
  const [plaidLoading, setPlaidLoading] = useState(true);
  const [plaidBusy, setPlaidBusy] = useState(false);
  const [plaidError, setPlaidError] = useState("");
  const [plaidStatusUnavailable, setPlaidStatusUnavailable] = useState(false);
  const [plaidFeedback, setPlaidFeedback] = useState("");
  const [trialVerified, setTrialVerified] = useState(false);
  const [noUpgradeConfirmed, setNoUpgradeConfirmed] = useState(false);
  const [targetObservationRef, setTargetObservationRef] = useState<string | null>(null);
  const completionHandled = useRef(false);

  async function refresh() {
    setLoading(true);
    setLoadError("");
    try {
      const response = await fetch("/api/v1/wallet/ledger?limit=100", { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error("Private transaction activity is unavailable.");
      setWorkspace(body);
      setEntries(body.entries ?? []);
      setCursor(body.nextCursor ?? null);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Private transaction activity is unavailable.");
    } finally { setLoading(false); }
  }

  async function refreshPlaid() {
    setPlaidLoading(true);
    setPlaidError("");
    setPlaidStatusUnavailable(false);
    try {
      const response = await fetch("/api/v1/connectors/plaid", { credentials: "same-origin", cache: "no-store" });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body || typeof body !== "object") throw new Error("status_unavailable");
      const nextStatus = body as PlaidStatus;
      setPlaidStatus(nextStatus);
      if (Array.isArray(nextStatus.connectors) && nextStatus.connectors.length > 0) {
        const target = new URLSearchParams(window.location.search).get("observation");
        const exactTarget = target && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(target) ? target : null;
        const transactions = await fetch(exactTarget
          ? `/api/v1/wallet/issuer-transactions?observationRef=${encodeURIComponent(exactTarget)}`
          : "/api/v1/wallet/issuer-transactions?limit=50", { credentials: "same-origin", cache: "no-store" });
        const observations = await transactions.json().catch(() => null);
        if (!transactions.ok || !observations || typeof observations !== "object") {
          setPlaidError("Issuer observations could not be refreshed. Last loaded observations remain shown.");
        } else {
          setPlaidObservations(Array.isArray(observations.items) ? observations.items as PlaidObservation[] : []);
        }
      } else {
        setPlaidObservations([]);
      }
    } catch {
      setPlaidStatusUnavailable(true);
      setPlaidError("Issuer source status is unavailable. Existing source observations are unchanged.");
    } finally { setPlaidLoading(false); }
  }

  async function beginPlaidConnection() {
    if (!plaidStatus?.configured || !trialVerified || !noUpgradeConfirmed || plaidBusy) return;
    setPlaidBusy(true);
    setPlaidError("");
    setPlaidFeedback("");
    try {
      const response = await fetch("/api/v1/connectors/plaid", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmed: true, disclosureVersion: plaidStatus.disclosureVersion,
          trialStatusOwnerVerified: trialVerified, noUpgradeOwnerConfirmed: noUpgradeConfirmed }),
      });
      const body = await response.json().catch(() => null) as { error?: unknown; hostedLinkUrl?: unknown } | null;
      if (!response.ok) { setPlaidError(plaidErrorMessage(body?.error)); return; }
      if (typeof body?.hostedLinkUrl !== "string") throw new Error("link_url_missing");
      const link = new URL(body.hostedLinkUrl);
      if (link.protocol !== "https:" || link.hostname !== "secure.plaid.com" || !link.pathname.startsWith("/hl/") || link.search || link.hash) {
        throw new Error("link_url_invalid");
      }
      window.location.assign(link.toString());
    } catch {
      setPlaidError("The secure issuer connection could not be opened. No account was connected.");
      setPlaidBusy(false);
    }
  }

  async function disconnectPlaid(connectorId: string) {
    if (plaidBusy || !window.confirm("Disconnect this read-only issuer source? Local polling stops immediately. Plaid removal is queued, and the Trial slot remains used.")) return;
    setPlaidBusy(true);
    setPlaidError("");
    setPlaidFeedback("");
    try {
      const response = await fetch(`/api/v1/connectors/plaid/${encodeURIComponent(connectorId)}/revoke`, {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "content-type": "application/json" }, body: JSON.stringify({ confirmed: true }),
      });
      const body = await response.json().catch(() => null) as { error?: unknown } | null;
      if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : "disconnect_failed");
      setPlaidFeedback("Polling stopped. Provider removal and local token erasure are queued.");
      await refreshPlaid();
    } catch (error) {
      setPlaidError(plaidErrorMessage(error instanceof Error ? error.message : null));
    } finally { setPlaidBusy(false); }
  }

  useEffect(() => { void refresh(); void refreshPlaid(); }, []);

  useEffect(() => {
    const target = new URLSearchParams(window.location.search).get("observation");
    if (target && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(target)) setTargetObservationRef(target);
  }, []);

  useEffect(() => {
    if (!targetObservationRef || plaidLoading) return;
    const target = document.getElementById(`issuer-observation-${targetObservationRef}`);
    if (target) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [targetObservationRef, plaidLoading, plaidObservations]);

  useEffect(() => {
    if (completionHandled.current) return;
    const query = new URLSearchParams(window.location.search);
    const sessionRef = query.get("plaidComplete");
    if (!sessionRef) return;
    completionHandled.current = true;
    query.delete("plaidComplete");
    const cleaned = `${window.location.pathname}${query.size ? `?${query.toString()}` : ""}${window.location.hash}`;
    window.history.replaceState(window.history.state, "", cleaned);
    if (!/^[0-9a-f-]{36}$/i.test(sessionRef)) {
      setPlaidError("The issuer connection return was invalid. No account was connected.");
      return;
    }
    void (async () => {
      setPlaidBusy(true);
      setPlaidError("");
      setPlaidFeedback("Checking the secure connection result…");
      try {
        const response = await fetch(`/api/v1/connectors/plaid/sessions/${encodeURIComponent(sessionRef)}/complete`, {
          method: "POST", credentials: "same-origin", cache: "no-store",
        });
        const body = await response.json().catch(() => null) as { error?: unknown; status?: unknown } | null;
        if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : "completion_failed");
        setPlaidFeedback(body?.status === "completed"
          ? "Issuer source connected. Initial observations appear after the worker sync; coverage remains unknown."
          : "Connection is still processing. Refresh source status in a moment.");
        await refreshPlaid();
      } catch (error) {
        setPlaidError(plaidErrorMessage(error instanceof Error ? error.message : null));
        setPlaidFeedback("");
      } finally { setPlaidBusy(false); }
    })();
  }, []);

  async function loadMore() {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    setLoadError("");
    try {
      const query = new URLSearchParams({ limit: "100", cursor });
      const response = await fetch("/api/v1/wallet/ledger?" + query.toString(), { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error("The next private transaction page is unavailable.");
      setEntries((current) => [...current, ...(body.entries ?? [])]);
      setCursor(body.nextCursor ?? null);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "The next private transaction page is unavailable.");
    } finally { setLoadingMore(false); }
  }

  const filtered = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return [...entries]
      .filter((entry) => entry.status === "active")
      .filter((entry) => status === "all" || (status === "needs_review"
        ? !entry.data.ownerConfirmed || entry.data.evidenceState !== "confirmed"
        : entry.data.status === status))
      .filter((entry) => member === "all" || entry.data.memberId === member)
      .filter((entry) => !needle || [
        KIND_LABELS[entry.data.kind] ?? entry.data.kind,
        entry.data.sourceLabel ?? "",
        memberName(workspace?.members ?? [], entry.data.memberId),
        entry.data.date ?? "",
      ].join(" ").toLocaleLowerCase().includes(needle))
      .sort((left, right) => (right.data.date ?? "").localeCompare(left.data.date ?? "") || right.recordRef.localeCompare(left.recordRef));
  }, [entries, member, search, status, workspace?.members]);

  const hasFilters = search.trim().length > 0 || status !== "all" || member !== "all";
  const connectedIssuerCount = plaidStatus?.connectors.filter((item) => item.status === "connected").length ?? 0;
  const issuerStatusLabel = plaidStatusUnavailable ? "Issuer sync status unavailable"
    : connectedIssuerCount > 0 ? "Read-only issuer sync connected"
    : plaidStatus?.configured ? "Issuer sync available"
      : plaidStatus?.configured === false ? "Issuer sync not configured"
        : plaidLoading ? "Checking issuer sync" : "Issuer sync status unavailable";
  const issuerStatusDescription = plaidStatusUnavailable
    ? "The last confirmed source status is unavailable. Previous observations may be stale; coverage remains unknown."
    : connectedIssuerCount > 0
    ? "Source observations are separate from the confirmed ledger; coverage remains unknown."
    : plaidStatus?.configured === false ? "Ledger activity below is owner-private. No issuer feed is currently confirmed."
      : plaidStatus?.configured ? "Connect an account only after reviewing the free Trial terms. Source coverage stays unknown."
        : "The current issuer status could not be confirmed. No source connection is assumed.";

  return <div className="wallet-transactions">
    <section className="transaction-source-line" aria-label="Transaction source status">
      <div className="transaction-source-copy">
        <span className="status-mark" aria-hidden="true" />
        <p><strong>{issuerStatusLabel}</strong><span> {issuerStatusDescription}</span></p>
      </div>
      <Link href="/integrations">Review sources</Link>
    </section>

    <section className="issuer-sync" aria-labelledby="issuer-sync-title">
      <header className="issuer-sync-heading">
        <div><h2 id="issuer-sync-title">Automatic issuer sync</h2><p>Read-only transaction observations · coverage unknown</p></div>
        <button className="text-button issuer-refresh" type="button" onClick={() => void refreshPlaid()} disabled={plaidLoading}>
          {plaidLoading ? "Checking…" : "Refresh source"}
        </button>
      </header>

      {plaidError && <p className="transaction-error" role="alert">{plaidError}</p>}
      {plaidFeedback && <p className="issuer-feedback" role="status" aria-live="polite">{plaidFeedback}</p>}
      {plaidStatus?.configured === false && !plaidStatusUnavailable && <p className="issuer-unavailable">Read-only issuer connection is not configured on this private installation. The existing ledger and other source paths remain available.</p>}

      {plaidStatusUnavailable && plaidStatus && <p className="issuer-unavailable">Last loaded connection details remain visible below; their current state could not be confirmed.</p>}

      {plaidStatus && plaidStatus.connectors.length > 0 && <ul className="issuer-connections" aria-label="Connected issuer sources">
        {plaidStatus.connectors.map((connector) => <li className="issuer-connection-row" key={connector.connectorId}>
          <div className="issuer-connection-main">
            <strong>{connector.sourceLabel || "Issuer account"}</strong>
            <span>{plaidStatusUnavailable ? "Last known status unavailable" : connector.status === "connected" ? "Connected" : connector.status === "revocation_pending" ? "Disconnecting" : connector.status === "revoked" ? "Disconnected" : connector.status === "stale" ? "Stale" : connector.status === "blocked" ? "Blocked" : "Needs attention"} · coverage unknown</span>
            <small>Last attempt {sourceTimeLabel(connector.lastAttemptAt)}</small>
            <small>{connector.lastSuccessfulReadAt ? `Last successful read ${sourceTimeLabel(connector.lastSuccessfulReadAt)}` : "No successful read recorded"}</small>
          </div>
          {connector.status === "connected" && <button className="text-button issuer-disconnect" type="button" onClick={() => void disconnectPlaid(connector.connectorId)} disabled={plaidBusy}>
            Disconnect
          </button>}
        </li>)}
      </ul>}

      {plaidStatus?.configured && !plaidStatusUnavailable && plaidStatus.remainingSlots > 0 && <details className="issuer-connect-details">
        <summary>Connect an issuer account</summary>
        <div className="issuer-connect-content">
          <ul className="issuer-disclosures">{plaidStatus.disclosureText.map((line, index) => <li key={`${index}-${line}`}>{line}</li>)}</ul>
          <label className="issuer-confirmation">
            <input type="checkbox" checked={trialVerified} onChange={(event) => setTrialVerified(event.target.checked)} />
            <span>I verified in my Plaid account that this installation is on the free Trial plan.</span>
          </label>
          <label className="issuer-confirmation">
            <input type="checkbox" checked={noUpgradeConfirmed} onChange={(event) => setNoUpgradeConfirmed(event.target.checked)} />
            <span>I will not upgrade this connection to a paid plan.</span>
          </label>
          <button className="button button-primary issuer-connect-button" type="button" onClick={() => void beginPlaidConnection()}
            disabled={plaidBusy || !trialVerified || !noUpgradeConfirmed}>
            {plaidBusy ? "Opening secure connection…" : "Continue to Plaid"}
          </button>
          <p className="issuer-slot-count">{plaidStatus.remainingSlots} of {plaidStatus.itemLimit} Trial Item slots remain. A reserved or consumed slot is not refunded after removal.</p>
        </div>
      </details>}
      {plaidStatus?.configured && !plaidStatusUnavailable && plaidStatus.remainingSlots === 0 && <p className="issuer-unavailable">The installation has no remaining Trial Item slots. Disconnecting does not restore a slot.</p>}
      {plaidLoading && !plaidStatus && <p className="transaction-loading" role="status">Checking issuer source status…</p>}

      {plaidStatus && plaidStatus.links.some((item) => item.state === "pending") && <p className="issuer-pending" role="status">
        A secure connection is waiting to finish. Return here after completing or cancelling it in Plaid Link.
      </p>}

      <div className="issuer-observations" aria-labelledby="issuer-observations-title">
        <div className="issuer-observations-heading"><h3 id="issuer-observations-title">Imported observations</h3><span>{plaidObservations.length} loaded · not ledger entries</span></div>
        {targetObservationRef && !plaidLoading && plaidObservations.length === 0 && <p className="issuer-observations-empty" role="status">This private observation is not available from a currently connected source. No account or fee was inferred.</p>}
        {plaidObservations.length === 0 && !targetObservationRef ? <p className="issuer-observations-empty">
          {connectedIssuerCount > 0 ? "No transactions have been observed yet. The background worker syncs authorized accounts; an empty list does not establish complete history." : "Issuer observations appear after an owner-authorized connection and worker sync. No transaction facts are inferred."}
        </p> : plaidObservations.length > 0 ? <ol className="issuer-observation-list">
          {plaidObservations.map((item) => <li id={`issuer-observation-${item.observationRef}`} tabIndex={targetObservationRef === item.observationRef ? -1 : undefined} className={`issuer-observation-row${item.state === "removed" ? " is-removed" : ""}${targetObservationRef === item.observationRef ? " is-target" : ""}`} key={item.observationRef}>
            <div className="issuer-observation-topline">
              <div><strong>{item.merchantName || item.name || "Transaction description unavailable"}</strong><time>{dateLabel(item.transactionDate ?? item.authorizedDate)}</time></div>
              <strong className="issuer-observation-amount">{issuerAmount(item)}</strong>
            </div>
            <p>{item.accountName || "Issuer account"}{item.accountMask ? ` · ••${item.accountMask}` : " · account not identified"}{item.pending === true ? " · Pending" : item.pending === false ? " · Posted" : " · Posting state unknown"}{item.state === "removed" ? " · Removed by source" : ""}</p>
            <small>Provider observation · unverified · coverage unknown · no confirmed-ledger effect</small>
            {item.reviewSignal?.kind === "possible_annual_fee" && <div className="issuer-observation-hint" data-testid={`issuer-annual-fee-${item.observationRef}`}>
              <span>Possible annual fee · explicit issuer description · review required</span>
              <Link href={`/wallet/renewals?issuerObservation=${encodeURIComponent(item.observationRef)}`}>Review renewal</Link>
            </div>}
          </li>)}
        </ol> : null}
      </div>
    </section>

    <section className="transaction-activity" aria-labelledby="transaction-activity-title">
      <div className="transaction-toolbar">
        <div><h2 id="transaction-activity-title">Activity</h2><p>Private ledger entries · source coverage {workspace?.sourceCoverage === "owner_entered_only" ? "owner-entered only" : "unknown"}</p></div>
        <button className="button" type="button" onClick={() => { void refresh(); void refreshPlaid(); }} disabled={loading || plaidLoading} aria-label="Refresh transaction activity">{loading || plaidLoading ? "Updating…" : "Refresh"}</button>
      </div>

      {loadError && <p className="transaction-error" role="alert">{loadError}{entries.length > 0 ? " Showing the last loaded page." : ""}</p>}

      <div className="transaction-filters" aria-label="Filter transaction activity">
        <label className="transaction-search"><span className="sr-only">Search loaded activity</span><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search loaded activity" /></label>
        <label><span className="sr-only">Posting status</span><select value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="all">All activity</option><option value="posted">Posted</option><option value="pending">Pending</option><option value="estimated">Estimated</option><option value="needs_review">Needs evidence review</option>
        </select></label>
        <label><span className="sr-only">Household member</span><select value={member} onChange={(event) => setMember(event.target.value)}>
          <option value="all">All members</option>{(workspace?.members ?? []).map((item) => <option key={item.userId} value={item.userId}>{item.name}</option>)}
        </select></label>
      </div>

      {loading && !workspace ? <p className="transaction-loading" role="status">Loading private activity…</p>
        : filtered.length === 0 ? <div className="transaction-empty">
          <strong>{entries.length === 0 ? "No issuer transactions available" : "No matching activity"}</strong>
          <p>{entries.length === 0
            ? "Automatic bank and issuer transaction intake is not configured. Family OS has not imported a financial feed."
            : "Try another search or clear the filters. No dates or amounts are inferred."}</p>
          {entries.length === 0 && <Link href="/integrations">Review available source paths</Link>}
          {hasFilters && entries.length > 0 && <button className="text-button" type="button" onClick={() => { setSearch(""); setStatus("all"); setMember("all"); }}>Clear filters</button>}
        </div> : <>
          <p className="transaction-result-count" role="status">{filtered.length} {filtered.length === 1 ? "entry" : "entries"}{entries.length >= 100 && cursor ? " · recent page" : ""}</p>
          <ol className="transaction-list">
            {filtered.map((entry) => {
              const item = entry.data;
              const verified = item.ownerConfirmed && item.evidenceState === "confirmed";
              return <li className="transaction-row" key={entry.recordRef}>
                <div className="transaction-main">
                  <div><h3>{KIND_LABELS[item.kind] ?? item.kind}</h3><time>{dateLabel(item.date)}</time></div>
                  <strong className="transaction-amount">{money(item.amountMinor, item.currency)}</strong>
                </div>
                <div className="transaction-meta">
                  <span>{memberName(workspace?.members ?? [], item.memberId)}</span>
                  <span>{item.status === "posted" ? "Posted" : item.status === "pending" ? "Pending" : "Estimated"}</span>
                  <span>{verified ? "Owner confirmed" : `${item.evidenceState || "unknown"} evidence`}</span>
                  <span>{item.accountId ? "Card linked" : "Card not linked"}</span>
                </div>
                <div className="transaction-provenance">{item.sourceLabel ?? "No source label"}{item.sourceEvidenceRef ? " · evidence reference recorded" : " · no evidence reference"}{item.reversalOf ? " · correction linked" : ""}</div>
              </li>;
            })}
          </ol>
          {cursor && <button className="button transaction-load-more" type="button" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? "Loading…" : "Load older activity"}</button>}
        </>}
    </section>
  </div>;
}
