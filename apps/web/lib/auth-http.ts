import { acceptInvite, inspectInviteForEmail } from "@platform/household/index.mjs";
import { bindSessionHousehold, getVerifiedAuthSession } from "@platform/auth/session.mjs";
import type { getRuntime } from "./runtime.mjs";

type Runtime = Awaited<ReturnType<typeof getRuntime>>;

function json(status: number, body: Record<string, unknown>, headers = new Headers()) {
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store, private");
  headers.set("x-content-type-options", "nosniff");
  return new Response(JSON.stringify(body), { status, headers });
}

function sameOrigin(request: Request, origin: string) {
  const supplied = request.headers.get("origin");
  return supplied === origin;
}

async function readJson(request: Request, maximumBytes = 16_384): Promise<Record<string, unknown> | null> {
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) return null;
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > maximumBytes) return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}

async function bodyWithinLimit(request: Request, maximumBytes = 16_384) {
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) return false;
  const reader = request.clone().body?.getReader();
  if (!reader) return true;
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return true;
    total += value.byteLength;
    if (total > maximumBytes) {
      await reader.cancel();
      return false;
    }
  }
}

function copyResponseHeaders(response: Response) {
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store, private");
  headers.set("x-content-type-options", "nosniff");
  headers.delete("content-length");
  return headers;
}

function stripCredentialFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripCredentialFields);
  if (!value || typeof value !== "object") return value;
  const safe: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (/^(?:token|session|sessiontoken|accesstoken|refreshtoken|idtoken|password|secret)$/i.test(key)) continue;
    safe[key] = stripCredentialFields(child);
  }
  return safe;
}

async function safeResponse(response: Response, mode: "auth" | "session" = "auth") {
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    return new Response(response.body, { status: response.status, headers: copyResponseHeaders(response) });
  }
  let body: unknown;
  try { body = await response.json(); } catch { return json(502, { error: "invalid_auth_response" }); }
  if (!response.ok) return json(response.status, { error: "authentication_failed" }, copyResponseHeaders(response));
  if (mode === "session") {
    const raw = body as { user?: { id?: string } } | null;
    return json(200, { authenticated: Boolean(raw?.user?.id) }, copyResponseHeaders(response));
  }
  return json(response.status, { ok: true, result: stripCredentialFields(body) }, copyResponseHeaders(response));
}

function setCookies(response: Response): string {
  const header = response.headers as Headers & { getSetCookie?: () => string[] };
  const values = header.getSetCookie?.() ?? (response.headers.get("set-cookie") ? [response.headers.get("set-cookie")!] : []);
  return values.map((value) => value.split(";", 1)[0]).filter(Boolean).join("; ");
}

function authRequest(request: Request, body: unknown) {
  return new Request(request.url, {
    method: "POST",
    headers: request.headers,
    body: JSON.stringify(body),
  });
}

async function privateSession(runtime: Runtime, cookie: string) {
  if (!cookie) return null;
  return runtime.auth.api.getSession({ headers: new Headers({ cookie }) });
}

async function inviteSignup(runtime: Runtime, request: Request) {
  const input = await readJson(request);
  if (!input) return json(400, { error: "invalid_request" });
  if (Object.keys(input).some((key) => !["inviteToken", "name", "email", "password"].includes(key))) return json(400, { error: "invalid_request" });
  const { inviteToken, ...credentials } = input;
  if (typeof inviteToken !== "string" || typeof credentials.email !== "string") return json(400, { error: "invalid_invitation" });
  const invite = inspectInviteForEmail(runtime.db, { token: inviteToken, email: credentials.email });
  if (!invite) return json(400, { error: "invalid_invitation" });
  const response = await runtime.auth.handler(authRequest(request, credentials));
  if (!response.ok) return safeResponse(response);
  const session = await privateSession(runtime, setCookies(response));
  if (!session?.user?.id || !session.session?.id) return json(502, { error: "session_creation_failed" });
  try {
    const accepted = acceptInvite(runtime.db, { token: inviteToken, userId: session.user.id });
    bindSessionHousehold(runtime.db, session, accepted.householdId);
  } catch {
    return json(409, { error: "invitation_unavailable" });
  }
  return safeResponse(response);
}

export async function handleAuthRequest(runtime: Runtime, request: Request) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (request.method !== "GET" && request.method !== "HEAD" && !sameOrigin(request, runtime.settings.origin)) {
    return json(403, { error: "same_origin_required" });
  }
  if (request.method !== "GET" && request.method !== "HEAD" && !await bodyWithinLimit(request)) return json(413, { error: "request_too_large" });
  if (request.method === "POST" && path.endsWith("/sign-up/email")) return inviteSignup(runtime, request);
  const response = await runtime.auth.handler(request);
  return safeResponse(response, path.endsWith("/get-session") ? "session" : "auth");
}

export async function getRouteSession(runtime: Runtime, request: Request) {
  return getVerifiedAuthSession(runtime.auth, request);
}
