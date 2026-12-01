import { getRuntime } from "@/lib/runtime.mjs";
import { createPurchaseReturnPackageHttp } from "@/lib/purchase-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ caseRef: string }> }) {
  try { const { caseRef } = await context.params; return await createPurchaseReturnPackageHttp(await getRuntime(), request, caseRef); }
  catch { return Response.json({ error: "purchases_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}
