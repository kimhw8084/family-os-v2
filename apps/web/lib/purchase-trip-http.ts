import { getVerifiedAuthSession, resolveSessionPrincipal } from "../../../packages/platform/auth/session.mjs";
import { ConflictError, NotFoundError, UnauthorizedError } from "../../../packages/platform/authz/index.mjs";
import type { getRuntime } from "./runtime.mjs";

type Runtime = Awaited<ReturnType<typeof getRuntime>>;

async function routeSession(runtime: Runtime, request: Request) {
  return getVerifiedAuthSession(runtime.auth, request);
}

function response(status: number, body: Record<string, unknown>) {
  return Response.json(body, {
    status,
    headers: {
      "cache-control": "no-store, private",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "cross-origin-resource-policy": "same-origin",
    },
  });
}

function mapError(error: unknown) {
  if (error instanceof UnauthorizedError) return response(401, { error: "authentication_required" });
  if (error instanceof NotFoundError) return response(404, { error: "not_found" });
  if (error instanceof ConflictError) return response(409, { error: "version_conflict", currentVersion: error.currentVersion });
  return response(422, { error: "purchase_trip_request_rejected" });
}

async function readJson(request: Request) {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > 16_384) return null;
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > 16_384) return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}

function sameOrigin(runtime: Runtime, request: Request) {
  return request.headers.get("origin") === runtime.settings.origin && request.headers.get("content-type")?.toLowerCase().startsWith("application/json");
}

export async function getPurchaseTripWorkspace(runtime: Runtime, request: Request) {
  try {
    const session = await routeSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    return response(200, await runtime.purchaseRepository.returnTripWorkspace(principal));
  } catch (error) { return mapError(error); }
}

export async function savePurchaseTripPlan(runtime: Runtime, request: Request) {
  if (request.headers.get("origin") !== runtime.settings.origin) return response(403, { error: "same_origin_required" });
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return response(415, { error: "json_required" });
  try {
    const session = await routeSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await readJson(request);
    const allowed = ["tripRef", "expectedVersion", "clientActionId", "packageRefs", "plannedDate", "currency", "assigneeUserId", "shareConfirmed"];
    if (!input || Object.keys(input).some((key) => !allowed.includes(key)) ||
        typeof input.clientActionId !== "string" || !Array.isArray(input.packageRefs) ||
        typeof input.plannedDate !== "string" || typeof input.currency !== "string" ||
        (input.tripRef !== undefined && typeof input.tripRef !== "string") ||
        (input.expectedVersion !== undefined && !Number.isInteger(input.expectedVersion)) ||
        (input.assigneeUserId !== undefined && input.assigneeUserId !== null && typeof input.assigneeUserId !== "string") ||
        (input.shareConfirmed !== undefined && typeof input.shareConfirmed !== "boolean")) return response(400, { error: "invalid_request" });
    const result = await runtime.purchaseRepository.saveReturnTripPlan(principal, input);
    return response(200, { result, externalActionSubmitted: false });
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) return response(400, { error: "invalid_request" });
    return mapError(error);
  }
}

export async function transitionPurchaseTrip(runtime: Runtime, request: Request, tripRef: string) {
  if (!sameOrigin(runtime, request)) return response(403, { error: "same_origin_json_required" });
  try {
    const session = await routeSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await readJson(request);
    if (!input || Object.keys(input).some((key) => !["expectedVersion", "clientActionId", "nextState"].includes(key)) ||
        !Number.isInteger(input.expectedVersion) || typeof input.clientActionId !== "string" ||
        !["cancelled", "completed"].includes(String(input.nextState))) return response(400, { error: "invalid_request" });
    const result = await runtime.purchaseRepository.transitionReturnTrip(principal, { ...input, tripRef });
    return response(200, { result, externalActionSubmitted: false });
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) return response(400, { error: "invalid_request" });
    return mapError(error);
  }
}

export async function acknowledgePurchaseTrip(runtime: Runtime, request: Request, tripRef: string) {
  if (!sameOrigin(runtime, request)) return response(403, { error: "same_origin_json_required" });
  try {
    const session = await routeSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await readJson(request);
    if (!input || Object.keys(input).some((key) => !["expectedVersion", "clientActionId"].includes(key)) ||
        !Number.isInteger(input.expectedVersion) || typeof input.clientActionId !== "string") return response(400, { error: "invalid_request" });
    const result = await runtime.purchaseRepository.acknowledgeReturnTrip(principal, { ...input, tripRef });
    return response(200, { result, externalActionSubmitted: false });
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) return response(400, { error: "invalid_request" });
    return mapError(error);
  }
}

export async function getPurchaseReturnMode(runtime: Runtime, request: Request, tripRef: string, packageRef: string) {
  try {
    const session = await routeSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const artifact = await runtime.purchaseRepository.returnModeArtifact(principal, tripRef, packageRef);
    const probe = await runtime.artifactStore.read(principal, artifact.artifactId);
    probe.bytes.fill(0);
    return response(200, {
      mimeType: artifact.mimeType,
      artifactUrl: `/api/v1/purchases/trips/${encodeURIComponent(tripRef)}/packages/${encodeURIComponent(packageRef)}/artifact`,
      expiryState: artifact.expiryState,
      validUntil: artifact.validUntil,
      sourceState: "owner_imported_clean_private_artifact",
      authorizationState: "owner_reported",
      merchantActionsSubmitted: false,
    });
  } catch (error) { return mapError(error); }
}

export async function streamPurchaseReturnModeArtifact(runtime: Runtime, request: Request, tripRef: string, packageRef: string) {
  let bytes: Buffer | null = null;
  try {
    const session = await routeSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const artifact = await runtime.purchaseRepository.returnModeArtifact(principal, tripRef, packageRef);
    const opened = await runtime.artifactStore.read(principal, artifact.artifactId);
    bytes = opened.bytes;
    return new Response(new Uint8Array(bytes!), {
      status: 200,
      headers: {
        "content-type": artifact.mimeType,
        "content-disposition": artifact.mimeType === "application/pdf" ? "attachment; filename=\"owner-imported-return-label.pdf\"" : "inline",
        "cache-control": "no-store, private, max-age=0",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "cross-origin-resource-policy": "same-origin",
        "content-security-policy": "default-src 'none'; frame-ancestors 'none'; sandbox",
      },
    });
  } catch (error) { return mapError(error); }
  finally { bytes?.fill(0); }
}
