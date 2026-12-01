import { getRuntime } from "@/lib/runtime.mjs";
import { listActionCalendarHttp } from "@/lib/action-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try { return await listActionCalendarHttp(await getRuntime(), request); }
  catch { return Response.json({ error: "calendar_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}
