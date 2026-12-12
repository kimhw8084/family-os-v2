import { PLAID_DISCLOSURE_TEXT, PLAID_DISCLOSURE_VERSION, PlaidTransactionsError } from "@platform/connectors/plaid-transactions.mjs";
import { resolveSessionPrincipal } from "@platform/auth/session.mjs";
import { UnauthorizedError, NotFoundError } from "@platform/authz/index.mjs";
import { getRouteSession } from "./auth-http";
import { listIssuerObservationHistory } from "./issuer-observation-history.mjs";
import { discoverIssuerCardAccounts } from "@wallet/issuer-card-discovery.mjs";
import { getCardCatalogMetadata } from "@wallet/card-catalog.mjs";
import type { getRuntime } from "./runtime.mjs";

type Runtime = Awaited<ReturnType<typeof getRuntime>>;

function response(status: number, body: Record<string, unknown>) {
  return Response.json(body, { status, headers: {
    "cache-control": "no-store, private",
    "content-type": "application/json; charset=utf-8",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  } });
}

function sameOrigin(runtime: Runtime, request: Request) {
  return request.headers.get("origin") === runtime.settings.origin;
}

async function requestJson(request: Request): Promise<Record<string, unknown> | null> {
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > 8192) return null;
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
      value.fill(0);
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
  if (error instanceof UnauthorizedError || shape?.name === "UnauthorizedError" || shape?.status === 401) return response(401, { error: "authentication_required" });
  if (error instanceof NotFoundError || shape?.name === "NotFoundError" || shape?.status === 404) return response(404, { error: "not_found" });
  if (error instanceof PlaidTransactionsError || shape?.name === "PlaidTransactionsError") {
    const status = typeof shape?.status === "number" && Number.isInteger(shape.status) ? shape.status : 503;
    const code = typeof shape?.code === "string" && /^[a-z0-9_]{1,64}$/i.test(shape.code) ? shape.code : "plaid_connector_unavailable";
    return response(status, { error: code });
  }
  if (error instanceof TypeError || error instanceof RangeError) return response(400, { error: "invalid_request" });
  return response(503, { error: "plaid_connector_unavailable" });
}

export async function getPlaidStatus(runtime: Runtime, request: Request) {
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    return response(200, { ...runtime.plaidTransactionsService.listStatuses(principal), disclosureText: PLAID_DISCLOSURE_TEXT,
      disclosureVersion: PLAID_DISCLOSURE_VERSION });
  } catch (error) { return failure(error); }
}

export async function startPlaidLink(runtime: Runtime, request: Request) {
  if (!sameOrigin(runtime, request)) return response(403, { error: "same_origin_required" });
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await requestJson(request);
    const allowed = new Set(["confirmed", "disclosureVersion", "trialStatusOwnerVerified", "noUpgradeOwnerConfirmed"]);
    if (!input || Object.keys(input).some((key) => !allowed.has(key)) || input.confirmed !== true ||
        typeof input.disclosureVersion !== "string" || typeof input.trialStatusOwnerVerified !== "boolean" ||
        typeof input.noUpgradeOwnerConfirmed !== "boolean") return response(400, { error: "invalid_request" });
    const started = await runtime.plaidTransactionsService.startLink(principal, {
      confirmed: true,
      disclosureVersion: input.disclosureVersion,
      trialStatusOwnerVerified: input.trialStatusOwnerVerified,
      noUpgradeOwnerConfirmed: input.noUpgradeOwnerConfirmed,
    });
    return response(201, { ...started, externalActionsSubmitted: false, sourceCoverage: "unknown" });
  } catch (error) { return failure(error); }
}

export async function completePlaidLink(runtime: Runtime, request: Request, sessionRef: string) {
  if (!sameOrigin(runtime, request)) return response(403, { error: "same_origin_required" });
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const result = await runtime.plaidTransactionsService.resumeLinkSession(principal, sessionRef);
    return response(200, { ...result, sourceCoverage: "unknown", externalActionsSubmitted: false });
  } catch (error) { return failure(error); }
}

export async function listPlaidTransactions(runtime: Runtime, request: Request) {
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const url = new URL(request.url);
    const summaries = url.searchParams.getAll("summary");
    const limits = url.searchParams.getAll("limit");
    const offsets = url.searchParams.getAll("offset");
    const cursors = url.searchParams.getAll("cursor");
    const observationRefs = url.searchParams.getAll("observationRef");
    if (summaries.length > 0) {
      const limit = limits.length ? Number(limits[0]) : 20;
      const offset = offsets.length ? Number(offsets[0]) : 0;
      if (summaries.length !== 1 || summaries[0] !== "card_accounts" || limits.length > 1 || offsets.length > 1 || cursors.length > 0 || observationRefs.length > 0 ||
          !Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0 || offset > 25_000) return response(400, { error: "invalid_query" });
      const history = listIssuerObservationHistory(runtime.plaidTransactionsService, principal);
      const discovery = discoverIssuerCardAccounts(history.observations, { limit, offset });
      const authorizedCount = history.observations.reduce((count, item) => count + Number(item?.sourceAuthorized === true), 0);
      return response(200, {
        ...discovery,
        scannedObservationCount: history.scannedCount,
        historyTruncated: history.truncated,
        authorizedObservationCount: authorizedCount,
        sourceCoverage: "unknown",
        catalogVersion: getCardCatalogMetadata().version,
      });
    }
    const limit = limits.length ? Number(limits[0]) : 50;
    if (limits.length > 1 || cursors.length > 1 || observationRefs.length > 1 || !Number.isInteger(limit) || limit < 1 || limit > 100 || (cursors[0]?.length ?? 0) > 2048) {
      return response(400, { error: "invalid_query" });
    }
    const page = runtime.plaidTransactionsService.listTransactions(principal, { limit, cursor: cursors[0] ?? null, observationRef: observationRefs[0] ?? null });
    return response(200, page);
  } catch (error) { return failure(error); }
}

export async function revokePlaidConnector(runtime: Runtime, request: Request, connectorId: string) {
  if (!sameOrigin(runtime, request)) return response(403, { error: "same_origin_required" });
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await requestJson(request);
    if (!input || Object.keys(input).some((key) => key !== "confirmed") || input.confirmed !== true) {
      return response(400, { error: "disconnect_confirmation_required" });
    }
    return response(200, runtime.plaidTransactionsService.revokeConnector(principal, connectorId, { confirmed: true }));
  } catch (error) { return failure(error); }
}
