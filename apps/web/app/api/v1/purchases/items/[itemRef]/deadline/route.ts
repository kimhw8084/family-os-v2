import { recordPurchaseItemDeadlineHttp } from "@/lib/purchase-http";
import { getRuntime } from "@/lib/runtime.mjs";

export async function POST(request: Request, context: { params: Promise<{ itemRef: string }> }) {
  const { itemRef } = await context.params;
  try { return await recordPurchaseItemDeadlineHttp(await getRuntime(), request, itemRef); }
  catch { return Response.json({ error: "purchase_request_rejected" }, { status: 503 }); }
}
