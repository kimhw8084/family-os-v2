import { getRuntime } from "@/lib/runtime.mjs";
import { getWalletRecord, updateWalletRecord } from "@/lib/wallet-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ recordRef: string }> }) {
  try {
    const { recordRef } = await context.params;
    return await getWalletRecord(await getRuntime(), request, recordRef);
  } catch {
    return Response.json({ error: "wallet_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private" } });
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ recordRef: string }> }) {
  try {
    const { recordRef } = await context.params;
    return await updateWalletRecord(await getRuntime(), request, recordRef);
  } catch {
    return Response.json({ error: "wallet_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } });
  }
}
