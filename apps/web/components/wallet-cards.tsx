"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { CardCatalogPicker, type CardCatalogProduct } from "./card-catalog-picker";
import { CardIssuerDiscovery, type CardIssuerCandidate } from "./card-issuer-discovery";

type WalletRecord = { recordRef: string; recordType: string; status: string; version: number; data: Record<string, unknown> };
const CATALOG_SCOPE_EVIDENCE_BY_PRODUCT_ID: Record<string, { url: string; label: string }> = {
  "us-wells-fargo-bilt": { url: "https://support.biltrewards.com/hc/en-us/articles/40834037331085-Bilt-Card-2-0-Transition", label: "Review issuer transition notice" },
  "us-barclays-arrival": { url: "https://web.archive.org/web/20190823001527/https://cards.barclaycardus.com/banking/about-us/newsroom/barclaycard-arrival-world-mastercard-travel-rewards-card/", label: "Review archived issuer page" },
  "us-barclays-arrival-plus": { url: "https://web.archive.org/web/20190119224625/https://cards.barclaycardus.com/banking/cards/barclaycard-arrival-plus-world-elite-mastercard/", label: "Review archived issuer page" },
  "us-barclays-cashforward": { url: "https://web.archive.org/web/20170214231009/https://home.barclaycardus.com/cards/barclaycard-cashforward.html", label: "Review archived issuer page" },
  "us-barclays-diamond-resorts-international": { url: "https://web.archive.org/web/20210227185747/https://cards.barclaycardus.com/banking/cards/diamond-resorts-international-mastercard/", label: "Review archived issuer page" },
  "us-barclays-uber-visa": { url: "https://web.archive.org/web/20200816075034/https://cards.barclaycardus.com/?p=uber", label: "Review archived issuer page" },
  "us-chase-fairmont": { url: "https://web.archive.org/web/20160809154338/https://creditcards.chase.com/a1/fairmont/LP", label: "Review archived issuer page" },
};

function factValue(data: Record<string, unknown>, field: string): unknown {
  const raw = data[field];
  if (raw && typeof raw === "object" && "value" in raw) return (raw as { value: unknown }).value;
  return raw;
}

function dateLabel(value: unknown) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "Unknown · no renewal date inferred";
}

function safeCatalogUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch { return null; }
}

function otherCatalogSourceUrls(data: Record<string, unknown>): string[] {
  if (!Array.isArray(data.catalogSources)) return [];
  const official = safeCatalogUrl(data.catalogOfficialUrl);
  return [...new Set(data.catalogSources.map(safeCatalogUrl).filter((value): value is string => Boolean(value) && value !== official))];
}

function feeLabel(data: Record<string, unknown>) {
  const feeFact = data.annualFee && typeof data.annualFee === "object" ? data.annualFee as { value?: { minor?: number; currency?: string } | null; status?: string } : null;
  if (!feeFact || !feeFact.value || !Number.isSafeInteger(feeFact.value.minor) || typeof feeFact.value.currency !== "string") return "Unknown annual fee";
  const minor = BigInt(feeFact.value.minor!);
  return `${feeFact.value.currency} ${(minor / 100n).toString()}.${(minor % 100n).toString().padStart(2, "0")} · ${feeFact.status?.replaceAll("_", " ") ?? "unverified"}`;
}

function parseUsdMinor(value: string): number | null {
  if (value === "") return null;
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const minor = BigInt(match[1]) * 100n + BigInt((match[2] ?? "").padEnd(2, "0") || "0");
  return minor <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(minor) : null;
}

export function WalletCards() {
  const [records, setRecords] = useState<WalletRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [selectedCatalogProduct, setSelectedCatalogProduct] = useState<CardCatalogProduct | null>(null);
  const issuerInput = useRef<HTMLInputElement>(null);
  const productInput = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setMessage("");
    try {
      const response = await fetch("/api/v1/wallet/records?recordType=card_account&limit=100", { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error("Could not load private wallet records.");
      setRecords(body.records ?? []);
      setNextCursor(body.nextCursor ?? null);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not load private wallet records."); }
    finally { setLoading(false); }
  }, []);

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setMessage("");
    try {
      const query = new URLSearchParams({ recordType: "card_account", limit: "100", cursor: nextCursor });
      const response = await fetch(`/api/v1/wallet/records?${query}`, { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error("Could not load the next private wallet page.");
      setRecords((current) => [...current, ...(body.records ?? [])]);
      setNextCursor(body.nextCursor ?? null);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not load the next private wallet page."); }
    finally { setLoadingMore(false); }
  }

  useEffect(() => { void refresh(); }, [refresh]);

  async function createCard(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const issuer = String(form.get("issuer") ?? "").trim();
    const product = String(form.get("product") ?? "").trim();
    const lastFour = String(form.get("lastFour") ?? "").trim();
    const openedOn = String(form.get("openedOn") ?? "");
    const renewalDate = String(form.get("renewalDate") ?? "");
    const feeInput = String(form.get("annualFee") ?? "").trim();
    const feeMinor = parseUsdMinor(feeInput);
    if (!issuer || !product || (lastFour && !/^\d{4}$/.test(lastFour)) || (feeInput && feeMinor === null)) {
      setMessage("Enter an issuer and product, use at most four masked digits, and enter an exact USD amount.");
      return;
    }
    await saveCard({ issuer, product, lastFour, openedOn, renewalDate, feeMinor, selectedProduct: selectedCatalogProduct, formElement });
  }

  async function addDiscoveredCard(candidate: CardIssuerCandidate) {
    const digits = candidate.accountMask?.replace(/\D/g, "") ?? "";
    const lastFour = digits.length === 4 ? digits : "";
    await saveCard({
      issuer: candidate.product.issuer,
      product: candidate.product.name,
      lastFour,
      openedOn: "",
      renewalDate: "",
      feeMinor: null,
      selectedProduct: candidate.product,
      source: candidate,
    });
  }

  async function confirmDiscoveredCard(candidate: CardIssuerCandidate, record: WalletRecord) {
    if (saving) return;
    if (record.data.issuerAccountRef !== candidate.issuerAccountRef || record.data.catalogProductId !== candidate.product.id) {
      setMessage("The issuer match changed since this draft was prepared. Refresh and review the current account match.");
      return;
    }
    const provenance = {
      sourceId: candidate.sourceLabel,
      evidenceRef: candidate.observationRef,
      capturedAt: candidate.observedAt,
      asOf: candidate.observedAt?.slice(0, 10) ?? null,
      policyVersion: "issuer-observation-owner-confirmed-v1",
    };
    const data = {
      ...record.data,
      sourceNamespace: "owner-confirmed-issuer-observation",
      lifecycle: "active",
      issuer: { status: "owner_confirmed", value: candidate.product.issuer, provenance,
        reason: "The owner confirmed this exact issuer account match; personalized account terms remain unverified." },
      product: { status: "owner_confirmed", value: candidate.product.name, provenance,
        reason: "The owner confirmed this exact product match; issuer benefits and personalized eligibility remain unverified." },
      issuerDiscoveryObservationRef: candidate.observationRef,
      issuerDiscoverySourceLabel: candidate.sourceLabel,
      issuerDiscoveryObservedAt: candidate.observedAt,
      issuerDiscoveryMatch: candidate.match ?? record.data.issuerDiscoveryMatch,
      catalogSnapshotVersion: candidate.catalogVersion,
      catalogProductProvenance: {
        sourceId: `opencard-db@${candidate.catalogVersion.split("@").at(-1)}`,
        evidenceRef: candidate.product.id,
        capturedAt: new Date().toISOString(),
        asOf: candidate.product.lastVerified,
        policyVersion: "public-product-hint-v1",
      },
      catalogProductId: candidate.product.id,
      catalogLastVerified: candidate.product.lastVerified,
      catalogSourceScopeNote: candidate.product.sourceScopeNote,
      catalogOfficialUrl: candidate.product.officialUrl,
      catalogOfficialUrlWithheld: candidate.product.officialUrlWithheld,
      catalogSources: candidate.product.sources,
      catalogSourceCount: candidate.product.sourceCount,
      catalogSourceOmissionCount: candidate.product.sourceOmissionCount,
      catalogBenefitOutlines: candidate.product.benefits,
      catalogSignupBonusHint: candidate.product.signupBonus,
    };

    setSaving(true);
    setMessage("");
    try {
      const response = await fetch(`/api/v1/wallet/records/${record.recordRef}`, {
        method: "PATCH", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ expectedVersion: record.version, clientActionId: crypto.randomUUID(), data,
        }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error === "version_conflict"
        ? "This card draft changed in another session. Refresh the wallet and review it again."
        : "The private card draft could not be updated.");
      let benefitSummary = "";
      if (candidate.product.benefits.length === 0) {
        benefitSummary = " No benefit descriptions are available for this product in the pinned snapshot; account terms remain unknown.";
      } else {
        try {
          const draftResponse = await fetch("/api/v1/wallet/benefits/catalog-drafts", {
            method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
            body: JSON.stringify({ accountRef: record.recordRef }),
          });
          const draftBody = await draftResponse.json();
          if (!draftResponse.ok) throw new Error("catalog_drafts_unavailable");
          benefitSummary = draftBody.createdCount > 0
            ? ` ${draftBody.createdCount} private benefit review drafts are ready; applicability and your account terms remain unknown.`
            : draftBody.alreadyPreparedCount > 0
              ? " Benefit review drafts are already prepared; applicability and your account terms remain unknown."
              : " No benefit outlines are available in this catalog snapshot.";
        } catch { benefitSummary = " Benefit preparation will retry in the background."; }
      }
      await refresh();
      setMessage(`Card confirmed. Public benefit review is prepared automatically.${benefitSummary}`);
    } catch (error) { setMessage(error instanceof Error ? error.message : "The private card draft could not be updated."); }
    finally { setSaving(false); }
  }

  async function dismissDiscoveredCard(record: WalletRecord) {
    if (saving) return;
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch(`/api/v1/wallet/records/${record.recordRef}`, {
        method: "PATCH", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ expectedVersion: record.version, clientActionId: crypto.randomUUID(),
          data: { ...record.data, lifecycle: "not_held" }, status: "archived" }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error === "version_conflict"
        ? "This card draft changed in another session. Refresh the wallet and review it again."
        : "The private card draft could not be updated.");
      await refresh();
      setMessage("Card marked not held and removed from active wallet workflows.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "The private card draft could not be updated."); }
    finally { setSaving(false); }
  }

  async function saveCard(input: {
    issuer: string;
    product: string;
    lastFour: string;
    openedOn: string;
    renewalDate: string;
    feeMinor: number | null;
    selectedProduct: CardCatalogProduct | null;
    source?: CardIssuerCandidate;
    formElement?: HTMLFormElement;
  }) {
    if (saving) return;
    if (input.source && records.some((record) => record.data.issuerAccountRef === input.source!.issuerAccountRef)) {
      setMessage("This issuer account is already linked to a held card.");
      return;
    }
    const recordRef = crypto.randomUUID();
    const capturedAt = new Date().toISOString();
    const source = input.source;
    const provenance = source
      ? { sourceId: source.sourceLabel, evidenceRef: source.observationRef, capturedAt: source.observedAt,
          asOf: source.observedAt?.slice(0, 10) ?? null, policyVersion: "issuer-observation-owner-confirmed-v1" }
      : { sourceId: "owner-manual-entry", evidenceRef: recordRef, capturedAt, asOf: capturedAt.slice(0, 10), policyVersion: "owner-entry-v1" };
    const sourced = (value: unknown, reason: string) => value === null || value === "" ?
      { status: "unknown", value: null, provenance, reason } :
      { status: source ? "owner_confirmed" : "owner_asserted", value, provenance, reason: source
        ? "The owner confirmed this held card from an exact catalog match to a private provider account name; issuer records were not independently checked."
        : "Entered by the owner; not independently verified against issuer records." };
    const catalogProvenance = input.selectedProduct ? {
      sourceId: input.source?.catalogVersion ?? "opencard-db@0.4.2",
      evidenceRef: input.selectedProduct.id,
      capturedAt,
      asOf: input.selectedProduct.lastVerified,
      policyVersion: "public-product-hint-v1",
    } : null;
    const publicFeeMinor = input.selectedProduct?.annualFee ? parseUsdMinor(input.selectedProduct.annualFee.amount.toFixed(2)) : null;
    const annualFee = input.feeMinor !== null
      ? sourced({ minor: input.feeMinor, currency: "USD" }, "Annual fee not entered")
      : publicFeeMinor !== null && catalogProvenance
        ? { status: "estimated", value: { minor: publicFeeMinor, currency: "USD" }, provenance: catalogProvenance,
            reason: "Public catalog fee hint only; verify the actual account and offer terms." }
        : sourced(null, "Annual fee not entered");
    const data = {
      id: recordRef,
      sourceNamespace: source ? "owner-confirmed-issuer-observation" : "owner-manual",
      issuerId: input.selectedProduct?.issuerId ?? input.issuer,
      productId: input.selectedProduct?.id ?? input.product,
      productVersionId: null,
      lifecycle: "active",
      openedOn: input.openedOn || null,
      closedOn: null,
      lastFour: input.lastFour || null,
      issuer: sourced(input.issuer, "Issuer was not entered"),
      product: sourced(input.product, "Product was not entered"),
      annualFee,
      renewalDate: sourced(input.renewalDate || null, "Owner has not supplied an exact account renewal date"),
      eligibility: { status: "unknown", value: null, provenance, reason: "Issuer rules and complete member application history are not connected." },
      bonus: { status: "unknown", value: null, provenance, reason: "No sourced offer terms or eligible posted activity are linked." },
      ...(source ? {
        issuerAccountRef: source.issuerAccountRef,
        issuerDiscoveryObservationRef: source.observationRef,
        issuerDiscoverySourceLabel: source.sourceLabel,
        issuerDiscoveryObservedAt: source.observedAt,
      } : {}),
      ...(input.selectedProduct ? {
        catalogProductId: input.selectedProduct.id,
        catalogSnapshotVersion: input.source?.catalogVersion ?? "opencard-db@0.4.2",
        catalogProductProvenance: catalogProvenance,
        catalogLastVerified: input.selectedProduct.lastVerified,
        catalogSourceScopeNote: input.selectedProduct.sourceScopeNote,
        catalogOfficialUrl: input.selectedProduct.officialUrl,
        catalogOfficialUrlWithheld: input.selectedProduct.officialUrlWithheld,
        catalogSources: input.selectedProduct.sources,
        catalogSourceCount: input.selectedProduct.sourceCount,
        catalogSourceOmissionCount: input.selectedProduct.sourceOmissionCount,
        catalogBenefitOutlines: input.selectedProduct.benefits,
        catalogSignupBonusHint: input.selectedProduct.signupBonus,
      } : {}),
    };
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/v1/wallet/records", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ recordRef, clientActionId: crypto.randomUUID(), recordType: "card_account", data }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error === "version_conflict" ? "This card was already submitted. Refresh the wallet." : "The private wallet record could not be saved.");
      let catalogDraftSummary = "";
      if (input.selectedProduct) {
        if (input.selectedProduct.benefits.length === 0) {
          catalogDraftSummary = " No benefit descriptions are available for this product in the pinned snapshot; account terms remain unknown.";
        } else {
          try {
            const draftResponse = await fetch("/api/v1/wallet/benefits/catalog-drafts", {
              method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ accountRef: recordRef }),
            });
            const draftBody = await draftResponse.json();
            if (!draftResponse.ok) throw new Error("catalog_drafts_unavailable");
            catalogDraftSummary = draftBody.createdCount > 0
              ? ` ${draftBody.createdCount} benefit review draft${draftBody.createdCount === 1 ? "" : "s"} prepared; terms and applicability remain unknown.`
              : draftBody.alreadyPreparedCount > 0
                ? " Benefit review drafts already prepared; terms and applicability remain unknown."
                : " No benefit outlines are available in this catalog snapshot.";
          } catch {
            catalogDraftSummary = " Public benefit drafts were not prepared; retry from Benefits.";
          }
        }
      }
      input.formElement?.reset();
      setSelectedCatalogProduct(null);
      await refresh();
      setMessage(source
        ? `Held card confirmed from an exact issuer-name match.${catalogDraftSummary}`
        : input.selectedProduct
          ? `Card saved from the pinned product catalog.${catalogDraftSummary}`
          : "Card saved privately as an owner assertion. Issuer eligibility and bonus progress remain unknown until supported by source evidence.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "The private wallet record could not be saved."); }
    finally { setSaving(false); }
  }

  return <div className="grid inbox-layout wallet-cards-workspace">
    <section className="card section-card">
      <h2>Add a held card</h2>
      <p>Choose a public product or enter one manually. Confirm account terms with your issuer.</p>
      <CardIssuerDiscovery records={records} onAdd={(candidate) => void addDiscoveredCard(candidate)}
        onConfirm={(candidate, record) => void confirmDiscoveredCard(candidate, record)}
        onDismiss={(record) => void dismissDiscoveredCard(record)} saving={saving} />
      <CardCatalogPicker selectedProductId={selectedCatalogProduct?.id ?? null} onSelect={(candidate) => {
        setSelectedCatalogProduct(candidate);
        if (issuerInput.current) issuerInput.current.value = candidate.issuer;
        if (productInput.current) productInput.current.value = candidate.name;
        setMessage("");
      }} />
      <form className="wallet-form" onSubmit={createCard}>
        <label>Issuer<input ref={issuerInput} name="issuer" autoComplete="off" maxLength={120} required onChange={() => setSelectedCatalogProduct(null)} /></label>
        <label>Product<input ref={productInput} name="product" autoComplete="off" maxLength={120} required onChange={() => setSelectedCatalogProduct(null)} /></label>
        <label>Last four digits (optional)<input name="lastFour" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} autoComplete="off" /></label>
        <label>Opened on (optional)<input name="openedOn" type="date" /></label>
        <label>Annual fee in USD (optional)<input name="annualFee" inputMode="decimal" placeholder={selectedCatalogProduct?.annualFee ? `${selectedCatalogProduct.annualFee.amount.toFixed(2)} · public hint` : "Unknown"} autoComplete="off" /></label>
        <label>Exact renewal date (optional)<input name="renewalDate" type="date" /></label>
        <button className="button button-primary" type="submit" disabled={saving}>{saving ? "Saving encrypted record…" : "Save held card"}</button>
      </form>
      {message && <p className="form-message" role="status" aria-live="polite">{message}</p>}
    </section>
    <section className="card section-card">
      <div className="section-heading"><div><h2>My card accounts</h2><p>Private to the member who created each record.</p></div><button className="button" type="button" onClick={() => void refresh()}>Refresh</button></div>
      {loading ? <p role="status">Loading wallet…</p> : records.length === 0 ? <div className="empty-box"><h3 className="empty-title">No card accounts</h3><p className="empty-copy">Add the first card with the owner form. No eligibility or rewards are inferred.</p></div> :
        <div className="wallet-card-list">{records.map((record) => <article className="wallet-card-row" key={record.recordRef}>
          <div className="wallet-card-title"><strong>{String(factValue(record.data, "product") ?? record.data.productId ?? "Card product not entered")}</strong><span>{String(factValue(record.data, "issuer") ?? record.data.issuerId ?? "Issuer not entered")}{typeof record.data.lastFour === "string" ? ` · ···· ${record.data.lastFour}` : ""}</span></div>
          {typeof record.data.catalogSourceScopeNote === "string" && <p role="note">{record.data.catalogSourceScopeNote}{typeof record.data.catalogProductId === "string" && CATALOG_SCOPE_EVIDENCE_BY_PRODUCT_ID[record.data.catalogProductId] && <> <a className="wallet-source-link" href={CATALOG_SCOPE_EVIDENCE_BY_PRODUCT_ID[record.data.catalogProductId].url} target="_blank" rel="noopener noreferrer">{CATALOG_SCOPE_EVIDENCE_BY_PRODUCT_ID[record.data.catalogProductId].label}</a></>}</p>}
          {record.data.lifecycle === "discovered" && <p className="muted-small">Private source match. Confirm the account before treating personal terms or eligibility as known.</p>}
          {record.data.lifecycle === "not_held" && <p className="muted-small">Owner marked this source account as not held; it is excluded from active wallet workflows.</p>}
          <dl><div><dt>Status</dt><dd>{String(record.data.lifecycle ?? "unknown").replaceAll("_", " ")}</dd></div><div><dt>Annual fee</dt><dd>{feeLabel(record.data)}</dd></div><div><dt>Renewal</dt><dd>{dateLabel(factValue(record.data, "renewalDate"))}</dd></div><div><dt>Eligibility</dt><dd>Unknown · source rules and application coverage unavailable</dd></div></dl>
          {Array.isArray(record.data.catalogBenefitOutlines) && record.data.catalogBenefitOutlines.length > 0 && <details className="wallet-card-catalog-outline">
            <summary>Public catalog outline · {record.data.catalogBenefitOutlines.length} benefit descriptions</summary>
            <p>Public snapshot · last verified {String(record.data.catalogLastVerified ?? "unknown")} · attribution and account applicability are unverified.</p>
            {(record.data.catalogOfficialUrlWithheld === true || (Number.isSafeInteger(record.data.catalogSourceOmissionCount) && Number(record.data.catalogSourceOmissionCount) > 0)) && <p role="note">{record.data.catalogOfficialUrlWithheld === true && "The official product URL is withheld by the wallet’s sensitive-identifier filter. "}{Number.isSafeInteger(record.data.catalogSourceOmissionCount) && Number(record.data.catalogSourceOmissionCount) > 0 && `${Number(record.data.catalogSourceOmissionCount)} of ${Number(record.data.catalogSourceCount)} cited source URLs are withheld by the wallet’s sensitive-identifier filter; cited-source coverage is partial.`}</p>}
            <ul>{record.data.catalogBenefitOutlines.map((raw, index) => {
              const benefit = raw && typeof raw === "object" ? raw as { id?: unknown; title?: unknown; category?: unknown; description?: unknown; source?: unknown } : {};
              const source = benefit.source === "issuer" ? "Issuer source" : benefit.source === "co-brand" ? "Co-brand source" : benefit.source === "network" ? "Network source" : "Community source";
              return <li key={`${String(benefit.id ?? "benefit")}-${index}`}><strong>{String(benefit.title ?? "Benefit title unavailable")}</strong><span className="muted-small">{typeof benefit.category === "string" ? `${benefit.category} · ` : ""}{source}</span>{typeof benefit.description === "string" && <span>{benefit.description}</span>}</li>;
            })}</ul>
            {safeCatalogUrl(record.data.catalogOfficialUrl) && <a href={safeCatalogUrl(record.data.catalogOfficialUrl)!} target="_blank" rel="noreferrer">Review issuer product page</a>}
            {otherCatalogSourceUrls(record.data).length > 0 && <details>
              <summary>Other cited sources</summary>
              <ul>{otherCatalogSourceUrls(record.data).map((href) => <li key={href}><a href={href} target="_blank" rel="noreferrer">{new URL(href).hostname}</a></li>)}</ul>
            </details>}
          </details>}
          <div className="muted-small">Record {record.recordRef} · version {record.version} · {record.status === "active" ? "Active private record" : record.status}</div>
        </article>)}</div>}
      {nextCursor && <button className="button" type="button" onClick={() => void loadMore()} disabled={loadingMore} aria-label="Load more card accounts">{loadingMore ? "Loading…" : `Load 100 more · ${records.length} shown`}</button>}
      <div className="status-line"><span className="status-mark" aria-hidden="true" /><span>Source coverage: <strong>unknown</strong>. Owner-entered card records do not prove issuer account completeness, eligibility, or sourced reward terms.</span></div>
    </section>
  </div>;
}
