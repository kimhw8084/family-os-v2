import { getRuntime } from "@/lib/runtime.mjs";
import { getGmailImportPreview } from "@/lib/gmail-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ importBatchId: string }> }) {
  const { importBatchId } = await context.params;
  try { return await getGmailImportPreview(await getRuntime(), request, importBatchId); }
  catch { return Response.json({ error: "gmail_import_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } }); }
}
