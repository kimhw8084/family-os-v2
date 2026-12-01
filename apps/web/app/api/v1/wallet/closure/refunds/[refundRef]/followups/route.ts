import { getRuntime } from "@/lib/runtime.mjs";
import { appendIssuerRefundFollowup, listIssuerRefundFollowupPage } from "@/lib/wallet-closure-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ refundRef: string }> }) {
  try {
    const { refundRef } = await context.params;
    return await listIssuerRefundFollowupPage(await getRuntime(), request, refundRef);
  } catch {
    return Response.json({ error: "closure_records_unavailable" }, {
      status: 503,
      headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" },
    });
  }
}

export async function POST(request: Request, context: { params: Promise<{ refundRef: string }> }) {
  try {
    const { refundRef } = await context.params;
    return await appendIssuerRefundFollowup(await getRuntime(), request, refundRef);
  } catch {
    return Response.json({ error: "closure_records_unavailable" }, {
      status: 503,
      headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" },
    });
  }
}
