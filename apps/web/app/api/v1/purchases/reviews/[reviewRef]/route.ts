import { getRuntime } from "@/lib/runtime.mjs";
import { getPurchaseReview } from "@/lib/purchase-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ reviewRef: string }> }) {
  try {
    const { reviewRef } = await context.params;
    return await getPurchaseReview(await getRuntime(), request, reviewRef);
  } catch {
    return Response.json({ error: "purchases_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } });
  }
}
