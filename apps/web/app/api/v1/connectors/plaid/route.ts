import { getRuntime } from "@/lib/runtime.mjs";
import { getPlaidStatus, startPlaidLink } from "@/lib/plaid-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const unavailable = () => Response.json({ error: "plaid_connector_unavailable" }, { status: 503, headers: {
  "cache-control": "no-store, private", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
} });

export async function GET(request: Request) {
  try { return await getPlaidStatus(await getRuntime(), request); }
  catch { return unavailable(); }
}

export async function POST(request: Request) {
  try { return await startPlaidLink(await getRuntime(), request); }
  catch { return unavailable(); }
}
