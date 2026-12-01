import { revokeRecordGrant, NotFoundError, UnauthorizedError } from "@platform/authz/index.mjs";
import { resolveSessionPrincipal } from "@platform/auth/session.mjs";
import { getRouteSession } from "@/lib/auth-http";
import { getRuntime } from "@/lib/runtime.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function response(status: number, body: unknown) {
  return Response.json(body, { status, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } });
}

export async function POST(request: Request, context: { params: Promise<{ entityRef: string; grantId: string }> }) {
  try {
    const runtimeState = await getRuntime();
    if (request.headers.get("origin") !== runtimeState.settings.origin) return response(403, { error: "same_origin_required" });
    const session = await getRouteSession(runtimeState, request);
    const principal = resolveSessionPrincipal(runtimeState.db, session);
    const { entityRef, grantId } = await context.params;
    return response(200, { result: revokeRecordGrant(runtimeState.db, principal, entityRef, grantId) });
  } catch (error) {
    if (error instanceof UnauthorizedError) return response(401, { error: "authentication_required" });
    if (error instanceof NotFoundError) return response(404, { error: "record_not_found" });
    if ((error as { code?: string })?.code === "household_selection_required") return response(409, { error: "household_selection_required" });
    return response(409, { error: "grant_revoke_unavailable" });
  }
}
