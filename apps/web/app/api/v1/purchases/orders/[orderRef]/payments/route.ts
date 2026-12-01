import { getRuntime } from "@/lib/runtime.mjs";
import { allocatePurchaseOrderPaymentHttp, getPurchaseOrderPayments } from "@/lib/purchase-payment-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ orderRef: string }> }) {
  try {
    const { orderRef } = await context.params;
    return await getPurchaseOrderPayments(await getRuntime(), request, orderRef);
  } catch {
    return Response.json({ error: "purchases_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } });
  }
}

export async function POST(request: Request, context: { params: Promise<{ orderRef: string }> }) {
  try {
    const { orderRef } = await context.params;
    return await allocatePurchaseOrderPaymentHttp(await getRuntime(), request, orderRef);
  } catch {
    return Response.json({ error: "purchases_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } });
  }
}
