import { resolveSessionPrincipal } from "@platform/auth/session.mjs";
import { ConflictError, NotFoundError, UnauthorizedError } from "@platform/authz/index.mjs";
import { normalizeAmazonArchiveIsolated } from "@platform/importers/process.mjs";
import { getMailboxCoverageView } from "@platform/sources/coverage-view.mjs";
import { getRouteSession } from "./auth-http";
import type { getRuntime } from "./runtime.mjs";

type Runtime = Awaited<ReturnType<typeof getRuntime>>;

function response(status: number, body: Record<string, unknown>) {
  return Response.json(body, { status, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } });
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > 8192) return null;
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > 8192) return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}

function mapError(error: unknown) {
  if (error instanceof UnauthorizedError) return response(401, { error: "authentication_required" });
  if (error instanceof NotFoundError) return response(404, { error: "not_found" });
  if (error instanceof ConflictError) return response(409, { error: "version_conflict", currentVersion: error.currentVersion });
  return response(422, { error: "purchase_request_rejected" });
}

function parseLimit(request: Request) {
  const raw = new URL(request.url).searchParams.get("limit");
  if (raw === null) return 100;
  if (!/^\d{1,3}$/.test(raw)) throw new TypeError("Invalid page size");
  const limit = Number(raw);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new TypeError("Invalid page size");
  return limit;
}

function decodeCursor<T>(request: Request): T | null {
  const raw = new URL(request.url).searchParams.get("cursor");
  if (raw === null) return null;
  if (raw.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(raw)) throw new TypeError("Invalid cursor");
  try {
    const value = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid cursor");
    return value as T;
  } catch { throw new TypeError("Invalid cursor"); }
}

function encodeCursor(value: unknown) {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function invalidPageRequest() {
  return response(400, { error: "invalid_page_request" });
}

export async function listPurchaseReviews(runtime: Runtime, request: Request) {
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const limit = parseLimit(request);
    const cursor = decodeCursor<{ createdAt?: unknown; reviewRef?: unknown }>(request);
    let refs: Array<{ reviewRef: string; createdAt: string }>;
    if (cursor) {
      if (typeof cursor.createdAt !== "string" || typeof cursor.reviewRef !== "string") return invalidPageRequest();
      const anchor = runtime.db.prepare(`SELECT created_at AS createdAt FROM purchase_import_reviews
        WHERE review_ref = ? AND household_id = ? AND owner_id = ?`).get(cursor.reviewRef, principal.householdId, principal.userId) as { createdAt: string } | undefined;
      if (!anchor || anchor.createdAt !== cursor.createdAt) return invalidPageRequest();
      refs = runtime.db.prepare(`SELECT review_ref AS reviewRef, created_at AS createdAt FROM purchase_import_reviews
        WHERE household_id = ? AND owner_id = ? AND (created_at < ? OR (created_at = ? AND review_ref < ?))
        ORDER BY created_at DESC, review_ref DESC LIMIT ?`).all(principal.householdId, principal.userId,
        cursor.createdAt, cursor.createdAt, cursor.reviewRef, limit + 1) as Array<{ reviewRef: string; createdAt: string }>;
    } else {
      refs = runtime.db.prepare(`SELECT review_ref AS reviewRef, created_at AS createdAt FROM purchase_import_reviews
        WHERE household_id = ? AND owner_id = ? ORDER BY created_at DESC, review_ref DESC LIMIT ?`).all(principal.householdId, principal.userId, limit + 1) as Array<{ reviewRef: string; createdAt: string }>;
    }
    const hasMore = refs.length > limit;
    if (hasMore) refs = refs.slice(0, limit);
    const reviews = await Promise.all(refs.map(async ({ reviewRef }) => {
      const value = await runtime.purchaseRepository.getImportReview(principal, reviewRef);
      const { observations: _privateObservation, ...safe } = value;
      return safe;
    }));
    const last = refs.at(-1);
    return response(200, { reviews, hasMore, nextCursor: hasMore && last ? encodeCursor({ createdAt: last.createdAt, reviewRef: last.reviewRef }) : null });
  } catch (error) {
    if (error instanceof TypeError) return invalidPageRequest();
    return mapError(error);
  }
}

const AMAZON_ORDER_ID = /^\d{3}-\d{7}-\d{7}$/;
const COVERAGE_CLIENT_ACTION = /^[A-Za-z0-9_-]{8,128}$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function isValidDateOnly(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_ONLY.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

export async function getPurchaseCoverageWorkspace(runtime: Runtime, request: Request) {
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const workspace = runtime.purchaseRepository.sourceCoverageWorkspace(principal);
    const mailboxCoverage = getMailboxCoverageView(runtime.db, principal, {
      gmailConfigured: runtime.gmailOAuthService.isConfigured(),
      outlookConfigured: runtime.microsoftGraphOAuthService.isConfigured(),
    });
    return response(200, { ...workspace, ...mailboxCoverage });
  } catch (error) { return mapError(error); }
}

export async function createPurchaseCoverageReconciliation(runtime: Runtime, request: Request) {
  if (request.headers.get("origin") !== runtime.settings.origin) return response(403, { error: "same_origin_required" });
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return response(415, { error: "json_required" });
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await readJson(request);
    const allowed = ["sourceAccountId", "inventoryArtifactId", "sameAmazonAccountConfirmed", "clientActionId"];
    if (!input || !keysOnly(input, allowed) || typeof input.sourceAccountId !== "string" ||
        !/^[0-9a-f-]{36}$/i.test(input.sourceAccountId) || typeof input.inventoryArtifactId !== "string" ||
        !/^[0-9a-f-]{36}$/i.test(input.inventoryArtifactId) ||
        input.sameAmazonAccountConfirmed !== true || typeof input.clientActionId !== "string" ||
        !COVERAGE_CLIENT_ACTION.test(input.clientActionId)) return response(400, { error: "invalid_request" });

    const artifact = runtime.purchaseRepository.sourceCoverageArtifact(principal, input.sourceAccountId, input.inventoryArtifactId);
    const opened = await runtime.artifactStore.read(principal, artifact.artifactId);
    try {
      const normalized = await normalizeAmazonArchiveIsolated(opened.bytes, {
        source: { evidenceId: artifact.artifactId, contentSha256: artifact.contentSha256, capturedAt: artifact.capturedAt },
      }) as { orders: Array<{ payload?: { sourceOrderId?: { value?: unknown }; orderDate?: { value?: unknown } } }> };
      const expectedOrders = normalized.orders.map((order) => ({
        orderId: order.payload?.sourceOrderId?.value ?? null,
        orderDate: order.payload?.orderDate?.value ?? null,
      }));
      if (expectedOrders.length > 50_000 || expectedOrders.some((order) =>
        typeof order.orderId !== "string" || !AMAZON_ORDER_ID.test(order.orderId))) {
        return response(422, { error: "archive_order_inventory_unusable", sourceCoverage: "unknown" });
      }
      const observedDates = expectedOrders.map(({ orderDate }) => orderDate).filter(isValidDateOnly).sort();
      if (!observedDates.length) return response(422, { error: "archive_order_dates_unavailable", sourceCoverage: "unknown" });
      const result = await runtime.purchaseRepository.createSourceCoverageReconciliation(principal, {
        sourceAccountId: input.sourceAccountId,
        inventoryArtifactId: artifact.artifactId,
        expectedOrders,
        startDate: observedDates[0],
        endDate: observedDates.at(-1)!,
        sameAmazonAccountConfirmed: true,
        clientActionId: input.clientActionId,
      });
      return response(result.replayed ? 200 : 201, result);
    } finally { opened.bytes.fill(0); }
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) return response(422, { error: "coverage_reconciliation_rejected" });
    return mapError(error);
  }
}

export async function getPurchaseCoverageDetail(runtime: Runtime, request: Request, coverageRef: string) {
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const result = await runtime.purchaseRepository.sourceCoverageDetail(principal, coverageRef);
    return response(200, result);
  } catch (error) { return mapError(error); }
}

export async function getPurchaseReview(runtime: Runtime, request: Request, reviewRef: string) {
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const review = await runtime.purchaseRepository.getImportReview(principal, reviewRef);
    const { observations: _privateObservation, ...safeReview } = review;
    const limit = parseLimit(request);
    const cursor = decodeCursor<{ ordinal?: unknown; orderRef?: unknown }>(request);
    const page = await runtime.purchaseRepository.listOrderPage(principal, reviewRef, { limit, cursor });
    return response(200, { review: safeReview, ...page, nextCursor: page.nextCursor ? encodeCursor(page.nextCursor) : null, externalActionsSubmitted: false });
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) return invalidPageRequest();
    return mapError(error);
  }
}

export async function getPurchaseItemContext(runtime: Runtime, request: Request, itemRef: string) {
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const context = await runtime.purchaseRepository.itemReviewContext(principal, itemRef);
    return response(200, { ...context, externalActionsSubmitted: false });
  } catch (error) {
    return mapError(error);
  }
}

export async function listPurchaseReviewItems(runtime: Runtime, request: Request, reviewRef: string, orderRef: string) {
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const limit = parseLimit(request);
    const cursor = decodeCursor<{ ordinal?: unknown; itemRef?: unknown }>(request);
    const page = await runtime.purchaseRepository.listItemPage(principal, reviewRef, orderRef, { limit, cursor });
    return response(200, { ...page, nextCursor: page.nextCursor ? encodeCursor(page.nextCursor) : null });
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) return invalidPageRequest();
    return mapError(error);
  }
}

export async function confirmOrder(runtime: Runtime, request: Request, orderRef: string) {
  if (request.headers.get("origin") !== runtime.settings.origin) return response(403, { error: "same_origin_required" });
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return response(415, { error: "json_required" });
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await readJson(request);
    if (!input || Object.keys(input).some((key) => !["expectedVersion", "clientActionId"].includes(key)) ||
        !Number.isInteger(input.expectedVersion) || typeof input.clientActionId !== "string") return response(400, { error: "invalid_request" });
    const result = runtime.purchaseRepository.confirmOrder(principal, { orderRef, expectedVersion: input.expectedVersion, clientActionId: input.clientActionId });
    return response(200, { result });
  } catch (error) { return mapError(error); }
}

export async function decidePurchaseItem(runtime: Runtime, request: Request, itemRef: string) {
  if (request.headers.get("origin") !== runtime.settings.origin) return response(403, { error: "same_origin_required" });
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return response(415, { error: "json_required" });
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await readJson(request);
    if (!input || Object.keys(input).some((key) => !["expectedVersion", "clientActionId", "state", "reason"].includes(key)) ||
        !Number.isInteger(input.expectedVersion) || typeof input.clientActionId !== "string" ||
        !["keep", "return", "exchange"].includes(String(input.state)) || (input.reason !== undefined && typeof input.reason !== "string")) {
      return response(400, { error: "invalid_request" });
    }
    const result = await runtime.purchaseRepository.decideItem(principal, {
      itemRef, expectedVersion: input.expectedVersion, clientActionId: input.clientActionId,
      state: input.state, reason: input.reason ?? null,
    });
    return response(200, { result, externalActionSubmitted: false });
  } catch (error) { return mapError(error); }
}

export async function recordPurchaseItemDeadlineHttp(runtime: Runtime, request: Request, itemRef: string) {
  return returnMutation(runtime, request, ["expectedVersion", "clientActionId", "kind", "date", "dateBasis", "timezone", "evidenceArtifactRef", "evidenceLocator"], (principal, input) => {
    if (!Number.isInteger(input.expectedVersion) || typeof input.clientActionId !== "string" || typeof input.kind !== "string" ||
        typeof input.date !== "string" || typeof input.dateBasis !== "string" || typeof input.evidenceArtifactRef !== "string" ||
        typeof input.evidenceLocator !== "string" || (input.timezone !== undefined && input.timezone !== null && typeof input.timezone !== "string")) {
      throw new TypeError("Invalid item deadline evidence");
    }
    return runtime.purchaseRepository.recordItemDeadline(principal, { ...input, itemRef, timezone: input.timezone ?? null });
  });
}

const RETURN_METHOD_KEYS = new Set(["methodId", "name", "terms", "kind", "network", "feeMinor", "feeCurrency", "packageRequired", "labelRequired"]);

function keysOnly(value: Record<string, unknown>, allowed: string[]) {
  return Object.keys(value).every((key) => allowed.includes(key));
}

async function returnMutation(runtime: Runtime, request: Request, allowed: string[], apply: (principal: ReturnType<typeof resolveSessionPrincipal>, input: Record<string, unknown>) => Promise<unknown> | unknown) {
  if (request.headers.get("origin") !== runtime.settings.origin) return response(403, { error: "same_origin_required" });
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return response(415, { error: "json_required" });
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await readJson(request);
    if (!input || !keysOnly(input, allowed)) return response(400, { error: "invalid_request" });
    const result = await apply(principal, input);
    return response(200, { result, externalActionSubmitted: false });
  } catch (error) { return mapError(error); }
}

export async function listPurchaseReturns(runtime: Runtime, request: Request) {
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const workspace = await runtime.purchaseRepository.returnWorkspace(principal);
    return response(200, workspace);
  } catch (error) { return mapError(error); }
}

export async function createPurchaseReturn(runtime: Runtime, request: Request) {
  return returnMutation(runtime, request, ["intentRef", "expectedItemVersion", "clientActionId", "methods", "sourceEvidenceRef", "merchantReturnId",
    "returnAuthorizedOn", "returnAuthorizedEvidenceRef", "returnCompletionDeadline", "returnCompletionEvidenceRef", "returnDatesReviewed"], (principal, input) => {
    if (typeof input.intentRef !== "string" || !Number.isInteger(input.expectedItemVersion) || typeof input.clientActionId !== "string" ||
        !Array.isArray(input.methods) || input.methods.length > 12 || (input.sourceEvidenceRef !== undefined && input.sourceEvidenceRef !== null && typeof input.sourceEvidenceRef !== "string") ||
        (input.merchantReturnId !== undefined && input.merchantReturnId !== null && typeof input.merchantReturnId !== "string") ||
        (input.returnAuthorizedOn !== undefined && input.returnAuthorizedOn !== null && typeof input.returnAuthorizedOn !== "string") ||
        (input.returnAuthorizedEvidenceRef !== undefined && input.returnAuthorizedEvidenceRef !== null && typeof input.returnAuthorizedEvidenceRef !== "string") ||
        (input.returnCompletionDeadline !== undefined && input.returnCompletionDeadline !== null && typeof input.returnCompletionDeadline !== "string") ||
        (input.returnCompletionEvidenceRef !== undefined && input.returnCompletionEvidenceRef !== null && typeof input.returnCompletionEvidenceRef !== "string") ||
        (input.returnDatesReviewed !== undefined && typeof input.returnDatesReviewed !== "boolean")) throw new TypeError("Invalid return report");
    for (const method of input.methods) {
      if (!method || typeof method !== "object" || Array.isArray(method) || !keysOnly(method as Record<string, unknown>, [...RETURN_METHOD_KEYS])) throw new TypeError("Invalid owner-reported method");
    }
    return runtime.purchaseRepository.createReturnCase(principal, input);
  });
}

export async function selectPurchaseReturnMethodHttp(runtime: Runtime, request: Request, caseRef: string) {
  return returnMutation(runtime, request, ["expectedVersion", "clientActionId", "methodId", "evidenceArtifactRef"], (principal, input) => {
    if (!Number.isInteger(input.expectedVersion) || typeof input.clientActionId !== "string" || typeof input.methodId !== "string" ||
        (input.evidenceArtifactRef !== undefined && input.evidenceArtifactRef !== null && typeof input.evidenceArtifactRef !== "string")) throw new TypeError("Invalid method selection");
    return runtime.purchaseRepository.selectReturnMethod(principal, { ...input, caseRef });
  });
}

export async function createPurchaseReturnPackageHttp(runtime: Runtime, request: Request, caseRef: string) {
  return returnMutation(runtime, request, ["expectedVersion", "clientActionId", "methodId", "labelArtifactRef", "trackingNumber", "labelValidUntil"], (principal, input) => {
    if (!Number.isInteger(input.expectedVersion) || typeof input.clientActionId !== "string" || typeof input.methodId !== "string" ||
        (input.labelArtifactRef !== undefined && input.labelArtifactRef !== null && typeof input.labelArtifactRef !== "string") ||
        (input.labelValidUntil !== undefined && input.labelValidUntil !== null && typeof input.labelValidUntil !== "string") ||
        (input.trackingNumber !== undefined && input.trackingNumber !== null && typeof input.trackingNumber !== "string")) throw new TypeError("Invalid package details");
    return runtime.purchaseRepository.createReturnPackage(principal, { ...input, caseRef });
  });
}

export async function recordPurchaseReturnPackageEventHttp(runtime: Runtime, request: Request, packageRef: string) {
  return returnMutation(runtime, request, ["expectedVersion", "clientActionId", "nextState", "evidenceArtifactRef", "trackingNumber"], (principal, input) => {
    if (!Number.isInteger(input.expectedVersion) || typeof input.clientActionId !== "string" || typeof input.nextState !== "string" ||
        (input.evidenceArtifactRef !== undefined && input.evidenceArtifactRef !== null && typeof input.evidenceArtifactRef !== "string") ||
        (input.trackingNumber !== undefined && input.trackingNumber !== null && typeof input.trackingNumber !== "string")) throw new TypeError("Invalid package event");
    return runtime.purchaseRepository.recordReturnPackageEvent(principal, { ...input, packageRef });
  });
}
