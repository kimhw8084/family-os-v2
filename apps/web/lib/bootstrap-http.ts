import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { lstatSync, readFileSync, unlinkSync } from "node:fs";
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from "node:path";
import { bindSessionHousehold } from "@platform/auth/session.mjs";
import { createHousehold } from "@platform/household/index.mjs";
import type { getRuntime } from "./runtime.mjs";

type Runtime = Awaited<ReturnType<typeof getRuntime>>;

function problem(status: number, error: string) {
  return Response.json({ error }, { status, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } });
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

function readBootstrapToken(runtime: Runtime): { path: string; token: string } | null {
  const configuredPath = process.env.FAMILY_OS_BOOTSTRAP_TOKEN_FILE;
  const path = resolve(/*turbopackIgnore: true*/ configuredPath || `${runtime.settings.dataDirectory}/bootstrap.token`);
  const fromCheckout = relative(resolve(/*turbopackIgnore: true*/ process.cwd()), path);
  if (!isAbsolute(path) || (fromCheckout !== ".." && !fromCheckout.startsWith(`..${sep}`) && !isAbsolute(fromCheckout))) {
    throw new Error("Bootstrap token must stay outside the application checkout");
  }
  const pathRoot = parse(path).root;
  let parent = pathRoot;
  for (const component of dirname(path).slice(pathRoot.length).split(sep).filter(Boolean)) {
    parent = join(parent, component);
    try {
      if (lstatSync(parent).isSymbolicLink()) throw new Error("Bootstrap token path must not contain symlinks");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }
  try {
    const info = lstatSync(/*turbopackIgnore: true*/ path);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || (info.mode & 0o077) !== 0) return null;
    const token = readFileSync(/*turbopackIgnore: true*/ path, "utf8").trim();
    if (token.length < 40 || token.length > 256) return null;
    return { path, token };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function cookies(response: Response) {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  const list = headers.getSetCookie?.() ?? (response.headers.get("set-cookie") ? [response.headers.get("set-cookie")!] : []);
  return list.map((cookie) => cookie.split(";", 1)[0]).filter(Boolean).join("; ");
}

function authRequest(request: Request, path: string, input: Record<string, unknown>) {
  const url = new URL(`/api/auth/${path}`, request.url);
  return new Request(url, { method: "POST", headers: request.headers, body: JSON.stringify(input) });
}

function resultResponse(response: Response) {
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store, private");
  headers.set("x-content-type-options", "nosniff");
  headers.delete("content-length");
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
}

function claimBootstrap(runtime: Runtime, timestamp: string) {
  const claim = runtime.db.transaction(() => {
    if (runtime.db.prepare(`SELECT 1 FROM system_settings WHERE setting_key = 'bootstrap_complete'`).get()) return false;
    const existing = runtime.db.prepare(`SELECT updated_at FROM system_settings WHERE setting_key = 'bootstrap_in_progress'`).get() as { updated_at?: string } | undefined;
    if (existing?.updated_at && Date.now() - Date.parse(existing.updated_at) < 10 * 60_000) return false;
    runtime.db.prepare(`INSERT INTO system_settings (setting_key, setting_value, updated_at) VALUES ('bootstrap_in_progress', ?, ?)
      ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = excluded.updated_at`)
      .run(randomUUID(), timestamp);
    return true;
  });
  return claim.immediate();
}

function releaseBootstrap(runtime: Runtime, timestamp: string) {
  runtime.db.prepare(`DELETE FROM system_settings WHERE setting_key = 'bootstrap_in_progress' AND updated_at = ?`).run(timestamp);
}

export async function handleBootstrap(runtime: Runtime, request: Request) {
  if (request.headers.get("origin") !== runtime.settings.origin) return problem(403, "same_origin_required");
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return problem(415, "json_required");
  if (!await bodyWithinLimit(request)) return problem(413, "request_too_large");
  let input: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 16_384) return problem(413, "request_too_large");
    input = JSON.parse(raw) as Record<string, unknown>;
  } catch { return problem(400, "invalid_request"); }
  if (!input || typeof input !== "object" || Array.isArray(input)) return problem(400, "invalid_request");
  if (Object.keys(input).some((key) => !["bootstrapToken", "name", "email", "password", "householdName"].includes(key))) return problem(400, "invalid_request");
  if (typeof input.bootstrapToken !== "string" || typeof input.email !== "string" || typeof input.password !== "string" || typeof input.name !== "string" || typeof input.householdName !== "string") return problem(400, "invalid_request");
  const bootstrap = readBootstrapToken(runtime);
  if (!bootstrap) return problem(503, "bootstrap_unavailable");
  const receivedHash = createHash("sha256").update(input.bootstrapToken).digest();
  const expectedHash = createHash("sha256").update(bootstrap.token).digest();
  if (!timingSafeEqual(receivedHash, expectedHash)) return problem(403, "invalid_bootstrap_token");
  if (runtime.db.prepare(`SELECT 1 FROM system_settings WHERE setting_key = 'bootstrap_complete'`).get()) return problem(409, "already_initialized");
  const timestamp = new Date().toISOString();
  if (!claimBootstrap(runtime, timestamp)) return problem(409, "bootstrap_in_progress");
  try {
    const householdName = input.householdName.trim();
    if (householdName.length < 1 || householdName.length > 120 || input.name.trim().length < 1 || input.name.length > 120 || input.email.length > 254 || input.password.length < 14 || input.password.length > 128) {
      return problem(400, "invalid_credentials");
    }
    const existing = runtime.db.prepare(`SELECT id FROM user WHERE lower(email) = lower(?)`).get(input.email) as { id: string } | undefined;
    const existingMembership = existing && runtime.db.prepare(`SELECT 1 FROM household_memberships WHERE user_id = ? AND status = 'active' LIMIT 1`).get(existing.id);
    if (existingMembership) return problem(409, "already_initialized");
    const signupResponse = existing
      ? await runtime.auth.handler(authRequest(request, "sign-in/email", { email: input.email, password: input.password }))
      : await runtime.auth.handler(authRequest(request, "sign-up/email", { name: input.name.trim(), email: input.email, password: input.password }));
    if (!signupResponse.ok) return problem(400, "account_setup_failed");
    const cookie = cookies(signupResponse);
    const session = cookie ? await runtime.auth.api.getSession({ headers: new Headers({ cookie }) }) : null;
    if (!session?.user?.id || !session.session?.id) return problem(502, "session_creation_failed");
    const created = runtime.db.transaction(() => {
      const household = createHousehold(runtime.db, { ownerUserId: session.user.id, displayName: householdName });
      runtime.db.prepare(`INSERT INTO system_settings (setting_key, setting_value, updated_at) VALUES ('bootstrap_complete', ?, ?)`)
        .run(JSON.stringify({ userId: session.user.id, householdId: household.householdId, completedAt: timestamp }), timestamp);
      runtime.db.prepare(`DELETE FROM system_settings WHERE setting_key = 'bootstrap_in_progress'`).run();
      return household;
    });
    const household = created.immediate();
    bindSessionHousehold(runtime.db, session, household.householdId);
    try { unlinkSync(bootstrap.path); } catch { /* Completion is durably enforced in system_settings. */ }
    return resultResponse(signupResponse);
  } catch {
    releaseBootstrap(runtime, timestamp);
    return problem(500, "bootstrap_failed");
  } finally {
    releaseBootstrap(runtime, timestamp);
  }
}
