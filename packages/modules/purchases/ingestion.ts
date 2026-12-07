import { createHash } from "node:crypto";
import type { EvidenceRef, Money } from "./types.ts";
import { assertMoney, sumMinor } from "./money.ts";

export interface OrderLineObservation {
  merchantLineId: string;
  title: string | null;
  sku: string | null;
  asin: string | null;
  quantity: number;
  itemMinor: number | null;
  taxMinor: number | null;
  shippingMinor: number | null;
  feeMinor: number | null;
  discountMinor: number | null;
  sellerId: string | null;
  condition: string | null;
  fulfillment: string | null;
}

export interface OrderObservation {
  merchantId: string;
  sourceProviderId: string;
  sourceAccountId: string;
  purchaserId: string;
  merchantOrderId: string;
  paymentReference: string | null;
  orderDate: string | null;
  currency: Money["currency"];
  totalMinor: number | null;
  lines: OrderLineObservation[];
  evidence: EvidenceRef;
  sourceMessageId: string | null;
  normalizedAt: string;
}

export interface OrderObservationRecord {
  key: string;
  fingerprint: string;
  firstObserved: OrderObservation;
  observations: OrderObservation[];
  sourceEvidenceIds: string[];
  version: number;
  conflict: boolean;
}

export function orderIdentityKey(order: Pick<OrderObservation, "merchantId" | "sourceAccountId" | "merchantOrderId">): string {
  return `${order.merchantId}\u0000${order.sourceAccountId}\u0000${order.merchantOrderId}`;
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(",")}}`;
}

export function normalizedOrderFingerprint(order: OrderObservation): string {
  const material = {
    merchantId: order.merchantId,
    sourceAccountId: order.sourceAccountId,
    purchaserId: order.purchaserId,
    merchantOrderId: order.merchantOrderId,
    orderDate: order.orderDate,
    currency: order.currency,
    totalMinor: order.totalMinor,
    lines: [...order.lines].sort((a, b) => a.merchantLineId.localeCompare(b.merchantLineId)),
  };
  return createHash("sha256").update(canonical(material)).digest("hex");
}

export function validateOrderObservation(order: OrderObservation): { state: "consistent" | "incomplete" | "conflict"; componentTotalMinor: number | null; reasons: string[] } {
  if (!order.merchantId || !order.sourceAccountId || !order.purchaserId || !order.merchantOrderId) throw new Error("Order identity fields are required");
  if (!/^[A-Z]{3}$/.test(order.currency)) throw new Error("Order currency must be ISO-4217");
  if (!order.lines.length) return { state: "incomplete", componentTotalMinor: null, reasons: ["line_items_missing"] };
  const reasons: string[] = [];
  for (const line of order.lines) {
    if (!line.merchantLineId || !Number.isSafeInteger(line.quantity) || line.quantity < 1) throw new Error("Order line ID and positive integer quantity are required");
    for (const amount of [line.itemMinor, line.taxMinor, line.shippingMinor, line.feeMinor, line.discountMinor]) {
      if (amount != null && (!Number.isSafeInteger(amount) || amount < 0)) throw new Error("Order line components must be nonnegative minor-unit integers or unknown");
    }
  }
  const lineTotals = order.lines.map((line) => {
    if ([line.itemMinor, line.taxMinor, line.shippingMinor, line.feeMinor, line.discountMinor].some((value) => value == null)) return null;
    return line.itemMinor! + line.taxMinor! + line.shippingMinor! + line.feeMinor! - line.discountMinor!;
  });
  const componentTotalMinor = sumMinor(lineTotals);
  if (order.totalMinor == null || componentTotalMinor == null) {
    reasons.push("order_total_or_line_component_unknown");
    return { state: "incomplete", componentTotalMinor, reasons };
  }
  assertMoney({ minor: order.totalMinor, currency: order.currency });
  if (componentTotalMinor !== order.totalMinor) {
    reasons.push("line_component_total_mismatch");
    return { state: "conflict", componentTotalMinor, reasons };
  }
  return { state: "consistent", componentTotalMinor, reasons };
}

export function addOrderObservation(
  existing: OrderObservationRecord | null,
  incoming: OrderObservation,
): { record: OrderObservationRecord; result: "new_order" | "duplicate_order_source" | "new_source_same_order" | "conflicting_observation" } {
  const key = orderIdentityKey(incoming);
  const fingerprint = normalizedOrderFingerprint(incoming);
  const validation = validateOrderObservation(incoming);
  if (!existing) {
    return {
      record: { key, fingerprint, firstObserved: incoming, observations: [incoming], sourceEvidenceIds: [incoming.evidence.evidenceId], version: 1, conflict: validation.state === "conflict" },
      result: "new_order",
    };
  }
  if (existing.key !== key) throw new Error("Cannot merge observations for different merchant order identities");
  const sourceDuplicate = existing.observations.some((item) =>
    item.sourceProviderId === incoming.sourceProviderId &&
    item.sourceAccountId === incoming.sourceAccountId &&
    item.sourceMessageId === incoming.sourceMessageId &&
    item.evidence.evidenceId === incoming.evidence.evidenceId);
  if (sourceDuplicate) return { record: existing, result: "duplicate_order_source" };

  const sameOrder = fingerprint === existing.fingerprint;
  const observations = [...existing.observations, incoming];
  return {
    record: {
      ...existing,
      observations,
      sourceEvidenceIds: [...new Set([...existing.sourceEvidenceIds, incoming.evidence.evidenceId])],
      version: existing.version + 1,
      conflict: existing.conflict || validation.state === "conflict" || !sameOrder,
    },
    result: sameOrder ? "new_source_same_order" : "conflicting_observation",
  };
}

export function unitIdsForLine(orderId: string, merchantLineId: string, quantity: number): string[] {
  if (!Number.isSafeInteger(quantity) || quantity < 1) throw new RangeError("Quantity must be a positive integer");
  return Array.from({ length: quantity }, (_, index) => `${orderId}:${merchantLineId}:${index + 1}`);
}

export interface DeliveryItemReference {
  kind: "asin";
  value: string | null;
  status: string;
}

export interface DeliveryItemIdentity {
  itemRef: string;
  asin: { value: string | null; status: string };
}

export type DeliveryItemMatch =
  | { state: "matched_unverified"; itemRef: string; matchBasis: "explicit_asin"; sourceCoverage: "unknown"; reason: string }
  | { state: "ambiguous"; itemRef: null; matchBasis: null; sourceCoverage: "unknown"; reason: string }
  | { state: "unmatched"; itemRef: null; matchBasis: null; sourceCoverage: "unknown"; reason: string };

/** Suggests an item link only when one order unit shares the source's explicit ASIN. */
export function matchLifecycleItemReference(reference: DeliveryItemReference | null | undefined, items: DeliveryItemIdentity[]): DeliveryItemMatch {
  if (!Array.isArray(items) || items.length > 50_000 || items.some((item) => !item || typeof item.itemRef !== "string" || !item.itemRef)) {
    throw new TypeError("Order item identities must be a bounded list of identified units");
  }
  if (reference?.kind !== "asin" || reference.status !== "unverified" ||
      typeof reference.value !== "string" || !/^[A-Z0-9]{10}$/.test(reference.value)) {
    return { state: "unmatched", itemRef: null, matchBasis: null, sourceCoverage: "unknown", reason: "explicit_item_asin_unavailable" };
  }
  const matches = items.filter((item) => item.asin?.value === reference.value &&
    ["unverified", "owner_asserted", "verified"].includes(item.asin.status));
  if (matches.length === 1) {
    return {
      state: "matched_unverified", itemRef: matches[0].itemRef, matchBasis: "explicit_asin", sourceCoverage: "unknown",
      reason: "One order unit has the same explicit ASIN; lifecycle date and source remain unverified.",
    };
  }
  if (matches.length > 1) {
    return { state: "ambiguous", itemRef: null, matchBasis: null, sourceCoverage: "unknown", reason: "multiple_order_units_share_asin" };
  }
  return { state: "unmatched", itemRef: null, matchBasis: null, sourceCoverage: "unknown", reason: "asin_not_present_on_order_items" };
}

export interface CoverageRange {
  sourceAccountId: string;
  startDate: string | null;
  endDate: string | null;
  importedOrderIds: string[];
  expectedOrderIds: string[] | null;
  unresolvedOrderIds?: string[];
  unresolvedImportedCount?: number;
  unresolvedExpectedCount?: number;
  evidenceIds: string[];
}

export interface CoverageReconciliation {
  missingOrderIds: string[] | null;
  unexpectedOrderIds: string[] | null;
  unresolvedOrderIds: string[];
  unresolvedImportedCount: number;
  unresolvedExpectedCount: number;
  inventoryState: "matched" | "gaps" | "unverified";
  /** Matching one supplied inventory never proves that the source itself was complete. */
  sourceCoverage: "unknown";
}

function validCoverageDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function validateInventoryIds(values: string[], label: string): void {
  if (!Array.isArray(values) || values.length > 100_000 || values.some((value) =>
    typeof value !== "string" || value.length > 128 || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value))) {
    throw new TypeError(`${label} must contain bounded opaque order IDs`);
  }
}

export function reconcileCoverage(range: CoverageRange): CoverageReconciliation {
  if (typeof range.sourceAccountId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(range.sourceAccountId)) {
    throw new TypeError("A valid source account is required for coverage reconciliation");
  }
  if (!Array.isArray(range.importedOrderIds)) throw new TypeError("Imported order IDs must be an array");
  validateInventoryIds(range.importedOrderIds, "Imported order IDs");
  if (range.expectedOrderIds !== null) validateInventoryIds(range.expectedOrderIds, "Expected order IDs");
  const unresolvedOrderIds = range.unresolvedOrderIds ?? [];
  validateInventoryIds(unresolvedOrderIds, "Unresolved order IDs");
  const unresolvedImportedCount = range.unresolvedImportedCount ?? 0;
  const unresolvedExpectedCount = range.unresolvedExpectedCount ?? 0;
  if (!Number.isSafeInteger(unresolvedImportedCount) || unresolvedImportedCount < 0 ||
      !Number.isSafeInteger(unresolvedExpectedCount) || unresolvedExpectedCount < 0) {
    throw new TypeError("Unresolved inventory counts must be nonnegative safe integers");
  }
  if (!Array.isArray(range.evidenceIds) || range.evidenceIds.length > 64 || range.evidenceIds.some((id) =>
    typeof id !== "string" || id.length > 180 || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,179}$/.test(id))) {
    throw new TypeError("Coverage evidence references must be bounded opaque IDs");
  }
  for (const value of [range.startDate, range.endDate]) {
    if (value !== null && (typeof value !== "string" || !validCoverageDate(value))) throw new TypeError("Coverage dates must be valid ISO dates");
  }
  if (range.startDate && range.endDate && range.startDate > range.endDate) throw new TypeError("Coverage start must not follow coverage end");

  if (!range.expectedOrderIds || !range.startDate || !range.endDate || range.evidenceIds.length === 0) {
    return {
      missingOrderIds: null, unexpectedOrderIds: null,
      unresolvedOrderIds: [...new Set(unresolvedOrderIds)].sort(), unresolvedImportedCount, unresolvedExpectedCount,
      inventoryState: "unverified", sourceCoverage: "unknown",
    };
  }
  const imported = new Set(range.importedOrderIds);
  const expected = new Set(range.expectedOrderIds);
  const unresolved = new Set(unresolvedOrderIds);
  const missingOrderIds = [...expected].filter((id) => !imported.has(id) && !unresolved.has(id)).sort();
  const unexpectedOrderIds = [...imported].filter((id) => !expected.has(id) && !unresolved.has(id)).sort();
  const unresolvedIds = [...unresolved].sort();
  const inventoryState = missingOrderIds.length || unexpectedOrderIds.length ? "gaps"
    : unresolvedIds.length || unresolvedImportedCount || unresolvedExpectedCount ? "unverified" : "matched";
  return {
    missingOrderIds,
    unexpectedOrderIds,
    unresolvedOrderIds: unresolvedIds,
    unresolvedImportedCount,
    unresolvedExpectedCount,
    inventoryState,
    sourceCoverage: "unknown",
  };
}
