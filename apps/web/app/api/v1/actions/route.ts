import { getRuntime } from "@/lib/runtime.mjs";
import { listActionInboxHttp } from "@/lib/action-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try { return await listActionInboxHttp(await getRuntime(), request); }
  catch { return Response.json({ error: "actions_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}
