"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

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

  useEffect(() => { void refresh(); }, []);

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

  return <div className="wallet-transactions">
    <section className="transaction-source-line" aria-label="Transaction source status">
      <div className="transaction-source-copy">
        <span className="status-mark" aria-hidden="true" />
        <p><strong>{workspace?.liveSource === "not_connected" ? "Issuer sync not connected" : "Issuer source not verified"}</strong>
          <span> Showing private ledger entries only. A bank or issuer connection has not been established.</span></p>
      </div>
      <Link href="/integrations">Review sources</Link>
    </section>

    <section className="transaction-activity" aria-labelledby="transaction-activity-title">
      <div className="transaction-toolbar">
        <div><h2 id="transaction-activity-title">Activity</h2><p>Private ledger entries · source coverage {workspace?.sourceCoverage === "owner_entered_only" ? "owner-entered only" : "unknown"}</p></div>
        <button className="button" type="button" onClick={() => void refresh()} disabled={loading} aria-label="Refresh transaction activity">{loading ? "Updating…" : "Refresh"}</button>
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
