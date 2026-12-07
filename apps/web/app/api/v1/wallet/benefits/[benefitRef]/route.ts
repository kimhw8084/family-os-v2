import { getRuntime } from "@/lib/runtime.mjs";
import { updateCatalogBenefitDraft } from "@/lib/wallet-benefit-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(request: Request, context: { params: Promise<{ benefitRef: string }> }) {
  try {
    const { benefitRef } = await context.params;
    return await updateCatalogBenefitDraft(await getRuntime(), request, benefitRef);
  } catch {
    return Response.json({ error: "benefit_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } });
  }
}
