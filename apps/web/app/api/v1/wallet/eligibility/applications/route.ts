import { getRuntime } from "@/lib/runtime.mjs";
import { createEligibilityApplication } from "@/lib/wallet-eligibility-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try { return await createEligibilityApplication(await getRuntime(), request); }
  catch { return Response.json({ error: "eligibility_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}
