import { getRuntime } from "@/lib/runtime.mjs";
import { listGmailImportResults } from "@/lib/gmail-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try { return await listGmailImportResults(await getRuntime(), request); }
  catch { return Response.json({ error: "gmail_imports_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } }); }
}
