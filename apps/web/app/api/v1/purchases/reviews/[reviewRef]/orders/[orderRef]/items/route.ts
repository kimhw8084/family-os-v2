import { getRuntime } from "@/lib/runtime.mjs";
import { listPurchaseReviewItems } from "@/lib/purchase-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ reviewRef: string; orderRef: string }> }) {
  try {
    const { reviewRef, orderRef } = await context.params;
    return await listPurchaseReviewItems(await getRuntime(), request, reviewRef, orderRef);
  } catch {
    return Response.json({ error: "purchases_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } });
  }
}
