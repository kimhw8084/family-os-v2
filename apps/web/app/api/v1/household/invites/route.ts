import { issueInvite } from "@platform/household/index.mjs";
import { UnauthorizedError, NotFoundError } from "@platform/authz/index.mjs";
import { resolveSessionPrincipal } from "@platform/auth/session.mjs";
import { getRouteSession } from "@/lib/auth-http";
import { getRuntime } from "@/lib/runtime.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function response(status: number, body: unknown) {
  return Response.json(body, { status, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } });
}

async function boundedJson(request: Request, maximumBytes = 4096) {
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) return { body: null, tooLarge: true };
  const reader = request.clone().body?.getReader();
  if (!reader) return { body: null, tooLarge: false };
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maximumBytes) { await reader.cancel(); return { body: null, tooLarge: true }; }
    chunks.push(value);
  }
  try {
    const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)))));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? { body: parsed as Record<string, unknown>, tooLarge: false } : { body: null, tooLarge: false };
  } catch { return { body: null, tooLarge: false }; }
}

export async function POST(request: Request) {
  try {
    const runtimeState = await getRuntime();
    if (request.headers.get("origin") !== runtimeState.settings.origin) return response(403, { error: "same_origin_required" });
    if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return response(415, { error: "json_required" });
    const parsed = await boundedJson(request);
    if (parsed.tooLarge) return response(413, { error: "request_too_large" });
    const input = parsed.body;
    if (!input || Object.keys(input).some((key) => !["email", "role"].includes(key)) || typeof input.email !== "string" || typeof input.role !== "string") return response(400, { error: "invalid_request" });
    if (!new Set(["administrator", "member", "read_only"]).has(input.role)) return response(400, { error: "invalid_role" });
    const role = input.role as "administrator" | "member" | "read_only";
    const session = await getRouteSession(runtimeState, request);
    const principal = resolveSessionPrincipal(runtimeState.db, session);
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.parse(now) + 7 * 86_400_000).toISOString();
    const invite = issueInvite(runtimeState.db, principal, { intendedEmail: input.email, role, expiresAt, now });
    return response(201, { invitation: invite, intendedEmail: input.email.trim().toLowerCase(), role });
  } catch (error) {
    if (error instanceof UnauthorizedError) return response(401, { error: "authentication_required" });
    if (error instanceof NotFoundError) return response(404, { error: "household_not_found" });
    if ((error as { code?: string })?.code === "household_selection_required") return response(409, { error: "household_selection_required" });
    if (error instanceof TypeError || error instanceof RangeError) return response(400, { error: "invalid_invitation" });
    if (String(error).includes("Only a household") || String(error).includes("Only the household owner")) return response(403, { error: "role_not_permitted" });
    return response(409, { error: "invitation_unavailable" });
  }
}
