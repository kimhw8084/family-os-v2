import { getRuntime } from "@/lib/runtime.mjs";
import { completePlaidLink } from "@/lib/plaid-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ sessionRef: string }> }) {
  try {
    const { sessionRef } = await context.params;
    return await completePlaidLink(await getRuntime(), request, sessionRef);
  } catch {
    return Response.json({ error: "plaid_connector_unavailable" }, { status: 503, headers: {
      "cache-control": "no-store, private", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
    } });
  }
}
