import { handleBootstrap } from "@/lib/bootstrap-http";
import { getRuntime } from "@/lib/runtime.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    return await handleBootstrap(await getRuntime(), request);
  } catch {
    return Response.json({ error: "bootstrap_unavailable" }, {
      status: 503,
      headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" },
    });
  }
}
