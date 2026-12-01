import { getRuntime } from "@/lib/runtime.mjs";
import { confirmOrder } from "@/lib/purchase-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ orderRef: string }> }) {
  try { const { orderRef } = await context.params; return await confirmOrder(await getRuntime(), request, orderRef); }
  catch { return Response.json({ error: "purchases_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}
