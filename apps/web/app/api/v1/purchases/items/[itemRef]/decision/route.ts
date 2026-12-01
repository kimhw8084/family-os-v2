import { getRuntime } from "@/lib/runtime.mjs";
import { decidePurchaseItem } from "@/lib/purchase-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ itemRef: string }> }) {
  try { const { itemRef } = await context.params; return await decidePurchaseItem(await getRuntime(), request, itemRef); }
  catch { return Response.json({ error: "purchases_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}
