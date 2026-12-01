import { getRuntime } from "@/lib/runtime.mjs";
import { createRefundExpectationHttp } from "@/lib/purchase-refund-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try { return await createRefundExpectationHttp(await getRuntime(), request); }
  catch { return Response.json({ error: "purchases_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}
