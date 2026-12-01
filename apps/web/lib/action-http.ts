import { getVerifiedAuthSession, resolveSessionPrincipal } from "../../../packages/platform/auth/session.mjs";
import { ConflictError, NotFoundError, UnauthorizedError } from "../../../packages/platform/authz/index.mjs";
import { transitionAction } from "../../../packages/platform/actions/index.mjs";
import { listActionCalendar, listActionInbox } from "../../../packages/platform/action-center/index.mjs";
import type { getRuntime } from "./runtime.mjs";

type Runtime = Awaited<ReturnType<typeof getRuntime>>;
type ActionTransitionInput = {
  expectedVersion: number; clientActionId: string; command: string; reasonCode?: string;
  evidenceRef?: string; assigneeUserId?: string; confirmedShareTask?: boolean;
};
const applyTransition = transitionAction as unknown as (
  db: Runtime["db"], principal: ReturnType<typeof resolveSessionPrincipal>, actionId: string, input: ActionTransitionInput,
) => Record<string, unknown>;
const ACTION_STATES = new Set(["proposed", "open", "acknowledged", "deferred", "ready_for_owner", "human_asserted", "verified", "blocked", "dismissed"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function getRouteSession(runtime: Runtime, request: Request) {
  return getVerifiedAuthSession(runtime.auth, request);
}

function response(status: number, body: Record<string, unknown>) {
  return Response.json(body, { status, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } });
}

function mapError(error: unknown) {
  if (error instanceof UnauthorizedError) return response(401, { error: "authentication_required" });
  if (error instanceof NotFoundError) return response(404, { error: "not_found" });
  if (error instanceof ConflictError) return response(409, { error: "version_conflict", currentVersion: error.currentVersion });
  return response(422, { error: "action_request_rejected" });
}

function integerParameter(value: string | null, minimum: number, maximum: number, fallback: number) {
  if (value === null) return fallback;
  if (!/^\d+$/.test(value)) throw new TypeError("Invalid numeric filter");
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) throw new TypeError("Invalid numeric filter");
  return parsed;
}

export async function listActionInboxHttp(runtime: Runtime, request: Request) {
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const params = new URL(request.url).searchParams;
    const states = params.getAll("state").flatMap((value) => value.split(",")).filter(Boolean);
    if (states.some((state) => !ACTION_STATES.has(state))) return response(400, { error: "invalid_action_state" });
    const result = listActionInbox(runtime.db, principal, {
      ...(states.length ? { states } : {}),
      ...(params.has("ownerId") ? { ownerId: params.get("ownerId")! } : {}),
      ...(params.has("assigneeUserId") ? { assigneeUserId: params.get("assigneeUserId")! } : {}),
      ...(params.has("sourceRef") ? { sourceRef: params.get("sourceRef")! } : {}),
      limit: integerParameter(params.get("limit"), 1, 500, 100),
    });
    return response(200, { ...result, externalActionSubmitted: false });
  } catch (error) { return mapError(error); }
}

export async function listActionCalendarHttp(runtime: Runtime, request: Request) {
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const params = new URL(request.url).searchParams;
    const result = listActionCalendar(runtime.db, principal, {
      ...(params.has("from") ? { fromDate: params.get("from") } : {}),
      ...(params.has("to") ? { toDate: params.get("to") } : {}),
      ...(params.has("ownerId") ? { ownerId: params.get("ownerId")! } : {}),
      ...(params.has("assigneeUserId") ? { assigneeUserId: params.get("assigneeUserId")! } : {}),
      ...(params.has("type") ? { eventType: params.get("type")! } : {}),
      ...(params.has("sourceRef") ? { sourceRef: params.get("sourceRef")! } : {}),
      limit: integerParameter(params.get("limit"), 1, 1000, 500),
    });
    return response(200, { ...result, externalActionSubmitted: false });
  } catch (error) { return mapError(error); }
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > 16_384) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 16_384) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let raw: string;
  try { raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return null; }
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch { return null; }
}

export async function transitionHouseholdActionHttp(runtime: Runtime, request: Request, actionId: string) {
  if (request.headers.get("origin") !== runtime.settings.origin) return response(403, { error: "same_origin_required" });
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return response(415, { error: "json_required" });
  if (!UUID.test(actionId)) return response(404, { error: "not_found" });
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await readJson(request);
    const allowed = ["expectedVersion", "clientActionId", "command", "reasonCode", "evidenceRef", "assigneeUserId", "confirmedShareTask"];
    if (!input || Object.keys(input).some((key) => !allowed.includes(key)) ||
        !Number.isInteger(input.expectedVersion) || typeof input.clientActionId !== "string" || !UUID.test(input.clientActionId) ||
        typeof input.command !== "string" ||
        (input.reasonCode !== undefined && typeof input.reasonCode !== "string") ||
        (input.evidenceRef !== undefined && typeof input.evidenceRef !== "string") ||
        (input.assigneeUserId !== undefined && typeof input.assigneeUserId !== "string") ||
        (input.confirmedShareTask !== undefined && typeof input.confirmedShareTask !== "boolean")) {
      return response(400, { error: "invalid_request" });
    }
    if (input.evidenceRef && !UUID.test(input.evidenceRef) || input.assigneeUserId && !UUID.test(input.assigneeUserId)) return response(400, { error: "invalid_request" });
    const result = applyTransition(runtime.db, principal, actionId, {
      expectedVersion: input.expectedVersion as number,
      clientActionId: input.clientActionId,
      command: input.command,
      confirmedShareTask: input.confirmedShareTask === true,
      ...(typeof input.reasonCode === "string" ? { reasonCode: input.reasonCode } : {}),
      ...(typeof input.evidenceRef === "string" ? { evidenceRef: input.evidenceRef } : {}),
      ...(typeof input.assigneeUserId === "string" ? { assigneeUserId: input.assigneeUserId } : {}),
    });
    return response(200, { result, externalActionSubmitted: false });
  } catch (error) { return mapError(error); }
}
