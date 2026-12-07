import { resolveSessionPrincipal } from "@platform/auth/session.mjs";
import { UnauthorizedError } from "@platform/authz/index.mjs";
import { getRuntime } from "@/lib/runtime.mjs";
import { getRouteSession } from "@/lib/auth-http";
import { getCardCatalogMetadata, matchCardCatalogAccountName, searchCardCatalogProducts } from "@wallet/card-catalog.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function response(status: number, body: Record<string, unknown>) {
  return Response.json(body, { status, headers: {
    "cache-control": "no-store, private",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  } });
}

export async function GET(request: Request) {
  try {
    const runtime = await getRuntime();
    const session = await getRouteSession(runtime, request);
    resolveSessionPrincipal(runtime.db, session);
    const url = new URL(request.url);
    const query = url.searchParams.get("q");
    const accountName = url.searchParams.get("accountName");
    const limitText = url.searchParams.get("limit");
    const limit = limitText === null ? 12 : /^\d{1,2}$/.test(limitText) ? Number(limitText) : NaN;
    if ((query !== null && (query.length > 100 || query.trim().length < 2)) ||
        (accountName !== null && (accountName.length > 160 || accountName.trim().length < 2)) ||
        (query !== null && accountName !== null) || !Number.isInteger(limit) || limit < 1 || limit > 30) {
      return response(400, { error: "invalid_catalog_query" });
    }
    const metadata = getCardCatalogMetadata();
    if (accountName !== null) return response(200, { metadata, discovery: matchCardCatalogAccountName(accountName) });
    return response(200, { metadata, products: query === null ? [] : searchCardCatalogProducts(query, { limit }) });
  } catch (error) {
    if (error instanceof UnauthorizedError || (error && typeof error === "object" && "status" in error && error.status === 401)) {
      return response(401, { error: "authentication_required" });
    }
    return response(503, { error: "card_catalog_unavailable" });
  }
}
