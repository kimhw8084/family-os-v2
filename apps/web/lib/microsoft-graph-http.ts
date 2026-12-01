import { MICROSOFT_GRAPH_DISCLOSURE_VERSION, MICROSOFT_GRAPH_MAIL_SCOPE, MicrosoftGraphOAuthError, MicrosoftGraphSourceError } from "@platform/connectors/microsoft-graph-oauth.mjs";
import { NotFoundError, UnauthorizedError } from "@platform/authz/index.mjs";
import { resolveSessionPrincipal } from "@platform/auth/session.mjs";
import { getRouteSession } from "./auth-http";
import type { getRuntime } from "./runtime.mjs";

type Runtime = Awaited<ReturnType<typeof getRuntime>>;
const STATE_COOKIE = "family-os-outlook-oauth-state";

function response(status: number, body: Record<string, unknown>, headers = new Headers()) {
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store, private");
  headers.set("x-content-type-options", "nosniff");
  headers.set("referrer-policy", "no-referrer");
  return new Response(JSON.stringify(body), { status, headers });
}

function clearStateCookie(origin: string) {
  const secure = new URL(origin).protocol === "https:" ? "; Secure" : "";
  return `${STATE_COOKIE}=; Path=/api/connectors/microsoft-graph/callback; HttpOnly; SameSite=Lax; Max-Age=0; Priority=High${secure}`;
}

function failure(error: unknown) {
  const shape = error && typeof error === "object" ? error as { name?: unknown; code?: unknown; status?: unknown } : null;
  if (error instanceof UnauthorizedError || shape?.name === "UnauthorizedError" || shape?.status === 401 && shape.code === "unauthorized") return response(401, { error: "authentication_required" });
  if (error instanceof NotFoundError || shape?.name === "NotFoundError" || shape?.status === 404 && shape.code === "not_found") return response(404, { error: "not_found" });
  if (error instanceof MicrosoftGraphOAuthError || error instanceof MicrosoftGraphSourceError || shape?.name === "MicrosoftGraphOAuthError" || shape?.name === "MicrosoftGraphSourceError") {
    const status = typeof shape?.status === "number" && Number.isInteger(shape.status) ? shape.status : 400;
    const code = typeof shape?.code === "string" && /^[a-z0-9_]{1,64}$/i.test(shape.code) ? shape.code : "outlook_connector_unavailable";
    return response(status, { error: code });
  }
  if (error instanceof TypeError || error instanceof RangeError) return response(400, { error: "invalid_request" });
  return response(503, { error: "outlook_connector_unavailable" });
}

async function requestJson(request: Request): Promise<Record<string, unknown> | null> {
  const length = Number(request.headers.get("content-length"));
  if (Number.isFinite(length) && length > 8192) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > 8192) { await reader.cancel(); for (const chunk of chunks) chunk.fill(0); return null; }
    chunks.push(value);
  }
  const bytes = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)), total);
  try {
    const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch { return null; }
  finally { bytes.fill(0); for (const chunk of chunks) chunk.fill(0); }
}

function sameOrigin(runtime: Runtime, request: Request) { return request.headers.get("origin") === runtime.settings.origin; }
function cookieValue(request: Request): string | null {
  const matches = (request.headers.get("cookie") ?? "").split(";").map((item) => item.trim()).filter((item) => item.startsWith(`${STATE_COOKIE}=`));
  return matches.length === 1 ? matches[0].slice(STATE_COOKIE.length + 1) : null;
}

export async function getMicrosoftGraphConnectorStatus(runtime: Runtime, request: Request) {
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const connectorIds = new URL(request.url).searchParams.getAll("connectorId");
    if (connectorIds.length > 1) return response(400, { error: "invalid_query" });
    return response(200, connectorIds.length === 1
      ? runtime.microsoftGraphOAuthService.getStatus(principal, connectorIds[0])
      : {
          configured: runtime.microsoftGraphOAuthService.isConfigured(),
          disclosureVersion: MICROSOFT_GRAPH_DISCLOSURE_VERSION,
          requestedScope: MICROSOFT_GRAPH_MAIL_SCOPE,
          connectors: runtime.microsoftGraphOAuthService.listStatuses(principal),
          coverage: "unknown",
        });
  } catch (error) { return failure(error); }
}

export async function startMicrosoftGraphConnector(runtime: Runtime, request: Request) {
  if (!sameOrigin(runtime, request)) return response(403, { error: "same_origin_required" });
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await requestJson(request);
    if (!input || Object.keys(input).some((key) => !["confirmed", "disclosureVersion", "senderRules", "automaticPurchaseReviews", "automaticEventObservations"].includes(key)) ||
        input.confirmed !== true || typeof input.disclosureVersion !== "string" || !Array.isArray(input.senderRules) ||
        input.senderRules.some((rule) => typeof rule !== "string") ||
        (input.automaticPurchaseReviews !== undefined && typeof input.automaticPurchaseReviews !== "boolean") ||
        (input.automaticEventObservations !== undefined && typeof input.automaticEventObservations !== "boolean")) return response(400, { error: "invalid_request" });
    const started = runtime.microsoftGraphOAuthService.startConnect(principal, {
      confirmed: true,
      disclosureVersion: input.disclosureVersion,
      senderRules: input.senderRules as string[],
      automaticPurchaseReviews: input.automaticPurchaseReviews === true,
      automaticEventObservations: input.automaticEventObservations === true,
    });
    const secure = new URL(runtime.settings.origin).protocol === "https:" ? "; Secure" : "";
    const headers = new Headers();
    headers.append("set-cookie", `${STATE_COOKIE}=${started.csrfCookieValue}; Path=/api/connectors/microsoft-graph/callback; HttpOnly; SameSite=Lax; Max-Age=${started.csrfCookieMaxAgeSeconds}; Priority=High${secure}`);
    return response(200, {
      authorizationUrl: started.authorizationUrl,
      connectorId: started.connectorId,
      sourceAccountId: started.sourceAccountId,
      requestedScopes: started.requestedScopes,
      expiresAt: started.expiresAt,
      coverage: "unknown",
    }, headers);
  } catch (error) { return failure(error); }
}

export async function setMicrosoftGraphAmazonAccountMapping(runtime: Runtime, request: Request) {
  if (!sameOrigin(runtime, request)) return response(403, { error: "same_origin_required" });
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await requestJson(request);
    if (!input || Object.keys(input).some((key) => !["connectorId", "confirmed", "accountLabel"].includes(key)) ||
        input.confirmed !== true || typeof input.connectorId !== "string" || !/^[0-9a-f-]{36}$/i.test(input.connectorId) ||
        typeof input.accountLabel !== "string" || input.accountLabel.length > 80) return response(400, { error: "invalid_request" });
    const result = runtime.microsoftGraphOAuthService.setAmazonAccountMapping(principal, input.connectorId, {
      confirmed: true, accountLabel: input.accountLabel,
    });
    return response(result.unchanged ? 200 : 201, { ...result, coverage: "unknown" });
  } catch (error) { return failure(error); }
}

export async function revokeMicrosoftGraphAmazonAccountMapping(runtime: Runtime, request: Request) {
  if (!sameOrigin(runtime, request)) return response(403, { error: "same_origin_required" });
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await requestJson(request);
    if (!input || Object.keys(input).some((key) => !["connectorId", "confirmed"].includes(key)) ||
        input.confirmed !== true || typeof input.connectorId !== "string" || !/^[0-9a-f-]{36}$/i.test(input.connectorId)) {
      return response(400, { error: "invalid_request" });
    }
    return response(200, { ...runtime.microsoftGraphOAuthService.revokeAmazonAccountMapping(principal, input.connectorId, { confirmed: true }), coverage: "unknown" });
  } catch (error) { return failure(error); }
}

export async function revokeMicrosoftGraphConnector(runtime: Runtime, request: Request) {
  if (!sameOrigin(runtime, request)) return response(403, { error: "same_origin_required" });
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await requestJson(request);
    if (!input || Object.keys(input).some((key) => !["connectorId", "confirmed"].includes(key)) ||
        input.confirmed !== true || typeof input.connectorId !== "string") return response(400, { error: "invalid_request" });
    return response(200, await runtime.microsoftGraphOAuthService.revoke(principal, input.connectorId, { confirmed: true }));
  } catch (error) { return failure(error); }
}

/** Microsoft redirects through this top-level GET; the short-lived HttpOnly cookie binds it to the initiating browser. */
export async function completeMicrosoftGraphCallback(runtime: Runtime, request: Request) {
  const headers = new Headers({ "cache-control": "no-store, private", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff" });
  headers.append("set-cookie", clearStateCookie(runtime.settings.origin));
  const callbackUrl = new URL(request.url);
  const allowed = new Set(["state", "code", "error", "error_description", "error_uri", "session_state", "iss"]);
  if ([...callbackUrl.searchParams.keys()].some((key) => !allowed.has(key)) ||
      [...allowed].some((key) => callbackUrl.searchParams.getAll(key).length > 1) ||
      (callbackUrl.searchParams.has("code") && callbackUrl.searchParams.has("error"))) {
    headers.set("location", new URL("/integrations?outlook=unavailable", runtime.settings.origin).toString());
    return new Response(null, { status: 303, headers });
  }
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const result = await runtime.microsoftGraphOAuthService.handleCallback(principal, {
      state: callbackUrl.searchParams.get("state") ?? undefined,
      stateCookieValue: cookieValue(request) ?? undefined,
      code: callbackUrl.searchParams.get("code") ?? undefined,
      error: callbackUrl.searchParams.get("error") ?? undefined,
    });
    headers.set("location", new URL(result.status === "connected" ? "/integrations?outlook=connected" : "/integrations?outlook=not-connected", runtime.settings.origin).toString());
  } catch (error) {
    const shape = error && typeof error === "object" ? error as { code?: unknown } : null;
    const outcome = shape?.code === "outlook_mailbox_already_connected" ? "duplicate-mailbox" : "unavailable";
    headers.set("location", new URL(`/integrations?outlook=${outcome}`, runtime.settings.origin).toString());
  }
  return new Response(null, { status: 303, headers });
}
