import { resolveSessionPrincipal } from "@platform/auth/session.mjs";
import { UnauthorizedError, NotFoundError } from "@platform/authz/index.mjs";
import { revokeMember } from "@platform/household/index.mjs";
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
  try {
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
    const raw = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))));
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}

export async function POST(request: Request, context: { params: Promise<{ membershipId: string }> }) {
  try {
    const runtimeState = await getRuntime();
    if (request.headers.get("origin") !== runtimeState.settings.origin) return response(403, { error: "same_origin_required" });
    if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return response(415, { error: "json_required" });
    const input = await boundedJson(request);
    if (!input || Object.keys(input).some((key) => key !== "transferToMembershipId") || (input.transferToMembershipId !== undefined && typeof input.transferToMembershipId !== "string")) return response(400, { error: "invalid_request" });
    const session = await getRouteSession(runtimeState, request);
    const principal = resolveSessionPrincipal(runtimeState.db, session);
    if (principal.role !== "owner") return response(403, { error: "role_not_permitted" });
    const { membershipId } = await context.params;
    const member = runtimeState.db.prepare(`SELECT user_id AS userId FROM household_memberships
      WHERE membership_id = ? AND household_id = ? AND status = 'active'`).get(membershipId, principal.householdId) as { userId: string } | undefined;
    if (!member) return response(404, { error: "member_not_found" });
    let transferToUserId: string | null = null;
    if (typeof input.transferToMembershipId === "string" && input.transferToMembershipId) {
      const target = runtimeState.db.prepare(`SELECT user_id AS userId FROM household_memberships
        WHERE membership_id = ? AND household_id = ? AND status = 'active'`).get(input.transferToMembershipId, principal.householdId) as { userId: string } | undefined;
      if (!target) return response(404, { error: "transfer_member_not_found" });
      transferToUserId = target.userId;
    }
    return response(200, { result: revokeMember(runtimeState.db, principal, member.userId, { transferToUserId }) });
  } catch (error) {
    if (error instanceof UnauthorizedError) return response(401, { error: "authentication_required" });
    if (error instanceof NotFoundError) return response(404, { error: "member_not_found" });
    if ((error as { code?: string })?.code === "household_selection_required") return response(409, { error: "household_selection_required" });
    if (String(error).includes("Choose an active member")) return response(409, { error: "transfer_required" });
    if (String(error).includes("active, writable household member")) return response(400, { error: "invalid_transfer_member" });
    if (String(error).includes("owner") || String(error).includes("household member")) return response(403, { error: "role_not_permitted" });
    return response(409, { error: "member_revoke_unavailable" });
  }
}
