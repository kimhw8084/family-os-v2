import { getRuntime } from "@/lib/runtime.mjs";
import { acknowledgePurchaseTrip } from "@/lib/purchase-trip-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ tripRef: string }> }) {
  try {
    const { tripRef } = await context.params;
    return await acknowledgePurchaseTrip(await getRuntime(), request, tripRef);
  } catch { return Response.json({ error: "purchases_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}
