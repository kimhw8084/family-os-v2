import { getRuntime } from "@/lib/runtime.mjs";
import { listPlaidTransactions } from "@/lib/plaid-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try { return await listPlaidTransactions(await getRuntime(), request); }
  catch {
    return Response.json({ error: "plaid_connector_unavailable" }, { status: 503, headers: {
      "cache-control": "no-store, private", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
    } });
  }
}
