import { getRuntime } from "@/lib/runtime.mjs";
import { getGmailConnectorStatus, revokeGmailConnector, startGmailConnector } from "@/lib/gmail-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try { return await getGmailConnectorStatus(await getRuntime(), request); }
  catch { return Response.json({ error: "gmail_connector_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } }); }
}

export async function POST(request: Request) {
  try { return await startGmailConnector(await getRuntime(), request); }
  catch { return Response.json({ error: "gmail_connector_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } }); }
}

export async function DELETE(request: Request) {
  try { return await revokeGmailConnector(await getRuntime(), request); }
  catch { return Response.json({ error: "gmail_connector_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } }); }
}
