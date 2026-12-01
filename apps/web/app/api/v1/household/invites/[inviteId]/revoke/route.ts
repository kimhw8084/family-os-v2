import { resolveSessionPrincipal } from "@platform/auth/session.mjs";
import { UnauthorizedError, NotFoundError } from "@platform/authz/index.mjs";
import { revokeInvite } from "@platform/household/index.mjs";
import { getRouteSession } from "@/lib/auth-http";
import { getRuntime } from "@/lib/runtime.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function response(status: number, body: unknown) {
  return Response.json(body, { status, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } });
}

export async function POST(request: Request, context: { params: Promise<{ inviteId: string }> }) {
  try {
    const runtimeState = await getRuntime();
    if (request.headers.get("origin") !== runtimeState.settings.origin) return response(403, { error: "same_origin_required" });
    const session = await getRouteSession(runtimeState, request);
    const principal = resolveSessionPrincipal(runtimeState.db, session);
    const { inviteId } = await context.params;
    return response(200, { result: revokeInvite(runtimeState.db, principal, inviteId) });
  } catch (error) {
    if (error instanceof UnauthorizedError) return response(401, { error: "authentication_required" });
    if (error instanceof NotFoundError) return response(404, { error: "household_not_found" });
    if ((error as { code?: string })?.code === "household_selection_required") return response(409, { error: "household_selection_required" });
    if (String(error).includes("owner or administrator")) return response(403, { error: "role_not_permitted" });
    if (String(error).includes("not found or no longer active")) return response(404, { error: "invitation_not_found" });
    return response(409, { error: "invitation_revoke_unavailable" });
  }
}
