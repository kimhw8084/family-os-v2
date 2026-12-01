import { getRuntime } from "@/lib/runtime.mjs";
import { getPurchaseCoverageDetail } from "@/lib/purchase-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ coverageRef: string }> }) {
  try {
    const { coverageRef } = await context.params;
    return await getPurchaseCoverageDetail(await getRuntime(), request, coverageRef);
  } catch { return Response.json({ error: "purchases_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}
