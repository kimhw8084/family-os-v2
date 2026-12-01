import { getRuntime } from "@/lib/runtime.mjs";
import { createBonusRecord, listBonusProgress, updateBonusRefundTreatment } from "@/lib/wallet-bonus-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try { return await listBonusProgress(await getRuntime(), request); }
  catch { return Response.json({ error: "bonus_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}

export async function POST(request: Request) {
  try { return await createBonusRecord(await getRuntime(), request); }
  catch { return Response.json({ error: "bonus_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}

export async function PUT(request: Request) {
  try { return await updateBonusRefundTreatment(await getRuntime(), request); }
  catch { return Response.json({ error: "bonus_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}
