"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { EvidenceFacts } from "./evidence-facts";

type ConnectorStatus = {
  connectorId: string;
  sourceAccountId: string;
  sourceOwnerRole: "owner" | "member";
  provider: string;
  authorizationKind: string;
  capabilities: string[];
  permittedUseRef: string | null;
  recordedCostMinor: number;
  recordedCostCurrency: string;
  sourceConsentActive: boolean;
  status: string;
  lastPollAt: string | null;
  lastAttemptAt: string | null;
  lastSuccessfulReadAt: string | null;
  coverage: "unknown";
  providerRevocationStatus: string;
  disclosureVersion: string | null;
  automaticPurchaseReviews: boolean;
  automaticEventObservations: boolean;
  automaticReturnQrImages: boolean;
  automaticReturnQrJpegs: boolean;
  amazonAccountMapping: {
    mappingRef: string;
    amazonAccountLabel: string;
    state: "active" | "revoked";
    createdAt: string;
    revokedAt: string | null;
  } | null;
};

type ConnectorSummary = {
  configured: boolean;
  disclosureVersion: string;
  requestedScope: string;
  connectors: ConnectorStatus[];
  coverage: "unknown";
};

type GmailImportResult = {
  importBatchId: string;
  createdAt: string;
  providerTimestamp: string | null;
  state: string;
  errorCode: string | null;
  actionId: string;
  coverage: "unknown";
  purchaseReviewRef?: string | null;
  automaticPurchaseReviewState?: "created_pending_review" | "blocked" | "paused" | null;
  automaticallyObservedOrderCount?: number | null;
  automaticPurchaseReviewRetryCount?: number | null;
  automaticPurchaseReviewNextRetryAt?: string | null;
  automaticEventObservationState?: "captured_unverified" | "blocked" | "paused" | null;
  eventOrderCorrelationState?: "not_checked" | "missing_reference" | "unmatched" | "ambiguous" | "matched_unverified" | null;
  returnPackageCorrelationState?: "not_checked" | "missing_order" | "no_package" | "tracking_unknown" | "tracking_mismatch" | "ambiguous" | "matched_unverified" | null;
  matchedPurchaseReviewRef?: string | null;
  amazonAccountLabel?: string | null;
};

type EmailFact<T = unknown> = { value: T | null; status: string; reason?: string | null };
type AmazonItemCandidate = {
  ordinal: number;
  itemName: EmailFact;
  quantity: EmailFact;
  lineTotal: EmailFact;
  deliveredOn: EmailFact;
  returnBy: EmailFact;
  returnEligibility: EmailFact;
  eligibleReturnMethods: EmailFact;
};
type AmazonOrderCandidate = {
  kind: "amazon_order_confirmation_candidate";
  adapterVersion: string;
  state: "owner_review_required";
  sourceTrust: "unverified";
  coverageStatus: "unknown";
  merchantMarker?: EmailFact;
  orderReference?: EmailFact;
  orderDate?: EmailFact;
  orderTotal?: EmailFact;
  items?: EmailFact<{ [key: string]: unknown }[]>;
  itemsCoverage?: EmailFact;
  deliveryStatus?: EmailFact;
  returnDeadline?: EmailFact;
  eligibleReturnMethods?: EmailFact;
};
type AmazonEventCandidate = {
  kind: "amazon_message_event_candidate";
  adapterVersion: string;
  state: "owner_review_required";
  sourceTrust: "unverified";
  coverageStatus: "unknown";
  eventType: EmailFact<string>;
  matchedEventTypes: string[];
  orderReference: EmailFact<string>;
  eventDate: EmailFact<string>;
  refundAmount: EmailFact;
  carrier: EmailFact<string>;
  trackingIdentifier: EmailFact<string>;
  canonicalEffects: EmailFact<boolean>;
  returnEligibility: EmailFact;
  eligibleReturnMethods: EmailFact;
};
type ReturnReceiptCandidate = {
  kind: "carrier_return_receipt_candidate";
  adapterVersion: string;
  state: "owner_review_required";
  sourceTrust: "unverified";
  coverageStatus: "unknown";
  eventType: EmailFact<string>;
  acceptanceEvidence: EmailFact<string>;
  receiptTimestamp: EmailFact<string>;
  receiptLocation: EmailFact<string>;
  trackingIdentifier: EmailFact<string>;
  carrier: EmailFact<string>;
  orderReference: EmailFact<string>;
  acceptedStatus: EmailFact<string>;
  returnPackageMatch: EmailFact<string>;
  canonicalEffects: EmailFact<boolean>;
};
type MessageIdentifierList = EmailFact<string[]> & { observedCount?: number; omittedCount?: number; invalidCount?: number; truncated?: boolean };
type ForwardedIdentifiers = EmailFact<{ messageId: EmailFact<string> }[]> & { observedCount?: number; omittedCount?: number; invalidCount?: number; truncated?: boolean };
type MessageIdentity = {
  sourceTrust: "unverified";
  messageId: EmailFact<string>;
  inReplyTo: MessageIdentifierList;
  references: MessageIdentifierList;
  forwardedOriginalMessageIdentifiers: ForwardedIdentifiers;
};
type EmailObservation = {
  classification?: EmailFact;
  messageIdentity?: MessageIdentity;
  orderId?: EmailFact;
  orderDate?: EmailFact;
  orderTotal?: EmailFact;
  attachmentCount?: EmailFact;
  amazonOrderCandidate?: AmazonOrderCandidate;
  amazonEventCandidate?: AmazonEventCandidate;
  returnReceiptCandidate?: ReturnReceiptCandidate;
};
type GmailImportDetail = {
  state: string;
  coverage: "unknown";
  errorCode?: string | null;
  purchaseReviewRef?: string | null;
  preview?: { observations?: EmailObservation[] };
};

const DISCLOSURE_VERSION = "gmail-readonly-data-use-v6";

function formatDate(value: string | null, missing = "Never") {
  if (!value) return missing;
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "Unknown" : date.toLocaleString();
}

function formatFreshnessDate(value: string | null, missing: string) {
  if (!value) return missing;
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "Unknown" : new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium", timeStyle: "short",
  }).format(date);
}

function automaticRetryWhen(value: string) {
  const due = Date.parse(value);
  if (!Number.isFinite(due)) return "the next worker run";
  return due <= Date.now() ? "when the worker is available" : formatFreshnessDate(value, "the next worker run");
}

function capabilityLabel(value: string) {
  const labels: Record<string, string> = {
    "email.order": "Order confirmation mail",
    "email.refund": "Refund mail",
    "email.return": "Return mail",
    "email.source_message": "Source message evidence",
  };
  return labels[value] ?? value.replaceAll("_", " ").replaceAll(".", " ");
}

export function GmailConnector() {
  const [summary, setSummary] = useState<ConnectorSummary | null>(null);
  const [imports, setImports] = useState<GmailImportResult[]>([]);
  const [nextImportCursor, setNextImportCursor] = useState<string | null>(null);
  const [previewByImport, setPreviewByImport] = useState<Record<string, GmailImportDetail>>({});
  const [previewBusyId, setPreviewBusyId] = useState<string | null>(null);
  const [purchaseReviewBusyId, setPurchaseReviewBusyId] = useState<string | null>(null);
  const [loadingMoreImports, setLoadingMoreImports] = useState(false);
  const [disclosureRead, setDisclosureRead] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [automaticPurchaseReviews, setAutomaticPurchaseReviews] = useState(false);
  const [automaticEventObservations, setAutomaticEventObservations] = useState(false);
  const [automaticReturnQrImages, setAutomaticReturnQrImages] = useState(false);
  const [automaticReturnQrJpegs, setAutomaticReturnQrJpegs] = useState(false);
  const [amazonAccountLabels, setAmazonAccountLabels] = useState<Record<string, string>>({});
  const [mappingBusyId, setMappingBusyId] = useState<string | null>(null);
  const [mappingMessage, setMappingMessage] = useState("");
  const [mappingError, setMappingError] = useState("");
  const [query, setQuery] = useState("category:purchases OR from:amazon.com OR from:ups.com OR from:fedex.com OR from:usps.com OR from:dhl.com");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    try {
      const [response, importsResponse] = await Promise.all([
        fetch("/api/v1/connectors/google-gmail", { credentials: "same-origin", cache: "no-store" }),
        fetch("/api/v1/connectors/google-gmail/imports?limit=25", { credentials: "same-origin", cache: "no-store" }),
      ]);
      const [body, importsBody] = await Promise.all([response.json(), importsResponse.json()]);
      if (!response.ok || !importsResponse.ok) throw new Error(body.error === "not_found" || importsBody.error === "not_found" ? "Gmail settings and imports are private to the account holder." : "Could not load Gmail connection status.");
      setSummary(body as ConnectorSummary);
      setImports((importsBody.imports ?? []) as GmailImportResult[]);
      setNextImportCursor(typeof importsBody.nextCursor === "string" ? importsBody.nextCursor : null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load Gmail connection status.");
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    const state = new URLSearchParams(window.location.search).get("gmail");
    if (state === "duplicate-mailbox") setMessage("That Gmail mailbox is already connected to this account. No second feed was saved.");
    else if (state === "source-check-pending") setMessage("An older Gmail connection needs the current privacy check. Revoke it in Connection status, then connect it again after reviewing the new disclosure.");
    else if (state === "connected") setMessage("Gmail connected. Background intake will start after the worker’s next check; source coverage remains unknown.");
    else if (state === "not-connected") setMessage("Gmail authorization was not completed. No mailbox feed was added.");
    else if (state === "unavailable") setError("Gmail could not be connected. Review the source status and try again.");
  }, []);

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!summary?.configured || !accepted || !query.trim() || ((automaticReturnQrImages || automaticReturnQrJpegs) && !automaticEventObservations)) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/connectors/google-gmail", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmed: true, disclosureVersion: DISCLOSURE_VERSION, query: query.trim(), automaticPurchaseReviews, automaticEventObservations, automaticReturnQrImages, automaticReturnQrJpegs }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error === "gmail_oauth_not_configured" ? "Google OAuth is not configured for this private deployment. Use the file import until its owner configures the no-cost client." :
        body.error === "gmail_existing_mailbox_identity_unknown" ? "An older Gmail connection needs the current privacy check. Revoke it in Connection status, then connect it again after reviewing the new disclosure." :
        body.error === "gmail_revocation_pending" ? "Wait for the existing Gmail revocation attempt to finish before changing sources." :
        "The Gmail connection could not be started.");
      const authorization = new URL(body.authorizationUrl);
      if (authorization.origin !== "https://accounts.google.com" || authorization.pathname !== "/o/oauth2/v2/auth") throw new Error("The authorization destination was rejected.");
      window.location.assign(authorization.toString());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The Gmail connection could not be started.");
      setBusy(false);
    }
  }

  async function disconnect(connectorId: string) {
    if (!window.confirm("Revoke Family OS access to this Gmail connection? Existing previews and any separately saved encrypted source artifacts will remain private household records.")) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/connectors/google-gmail", {
        method: "DELETE",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ connectorId, confirmed: true }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error("The Gmail connection could not be revoked.");
      setMessage(body.providerRevocationStatus === "confirmed" ? "Google confirmed token revocation. Existing previews and saved encrypted source artifacts remain private." : "Access was disabled locally. Google token revocation is still pending or unconfirmed; existing previews and saved encrypted artifacts remain private.");
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The Gmail connection could not be revoked.");
    } finally { setBusy(false); }
  }

  async function saveAmazonAccountMapping(connector: ConnectorStatus) {
    const accountLabel = (amazonAccountLabels[connector.connectorId] ?? connector.amazonAccountMapping?.amazonAccountLabel ?? "").trim();
    if (accountLabel.length < 2) {
      setMappingError("Enter a short label for this Amazon account.");
      return;
    }
    if (!window.confirm(`Use “${accountLabel}” as this mailbox’s Amazon account label? The same label on another authorized mailbox lets Family OS link exact order references across them. This is your assertion; Amazon identity is not verified.`)) return;
    setMappingBusyId(connector.connectorId);
    setMappingError("");
    setMappingMessage("");
    try {
      const response = await fetch("/api/v1/connectors/google-gmail/account-mapping", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ connectorId: connector.connectorId, confirmed: true, accountLabel }),
      });
      const body = await response.json();
      if (!response.ok) {
        if (body.error === "gmail_event_observation_consent_required") throw new Error("Reconnect Gmail and explicitly enable lifecycle evidence before account matching can be used.");
        throw new Error("The Amazon account label could not be saved.");
      }
      setAmazonAccountLabels((current) => ({ ...current, [connector.connectorId]: body.amazonAccountLabel }));
      setMappingMessage("Saved. Exact-reference matching is enabled; source coverage remains unknown.");
      await refresh();
    } catch (reason) {
      setMappingError(reason instanceof Error ? reason.message : "The Amazon account label could not be saved.");
    } finally { setMappingBusyId(null); }
  }

  async function revokeAmazonAccountMapping(connector: ConnectorStatus) {
    if (!window.confirm("Remove your Amazon account label? Existing possible order links from this mailbox will be detached. Encrypted source evidence and purchase reviews remain private to you.")) return;
    setMappingBusyId(connector.connectorId);
    setMappingError("");
    setMappingMessage("");
    try {
      const response = await fetch("/api/v1/connectors/google-gmail/account-mapping", {
        method: "DELETE",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ connectorId: connector.connectorId, confirmed: true }),
      });
      if (!response.ok) throw new Error("The Amazon account label could not be removed.");
      setAmazonAccountLabels((current) => { const next = { ...current }; delete next[connector.connectorId]; return next; });
      setMappingMessage("Removed. Possible order links from this inbox were detached.");
      await refresh();
    } catch (reason) {
      setMappingError(reason instanceof Error ? reason.message : "The Amazon account label could not be removed.");
    } finally { setMappingBusyId(null); }
  }

  async function toggleImportPreview(importBatchId: string) {
    if (previewByImport[importBatchId]) {
      setPreviewByImport((current) => { const next = { ...current }; delete next[importBatchId]; return next; });
      return;
    }
    setPreviewBusyId(importBatchId);
    setError("");
    try {
      const response = await fetch(`/api/v1/connectors/google-gmail/imports/${encodeURIComponent(importBatchId)}`, { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error("This private email review could not be opened.");
      setPreviewByImport((current) => ({ ...current, [importBatchId]: body as GmailImportDetail }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "This private email review could not be opened.");
    } finally { setPreviewBusyId(null); }
  }

  async function createPurchaseReview(importBatchId: string) {
    if (!window.confirm("Create a private purchase review from this authorized Gmail message? Family OS will re-fetch the exact message, store its original encrypted, and require a fresh local malware scan. Orders and items will remain unverified until you review them; no merchant action will be sent.")) return;
    setPurchaseReviewBusyId(importBatchId);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/connectors/google-gmail/imports/${encodeURIComponent(importBatchId)}/purchase-review`, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmed: true }),
      });
      const body = await response.json();
      if (!response.ok) {
        if (body.error === "source_content_not_safe_to_retain") throw new Error("This message contains sensitive credential or payment data, or an attachment that cannot be screened for it. No source artifact or purchase review was created. Use a sanitized export instead.");
        if (body.error === "local_source_scan_blocked") throw new Error(`The local malware scan did not pass (${body.scanStatus ?? "blocked"}). No purchase review was created. The original remains encrypted and private. Install or update the local scanner, then retry, or use file import.`);
        if (body.error === "gmail_not_connected" || body.error === "authorization_revoked" || response.status === 404) throw new Error("Gmail access or disclosure consent is no longer current. No purchase review was created.");
        if (body.error?.startsWith("gmail_")) throw new Error("The authorized Gmail message could not be rechecked. No purchase review was created; source coverage remains unknown.");
        throw new Error("This message does not contain a supported Amazon order candidate, or its source could not be verified. No purchase review was created.");
      }
      const reviewRef = typeof body.review?.reviewRef === "string" ? body.review.reviewRef : null;
      setPreviewByImport((current) => ({ ...current, [importBatchId]: { ...current[importBatchId], purchaseReviewRef: reviewRef } }));
      setMessage(reviewRef ? "Purchase review created. Its order and items remain unverified until you review them; source coverage is unknown." : "Purchase review created with an unknown reference; refresh the private import list to open it.");
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The purchase review could not be created.");
    } finally { setPurchaseReviewBusyId(null); }
  }

  async function loadMoreImports() {
    if (!nextImportCursor) return;
    setLoadingMoreImports(true);
    setError("");
    try {
      const url = new URL("/api/v1/connectors/google-gmail/imports", window.location.origin);
      url.searchParams.set("limit", "25");
      url.searchParams.set("cursor", nextImportCursor);
      const response = await fetch(url, { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error("Older private email reviews could not be loaded.");
      setImports((current) => [...current, ...(body.imports ?? []) as GmailImportResult[]]);
      setNextImportCursor(typeof body.nextCursor === "string" ? body.nextCursor : null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Older private email reviews could not be loaded.");
    } finally { setLoadingMoreImports(false); }
  }

  function factText(fact: EmailFact | undefined, compact = false) {
    if (!fact) return "Unknown";
    if (fact.value === null || fact.value === undefined) return compact ? "Unknown" : `Unknown · ${(fact.reason ?? "not extracted").replaceAll("_", " ")}`;
    if (typeof fact.value === "object" && !Array.isArray(fact.value)) {
      const amount = fact.value as { minor?: unknown; currency?: unknown };
      if (Number.isSafeInteger(amount.minor) && typeof amount.currency === "string" && /^[A-Z]{3}$/.test(amount.currency)) {
        const zeroDecimal = new Set(["BIF", "CLP", "DJF", "GNF", "ISK", "JPY", "KMF", "KRW", "PYG", "RWF", "UGX", "UYI", "VND", "VUV", "XAF", "XOF", "XPF"]);
        const threeDecimal = new Set(["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"]);
        const scale = zeroDecimal.has(amount.currency) ? 0 : threeDecimal.has(amount.currency) ? 3 : 2;
        const unit = 10n ** BigInt(scale);
        const minor = BigInt(amount.minor as number);
        const absolute = minor < 0n ? -minor : minor;
        const whole = (absolute / unit).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
        const fraction = scale ? `.${(absolute % unit).toString().padStart(scale, "0")}` : "";
        return `${amount.currency} ${minor < 0n ? "-" : ""}${whole}${fraction}${compact ? "" : ` · ${fact.status.replaceAll("_", " ")}`}`;
      }
      return `Unavailable · ${fact.status.replaceAll("_", " ")}`;
    }
    return `${String(fact.value)}${compact ? "" : ` · ${fact.status.replaceAll("_", " ")}`}`;
  }

  function factReason(fact: EmailFact | undefined) {
    if (!fact?.reason) return undefined;
    return `Unknown: ${fact.reason.replaceAll("_", " ")}`;
  }

  function identifierListText(fact: MessageIdentifierList | undefined) {
    if (!fact) return "Unknown";
    const values = Array.isArray(fact.value) ? fact.value : [];
    if (values.length === 0) return `Unknown · ${identifierUnknownReason(fact)}`;
    const notes = identifierLimitNotes(fact);
    return `${values.join(" ")}${notes.length ? ` · ${notes.join(" · ")}` : ""}`;
  }

  function forwardedIdentifierText(identity: MessageIdentity) {
    const values = identity.forwardedOriginalMessageIdentifiers?.value ?? [];
    const identifiers = values.map((row) => row.messageId?.value).filter((value): value is string => typeof value === "string");
    if (!identifiers.length) return `Unknown · ${identifierUnknownReason(identity.forwardedOriginalMessageIdentifiers)}`;
    const notes = identifierLimitNotes(identity.forwardedOriginalMessageIdentifiers);
    return `${identifiers.join(" ")}${notes.length ? ` · ${notes.join(" · ")}` : ""}`;
  }

  function identifierLimitNotes(fact: { invalidCount?: number; omittedCount?: number; truncated?: boolean }) {
    return [
      fact.invalidCount ? `${fact.invalidCount} invalid value${fact.invalidCount === 1 ? "" : "s"} skipped` : "",
      fact.omittedCount ? `${fact.omittedCount} additional value${fact.omittedCount === 1 ? "" : "s"} not shown` : "",
      fact.truncated ? "header exceeds parser limit; remaining values unknown" : "",
    ].filter(Boolean);
  }

  function identifierUnknownReason(fact: EmailFact | undefined) {
    if (!fact?.reason) return "not present";
    if (fact.reason.includes("not_present") || fact.reason.includes("not_found_in_recognized_header_block")) return "not present";
    return `present but unusable · ${fact.reason.replaceAll("_", " ")}`;
  }

  function identifierIssue(label: string, fact: EmailFact | undefined, hasValue: boolean) {
    if (!fact) return null;
    if (hasValue && fact.status !== "partial") return null;
    if (!hasValue && (!fact.reason || fact.reason.includes("not_present") || fact.reason.includes("not_found_in_recognized_header_block"))) return null;
    const details = "invalidCount" in fact || "omittedCount" in fact || "truncated" in fact
      ? identifierLimitNotes(fact as MessageIdentifierList).join(" · ")
      : "";
    const reason = fact.reason && !fact.reason.includes("invalid_message_identifiers_omitted") && !fact.reason.includes("message_identifier_field_over_limit")
      ? fact.reason.replaceAll("_", " ") : "";
    return `${label}: ${[details, reason].filter(Boolean).join(" · ") || "present but incomplete"}`;
  }

  function eventTypeText(fact: EmailFact<string>) {
    if (typeof fact.value !== "string") return factText(fact);
    const label = fact.value.replaceAll("_", " ");
    return `${label.charAt(0).toUpperCase()}${label.slice(1)} · ${fact.status.replaceAll("_", " ")}`;
  }

  return <div id="gmail-connector" className="grid gmail-workspace" data-testid="gmail-connector">
    <section className="card section-card">
      <div className="section-heading">
        <div><h2>Gmail read-only import</h2><p>Owners and members can connect only their own mailbox. Imports stay private until explicitly shared.</p></div>
      </div>
      <div className="gmail-disclosure" aria-label="Gmail data use disclosure">
        <h3>Data and automation</h3>
        <p className="gmail-disclosure-summary"><strong>Read-only inbox access.</strong> Opted-in messages are encrypted only after a clean scan. A Gmail profile address is encrypted to prevent duplicate mailbox connections; it is not shown or exported.</p>
        <details className="gmail-disclosure-details" onToggle={(event) => { if (event.currentTarget.open) setDisclosureRead(true); }}>
          <summary>Review access, retention and action limits</summary>
          <ul>
            <li><strong>Access:</strong> Google grants mailbox-wide read-only scope; this query narrows fetched messages, not Google permissions.</li>
            <li><strong>Mailbox identity:</strong> Family OS requests only the Gmail profile address to prevent the same mailbox from being connected twice. It stays inside the encrypted private credential bundle and never appears in the source register, logs or exports.</li>
            <li><strong>Retention:</strong> Raw mail is discarded by default. Opted-in messages are encrypted only after a clean local scan; unsafe or unscannable messages are blocked.</li>
            <li><strong>Return QR images:</strong> PNG/JPEG capture is optional, with separate consent per format. Only one exact-order Amazon image with a decodable QR is retained. The original stays encrypted; QR text is discarded. Visible text outside the QR is not screened.</li>
            <li><strong>Effects:</strong> Automation saves private, unverified order observations or review records. It never confirms merchant deadlines, return eligibility, card payments or refunds, and never writes to Gmail or submits merchant or issuer actions. Google restricted-scope review is required before deployment.</li>
          </ul>
        </details>
      </div>
      <form className="gmail-form" onSubmit={connect}>
        <label htmlFor="gmail-search-query">Gmail search query to review</label>
        <input id="gmail-search-query" name="query" type="text" maxLength={512} autoComplete="off" placeholder="category:purchases OR from:amazon.com OR from:ups.com" value={query} onChange={(event) => setQuery(event.currentTarget.value)} required />
        <p className="gmail-note">Starts with Gmail Purchases plus Amazon, UPS, FedEx, USPS and DHL. Connect each mailbox that carries these updates. A selected search cannot prove complete history.</p>
        <label className="gmail-confirmation"><input type="checkbox" aria-describedby={!disclosureRead ? "gmail-disclosure-gate" : undefined} disabled={!disclosureRead} checked={accepted} onChange={(event) => setAccepted(event.currentTarget.checked)} /> I have read this disclosure and authorize Family OS to request this Gmail search after Google asks me to sign in and approve access.</label>
        {!disclosureRead && <p className="gmail-note" id="gmail-disclosure-gate" role="status">Review the full data-use details to enable authorization.</p>}
        <label className="gmail-confirmation gmail-automation-consent"><input type="checkbox" checked={automaticPurchaseReviews} onChange={(event) => setAutomaticPurchaseReviews(event.currentTarget.checked)} /><span className="gmail-consent-copy"><strong>Automatically capture supported Amazon confirmations</strong><span>Complete, consistent messages are saved as private, unverified orders. Incomplete or conflicting facts stay in review; you choose keep or return for each item.</span></span></label>
        <label className="gmail-confirmation gmail-automation-consent"><input type="checkbox" checked={automaticEventObservations} onChange={(event) => { const enabled = event.currentTarget.checked; setAutomaticEventObservations(enabled); if (!enabled) { setAutomaticReturnQrImages(false); setAutomaticReturnQrJpegs(false); } }} /><span className="gmail-consent-copy"><strong>Retain order and return evidence automatically</strong><span>Selected-query order updates, carrier receipts, and exact-order return-label PDFs with readable text · private, encrypted, malware-scanned, and unverified.</span></span></label>
        <label className="gmail-confirmation gmail-automation-consent"><input type="checkbox" checked={automaticReturnQrImages} disabled={!automaticEventObservations} onChange={(event) => setAutomaticReturnQrImages(event.currentTarget.checked)} /><span className="gmail-consent-copy"><strong>Also retain Amazon return QR PNGs</strong><span>One exact-order PNG with a decodable QR. Original stays encrypted and private; QR text is never saved. Visible text is not screened.</span></span></label>
        <label className="gmail-confirmation gmail-automation-consent"><input type="checkbox" checked={automaticReturnQrJpegs} disabled={!automaticEventObservations} onChange={(event) => setAutomaticReturnQrJpegs(event.currentTarget.checked)} /><span className="gmail-consent-copy"><strong>Also retain Amazon return QR JPEGs</strong><span>Separate opt-in. One exact-order JPG/JPEG with a decodable QR. Original stays encrypted and private; QR text is never saved. Visible text is not screened.</span></span></label>
        <button className="button button-primary" type="submit" disabled={!summary?.configured || !accepted || !query.trim() || busy}>{busy ? "Preparing secure authorization…" : summary?.connectors.some((item) => item.status === "connected") ? "Add another Gmail mailbox" : "Continue to Google authorization"}</button>
        {!summary?.configured && <p className="gmail-note" role="status">Google OAuth is not configured. No connection request can be made here. <Link href="/inbox">Open private file import inbox</Link>.</p>}
      </form>
    {error && <p className="form-message gmail-feedback" role="alert">{error}</p>}
    {message && <p className="form-message gmail-feedback" role="status">{message}</p>}
    </section>

    <section className="section-card gmail-status-section">
      <div className="section-heading"><div><h2>Connection status</h2><p>Provider status never proves complete source coverage.</p></div><button className="button" type="button" onClick={() => void refresh()} disabled={busy}>Refresh</button></div>
      {summary === null ? <p role="status">Loading private source status…</p> : summary.connectors.length === 0 ? <div className="empty-box gmail-status-empty"><h3 className="empty-title">No Gmail connection</h3><p className="empty-copy">No mailbox access has been granted. Nothing is read in the background.</p></div> : <div className="order-list">
        {summary.connectors.map((connector) => <article className="gmail-status" key={connector.connectorId}>
          <div><strong>{connector.amazonAccountMapping?.state === "active" ? connector.amazonAccountMapping.amazonAccountLabel : `Gmail source ${connector.sourceAccountId.slice(0, 6)}`}</strong><span className="state-chip">{connector.status.replaceAll("_", " ")}</span></div>
          <dl data-testid="gmail-source-freshness">
            <div><dt>Last attempt</dt><dd><time data-testid="gmail-last-attempt" dateTime={connector.lastAttemptAt ?? undefined}>{formatFreshnessDate(connector.lastAttemptAt, "Not recorded")}</time></dd></div>
            <div><dt>Last successful read</dt><dd><time data-testid="gmail-last-successful-read" dateTime={connector.lastSuccessfulReadAt ?? undefined}>{formatFreshnessDate(connector.lastSuccessfulReadAt, "No successful read yet")}</time></dd></div>
            <div><dt>Source coverage</dt><dd>Unknown</dd></div>
            <div><dt>Auto order review</dt><dd>{connector.automaticPurchaseReviews ? "On" : "Off"}</dd></div>
            <div><dt>Auto event evidence</dt><dd>{connector.automaticEventObservations ? "On" : "Off"}</dd></div>
            <div><dt>Return QR images</dt><dd>{connector.automaticReturnQrImages ? "On" : "Off"}</dd></div>
            <div><dt>Return QR JPEGs</dt><dd>{connector.automaticReturnQrJpegs ? "On" : "Off"}</dd></div>
            <div><dt>Token revocation</dt><dd>{connector.providerRevocationStatus.replaceAll("_", " ")}</dd></div>
          </dl>
          <details className="gmail-source-register" data-testid="gmail-source-register">
            <summary><strong>Source register</strong><span>Private source</span></summary>
            <dl>
              <div><dt>Source owner</dt><dd>{connector.sourceOwnerRole === "owner" ? "Household owner" : connector.sourceOwnerRole === "member" ? "Household member" : "Unknown"}</dd></div>
              <div><dt>Authorization</dt><dd>{connector.provider === "google-gmail" && connector.authorizationKind === "owner_oauth" ? "Account-holder-approved Google OAuth · read-only" : "Unknown authorization"}</dd></div>
              <div><dt>Consent</dt><dd>{connector.sourceConsentActive ? "Active" : "Revoked"}</dd></div>
              <div><dt>Permitted use</dt><dd>{connector.permittedUseRef === "gmail_readonly_import" ? "Selected order and lifecycle email" : "Account-holder-authorized source use"}</dd></div>
              <div><dt>Capabilities</dt><dd><ul>{connector.capabilities.map((capability) => <li key={capability}>{capabilityLabel(capability)}</li>)}</ul></dd></div>
              <div><dt>Recorded source cost</dt><dd>{connector.recordedCostMinor === 0 && connector.recordedCostCurrency === "USD" ? "No paid API or service dependency recorded" : "Cost needs owner review"}</dd></div>
              <div><dt>Verified date range</dt><dd>Unknown · a successful read covers only the selected search</dd></div>
            </dl>
          </details>
          {connector.status === "connected" && connector.automaticEventObservations && <details className="gmail-account-mapping" data-testid="gmail-account-mapping">
            <summary><strong>Amazon account label</strong><span>{connector.amazonAccountMapping?.state === "active" ? connector.amazonAccountMapping.amazonAccountLabel : "Not set"}</span></summary>
            <div className="gmail-account-mapping-editor">
              <p className="gmail-note">Your account label · exact order references can link mailboxes with the same label. Amazon identity stays unverified.</p>
              <label htmlFor={`amazon-account-label-${connector.connectorId}`}>Account label</label>
              <input id={`amazon-account-label-${connector.connectorId}`} type="text" autoComplete="off" maxLength={40} value={amazonAccountLabels[connector.connectorId] ?? (connector.amazonAccountMapping?.state === "active" ? connector.amazonAccountMapping.amazonAccountLabel : "")} onChange={(event) => { const label = event.currentTarget.value; setAmazonAccountLabels((current) => ({ ...current, [connector.connectorId]: label })); }} placeholder="For example: Household" />
              <p className="gmail-note">Reuse this label only on mailboxes for this Amazon account. Leave it unset for shared or mixed-account inboxes.</p>
              <div className="gmail-account-mapping-actions">
                <button className="button button-primary" type="button" onClick={() => void saveAmazonAccountMapping(connector)} disabled={mappingBusyId === connector.connectorId || busy}>{mappingBusyId === connector.connectorId ? "Saving label…" : connector.amazonAccountMapping?.state === "active" ? "Update account label" : "Save account label"}</button>
                {connector.amazonAccountMapping?.state === "active" && <button className="button" type="button" onClick={() => void revokeAmazonAccountMapping(connector)} disabled={mappingBusyId === connector.connectorId || busy}>Remove label</button>}
              </div>
              {mappingError && <p className="form-message" role="alert">{mappingError}</p>}
              {mappingMessage && <p className="form-message" role="status">{mappingMessage}</p>}
            </div>
          </details>}
          {connector.status === "connected" && !connector.automaticEventObservations && <p className="gmail-note">Automatic order and carrier receipt evidence is off. Revoke and reconnect only if you want to enable it and add an Amazon account label.</p>}
          {connector.disclosureVersion !== summary.disclosureVersion && <p className="form-message" role="alert">The data-use disclosure has changed. Background imports are paused; revoke this connection and reconnect after reviewing the current disclosure.</p>}
          {connector.status !== "revoked" && <button className="button" type="button" onClick={() => void disconnect(connector.connectorId)} disabled={busy}>Revoke Gmail access</button>}
        </article>)}
      </div>}
    </section>

    <section className="card section-card gmail-reviews-section">
      <div className="section-heading gmail-reviews-heading"><div><h2>Imported messages</h2><p>Private previews · facts stay unverified</p></div><Link className="button" href="/actions">Action inbox</Link></div>
      {imports.length === 0 ? <div className="empty-box"><h3 className="empty-title">No matching messages imported</h3><p className="empty-copy">Authorized Gmail search results appear here after the persistent worker imports them. No mailbox is read while the connector is unconfigured.</p></div> : <div className="import-list">{imports.map((item) => {
        const detail = previewByImport[item.importBatchId];
        const observation = detail?.preview?.observations?.[0];
        const messageIdentity = observation?.messageIdentity;
        const forwardedIds = messageIdentity?.forwardedOriginalMessageIdentifiers?.value ?? [];
        const hasMessageIdentifiers = Boolean(messageIdentity?.messageId?.value || messageIdentity?.inReplyTo?.value?.length ||
          messageIdentity?.references?.value?.length || forwardedIds.some((row) => typeof row.messageId?.value === "string"));
        const identifierIssues = messageIdentity ? [
          identifierIssue("Message-ID", messageIdentity.messageId, Boolean(messageIdentity.messageId.value)),
          identifierIssue("In-Reply-To", messageIdentity.inReplyTo, (messageIdentity.inReplyTo.value?.length ?? 0) > 0),
          identifierIssue("References", messageIdentity.references, (messageIdentity.references.value?.length ?? 0) > 0),
          identifierIssue("Forwarded originals", messageIdentity.forwardedOriginalMessageIdentifiers, forwardedIds.some((row) => typeof row.messageId?.value === "string")),
        ].filter((value): value is string => Boolean(value)) : [];
        return <article className="import-card" data-import-batch-id={item.importBatchId} key={item.importBatchId}>
          <div className="import-card-summary">
            <div className="import-card-header"><div><strong>Matching email</strong><div className="muted-small import-time-meta" data-testid="gmail-source-timestamps"><span className="import-time-pair">Gmail timestamp <time dateTime={item.providerTimestamp ?? undefined}>{formatDate(item.providerTimestamp, "Unknown")}</time></span><span className="import-time-pair">Imported <time dateTime={item.createdAt}>{formatDate(item.createdAt)}</time></span></div></div>{item.state !== "preview" && <span className="state-chip">{item.state.replaceAll("_", " ")}</span>}</div>
            {item.automaticPurchaseReviewState === "created_pending_review" && (item.automaticallyObservedOrderCount ?? 0) > 0 && <p className="gmail-automation-state" role="status">{item.automaticallyObservedOrderCount} {item.automaticallyObservedOrderCount === 1 ? "order" : "orders"} added automatically · facts remain unverified.{item.purchaseReviewRef && <> <Link href={`/orders?reviewRef=${encodeURIComponent(item.purchaseReviewRef)}`}>Open order</Link></>}</p>}
            {item.automaticPurchaseReviewState === "created_pending_review" && (item.automaticallyObservedOrderCount ?? 0) === 0 && <p className="gmail-automation-state" role="status">Private order review created automatically · incomplete or conflicting facts need your review.{item.purchaseReviewRef && <> <Link href={`/orders?reviewRef=${encodeURIComponent(item.purchaseReviewRef)}`}>Review order</Link></>}</p>}
            {item.automaticPurchaseReviewState === "blocked" && item.automaticPurchaseReviewNextRetryAt && <p className="gmail-automation-state" role="status">Retry queued · {item.automaticPurchaseReviewRetryCount ?? 1}/6 · {automaticRetryWhen(item.automaticPurchaseReviewNextRetryAt)} · unverified</p>}
            {item.automaticPurchaseReviewState === "blocked" && !item.automaticPurchaseReviewNextRetryAt && <p className="gmail-automation-state" role="status">Automatic review stopped safely. This source needs account-holder attention; no purchase record was created.</p>}
            {item.automaticPurchaseReviewState === "paused" && <p className="gmail-automation-state" role="status">Automatic review consent changed before saving. No purchase record was created.</p>}
            {item.automaticEventObservationState === "captured_unverified" && item.returnPackageCorrelationState === "tracking_mismatch" && <p className="gmail-automation-state" role="status">Receipt tracking differs from the saved package. <Link href="/actions">Resolve in Action inbox</Link></p>}
          {item.automaticEventObservationState === "captured_unverified" && item.eventOrderCorrelationState === "matched_unverified" && item.matchedPurchaseReviewRef
              ? <p className="gmail-automation-state" role="status">Clean message evidence retained{item.amazonAccountLabel ? ` · ${item.amazonAccountLabel}` : ""}. Exact order reference match remains unverified. <Link href={`/orders?reviewRef=${encodeURIComponent(item.matchedPurchaseReviewRef)}`}>Open order review</Link></p>
              : item.automaticEventObservationState === "captured_unverified" && item.eventOrderCorrelationState === "unmatched" && !item.amazonAccountLabel
                ? <p className="gmail-automation-state" role="status">No same-account order link yet. Set the same label on each mailbox used for this Amazon account.</p>
                : item.automaticEventObservationState === "captured_unverified" && item.eventOrderCorrelationState === "unmatched"
                  ? <p className="muted-small" role="status">No exact order match yet. Mailboxes need the same owner-confirmed Amazon account label; no facts or records changed.</p>
                  : item.automaticEventObservationState === "captured_unverified" && <p className="gmail-automation-state" role="status">Message evidence retained after a clean local scan.</p>}
            {item.eventOrderCorrelationState === "ambiguous" && <p className="gmail-automation-state" role="status">More than one order has this reference. No match was applied.</p>}
            {item.automaticEventObservationState === "blocked" && <p className="gmail-automation-state" role="status">Lifecycle evidence was not retained. A local safety, privacy, or scanner check blocked this message.</p>}
            {item.automaticEventObservationState === "paused" && <p className="gmail-automation-state" role="status">Lifecycle evidence retention stopped when consent changed. No event state was updated.</p>}
            {item.errorCode && <p className="muted-small">Parser issue: {item.errorCode}</p>}
          </div>
          <button className="button" type="button" disabled={previewBusyId === item.importBatchId} onClick={() => void toggleImportPreview(item.importBatchId)}>{previewBusyId === item.importBatchId ? "Opening preview…" : detail ? "Hide preview" : "Show preview"}</button>
          {detail && <div className="preview-summary">
            {messageIdentity && <details className="gmail-message-identifiers" data-testid="gmail-message-identifiers">
              <summary>Message identifiers · unverified</summary>
              <dl>
                {messageIdentity.messageId.value && <div><dt>Message-ID</dt><dd><code>{factText(messageIdentity.messageId, true)}</code></dd></div>}
                {messageIdentity.inReplyTo.value?.length ? <div><dt>In-Reply-To</dt><dd><code>{identifierListText(messageIdentity.inReplyTo)}</code></dd></div> : null}
                {messageIdentity.references.value?.length ? <div><dt>References</dt><dd><code>{identifierListText(messageIdentity.references)}</code></dd></div> : null}
                {forwardedIds.some((row) => typeof row.messageId?.value === "string") ? <div><dt>Forwarded originals</dt><dd><code>{forwardedIdentifierText(messageIdentity)}</code></dd></div> : null}
              </dl>
              {identifierIssues.length > 0 && <p>Incomplete source fields · {identifierIssues.join(" · ")}</p>}
              <p>{hasMessageIdentifiers ? "Private to the source owner · values remain unverified and do not authenticate the sender or establish coverage." : "No usable message identifiers found · source coverage remains unknown."}</p>
            </details>}
            {!observation?.amazonEventCandidate && !observation?.amazonOrderCandidate && <><strong>Review hints · unverified</strong>{observation ? <div className="table-scroll"><table><tbody>
            <tr><th>Classification</th><td>{factText(observation.classification)}</td></tr>
            <tr><th>Order ID</th><td>{factText(observation.orderId)}</td></tr>
            <tr><th>Order date</th><td>{factText(observation.orderDate)}</td></tr>
            <tr><th>Order total</th><td>{factText(observation.orderTotal)}</td></tr>
            <tr><th>Attachment count</th><td>{factText(observation.attachmentCount)}</td></tr>
          </tbody></table></div> : <p>{detail.state === "preview" ? "No structured preview is available." : `Import state: ${detail.state}. ${detail.errorCode ?? "No parser details were retained."}`}</p>}</>}
            {observation?.amazonEventCandidate && <section className="amazon-event" data-testid="amazon-event-candidate" aria-label="Amazon message event observation">
              <div className="amazon-event-heading"><div><span className="eyebrow">Message signal</span><strong>{eventTypeText(observation.amazonEventCandidate.eventType)}</strong></div><span>Unverified · no record changes</span></div>
              <EvidenceFacts className="amazon-event-facts" columns={3} items={[
                { label: "Order reference", value: factText(observation.amazonEventCandidate.orderReference, true), reason: factReason(observation.amazonEventCandidate.orderReference) },
                { label: "Event date", value: factText(observation.amazonEventCandidate.eventDate, true), reason: factReason(observation.amazonEventCandidate.eventDate) },
                { label: "Refund amount", value: factText(observation.amazonEventCandidate.refundAmount, true), reason: factReason(observation.amazonEventCandidate.refundAmount) },
                { label: "Carrier", value: factText(observation.amazonEventCandidate.carrier, true), reason: factReason(observation.amazonEventCandidate.carrier) },
                { label: "Tracking ID", value: factText(observation.amazonEventCandidate.trackingIdentifier, true), reason: factReason(observation.amazonEventCandidate.trackingIdentifier) },
                { label: "Return method", value: factText(observation.amazonEventCandidate.eligibleReturnMethods, true), reason: factReason(observation.amazonEventCandidate.eligibleReturnMethods) },
              ]} />
            </section>}
            {observation?.returnReceiptCandidate && <section className="amazon-event return-receipt-event" data-testid="carrier-return-receipt-candidate" aria-label="Carrier return receipt observation">
              <div className="amazon-event-heading"><div><span className="eyebrow">Carrier message signal</span><strong>Return drop-off receipt · unverified</strong></div><span>No package or deadline changes</span></div>
              <EvidenceFacts className="amazon-event-facts" columns={3} items={[
                { label: "Acceptance text", value: factText(observation.returnReceiptCandidate.acceptanceEvidence, true), reason: factReason(observation.returnReceiptCandidate.acceptanceEvidence) },
                { label: "Receipt timestamp", value: factText(observation.returnReceiptCandidate.receiptTimestamp, true), reason: factReason(observation.returnReceiptCandidate.receiptTimestamp) },
                { label: "Drop-off location", value: factText(observation.returnReceiptCandidate.receiptLocation, true), reason: factReason(observation.returnReceiptCandidate.receiptLocation) },
                { label: "Carrier", value: factText(observation.returnReceiptCandidate.carrier, true), reason: factReason(observation.returnReceiptCandidate.carrier) },
                { label: "Tracking ID", value: factText(observation.returnReceiptCandidate.trackingIdentifier, true), reason: factReason(observation.returnReceiptCandidate.trackingIdentifier) },
                { label: "Order reference", value: factText(observation.returnReceiptCandidate.orderReference, true), reason: factReason(observation.returnReceiptCandidate.orderReference) },
                { label: "Return eligibility", value: "Unknown", reason: "A carrier message does not establish merchant eligibility or the selected drop-off method.", testId: "receipt-return-eligibility" },
                { label: "Carrier acceptance", value: "Unverified", reason: "The email sender and carrier event have not been authenticated.", testId: "receipt-carrier-acceptance" },
              ]} />
              {item.returnPackageCorrelationState === "matched_unverified" && <p className="gmail-automation-state" role="status">Possible return package match · unverified. No package, deadline, or carrier state changed.</p>}
              {item.returnPackageCorrelationState === "no_package" && <p className="muted-small" role="status">No return package is recorded yet. The worker checks again as package records arrive.</p>}
              {item.returnPackageCorrelationState === "tracking_unknown" && <p className="muted-small" role="status">A package may exist, but one tracking reference is missing. No match was assumed.</p>}
              {item.returnPackageCorrelationState === "ambiguous" && <p className="gmail-automation-state" role="status">More than one return package could match this order. No package was selected.</p>}
              <p className="gmail-note">Sender and carrier acceptance remain unverified. A text match never changes package state or deadlines.</p>
            </section>}
            {observation?.amazonOrderCandidate && <div className="amazon-order-review" data-testid="amazon-order-candidate">
              <div className="amazon-event-heading"><div><span className="eyebrow">Order event</span><strong>Order confirmation · unverified</strong></div><span>{Array.isArray(observation.amazonOrderCandidate.items?.value) ? `${observation.amazonOrderCandidate.items.value.length} item rows` : "Items unknown"} · coverage unknown</span></div>
              <p>Text hint only; the sender is not authenticated.</p>
              <EvidenceFacts className="amazon-order-facts" columns={3} items={[
                { label: "Order reference", value: factText(observation.amazonOrderCandidate.orderReference, true), reason: factReason(observation.amazonOrderCandidate.orderReference) },
                { label: "Order date", value: factText(observation.amazonOrderCandidate.orderDate, true), reason: factReason(observation.amazonOrderCandidate.orderDate) },
                { label: "Order total", value: factText(observation.amazonOrderCandidate.orderTotal, true), reason: factReason(observation.amazonOrderCandidate.orderTotal) },
                { label: "Inventory coverage", value: factText(observation.amazonOrderCandidate.itemsCoverage, true), reason: factReason(observation.amazonOrderCandidate.itemsCoverage) },
                { label: "Return deadline", value: factText(observation.amazonOrderCandidate.returnDeadline, true), reason: factReason(observation.amazonOrderCandidate.returnDeadline), testId: "amazon-order-return-deadline" },
                { label: "Return methods", value: factText(observation.amazonOrderCandidate.eligibleReturnMethods, true), reason: factReason(observation.amazonOrderCandidate.eligibleReturnMethods), testId: "amazon-order-return-methods" },
              ]} />
              {Array.isArray(observation.amazonOrderCandidate.items?.value) && <div className="order-list">
                {(observation.amazonOrderCandidate.items.value as AmazonItemCandidate[]).map((row) => <article className="order-card" key={row.ordinal} data-testid={`amazon-order-item-${row.ordinal}`}>
                  <div className="amazon-item-heading"><strong>{factText(row.itemName, true)}</strong><span>{factText(row.quantity, true)} × {factText(row.lineTotal, true)}</span></div>
                  <EvidenceFacts className="amazon-item-facts" columns={4} items={[
                    { label: "Delivered", value: factText(row.deliveredOn, true), reason: factReason(row.deliveredOn), testId: `amazon-item-delivered-${row.ordinal}` },
                    { label: "Return by", value: factText(row.returnBy, true), reason: factReason(row.returnBy), testId: `amazon-item-return-by-${row.ordinal}` },
                    { label: "Eligibility", value: factText(row.returnEligibility, true), reason: factReason(row.returnEligibility) },
                    { label: "Return method", value: factText(row.eligibleReturnMethods, true), reason: factReason(row.eligibleReturnMethods) },
                  ]} />
                </article>)}
              </div>}
              <p className="gmail-note">Items stay unverified. Dates, return eligibility, and methods require item level evidence. No merchant action is sent.</p>
              {detail.purchaseReviewRef || item.purchaseReviewRef ? <p className="gmail-note"><Link className="button" href="/orders">Open purchase review in Orders</Link></p> : item.automaticPurchaseReviewNextRetryAt ? <p className="muted-small">No action needed while the automatic retry is queued.</p> : <div className="button-row">
                <button className="button button-primary" type="button" disabled={purchaseReviewBusyId === item.importBatchId || busy} onClick={() => void createPurchaseReview(item.importBatchId)}>{purchaseReviewBusyId === item.importBatchId ? "Rechecking, encrypting and scanning…" : "Create purchase review"}</button>
                <Link className="button" href="/inbox">Use private file import</Link>
              </div>}
            </div>}
            {observation?.amazonOrderCandidate || observation?.amazonEventCandidate || observation?.returnReceiptCandidate ? null : <span>Deadlines, delivery, merchant eligibility, and return methods are not inferred from these message hints.</span>}
          </div>}
        </article>;
      })}</div>}
      {nextImportCursor && <button className="button" type="button" onClick={() => void loadMoreImports()} disabled={loadingMoreImports}>{loadingMoreImports ? "Loading older reviews…" : "Load more imported messages"}</button>}
    </section>
  </div>;
}
