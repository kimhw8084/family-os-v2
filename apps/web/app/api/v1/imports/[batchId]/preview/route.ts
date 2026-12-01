import { getRuntime } from "@/lib/runtime.mjs";
import { previewImport } from "@/lib/import-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ batchId: string }> }) {
  try {
    const { batchId } = await context.params;
    return await previewImport(await getRuntime(), request, batchId);
  } catch {
    return Response.json({ error: "preview_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } });
  }
}
