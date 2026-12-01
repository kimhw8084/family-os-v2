import { getRuntime } from "@/lib/runtime.mjs";
import { scanImport } from "@/lib/import-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ batchId: string }> }) {
  try {
    const { batchId } = await context.params;
    return await scanImport(await getRuntime(), request, batchId);
  } catch {
    return Response.json({ error: "scan_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } });
  }
}
