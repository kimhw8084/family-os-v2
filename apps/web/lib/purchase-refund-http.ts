import { getVerifiedAuthSession, resolveSessionPrincipal } from "../../../packages/platform/auth/session.mjs";
import { ConflictError, NotFoundError, UnauthorizedError } from "../../../packages/platform/authz/index.mjs";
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
  return response(422, { error: "refund_request_rejected" });
}

function keysOnly(value: Record<string, unknown>, allowed: string[]) {
  return Object.keys(value).every((key) => allowed.includes(key));
}

async function mutation(runtime: Runtime, request: Request, allowed: string[], apply: (principal: ReturnType<typeof resolveSessionPrincipal>, input: Record<string, unknown>) => Promise<unknown> | unknown) {
  if (request.headers.get("origin") !== runtime.settings.origin) return response(403, { error: "same_origin_required" });
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return response(415, { error: "json_required" });
  try {
    const session = await getVerifiedAuthSession(runtime.auth, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await readJson(request);
    if (!input || !keysOnly(input, allowed)) return response(400, { error: "invalid_request" });
    const result = await apply(principal, input);
    return response(200, { result, externalActionsSubmitted: false });
  } catch (error) { return mapError(error); }
}

export async function listPurchaseRefunds(runtime: Runtime, request: Request) {
  try {
    const session = await getVerifiedAuthSession(runtime.auth, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    return response(200, await runtime.purchaseRepository.refundWorkspace(principal));
  } catch (error) { return mapError(error); }
}

export async function createRefundExpectationHttp(runtime: Runtime, request: Request) {
  return mutation(runtime, request, ["caseRef", "clientActionId", "tenderKind", "tenderId", "currency", "expectedGrossMinor", "confirmedDeductionMinor", "merchantOrderId", "merchantReturnId", "sourceTransactionId", "originalPurchaseActivityRef", "sourceEvidenceRef"], (principal, input) => {
    if (typeof input.caseRef !== "string" || typeof input.clientActionId !== "string" || typeof input.tenderKind !== "string" || typeof input.currency !== "string") throw new TypeError("Refund expectation fields are required");
    for (const key of ["tenderId", "merchantOrderId", "merchantReturnId", "sourceTransactionId", "originalPurchaseActivityRef", "sourceEvidenceRef"]) if (input[key] !== undefined && input[key] !== null && typeof input[key] !== "string") throw new TypeError("Invalid refund reference");
    for (const key of ["expectedGrossMinor", "confirmedDeductionMinor"]) if (input[key] !== undefined && input[key] !== null && !Number.isSafeInteger(input[key])) throw new TypeError("Refund amounts must be integer minor units");
    return runtime.purchaseRepository.createRefundExpectation(principal, input);
  });
}

export async function reportRefundObservationHttp(runtime: Runtime, request: Request) {
  return mutation(runtime, request, ["expectationRef", "clientActionId", "kind", "amountMinor", "currency", "occurredAt", "occurredOn", "occurredTimezone", "sourceId", "sourceAccountId", "sourceTransactionId", "merchantOrderId", "merchantReturnId", "tenderId", "reversalOfObservationRef", "sourceEvidenceRef"], (principal, input) => {
    if (typeof input.expectationRef !== "string" || typeof input.clientActionId !== "string" || typeof input.kind !== "string" || typeof input.currency !== "string") throw new TypeError("Refund observation fields are required");
    for (const key of ["amountMinor"]) if (input[key] !== undefined && input[key] !== null && !Number.isSafeInteger(input[key])) throw new TypeError("Refund amounts must be integer minor units");
    for (const key of ["occurredAt", "occurredOn", "occurredTimezone", "sourceId", "sourceAccountId", "sourceTransactionId", "merchantOrderId", "merchantReturnId", "tenderId", "reversalOfObservationRef", "sourceEvidenceRef"]) if (input[key] !== undefined && input[key] !== null && typeof input[key] !== "string") throw new TypeError("Invalid refund observation reference or date");
    return runtime.purchaseRepository.reportRefundObservation(principal, input);
  });
}

export async function allocateRefundHttp(runtime: Runtime, request: Request) {
  return mutation(runtime, request, ["expectationRef", "observationRef", "expectedVersion", "clientActionId", "amountMinor", "currency", "matchBasis", "confirmedByOwner", "evidenceArtifactRef", "supersedesRef", "correctionReason"], (principal, input) => {
    if (typeof input.expectationRef !== "string" || typeof input.observationRef !== "string" || typeof input.clientActionId !== "string" || typeof input.currency !== "string" || typeof input.matchBasis !== "string" || typeof input.evidenceArtifactRef !== "string" || !Number.isInteger(input.expectedVersion) || !Number.isSafeInteger(input.amountMinor) || typeof input.confirmedByOwner !== "boolean") throw new TypeError("Refund allocation fields are required");
    for (const key of ["supersedesRef", "correctionReason"]) if (input[key] !== undefined && input[key] !== null && typeof input[key] !== "string") throw new TypeError("Invalid allocation correction reference");
    return runtime.purchaseRepository.allocateRefund(principal, input);
  });
}
