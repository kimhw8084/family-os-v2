import { getRuntime } from "@/lib/runtime.mjs";
import { revokeMicrosoftGraphAmazonAccountMapping, setMicrosoftGraphAmazonAccountMapping } from "@/lib/microsoft-graph-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const safeFailure = () => Response.json({ error: "outlook_connector_unavailable" }, { status: 503, headers: {
  "cache-control": "no-store, private", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
} });

export async function POST(request: Request) {
  try { return await setMicrosoftGraphAmazonAccountMapping(await getRuntime(), request); }
  catch { return safeFailure(); }
}

export async function DELETE(request: Request) {
  try { return await revokeMicrosoftGraphAmazonAccountMapping(await getRuntime(), request); }
  catch { return safeFailure(); }
}
