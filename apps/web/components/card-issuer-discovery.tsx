"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./card-issuer-discovery.module.css";
import type { CardCatalogProduct } from "./card-catalog-picker";

type WalletRecord = { recordRef: string; recordType: string; version: number; status: string; data: Record<string, unknown> };
type PlaidStatus = { connectors?: Array<{ status: string; sourceLabel?: string; lastSuccessfulReadAt?: string | null }> };
type IssuerCardAccount = {
  issuerAccountRef: string | null;
  accountName: string | null;
  accountMask: string | null;
  observationRef: string | null;
  observedAt: string | null;
  match?: string | null;
  observationCount: number;
  observedNames: string[];
  sourceLabel: string;
  status: "candidate" | "ambiguous" | "issuer_only" | "unknown";
  product: CardCatalogProduct | null;
  reason: string;
};
export type CardIssuerCandidate = {
  catalogVersion: string;
  issuerAccountRef: string;
  observationRef: string;
  accountName: string;
  accountMask: string | null;
  sourceLabel: string;
  observedAt: string | null;
  match?: string | null;
  product: CardCatalogProduct;
};

type CandidateRow = Omit<CardIssuerCandidate, "product"> & {
  product: CardCatalogProduct | null;
  status: IssuerCardAccount["status"];
  match: string | null;
  reason: string;
  observationCount: number;
  observedNames: string[];
};

export function CardIssuerDiscovery({ records, onAdd, onConfirm, onDismiss, saving }: {
  records: WalletRecord[];
  onAdd: (candidate: CardIssuerCandidate) => void;
  onConfirm: (candidate: CardIssuerCandidate, record: WalletRecord) => void;
  onDismiss: (record: WalletRecord) => void;
  saving: boolean;
}) {
  const [rows, setRows] = useState<CandidateRow[]>([]);
  const [sourceCount, setSourceCount] = useState(0);
  const [truncatedCount, setTruncatedCount] = useState(0);
  const [scannedObservationCount, setScannedObservationCount] = useState(0);
  const [historyTruncated, setHistoryTruncated] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [state, setState] = useState<"checking" | "ready" | "unavailable" | "empty">("checking");
  const [error, setError] = useState("");
  const loadedAccountCount = useRef(20);
  const hasLoaded = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    let inFlight = false;
    async function load() {
      if (!hasLoaded.current) setState("checking");
      setError("");
      inFlight = true;
      try {
        const sourceResponse = await fetch("/api/v1/connectors/plaid", {
          credentials: "same-origin", cache: "no-store", signal: controller.signal,
        });
        if (!sourceResponse.ok) throw new Error("Source status could not be confirmed.");
        const sourceStatus = await sourceResponse.json() as PlaidStatus;
        const connected = sourceStatus.connectors?.filter((source) => source.status === "connected") ?? [];
        if (connected.length === 0) {
          setRows([]);
          setState("empty");
          hasLoaded.current = true;
          return;
        }

        const nextRows: CandidateRow[] = [];
        const targetCount = loadedAccountCount.current;
        let offset = 0;
        let total = 0;
        let nextOffset: number | null = 0;
        while (nextOffset !== null && nextRows.length < targetCount) {
          const path = offset === 0
            ? "/api/v1/wallet/issuer-transactions?summary=card_accounts&limit=20"
            : `/api/v1/wallet/issuer-transactions?summary=card_accounts&limit=20&offset=${offset}`;
          const observationsResponse = await fetch(path, { credentials: "same-origin", cache: "no-store", signal: controller.signal });
          if (!observationsResponse.ok) throw new Error("Issuer observations could not be read.");
          const body = await observationsResponse.json() as {
            accounts?: IssuerCardAccount[]; totalAccountCount?: number; nextOffset?: number | null;
            scannedObservationCount?: number; historyTruncated?: boolean; catalogVersion?: string;
          };
          const accounts = Array.isArray(body.accounts) ? body.accounts : [];
          const catalogVersion = typeof body.catalogVersion === "string" ? body.catalogVersion : "";
          total = Number.isSafeInteger(body.totalAccountCount) ? body.totalAccountCount! : accounts.length;
          setScannedObservationCount(Number.isSafeInteger(body.scannedObservationCount) ? body.scannedObservationCount! : 0);
          setHistoryTruncated(body.historyTruncated === true);
          nextRows.push(...accounts.map((account): CandidateRow => ({
            issuerAccountRef: account.issuerAccountRef ?? "",
            catalogVersion,
            observationRef: account.observationRef ?? "",
            accountName: account.accountName ?? "Account product name unavailable",
            accountMask: account.accountMask,
            sourceLabel: account.sourceLabel,
            observedAt: account.observedAt ?? "",
            match: account.match ?? null,
            product: account.product,
            status: account.status,
            reason: account.reason,
            observationCount: account.observationCount,
            observedNames: account.observedNames,
          })));
          nextOffset = Number.isInteger(body.nextOffset) ? body.nextOffset! : null;
          offset = nextOffset ?? 0;
          if (accounts.length === 0) nextOffset = null;
        }
        if (controller.signal.aborted) return;
        loadedAccountCount.current = nextRows.length;
        setSourceCount(total);
        setTruncatedCount(Math.max(0, total - nextRows.length));
        setRows(nextRows);
        setState("ready");
        hasLoaded.current = true;
      } catch (caught) {
        if (controller.signal.aborted) return;
        setState("unavailable");
        setError(caught instanceof Error ? caught.message : "Issuer card discovery is unavailable.");
      } finally {
        inFlight = false;
      }
    }
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && !inFlight) void load();
    }, 30_000);
    return () => { window.clearInterval(timer); controller.abort(); };
  }, []);

  async function loadMore() {
    if (loadingMore || truncatedCount <= 0) return;
    setLoadingMore(true);
    setError("");
    const offset = rows.length;
    try {
      const response = await fetch(`/api/v1/wallet/issuer-transactions?summary=card_accounts&limit=20&offset=${offset}`, {
        credentials: "same-origin", cache: "no-store",
      });
      if (!response.ok) throw new Error("More issuer account matches could not be loaded.");
      const body = await response.json() as {
        accounts?: IssuerCardAccount[]; totalAccountCount?: number; nextOffset?: number | null;
        scannedObservationCount?: number; historyTruncated?: boolean; catalogVersion?: string;
      };
      const accounts = Array.isArray(body.accounts) ? body.accounts : [];
      const catalogVersion = typeof body.catalogVersion === "string" ? body.catalogVersion : "";
      const pageRows = accounts.map((account): CandidateRow => ({
        issuerAccountRef: account.issuerAccountRef ?? "", catalogVersion,
        observationRef: account.observationRef ?? "", accountName: account.accountName ?? "Account product name unavailable",
        accountMask: account.accountMask, sourceLabel: account.sourceLabel, observedAt: account.observedAt ?? "",
        match: account.match ?? null, product: account.product, status: account.status, reason: account.reason,
        observationCount: account.observationCount, observedNames: account.observedNames,
      }));
      const total = Number.isSafeInteger(body.totalAccountCount) ? body.totalAccountCount! : offset + pageRows.length;
      const nextOffset = Number.isInteger(body.nextOffset) ? body.nextOffset! : offset + pageRows.length;
      setRows((current) => {
        const seen = new Set(current.map((row) => row.issuerAccountRef));
        const merged = [...current, ...pageRows.filter((row) => !seen.has(row.issuerAccountRef))];
        loadedAccountCount.current = merged.length;
        return merged;
      });
      setSourceCount(total);
      setTruncatedCount(Math.max(0, total - nextOffset));
      setScannedObservationCount(Number.isSafeInteger(body.scannedObservationCount) ? body.scannedObservationCount! : 0);
      setHistoryTruncated(body.historyTruncated === true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "More issuer account matches could not be loaded.");
    } finally { setLoadingMore(false); }
  }

  if (state === "checking" || state === "empty") return null;
  const exactCount = rows.filter((row) => row.status === "candidate").length;

  return <section className={styles.discovery} aria-labelledby="card-issuer-discovery-title">
    <div className={styles.heading}>
      <div>
        <h3 id="card-issuer-discovery-title">Matches from issuer activity</h3>
        <p>{state === "ready"
          ? `${sourceCount} credit account${sourceCount === 1 ? "" : "s"} across ${scannedObservationCount.toLocaleString()} saved transactions · source coverage unknown`
          : "The latest account observations could not be checked."}</p>
      </div>
      {state === "ready" && <span>{exactCount} exact {exactCount === 1 ? "match" : "matches"} shown</span>}
    </div>
    {error && <p className={styles.error} role="status">{error}</p>}
    {state === "ready" && rows.length === 0 && <p className={styles.empty}>No credit account names were found in the scanned records.</p>}
    {state === "ready" && rows.length > 0 && <ul className={styles.rows}>
      {rows.map((row) => {
        const linkedRecord = records.find((record) => record.data.issuerAccountRef === row.issuerAccountRef);
        const added = Boolean(linkedRecord);
        const productAlreadyListed = row.product && records.some((record) => record.data.catalogProductId === row.product!.id);
        const candidate: CardIssuerCandidate | null = row.product && row.issuerAccountRef && row.observationRef && row.catalogVersion ? {
          catalogVersion: row.catalogVersion,
          issuerAccountRef: row.issuerAccountRef,
          observationRef: row.observationRef,
          accountName: row.accountName,
          accountMask: row.accountMask,
          sourceLabel: row.sourceLabel,
          observedAt: row.observedAt || null,
          match: row.match,
          product: row.product,
        } : null;
        return <li key={row.issuerAccountRef}>
          <div className={styles.account}>
            <strong>{row.product?.name ?? row.accountName}</strong>
            <span>{row.accountMask ? `••${row.accountMask.replace(/\D/g, "").slice(-4)}` : "No account mask provided"} · {row.sourceLabel}</span>
            {row.product && <small>{row.match === "normalized_product_name_with_issuer_history"
              ? "One exact product name; other observed names identify the same issuer."
              : `Exact product-name match across ${row.observedNames.length} observed name${row.observedNames.length === 1 ? "" : "s"}`} · seen {row.observedAt ? new Date(row.observedAt).toLocaleDateString() : "date unknown"}</small>}
            {!row.product && <small><strong>{row.status === "ambiguous" ? "Ambiguous match" : row.status === "issuer_only" ? "Issuer only" : "No exact match"}</strong> · {row.reason}</small>}
            {productAlreadyListed && !linkedRecord && <small>This product is already listed. Check the account suffix before adding another account.</small>}
          </div>
          {linkedRecord?.data.lifecycle === "discovered" && candidate && linkedRecord.data.catalogProductId === row.product?.id ? <div className={styles.actions}>
            <span className={styles.added}>Private draft · verify account</span>
            <button className="button button-primary" type="button" disabled={saving} onClick={() => onConfirm(candidate, linkedRecord)}>{saving ? "Saving…" : "Confirm exact account"}</button>
            <button className="button" type="button" disabled={saving} onClick={() => onDismiss(linkedRecord)}>Not held</button>
          </div> : linkedRecord?.data.lifecycle === "discovered" ? <div className={styles.actions}>
            <span className={styles.review}>Source match changed · review</span>
            <button className="button" type="button" disabled={saving} onClick={() => onDismiss(linkedRecord)}>Not held</button>
          </div> : linkedRecord?.data.lifecycle === "not_held" ? <span className={styles.review}>Marked not held</span>
            : linkedRecord && row.product && linkedRecord.data.catalogProductId && linkedRecord.data.catalogProductId !== row.product.id
              ? <span className={styles.review}>Issuer product name changed · review your account</span>
            : added ? <span className={styles.added}>In your card list</span>
              : candidate ? <button className="button" type="button" disabled={saving} onClick={() => onAdd(candidate)}>{saving ? "Saving…" : "Prepare card now"}</button>
                : <span className={styles.review}>Needs review</span>}
        </li>;
      })}
    </ul>}
    {state === "ready" && rows.length > 0 && <details className={styles.matchInfo}>
      <summary>How matching works</summary>
      <p>Exact product-name matches create a private draft automatically. Product ambiguity stays in review. Confirm account ownership before treating a detected card as active; offers, eligibility, and benefit terms remain unknown.</p>
    </details>}
    {historyTruncated && <p className={styles.note}>Stopped after 25,000 saved observations; older activity was not scanned.</p>}
    {truncatedCount > 0 && <button className="button" type="button" onClick={() => void loadMore()} disabled={loadingMore}>
      {loadingMore ? "Loading more account matches…" : `Load ${Math.min(20, truncatedCount)} more · ${truncatedCount} remaining`}
    </button>}
  </section>;
}
