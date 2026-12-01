import { getRuntime } from "@/lib/runtime.mjs";
import { listPurchaseReviews } from "@/lib/purchase-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try { return await listPurchaseReviews(await getRuntime(), request); }
  catch { return Response.json({ error: "purchases_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}
