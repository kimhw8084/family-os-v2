import { GMAIL_DISCLOSURE_VERSION, GMAIL_READONLY_SCOPE, GmailOAuthError } from "@platform/connectors/gmail-oauth.mjs";
import { ImportError, normalizeAmazonGmailCandidate } from "@platform/importers/index.mjs";
import { NotFoundError, UnauthorizedError } from "@platform/authz/index.mjs";
import { resolveSessionPrincipal } from "@platform/auth/session.mjs";
import { getRouteSession } from "./auth-http";
import type { getRuntime } from "./runtime.mjs";

type Runtime = Awaited<ReturnType<typeof getRuntime>>;

function response(status: number, body: Record<string, unknown>, headers = new Headers()) {
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store, private");
  headers.set("x-content-type-options", "nosniff");
  headers.set("referrer-policy", "no-referrer");
  return new Response(JSON.stringify(body), { status, headers });
}

function sameOrigin(runtime: Runtime, request: Request) {
  return request.headers.get("origin") === runtime.settings.origin;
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
    if (total > 8192) {
      await reader.cancel();
      for (const chunk of chunks) chunk.fill(0);
      return null;
    }
    chunks.push(value);
  }
  const bytes = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)), total);
  try {
    const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch { return null; }
  finally { bytes.fill(0); for (const chunk of chunks) chunk.fill(0); }
}

function failure(error: unknown) {
  const shape = error && typeof error === "object" ? error as { name?: unknown; code?: unknown; status?: unknown } : null;
  if (error instanceof UnauthorizedError || shape?.name === "UnauthorizedError" || (shape?.status === 401 && shape.code === "unauthorized")) return response(401, { error: "authentication_required" });
  if (error instanceof NotFoundError || shape?.name === "NotFoundError" || (shape?.status === 404 && shape.code === "not_found")) return response(404, { error: "not_found" });
  if (error instanceof GmailOAuthError || shape?.name === "GmailOAuthError") {
    const status = typeof shape?.status === "number" && Number.isInteger(shape.status) ? shape.status : 400;
    const code = typeof shape?.code === "string" && /^[a-z0-9_]{1,64}$/i.test(shape.code) ? shape.code : "gmail_connector_unavailable";
    return response(status, { error: code });
  }
  if (error instanceof ImportError || shape?.name === "ImportError") {
    const status = typeof shape?.status === "number" && Number.isInteger(shape.status) ? shape.status : 422;
    const code = typeof shape?.code === "string" && /^[a-z0-9_]{1,64}$/i.test(shape.code) ? shape.code : "gmail_candidate_unsupported";
    return response(status, { error: code });
  }
  if (error instanceof TypeError || error instanceof RangeError) return response(400, { error: "invalid_request" });
  return response(503, { error: "gmail_connector_unavailable" });
}

export async function getGmailConnectorStatus(runtime: Runtime, request: Request) {
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const url = new URL(request.url);
    const connectorIds = url.searchParams.getAll("connectorId");
    if (connectorIds.length === 0) return response(200, {
      configured: runtime.gmailOAuthService.isConfigured(),
      disclosureVersion: GMAIL_DISCLOSURE_VERSION,
      requestedScope: GMAIL_READONLY_SCOPE,
      connectors: runtime.gmailOAuthService.listStatuses(principal),
      coverage: "unknown",
    });
    if (connectorIds.length !== 1 || !connectorIds[0]) return response(400, { error: "connector_id_required" });
    const connectorId = connectorIds[0];
    return response(200, runtime.gmailOAuthService.getStatus(principal, connectorId));
  } catch (error) { return failure(error); }
}

export async function listGmailImportResults(runtime: Runtime, request: Request) {
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const url = new URL(request.url);
    const rawLimit = url.searchParams.get("limit");
    const limit = rawLimit === null ? 25 : Number(rawLimit);
    const cursors = url.searchParams.getAll("cursor");
    if (url.searchParams.getAll("limit").length > 1 || cursors.length > 1 || (cursors[0]?.length ?? 0) > 512 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
      return response(400, { error: "invalid_query" });
    }
    const page = runtime.gmailOAuthService.listImportResults(principal, { limit, cursor: cursors[0] ?? null });
    return response(200, { ...page, coverage: "unknown" });
  } catch (error) { return failure(error); }
}

export async function getGmailImportPreview(runtime: Runtime, request: Request, importBatchId: string) {
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const preview = runtime.gmailOAuthService.readImportPreview(principal, importBatchId);
    const review = runtime.db.prepare(`SELECT review_ref AS reviewRef FROM purchase_import_reviews
      WHERE import_batch_id = ? AND household_id = ? AND owner_id = ?`).get(importBatchId, principal.householdId, principal.userId) as { reviewRef: string } | undefined;
    return response(200, { ...preview, purchaseReviewRef: review?.reviewRef ?? null });
  } catch (error) { return failure(error); }
}

export async function createGmailPurchaseReview(runtime: Runtime, request: Request, importBatchId: string) {
  if (!sameOrigin(runtime, request)) return response(403, { error: "same_origin_required" });
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await requestJson(request);
    if (!input || Object.keys(input).some((key) => key !== "confirmed") || input.confirmed !== true) {
      return response(400, { error: "owner_confirmation_required" });
    }
    const artifact = await runtime.gmailOAuthService.captureImportArtifact(principal, importBatchId, { confirmed: true });
    if (artifact.status === "blocked_sensitive_content") {
      return response(409, { error: "source_content_not_safe_to_retain" });
    }
    if (artifact.status !== "clean" || !artifact.artifactId) {
      return response(409, { error: "local_source_scan_blocked", scanStatus: artifact.status, detailCode: artifact.detailCode });
    }
    const preview = runtime.gmailOAuthService.readImportPreview(principal, importBatchId);
    const source = runtime.gmailOAuthService.assertImportAuthorizedForPurchase(principal, importBatchId);
    const normalized = normalizeAmazonGmailCandidate(preview.preview, {
      sourceId: source.sourceAccountId,
      evidenceId: artifact.artifactId,
      contentSha256: source.contentSha256,
      capturedAt: artifact.capturedAt,
    });
    const review = await runtime.purchaseRepository.createImportReview(principal, {
      importBatchId,
      sourceArtifactId: artifact.artifactId,
      normalizedObservations: normalized.normalizedObservations,
      orders: normalized.orders,
      now: artifact.capturedAt,
    }, {
      assertSourceAuthorization: () => runtime.gmailOAuthService.assertImportAuthorizedForPurchase(principal, importBatchId),
    });
    return response(review.duplicate ? 200 : 201, {
      review,
      counts: normalized.counts,
      sourceCoverage: "unknown",
      orderState: "pending_review",
      externalActionsSubmitted: false,
    });
  } catch (error) { return failure(error); }
}

export async function startGmailConnector(runtime: Runtime, request: Request) {
  if (!sameOrigin(runtime, request)) return response(403, { error: "same_origin_required" });
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await requestJson(request);
    if (!input || Object.keys(input).some((key) => !["confirmed", "disclosureVersion", "query", "automaticPurchaseReviews", "automaticEventObservations", "automaticReturnQrImages", "automaticReturnQrJpegs"].includes(key)) ||
        input.confirmed !== true || typeof input.disclosureVersion !== "string" || typeof input.query !== "string" ||
        (input.automaticPurchaseReviews !== undefined && typeof input.automaticPurchaseReviews !== "boolean") ||
        (input.automaticEventObservations !== undefined && typeof input.automaticEventObservations !== "boolean") ||
        (input.automaticReturnQrImages !== undefined && typeof input.automaticReturnQrImages !== "boolean") ||
        (input.automaticReturnQrJpegs !== undefined && typeof input.automaticReturnQrJpegs !== "boolean")) return response(400, { error: "invalid_request" });
    const started = runtime.gmailOAuthService.startConnect(principal, {
      confirmed: true,
      disclosureVersion: input.disclosureVersion,
      query: input.query,
      automaticPurchaseReviews: input.automaticPurchaseReviews === true,
      automaticEventObservations: input.automaticEventObservations === true,
      automaticReturnQrImages: input.automaticReturnQrImages === true,
      automaticReturnQrJpegs: input.automaticReturnQrJpegs === true,
    });
    const headers = new Headers();
    const secure = new URL(runtime.settings.origin).protocol === "https:" ? "; Secure" : "";
    headers.append('set-cookie', `family-os-gmail-oauth-state=${started.csrfCookieValue}; Path=/api/connectors/google-gmail/callback; HttpOnly; SameSite=Lax; Max-Age=${started.csrfCookieMaxAgeSeconds}; Priority=High${secure}`);
    return response(200, {
      authorizationUrl: started.authorizationUrl,
      connectorId: started.connectorId,
      sourceAccountId: started.sourceAccountId,
      requestedScopes: started.requestedScopes,
      expiresAt: started.expiresAt,
      coverage: started.coverage,
    }, headers);
  } catch (error) { return failure(error); }
}

export async function revokeGmailConnector(runtime: Runtime, request: Request) {
  if (!sameOrigin(runtime, request)) return response(403, { error: "same_origin_required" });
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await requestJson(request);
    if (!input || Object.keys(input).some((key) => !["connectorId", "confirmed"].includes(key)) ||
        input.confirmed !== true || typeof input.connectorId !== "string") return response(400, { error: "invalid_request" });
    const result = await runtime.gmailOAuthService.revoke(principal, input.connectorId, { confirmed: true });
    return response(200, result);
  } catch (error) { return failure(error); }
}

export async function setGmailAmazonAccountMapping(runtime: Runtime, request: Request) {
  if (!sameOrigin(runtime, request)) return response(403, { error: "same_origin_required" });
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await requestJson(request);
    if (!input || Object.keys(input).some((key) => !["connectorId", "confirmed", "accountLabel"].includes(key)) ||
        input.confirmed !== true || typeof input.connectorId !== "string" || !/^[0-9a-f-]{36}$/i.test(input.connectorId) ||
        typeof input.accountLabel !== "string" || input.accountLabel.length > 80) {
      return response(400, { error: "invalid_request" });
    }
    const mapping = runtime.gmailOAuthService.setAmazonAccountMapping(principal, input.connectorId, {
      confirmed: true,
      accountLabel: input.accountLabel,
    });
    return response(mapping.unchanged ? 200 : 201, { ...mapping, coverage: "unknown" });
  } catch (error) { return failure(error); }
}

export async function revokeGmailAmazonAccountMapping(runtime: Runtime, request: Request) {
  if (!sameOrigin(runtime, request)) return response(403, { error: "same_origin_required" });
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await requestJson(request);
    if (!input || Object.keys(input).some((key) => !["connectorId", "confirmed"].includes(key)) ||
        input.confirmed !== true || typeof input.connectorId !== "string" || !/^[0-9a-f-]{36}$/i.test(input.connectorId)) {
      return response(400, { error: "invalid_request" });
    }
    const result = runtime.gmailOAuthService.revokeAmazonAccountMapping(principal, input.connectorId, { confirmed: true });
    return response(200, { ...result, coverage: "unknown" });
  } catch (error) { return failure(error); }
}

function cookieValue(request: Request, name: string): string | null {
  const cookieHeader = request.headers.get("cookie") ?? "";
  const matches = cookieHeader.split(";").map((item) => item.trim()).filter((item) => item.startsWith(`${name}=`));
  if (matches.length !== 1) return null;
  return matches[0].slice(name.length + 1);
}

function clearStateCookie(origin: string) {
  const secure = new URL(origin).protocol === "https:" ? "; Secure" : "";
  return `family-os-gmail-oauth-state=; Path=/api/connectors/google-gmail/callback; HttpOnly; SameSite=Lax; Max-Age=0; Priority=High${secure}`;
}

/** Google redirects here with a top-level GET; the owner-bound HttpOnly state cookie is the CSRF proof. */
export async function completeGmailCallback(runtime: Runtime, request: Request) {
  const headers = new Headers({
    "cache-control": "no-store, private",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  });
  headers.append("set-cookie", clearStateCookie(runtime.settings.origin));
  const callbackUrl = new URL(request.url);
  const allowed = new Set(["state", "code", "error", "scope", "authuser", "prompt"]);
  if ([...callbackUrl.searchParams.keys()].some((key) => !allowed.has(key)) ||
      [...allowed].some((key) => callbackUrl.searchParams.getAll(key).length > 1) ||
      (callbackUrl.searchParams.has("code") && callbackUrl.searchParams.has("error"))) {
    headers.set("location", new URL("/integrations?gmail=unavailable", runtime.settings.origin).toString());
    return new Response(null, { status: 303, headers });
  }
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const result = await runtime.gmailOAuthService.handleCallback(principal, {
      state: callbackUrl.searchParams.get("state") ?? undefined,
      stateCookieValue: cookieValue(request, "family-os-gmail-oauth-state") ?? undefined,
      code: callbackUrl.searchParams.get("code") ?? undefined,
      error: callbackUrl.searchParams.get("error") ?? undefined,
    });
    headers.set("location", new URL(result.status === "connected" ? "/integrations?gmail=connected" : "/integrations?gmail=not-connected", runtime.settings.origin).toString());
  } catch (error) {
    const code = error instanceof GmailOAuthError ? error.code : "";
    const outcome = code === "gmail_mailbox_already_connected" ? "duplicate-mailbox" :
      code === "gmail_existing_mailbox_identity_unknown" ? "source-check-pending" : "unavailable";
    headers.set("location", new URL(`/integrations?gmail=${outcome}`, runtime.settings.origin).toString());
  }
  return new Response(null, { status: 303, headers });
}
