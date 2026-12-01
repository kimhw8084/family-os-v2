import { getRuntime } from "@/lib/runtime.mjs";
import { getRouteSession } from "@/lib/auth-http";
import { listSessionHouseholds, resolveSessionPrincipal, selectSessionHousehold, HouseholdSelectionRequired } from "@platform/auth/session.mjs";
import { UnauthorizedError, NotFoundError } from "@platform/authz/index.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function errorResponse(status: number, error: string) {
  return Response.json({ error }, { status, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } });
}

function bodyResponse(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } });
}

async function readBoundedJson(request: Request, maximumBytes = 4096): Promise<{ body: Record<string, unknown> | null; tooLarge: boolean }> {
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) return { body: null, tooLarge: true };
  const reader = request.clone().body?.getReader();
  if (!reader) return { body: null, tooLarge: false };
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maximumBytes) {
      await reader.cancel();
      return { body: null, tooLarge: true };
    }
    chunks.push(value);
  }
  try {
    const raw = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))));
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? { body: parsed as Record<string, unknown>, tooLarge: false }
      : { body: null, tooLarge: false };
  } catch {
    return { body: null, tooLarge: false };
  }
}

export async function GET(request: Request) {
  try {
    const runtimeState = await getRuntime();
    const session = await getRouteSession(runtimeState, request);
    const households = listSessionHouseholds(runtimeState.db, session);
    let principal: ReturnType<typeof resolveSessionPrincipal> | null = null;
    try { principal = resolveSessionPrincipal(runtimeState.db, session); }
    catch (error) { if (!(error instanceof HouseholdSelectionRequired)) throw error; }
    const memberships = households.households as Array<{ householdId: string; displayName: string; role: string }>;
    const selectedHouseholdId = principal?.householdId;
    const selected = selectedHouseholdId ? memberships.find((item) => item.householdId === selectedHouseholdId) ?? null : null;
    return bodyResponse({
      selectedHousehold: selected ? { ...selected, role: principal?.role } : null,
      households: households.households,
      selectionRequired: households.households.length > 1 && !selected,
    });
  } catch (error) {
    if (error instanceof UnauthorizedError) return errorResponse(401, "authentication_required");
    if (error instanceof NotFoundError) return errorResponse(404, "household_not_found");
    return errorResponse(503, "session_unavailable");
  }
}

export async function POST(request: Request) {
  try {
    const runtimeState = await getRuntime();
    if (request.headers.get("origin") !== runtimeState.settings.origin) return errorResponse(403, "same_origin_required");
    if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return errorResponse(415, "json_required");
    const parsed = await readBoundedJson(request);
    if (parsed.tooLarge) return errorResponse(413, "request_too_large");
    const input = parsed.body;
    if (!input || Object.keys(input).some((key) => key !== "householdId") || typeof input.householdId !== "string") return errorResponse(400, "invalid_request");
    const session = await getRouteSession(runtimeState, request);
    const principal = selectSessionHousehold(runtimeState.db, session, input.householdId);
    const household = runtimeState.db.prepare(`SELECT display_name AS displayName FROM households WHERE household_id = ?`).get(principal.householdId);
    return bodyResponse({ selectedHousehold: { householdId: principal.householdId, displayName: household.displayName, role: principal.role } });
  } catch (error) {
    if (error instanceof UnauthorizedError) return errorResponse(401, "authentication_required");
    if (error instanceof NotFoundError) return errorResponse(404, "household_not_found");
    return errorResponse(503, "session_unavailable");
  }
}
