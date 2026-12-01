import { getRuntime } from "@/lib/runtime.mjs";
import { createRenewalReview, listRenewalData } from "@/lib/wallet-renewal-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try { return await listRenewalData(await getRuntime(), request); }
  catch { return Response.json({ error: "renewals_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}

export async function POST(request: Request) {
  try { return await createRenewalReview(await getRuntime(), request); }
  catch { return Response.json({ error: "renewals_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}
