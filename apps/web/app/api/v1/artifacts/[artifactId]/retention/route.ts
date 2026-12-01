import { getRuntime } from "@/lib/runtime.mjs";
import { updateArtifactRetention } from "@/lib/import-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(request: Request, context: { params: Promise<{ artifactId: string }> }) {
  try {
    const { artifactId } = await context.params;
    return await updateArtifactRetention(await getRuntime(), request, artifactId);
  } catch {
    return Response.json({ error: "retention_update_unavailable" }, {
      status: 503,
      headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" },
    });
  }
}
