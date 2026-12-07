"use client";

import { useEffect, useState } from "react";
import styles from "./card-issuer-discovery.module.css";
import type { CardCatalogProduct } from "./card-catalog-picker";

type WalletRecord = { recordRef: string; data: Record<string, unknown> };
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
  issuerAccountRef: string;
  observationRef: string;
  accountName: string;
  accountMask: string | null;
  sourceLabel: string;
  observedAt: string;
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

export function CardIssuerDiscovery({ records, onAdd, saving }: {
  records: WalletRecord[];
  onAdd: (candidate: CardIssuerCandidate) => void;
  saving: boolean;
}) {
  const [rows, setRows] = useState<CandidateRow[]>([]);
  const [sourceCount, setSourceCount] = useState(0);
  const [truncatedCount, setTruncatedCount] = useState(0);
  const [scannedObservationCount, setScannedObservationCount] = useState(0);
  const [historyTruncated, setHistoryTruncated] = useState(false);
  const [state, setState] = useState<"checking" | "ready" | "unavailable" | "empty">("checking");
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setState("checking");
      setError("");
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
          return;
        }

        const observationsResponse = await fetch("/api/v1/wallet/issuer-transactions?summary=card_accounts&limit=20", {
          credentials: "same-origin", cache: "no-store", signal: controller.signal,
        });
        if (!observationsResponse.ok) throw new Error("Issuer observations could not be read.");
        const body = await observationsResponse.json() as {
          accounts?: IssuerCardAccount[]; totalAccountCount?: number; moreAccounts?: boolean;
          scannedObservationCount?: number; historyTruncated?: boolean;
        };
        const accounts = Array.isArray(body.accounts) ? body.accounts : [];
        setSourceCount(Number.isSafeInteger(body.totalAccountCount) ? body.totalAccountCount! : accounts.length);
        setTruncatedCount(body.moreAccounts ? Math.max(0, (body.totalAccountCount ?? accounts.length) - accounts.length) : 0);
        setScannedObservationCount(Number.isSafeInteger(body.scannedObservationCount) ? body.scannedObservationCount! : 0);
        setHistoryTruncated(body.historyTruncated === true);
        const nextRows = accounts.map((account): CandidateRow => ({
          issuerAccountRef: account.issuerAccountRef ?? "",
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
        }));
        if (controller.signal.aborted) return;
        setRows(nextRows);
        setState("ready");
      } catch (caught) {
        if (controller.signal.aborted) return;
        setState("unavailable");
        setError(caught instanceof Error ? caught.message : "Issuer card discovery is unavailable.");
      }
    }
    void load();
    return () => controller.abort();
  }, []);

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
      {state === "ready" && <span>{exactCount} exact {exactCount === 1 ? "match" : "matches"}</span>}
    </div>
    {error && <p className={styles.error} role="status">{error}</p>}
    {state === "ready" && rows.length === 0 && <p className={styles.empty}>No credit account names were found in the scanned records.</p>}
    {state === "ready" && rows.length > 0 && <ul className={styles.rows}>
      {rows.map((row) => {
        const added = records.some((record) => record.data.issuerAccountRef === row.issuerAccountRef);
        const productAlreadyListed = row.product && records.some((record) => record.data.catalogProductId === row.product!.id);
        return <li key={row.issuerAccountRef}>
          <div className={styles.account}>
            <strong>{row.product?.name ?? row.accountName}</strong>
            <span>{row.accountMask ? `••${row.accountMask.replace(/\D/g, "").slice(-4)}` : "No account mask provided"} · {row.sourceLabel}</span>
            {row.product && <small>{row.match === "normalized_product_name_with_issuer_history"
              ? "One exact product name; other observed names identify the same issuer."
              : `Exact product-name match across ${row.observedNames.length} observed name${row.observedNames.length === 1 ? "" : "s"}`} · seen {row.observedAt ? new Date(row.observedAt).toLocaleDateString() : "date unknown"}</small>}
            {!row.product && <small><strong>{row.status === "ambiguous" ? "Ambiguous match" : row.status === "issuer_only" ? "Issuer only" : "No exact match"}</strong> · {row.reason}</small>}
            {productAlreadyListed && <small>This product is already listed. Confirm the last four before adding another account.</small>}
          </div>
          {added ? <span className={styles.added}>In your card list</span>
            : row.product ? <button className="button" type="button" disabled={saving} onClick={() => onAdd({
              issuerAccountRef: row.issuerAccountRef,
              observationRef: row.observationRef,
              accountName: row.accountName,
              accountMask: row.accountMask,
              sourceLabel: row.sourceLabel,
              observedAt: row.observedAt,
              product: row.product!,
            })}>{saving ? "Saving…" : "Confirm held card"}</button>
            : <span className={styles.review}>Needs review</span>}
        </li>;
      })}
    </ul>}
    {state === "ready" && rows.length > 0 && <details className={styles.matchInfo}>
      <summary>How matching works</summary>
      <p>Names are grouped across scanned saved transactions. A public product match does not verify account ownership, card variant, offers, eligibility, or benefit terms. Confirm the exact account before adding it.</p>
    </details>}
    {historyTruncated && <p className={styles.note}>Stopped after 25,000 saved observations; older activity was not scanned.</p>}
    {truncatedCount > 0 && <p className={styles.note}>{truncatedCount} additional account names were not checked in this pass.</p>}
  </section>;
}
