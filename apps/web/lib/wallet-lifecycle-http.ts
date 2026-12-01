import { resolveSessionPrincipal } from "@platform/auth/session.mjs";
import { ConflictError, NotFoundError, UnauthorizedError } from "@platform/authz/index.mjs";
import { getRouteSession } from "./auth-http";
import type { getRuntime } from "./runtime.mjs";

export type Runtime = Awaited<ReturnType<typeof getRuntime>>;
export type Principal = { householdId: string; userId: string; sessionEpoch?: number };
export type StoredWalletRecord = { recordRef: string; recordType?: string; status: string; data: Record<string, unknown> };
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function response(status: number, body: Record<string, unknown>) {
  return Response.json(body, { status, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } });
}

export async function readBoundedObject(request: Request, maximumBytes = 64 * 1024): Promise<Record<string, unknown> | null> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maximumBytes) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maximumBytes) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  try {
    const raw = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))));
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch { return null; }
}

export function exactKeys(value: Record<string, unknown>, allowed: string[]) {
  return Object.keys(value).every((key) => allowed.includes(key));
}

export function errorResponse(error: unknown, rejected = "wallet_lifecycle_record_rejected") {
  if (error instanceof UnauthorizedError) return response(401, { error: "authentication_required" });
  if (error instanceof NotFoundError) return response(404, { error: "not_found" });
  if (error instanceof ConflictError) return response(409, { error: "version_conflict" });
  const typed = error as { status?: unknown; code?: unknown } | null;
  if (typed?.status === 401 && typed.code === "unauthorized") return response(401, { error: "authentication_required" });
  if (typed?.status === 404 && typed.code === "not_found") return response(404, { error: "not_found" });
  return response(422, { error: rejected });
}

export async function ownerContext(runtime: Runtime, request: Request) {
  const session = await getRouteSession(runtime, request);
  return resolveSessionPrincipal(runtime.db, session) as Principal;
}

export function listOwnerRecords(runtime: Runtime, principal: Principal, recordType: string): StoredWalletRecord[] {
  const rows = runtime.db.prepare(`SELECT record_ref AS recordRef FROM wallet_records
    WHERE household_id = ? AND owner_id = ? AND record_type = ? ORDER BY record_ref`).all(
    principal.householdId, principal.userId, recordType,
  ) as Array<{ recordRef: string }>;
  return rows.map(({ recordRef }) => runtime.walletRepository.readWalletRecord(principal, recordRef, { access: "full" }) as StoredWalletRecord);
}

export function requireSameOriginAndJson(runtime: Runtime, request: Request): Response | null {
  if (request.headers.get("origin") !== runtime.settings.origin) return response(403, { error: "same_origin_required" });
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return response(415, { error: "json_required" });
  return null;
}

export function requireActionIds(input: Record<string, unknown>) {
  return typeof input.recordRef === "string" && UUID.test(input.recordRef) &&
    typeof input.clientActionId === "string" && UUID.test(input.clientActionId);
}
