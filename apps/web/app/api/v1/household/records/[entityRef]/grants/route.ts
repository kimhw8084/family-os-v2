import { grantRecordAccess, NotFoundError, UnauthorizedError } from "@platform/authz/index.mjs";
import { resolveSessionPrincipal } from "@platform/auth/session.mjs";
import { getRouteSession } from "@/lib/auth-http";
import { getRuntime } from "@/lib/runtime.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function response(status: number, body: unknown) {
  return Response.json(body, { status, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } });
}

async function boundedJson(request: Request) {
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > 4096) return null;
  const reader = request.clone().body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 4096) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  try {
    const raw = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))));
    const body = JSON.parse(raw);
    return body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : null;
  } catch { return null; }
}

export async function POST(request: Request, context: { params: Promise<{ entityRef: string }> }) {
  try {
    const runtimeState = await getRuntime();
    if (request.headers.get("origin") !== runtimeState.settings.origin) return response(403, { error: "same_origin_required" });
    if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return response(415, { error: "json_required" });
    const input = await boundedJson(request);
    if (!input || Object.keys(input).some((key) => !["membershipId", "permission", "summary", "confirmed"].includes(key)) ||
      typeof input.membershipId !== "string" || typeof input.permission !== "string" || input.confirmed !== true) return response(400, { error: "explicit_owner_confirmation_required" });
    if (input.summary !== undefined && (!input.summary || typeof input.summary !== "object" || Array.isArray(input.summary))) return response(400, { error: "invalid_summary" });
    if (!new Set(["read_summary", "read_full", "write"]).has(input.permission)) return response(400, { error: "invalid_permission" });
    const session = await getRouteSession(runtimeState, request);
    const principal = resolveSessionPrincipal(runtimeState.db, session);
    const { entityRef } = await context.params;
    const shareableRecord = runtimeState.db.prepare(`SELECT 1 FROM entity_registry
      WHERE entity_ref = ? AND household_id = ? AND owner_id = ? AND module_id IN ('wallet', 'purchases') AND deleted_at IS NULL`)
      .get(entityRef, principal.householdId, principal.userId);
    if (!shareableRecord) return response(404, { error: "record_or_member_not_found" });
    const target = runtimeState.db.prepare(`SELECT user_id AS userId FROM household_memberships
      WHERE membership_id = ? AND household_id = ? AND status = 'active'`).get(input.membershipId, principal.householdId) as { userId: string } | undefined;
    if (!target) return response(404, { error: "member_not_found" });
    const result = grantRecordAccess(runtimeState.db, principal, entityRef, {
      memberId: target.userId,
      permission: input.permission as "read_summary" | "read_full" | "write",
      ...(input.summary ? { summary: input.summary as Record<string, unknown> } : {}),
      confirmed: true,
    });
    return response(201, { grant: { ...result, entityRef, membershipId: input.membershipId } });
  } catch (error) {
    if (error instanceof UnauthorizedError) return response(401, { error: "authentication_required" });
    if (error instanceof NotFoundError) return response(404, { error: "record_or_member_not_found" });
    if ((error as { code?: string })?.code === "household_selection_required") return response(409, { error: "household_selection_required" });
    if (error instanceof TypeError) return response(400, { error: "invalid_grant" });
    if (String(error).includes("Explicit owner confirmation")) return response(400, { error: "explicit_owner_confirmation_required" });
    return response(409, { error: "grant_unavailable" });
  }
}
