import { getRuntime } from "@/lib/runtime.mjs";
import { revokeGmailAmazonAccountMapping, setGmailAmazonAccountMapping } from "@/lib/gmail-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try { return await setGmailAmazonAccountMapping(await getRuntime(), request); }
  catch { return Response.json({ error: "gmail_connector_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } }); }
}

export async function DELETE(request: Request) {
  try { return await revokeGmailAmazonAccountMapping(await getRuntime(), request); }
  catch { return Response.json({ error: "gmail_connector_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } }); }
}
