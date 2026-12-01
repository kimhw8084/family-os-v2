import { getRuntime } from "@/lib/runtime.mjs";
import { listClosureWorkspace, saveClosureReview } from "@/lib/wallet-closure-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try { return await listClosureWorkspace(await getRuntime(), request); }
  catch { return Response.json({ error: "closure_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}

export async function POST(request: Request) {
  try { return await saveClosureReview(await getRuntime(), request); }
  catch { return Response.json({ error: "closure_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}
