import { getRuntime } from "@/lib/runtime.mjs";
import { getMicrosoftGraphConnectorStatus, revokeMicrosoftGraphConnector, startMicrosoftGraphConnector } from "@/lib/microsoft-graph-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const safeFailure = () => Response.json({ error: "outlook_connector_unavailable" }, { status: 503, headers: {
  "cache-control": "no-store, private", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
} });

export async function GET(request: Request) {
  try { return await getMicrosoftGraphConnectorStatus(await getRuntime(), request); }
  catch { return safeFailure(); }
}

export async function POST(request: Request) {
  try { return await startMicrosoftGraphConnector(await getRuntime(), request); }
  catch { return safeFailure(); }
}

export async function DELETE(request: Request) {
  try { return await revokeMicrosoftGraphConnector(await getRuntime(), request); }
  catch { return safeFailure(); }
}
