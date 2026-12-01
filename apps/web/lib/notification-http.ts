import { getVerifiedAuthSession, resolveSessionPrincipal } from "../../../packages/platform/auth/session.mjs";
import { NotFoundError, UnauthorizedError } from "../../../packages/platform/authz/index.mjs";
import type { getRuntime } from "./runtime.mjs";
import { pushStatus, registerPushSubscription, revokePushSubscription } from "../../../packages/platform/notifications/web-push.mjs";

type Runtime = Awaited<ReturnType<typeof getRuntime>>;

function response(status: number, body: Record<string, unknown>) {
  return Response.json(body, { status, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } });
}

function errorResponse(error: unknown) {
  if (error instanceof UnauthorizedError) return response(401, { error: "authentication_required" });
  if (error instanceof NotFoundError) return response(404, { error: "subscription_not_found" });
  if (error instanceof TypeError || error instanceof SyntaxError) return response(400, { error: "invalid_push_request" });
  return response(503, { error: "push_settings_unavailable" });
}

function sameOrigin(request: Request, expectedOrigin: string) {
  return request.headers.get("origin") === expectedOrigin;
}

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > 8192) return null;
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > 8192) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}

export async function getPushSettingsHttp(runtime: Runtime, request: Request) {
  try {
    const session = await getVerifiedAuthSession(runtime.auth, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const status = pushStatus(runtime.db, principal, process.env);
    const publicKey = status.configured ? process.env.FAMILY_OS_WEB_PUSH_VAPID_PUBLIC_KEY?.trim() ?? null : null;
    return response(200, { ...status, publicKey });
  } catch (error) { return errorResponse(error); }
}

export async function registerPushHttp(runtime: Runtime, request: Request) {
  if (!sameOrigin(request, runtime.settings.origin)) return response(403, { error: "same_origin_required" });
  try {
    const session = await getVerifiedAuthSession(runtime.auth, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await readBody(request);
    if (!input) return response(400, { error: "invalid_push_request" });
    if (!pushStatus(runtime.db, principal, process.env).configured) return response(409, { error: "push_not_configured" });
    if (Object.keys(input).some((key) => !["consent", "subscription"].includes(key)) || input.consent !== true) {
      return response(400, { error: "explicit_consent_required" });
    }
    return response(201, registerPushSubscription(runtime.db, principal, runtime.payloadCryptor, input.subscription, { consent: true }));
  } catch (error) { return errorResponse(error); }
}

export async function revokePushHttp(runtime: Runtime, request: Request) {
  if (!sameOrigin(request, runtime.settings.origin)) return response(403, { error: "same_origin_required" });
  try {
    const session = await getVerifiedAuthSession(runtime.auth, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await readBody(request);
    if (!input) return response(400, { error: "invalid_push_request" });
    if (Object.keys(input).some((key) => key !== "endpoint")) return response(400, { error: "invalid_push_request" });
    return response(200, revokePushSubscription(runtime.db, principal, input));
  } catch (error) { return errorResponse(error); }
}
