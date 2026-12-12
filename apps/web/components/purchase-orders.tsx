"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type ReviewSummary = { reviewRef: string; reviewState: string; orderCount: number; itemCount: number; unknownFactCount: number; staleFactCount: number; automaticallyObservedOrderCount?: number; ownerConfirmationRequiredCount?: number; importBatchId: string; sourceArtifactId: string };
type Fact<T = unknown> = { value: T | null; status: string; reason?: string | null };
type DeadlineClaim = { kind: string; version: number; evidenceArtifactRef: string; recordedAt: string; verification: string; detail: { date: string; dateBasis: string; timezone: string | null; sourceLocator: string } };
type Item = { itemRef: string; version: number; decisionState: string; observation: Record<string, unknown>; deadlineClaims: DeadlineClaim[]; deliveryCandidates?: LifecycleObservation[] };
type DeadlineDraft = { kind: string; date: string; dateBasis: string; timezone: string; sourceLocator: string };
type LifecycleObservation = {
  state: "matched_unverified"; source: "gmail" | "outlook"; adapterVersion: string; artifactId: string; capturedAt: string;
  importedAt: string; providerTimestamp: string | null; accountLabel: string | null; coverage: "unknown";
  eventType: Fact<string>; eventDate: Fact<string>; returnAuthorizedOn: Fact<string>; returnCompletionDeadline: Fact<string>;
  refundAmount: Fact<{ minor: number; currency: string }>;
  carrier: Fact<string>; trackingIdentifier: Fact<string>; returnEligibility: Fact<string>;
  eligibleReturnMethods: Fact<string>; receiptTimestamp?: Fact<string>; receiptLocation?: Fact<string>; canonicalEffects: false;
  itemMatch?: { state: "matched_unverified" | "ambiguous" | "unmatched"; itemRef: string | null; matchBasis: "explicit_asin" | null; sourceCoverage: "unknown"; reason: string };
};
type LifecycleGroup = { key: string; observations: LifecycleObservation[] };

function lifecycleEvidenceKey(event: LifecycleObservation): string | null {
  const receiptFacts = [event.eventDate, event.carrier, event.trackingIdentifier, event.receiptTimestamp, event.receiptLocation];
  if (event.eventType.value !== "drop_off_receipt" || receiptFacts.some((fact) => !fact?.value)) return null;
  const signature = (fact?: Fact<unknown>) => [fact?.value ?? null, fact?.status ?? null];
  return JSON.stringify([
    signature(event.eventType), signature(event.eventDate), signature(event.refundAmount), signature(event.carrier),
    signature(event.trackingIdentifier), signature(event.returnEligibility), signature(event.eligibleReturnMethods),
    signature(event.receiptTimestamp), signature(event.receiptLocation),
  ]);
}

function groupLifecycleObservations(observations: LifecycleObservation[]): LifecycleGroup[] {
  const groups: LifecycleGroup[] = [];
  const groupedByEvidence = new Map<string, LifecycleGroup>();
  for (const observation of observations) {
    const evidenceKey = lifecycleEvidenceKey(observation);
    const existing = evidenceKey ? groupedByEvidence.get(evidenceKey) : undefined;
    if (existing) existing.observations.push(observation);
    else {
      const group = { key: observation.artifactId, observations: [observation] };
      groups.push(group);
      if (evidenceKey) groupedByEvidence.set(evidenceKey, group);
    }
  }
  return groups;
}

type Order = { orderRef: string; version: number; reviewState: string; automaticSourceKind?: string | null; automaticSourceObservedAt?: string | null; ownerConfirmationRequired?: boolean; paymentRecommendation?: { state: "unique_exact_match" | "ambiguous" | "none" | "unavailable"; candidateCount: number | null; reason: string | null; evaluatedAt: string; currentness: "worker_snapshot" | "order_changed"; ownerConfirmationRequired: boolean } | null; observation: Record<string, unknown>; sourceCount?: number; sourceEvidence?: { artifactId: string; matchState: string; capturedAt: string }[]; lifecycleObservations?: LifecycleObservation[]; items: Item[]; itemLoaded: boolean; itemHasMore: boolean; itemCursor: string | null };
type ReviewDetail = { review: ReviewSummary & { version: number }; orders: Order[]; hasMore: boolean; nextCursor: string | null };
type Page = { hasMore: boolean; nextCursor: string | null };
type PaymentCandidate = { ledgerEntryRef: string; accountRef: string; accountLabel: string; lastFour: string | null; memberId: string; memberName: string; cardholderRole: string; cardholderEvidenceRef: string; amountMinor: number; currency: string; date: string | null };
type PaymentAllocation = { id: string; orderRef: string; ledgerEntryRef: string; accountRef: string; memberId: string; cardholderRole: string; cardholderEvidenceRef: string; amountMinor: number; currency: string; sourceEvidenceRef: string; sourceEvidenceCurrent: boolean; status: string; recordedAt: string; revision: number };
type PaymentWorkspace = {
  orderRef: string; version: number; reviewState: string; orderTotalMinor: number | null; orderCurrency: string | null;
  orderDate: Fact<string> | null; paymentReference: Fact<string> | null;
  totalFactStatus: string; currencyFactStatus: string; sourceCoverage: string; liveSource: string;
  paymentSuggestion: { state: "unique_exact_match"; ledgerEntryRef: string; amountMinor: number; currency: string; date: string; matchBasis: string } | { state: "ambiguous"; candidateCount: number } | { state: "none" | "unavailable"; reason: string };
  reconciliation: { status: string; allocatedMinor: number | null; remainingMinor: number | null; allocationCount: number };
  allocations: PaymentAllocation[]; candidates: PaymentCandidate[];
};
type PaymentDraft = { ledgerEntryRef: string; amountMinor: string; ownerConfirmed: boolean; supersedesRef: string | null; correctionReason: string };

const SOURCE_REASON_LABELS: Record<string, string> = {
  mailbox_owner_does_not_establish_who_placed_the_order: "Mailbox does not confirm who ordered",
  supported_order_email_does_not_establish_order_seller: "Seller is not identified",
  payment_reference_not_explicitly_supplied_by_supported_order_email: "Not included in this message",
  carrier_tracking_reference_is_a_separate_lifecycle_fact: "Look in separate shipment updates",
  gmail_source_identity_is_not_verified_as_a_retailer_account: "Not linked to a verified retailer",
  variant_not_supplied_by_supported_email: "Not included in this message",
  sku_not_supplied_by_supported_email: "Not included in this message",
  asin_not_supplied_by_supported_email: "Not included in this message",
  seller_not_supplied_by_supported_email: "Seller is not identified",
  item_seller_not_supplied_by_supported_email: "Seller is not identified",
  item_fulfillment_method_not_supplied_by_supported_email: "Fulfillment not included in this message",
  item_condition_not_supplied_by_supported_email: "Condition not included in this message",
  merchant_item_eligibility_not_established_by_email: "Merchant has not confirmed",
  merchant_return_method_not_established_by_email: "Merchant has not provided a method",
  merchant_drop_off_eligibility_not_established_by_email: "Merchant has not confirmed",
  return_authorized_on_not_extracted: "Authorization date not included",
  return_completion_deadline_not_extracted: "Return deadline not included",
  explicit_return_authorized_on_label_not_found: "No labeled authorization date",
  explicit_return_completion_deadline_label_not_found: "No labeled return-by date",
  multiple_return_authorized_on_labels: "Multiple authorization dates need review",
  multiple_return_completion_deadline_labels: "Multiple return-by dates need review",
  return_authorized_on_invalid: "Authorization date format not recognized",
  return_completion_deadline_invalid: "Return-by date format not recognized",
  not_a_return_event: "This message is not a return update",
  explicit_item_name_missing: "Not included in this message",
  explicit_item_quantity_not_found: "Not included in this message",
  explicit_item_line_total_not_found: "Not included in this message",
  explicit_item_line_total_not_found_or_ambiguous: "Needs review",
  explicit_order_date_not_found: "Not included in this message",
  explicit_currency_order_total_not_found: "Not included in this message",
  item_specific_delivered_date_not_found: "Delivery date not provided",
  item_specific_return_by_date_not_found: "Return date not provided",
  item_specific_return_by_invalid_or_unsupported: "Return date needs review",
  item_specific_delivered_on_invalid_or_unsupported: "Delivery date needs review",
  never_inferred_from_email_template: "Not inferred from email wording",
  merchant_identity_not_authenticated: "Sender is not authenticated",
  gmail_message_does_not_prove_complete_order_inventory: "One email does not prove complete history",
};

function value<T>(record: Record<string, unknown>, key: string): Fact<T> | null {
  const field = record[key];
  return field && typeof field === "object" && "status" in field ? field as Fact<T> : null;
}

function factLabel(fact: Fact<unknown> | null) {
  if (!fact) return "Unknown";
  if (fact.value === null || fact.value === undefined || fact.value === "") return "Unknown";
  return String(fact.value);
}

function factReason(fact: Fact<unknown> | null) {
  if (!fact?.reason) return undefined;
  return SOURCE_REASON_LABELS[fact.reason] ?? fact.reason.replaceAll("_", " ");
}

function FactValue({ fact, showStatus = false }: { fact: Fact<unknown> | null; showStatus?: boolean }) {
  const reason = factReason(fact);
  const unknown = !fact || fact.value === null || fact.value === undefined || fact.value === "";
  const detail = showStatus ? (unknown ? reason ?? fact?.status ?? "unknown" : fact?.status ?? "unknown") : null;
  return <span title={unknown ? reason : undefined} aria-label={unknown && reason ? `Unknown. ${reason}` : undefined}>
    {factLabel(fact)}{detail && <small className="fact-status-note"> · {detail}</small>}
  </span>;
}

function sourceMatchLabel(matchState: string) {
  if (matchState === "primary") return "First recorded source";
  if (matchState === "duplicate") return "Same explicit order reference";
  if (matchState === "conflicting") return "Conflicting source facts";
  return "Possible match; review required";
}

function sourceDateLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "Date unknown" : new Intl.DateTimeFormat(undefined, {
    month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
  }).format(date);
}

function lifecycleTypeLabel(fact: Fact<string>) {
  if (fact.value === "drop_off_receipt") return "Drop-off receipt";
  if (fact.value === "order_confirmation") return "Order confirmation";
  if (fact.value === "shipment") return "Shipment update";
  if (fact.value === "delivery_exception") return "Delivery issue reported";
  if (fact.value === "delivery") return "Delivery update";
  if (fact.value === "return") return "Return update";
  if (fact.value === "refund") return "Refund update";
  if (fact.value === "cancellation") return "Cancellation update";
  return "Lifecycle update · type unknown";
}

function eventDateLabel(fact: Fact<string>) {
  if (fact.value && /^\d{4}-\d{2}-\d{2}$/.test(fact.value)) {
    const [year, month, day] = fact.value.split("-").map(Number);
    return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(new Date(year, month - 1, day));
  }
  return "Message date unknown";
}

function explicitDateLabel(fact: Fact<string>) {
  const label = eventDateLabel(fact);
  return label === "Message date unknown" ? null : label;
}

function eventRefundLabel(fact: LifecycleObservation["refundAmount"]) {
  if (!fact.value || !Number.isSafeInteger(fact.value.minor) || typeof fact.value.currency !== "string") return null;
  return moneyLabel({ value: fact.value.minor, status: fact.status }, { value: fact.value.currency, status: "source_observed" });
}

function moneyLabel(amount: Fact<number> | null, currency: Fact<string> | null) {
  if (!amount || amount.value === null || !currency?.value) return "Unknown amount";
  const zero = new Set(["BIF", "CLP", "DJF", "GNF", "ISK", "JPY", "KMF", "KRW", "PYG", "RWF", "UGX", "UYI", "VND", "VUV", "XAF", "XOF", "XPF"]);
  const three = new Set(["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"]);
  const exponent = zero.has(currency.value) ? 0 : three.has(currency.value) ? 3 : 2;
  const n = BigInt(amount.value);
  const scale = 10n ** BigInt(exponent);
  const abs = n < 0n ? -n : n;
  return `${currency.value} ${n < 0n ? "-" : ""}${(abs / scale).toString()}.${exponent ? (abs % scale).toString().padStart(exponent, "0") : ""}`.replace(/\.$/, "");
}

function paymentMoneyLabel(amountMinor: number, currency: string) {
  return moneyLabel({ value: amountMinor, status: "owner_asserted" }, { value: currency, status: "owner_asserted" });
}

type ReviewQueue = "all" | "exceptions";

function withCursor(path: string, cursor: string | null) {
  if (!cursor) return path;
  return `${path}${path.includes("?") ? "&" : "?"}cursor=${encodeURIComponent(cursor)}`;
}

function reviewQueueUrl(cursor: string | null, queue: ReviewQueue) {
  const query = new URLSearchParams({ queue });
  if (cursor) query.set("cursor", cursor);
  return `/api/v1/purchases/reviews?${query.toString()}`;
}

export function PurchaseOrders() {
  const [queue, setQueue] = useState<ReviewQueue>("all");
  const [reviews, setReviews] = useState<ReviewSummary[]>([]);
  const [reviewPage, setReviewPage] = useState<Page>({ hasMore: false, nextCursor: null });
  const [details, setDetails] = useState<Record<string, ReviewDetail>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [deadlineDrafts, setDeadlineDrafts] = useState<Record<string, DeadlineDraft>>({});
  const [decisionReasonDrafts, setDecisionReasonDrafts] = useState<Record<string, string>>({});
  const [paymentWorkspaces, setPaymentWorkspaces] = useState<Record<string, PaymentWorkspace>>({});
  const [paymentDrafts, setPaymentDrafts] = useState<Record<string, PaymentDraft>>({});
  const listRequestSequence = useRef(0);

  const refresh = useCallback(async (cursor: string | null = null, append = false, selectedQueue: ReviewQueue = "all") => {
    const requestSequence = ++listRequestSequence.current;
    if (append) setBusy("reviews");
    try {
      const response = await fetch(reviewQueueUrl(cursor, selectedQueue), { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error("Could not load purchase reviews.");
      if (requestSequence !== listRequestSequence.current) return;
      setReviews((current) => append ? [...current, ...(body.reviews ?? [])] : body.reviews ?? []);
      setReviewPage({ hasMore: Boolean(body.hasMore), nextCursor: body.nextCursor ?? null });
      setLoadError(false);
      setMessage((current) => current === "Could not load purchase reviews." ? "" : current);
    } catch (error) {
      if (requestSequence !== listRequestSequence.current) return;
      setLoadError(true);
      setMessage(error instanceof Error ? error.message : "Could not load purchase reviews.");
    }
    finally {
      if (requestSequence === listRequestSequence.current) setLoading(false);
      if (append && requestSequence === listRequestSequence.current) setBusy("");
    }
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      const initialQuery = new URLSearchParams(window.location.search);
      const initialQueue: ReviewQueue = initialQuery.get("queue") === "exceptions" ? "exceptions" : "all";
      setQueue(initialQueue);
      await refresh(null, false, initialQueue);
      const itemRef = initialQueue === "all" ? initialQuery.get("itemRef") : null;
      const targetReviewRef = initialQueue === "all" ? initialQuery.get("reviewRef") : null;
      if (!itemRef && !targetReviewRef) return;
      setBusy(itemRef ? "target-item" : "target-review");
      try {
        const response = await fetch(itemRef
          ? `/api/v1/purchases/items/${encodeURIComponent(itemRef)}/context`
          : `/api/v1/purchases/reviews/${encodeURIComponent(targetReviewRef!)}`,
        { credentials: "same-origin", cache: "no-store" });
        const body = await response.json();
        if (!response.ok) throw new Error(itemRef ? "This purchase item is not available in the current owner scope." : "This order review is not available in the current owner scope.");
        if (!active) return;
        if (itemRef) {
          const review = body.review as ReviewDetail["review"];
          const order = body.order as Order;
          setReviews((current) => [review, ...current.filter((candidate) => candidate.reviewRef !== review.reviewRef)]);
          setDetails((current) => ({ ...current, [review.reviewRef]: { review, orders: [order], hasMore: false, nextCursor: null } }));
          setMessage("Opened the item linked to the deadline review task.");
        } else {
          const review = body as ReviewDetail;
          const reviewSummary = review.review;
          setReviews((current) => [reviewSummary, ...current.filter((candidate) => candidate.reviewRef !== reviewSummary.reviewRef)]);
          setDetails((current) => ({ ...current, [reviewSummary.reviewRef]: {
            ...review,
            orders: review.orders.map((order) => ({ ...order, items: [], itemLoaded: false, itemHasMore: false, itemCursor: null })),
          } }));
          setMessage("Opened the private order review. Order and message facts remain unverified.");
        }
      } catch (error) {
        if (active) setMessage(error instanceof Error ? error.message : "Could not open this purchase item.");
      } finally {
        if (active) setBusy("");
      }
    })();
    return () => { active = false; };
  }, [refresh]);

  async function openReview(reviewRef: string) {
    if (details[reviewRef]) { setDetails((current) => { const next = { ...current }; delete next[reviewRef]; return next; }); return; }
    setBusy(reviewRef);
    setMessage("");
    try {
      const response = await fetch(`/api/v1/purchases/reviews/${encodeURIComponent(reviewRef)}`, { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error("This review is not available in the current owner scope.");
      setDetails((current) => ({ ...current, [reviewRef]: { ...body, orders: (body.orders ?? []).map((order: Omit<Order, "items" | "itemLoaded" | "itemHasMore" | "itemCursor">) => ({ ...order, items: [], itemLoaded: false, itemHasMore: false, itemCursor: null })) } }));
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not open this review."); }
    finally { setBusy(""); }
  }

  async function loadMoreOrders(reviewRef: string) {
    const detail = details[reviewRef];
    if (!detail?.nextCursor) return;
    setBusy(reviewRef);
    try {
      const response = await fetch(withCursor(`/api/v1/purchases/reviews/${encodeURIComponent(reviewRef)}`, detail.nextCursor), { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error("Could not load more orders.");
      const orders = (body.orders ?? []).map((order: Omit<Order, "items" | "itemLoaded" | "itemHasMore" | "itemCursor">) => ({ ...order, items: [], itemLoaded: false, itemHasMore: false, itemCursor: null }));
      setDetails((current) => ({ ...current, [reviewRef]: { ...detail, orders: [...detail.orders, ...orders], hasMore: Boolean(body.hasMore), nextCursor: body.nextCursor ?? null } }));
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not load more orders."); }
    finally { setBusy(""); }
  }

  async function loadItems(reviewRef: string, orderRef: string, cursor: string | null = null) {
    const path = `/api/v1/purchases/reviews/${encodeURIComponent(reviewRef)}/orders/${encodeURIComponent(orderRef)}/items`;
    setBusy(orderRef);
    try {
      const response = await fetch(withCursor(path, cursor), { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error("Could not load this order's item units.");
      setDetails((current) => {
        const detail = current[reviewRef];
        if (!detail) return current;
        return { ...current, [reviewRef]: { ...detail, orders: detail.orders.map((order) => order.orderRef !== orderRef ? order : {
          ...order,
          items: cursor ? [...order.items, ...(body.items ?? [])] : body.items ?? [],
          itemLoaded: true,
          itemHasMore: Boolean(body.hasMore),
          itemCursor: body.nextCursor ?? null,
        }) } };
      });
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not load this order's item units."); }
    finally { setBusy(""); }
  }

  async function loadPaymentWorkspace(orderRef: string, preserveMessage = false) {
    setBusy(`payments-${orderRef}`);
    if (!preserveMessage) setMessage("");
    try {
      const response = await fetch(`/api/v1/purchases/orders/${encodeURIComponent(orderRef)}/payments`, { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error === "not_found" ? "Payment links are available only in the owner’s private scope." : "Could not load payment links.");
      const workspace = body as PaymentWorkspace;
      setPaymentWorkspaces((current) => ({ ...current, [orderRef]: workspace }));
      const exactSuggestion = workspace.paymentSuggestion?.state === "unique_exact_match" ? workspace.paymentSuggestion : null;
      setPaymentDrafts((current) => current[orderRef] ? current : ({
        ...current,
        [orderRef]: { ledgerEntryRef: exactSuggestion?.ledgerEntryRef ?? "", amountMinor: exactSuggestion ? String(exactSuggestion.amountMinor) : "", ownerConfirmed: false, supersedesRef: null, correctionReason: "" },
      }));
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not load payment links."); }
    finally { setBusy(""); }
  }

  async function savePaymentAllocation(orderRef: string, reviewRef: string) {
    const workspace = paymentWorkspaces[orderRef];
    const draft = paymentDrafts[orderRef];
    if (!workspace || !draft) return;
    const amountMinor = Number(draft.amountMinor);
    if (!draft.ledgerEntryRef || !Number.isSafeInteger(amountMinor) || amountMinor <= 0 || !draft.ownerConfirmed ||
        (draft.supersedesRef && !draft.correctionReason.trim())) {
      setMessage("Choose a posted payment, enter a positive amount in minor units, and confirm the evidence-backed card and member assignment.");
      return;
    }
    setBusy(`payments-${orderRef}`);
    setMessage("");
    try {
      const response = await fetch(`/api/v1/purchases/orders/${encodeURIComponent(orderRef)}/payments`, {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({
          expectedVersion: workspace.version, clientActionId: crypto.randomUUID(), ledgerEntryRef: draft.ledgerEntryRef,
          amountMinor, ownerConfirmed: true, supersedesRef: draft.supersedesRef,
          correctionReason: draft.supersedesRef ? draft.correctionReason.trim() : null,
        }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error === "version_conflict" ? "Another payment link changed this order or card transaction. Reload payment links and try again." : `The payment link could not be saved (${body.error ?? "request rejected"}).`);
      setMessage("Saved an owner-confirmed link. It did not add a second Wallet ledger entry and did not contact the issuer.");
      setPaymentDrafts((current) => ({ ...current, [orderRef]: { ledgerEntryRef: "", amountMinor: "", ownerConfirmed: false, supersedesRef: null, correctionReason: "" } }));
      await loadPaymentWorkspace(orderRef, true);
    } catch (error) { setMessage(error instanceof Error ? error.message : "The payment link could not be saved."); }
    finally { setBusy(""); }
  }

  async function postAction(url: string, body: Record<string, unknown>, reviewRef: string, options: { refreshOrderRef?: string; successMessage?: string; afterSuccess?: () => void } = {}) {
    setBusy(reviewRef);
    setMessage("");
    try {
      const response = await fetch(url, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const responseBody = await response.json();
      if (!response.ok) throw new Error(responseBody.error === "version_conflict" ? "Another update changed this record. Refresh the review and try again." : "The owner decision could not be saved.");
      const applied = responseBody.result as { orderRef?: string; itemRef?: string; version?: number; reviewState?: string; decisionState?: string };
      if (applied.orderRef || applied.itemRef) {
        setDetails((current) => {
          const detail = current[reviewRef];
          if (!detail) return current;
          return { ...current, [reviewRef]: { ...detail, orders: detail.orders.map((order) => ({
            ...order,
            ...(order.orderRef === applied.orderRef ? { version: applied.version ?? order.version, reviewState: applied.reviewState ?? order.reviewState } : {}),
            items: order.items.map((item) => item.itemRef === applied.itemRef ? { ...item, version: applied.version ?? item.version, decisionState: applied.decisionState ?? item.decisionState } : item),
          })) } };
        });
      }
      options.afterSuccess?.();
      setMessage(options.successMessage ?? "Saved privately. Family OS did not contact the merchant.");
      await refresh(null, false, queue);
      if (options.refreshOrderRef) await loadItems(reviewRef, options.refreshOrderRef);
    } catch (error) { setMessage(error instanceof Error ? error.message : "The owner decision could not be saved."); }
    finally { setBusy(""); }
  }

  async function selectQueue(nextQueue: ReviewQueue) {
    if (nextQueue === queue) return;
    setQueue(nextQueue);
    setReviews([]);
    setDetails({});
    setReviewPage({ hasMore: false, nextCursor: null });
    setLoading(true);
    setLoadError(false);
    setMessage("");
    const url = new URL(window.location.href);
    url.searchParams.delete("itemRef");
    url.searchParams.delete("reviewRef");
    if (nextQueue === "all") url.searchParams.delete("queue");
    else url.searchParams.set("queue", nextQueue);
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
    await refresh(null, false, nextQueue);
  }

  return <div className="grid inbox-layout">
    <section className={loadError || (!loading && reviews.length === 0) ? "purchase-orders-empty" : "card section-card"} aria-label="Purchase order reviews">
      <div className="purchase-review-header">
        <div className="purchase-review-heading-copy"><p>{queue === "exceptions"
          ? "Owner confirmation and stale facts only; other unknowns remain in All orders."
          : "Exact order and item details are saved as unverified. Missing date or price stays unknown; conflicts need review."}</p></div>
        <div className="purchase-review-queue" role="group" aria-label="Order review queue">
          <button type="button" aria-pressed={queue === "all"} onClick={() => void selectQueue("all")}>All orders</button>
          <button type="button" aria-pressed={queue === "exceptions"} onClick={() => void selectQueue("exceptions")}>Needs attention</button>
        </div>
      </div>
      {reviews.length > 0 && <p className="purchase-review-safety"><strong>Your choices stay yours.</strong> Item keep/return choices, card payment links, and merchant steps require you. Family OS does not contact merchants or card issuers.</p>}
      {message && !loadError && <p className="form-message" role="status" aria-live="polite">{message}</p>}
      {loadError ? <div className="purchase-orders-load-error" role="alert">
        <span className="eyebrow">ORDER REVIEWS</span>
        <h2>Couldn’t load orders</h2>
        <p>This request did not change your saved records. Try again to refresh the list.</p>
        <button className="button" type="button" onClick={() => { setLoadError(false); setLoading(true); setMessage(""); void refresh(null, false, queue); }}>Try again</button>
      </div> : loading ? <p role="status">Loading private order reviews…</p> : reviews.length === 0 && queue === "exceptions" ? <div className="purchase-orders-empty-state" data-testid="purchase-orders-no-exceptions">
        <span className="eyebrow">EXCEPTION QUEUE</span>
        <h2>Nothing needs attention</h2>
        <p>There are no imported orders awaiting confirmation or carrying stale source facts. Other unknown fields are still available under All orders.</p>
      </div> : reviews.length === 0 ? <div className="purchase-orders-empty-state" data-testid="purchase-orders-empty">
        <span className="eyebrow">AUTOMATIC INTAKE</span>
        <h2>No imported orders to review</h2>
        <p>Connect a read-only mailbox to capture supported Amazon order facts automatically. Incomplete orders stay in review. Email alone cannot establish history coverage, a return deadline, eligibility, or a drop-off method.</p>
        <div className="button-row">
          <a className="button button-primary" href="/integrations">Connect an inbox</a>
          <a className="button" href="/inbox#archive-backfill">One-time backfill</a>
        </div>
        <p className="status-line"><span className="status-mark" aria-hidden="true" /><span>Source coverage remains unknown until each authorized source and its search period are reconciled.</span></p>
      </div> :
        <div className="import-list">{reviews.map((review) => <article className="import-card" key={review.reviewRef} data-review-ref={review.reviewRef}>
          <div className="import-card-header"><div><strong>{review.orderCount} {review.orderCount === 1 ? "order" : "orders"} · {review.itemCount} item {review.itemCount === 1 ? "unit" : "units"}</strong><div className="muted-small">{review.automaticallyObservedOrderCount ? `${review.automaticallyObservedOrderCount} added automatically · ${review.ownerConfirmationRequiredCount ?? 0} need order review` : `${review.reviewState.replaceAll("_", " ")} · ${review.unknownFactCount} unknown · ${review.staleFactCount} stale`}</div></div><button className="button" type="button" disabled={busy === review.reviewRef} onClick={() => void openReview(review.reviewRef)}>{busy === review.reviewRef ? "Loading…" : details[review.reviewRef] ? "Close orders" : "Open orders"}</button></div>
          {details[review.reviewRef] && <div className="order-list">{details[review.reviewRef].orders.map((order) => {
            const orderId = value<string>(order.observation, "merchantOrderId") ?? value<string>(order.observation, "sourceOrderId");
            const matchedDeliveryItemCount = order.items.filter((item) => (item.deliveryCandidates?.length ?? 0) > 0).length;
            const itemMatchSummary = !order.itemLoaded ? "item matching not checked"
              : matchedDeliveryItemCount > 0
                ? `${matchedDeliveryItemCount} of ${order.items.length} item units have delivery messages · coverage unknown`
                : "no item-level delivery match";
            return <article className="order-card" key={order.orderRef}>
              <div className="order-card-heading">
                <div className="order-card-title"><h3>Merchant order <FactValue fact={orderId} /></h3><div className="muted-small">{order.reviewState === "rejected" ? "Rejected by owner · source facts unverified" : order.automaticSourceObservedAt ? "Automatically added · source facts unverified" : order.reviewState.replaceAll("_", " ")} · <FactValue fact={value<string>(order.observation, "orderDate")} /></div></div>
                <div className="button-row order-card-actions">{order.reviewState === "pending_review" && order.ownerConfirmationRequired !== false && <button className="button button-primary" type="button" disabled={busy === review.reviewRef} onClick={() => void postAction(`/api/v1/purchases/orders/${encodeURIComponent(order.orderRef)}/confirm`, { expectedVersion: order.version, clientActionId: crypto.randomUUID() }, review.reviewRef)}>Confirm imported order</button>}
                  {!order.itemLoaded && <button className="button" type="button" disabled={busy === order.orderRef} onClick={() => void loadItems(review.reviewRef, order.orderRef)}>{busy === order.orderRef ? "Loading…" : "Load item units"}</button>}</div>
                {(order.sourceEvidence?.length ?? 0) > 0 && <details className="purchase-source-provenance" data-testid={`purchase-source-provenance-${order.orderRef}`}>
                  <summary>{order.sourceCount ?? order.sourceEvidence?.length} evidence {(order.sourceCount ?? order.sourceEvidence?.length) === 1 ? "source" : "sources"}</summary>
                  <ol>{order.sourceEvidence?.map((source) => <li key={source.artifactId}>
                    <span>{sourceMatchLabel(source.matchState)}</span><time dateTime={source.capturedAt}>{sourceDateLabel(source.capturedAt)}</time><span><span className="sr-only">Evidence </span><code>{source.artifactId.slice(0, 8)}</code></span>
                  </li>)}</ol>
                </details>}
              </div>
              <details className="purchase-order-attribution" data-testid={`purchase-order-attribution-${order.orderRef}`}>
                <summary>Attribution details</summary>
                <dl>
                  <div><dt>Merchant</dt><dd><FactValue fact={value<string>(order.observation, "merchant")} /></dd></div>
                  <div><dt>Retailer account</dt><dd><FactValue fact={value<string>(order.observation, "retailerAccount")} /></dd></div>
                  <div><dt>Purchaser</dt><dd><FactValue fact={value<string>(order.observation, "purchaser")} /></dd></div>
                  <div><dt>Seller</dt><dd><FactValue fact={value<string>(order.observation, "seller")} /></dd></div>
                  <div><dt>Payment reference</dt><dd><FactValue fact={value<string>(order.observation, "paymentReference")} /></dd></div>
                  <div><dt>Carrier tracking reference</dt><dd><FactValue fact={value<string>(order.observation, "carrierTrackingReference")} /></dd></div>
                </dl>
              </details>
              {(order.lifecycleObservations?.length ?? 0) > 0 && <section className="purchase-lifecycle" aria-label="Automatically matched mailbox updates" data-testid={`purchase-lifecycle-${order.orderRef}`}>
                <div className="purchase-lifecycle-heading"><h4>Matched mailbox updates</h4><span>Exact order reference · {itemMatchSummary} · sender unverified</span></div>
                <p className="purchase-lifecycle-scope">Email evidence only · no order, return, refund, card or Wallet changes</p>
                <ol>{groupLifecycleObservations(order.lifecycleObservations!).map((group) => {
                  const event = group.observations[0];
                  const refund = eventRefundLabel(event.refundAmount);
                  const carrier = event.carrier.value;
                  const tracking = event.trackingIdentifier.value;
                  const receiptLocation = event.receiptLocation?.value;
                  const authorizationDate = explicitDateLabel(event.returnAuthorizedOn);
                  const completionDeadline = explicitDateLabel(event.returnCompletionDeadline);
                  const isReturnEvent = event.eventType.value === "return";
                  const supportingFacts = [
                    authorizationDate ? `Authorization date: ${authorizationDate}` : null,
                    completionDeadline ? `Return by: ${completionDeadline}` : null,
                    refund ? `Refund mentioned: ${refund}` : null,
                    carrier ? `Carrier: ${carrier}` : null,
                    tracking ? `Tracking: ${tracking}` : null,
                    receiptLocation ? `Drop-off: ${receiptLocation}` : null,
                  ].filter((fact): fact is string => Boolean(fact));
                  const sourceLabels = [...new Set(group.observations.map((source) => source.source === "gmail" ? "Gmail" : "Outlook"))];
                  const grouped = group.observations.length > 1;
                  return <li key={group.key} data-testid={grouped ? "purchase-lifecycle-matching-observations" : undefined}>
                    <div className="purchase-lifecycle-event">
                      <div className="purchase-lifecycle-event-title"><strong>{lifecycleTypeLabel(event.eventType)}</strong><time dateTime={event.eventDate.value ?? undefined}>{eventDateLabel(event.eventDate)}</time>{grouped && <span className="purchase-lifecycle-match-count">{group.observations.length} matching messages · {sourceLabels.join(" + ")}</span>}</div>
                      {supportingFacts.length > 0 && <p>{supportingFacts.join(" · ")}</p>}
                      <details><summary>{grouped ? `Review ${group.observations.length} separate source records` : "Source and extracted facts"}</summary>{group.observations.map((source) => <div className="purchase-lifecycle-source" key={source.artifactId} data-testid={`purchase-lifecycle-observation-${source.artifactId}`}>
                        <span>{source.accountLabel ? `Owner-labeled ${source.source === "gmail" ? "Gmail" : "Outlook"} mailbox: ${source.accountLabel}` : `Owner-authorized ${source.source === "gmail" ? "Gmail" : "Outlook"} mailbox`} · evidence {source.artifactId.slice(0, 8)} · captured {sourceDateLabel(source.capturedAt)}</span>
                        {isReturnEvent && <span>Return authorization date: <FactValue fact={source.returnAuthorizedOn} showStatus /> · return completion deadline: <FactValue fact={source.returnCompletionDeadline} showStatus /></span>}
                        {isReturnEvent && !grouped && <span>Return eligibility: <FactValue fact={source.returnEligibility} /> · eligible methods: <FactValue fact={source.eligibleReturnMethods} /></span>}
                      </div>)}
                        {grouped && isReturnEvent && <div className="purchase-lifecycle-source-note"><span>Matching facts: authorization <FactValue fact={event.returnAuthorizedOn} showStatus /> · return deadline <FactValue fact={event.returnCompletionDeadline} showStatus /> · eligibility <FactValue fact={event.returnEligibility} /> · methods <FactValue fact={event.eligibleReturnMethods} />. Coverage remains unknown.</span></div>}
                      </details>
                    </div>
                  </li>;
                })}</ol>
              </section>}
              {order.reviewState === "confirmed" && <section className="deadline-evidence-panel" aria-label="Payment and card links">
                <h4>Payment and card links</h4>
                {order.paymentRecommendation?.state === "unique_exact_match" && <p className="muted-small" role="status">The background worker prepared one exact card purchase match{order.paymentRecommendation.currentness === "order_changed" ? " before this order changed" : ` · checked ${new Date(order.paymentRecommendation.evaluatedAt).toLocaleString()}`}. Recheck the source facts and confirm the link before it is recorded.</p>}
                {order.paymentRecommendation?.state === "ambiguous" && <p className="muted-small" role="status">{order.paymentRecommendation.reason === "posted_purchase_matches_multiple_orders" ? "The same exact card transaction matches more than one order. The worker withheld both links until you resolve the overlap." : `The background worker found ${order.paymentRecommendation.candidateCount ?? "multiple"} exact candidates. None was selected; review them before linking.`}</p>}
                {!paymentWorkspaces[order.orderRef] ? <button className="button" type="button" disabled={busy === `payments-${order.orderRef}`} onClick={() => void loadPaymentWorkspace(order.orderRef)}>{busy === `payments-${order.orderRef}` ? "Loading…" : order.paymentRecommendation?.state === "unique_exact_match" ? "Review prepared match" : order.paymentRecommendation?.state === "ambiguous" ? "Review payment candidates" : "Load payment links"}</button> : (() => {
                  const workspace = paymentWorkspaces[order.orderRef];
                  const draft = paymentDrafts[order.orderRef] ?? { ledgerEntryRef: "", amountMinor: "", ownerConfirmed: false, supersedesRef: null, correctionReason: "" };
                  const fullyAllocated = workspace.reconciliation.remainingMinor !== null && workspace.reconciliation.remainingMinor <= 0;
                  const canCreateAllocation = !fullyAllocated || draft.supersedesRef !== null;
                  return <>
                    <p className="muted-small">Order total: {workspace.orderTotalMinor !== null && workspace.orderCurrency ? paymentMoneyLabel(workspace.orderTotalMinor, workspace.orderCurrency) : "unknown"} · source fact: {workspace.totalFactStatus}/{workspace.currencyFactStatus}. Link status: {workspace.reconciliation.status.replaceAll("_", " ")} · source coverage: {workspace.sourceCoverage}. Issuer verification: {workspace.liveSource}.</p>
                    <p className="muted-small">Links are owner-confirmed associations between a confirmed order and an existing posted Wallet purchase. They require a current clean-evidence Wallet cardholder record and still do not verify issuer records.</p>
                    {workspace.paymentSuggestion.state === "unique_exact_match" && <p className="muted-small" role="status">One exact candidate matches the merchant, masked card suffix, amount, currency and order date. Review it and confirm before linking.</p>}
                    {workspace.paymentSuggestion.state === "ambiguous" && <p className="muted-small" role="status">{workspace.paymentSuggestion.candidateCount} exact candidates share these source facts. None was selected; choose the correct posted purchase.</p>}
                    {workspace.allocations.length > 0 ? <div className="order-items purchase-order-items">{workspace.allocations.map((allocation) => {
                      const candidate = workspace.candidates.find((item) => item.ledgerEntryRef === allocation.ledgerEntryRef);
                      return <div className="order-item" key={allocation.id}>
                        <div className="order-item-copy"><strong>{paymentMoneyLabel(allocation.amountMinor, allocation.currency)} · {allocation.status.replaceAll("_", " ")}</strong><span>{candidate ? `${candidate.accountLabel} · ${candidate.memberName} · ${candidate.cardholderRole.replaceAll("_", " ")} (owner asserted)` : `Wallet card ${allocation.accountRef.slice(0, 8)} · member ${allocation.memberId.slice(0, 8)} · ${allocation.cardholderRole.replaceAll("_", " ")} (owner asserted)`}</span><span>Posted transaction {allocation.ledgerEntryRef.slice(0, 8)} · cardholder evidence {allocation.cardholderEvidenceRef.slice(0, 8)} · payment evidence {allocation.sourceEvidenceRef.slice(0, 8)} · {allocation.sourceEvidenceCurrent ? "evidence current" : "evidence stale or unavailable; reconciliation remains unknown"} · revision {allocation.revision}</span></div>
                        <button className="button" type="button" onClick={() => setPaymentDrafts((current) => ({ ...current, [order.orderRef]: { ledgerEntryRef: candidate ? allocation.ledgerEntryRef : "", amountMinor: String(allocation.amountMinor), ownerConfirmed: false, supersedesRef: allocation.id, correctionReason: "" } }))}>Correct link</button>
                      </div>;
                    })}</div> : <p className="muted-small">No Wallet payment allocations are linked to this order.</p>}
                    {workspace.reconciliation.remainingMinor !== null && workspace.orderCurrency && <p className="muted-small">Unallocated order total: {paymentMoneyLabel(workspace.reconciliation.remainingMinor, workspace.orderCurrency)}.</p>}
                    {!canCreateAllocation ? <p className="muted-small" role="status">The order total is fully allocated. Existing links remain available above.</p> : workspace.candidates.length === 0 ? <p className="inline-warning">No currently qualified Wallet entries are available. A payment must be posted, owner-confirmed from current clean private evidence, linked to an active card account, and assigned to an active household member.</p> : <form className="workspace-form" onSubmit={(event) => { event.preventDefault(); void savePaymentAllocation(order.orderRef, review.reviewRef); }}>
                      <label>Posted Wallet purchase<select required value={draft.ledgerEntryRef} onChange={(event) => setPaymentDrafts((current) => ({ ...current, [order.orderRef]: { ...draft, ledgerEntryRef: event.target.value } }))}><option value="">Choose a qualified purchase</option>{workspace.candidates.map((candidate) => <option key={candidate.ledgerEntryRef} value={candidate.ledgerEntryRef}>{candidate.accountLabel} · {candidate.memberName} · {candidate.cardholderRole.replaceAll("_", " ")} · {paymentMoneyLabel(candidate.amountMinor, candidate.currency)} · {candidate.date ?? "date unknown"}</option>)}</select></label>
                      <label>Allocated amount in minor units<input inputMode="numeric" pattern="[0-9]+" required value={draft.amountMinor} onChange={(event) => setPaymentDrafts((current) => ({ ...current, [order.orderRef]: { ...draft, amountMinor: event.target.value } }))} placeholder="Example: 12500 = USD 125.00" /></label>
                      {draft.supersedesRef && <><label>Correction reason<input required maxLength={500} value={draft.correctionReason} onChange={(event) => setPaymentDrafts((current) => ({ ...current, [order.orderRef]: { ...draft, correctionReason: event.target.value } }))} /></label><button className="button" type="button" onClick={() => setPaymentDrafts((current) => ({ ...current, [order.orderRef]: { ...draft, supersedesRef: null, correctionReason: "" } }))}>Cancel correction</button></>}
                      <label className="checkbox-row"><input type="checkbox" checked={draft.ownerConfirmed} onChange={(event) => setPaymentDrafts((current) => ({ ...current, [order.orderRef]: { ...draft, ownerConfirmed: event.target.checked } }))} /><span>I confirm the current owner-provided cardholder evidence and posted purchase belong together.</span></label>
                      <button className="button button-primary" type="submit" disabled={busy === `payments-${order.orderRef}`}>
                        {busy === `payments-${order.orderRef}` ? "Saving…" : draft.supersedesRef ? "Save corrected link" : "Link payment"}
                      </button>
                    </form>}
                  </>;
                })()}
              </section>}
              {order.itemLoaded && <div className="order-items purchase-order-items">{order.items.map((item) => {
                const observation = item.observation;
                const name = value<string>(observation, "itemName");
                const unitOrdinal = value<number>(observation, "unitOrdinal")?.value;
                const sourceQuantity = value<number>(observation, "sourceQuantity")?.value;
                const delivery = value<string>(observation, "deliveryDate");
                const deadline = value<string>(observation, "returnDeadline");
                const eligibility = value<string>(observation, "returnEligibility");
                const ownerDecision = observation.ownerDecision as { reason?: unknown; reasonStatus?: unknown } | undefined;
                const deadlineDraft = deadlineDrafts[item.itemRef] ?? { kind: "request_by", date: "", dateBasis: "delivery", timezone: "", sourceLocator: "" };
                const amount = moneyLabel(value<number>(observation, "amountMinor"), value<string>(observation, "currency"));
                const decisionReason = decisionReasonDrafts[item.itemRef] ?? "";
                const sourceLineOrdinal = value<number>(observation, "sourceLineOrdinal")?.value;
                const itemIdentity = `purchase-item-identifiers-${item.itemRef}`;
                return <div className="order-item" key={item.itemRef}>
                  <div className="order-item-copy"><strong><FactValue fact={name} />{Number.isSafeInteger(unitOrdinal) && Number.isSafeInteger(sourceQuantity) && unitOrdinal! > 0 && sourceQuantity! > 1 ? <span className="unit-position">Unit {unitOrdinal} of {sourceQuantity}</span> : null}</strong><span>{amount} · delivered: <FactValue fact={delivery} /></span><span>Return-by date: <FactValue fact={deadline} /> · eligibility: <FactValue fact={eligibility} /></span><span>Current unit choice: {item.decisionState}</span>
                    {item.deliveryCandidates?.map((candidate) => {
                      const candidateDate = explicitDateLabel(candidate.eventDate);
                      if (!candidateDate) return null;
                      return <div className="order-item-delivery-candidate" key={candidate.artifactId} data-testid={`item-delivery-candidate-${item.itemRef}`}>
                        <strong>Possible delivery · {candidateDate}</strong>
                        <span>{candidate.source === "gmail" ? "Gmail" : "Outlook"} · unverified · no return clock</span>
                      </div>;
                    })}
                    <details className="purchase-item-identifiers" data-testid={itemIdentity}>
                      <summary>Item identifiers{Number.isSafeInteger(sourceLineOrdinal) ? ` · source line ${sourceLineOrdinal}` : ""}</summary>
                      <dl>
                        <div><dt>Variant</dt><dd><FactValue fact={value<string>(observation, "variant")} showStatus /></dd></div>
                        <div><dt>Seller</dt><dd><FactValue fact={value<string>(observation, "seller")} showStatus /></dd></div>
                        <div><dt>Fulfillment</dt><dd><FactValue fact={value<string>(observation, "fulfillmentMethod")} showStatus /></dd></div>
                        <div><dt>Condition</dt><dd><FactValue fact={value<string>(observation, "condition")} showStatus /></dd></div>
                        <div><dt>SKU</dt><dd><FactValue fact={value<string>(observation, "sku")} showStatus /></dd></div>
                        <div><dt>ASIN</dt><dd><FactValue fact={value<string>(observation, "asin")} showStatus /></dd></div>
                      </dl>
                    </details>
                    {ownerDecision && <span>Latest owner decision reason: {typeof ownerDecision.reason === "string" && ownerDecision.reason ? ownerDecision.reason : "unknown (not provided)"}</span>}
                    {item.deadlineClaims.map((claim) => <span key={`${claim.kind}-${claim.version}`}>{claim.kind.replaceAll("_", " ")}: {claim.detail.date} · basis {claim.detail.dateBasis} · {claim.detail.timezone ?? "timezone unknown"} · owner reported, not independently verified · source {claim.evidenceArtifactRef.slice(0, 8)} / {claim.detail.sourceLocator}</span>)}
                  </div>
              {(order.reviewState === "confirmed" || (order.reviewState === "pending_review" && order.automaticSourceObservedAt)) && <>
                    <details className="purchase-decision-note"><summary>Add a private note <span>(optional)</span></summary><label>Decision note<textarea maxLength={500} value={decisionReason} onChange={(event) => setDecisionReasonDrafts((current) => ({ ...current, [item.itemRef]: event.target.value }))} /><span className="muted-small">Saved with this item unit if you choose a new outcome.</span></label></details>
                    <div className="button-row">{(["keep", "return", "exchange"] as const).map((state) => <button key={state} className="button" type="button" disabled={busy === review.reviewRef} onClick={() => void postAction(`/api/v1/purchases/items/${encodeURIComponent(item.itemRef)}/decision`, { expectedVersion: item.version, clientActionId: crypto.randomUUID(), state, ...(decisionReason.trim() ? { reason: decisionReason.trim() } : {}) }, review.reviewRef, { refreshOrderRef: order.orderRef, afterSuccess: () => setDecisionReasonDrafts((current) => ({ ...current, [item.itemRef]: "" })) })}>{state === item.decisionState ? `Set ${state}` : `Mark ${state}`}</button>)}</div>
                  </>}
                  {deadline?.status !== "unverified" && <span className="inline-warning">No verified deadline</span>}
                  {order.reviewState === "confirmed" && <details className="deadline-evidence-panel"><summary>Record exact deadline evidence</summary><form className="workspace-form" onSubmit={(event) => {
                    event.preventDefault();
                    if (!deadlineDraft.date || !deadlineDraft.sourceLocator.trim()) { setMessage("Add the exact date and where it appears in the source."); return; }
                    void postAction(`/api/v1/purchases/items/${encodeURIComponent(item.itemRef)}/deadline`, {
                      expectedVersion: item.version, clientActionId: crypto.randomUUID(), kind: deadlineDraft.kind, date: deadlineDraft.date,
                      dateBasis: deadlineDraft.dateBasis, timezone: deadlineDraft.timezone.trim() || null,
                      evidenceArtifactRef: review.sourceArtifactId, evidenceLocator: deadlineDraft.sourceLocator,
                    }, review.reviewRef, { refreshOrderRef: order.orderRef, successMessage: "Saved as an owner-reported date. It remains unverified and does not become a merchant deadline or countdown." });
                  }}>
                    <p className="muted-small">Source is linked from this imported order. The date stays unverified until an authorized merchant source confirms it.</p>
                    <label>Deadline type<select value={deadlineDraft.kind} onChange={(event) => setDeadlineDrafts((current) => ({ ...current, [item.itemRef]: { ...deadlineDraft, kind: event.target.value } }))}><option value="request_by">Request by</option><option value="ship_by">Ship by</option><option value="drop_off_by">Drop off by</option><option value="receive_by">Receive by</option><option value="pickup_at">Pickup at</option><option value="refund_follow_up">Refund follow-up</option></select></label>
                    <label>Exact local date<input type="date" value={deadlineDraft.date} onChange={(event) => setDeadlineDrafts((current) => ({ ...current, [item.itemRef]: { ...deadlineDraft, date: event.target.value } }))} /></label>
                    <label>Date basis<select value={deadlineDraft.dateBasis} onChange={(event) => setDeadlineDrafts((current) => ({ ...current, [item.itemRef]: { ...deadlineDraft, dateBasis: event.target.value } }))}><option value="purchase">Purchase</option><option value="delivery">Delivery</option><option value="authorization">Return authorization</option><option value="merchant_commitment">Merchant commitment</option><option value="other">Other / source date</option></select></label>
                    <label>Timezone, if shown<input maxLength={80} value={deadlineDraft.timezone} onChange={(event) => setDeadlineDrafts((current) => ({ ...current, [item.itemRef]: { ...deadlineDraft, timezone: event.target.value } }))} placeholder="Leave blank when unknown" /></label>
                    <label>Where the date appears<input maxLength={240} required value={deadlineDraft.sourceLocator} onChange={(event) => setDeadlineDrafts((current) => ({ ...current, [item.itemRef]: { ...deadlineDraft, sourceLocator: event.target.value } }))} placeholder="Order details › Returns" /></label>
                    <button className="button" type="submit" disabled={busy === review.reviewRef}>{busy === review.reviewRef ? "Saving…" : "Save owner observation"}</button>
                  </form></details>}
                </div>;
              })}
                {order.items.length === 0 && <p className="muted-small" data-testid={`purchase-order-no-items-${order.orderRef}`}>No item lines in this message. Keep/return choices remain unavailable.</p>}
                {order.itemHasMore && <button className="button" type="button" disabled={busy === order.orderRef} onClick={() => void loadItems(review.reviewRef, order.orderRef, order.itemCursor)}>{busy === order.orderRef ? "Loading…" : "Load more item units"}</button>}
              </div>}
            </article>;
          })}
            {details[review.reviewRef].hasMore && <button className="button" type="button" disabled={busy === review.reviewRef} onClick={() => void loadMoreOrders(review.reviewRef)}>{busy === review.reviewRef ? "Loading…" : "Load more orders"}</button>}
          </div>}
        </article>)}</div>}
      {reviewPage.hasMore && !loadError && <button className="button" type="button" disabled={busy === "reviews"} onClick={() => void refresh(reviewPage.nextCursor, true, queue)}>{busy === "reviews" ? "Loading…" : "Load more reviews"}</button>}
      {reviews.length > 0 && !loadError && <div className="status-line"><span className="status-mark" aria-hidden="true" /><span>Source coverage: <strong>unknown</strong>. Automatic capture records only messages this mailbox search found.</span></div>}
    </section>
  </div>;
}
