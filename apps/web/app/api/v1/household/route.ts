import { UnauthorizedError, NotFoundError } from "@platform/authz/index.mjs";
import { resolveSessionPrincipal } from "@platform/auth/session.mjs";
import { getRouteSession } from "@/lib/auth-http";
import { getRuntime } from "@/lib/runtime.mjs";
import { listHouseholdInvites, listHouseholdMembers } from "@platform/household/index.mjs";
import { listOwnedRecordShares } from "@platform/authz/index.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function response(status: number, body: unknown) {
  return Response.json(body, { status, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } });
}

export async function GET(request: Request) {
  try {
    const runtimeState = await getRuntime();
    const session = await getRouteSession(runtimeState, request);
    const principal = resolveSessionPrincipal(runtimeState.db, session);
    const household = runtimeState.db.prepare(`SELECT household_id AS householdId, display_name AS displayName, timezone, locale
      FROM households WHERE household_id = ?`).get(principal.householdId);
    if (!household) return response(404, { error: "household_not_found" });
    return response(200, {
      household,
      role: principal.role,
      currentMembershipId: principal.membershipId,
      members: listHouseholdMembers(runtimeState.db, principal).map(({ membershipId, name, role, joinedAt }) => ({ membershipId, name, role, joinedAt })),
      invitations: listHouseholdInvites(runtimeState.db, principal),
      recordShares: listOwnedRecordShares(runtimeState.db, principal),
    });
  } catch (error) {
    if (error instanceof UnauthorizedError) return response(401, { error: "authentication_required" });
    if (error instanceof NotFoundError) return response(404, { error: "household_not_found" });
    if ((error as { code?: string })?.code === "household_selection_required") return response(409, { error: "household_selection_required" });
    return response(503, { error: "household_unavailable" });
  }
}
