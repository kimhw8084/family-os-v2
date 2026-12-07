import { getRuntime } from "@/lib/runtime.mjs";
import { createCatalogBenefitDrafts } from "@/lib/wallet-benefit-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try { return await createCatalogBenefitDrafts(await getRuntime(), request); }
  catch { return Response.json({ error: "benefit_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}
