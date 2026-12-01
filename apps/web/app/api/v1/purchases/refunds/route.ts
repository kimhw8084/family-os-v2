import { getRuntime } from "@/lib/runtime.mjs";
import { listPurchaseRefunds } from "@/lib/purchase-refund-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try { return await listPurchaseRefunds(await getRuntime(), request); }
  catch { return Response.json({ error: "purchases_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}
