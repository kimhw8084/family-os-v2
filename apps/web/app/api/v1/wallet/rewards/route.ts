import { getRuntime } from "@/lib/runtime.mjs";
import { createRewardRecord, listRewardWorkspace } from "@/lib/wallet-reward-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try { return await listRewardWorkspace(await getRuntime(), request); }
  catch { return Response.json({ error: "rewards_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}

export async function POST(request: Request) {
  try { return await createRewardRecord(await getRuntime(), request); }
  catch { return Response.json({ error: "rewards_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}
