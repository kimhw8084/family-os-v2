import { getRuntime } from "@/lib/runtime.mjs";
import { revokePlaidConnector } from "@/lib/plaid-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ connectorId: string }> }) {
  try {
    const { connectorId } = await context.params;
    return await revokePlaidConnector(await getRuntime(), request, connectorId);
  } catch {
    return Response.json({ error: "plaid_connector_unavailable" }, { status: 503, headers: {
      "cache-control": "no-store, private", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
    } });
  }
}
