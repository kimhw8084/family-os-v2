import { getRuntime } from "@/lib/runtime.mjs";
import { recordPurchaseReturnPackageEventHttp } from "@/lib/purchase-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ packageRef: string }> }) {
  try { const { packageRef } = await context.params; return await recordPurchaseReturnPackageEventHttp(await getRuntime(), request, packageRef); }
  catch { return Response.json({ error: "purchases_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}
