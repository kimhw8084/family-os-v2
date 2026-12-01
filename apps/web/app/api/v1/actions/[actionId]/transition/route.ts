import { getRuntime } from "@/lib/runtime.mjs";
import { transitionHouseholdActionHttp } from "@/lib/action-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ actionId: string }> }) {
  try {
    const { actionId } = await context.params;
    return await transitionHouseholdActionHttp(await getRuntime(), request, actionId);
  } catch { return Response.json({ error: "actions_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}
