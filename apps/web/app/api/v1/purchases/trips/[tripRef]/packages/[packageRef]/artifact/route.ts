import { getRuntime } from "@/lib/runtime.mjs";
import { streamPurchaseReturnModeArtifact } from "@/lib/purchase-trip-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ tripRef: string; packageRef: string }> }) {
  try {
    const { tripRef, packageRef } = await context.params;
    return await streamPurchaseReturnModeArtifact(await getRuntime(), request, tripRef, packageRef);
  } catch { return Response.json({ error: "purchases_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}
