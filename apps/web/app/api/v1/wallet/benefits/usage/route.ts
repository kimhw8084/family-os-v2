import { getRuntime } from "@/lib/runtime.mjs";
import { createBenefitUsage, listBenefitUsage } from "@/lib/wallet-benefit-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try { return await listBenefitUsage(await getRuntime(), request); }
  catch { return Response.json({ error: "benefit_usage_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}

export async function POST(request: Request) {
  try { return await createBenefitUsage(await getRuntime(), request); }
  catch { return Response.json({ error: "benefit_usage_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}
