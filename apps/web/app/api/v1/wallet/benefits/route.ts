import { getRuntime } from "@/lib/runtime.mjs";
import { createBenefitRecord, listBenefitWorkspace } from "@/lib/wallet-benefit-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try { return await listBenefitWorkspace(await getRuntime(), request); }
  catch { return Response.json({ error: "benefit_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}

export async function POST(request: Request) {
  try { return await createBenefitRecord(await getRuntime(), request); }
  catch { return Response.json({ error: "benefit_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}
