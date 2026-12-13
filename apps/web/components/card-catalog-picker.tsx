"use client";

import { useEffect, useState } from "react";
import styles from "./card-catalog-picker.module.css";

export type CardCatalogBenefit = {
  id: string;
  title: string;
  category: string | null;
  description: string | null;
  source: "issuer" | "co-brand" | "network" | "community";
};

export type CardCatalogProduct = {
  id: string;
  catalogSourceId: string;
  name: string;
  issuer: string;
  issuerId: string;
  status: "active" | "discontinued" | "invite_only" | "unknown";
  segment: "personal" | "business" | "corporate" | "unknown";
  annualFee: { amount: number; currency: "USD" } | null;
  rewards: { currencyLabel: string | null; rateType: string | null; baseDescription: string | null; categories: Array<{ label: string | null; rate: number | null }> } | null;
  signupBonus: { amount: number | null; unit: string | null; spendRequired: number | null; months: number | null; description: string | null; asOf: string | null } | null;
  benefits: CardCatalogBenefit[];
  officialUrl: string | null;
  officialUrlWithheld: boolean;
  lastVerified: string | null;
  sourceScopeNote: string | null;
  sourceScopeEvidenceUrl: string | null;
  sourceScopeEvidenceLabel: string | null;
  sources: string[];
  sourceCount: number;
  sourceOmissionCount: number;
};

type CatalogMetadata = {
  version: string;
  productCount: number;
  communitySnapshotProductCount: number;
  issuerCuratedProductCount: number;
  coverage: string;
  accountTerms: string;
  fieldCoverage: { benefitDescriptions: number };
};

function feeHint(product: CardCatalogProduct) {
  return product.annualFee ? `USD ${product.annualFee.amount.toFixed(2)} public fee hint` : "Public fee unavailable";
}

export function CardCatalogPicker({ selectedProductId, onSelect }: {
  selectedProductId: string | null;
  onSelect: (product: CardCatalogProduct) => void;
}) {
  const [query, setQuery] = useState("");
  const [products, setProducts] = useState<CardCatalogProduct[]>([]);
  const [selectedProduct, setSelectedProduct] = useState<CardCatalogProduct | null>(null);
  const [metadata, setMetadata] = useState<CatalogMetadata | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setProducts([]);
      setError("");
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        const response = await fetch(`/api/v1/wallet/card-catalog?q=${encodeURIComponent(trimmed)}&limit=8`, {
          credentials: "same-origin", cache: "no-store", signal: controller.signal,
        });
        const body = await response.json();
        if (!response.ok) throw new Error("The public card catalog is unavailable.");
        setMetadata(body.metadata ?? null);
        setProducts(Array.isArray(body.products) ? body.products as CardCatalogProduct[] : []);
      } catch (caught) {
        if (controller.signal.aborted) return;
        setProducts([]);
        setError(caught instanceof Error ? caught.message : "The public card catalog is unavailable.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 220);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query]);

  return <section className={styles.picker} aria-labelledby="card-catalog-title">
    <div className={styles.intro}>
      <label htmlFor="card-catalog-search" id="card-catalog-title">Find a card product</label>
      <p>Choose a product to prefill its name and public benefit outline.</p>
    </div>
    <input
      id="card-catalog-search"
      type="search"
      value={query}
      onChange={(event) => setQuery(event.target.value)}
      placeholder="e.g. Sapphire Preferred"
      autoComplete="off"
      aria-controls="card-catalog-results"
      aria-describedby="card-catalog-source"
    />
    <p id="card-catalog-source" className={styles.sourceNote}>
      {metadata ? `${metadata.version} · ${metadata.communitySnapshotProductCount} community products + ${metadata.issuerCuratedProductCount} issuer-curated addition${metadata.issuerCuratedProductCount === 1 ? "" : "s"}` : "Pinned public community snapshot"}
      {metadata ? ` · benefit descriptions for ${metadata.fieldCoverage.benefitDescriptions} products` : ""}
      {" · not proof of your account terms"}
    </p>
    {loading && <p className={styles.feedback} role="status">Searching product names…</p>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    {!loading && !error && query.trim().length >= 2 && products.length === 0 && <p className={styles.feedback} role="status">No catalog match. Keep the card name unknown or enter the exact product shown by your issuer.</p>}
    {products.length > 0 && <ul id="card-catalog-results" className={styles.results} aria-label="Card product matches">
      {products.map((product) => <li key={product.id}>
        <button className={styles.result} type="button" onClick={() => { setSelectedProduct(product); onSelect(product); }} aria-pressed={selectedProductId === product.id}>
          <span className={styles.resultMain}>
            <strong>{product.name}</strong>
            <small>{product.issuer} · {product.segment} · {product.status === "active" ? "active listing" : product.status === "discontinued" ? "discontinued listing" : product.status === "invite_only" ? "invite-only listing" : "status unknown"}</small>
          </span>
          <span className={styles.resultMeta}>
            <small>{feeHint(product)}</small>
            <small>{product.lastVerified ? `Snapshot checked ${product.lastVerified}` : "Snapshot date unknown"}</small>
          </span>
        </button>
      </li>)}
    </ul>}
    {selectedProductId && (products.find((product) => product.id === selectedProductId) ?? (selectedProduct?.id === selectedProductId ? selectedProduct : null)) && (() => {
      const product = products.find((item) => item.id === selectedProductId) ?? selectedProduct!;
      return <details className={styles.outline}>
        <summary>Public outline · {product.benefits.length} benefit descriptions</summary>
        {product.benefits.length > 0 && <p>Snapshot descriptions only. Attribution reflects the dataset; verify exact account terms and eligibility with the issuer.</p>}
        {product.sourceScopeNote && <p role="note">{product.sourceScopeNote}{product.sourceScopeEvidenceUrl && <> <a href={product.sourceScopeEvidenceUrl} target="_blank" rel="noopener noreferrer">{product.sourceScopeEvidenceLabel ?? "Review source evidence"}</a></>}</p>}
        {(product.officialUrlWithheld || product.sourceOmissionCount > 0) && <p role="note">{product.officialUrlWithheld && "The official product URL is withheld by the wallet’s sensitive-identifier filter. "}{product.sourceOmissionCount > 0 && `${product.sourceOmissionCount} of ${product.sourceCount} cited source URLs are withheld by the wallet’s sensitive-identifier filter; cited-source coverage is partial.`}</p>}
        {product.benefits.length > 0 ? <ul>{product.benefits.map((benefit) => <li key={benefit.id}>
          <strong>{benefit.title}</strong>{benefit.category && <span>{benefit.category}</span>}
          <small>{benefit.source === "issuer" ? "Issuer source" : benefit.source === "co-brand" ? "Co-brand source" : benefit.source === "network" ? "Network source" : "Community source"}</small>
          {benefit.description && <p>{benefit.description}</p>}
        </li>)}</ul> : !product.sourceScopeNote && <p>No benefit descriptions are present in this snapshot.</p>}
        {(product.officialUrl ?? product.sources[0]) && <a href={product.officialUrl ?? product.sources[0]!} target="_blank" rel="noreferrer">{product.officialUrl ? "Open issuer product page" : "Open cited product source"}</a>}
      </details>;
    })()}
  </section>;
}
