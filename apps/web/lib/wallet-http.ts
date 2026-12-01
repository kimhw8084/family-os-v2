import { resolveSessionPrincipal } from "@platform/auth/session.mjs";
import { ConflictError, NotFoundError, UnauthorizedError } from "@platform/authz/index.mjs";
import { getRouteSession } from "./auth-http";
import type { getRuntime } from "./runtime.mjs";

type Runtime = Awaited<ReturnType<typeof getRuntime>>;
const MAX_BODY_BYTES = 1_048_576;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function response(status: number, body: Record<string, unknown>) {
  return Response.json(body, { status, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } });
}

async function bodyWithinLimit(request: Request): Promise<Record<string, unknown> | null> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  try {
    const raw = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))));
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}

function errorResponse(error: unknown) {
  const typed = error as { status?: unknown; code?: unknown; currentVersion?: unknown } | null;
  if (error instanceof UnauthorizedError || (typed?.status === 401 && typed.code === "unauthorized")) return response(401, { error: "authentication_required" });
  if (error instanceof NotFoundError || (typed?.status === 404 && typed.code === "not_found")) return response(404, { error: "not_found" });
  if (error instanceof ConflictError || (typed?.status === 409 && typed.code === "version_conflict")) return response(409, { error: "version_conflict", ...(Number.isInteger(typed?.currentVersion) ? { currentVersion: typed!.currentVersion } : {}) });
  return response(422, { error: "wallet_record_rejected" });
}

export async function listWalletRecords(runtime: Runtime, request: Request) {
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const query = new URL(request.url).searchParams;
    const type = query.get("recordType") || null;
    const rawLimit = query.get("limit");
    const limit = rawLimit === null ? 100 : /^\d{1,3}$/.test(rawLimit) ? Number(rawLimit) : NaN;
    const cursor = query.get("cursor");
    if (!Number.isInteger(limit) || limit < 1 || limit > 200 || (cursor !== null && cursor.length > 1024)) {
      return response(400, { error: "invalid_page_request" });
    }
    try {
      const page = runtime.walletRepository.listWalletRecordsPage(principal, { recordType: type, limit, cursor });
      return response(200, page);
    } catch (error) {
      if (error instanceof TypeError && error.message === "Invalid wallet page cursor") return response(400, { error: "invalid_page_request" });
      throw error;
    }
  } catch (error) { return errorResponse(error); }
}

export async function getWalletRecord(runtime: Runtime, request: Request, recordRef: string) {
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const requestedAccess = new URL(request.url).searchParams.get("access") ?? "full";
    if (requestedAccess !== "full" && requestedAccess !== "summary") return response(400, { error: "invalid_access_scope" });
    const record = runtime.walletRepository.readWalletRecord(principal, recordRef, { access: requestedAccess });
    return response(200, { record });
  } catch (error) { return errorResponse(error); }
}

export async function createWalletRecord(runtime: Runtime, request: Request) {
  if (request.headers.get("origin") !== runtime.settings.origin) return response(403, { error: "same_origin_required" });
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return response(415, { error: "json_required" });
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await bodyWithinLimit(request);
    if (!input || Object.keys(input).some((key) => !["recordRef", "recordType", "data", "clientActionId"].includes(key)) ||
        typeof input.recordRef !== "string" || !UUID.test(input.recordRef) || typeof input.recordType !== "string" ||
        !input.data || typeof input.data !== "object" || Array.isArray(input.data) || typeof input.clientActionId !== "string" || !UUID.test(input.clientActionId)) {
      return response(400, { error: "invalid_request" });
    }
    const result = runtime.walletRepository.createWalletRecord(principal, {
      recordRef: input.recordRef,
      recordType: input.recordType,
      schemaVersion: 1,
      status: "active",
      data: input.data,
      clientActionId: input.clientActionId,
      now: new Date().toISOString(),
    });
    return response(201, { result });
  } catch (error) { return errorResponse(error); }
}

export async function updateWalletRecord(runtime: Runtime, request: Request, recordRef: string) {
  if (request.headers.get("origin") !== runtime.settings.origin) return response(403, { error: "same_origin_required" });
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return response(415, { error: "json_required" });
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await bodyWithinLimit(request);
    if (!input || Object.keys(input).some((key) => !["expectedVersion", "clientActionId", "data", "status"].includes(key)) ||
        !Number.isInteger(input.expectedVersion) || typeof input.clientActionId !== "string" || !UUID.test(input.clientActionId) ||
        !input.data || typeof input.data !== "object" || Array.isArray(input.data) ||
        (input.status !== undefined && !["active", "archived", "superseded"].includes(String(input.status)))) return response(400, { error: "invalid_request" });
    const result = runtime.walletRepository.updateWalletRecord(principal, recordRef, {
      expectedVersion: input.expectedVersion,
      clientActionId: input.clientActionId,
      data: input.data,
      ...(input.status ? { status: input.status } : {}),
      now: new Date().toISOString(),
    });
    return response(200, { result });
  } catch (error) { return errorResponse(error); }
}
