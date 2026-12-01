import { getRuntime } from "@/lib/runtime.mjs";
import { createGmailPurchaseReview } from "@/lib/gmail-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ importBatchId: string }> }) {
  const { importBatchId } = await context.params;
  try { return await createGmailPurchaseReview(await getRuntime(), request, importBatchId); }
  catch { return Response.json({ error: "purchase_review_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } }); }
}
