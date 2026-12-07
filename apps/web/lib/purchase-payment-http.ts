import { resolveSessionPrincipal } from "@platform/auth/session.mjs";
import { ConflictError, NotFoundError, UnauthorizedError } from "@platform/authz/index.mjs";
import { getRouteSession } from "./auth-http";
import { listWalletPurchasePaymentCandidates, resolveWalletPurchasePayment } from "./wallet-ledger-http";
import { suggestExactPurchasePayment } from "../../../packages/modules/purchases/payment-suggestion.mjs";
import type { getRuntime } from "./runtime.mjs";

type Runtime = Awaited<ReturnType<typeof getRuntime>>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CLIENT_ACTION = /^[A-Za-z0-9_-]{8,128}$/;
const MAX_BODY_BYTES = 8 * 1024;

function response(status: number, body: Record<string, unknown>) {
  return Response.json(body, { status, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } });
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}

function mapError(error: unknown) {
  if (error instanceof UnauthorizedError) return response(401, { error: "authentication_required" });
  if (error instanceof NotFoundError) return response(404, { error: "not_found" });
  if (error instanceof ConflictError) return response(409, { error: "version_conflict", currentVersion: error.currentVersion });
  if (error instanceof TypeError || error instanceof RangeError) {
    const message = error.message;
    const code = /^[a-z][a-z0-9_]{1,96}$/.test(message) ? message : "purchase_payment_request_rejected";
    return response(error instanceof RangeError ? 422 : 400, { error: code });
  }
  return response(422, { error: "purchase_payment_request_rejected" });
}

export async function getPurchaseOrderPayments(runtime: Runtime, request: Request, orderRef: string) {
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    if (principal.role !== "owner") throw new NotFoundError();
    const workspace = await runtime.purchaseRepository.orderPaymentWorkspace(
      principal, orderRef, (ledgerEntryRef: string) => resolveWalletPurchasePayment(runtime, principal, ledgerEntryRef),
    );
    const candidates = listWalletPurchasePaymentCandidates(runtime, principal);
    const paymentSuggestion = suggestExactPurchasePayment(workspace, candidates);
    return response(200, { ...workspace, candidates, paymentSuggestion });
  } catch (error) { return mapError(error); }
}

export async function allocatePurchaseOrderPaymentHttp(runtime: Runtime, request: Request, orderRef: string) {
  if (request.headers.get("origin") !== runtime.settings.origin) return response(403, { error: "same_origin_required" });
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return response(415, { error: "json_required" });
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    if (principal.role !== "owner") throw new NotFoundError();
    const input = await readJson(request);
    const allowed = new Set(["expectedVersion", "clientActionId", "ledgerEntryRef", "amountMinor", "ownerConfirmed", "supersedesRef", "correctionReason"]);
    if (!input || Object.keys(input).some((key) => !allowed.has(key)) ||
        !Number.isInteger(input.expectedVersion) || typeof input.clientActionId !== "string" || !CLIENT_ACTION.test(input.clientActionId) ||
        typeof input.ledgerEntryRef !== "string" || !UUID.test(input.ledgerEntryRef) ||
        !Number.isSafeInteger(input.amountMinor) || Number(input.amountMinor) <= 0 || input.ownerConfirmed !== true ||
        (input.supersedesRef !== undefined && input.supersedesRef !== null && (typeof input.supersedesRef !== "string" || !UUID.test(input.supersedesRef))) ||
        (input.correctionReason !== undefined && input.correctionReason !== null && typeof input.correctionReason !== "string")) {
      return response(400, { error: "invalid_request" });
    }
    const result = await runtime.purchaseRepository.allocateOrderPayment(principal, {
      orderRef,
      expectedVersion: Number(input.expectedVersion),
      clientActionId: input.clientActionId,
      ledgerEntryRef: input.ledgerEntryRef,
      amountMinor: Number(input.amountMinor),
      ownerConfirmed: input.ownerConfirmed,
      supersedesRef: input.supersedesRef ?? null,
      correctionReason: input.correctionReason ?? null,
    }, () => resolveWalletPurchasePayment(runtime, principal, input.ledgerEntryRef as string));
    return response(200, { result, externalActionsSubmitted: false });
  } catch (error) { return mapError(error); }
}
